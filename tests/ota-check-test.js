'use strict';
/*
 * JOVQO OTA checkLatest dummy test — no REST API path.
 * Local HTTP servers simulate github.com (releases/latest redirect,
 * releases.atom, release download + .sha256, legacy Releases JSON for the
 * apiBase dummy override) and two mirror prefixes. No real GitHub access.
 * Covers: redirect tag parsing, asset URL construction from the template,
 * mirror-atom fallback, direct-atom fallback, prerelease skipping,
 * all-404 -> no_release, all-fail -> error with attempts, bad tag,
 * verified download from constructed URLs, legacy apiBase compatibility.
 * Run: node tests/ota-check-test.js   (exit 0 = all pass)
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

function loadOta() {
  const candidates = [
    process.env.JOVQO_OTA_MODULE,
    path.join(__dirname, '..', 'src', 'main', 'ota.js'), // jovqo-browser
    path.join(__dirname, '..', 'server', 'lib', 'ota.js') // jovqo-ecosystem
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return require(c);
  throw new Error('ota.js not found next to tests/');
}
const ota = loadOta();

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const PAYLOAD = Buffer.from('JOVQO OTA dummy asset payload\n'.repeat(32));

const scenario = {
  latestMode: 'redirect', // redirect|404|403|200|badtag
  tag: 'v1.0.3',
  atomMode: 'ok', // ok|404|empty|garbage|500
  atomEntries: [{ tag: 'v1.0.3', title: 'JOVQO v1.0.3' }],
  shaOk: true,
  legacyWithSha: true,
  atomHits: 0
};

function atomXml(entries) {
  const body = entries.map((e) => `<entry>
    <id>tag:github.com,2008:Repository/1/${e.tag}</id>
    <link rel="alternate" type="text/html" href="https://github.com/K-Aviqo/jovqo-browser/releases/tag/${e.tag}"/>
    <title>${e.title}</title>
    <updated>2026-12-23T00:00:00Z</updated>
    <content type="html">&lt;p&gt;Faster &amp;amp; stabler.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Fix A&lt;/li&gt;&lt;li&gt;Fix B&lt;/li&gt;&lt;/ul&gt;</content>
  </entry>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom"><title>Releases</title>${body}</feed>`;
}

function serveAtom(res, mode, entries) {
  if (mode === '404') { res.writeHead(404); return res.end('not found'); }
  if (mode === '500') { res.writeHead(500); return res.end('boom'); }
  if (mode === 'garbage') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html>mirror error page</html>'); }
  if (mode === 'empty') {
    res.writeHead(200, { 'Content-Type': 'application/atom+xml' });
    return res.end(atomXml([]));
  }
  res.writeHead(200, { 'Content-Type': 'application/atom+xml' });
  return res.end(atomXml(entries));
}

// Dummy github.com
const github = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const p = u.pathname;
  let m;
  if ((m = p.match(/^\/([\w.-]+)\/([\w.-]+)\/releases\/latest$/))) {
    if (scenario.latestMode === '404') { res.writeHead(404); return res.end('not found'); }
    if (scenario.latestMode === '403') { res.writeHead(403); return res.end('rate limited'); }
    if (scenario.latestMode === '200') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html>no redirect</html>'); }
    const tag = scenario.latestMode === 'badtag' ? 'release-2026' : scenario.tag;
    res.writeHead(302, { Location: `https://github.com/${m[1]}/${m[2]}/releases/tag/${tag}` });
    return res.end();
  }
  if (/^\/[\w.-]+\/[\w.-]+\/releases\.atom$/.test(p)) {
    scenario.atomHits++;
    return serveAtom(res, scenario.atomMode, scenario.atomEntries);
  }
  if ((m = p.match(/^\/[\w.-]+\/[\w.-]+\/releases\/download\/([^/]+)\/([^/]+)$/))) {
    const name = decodeURIComponent(m[2]);
    if (name.endsWith('.sha256')) {
      const hex = scenario.shaOk ? sha256(PAYLOAD) : '0'.repeat(64);
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end(`${hex}  ${name.replace(/\.sha256$/, '')}\n`);
    }
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': PAYLOAD.length });
    return res.end(PAYLOAD);
  }
  if (/^\/repos\/[\w.-]+\/[\w.-]+\/releases\/latest$/.test(p)) {
    // Legacy Releases JSON (apiBase dummy override only).
    const base = `http://127.0.0.1:${github.address().port}`;
    const assets = [{ name: 'legacy-asset.zip', size: PAYLOAD.length, browser_download_url: `${base}/legacy/legacy-asset.zip` }];
    if (scenario.legacyWithSha) {
      assets.push({ name: 'legacy-asset.zip.sha256', size: 80, browser_download_url: `${base}/legacy/legacy-asset.zip.sha256` });
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      tag_name: 'v9.9.9', name: 'Legacy v9.9.9', body: 'legacy notes', draft: false,
      published_at: '2026-12-23T00:00:00Z', html_url: `${base}/releases/v9.9.9`, assets
    }));
  }
  res.writeHead(404); res.end('not found');
});

// Dummy mirror: receives /<full original URL>, serves atom per its scenario.
function makeMirror(state) {
  return http.createServer((req, res) => {
    state.hits++;
    let pathname = '';
    try { pathname = new URL(decodeURIComponent(req.url.slice(1))).pathname; } catch (_) { /* garbage */ }
    if (!/\/releases\.atom$/.test(pathname)) { res.writeHead(404); return res.end('mirror: only atom'); }
    return serveAtom(res, state.mode, state.entries);
  });
}
const mirror1State = { mode: 'garbage', entries: [{ tag: 'v1.0.4', title: 'Mirror One v1.0.4' }], hits: 0 };
const mirror2State = { mode: 'ok', entries: [{ tag: 'v1.0.4', title: 'JOVQO Browser v1.0.4' }], hits: 0 };
const mirror1 = makeMirror(mirror1State);
const mirror2 = makeMirror(mirror2State);

