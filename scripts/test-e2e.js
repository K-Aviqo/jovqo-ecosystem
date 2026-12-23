'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const net = require('net');
const http = require('http');
const os = require('os');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');

let passed = 0;
let failed = 0;
const spawnedChildren = new Set();
const tempDirs = new Set();
const activeServers = new Set();

function assert(cond, msg) {
  if (cond) { passed++; console.log(`  [PASS] ${msg}`); }
  else { failed++; console.error(`  [FAIL] ${msg}`); }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.add(dir);
  return dir;
}

function req(baseUrl, method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const r = http.request(`${baseUrl}${urlPath}`, {
      method,
      headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        const ct = res.headers['content-type'] || '';
        let json = null;
        if (ct.includes('application/json')) {
          try { json = JSON.parse(raw.toString('utf8')); } catch (_) {}
        }
        resolve({ status: res.statusCode, headers: res.headers, raw, text: raw.toString('utf8'), json });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

async function waitForReady(baseUrl, label, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = '';
  while (Date.now() < deadline) {
    try {
      const r = await req(baseUrl, 'GET', '/api/ecosystem/summary');
      if (r.status === 200 && r.json && r.json.meta && r.json.meta.brand === 'JOVQO') return true;
      lastErr = `HTTP ${r.status}`;
    } catch (e) {
      lastErr = e.message;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`[${label}] Server failed readiness check at ${baseUrl} within ${timeoutMs}ms (${lastErr})`);
}

function killChild(proc) {
  return new Promise((resolve) => {
    if (!proc || proc.exitCode !== null || proc.killed) return resolve();
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    proc.once('exit', finish);
    try { proc.kill('SIGTERM'); } catch (_) { return finish(); }
    setTimeout(() => {
      if (!done) {
        try { proc.kill('SIGKILL'); } catch (_) {}
        finish();
      }
    }, 2000);
  });
}

async function cleanupAll() {
  for (const s of Array.from(activeServers)) {
    try { s.close(); } catch (_) {}
    activeServers.delete(s);
  }
  for (const p of Array.from(spawnedChildren)) {
    await killChild(p);
    spawnedChildren.delete(p);
  }
  for (const d of Array.from(tempDirs)) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) {}
    tempDirs.delete(d);
  }
}

process.on('SIGINT', async () => { await cleanupAll(); process.exit(130); });
process.on('SIGTERM', async () => { await cleanupAll(); process.exit(143); });

function walkFiles(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(p, out);
    else out.push(p);
  }
  return out;
}

/**
 * Checks that text does NOT make false "unlimited" claims for free sources/storage.
 * Negative disclaimers like "绝不标无限", "绝非无限", "Never Claimed Unlimited", "never unlimited" are allowed.
 */
function hasForbiddenUnlimitedClaim(text) {
  const sanitized = String(text || '')
    .replace(/绝不标无限|绝非无限|不得把免费额度写成无限|不标「?无限」?|绝不写“?无限”?|Never Claimed Unlimited|never claim unlimited|never unlimited|not unlimited|non-unlimited/gi, '');
  return /无限制|无限次|无限容量|无限存储|unlimited/i.test(sanitized);
}

/**
 * Local ephemeral HTTP 429 server to verify real rate-limit bilingual error handling (zero fake fallback).
 */
function startRateLimitMockServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((_req, res) => {
      res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '60' });
      res.end(JSON.stringify({ error: 'Too Many Requests' }));
    });
    srv.listen(0, '127.0.0.1', () => {
      activeServers.add(srv);
      resolve({ server: srv, port: srv.address().port });
    });
  });
}

/**
 * Genuine local RFC 3501 IMAP4rev1 Test Server (ephemeral port)
 */
