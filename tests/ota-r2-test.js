'use strict';
/*
 * JOVQO OTA R2-first dummy test — local HTTP servers stand in for
 * the R2 CDN (manifest + files), github.com, and a gh-proxy mirror.
 * Covers: strict R2 manifest parsing, R2-first check (update/latest,
 * mirrors untouched), invalid/version-only manifest falling back to
 * the mirror atom chain, R2-first download, R2 file failure falling
 * back to the mirror, dummy isolation (no R2 leak without override).
 * Run: node tests/ota-r2-test.js   (exit 0 = all pass)
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

let otaModulePath = null;
function loadOta() {
  const candidates = [
    process.env.JOVQO_OTA_MODULE,
    path.join(__dirname, '..', 'src', 'main', 'ota.js'), // jovqo-browser
    path.join(__dirname, '..', 'server', 'lib', 'ota.js') // jovqo-ecosystem
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) { otaModulePath = c; return require(c); }
  throw new Error('ota.js not found next to tests/');
}
const ota = loadOta();

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const PAYLOAD = Buffer.from('JOVQO OTA R2 dummy asset payload\n'.repeat(32));
const ASSET = 'jovqo-browser-windows-v9.9.9.zip';
const GOOD_SHA = sha256(PAYLOAD);

const r2State = { manifestMode: 'ok', version: '9.9.9', filesMode: 'ok',
  manifestHits: 0, fileHits: 0, shaHits: 0 };
const r2 = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://127.0.0.1').pathname;
  if (p === '/ota/jovqo-browser.json') {
    r2State.manifestHits++;
    if (r2State.manifestMode === '404') { res.writeHead(404); return res.end('no'); }
    if (r2State.manifestMode === 'version-only') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ version: r2State.version }));
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      version: r2State.version, asset: ASSET, sha256: GOOD_SHA,
      size: PAYLOAD.length, notes: 'R2 notes'
    }));
  }
  const m = p.match(/^\/ota\/files\/jovqo-browser\/([^/]+)\/([^/]+)$/);
  if (m) {
    const name = decodeURIComponent(m[2]);
    if (name.endsWith('.sha256')) r2State.shaHits++; else r2State.fileHits++;
    if (r2State.filesMode === '404') { res.writeHead(404); return res.end('no'); }
    if (name.endsWith('.sha256')) {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end(`${GOOD_SHA}  ${ASSET}\n`);
    }
    res.writeHead(200, { 'Content-Type': 'application/octet-stream',
      'Content-Length': PAYLOAD.length });
    return res.end(PAYLOAD);
  }
  res.writeHead(404); res.end('not found');
});

// Dummy github.com: atom + download (direct must stay last resort).
const ghState = { atomHits: 0, dlHits: 0 };
const github = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://127.0.0.1').pathname;
  if (/\/releases\.atom$/.test(p)) {
    ghState.atomHits++;
    res.writeHead(200, { 'Content-Type': 'application/atom+xml' });
    return res.end('<?xml version="1.0" encoding="UTF-8"?>\n'
      + '<feed xmlns="http://www.w3.org/2005/Atom"><entry>'
      + '<id>tag:github.com,2008:Repository/1/v9.9.9</id>'
      + '<link rel="alternate" type="text/html" href="https://github.com/K-Aviqo/jovqo-browser/releases/tag/v9.9.9"/>'
      + '<title>JOVQO v9.9.9</title><updated>2026-12-23T00:00:00Z</updated>'
      + '<content type="html">&lt;p&gt;mirror notes&lt;/p&gt;</content>'
      + '</entry></feed>');
  }
  const m = p.match(/\/releases\/download\/([^/]+)\/([^/]+)$/);
  if (m) {
    ghState.dlHits++;
    const name = decodeURIComponent(m[2]);
    if (name.endsWith('.sha256')) {
      res.writeHead(200); return res.end(`${GOOD_SHA}  ${ASSET}\n`);
    }
    res.writeHead(200, { 'Content-Length': PAYLOAD.length });
    return res.end(PAYLOAD);
  }
  if (/\/releases\/latest$/.test(p)) {
    res.writeHead(302, { Location: 'https://github.com/K-Aviqo/jovqo-browser/releases/tag/v9.9.9' });
    return res.end();
  }
  res.writeHead(404); res.end('not found');
});

// Dummy mirror: /<full original URL> -> atom/download from dummy github shape.
const mirrorState = { hits: 0 };
const mirror = http.createServer((req, res) => {
  mirrorState.hits++;
  let pathname = '';
  try { pathname = new URL(decodeURIComponent(req.url.slice(1))).pathname; } catch (_) { /* garbage */ }
  const dl = pathname.match(/\/releases\/download\/([^/]+)\/([^/]+)$/);
  if (dl) {
    const name = decodeURIComponent(dl[2]);
    if (name.endsWith('.sha256')) {
      res.writeHead(200); return res.end(`${GOOD_SHA}  ${ASSET}\n`);
    }
    res.writeHead(200, { 'Content-Length': PAYLOAD.length });
    return res.end(PAYLOAD);
  }
  if (/\/releases\.atom$/.test(pathname)) {
    // Proxy the dummy github atom body shape directly.
    res.writeHead(200, { 'Content-Type': 'application/atom+xml' });
    return res.end('<?xml version="1.0" encoding="UTF-8"?>\n'
      + '<feed xmlns="http://www.w3.org/2005/Atom"><entry>'
      + '<id>tag:github.com,2008:Repository/1/v9.9.9</id>'
      + '<link rel="alternate" type="text/html" href="https://github.com/K-Aviqo/jovqo-browser/releases/tag/v9.9.9"/>'
      + '<title>JOVQO v9.9.9</title><updated>2026-12-23T00:00:00Z</updated>'
      + '<content type="html">&lt;p&gt;mirror notes&lt;/p&gt;</content>'
      + '</entry></feed>');
  }
  res.writeHead(404); res.end('mirror: only atom/download');
});