async function main() {
  await Promise.all([github, mirror1, mirror2].map((srv) => new Promise((r) => srv.listen(0, '127.0.0.1', r))));
  const gh = `http://127.0.0.1:${github.address().port}`;
  const mirrors = [mirror1, mirror2].map((srv) => `http://127.0.0.1:${srv.address().port}/`);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'jovqo-ota-check-test-'));
  console.log(`dummy github: ${gh}  mirrors: ${mirrors.join(' ')}  workdir: ${work}\n`);
  const reset = () => {
    scenario.latestMode = 'redirect'; scenario.tag = 'v1.0.3';
    scenario.atomMode = 'ok'; scenario.atomEntries = [{ tag: 'v1.0.3', title: 'JOVQO v1.0.3' }];
    scenario.shaOk = true; scenario.legacyWithSha = true; scenario.atomHits = 0;
    mirror1State.mode = 'garbage'; mirror2State.mode = 'ok';
    mirror1State.hits = 0; mirror2State.hits = 0;
  };

  // ---- 1. redirect path: tag from Location, URLs from template ----
  reset();
  const found = await ota.checkLatest('1.0.2', 'K-Aviqo/jovqo-browser', { githubBase: gh });
  check('redirect: update found via direct', found.status === 'update' && found.source === 'direct',
    `status=${found.status} source=${found.source}`);
  check('redirect: version 1.0.3', found.update && found.update.version === '1.0.3' && found.update.tag === 'v1.0.3');
  check('redirect: asset name from default template',
    found.update && found.update.assetName === 'jovqo-browser-windows-v1.0.3.zip',
    found.update && found.update.assetName);
  check('redirect: download URL constructed',
    found.update && found.update.downloadUrl
      === `${gh}/K-Aviqo/jovqo-browser/releases/download/v1.0.3/jovqo-browser-windows-v1.0.3.zip`,
    found.update && found.update.downloadUrl);
  check('redirect: sha256 URL + name constructed',
    found.update && found.update.sha256Url === `${found.update.downloadUrl}.sha256`
      && found.update.sha256Name === 'jovqo-browser-windows-v1.0.3.zip.sha256');
  check('redirect: expectedSha256 null, notes empty, htmlUrl set',
    found.update && found.update.expectedSha256 === null && found.update.notes === ''
      && found.update.htmlUrl === `${gh}/K-Aviqo/jovqo-browser/releases/tag/v1.0.3`);

  const eco = await ota.checkLatest('1.0.2', 'K-Aviqo/jovqo-ecosystem', {
    githubBase: gh, assetNameTemplate: '{repoName}-windows-v{version}.zip'
  });
  check('redirect: ecosystem asset name from explicit template',
    eco.update && eco.update.assetName === 'jovqo-ecosystem-windows-v1.0.3.zip',
    eco.update && eco.update.assetName);

  const custom = await ota.checkLatest('1.0.2', 'K-Aviqo/jovqo-browser', {
    githubBase: gh, assetNameTemplate: '{owner}-{repoName}-{tag}.zip'
  });
  check('template: {owner}/{tag} placeholders',
    custom.update && custom.update.assetName === 'K-Aviqo-jovqo-browser-v1.0.3.zip',
    custom.update && custom.update.assetName);
  const badTpl = await ota.checkLatest('1.0.2', 'K-Aviqo/jovqo-browser', {
    githubBase: gh, assetNameTemplate: '{nope}.zip'
  });
  check('template: unknown placeholder refused',
    badTpl.status === 'error' && badTpl.reason === 'bad_asset_template' && !badTpl.update);
  const slashTpl = await ota.checkLatest('1.0.2', 'K-Aviqo/jovqo-browser', {
    githubBase: gh, assetNameTemplate: 'sub/dir.zip'
  });
  check('template: path separator refused',
    slashTpl.status === 'error' && slashTpl.reason === 'bad_asset_template');

  // ---- 2. redirect path: already latest ----
  const same = await ota.checkLatest('1.0.3', 'K-Aviqo/jovqo-browser', { githubBase: gh });
  check('redirect: same version -> latest', same.status === 'latest' && same.latestVersion === '1.0.3' && !same.update);
  const newer = await ota.checkLatest('2.0.0', 'K-Aviqo/jovqo-browser', { githubBase: gh });
  check('redirect: older release -> latest', newer.status === 'latest' && !newer.update);

  // ---- 3. mirror atom fallback (redirect 403, mirror1 garbage, mirror2 ok) ----
  reset(); scenario.latestMode = '403';
  const viaMirror = await ota.checkLatest('1.0.2', 'K-Aviqo/jovqo-browser',
    { githubBase: gh, mirrorPrefixes: mirrors });
  check('mirror atom: update found after redirect 403 + garbage mirror',
    viaMirror.status === 'update' && viaMirror.update.version === '1.0.4',
    `status=${viaMirror.status} source=${viaMirror.source}`);
  check('mirror atom: source is a mirror, both mirrors tried in order',
    viaMirror.source !== 'direct' && viaMirror.source !== 'direct-atom'
      && mirror1State.hits === 1 && mirror2State.hits === 1);
  check('mirror atom: notes stripped to plain text',
    viaMirror.update && viaMirror.update.notes.includes('Faster & stabler.')
      && viaMirror.update.notes.includes('Fix A') && !viaMirror.update.notes.includes('<p>'),
    viaMirror.update && JSON.stringify(viaMirror.update.notes));
  check('mirror atom: title + publishedAt carried',
    viaMirror.update && viaMirror.update.name === 'JOVQO Browser v1.0.4'
      && viaMirror.update.publishedAt === '2026-12-23T00:00:00Z');
  check('mirror atom: download URL still canonical githubBase URL',
    viaMirror.update && viaMirror.update.downloadUrl
      === `${gh}/K-Aviqo/jovqo-browser/releases/download/v1.0.4/jovqo-browser-windows-v1.0.4.zip`);

  // ---- 4. direct atom fallback (redirect 404, mirrors 404, direct atom ok) ----
  reset(); scenario.latestMode = '404';
  mirror1State.mode = '404'; mirror2State.mode = '404';
  scenario.atomEntries = [{ tag: 'v1.0.5', title: 'JOVQO v1.0.5' }];
  const viaDirectAtom = await ota.checkLatest('1.0.2', 'K-Aviqo/jovqo-browser',
    { githubBase: gh, mirrorPrefixes: mirrors });
  check('direct atom: update found as last resort',
    viaDirectAtom.status === 'update' && viaDirectAtom.source === 'direct-atom'
      && viaDirectAtom.update.version === '1.0.5',
    `status=${viaDirectAtom.status} source=${viaDirectAtom.source}`);

  // ---- 5. atom prerelease entries are skipped (latest semantics) ----
  reset(); scenario.latestMode = '403';
  scenario.atomEntries = [
    { tag: 'v1.0.6-beta.1', title: 'Beta' },
    { tag: 'v1.0.5', title: 'Stable v1.0.5' }
  ];
  const stable = await ota.checkLatest('1.0.2', 'K-Aviqo/jovqo-browser',
    { githubBase: gh, noMirrors: true });
  check('atom: prerelease skipped, newest stable chosen',
    stable.status === 'update' && stable.update.version === '1.0.5',
    `status=${stable.status} version=${stable.update && stable.update.version}`);

  // ---- 6. all sources 404 -> no_release ----
  reset(); scenario.latestMode = '404'; scenario.atomMode = '404';
  mirror1State.mode = '404'; mirror2State.mode = '404';
  const none = await ota.checkLatest('1.0.2', 'K-Aviqo/jovqo-browser',
    { githubBase: gh, mirrorPrefixes: mirrors });
  check('no_release: all 404 -> no_release with attempts',
    none.status === 'no_release' && !none.update
      && Array.isArray(none.attempts) && none.attempts.length === 4
      && none.attempts.every((a) => a.status === 404),
    `status=${none.status} attempts=${JSON.stringify(none.attempts)}`);

  // empty atom feeds count as no-release signals too
  reset(); scenario.latestMode = '404'; scenario.atomMode = 'empty';
  mirror1State.mode = 'empty'; mirror2State.mode = 'empty';
  const empty = await ota.checkLatest('1.0.2', 'K-Aviqo/jovqo-browser',
    { githubBase: gh, mirrorPrefixes: mirrors });
  check('no_release: empty atom feeds -> no_release', empty.status === 'no_release' && !empty.update);

  // ---- 7. all sources fail differently -> error with attempts ----
  reset(); scenario.latestMode = '403'; scenario.atomMode = '500';
  mirror1State.mode = '500'; mirror2State.mode = 'garbage';
  const failed = await ota.checkLatest('1.0.2', 'K-Aviqo/jovqo-browser',
    { githubBase: gh, mirrorPrefixes: mirrors });
  check('error: all fail -> error, attempts cover every source',
    failed.status === 'error' && Array.isArray(failed.attempts) && failed.attempts.length === 4
      && failed.attempts[0].source === 'direct' && failed.attempts[3].source === 'direct-atom',
    `status=${failed.status} attempts=${JSON.stringify(failed.attempts)}`);
  check('error: message carries attempt summary',
    /direct: HTTP 403/.test(failed.messageEn) && /direct-atom: HTTP 500/.test(failed.messageEn),
    failed.messageEn);

  // unreachable githubBase + no mirrors -> network error, still attempts
  const dead = await ota.checkLatest('1.0.2', 'K-Aviqo/jovqo-browser',
    { githubBase: 'http://127.0.0.1:1', noMirrors: true, checkTimeoutMs: 2000 });
  check('error: unreachable -> error with attempts, no invented version',
    dead.status === 'error' && dead.attempts.length === 2 && !dead.update);

  // ---- 8. unparseable latest tag is authoritative, atom not consulted ----
  reset(); scenario.latestMode = 'badtag';
  const badTag = await ota.checkLatest('1.0.2', 'K-Aviqo/jovqo-browser', { githubBase: gh });
  check('bad tag: error bad_version, atom not consulted',
    badTag.status === 'error' && badTag.reason === 'bad_version' && scenario.atomHits === 0);

  // ---- 9. buildSourceUrls: github.com only gets mirrors ----
  const ghUrls = ota.buildSourceUrls('https://github.com/K-Aviqo/jovqo-browser/releases.atom');
  check('buildSourceUrls: github.com direct + 3 mirrors in order',
    ghUrls.length === 4 && ghUrls[0].source === 'direct'
      && ghUrls[1].url === 'https://gh-proxy.com/https://github.com/K-Aviqo/jovqo-browser/releases.atom'
      && ghUrls[2].source === 'gh-proxy.org' && ghUrls[3].source === 'ghfast.top');
  const otherUrls = ota.buildSourceUrls('https://example.com/file.zip');
  check('buildSourceUrls: non-github host never mirrored',
    otherUrls.length === 1 && otherUrls[0].source === 'direct');
  check('buildSourceUrls: noMirrors disables fallback',
    ota.buildSourceUrls('https://github.com/a/b/releases.atom', { noMirrors: true }).length === 1);
  check('defaults: github base + asset template',
    ota.DEFAULT_GITHUB_BASE === 'https://github.com'
      && ota.DEFAULT_ASSET_NAME_TEMPLATE === '{repoName}-windows-v{version}.zip'
      && ota.buildAssetName(null, 'K-Aviqo/jovqo-ecosystem', '1.0.3', 'v1.0.3')
        === 'jovqo-ecosystem-windows-v1.0.3.zip');
  check('parseReleaseAtom: garbage -> null, empty feed -> tag null',
    ota.parseReleaseAtom('<html>nope</html>') === null
      && ota.parseReleaseAtom(atomXml([])).tag === null);

  // ---- 10. verified download from constructed URLs ----
  reset();
  const dlCheck = await ota.checkLatest('1.0.2', 'K-Aviqo/jovqo-browser', { githubBase: gh });
  const dl = await ota.downloadVerified(dlCheck.update, path.join(work, 'downloads'));
  check('download: constructed URL asset downloads + verifies',
    !!dl && fs.readFileSync(dl.filePath).equals(PAYLOAD) && dl.sha256 === sha256(PAYLOAD));
  scenario.shaOk = false;
  const badDl = await ota.downloadVerified(dlCheck.update, path.join(work, 'downloads-bad'));
  check('download: .sha256 mismatch -> null, file deleted',
    badDl === null
      && !fs.existsSync(path.join(work, 'downloads-bad', dlCheck.update.assetName)));
  scenario.shaOk = true;

  // ---- 11. legacy apiBase dummy path still works ----
  reset();
  const legacy = await ota.checkLatest('1.0.0', 'K-Aviqo/jovqo-browser', { apiBase: gh });
  check('legacy apiBase: JSON release parsed',
    legacy.status === 'update' && legacy.update.version === '9.9.9'
      && legacy.update.assetName === 'legacy-asset.zip'
      && legacy.update.notes === 'legacy notes');
  scenario.legacyWithSha = false;
  const legacyNoSha = await ota.checkLatest('1.0.0', 'K-Aviqo/jovqo-browser', { apiBase: gh });
  check('legacy apiBase: missing .sha256 still refused at check',
    legacyNoSha.status === 'error' && legacyNoSha.reason === 'missing_sha256');
  scenario.legacyWithSha = true;

  // ---- 12. cancellation ----
  const pre = new AbortController(); pre.abort();
  const cancelled = await ota.checkLatest('1.0.2', 'K-Aviqo/jovqo-browser',
    { githubBase: gh, signal: pre.signal });
  check('cancel: pre-aborted check -> cancelled error',
    cancelled.status === 'error' && cancelled.reason === 'cancelled');

  github.close(); mirror1.close(); mirror2.close();
  const failures = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failures.length}/${results.length} passed`
    + (failures.length ? ` — FAILURES: ${failures.map((f) => f.name).join('; ')}` : ''));
  process.exit(failures.length ? 1 : 0);
}

main().catch((err) => { console.error('TEST CRASH:', err); process.exit(2); });
