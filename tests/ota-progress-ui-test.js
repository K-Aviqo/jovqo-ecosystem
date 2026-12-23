'use strict';
/*
 * JOVQO Ecosystem OTA progress-overlay regression test.
 * Bugs fixed: apply fetch started before the progress modal opened;
 * progress shared the single modal slot so any other modal/backdrop
 * click silently killed it and stopped polling; polling had no
 * in-flight guard/timeout and swallowed errors (silently frozen bar);
 * cancel failure was swallowed (stuck "正在取消…"); server terminal
 * paths (download_failed/checksum_failed/version_mismatch) never set
 * stage/message, so pollers froze mid-"downloading".
 *
 * Static assertions cover the hub overlay wiring; the integration part
 * runs the real server against a dummy GitHub (no real network) and
 * proves progress state always reaches an explicit terminal stage
 * with a reason: staged done, checksum_failed, version_mismatch, and
 * cancel-during-download -> cancelled.
 * Run: node tests/ota-progress-ui-test.js   (exit 0 = all pass)
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const results = [];
function check(name, cond, detail = '') {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const PAYLOAD = Buffer.from('JOVQO OTA dummy asset payload\n'.repeat(64));

// ---- static assertions -------------------------------------------------
function staticChecks() {
  const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  const confirmIdx = html.indexOf("b.querySelector('#ota-confirm').onclick");
  const closeIdx = html.indexOf('JOVQO.closeModal();', confirmIdx);
  const beginIdx = html.indexOf('beginOtaProgress(u.version', confirmIdx);
  const applyIdx = html.indexOf("JOVQO.api('/api/ota/apply'", confirmIdx);
  check('confirm: closeModal -> show progress -> apply fetch (in that order)',
    confirmIdx >= 0 && closeIdx > confirmIdx && beginIdx > closeIdx && applyIdx > beginIdx);
  check('progress overlay is its own strong-referenced element, not the shared modal slot',
    html.includes("el.id = 'jovqo-ota-progress-overlay'")
    && html.includes('otaUi.el = el; // strong reference')
    && !html.includes('showOtaProgressModal'));
  check('overlay re-attaches if removed + watchdog self-heal',
    html.includes('if (!otaUi.el.isConnected) document.body.appendChild(otaUi.el)')
    && html.includes('ensureOtaOverlay(); // self-heal'));
  check('polling: AbortController timeout + in-flight guard + stale-reply drop',
    html.includes('new AbortController()') && html.includes('pollInFlight')
    && html.includes('seq !== otaUi.pollSeq'));
  check('poll failure is surfaced with reconnect count (not silent)',
    html.includes('pollFailures') && html.includes('正在重连'));
  check('cancel failure shows reason and re-enables',
    html.includes('取消未生效') && html.includes('otaUi.cancelling = false;'));
  check('terminal state force-reshows overlay with reason',
    html.includes('function finishOtaUi') && html.includes('showOtaOverlay();'));
  check('double-confirm guarded while running',
    html.includes('if (otaUi.running) { showOtaOverlay(); return; }'));
  const core = fs.readFileSync(path.join(ROOT, 'public/js/jovqo-core.js'), 'utf8');
  check('JOVQO.api forwards AbortController signal',
    core.includes('if (options.signal) opts.signal = options.signal'));
  check('jovqo-core VERSION 1.0.5', core.includes("VERSION: '1.0.5'"));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  check('package.json version 1.0.5', pkg.version === '1.0.5', pkg.version);
  const yml = fs.readFileSync(path.join(ROOT, '.github/workflows/release.yml'), 'utf8');
  check('release.yml example tag v1.0.5', yml.includes('e.g. v1.0.5'));
  const bp = fs.readFileSync(path.join(ROOT, 'scripts/build-packages.js'), 'utf8');
  check('build-packages VERSION 1.0.5', bp.includes("const VERSION = '1.0.5'"));
}

// ---- integration: real server + dummy GitHub ---------------------------
const scenario = { shaOk: true, slowAsset: false };
const github = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://127.0.0.1').pathname;
  let m;
  if ((m = p.match(/^\/([\w.-]+)\/([\w.-]+)\/releases\/latest$/))) {
    res.writeHead(302, { Location: `https://github.com/${m[1]}/${m[2]}/releases/tag/v1.0.6` });
    return res.end();
  }
  if (/^\/[\w.-]+\/[\w.-]+\/releases\.atom$/.test(p)) {
    res.writeHead(200, { 'Content-Type': 'application/atom+xml' });
    return res.end('<?xml version="1.0" encoding="UTF-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom">'
      + '<entry><id>tag:github.com,2008:Repository/1/v1.0.6</id>'
      + '<link rel="alternate" type="text/html" href="https://github.com/K-Aviqo/jovqo-ecosystem/releases/tag/v1.0.6"/>'
      + '<title>JOVQO v1.0.6</title><updated>2026-12-23T00:00:00Z</updated>'
      + '<content type="html">notes</content></entry></feed>');
  }
  if ((m = p.match(/^\/[\w.-]+\/[\w.-]+\/releases\/download\/([^/]+)\/([^/]+)$/))) {
    const name = decodeURIComponent(m[2]);
    if (name.endsWith('.sha256')) {
      const hex = scenario.shaOk ? sha256(PAYLOAD) : '0'.repeat(64);
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end(`${hex}  ${name.replace(/\.sha256$/, '')}\n`);
    }
    if (scenario.slowAsset) {
      // Drip-feed so the test can cancel mid-download.
      res.writeHead(200, { 'Content-Type': 'application/octet-stream',
        'Content-Length': PAYLOAD.length * 50 });
      let sent = 0;
      const timer = setInterval(() => {
        sent += 1;
        if (sent > 200 || res.destroyed) { clearInterval(timer); if (!res.destroyed) res.end(); return; }
        res.write(PAYLOAD);
      }, 100);
      req.on('close', () => clearInterval(timer));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': PAYLOAD.length });
    return res.end(PAYLOAD);
  }
  res.writeHead(404); res.end('not found');
});

async function api(base, method, pathname, body) {
  const res = await fetch(base + pathname, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined
  });
  let data = null;
  try { data = await res.json(); } catch (_) { /* non-JSON */ }
  return { status: res.status, data };
}