function startRealTestImapServer() {
  return new Promise((resolve) => {
    const sub1 = '=?UTF-8?B?' + Buffer.from('JOVQO 真实 IMAP 收信测试 #1').toString('base64') + '?=';
    const sub2 = '=?UTF-8?B?' + Buffer.from('JOVQO 生态加密邮件验证 #2').toString('base64') + '?=';
    const hdr1 = `From: "Audit Bot" <audit@jovqo.test>\r\nTo: k@jovqo.test\r\nSubject: ${sub1}\r\nDate: Sun, 20 Dec 2026 08:10:00 +0000\r\nMessage-ID: <m1@jovqo.test>\r\n\r\n`;
    const hdr2 = `From: "JOVQO" <k@jovqo.test>\r\nTo: dev@jovqo.test\r\nSubject: ${sub2}\r\nDate: Sun, 20 Dec 2026 09:20:00 +0000\r\nMessage-ID: <m2@jovqo.test>\r\n\r\n`;

    const body2Text = Buffer.from('您好！这是通过真实 RFC 3501 IMAP4rev1 协议收取并 MIME Base64 解码的完整邮件正文。').toString('base64');
    const rawMsg2 = [
      `From: "JOVQO" <k@jovqo.test>`,
      `To: dev@jovqo.test`,
      `Subject: ${sub2}`,
      `Date: Sun, 20 Dec 2026 09:20:00 +0000`,
      `MIME-Version: 1.0`,
      `Content-Type: multipart/mixed; boundary="JVQ_BOUND"`,
      ``,
      `--JVQ_BOUND`,
      `Content-Type: text/plain; charset="UTF-8"`,
      `Content-Transfer-Encoding: base64`,
      ``,
      body2Text,
      `--JVQ_BOUND`,
      `Content-Type: application/octet-stream; name="verify.txt"`,
      `Content-Disposition: attachment; filename="verify.txt"`,
      ``,
      `ATTACHMENT-DATA`,
      `--JVQ_BOUND--`,
      ``
    ].join('\r\n');

    const srv = net.createServer((sock) => {
      let authed = false;
      let buf = '';
      sock.write('* OK JOVQO Local RFC3501 IMAP4rev1 Ready\r\n');
      sock.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        while (buf.includes('\r\n')) {
          const idx = buf.indexOf('\r\n');
          const line = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const sp = line.indexOf(' ');
          if (sp < 0) continue;
          const tag = line.slice(0, sp);
          const cmd = line.slice(sp + 1);
          const up = cmd.toUpperCase();

          if (up.startsWith('LOGIN ')) {
            if (cmd.includes('"tester@jovqo.test"') && cmd.includes('"real-imap-pass"')) {
              authed = true;
              sock.write(`${tag} OK LOGIN completed\r\n`);
            } else {
              sock.write(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`);
            }
          } else if (up.startsWith('LIST ')) {
            if (!authed) { sock.write(`${tag} NO Not authenticated\r\n`); continue; }
            sock.write('* LIST (\\HasNoChildren) "/" "INBOX"\r\n');
            sock.write('* LIST (\\HasNoChildren) "/" "Archive"\r\n');
            sock.write(`${tag} OK LIST completed\r\n`);
          } else if (up.startsWith('SELECT ')) {
            if (!authed) { sock.write(`${tag} NO Not authenticated\r\n`); continue; }
            sock.write('* 2 EXISTS\r\n* 0 RECENT\r\n');
            sock.write(`${tag} OK [READ-WRITE] SELECT completed\r\n`);
          } else if (up.startsWith('UID SEARCH')) {
            sock.write('* SEARCH 101 102\r\n');
            sock.write(`${tag} OK UID SEARCH completed\r\n`);
          } else if (up.startsWith('UID FETCH 101,102')) {
            const b1 = Buffer.byteLength(hdr1);
            const b2 = Buffer.byteLength(hdr2);
            sock.write(`* 1 FETCH (UID 101 FLAGS (\\Seen) RFC822.SIZE 512 BODY[HEADER.FIELDS (FROM TO CC SUBJECT DATE MESSAGE-ID)] {${b1}}\r\n${hdr1})\r\n`);
            sock.write(`* 2 FETCH (UID 102 FLAGS () RFC822.SIZE ${Buffer.byteLength(rawMsg2)} BODY[HEADER.FIELDS (FROM TO CC SUBJECT DATE MESSAGE-ID)] {${b2}}\r\n${hdr2})\r\n`);
            sock.write(`${tag} OK UID FETCH completed\r\n`);
          } else if (up.startsWith('UID FETCH 102')) {
            const bl = Buffer.byteLength(rawMsg2);
            sock.write(`* 2 FETCH (UID 102 BODY[] {${bl}}\r\n${rawMsg2})\r\n`);
            sock.write(`${tag} OK UID FETCH completed\r\n`);
          } else if (up === 'LOGOUT') {
            sock.write('* BYE IMAP4rev1 Server logging out\r\n');
            sock.write(`${tag} OK LOGOUT completed\r\n`);
            sock.end();
          } else {
            sock.write(`${tag} BAD Unknown command\r\n`);
          }
        }
      });
    });
    srv.listen(0, '127.0.0.1', () => {
      activeServers.add(srv);
      resolve({ server: srv, port: srv.address().port });
    });
  });
}

async function runCoreSuiteAgainst(baseUrl, label, imapPort, rateLimitPort) {
  console.log(`\n=== [${label}] 全功能 · 免费源上限 · 隐私开关 · 真驱动安装 · 真 IMAP 收信 (${baseUrl}) ===`);

  const pages = ['/', '/apps/driver/', '/apps/music/', '/apps/video/', '/apps/cloud/', '/apps/mail/', '/apps/maps/'];
  for (const u of pages) {
    const r = await req(baseUrl, 'GET', u);
    assert(r.status === 200 && r.headers['x-jovqo-zero-telemetry'] === 'true' && r.headers['x-jovqo-zero-fake-data'] === 'true', `[${label}] 页面 200 且零遥测/零假数据: ${u}`);
  }

  // 0. Ecosystem summary & quota honesty check
  const sum = await req(baseUrl, 'GET', '/api/ecosystem/summary');
  assert(sum.status === 200 && sum.json && sum.json.quotas && !hasForbiddenUnlimitedClaim(JSON.stringify(sum.json.quotas)), `[${label}] /api/ecosystem/summary 额度表不含“无限/无限制/unlimited”虚假表述`);

  // 1. Unified Privacy Controls: Default State -> Strict Offline Mode Block -> Revoke Credentials
  const priv0 = await req(baseUrl, 'GET', '/api/privacy/state');
  assert(priv0.status === 200 && priv0.json.offlineMode === false && priv0.json.defaultOutbound === 'zero-idle-on-demand-only', `[${label}] 隐私默认状态为按需外联(零后台静默请求)且可查`);

  const privOn = await req(baseUrl, 'PATCH', '/api/privacy/settings', { offlineMode: true });
  assert(privOn.status === 200 && privOn.json.offlineMode === true, `[${label}] 严格离线模式开关成功启用`);

  const blkMusic = await req(baseUrl, 'GET', '/api/music/search?provider=itunes&q=Chopin');
  assert(blkMusic.status === 403 && blkMusic.json && blkMusic.json.offlineBlocked === true && Boolean(blkMusic.json.errorZh) && Boolean(blkMusic.json.errorEn), `[${label}] 严格离线模式实时拦截外联音乐 API 并返回双语提示 (HTTP 403)`);

  const blkMaps = await req(baseUrl, 'GET', '/api/maps/search?q=Tokyo');
  assert(blkMaps.status === 403 && blkMaps.json && blkMaps.json.offlineBlocked === true, `[${label}] 严格离线模式实时拦截外联地图 Nominatim (HTTP 403)`);

  const blkImap = await req(baseUrl, 'POST', '/api/mail/imap/sync', { host: 'imap.example.com', port: 993, secure: true, user: 'a@b.c', pass: 'x' });
  assert(blkImap.status === 403 && blkImap.json && blkImap.json.offlineBlocked === true, `[${label}] 严格离线模式实时拦截外联 IMAP 服务器 (HTTP 403)`);

  const privOff = await req(baseUrl, 'PATCH', '/api/privacy/settings', { offlineMode: false });
  assert(privOff.status === 200 && privOff.json.offlineMode === false, `[${label}] 严格离线模式可正常关闭恢复`);

  // Credential revocation roundtrip
  await req(baseUrl, 'PATCH', '/api/music/config', { jamendoClientId: 'test-jam-key-999' });
  await req(baseUrl, 'PATCH', '/api/video/config', { pexelsApiKey: 'test-px-key-999' });
  await req(baseUrl, 'PATCH', '/api/mail/config', { imapHost: 'imap.test', imapUser: 'u', imapPass: 'secret-imap' });
  const rev = await req(baseUrl, 'POST', '/api/privacy/revoke-credentials');
  const mAfter = await req(baseUrl, 'GET', '/api/music/state');
  const vAfter = await req(baseUrl, 'GET', '/api/video/state');
  const mlAfter = await req(baseUrl, 'GET', '/api/mail/state');
  assert(
    rev.status === 200 && rev.json.ok === true &&
    mAfter.json.config.jamendoClientId === '' &&
    vAfter.json.config.pexelsApiKey === '' &&
    mlAfter.json.imap.hasPass === false,
    `[${label}] 一键撤销全部本地第三方密钥/IMAP密码生效`
  );

  // 2. Real HTTP 429 rate-limit honest bilingual degradation test (Node.js)
  if (label === 'Node.js' && rateLimitPort) {
    const rl = await req(baseUrl, 'POST', '/api/cloud/remote/test', {
      provider: 'webdav',
      endpoint: `http://127.0.0.1:${rateLimitPort}/dav/`,
      username: 'u',
      password: 'p'
    });
    assert(
      rl.status === 429 && rl.json && rl.json.limitReached === true &&
      Boolean(rl.json.errorZh) && Boolean(rl.json.errorEn) &&
      Boolean(rl.json.fallbackZh) && Boolean(rl.json.fallbackEn),
      `[${label}] 触及上游 HTTP 429 限流时诚实返回双语限流与降级提示（不造假成功）`
    );
  }

  // 3. Driver real OS hardware probe + REAL OS install/verify check
  const drv = await req(baseUrl, 'GET', '/api/driver/state');
  assert(drv.status === 200 && drv.json.host.cpuCores > 0 && drv.json.installerCapabilities && drv.json.installerCapabilities.mechanisms.length > 0, `[${label}] 驱动工具返回真实硬件与原生系统安装机制`);

  const badInst = await req(baseUrl, 'POST', '/api/driver/install', { method: 'linux_apt', packageName: 'jovqo-nonexistent-driver-xyz999' });
  assert(badInst.status === 422 && badInst.json.installed === false && badInst.json.verified === false && badInst.json.exitCode !== 0, `[${label}] 驱动真安装对不存在套件诚实回报失败 (Exit ${badInst.json && badInst.json.exitCode}，绝不假装成功)`);

  if (drv.json.installerCapabilities.elevated && label === 'Node.js') {
    const realInst = await req(baseUrl, 'POST', '/api/driver/install', { method: 'linux_apt', packageName: 'usbutils' });
    if (realInst.status === 200) {
      assert(realInst.json.installed === true && realInst.json.verified === true && realInst.json.verificationOutput.includes('install ok installed'), `[${label}] 驱动真安装执行系统 apt-get 并经 dpkg-query 验证通过 (${realInst.json.verificationOutput})`);
    } else {
      assert(realInst.json.command.includes('apt-get install -y usbutils') && typeof realInst.json.exitCode === 'number', `[${label}] 驱动真安装实调 OS apt-get 并如实返回系统状态 (Exit ${realInst.json.exitCode})`);
    }
  }

  // 4. Mail REAL RFC 3501 IMAP4rev1 test
  const badImap = await req(baseUrl, 'POST', '/api/mail/imap/sync', {
    host: '127.0.0.1', port: imapPort, secure: false, user: 'tester@jovqo.test', pass: 'wrong-pass', mailbox: 'INBOX'
  });
  assert(badImap.status === 502 && String(badImap.json.error || '').includes('AUTHENTICATIONFAILED'), `[${label}] IMAP 错误密码正确遭服务器拒绝`);

  const sync = await req(baseUrl, 'POST', '/api/mail/imap/sync', {
    host: '127.0.0.1', port: imapPort, secure: false, user: 'tester@jovqo.test', pass: 'real-imap-pass', mailbox: 'INBOX'
  });
  assert(sync.status === 200 && sync.json.totalExists === 2 && sync.json.fetchedCount === 2 && sync.json.mailboxes.includes('Archive'), `[${label}] IMAP 实连登录并收取收件箱 2 封邮件 + 发现远端目录`);

  const targetMsg = sync.json.messages.find((m) => m.imapUid === '102');
  assert(Boolean(targetMsg) && targetMsg.subject === 'JOVQO 生态加密邮件验证 #2', `[${label}] IMAP RFC-2047 UTF-8 Base64 中文主题解码正确`);

  const fullBody = await req(baseUrl, 'POST', '/api/mail/imap/fetch-body', {
    messageId: targetMsg.id, host: '127.0.0.1', port: imapPort, secure: false, user: 'tester@jovqo.test', pass: 'real-imap-pass'
  });
  assert(
    fullBody.status === 200 &&
    fullBody.json.message.bodyFetched === true &&
    fullBody.json.message.body.includes('RFC 3501 IMAP4rev1') &&
    Array.isArray(fullBody.json.message.attachments) &&
    fullBody.json.message.attachments.some((a) => a.name === 'verify.txt'),
    `[${label}] IMAP UID FETCH BODY.PEEK[] 真实读取完整 MIME 中文正文与附件 (verify.txt)`
  );

  // 5. Cloud real AES-256-GCM encryption/decryption roundtrip
  const up = await req(baseUrl, 'POST', '/api/cloud/upload', { name: 'e2e.txt', mime: 'text/plain', textContent: 'JOVQO-AES-VERIFY' });
  assert(up.status === 201, `[${label}] 云盘真实写入文件成功`);
  const fid = up.json.file.id;
  const enc = await req(baseUrl, 'POST', `/api/cloud/files/${fid}/encrypt`, { passphrase: 'secret-key-2026' });
  assert(enc.status === 200 && enc.json.file.encrypted === true, `[${label}] 云盘 AES-256-GCM 加密成功`);
  const badDec = await req(baseUrl, 'POST', `/api/cloud/files/${fid}/encrypt`, { passphrase: 'bad-key' });
  assert(badDec.status === 403, `[${label}] 云盘错误口令被认证拦截 (403)`);
  const dec = await req(baseUrl, 'POST', `/api/cloud/files/${fid}/encrypt`, { passphrase: 'secret-key-2026' });
  assert(dec.status === 200 && dec.json.file.encrypted === false, `[${label}] 云盘正确口令解密还原`);
  const rd = await req(baseUrl, 'GET', `/api/cloud/files/${fid}/content`);
  assert(rd.text === 'JOVQO-AES-VERIFY', `[${label}] 云盘解密内容 100% 一致`);
  await req(baseUrl, 'DELETE', `/api/cloud/files/${fid}`);
}

async function run() {
  console.log('====================================================================');
  console.log('  JOVQO 生态系统自拉起 E2E 自动化验证（零人工预启动 · 独立临时隔离）');
  console.log('====================================================================');

  console.log('\n=== 1. 静态语法、6 客户端范围、双语模块、零“无限”声明与文档合规审计 ===');
  for (const removed of ['erp', 'browser', 'ime', 'vpn']) {
    assert(!fs.existsSync(path.join(ROOT, 'public', 'apps', removed)), `范围外目录已移除: public/apps/${removed}`);
  }
  const htmlFiles = walkFiles(path.join(ROOT, 'public')).filter((f) => f.endsWith('.html'));
  assert(htmlFiles.length === 7, `严格仅含 7 个 HTML 页面 (Hub + 6 客户端，实测 ${htmlFiles.length})`);
  for (const hf of htmlFiles) {
    const html = fs.readFileSync(hf, 'utf8');
    const rel = path.relative(ROOT, hf);
    let ok = true;
    for (const m of html.matchAll(/<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi)) {
      if (!m[1].trim()) continue;
      try { new vm.Script(m[1], { filename: rel }); } catch (e) { ok = false; console.error(rel, e.message); }
    }
    assert(ok, `HTML 内联 JS 语法检查通过: ${rel}`);
    assert(!/<(?:script|link|img)[^>]+(?:src|href)=["']https?:\/\//i.test(html), `零遥测静态审计通过: ${rel}`);
    assert(html.includes('/js/jovqo-i18n.js') && html.includes('/js/jovqo-core.js'), `双语/额度/隐私共享模块已接入: ${rel}`);
    assert(!hasForbiddenUnlimitedClaim(html), `页面未把免费额度写成“无限/unlimited”: ${rel}`);
  }

  // Evaluate jovqo-i18n.js in sandbox to verify QUOTA_CATALOG & PRIVACY_SECTIONS
  const i18nSrc = fs.readFileSync(path.join(ROOT, 'public', 'js', 'jovqo-i18n.js'), 'utf8');
  const i18nCtx = {
    window: {},
    localStorage: { getItem: () => 'zh-CN', setItem: () => {} },
    document: { documentElement: {}, querySelectorAll: () => [] },
    addEventListener: () => {},
    dispatchEvent: () => {},
    CustomEvent: function () {}
  };
  i18nCtx.window = i18nCtx;
  vm.runInNewContext(i18nSrc, i18nCtx);
  const catalog = i18nCtx.window.JOVQO_I18N.QUOTA_CATALOG;
  const requiredProducts = ['driver', 'music', 'video', 'cloud', 'mail', 'maps'];
  let catalogComplete = true;
  for (const pid of requiredProducts) {
    const items = catalog[pid];
    if (!Array.isArray(items) || items.length === 0) { catalogComplete = false; break; }
    for (const it of items) {
      for (const field of ['source', 'license', 'auth', 'limit', 'degradation']) {
        if (!it[field] || !it[field]['zh-CN'] || !it[field].en) catalogComplete = false;
      }
    }
  }
  assert(catalogComplete, 'QUOTA_CATALOG 完整覆盖 6 大客户端的全部免费源（双语来源/许可/认证/上限/降级）');
  assert(!hasForbiddenUnlimitedClaim(i18nSrc), 'jovqo-i18n.js 无“无限/无限制/unlimited”虚假表述');
  const privSec = i18nCtx.window.JOVQO_I18N.PRIVACY_SECTIONS;
  assert(
    privSec && privSec['zh-CN'] && privSec.en &&
    Array.isArray(privSec['zh-CN'].items) && privSec['zh-CN'].items.length >= 4 &&
    Array.isArray(privSec.en.items) && privSec.en.items.length >= 4,
    '共同隐私说明完整覆盖简中与 English 的默认外联、本地存储、第三方服务、开关与撤销 4 大模块'
  );

  const storeSrc = fs.readFileSync(path.join(ROOT, 'server', 'store.js'), 'utf8');
  assert(!hasForbiddenUnlimitedClaim(storeSrc), 'server/store.js 额度定义无“无限/无限制/unlimited”');

  const privacyDoc = path.join(ROOT, 'PRIVACY.md');
  const readmeDoc = path.join(ROOT, 'README.md');
  assert(fs.existsSync(privacyDoc) && fs.readFileSync(privacyDoc, 'utf8').includes('English'), 'PRIVACY.md 存在且包含简体中文与 English 双语共同隐私说明');
  assert(fs.existsSync(readmeDoc) && !hasForbiddenUnlimitedClaim(fs.readFileSync(readmeDoc, 'utf8')), 'README.md 存在且明示各免费源上限、无“无限”表述');

  // 2. Verify Windows PE32+ .exe binary format
  console.log('\n=== 2. 独立双击 Windows EXE 格式与签名检查 ===');
  const winExe = path.join(ROOT, 'dist', 'JOVQO-Ecosystem-v1.0.3-win64.exe');
  assert(fs.existsSync(winExe), '已生成 dist/JOVQO-Ecosystem-v1.0.3-win64.exe');
  if (fs.existsSync(winExe)) {
    const buf = fs.readFileSync(winExe);
    const peOff = buf.readUInt32LE(0x3c);
    const isMZ = buf[0] === 0x4d && buf[1] === 0x5a;
    const isPE = buf.subarray(peOff, peOff + 4).toString('binary') === 'PE\x00\x00';
    const machine = buf.readUInt16LE(peOff + 4);
    assert(isMZ && isPE && machine === 0x8664 && buf.length > 4 * 1024 * 1024, `win64.exe 为有效 PE32+ x86-64 Windows 独立执行档 (${(buf.length / 1048576).toFixed(2)} MB)`);
  }

  let nodeTmpDir = null;
  let goTmpDir = null;

  try {
    // 3. Auto-bootstrap ephemeral dependencies + Node.js server
    console.log('\n=== 3. 自拉起依赖与 Node.js 服务（自动选空闲端口 + 独立临时数据目录）===');
    const imapTest = await startRealTestImapServer();
    const rateLimitTest = await startRateLimitMockServer();
    const nodePort = await getFreePort();
    nodeTmpDir = makeTempDir('jovqo-e2e-node-');
    const nodeIconsDir = path.join(nodeTmpDir, 'icons');

    const nodeProc = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(nodePort), JOVQO_DATA_DIR: nodeTmpDir, JOVQO_ICONS_DIR: nodeIconsDir },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    spawnedChildren.add(nodeProc);

    const nodeBase = `http://127.0.0.1:${nodePort}`;
    await waitForReady(nodeBase, 'Node.js');
    assert(true, `Node.js 服务自拉起就绪: ${nodeBase} (隔离目录 ${path.basename(nodeTmpDir)})`);

    await runCoreSuiteAgainst(nodeBase, 'Node.js', imapTest.port, rateLimitTest.port);

    // 4. Auto-bootstrap Standalone Native Go Binary (same codebase as win64.exe)
    const linuxBin = path.join(ROOT, 'dist', 'JOVQO-Ecosystem-v1.0.3-linux-amd64');
    assert(fs.existsSync(linuxBin), '已生成同源独立执行档 dist/JOVQO-Ecosystem-v1.0.3-linux-amd64');
    if (fs.existsSync(linuxBin)) {
      console.log('\n=== 4. 自拉起同源原生 Go 独立执行档（自动选空闲端口 + 独立临时目录）===');
      const goPort = await getFreePort();
      goTmpDir = makeTempDir('jovqo-e2e-go-');
      const goProc = spawn(linuxBin, [], {
        cwd: ROOT,
        env: { ...process.env, PORT: String(goPort), JOVQO_NO_BROWSER: '1', JOVQO_DATA_DIR: goTmpDir },
        stdio: ['ignore', 'pipe', 'pipe']
      });
      spawnedChildren.add(goProc);

      const goBase = `http://127.0.0.1:${goPort}`;
      await waitForReady(goBase, 'Standalone-Native-Go');
      assert(true, `原生 Go 独立服务自拉起就绪: ${goBase} (隔离目录 ${path.basename(goTmpDir)})`);

      await runCoreSuiteAgainst(goBase, 'Standalone-Native-Go', imapTest.port, null);
    }
  } finally {
    await cleanupAll();
  }

  console.log('\n=== 5. 自动清理进程与临时数据验证 ===');
  assert(spawnedChildren.size === 0 && activeServers.size === 0, '所有自拉起子进程与本地测试服务已完全终止');
  assert((!nodeTmpDir || !fs.existsSync(nodeTmpDir)) && (!goTmpDir || !fs.existsSync(goTmpDir)), '所有临时测试数据目录已彻底清理无残留');

  console.log(`\n=== 总验证结果：通过 ${passed} 项，失败 ${failed} 项 ===`);
  if (failed > 0) process.exit(1);
}

run().catch(async (err) => {
  console.error('[E2E Fatal]', err);
  await cleanupAll();
  process.exit(1);
});