async function main() {
  await Promise.all([r2, github, mirror]
    .map((srv) => new Promise((r) => srv.listen(0, '127.0.0.1', r))));
  const r2Base = `http://127.0.0.1:${r2.address().port}/ota`;
  const gh = `http://127.0.0.1:${github.address().port}`;
  const mirrors = [`http://127.0.0.1:${mirror.address().port}/`];
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'jovqo-ota-r2-test-'));
  const reset = () => {
    r2State.manifestMode = 'ok'; r2State.version = '9.9.9';
    r2State.filesMode = 'ok';
    r2State.manifestHits = 0; r2State.fileHits = 0; r2State.shaHits = 0;
    ghState.atomHits = 0; ghState.dlHits = 0; mirrorState.hits = 0;
  };
  const opts = () => ({ githubBase: gh, mirrorPrefixes: mirrors, r2BaseUrl: r2Base });

  // ---- parseR2Manifest strictness ----
  const good = ota.parseR2Manifest(JSON.stringify({
    version: '9.9.9', asset: ASSET, sha256: GOOD_SHA,
    size: PAYLOAD.length, notes: 'n'
  }));
  check('parseR2Manifest: full manifest parses',
    !!good && good.version === '9.9.9' && good.asset === ASSET
      && good.sha256 === GOOD_SHA && good.size === PAYLOAD.length);
  const badManifests = [
    '{"version":"9.9.9"}', // legacy version-only
    JSON.stringify({ version: '9.9.9', asset: '../evil.zip', sha256: GOOD_SHA, size: 1 }),
    JSON.stringify({ version: '9.9.9', asset: ASSET, sha256: 'nope', size: 1 }),
    JSON.stringify({ version: '9.9.9', asset: ASSET, sha256: GOOD_SHA, size: 0 }),
    JSON.stringify({ version: '9.9.9', asset: ASSET, sha256: GOOD_SHA, size: '12' }),
    JSON.stringify({ version: '9.9.9-beta', asset: ASSET, sha256: GOOD_SHA, size: 1 }),
    '<html>nope</html>'
  ];
  check('parseR2Manifest: invalid manifests rejected',
    badManifests.every((t) => ota.parseR2Manifest(t) === null));

  // ---- R2-first check: update, mirrors/github untouched ----
  reset();
  const viaR2 = await ota.checkLatest('1.0.6', 'K-Aviqo/jovqo-browser', opts());
  check('check R2-first: update via R2 manifest',
    viaR2.status === 'update' && viaR2.source === 'r2'
      && viaR2.update.version === '9.9.9' && viaR2.update.notes === 'R2 notes',
    JSON.stringify(viaR2).slice(0, 200));
  check('check R2-first: R2 download URLs + GitHub fallback + digest + size',
    viaR2.update.downloadUrl === `${r2Base}/files/jovqo-browser/9.9.9/${ASSET}`
      && viaR2.update.sha256Url === `${r2Base}/files/jovqo-browser/9.9.9/${ASSET}.sha256`
      && viaR2.update.fallbackDownloadUrl
        === `${gh}/K-Aviqo/jovqo-browser/releases/download/v9.9.9/${ASSET}`
      && viaR2.update.expectedSha256 === GOOD_SHA
      && viaR2.update.size === PAYLOAD.length);
  check('check R2-first: mirror/github never consulted',
    mirrorState.hits === 0 && ghState.atomHits === 0 && r2State.manifestHits === 1);

  // ---- R2-first download ----
  const dl = await ota.downloadVerified(viaR2.update, path.join(work, 'dl-r2'),
    { mirrorPrefixes: mirrors, r2BaseUrl: r2Base });
  check('download R2-first: verified from R2 files',
    !!dl && dl.source === 'r2' && dl.shaSource === 'r2'
      && fs.readFileSync(dl.filePath).equals(PAYLOAD)
      && mirrorState.hits === 0 && ghState.dlHits === 0);

  // ---- R2 files down -> mirror fallback ----
  reset(); r2State.filesMode = '404';
  const viaR2b = await ota.checkLatest('1.0.6', 'K-Aviqo/jovqo-browser', opts());
  const dlFallback = await ota.downloadVerified(viaR2b.update,
    path.join(work, 'dl-fallback'), { mirrorPrefixes: mirrors, r2BaseUrl: r2Base });
  check('download fallback: R2 404 -> mirror serves sha + asset',
    !!dlFallback && dlFallback.source !== 'r2'
      && fs.readFileSync(dlFallback.filePath).equals(PAYLOAD)
      && r2State.shaHits >= 1 && r2State.fileHits >= 1 && mirrorState.hits >= 2,
    dlFallback && `source=${dlFallback.source} shaSource=${dlFallback.shaSource}`);

  // ---- invalid R2 manifest -> mirror atom fallback ----
  reset(); r2State.manifestMode = 'version-only';
  const viaMirror = await ota.checkLatest('1.0.6', 'K-Aviqo/jovqo-browser', opts());
  check('check fallback: version-only R2 manifest -> mirror atom',
    viaMirror.status === 'update' && viaMirror.source !== 'r2'
      && viaMirror.update.version === '9.9.9' && mirrorState.hits >= 1);

  // ---- R2 latest: definitive, mirrors untouched ----
  reset(); r2State.version = '1.0.6';
  const latest = await ota.checkLatest('1.0.6', 'K-Aviqo/jovqo-browser', opts());
  check('check R2 latest: latest via R2, mirrors untouched',
    latest.status === 'latest' && latest.source === 'r2' && mirrorState.hits === 0);

  // ---- dummy isolation + noR2 ----
  check('dummy isolation: no R2 URL without explicit override',
    ota.buildR2ManifestUrl('K-Aviqo/jovqo-browser', { githubBase: gh }) === null
      && ota.buildR2ManifestUrl('K-Aviqo/jovqo-browser', { noR2: true }) === null
      && ota.buildR2ManifestUrl('K-Aviqo/jovqo-browser')
        === 'https://jovqo.pages.dev/ota/jovqo-browser.json');
  const noR2Urls = ota.buildSourceUrls(
    'https://github.com/K-Aviqo/jovqo-browser/releases/download/v9.9.9/' + ASSET,
    { noR2: true });
  check('buildSourceUrls noR2: mirrors then direct only',
    noR2Urls.length === 3 && noR2Urls[0].source === 'gh-proxy.com'
      && noR2Urls[2].source === 'direct');

  await Promise.all([r2, github, mirror].map((srv) => new Promise((r) => srv.close(r))));
  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`
    + (failed.length ? ` — FAILURES: ${failed.map((r) => r.name).join('; ')}` : ''));
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(1); });