async function main() {
  staticChecks();
  await new Promise((r) => github.listen(0, '127.0.0.1', r));
  const gh = `http://127.0.0.1:${github.address().port}`;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jovqo-eco-ota-ui-test-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1',
      JOVQO_DATA_DIR: dataDir, JOVQO_OTA_GITHUB_BASE: gh },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let serverLog = '';
  server.stdout.on('data', (d) => { serverLog += d; });
  server.stderr.on('data', (d) => { serverLog += d; });
  try {
    for (let i = 0; i < 50; i++) {
      try { const r = await api(base, 'GET', '/api/ota/progress'); if (r.status === 200) break; }
      catch (_) { /* not up yet */ }
      await sleep(200);
    }

    // 1. Happy path: staged done with explicit terminal progress.
    scenario.shaOk = true; scenario.slowAsset = false;
    let r = await api(base, 'POST', '/api/ota/apply', { confirm: true, version: '1.0.6' });
    check('apply ok (staged, source mode)', r.status === 200 && r.data.ok === true,
      `status=${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
    r = await api(base, 'GET', '/api/ota/progress');
    check('progress terminal: done/100%/message',
      r.data.progress.stage === 'done' && r.data.progress.percent === 100
      && !!r.data.progress.messageZh && r.data.progress.running === false,
      JSON.stringify(r.data.progress).slice(0, 200));

    // 2. Checksum failure: explicit failed stage + reason (was frozen).
    scenario.shaOk = false;
    r = await api(base, 'POST', '/api/ota/apply', { confirm: true, version: '1.0.6' });
    check('checksum apply refused 422 with reason',
      r.status === 422 && r.data.reason === 'checksum_failed' && !!r.data.messageZh);
    r = await api(base, 'GET', '/api/ota/progress');
    check('progress terminal: failed/checksum_failed/message',
      r.data.progress.stage === 'failed' && r.data.progress.reason === 'checksum_failed'
      && !!r.data.progress.messageZh && r.data.progress.running === false);

    // 3. Version mismatch: explicit failed stage + reason.
    scenario.shaOk = true;
    r = await api(base, 'POST', '/api/ota/apply', { confirm: true, version: '9.9.9' });
    check('version mismatch 409 with reason',
      r.status === 409 && r.data.reason === 'version_mismatch');
    r = await api(base, 'GET', '/api/ota/progress');
    check('progress terminal: failed/version_mismatch/message',
      r.data.progress.stage === 'failed' && r.data.progress.reason === 'version_mismatch'
      && !!r.data.progress.messageZh);

    // 4. Cancel mid-download: running progress visible, then cancelled.
    scenario.slowAsset = true;
    const applyPromise = api(base, 'POST', '/api/ota/apply', { confirm: true, version: '1.0.6' });
    let sawRunning = false;
    for (let i = 0; i < 50 && !sawRunning; i++) {
      await sleep(150);
      const p = await api(base, 'GET', '/api/ota/progress');
      sawRunning = !!(p.data.progress.running
        && ['checking', 'downloading'].includes(p.data.progress.stage));
    }
    check('progress shows running download before cancel', sawRunning);
    r = await api(base, 'POST', '/api/ota/cancel', {});
    check('cancel accepted', r.data.ok === true && r.data.cancelling === true);
    const applied = await applyPromise;
    check('apply resolves cancelled (not silent/hung)',
      applied.data.cancelled === true && applied.data.reason === 'cancelled',
      JSON.stringify(applied.data).slice(0, 160));
    r = await api(base, 'GET', '/api/ota/progress');
    check('progress terminal: cancelled/message/not running',
      r.data.progress.stage === 'cancelled' && !!r.data.progress.messageZh
      && r.data.progress.running === false);
    scenario.slowAsset = false;

    // 5. Cancel with nothing running: explicit not_running reason.
    r = await api(base, 'POST', '/api/ota/cancel', {});
    check('idle cancel returns explicit not_running',
      r.data.ok === false && r.data.reason === 'not_running');
  } finally {
    server.kill('SIGKILL');
    github.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  const failed = results.filter((x) => !x.pass);
  if (failed.length) console.log('\nserver log tail:\n' + serverLog.slice(-800));
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}
main().catch((err) => { console.error(err); process.exit(1); });
