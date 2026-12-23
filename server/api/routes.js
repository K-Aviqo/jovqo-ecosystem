'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const net = require('net');
const tls = require('tls');
const { execSync } = require('child_process');
const {
  DATA_DIR,
  loadStore,
  saveStore,
  uid,
  CLOUD_DIR,
  BACKUP_DIR,
  MEDIA_DIR,
  TILES_DIR,
  ICONS_DIR
} = require('../store');
const {
  getInstallerCapabilities,
  listInstalledOsDrivers,
  executeRealDriverInstall,
  executeRealDriverUninstall
} = require('../lib/driver-installer');
const {
  parseRawRfc822,
  listMailboxesAndSync,
  fetchFullImapMessage
} = require('../lib/imap-client');
const ota = require('../lib/ota');
const OTA_REPO = process.env.JOVQO_OTA_REPO || 'K-Aviqo/jovqo-ecosystem';
// CI asset naming convention; check is mirror-first/direct-last
// (mirrored releases.atom -> direct releases/latest -> direct atom),
// never the rate-limited REST API. ota.js uses Node https with
// agent:false, so no system/environment proxy is inherited and
// updates work with the VPN/proxy off. See server/lib/ota.js header.
const OTA_ASSET_NAME_TEMPLATE = '{repoName}-windows-v{version}.zip';
const OTA_CURRENT_VERSION = require('../../package.json').version;

// OTA progress state (JOVQO progress standard). The hub polls
// GET /api/ota/progress while POST /api/ota/apply runs; polling is used
// instead of SSE because it is zero-dependency, survives modal close /
// reopen (background download), and cannot be buffered by proxies.
// Null fields in an event keep their last known value (backup/install
// stages carry no byte counts).
let otaState = {
  running: false, stage: 'idle', downloaded: null, total: null,
  percent: null, speed: null, eta: null, version: null, source: null,
  staged: null, reason: null, messageZh: null, messageEn: null,
  startedAt: null, updatedAt: null
};
let otaAbort = null;
function otaProgressSnapshot() {
  return { ...otaState };
}
function otaApplyProgressEvent(ev) {
  otaState.stage = ev.stage || otaState.stage;
  if (ev.downloaded != null) otaState.downloaded = ev.downloaded;
  if (ev.total != null) otaState.total = ev.total;
  if (ev.percent != null) {
    // Mirror fallback switch restarts the download: percent resets to 0
    // instead of being clamped monotonic across sources.
    otaState.percent = (otaState.percent == null || ev.sourceReset)
      ? ev.percent : Math.max(otaState.percent, ev.percent);
  }
  if (ev.source !== undefined) otaState.source = ev.source;
  if (ev.speed !== undefined) otaState.speed = ev.speed;
  if (ev.eta !== undefined) otaState.eta = ev.eta;
  if (ev.version) otaState.version = ev.version;
  if (ev.reason) otaState.reason = ev.reason;
  if (ev.message) otaState.messageZh = ev.message;
  if (ev.messageEn) otaState.messageEn = ev.messageEn;
  otaState.updatedAt = new Date().toISOString();
}
function otaResetState(version) {
  otaState = {
    running: true, stage: 'checking', downloaded: 0, total: null,
    percent: 0, speed: null, eta: null, version: version || null, source: null,
    staged: null, reason: null, messageZh: null, messageEn: null,
    startedAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  };
}
// Terminal OTA state must always carry stage+reason+message: polling
// clients render exactly this, so a failure that only flips
// running=false would leave the progress bar frozen mid-download.
function otaSetTerminal(stage, reason, messageZh, messageEn) {
  otaState.running = false;
  otaState.stage = stage;
  otaState.reason = reason || null;
  if (messageZh) otaState.messageZh = messageZh;
  if (messageEn) otaState.messageEn = messageEn;
  otaState.updatedAt = new Date().toISOString();
}

const USER_AGENT = 'JOVQO-Ecosystem/1.0 (Zero-Telemetry Open Client; Author JOVQO)';
let lastNominatimTs = 0;

function readJsonBody(req, limitBytes = 30 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > limitBytes) {
        reject(new Error('请求体超出 30MB 上限'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (_) {
        reject(new Error('无效的 JSON 格式'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-JOVQO-Zero-Telemetry': 'true',
    'X-JOVQO-Zero-Fake-Data': 'true'
  });
  res.end(JSON.stringify(data));
}

function makeBilingualError(status, errorZh, errorEn, fallbackZh, fallbackEn, extra = {}) {
  const err = new Error(errorZh);
  err.httpStatus = status;
  err.payload = {
    error: errorZh,
    errorZh,
    errorEn,
    fallbackZh: fallbackZh || '',
    fallbackEn: fallbackEn || '',
    ...extra
  };
  return err;
}

function assertOutboundAllowed(store, targetHost = '') {
  if (store && store.privacy && store.privacy.offlineMode) {
    throw makeBilingualError(
      403,
      `严格离线模式已开启，已阻断访问外部服务 (${targetHost || 'external'})。`,
      `Strict Offline Mode is active; outbound access to ${targetHost || 'external service'} is blocked.`,
      '可在顶部「隐私说明」中关闭严格离线模式，或继续使用本地离线功能与本地缓存。',
      'Disable Strict Offline Mode in Privacy Settings, or continue using local offline features & cache.',
      { offlineBlocked: true }
    );
  }
}

function checkUpstreamQuotaError(serviceName, status, fallbackZh, fallbackEn) {
  if (status === 429) {
    throw makeBilingualError(
      429,
      `${serviceName} 已触及官方免费额度或速率上限 (HTTP 429)，不伪造假数据。`,
      `${serviceName} reached its official free-tier rate or quota limit (HTTP 429). No fake data is shown.`,
      fallbackZh,
      fallbackEn,
      { limitReached: true, upstreamStatus: 429 }
    );
  }
  if (status === 401 || status === 403) {
    throw makeBilingualError(
      502,
      `${serviceName} 拒绝访问或凭证/额度无效 (HTTP ${status})。`,
      `${serviceName} refused the request or credentials/quota are invalid (HTTP ${status}).`,
      fallbackZh,
      fallbackEn,
      { limitReached: false, upstreamStatus: status }
    );
  }
  if (status < 200 || status >= 300) {
    throw makeBilingualError(
      502,
      `${serviceName} 暂时不可用 (HTTP ${status})，绝不以假数据掩盖。`,
      `${serviceName} is temporarily unavailable (HTTP ${status}). No fake fallback data is generated.`,
      fallbackZh,
      fallbackEn,
      { limitReached: false, upstreamStatus: status }
    );
  }
}

// Generic Promise-based HTTP/HTTPS fetch helper with timeout & Strict Offline Guard
function httpRequest(targetUrl, options = {}) {
  const u = new URL(targetUrl);
  const store = loadStore();
  if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') {
    assertOutboundAllowed(store, u.hostname);
  }
  return new Promise((resolve, reject) => {
    const mod = u.protocol === 'https:' ? https : http;
    const reqOpts = {
      method: options.method || 'GET',
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      headers: {
        'User-Agent': USER_AGENT,
        ...(options.headers || {})
      },
      timeout: options.timeoutMs || 10000
    };
    const r = mod.request(reqOpts, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && (options._redirects || 0) < 2) {
        const nextUrl = new URL(res.headers.location, targetUrl).toString();
        res.resume();
        return resolve(httpRequest(nextUrl, { ...options, _redirects: (options._redirects || 0) + 1 }));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, buffer: buf, text: buf.toString('utf8') });
      });
    });
    r.on('timeout', () => {
      r.destroy();
      reject(makeBilingualError(
        504,
        `连接上游开放服务超时 (${u.hostname})，未伪造假数据。`,
        `Timed out connecting to upstream service (${u.hostname}). No fake data returned.`,
        '请检查网络或切换至本地离线功能。',
        'Check network connectivity or use local offline features.'
      ));
    });
    r.on('error', (err) => reject(makeBilingualError(
      502,
      `无法访问上游开放服务 ${u.hostname}: ${err.message}`,
      `Unable to reach upstream service ${u.hostname}: ${err.message}`,
      '可切换其他免费数据源或继续使用本地离线功能。',
      'Try another free data source or continue with local offline features.'
    )));
    if (options.body) r.write(options.body);
    r.end();
  });
}

// ============================================================================
// REAL HOST HARDWARE & KERNEL DRIVER PROBER (Zero Fake Devices!)
// ============================================================================
function getRealDiskStats(targetPath = CLOUD_DIR) {
  try {
    if (typeof fs.statfsSync === 'function') {
      const s = fs.statfsSync(targetPath);
      const total = Number(s.blocks) * Number(s.bsize);
      const free = Number(s.bavail) * Number(s.bsize);
      return { total, free, used: Math.max(0, total - free) };
    }
  } catch (_) {}
  return { total: 0, free: 0, used: 0 };
}

function probeRealHardwareAndDrivers() {
  const cpus = os.cpus() || [];
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const loadAvg = os.loadavg().map((v) => Number(v.toFixed(2)));
  const disk = getRealDiskStats('/');

  let kernel = `${os.type()} ${os.release()}`;
  try {
    kernel = execSync('uname -srm', { timeout: 1200, encoding: 'utf8' }).trim();
  } catch (_) {}

  // 1. Real Network Interfaces + bound kernel driver from /sys/class/net
  const netIfaces = os.networkInterfaces();
  const networkDevices = [];
  for (const [iface, addrs] of Object.entries(netIfaces)) {
    let driverName = '内核内置 / 虚拟接口';
    let operstate = 'unknown';
    let mtu = null;
    try {
      const drvLink = `/sys/class/net/${iface}/device/driver`;
      if (fs.existsSync(drvLink)) driverName = path.basename(fs.readlinkSync(drvLink));
    } catch (_) {}
    try { operstate = fs.readFileSync(`/sys/class/net/${iface}/operstate`, 'utf8').trim(); } catch (_) {}
    try { mtu = Number(fs.readFileSync(`/sys/class/net/${iface}/mtu`, 'utf8').trim()); } catch (_) {}
    const ipv4 = (addrs || []).find((a) => a.family === 'IPv4');
    networkDevices.push({
      id: `net_${iface}`,
      category: '网络接口',
      name: iface,
      driver: driverName,
      status: operstate,
      detail: `${ipv4 ? ipv4.address : '无 IPv4'} · MAC ${ipv4 ? ipv4.mac : '-'} ${mtu ? `· MTU ${mtu}` : ''}`
    });
  }

  // 2. Real Block Storage Devices from /sys/block
  const blockDevices = [];
  if (fs.existsSync('/sys/block')) {
    for (const dev of fs.readdirSync('/sys/block')) {
      if (dev.startsWith('loop')) continue;
      let sectors = 0;
      let model = '通用块设备';
      let drv = 'block';
      try { sectors = Number(fs.readFileSync(`/sys/block/${dev}/size`, 'utf8').trim()) || 0; } catch (_) {}
      try { model = fs.readFileSync(`/sys/block/${dev}/device/model`, 'utf8').trim() || model; } catch (_) {}
      try {
        const dlink = `/sys/block/${dev}/device/driver`;
        if (fs.existsSync(dlink)) drv = path.basename(fs.readlinkSync(dlink));
      } catch (_) {}
      blockDevices.push({
        id: `blk_${dev}`,
        category: '存储块设备',
        name: `/dev/${dev} (${model})`,
        driver: drv,
        status: 'online',
        detail: sectors > 0 ? `容量 ${((sectors * 512) / (1024 ** 3)).toFixed(2)} GB (${sectors} sectors)` : '虚拟/内存块设备'
      });
    }
  }

  // 3. Real PCI Devices from /sys/bus/pci/devices
  const pciDevices = [];
  if (fs.existsSync('/sys/bus/pci/devices')) {
    for (const slot of fs.readdirSync('/sys/bus/pci/devices').slice(0, 40)) {
      const base = `/sys/bus/pci/devices/${slot}`;
      let vendor = '', device = '', cls = '', drv = '未绑定独立驱动';
      try { vendor = fs.readFileSync(`${base}/vendor`, 'utf8').trim(); } catch (_) {}
      try { device = fs.readFileSync(`${base}/device`, 'utf8').trim(); } catch (_) {}
      try { cls = fs.readFileSync(`${base}/class`, 'utf8').trim(); } catch (_) {}
      try {
        if (fs.existsSync(`${base}/driver`)) drv = path.basename(fs.readlinkSync(`${base}/driver`));
      } catch (_) {}
      pciDevices.push({
        id: `pci_${slot}`,
        category: 'PCI 总线设备',
        name: `PCI ${slot}`,
        driver: drv,
        status: drv !== '未绑定独立驱动' ? 'bound' : 'unbound',
        detail: `Vendor ${vendor} · Device ${device} · Class ${cls}`
      });
    }
  }

  // 4. Real Loaded Kernel Modules (/proc/modules on Linux, driverquery on Win, kextstat on macOS)
  const kernelModules = [];
  if (os.platform() === 'linux' && fs.existsSync('/proc/modules')) {
    try {
      const lines = fs.readFileSync('/proc/modules', 'utf8').trim().split('\n').filter(Boolean);
      for (const line of lines.slice(0, 80)) {
        const parts = line.split(/\s+/);
        kernelModules.push({
          name: parts[0],
          sizeBytes: Number(parts[1]) || 0,
          instances: Number(parts[2]) || 0,
          state: parts[4] || 'Live'
        });
      }
    } catch (_) {}
  } else if (os.platform() === 'win32') {
    try {
      const out = execSync('driverquery /fo csv /nh', { timeout: 3000, encoding: 'utf8' });
      for (const line of out.trim().split('\n').slice(0, 80)) {
        const cols = line.split('","').map((s) => s.replace(/^"|"$/g, ''));
        if (cols[0]) kernelModules.push({ name: cols[0], sizeBytes: 0, instances: 1, state: cols[2] || 'Loaded' });
      }
    } catch (_) {}
  } else if (os.platform() === 'darwin') {
    try {
      const out = execSync('kextstat -l', { timeout: 3000, encoding: 'utf8' });
      for (const line of out.trim().split('\n').slice(0, 80)) {
        const cols = line.trim().split(/\s+/);
        if (cols[5]) kernelModules.push({ name: cols[5], sizeBytes: parseInt(cols[3], 16) || 0, instances: Number(cols[1]) || 0, state: 'Loaded' });
      }
    } catch (_) {}
  }

  // 5. Real Thermal Sensors (/sys/class/thermal) — honest empty array if VM exposes none
  const thermals = [];
  if (fs.existsSync('/sys/class/thermal')) {
    for (const z of fs.readdirSync('/sys/class/thermal')) {
      if (!z.startsWith('thermal_zone')) continue;
      try {
        const type = fs.readFileSync(`/sys/class/thermal/${z}/type`, 'utf8').trim();
        const milliC = Number(fs.readFileSync(`/sys/class/thermal/${z}/temp`, 'utf8').trim());
        if (!isNaN(milliC)) thermals.push({ zone: z, type, tempC: Number((milliC / 1000).toFixed(1)) });
      } catch (_) {}
    }
  }

  // 6. Real Filesystem Mounts via df
  const mounts = [];
  try {
    const dfOut = execSync('df -B1 -P', { timeout: 1500, encoding: 'utf8' }).trim().split('\n').slice(1);
    for (const line of dfOut) {
      const p = line.trim().split(/\s+/);
      if (p.length >= 6 && Number(p[1]) > 0) {
        mounts.push({
          fs: p[0],
          total: Number(p[1]),
          used: Number(p[2]),
          avail: Number(p[3]),
          usePct: p[4],
          mount: p[5]
        });
      }
    }
  } catch (_) {}

  const cpuUsagePct = Math.min(100, Math.max(0, Math.round((loadAvg[0] / Math.max(1, cpus.length)) * 100)));
  const memUsedPct = Math.round(((totalMem - freeMem) / totalMem) * 100);

  return {
    scannedAt: new Date().toISOString(),
    permissionNote: '当前以非管理员只读权限读取真实内核/硬件树；如需执行系统级驱动安装/卸载，请在宿主系统以管理员权限运行官方签名安装包。',
    host: {
      hostname: os.hostname(),
      platform: os.platform(),
      arch: os.arch(),
      kernel,
      uptimeSec: Math.floor(os.uptime()),
      cpuModel: cpus[0] ? cpus[0].model.trim() : 'Unknown CPU',
      cpuCores: cpus.length,
      cpuSpeedMhz: cpus[0] ? cpus[0].speed : 0,
      cpuUsagePct,
      totalMem,
      freeMem,
      usedMem: totalMem - freeMem,
      memUsedPct,
      loadAvg,
      rootDisk: disk
    },
    devices: [...pciDevices, ...blockDevices, ...networkDevices],
    kernelModules,
    thermals,
    mounts
  };
}

// ============================================================================
// REAL AWS S3 SIGV4 HELPER (Cloudflare R2 & Backblaze B2)
// ============================================================================
function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}
function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

async function s3SignedRequest({ endpoint, region, accessKeyId, secretAccessKey, method, objectPath, body = Buffer.alloc(0), contentType }) {
  const u = new URL(objectPath.startsWith('/') ? objectPath : `/${objectPath}`, endpoint);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(body);
  const headers = {
    host: u.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate
  };
  if (contentType) headers['content-type'] = contentType;

  const sortedKeys = Object.keys(headers).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headers[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');
  const canonicalRequest = [method, u.pathname, u.search.replace(/^\?/, ''), canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const credentialScope = `${dateStamp}/${region || 'auto'}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');

  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region || 'auto');
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  headers.Authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return httpRequest(u.toString(), { method, headers, body: body.length ? body : undefined, timeoutMs: 12000 });
}

// ============================================================================
// REAL PURE-NODE SMTP CLIENT (TLS / Plain)
// ============================================================================
function sendSmtpEmail({ host, port, secure, user, pass, from, to, subject, body }) {
  return new Promise((resolve, reject) => {
    const conn = secure
      ? tls.connect({ host, port: Number(port) || 465, servername: host, timeout: 10000 })
      : net.connect({ host, port: Number(port) || 587, timeout: 10000 });

    let step = 0;
    let buf = '';
    const sendLine = (line) => conn.write(line + '\r\n');
    const clean = (s) => String(s || '').replace(/[\r\n]/g, ' ');

    const rawMsg = [
      `From: ${clean(from)}`,
      `To: ${clean(to)}`,
      `Subject: =?UTF-8?B?${Buffer.from(subject || '').toString('base64')}?=`,
      `Date: ${new Date().toUTCString()}`,
      `MIME-Version: 1.0`,
      `Content-Type: text/plain; charset=UTF-8`,
      `X-Mailer: JOVQO-Mail/1.0`,
      ``,
      String(body || '').replace(/\r?\n\./g, '\r\n..'),
      `.`
    ].join('\r\n');

    conn.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      if (!buf.endsWith('\r\n')) return;
      const lines = buf.trim().split('\r\n');
      const last = lines[lines.length - 1];
      const code = parseInt(last.slice(0, 3), 10);
      buf = '';
      if (code >= 400) {
        conn.destroy();
        return reject(new Error(`SMTP 服务器返回错误 (${code}): ${last}`));
      }
      if (step === 0 && code === 220) { step = 1; sendLine('EHLO jovqo.local'); }
      else if (step === 1 && code === 250) { step = 2; sendLine('AUTH LOGIN'); }
      else if (step === 2 && code === 334) { step = 3; sendLine(Buffer.from(user).toString('base64')); }
      else if (step === 3 && code === 334) { step = 4; sendLine(Buffer.from(pass).toString('base64')); }
      else if (step === 4 && code === 235) { step = 5; sendLine(`MAIL FROM:<${clean(from)}>`); }
      else if (step === 5 && code === 250) { step = 6; sendLine(`RCPT TO:<${clean(to)}>`); }
      else if (step === 6 && (code === 250 || code === 251)) { step = 7; sendLine('DATA'); }
      else if (step === 7 && code === 354) { step = 8; conn.write(rawMsg + '\r\n'); }
      else if (step === 8 && code === 250) { step = 9; sendLine('QUIT'); conn.end(); resolve({ ok: true }); }
    });
    conn.on('timeout', () => { conn.destroy(); reject(new Error(`连接 SMTP 服务器 ${host}:${port} 超时`)); });
    conn.on('error', (err) => reject(new Error(`SMTP 连接失败: ${err.message}`)));
  });
}

function generatePgpKeypair(identity) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
  const fingerprint = crypto.createHash('sha256').update(publicKey).digest('hex').toUpperCase().match(/.{1,4}/g).slice(0, 10).join(' ');
  return {
    identity: identity || 'JOVQO Local User',
    algorithm: 'RSA-2048 / SHA-256',
    fingerprint,
    publicKey,
    privateKey,
    createdAt: new Date().toISOString()
  };
}

function detectCategory(filename, mime = '') {
  const ext = path.extname(filename).toLowerCase();
  if (mime.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp'].includes(ext)) return '图片';
  if (mime.startsWith('audio/') || mime.startsWith('video/') || ['.mp3', '.wav', '.flac', '.ogg', '.m4a', '.mp4', '.webm', '.mov', '.mkv'].includes(ext)) return '音视频';
  if (['.zip', '.tar', '.gz', '.7z', '.rar'].includes(ext)) return '压缩包';
  return '文档';
}

function getIconManifest() {
  const slots = ['logo', 'driver', 'music', 'video', 'cloud', 'mail', 'maps'];
  const exts = ['.svg', '.png', '.webp', '.jpg'];
  const out = {};
  for (const s of slots) {
    for (const ext of exts) {
      if (fs.existsSync(path.join(ICONS_DIR, `${s}${ext}`))) {
        out[s] = `/assets/icons/${s}${ext}`;
        break;
      }
    }
  }
  return out;
}

function getTileCacheStats() {
  let count = 0;
  let bytes = 0;
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) walk(p);
      else { count++; bytes += fs.statSync(p).size; }
    }
  };
  walk(TILES_DIR);
  return { count, bytes };
}

// ============================================================================
// MAIN API ROUTER
// ============================================================================
async function handleApi(req, res, parsedUrl) {
  const pathname = parsedUrl.pathname;
  const method = req.method.toUpperCase();
  const store = loadStore();

  try {
    // =========================================================================
    // ICON SLOT MANAGEMENT (Awaiting JOVQO Official Icons)
    // =========================================================================
    if (pathname === '/api/icons/manifest' && method === 'GET') {
      return sendJson(res, 200, getIconManifest());
    }

    if (pathname === '/api/icons/upload' && method === 'POST') {
      const body = await readJsonBody(req, 5 * 1024 * 1024);
      const allowedSlots = ['logo', 'driver', 'music', 'video', 'cloud', 'mail', 'maps'];
      if (!allowedSlots.includes(body.slot)) return sendJson(res, 400, { error: '无效的图标槽位名' });
      const ext = path.extname(body.filename || '').toLowerCase();
      if (!['.png', '.svg', '.webp', '.jpg'].includes(ext)) return sendJson(res, 400, { error: '仅支持 .png / .svg / .webp / .jpg 图标格式' });
      // Remove any previous ext for this slot
      for (const oldExt of ['.png', '.svg', '.webp', '.jpg']) {
        const oldPath = path.join(ICONS_DIR, `${body.slot}${oldExt}`);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
      }
      fs.writeFileSync(path.join(ICONS_DIR, `${body.slot}${ext}`), Buffer.from(body.dataBase64, 'base64'));
      return sendJson(res, 200, { manifest: getIconManifest() });
    }

    if (pathname.startsWith('/api/icons/') && method === 'DELETE') {
      const slot = path.basename(pathname.split('/').pop());
      for (const ext of ['.png', '.svg', '.webp', '.jpg']) {
        const p = path.join(ICONS_DIR, `${slot}${ext}`);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      }
      return sendJson(res, 200, { manifest: getIconManifest() });
    }

    // =========================================================================
    // UNIFIED PRIVACY CONTROLS & CREDENTIAL REVOCATION (3-Pack Common Standard)
    // =========================================================================
    if (pathname === '/api/privacy/state' && method === 'GET') {
      if (!store.privacy) store.privacy = { offlineMode: false, defaultOutbound: 'zero-idle-on-demand-only', updatedAt: new Date().toISOString() };
      return sendJson(res, 200, store.privacy);
    }

    if (pathname === '/api/privacy/settings' && method === 'PATCH') {
      const body = await readJsonBody(req);
      if (!store.privacy) store.privacy = { offlineMode: false, defaultOutbound: 'zero-idle-on-demand-only', updatedAt: new Date().toISOString() };
      if (typeof body.offlineMode === 'boolean') store.privacy.offlineMode = body.offlineMode;
      store.privacy.updatedAt = new Date().toISOString();
      saveStore();
      return sendJson(res, 200, store.privacy);
    }

    if (pathname === '/api/privacy/revoke-credentials' && method === 'POST') {
      store.music.config.jamendoClientId = '';
      store.video.config.pexelsApiKey = '';
      store.cloud.remoteConfig = { provider: 'local', endpoint: '', bucket: '', region: 'auto', username: '', secretConfigured: false };
      store.mail.transport.provider = 'local';
      store.mail.transport.smtpPass = '';
      store.mail.transport.apiKey = '';
      if (store.mail.imap) store.mail.imap.pass = '';
      saveStore();
      return sendJson(res, 200, {
        ok: true,
        messageZh: '已撤销并清除全部本地保存的第三方 API Key、IMAP/SMTP 密码与远程云凭证。',
        messageEn: 'All locally saved third-party API keys, IMAP/SMTP passwords, and remote cloud credentials have been wiped.'
      });
    }

    // =========================================================================
    // ECOSYSTEM SUMMARY & GLOBAL SEARCH (6 Clients Only)
    // =========================================================================
    if (pathname === '/api/ecosystem/summary' && method === 'GET') {
      const probe = probeRealHardwareAndDrivers();
      const cloudUsed = store.cloud.files.filter((f) => !f.trashed).reduce((s, f) => s + (f.size || 0), 0);
      const realDisk = getRealDiskStats(CLOUD_DIR);
      const unreadMail = store.mail.messages.filter((m) => m.folder === 'inbox' && !m.read).length;
      const tileCache = getTileCacheStats();
      const iconManifest = getIconManifest();

      return sendJson(res, 200, {
        meta: store.meta,
        host: probe.host,
        realDisk,
        quotas: store.quotas,
        iconsUploadedCount: Object.keys(iconManifest).length,
        iconsTotalSlots: 7,
        badges: {
          driver: `${probe.devices.length} 设备`,
          music: `${store.music.tracks.length} 曲目`,
          video: `${store.video.videos.length} 影片`,
          cloud: `${store.cloud.files.filter((f) => !f.trashed).length} 文件`,
          mail: unreadMail > 0 ? `${unreadMail} 未读` : `${store.mail.messages.length} 封`,
          maps: `${store.maps.bookmarks.length} 收藏`
        },
        stats: {
          cloudUsed,
          realDiskFree: realDisk.free,
          realDiskTotal: realDisk.total,
          deviceCount: probe.devices.length,
          moduleCount: probe.kernelModules.length,
          unreadMail,
          tileCacheCount: tileCache.count
        }
      });
    }

    if (pathname === '/api/ecosystem/search' && method === 'GET') {
      const q = (parsedUrl.searchParams.get('q') || '').trim().toLowerCase();
      if (!q) return sendJson(res, 200, { results: [] });
      const results = [];
      for (const f of store.cloud.files.filter((x) => !x.trashed)) {
        if (f.name.toLowerCase().includes(q)) results.push({ product: 'cloud', productName: 'JOVQO 云盘', title: f.name, sub: `${f.category} · ${f.size} B` });
      }
      for (const m of store.mail.messages) {
        if ((m.subject || '').toLowerCase().includes(q) || (m.from || '').toLowerCase().includes(q)) {
          results.push({ product: 'mail', productName: 'JOVQO 邮箱', title: m.subject, sub: m.from });
        }
      }
      for (const t of store.music.tracks) {
        if (t.title.toLowerCase().includes(q) || (t.artist || '').toLowerCase().includes(q)) {
          results.push({ product: 'music', productName: 'JOVQO 音乐', title: t.title, sub: t.artist || t.source });
        }
      }
      for (const v of store.video.videos) {
        if (v.title.toLowerCase().includes(q)) results.push({ product: 'video', productName: 'JOVQO 视频', title: v.title, sub: v.source });
      }
      for (const b of store.maps.bookmarks) {
        if (b.name.toLowerCase().includes(q)) results.push({ product: 'maps', productName: 'JOVQO 地图', title: b.name, sub: `${b.lat}, ${b.lon}` });
      }
      return sendJson(res, 200, { results: results.slice(0, 24) });
    }

    // =========================================================================
    // 1. JOVQO 驱动工具 APIs (100% Real Host Probe + Real OS Driver Install & Verify)
    // =========================================================================
    if ((pathname === '/api/driver/state' && method === 'GET') || (pathname === '/api/driver/scan' && method === 'POST')) {
      const probe = probeRealHardwareAndDrivers();
      store.driver.lastScanAt = probe.scannedAt;
      if (!Array.isArray(store.driver.installLogs)) store.driver.installLogs = [];
      saveStore();
      return sendJson(res, 200, {
        ...probe,
        lastScanAt: store.driver.lastScanAt,
        backups: store.driver.backups,
        installerCapabilities: getInstallerCapabilities(),
        installedOsDrivers: listInstalledOsDrivers(),
        installLogs: store.driver.installLogs
      });
    }

    if (pathname === '/api/driver/install' && method === 'POST') {
      const body = await readJsonBody(req, 50 * 1024 * 1024);
      let targetPath = body.targetPath ? String(body.targetPath).trim() : '';

      // Support uploading a real driver package (.inf / .msi / .deb / .ko / .pkg) to staging
      if (body.filename && body.dataBase64) {
        const stagingDir = path.join(DATA_DIR, 'driver-staging');
        if (!fs.existsSync(stagingDir)) fs.mkdirSync(stagingDir, { recursive: true });
        const safeName = `${Date.now()}_${path.basename(body.filename).replace(/[^a-zA-Z0-9._\-\u4e00-\u9fa5]/g, '_')}`;
        targetPath = path.join(stagingDir, safeName);
        fs.writeFileSync(targetPath, Buffer.from(body.dataBase64, 'base64'));
      }

      const result = executeRealDriverInstall({
        method: body.method,
        targetPath,
        packageName: body.packageName,
        moduleName: body.moduleName
      });

      if (!Array.isArray(store.driver.installLogs)) store.driver.installLogs = [];
      store.driver.installLogs.unshift({
        id: uid('dinst'),
        ...result
      });
      store.driver.installLogs = store.driver.installLogs.slice(0, 30);
      saveStore();

      return sendJson(res, result.installed ? 200 : 422, {
        ...result,
        installLogs: store.driver.installLogs,
        installedOsDrivers: listInstalledOsDrivers()
      });
    }

    if (pathname === '/api/driver/uninstall' && method === 'POST') {
      const body = await readJsonBody(req);
      const result = executeRealDriverUninstall({ target: body.target });
      if (!Array.isArray(store.driver.installLogs)) store.driver.installLogs = [];
      store.driver.installLogs.unshift({ id: uid('duninst'), osMechanism: 'OS Driver Uninstall', ...result });
      saveStore();
      return sendJson(res, result.uninstalled ? 200 : 422, {
        ...result,
        installLogs: store.driver.installLogs,
        installedOsDrivers: listInstalledOsDrivers()
      });
    }

    if (pathname === '/api/driver/backups' && method === 'POST') {
      const body = await readJsonBody(req);
      const probe = probeRealHardwareAndDrivers();
      const id = uid('bak');
      const createdAt = new Date().toISOString();
      const name = (body.name || `真实硬件与内核快照 ${createdAt.slice(0, 16).replace('T', ' ')}`).slice(0, 80);
      const snap = { id, name, createdAt, ...probe };
      const json = JSON.stringify(snap, null, 2);
      fs.writeFileSync(path.join(BACKUP_DIR, `${id}.json`), json, 'utf8');
      store.driver.backups.unshift({
        id,
        name,
        createdAt,
        deviceCount: probe.devices.length,
        moduleCount: probe.kernelModules.length,
        size: Buffer.byteLength(json)
      });
      saveStore();
      return sendJson(res, 201, { backups: store.driver.backups });
    }

    if (pathname.startsWith('/api/driver/backups/') && method === 'GET') {
      const id = path.basename(pathname.split('/').pop());
      const f = path.join(BACKUP_DIR, `${id}.json`);
      if (!fs.existsSync(f)) return sendJson(res, 404, { error: '快照不存在' });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="${id}.json"` });
      return fs.createReadStream(f).pipe(res);
    }

    if (pathname.startsWith('/api/driver/backups/') && method === 'DELETE') {
      const id = path.basename(pathname.split('/').pop());
      const f = path.join(BACKUP_DIR, `${id}.json`);
      if (fs.existsSync(f)) fs.unlinkSync(f);
      store.driver.backups = store.driver.backups.filter((b) => b.id !== id);
      saveStore();
      return sendJson(res, 200, { backups: store.driver.backups });
    }

    // =========================================================================
    // 2. JOVQO 音乐 APIs (Real Open APIs: iTunes / Internet Archive / Jamendo + Local)
    // =========================================================================
    if (pathname === '/api/music/state' && method === 'GET') {
      return sendJson(res, 200, {
        ...store.music,
        quotas: store.quotas.music
      });
    }

    if (pathname === '/api/music/config' && method === 'PATCH') {
      const body = await readJsonBody(req);
      if (typeof body.jamendoClientId === 'string') store.music.config.jamendoClientId = body.jamendoClientId.trim();
      saveStore();
      return sendJson(res, 200, { config: store.music.config });
    }

    if (pathname === '/api/music/search' && method === 'GET') {
      const provider = parsedUrl.searchParams.get('provider') || 'itunes';
      const q = (parsedUrl.searchParams.get('q') || '').trim();
      if (!q) return sendJson(res, 400, { error: '请输入搜索关键词' });

      if (provider === 'itunes') {
        store.quotas.music.itunes.usedToday++;
        saveStore();
        const url = `https://itunes.apple.com/search?media=music&entity=song&limit=20&term=${encodeURIComponent(q)}`;
        const r = await httpRequest(url);
        checkUpstreamQuotaError('iTunes Search API', r.status, '请等待 1 分钟限流窗口重置，切换 Internet Archive，或导入本地音频播放。', 'Wait for the 1-min rate window, switch to Internet Archive, or import local audio.');
        const data = JSON.parse(r.text);
        const items = (data.results || []).filter((x) => x.previewUrl).map((x) => ({
          id: `itunes_${x.trackId}`,
          title: x.trackName,
          artist: x.artistName,
          album: x.collectionName || '',
          duration: Math.round((x.trackTimeMillis || 30000) / 1000),
          format: 'AAC 30s 试听 (iTunes)',
          source: 'iTunes Search API',
          cover: x.artworkUrl100 || '',
          url: x.previewUrl,
          favorite: false
        }));
        return sendJson(res, 200, { provider: 'itunes', items, quotas: store.quotas.music });
      }

      if (provider === 'archive') {
        store.quotas.music.archive.usedToday++;
        saveStore();
        const query = `(${q}) AND mediatype:(audio) AND format:(VBR MP3)`;
        const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(query)}&fl[]=identifier,title,creator,downloads&rows=12&output=json`;
        const r = await httpRequest(url);
        checkUpstreamQuotaError('Internet Archive Audio', r.status, '请稍后重试、切换 iTunes，或导入本地音频离线播放。', 'Retry later, switch to iTunes, or import local audio offline.');
        const docs = (JSON.parse(r.text).response || {}).docs || [];
        const items = [];
        for (const d of docs.slice(0, 8)) {
          try {
            const meta = await httpRequest(`https://archive.org/metadata/${encodeURIComponent(d.identifier)}`, { timeoutMs: 7000 });
            if (meta.status !== 200) continue;
            const mj = JSON.parse(meta.text);
            const audioFile = (mj.files || []).find((f) => /\.(mp3|ogg|flac|m4a)$/i.test(f.name) && !f.name.includes('_64kb'));
            if (!audioFile) continue;
            items.push({
              id: `arch_${d.identifier}`,
              title: d.title || d.identifier,
              artist: Array.isArray(d.creator) ? d.creator.join(', ') : (d.creator || 'Internet Archive'),
              album: 'Internet Archive 公益开放音频',
              duration: Math.round(Number(audioFile.length) || 0),
              format: path.extname(audioFile.name).replace('.', '').toUpperCase() + ' 完整版',
              source: 'Internet Archive',
              cover: `https://archive.org/services/img/${d.identifier}`,
              url: `https://archive.org/download/${encodeURIComponent(d.identifier)}/${encodeURIComponent(audioFile.name)}`,
              favorite: false
            });
          } catch (_) {}
        }
        return sendJson(res, 200, { provider: 'archive', items, quotas: store.quotas.music });
      }

      if (provider === 'jamendo') {
        const cid = store.music.config.jamendoClientId;
        if (!cid) throw makeBilingualError(400, '请先配置您的免费 Jamendo Client ID（官方免费上限 35,000 次/月）。', 'Please configure your free Jamendo Client ID first (official free cap: 35,000 req/month).', '可在顶部切换免 Key 的 iTunes 或 Internet Archive。', 'Or switch to keyless iTunes / Internet Archive.');
        store.quotas.music.jamendo.usedToday++;
        saveStore();
        const url = `https://api.jamendo.com/v3.0/tracks/?client_id=${encodeURIComponent(cid)}&format=json&limit=20&search=${encodeURIComponent(q)}`;
        const r = await httpRequest(url);
        checkUpstreamQuotaError('Jamendo API', r.status, '已达 35,000 次/月上限或 Key 无效；可切换免 Key 源或导入本地音频。', 'Monthly 35,000 cap reached or invalid Key; switch to keyless sources or local audio.');
        const rows = JSON.parse(r.text).results || [];
        const items = rows.map((x) => ({
          id: `jam_${x.id}`,
          title: x.name,
          artist: x.artist_name,
          album: x.album_name || '',
          duration: Number(x.duration) || 0,
          format: 'MP3 完整版 (CC)',
          source: 'Jamendo API',
          cover: x.album_image || '',
          url: x.audio,
          favorite: false
        }));
        return sendJson(res, 200, { provider: 'jamendo', items, quotas: store.quotas.music });
      }

      return sendJson(res, 400, { error: '不支持的音频源' });
    }

    if (pathname === '/api/music/save-track' && method === 'POST') {
      const body = await readJsonBody(req);
      if (!body.title || !body.url) return sendJson(res, 400, { error: '音轨信息不完整' });
      const exists = store.music.tracks.find((t) => t.url === body.url);
      if (!exists) {
        const trk = {
          id: body.id || uid('trk'),
          title: body.title,
          artist: body.artist || '未知艺术家',
          album: body.album || '',
          duration: Number(body.duration) || 0,
          format: body.format || 'AUDIO',
          source: body.source || '开放音频',
          cover: body.cover || '',
          url: body.url,
          favorite: Boolean(body.favorite)
        };
        store.music.tracks.unshift(trk);
        store.music.playlists[0].trackIds.unshift(trk.id);
        saveStore();
      }
      return sendJson(res, 201, { music: { ...store.music, quotas: store.quotas.music } });
    }

    if (pathname === '/api/music/favorite' && method === 'POST') {
      const body = await readJsonBody(req);
      const trk = store.music.tracks.find((t) => t.id === body.trackId);
      if (trk) trk.favorite = !trk.favorite;
      saveStore();
      return sendJson(res, 200, { music: { ...store.music, quotas: store.quotas.music } });
    }

    if (pathname.startsWith('/api/music/tracks/') && method === 'DELETE') {
      const id = pathname.split('/').pop();
      store.music.tracks = store.music.tracks.filter((t) => t.id !== id);
      for (const pl of store.music.playlists) pl.trackIds = pl.trackIds.filter((x) => x !== id);
      saveStore();
      return sendJson(res, 200, { music: { ...store.music, quotas: store.quotas.music } });
    }

    if (pathname === '/api/music/eq' && method === 'PATCH') {
      const body = await readJsonBody(req);
      if (body.eqPreset) store.music.eqPreset = body.eqPreset;
      if (Array.isArray(body.eqBands) && body.eqBands.length === 10) store.music.eqBands = body.eqBands;
      saveStore();
      return sendJson(res, 200, { music: { ...store.music, quotas: store.quotas.music } });
    }

    if (pathname === '/api/music/upload' && method === 'POST') {
      const body = await readJsonBody(req);
      if (!body.filename || !body.dataBase64) return sendJson(res, 400, { error: '缺少音频文件数据' });
      const safeName = `${uid('aud')}_${path.basename(body.filename).replace(/[^a-zA-Z0-9._\-\u4e00-\u9fa5]/g, '_')}`;
      const buf = Buffer.from(body.dataBase64, 'base64');
      fs.writeFileSync(path.join(MEDIA_DIR, safeName), buf);
      const track = {
        id: uid('trk'),
        title: path.basename(body.filename, path.extname(body.filename)),
        artist: '本地音频文件',
        album: '本地曲库',
        duration: 0,
        format: path.extname(body.filename).replace('.', '').toUpperCase() || 'AUDIO',
        source: '本地磁盘',
        cover: '',
        url: `/media/${safeName}`,
        favorite: false
      };
      store.music.tracks.unshift(track);
      store.music.playlists[0].trackIds.unshift(track.id);
      store.quotas.music.local.usedToday++;
      saveStore();
      return sendJson(res, 201, { track, music: { ...store.music, quotas: store.quotas.music } });
    }

    // =========================================================================
    // 3. JOVQO 视频 APIs (Real Open APIs: Internet Archive / Pexels + Direct/Local)
    // =========================================================================
    if (pathname === '/api/video/state' && method === 'GET') {
      return sendJson(res, 200, { ...store.video, quotas: store.quotas.video });
    }

    if (pathname === '/api/video/config' && method === 'PATCH') {
      const body = await readJsonBody(req);
      if (typeof body.pexelsApiKey === 'string') store.video.config.pexelsApiKey = body.pexelsApiKey.trim();
      saveStore();
      return sendJson(res, 200, { config: store.video.config });
    }

    if (pathname === '/api/video/search' && method === 'GET') {
      const provider = parsedUrl.searchParams.get('provider') || 'archive';
      const q = (parsedUrl.searchParams.get('q') || '').trim();
      if (!q) return sendJson(res, 400, { error: '请输入影视关键词' });

      if (provider === 'archive') {
        store.quotas.video.archive.usedToday++;
        saveStore();
        const query = `(${q}) AND mediatype:(movies) AND format:(MPEG4)`;
        const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(query)}&fl[]=identifier,title,creator,year&rows=12&output=json`;
        const r = await httpRequest(url);
        checkUpstreamQuotaError('Internet Archive Video', r.status, '请稍后重试、切换 Pexels，或播放本地视频 / 直链 MP4。', 'Retry later, switch to Pexels, or play local videos / direct MP4 URLs.');
        const docs = (JSON.parse(r.text).response || {}).docs || [];
        const items = [];
        for (const d of docs.slice(0, 6)) {
          try {
            const meta = await httpRequest(`https://archive.org/metadata/${encodeURIComponent(d.identifier)}`, { timeoutMs: 7000 });
            if (meta.status !== 200) continue;
            const mj = JSON.parse(meta.text);
            const vf = (mj.files || []).find((f) => /\.(mp4|webm|ogv)$/i.test(f.name) && !f.name.includes('.ia.mp4'));
            const fallback = vf || (mj.files || []).find((f) => /\.mp4$/i.test(f.name));
            if (!fallback) continue;
            items.push({
              id: `archv_${d.identifier}`,
              title: d.title || d.identifier,
              creator: Array.isArray(d.creator) ? d.creator.join(', ') : (d.creator || 'Internet Archive'),
              source: 'Internet Archive',
              duration: Math.round(Number(fallback.length) || 0),
              resolution: fallback.height ? `${fallback.width || '?'}×${fallback.height}` : 'MP4 开放流',
              url: `https://archive.org/download/${encodeURIComponent(d.identifier)}/${encodeURIComponent(fallback.name)}`
            });
          } catch (_) {}
        }
        return sendJson(res, 200, { provider: 'archive', items, quotas: store.quotas.video });
      }

      if (provider === 'pexels') {
        const key = store.video.config.pexelsApiKey;
        if (!key) throw makeBilingualError(400, '请先配置您的免费 Pexels API Key（官方免费上限 200 次/小时，20,000 次/月）。', 'Please configure your free Pexels API Key first (official free cap: 200 req/hr, 20,000/mo).', '可切换免 Key 的 Internet Archive 或播放本地视频。', 'Switch to keyless Internet Archive or play local video files.');
        store.quotas.video.pexels.usedToday++;
        saveStore();
        const url = `https://api.pexels.com/videos/search?query=${encodeURIComponent(q)}&per_page=12`;
        const r = await httpRequest(url, { headers: { Authorization: key } });
        checkUpstreamQuotaError('Pexels Free Video API', r.status, '已达 200 次/小时或 20,000 次/月上限，或 Key 无效；可切换 Archive.org 或播放本地视频。', 'Hourly (200) or monthly (20k) limit reached, or invalid Key; switch to Archive.org or local video.');
        const vids = JSON.parse(r.text).videos || [];
        const items = vids.map((v) => {
          const hd = (v.video_files || []).find((f) => f.quality === 'hd') || (v.video_files || [])[0];
          return {
            id: `px_${v.id}`,
            title: `Pexels #${v.id} (${(v.user && v.user.name) || 'Creator'})`,
            creator: (v.user && v.user.name) || 'Pexels',
            source: 'Pexels Free API',
            duration: Number(v.duration) || 0,
            resolution: hd ? `${hd.width}×${hd.height}` : 'HD MP4',
            url: hd ? hd.link : ''
          };
        }).filter((x) => x.url);
        return sendJson(res, 200, { provider: 'pexels', items, quotas: store.quotas.video });
      }

      return sendJson(res, 400, { error: '不支持的视频数据源' });
    }

    if (pathname === '/api/video/library' && method === 'POST') {
      const body = await readJsonBody(req);
      if (!body.title || !body.url) return sendJson(res, 400, { error: '缺少视频标题或播放链接' });
      const item = {
        id: body.id || uid('vid'),
        title: body.title,
        creator: body.creator || '开放/直链视频',
        source: body.source || '用户收藏',
        duration: Number(body.duration) || 0,
        resolution: body.resolution || 'MP4/WebM',
        url: body.url
      };
      if (!store.video.videos.some((v) => v.url === item.url)) {
        store.video.videos.unshift(item);
        saveStore();
      }
      return sendJson(res, 201, { video: item, videos: store.video.videos });
    }

    if (pathname.startsWith('/api/video/library/') && method === 'DELETE') {
      const id = pathname.split('/').pop();
      store.video.videos = store.video.videos.filter((v) => v.id !== id);
      saveStore();
      return sendJson(res, 200, { videos: store.video.videos });
    }

    if (pathname === '/api/video/bookmarks' && method === 'POST') {
      const body = await readJsonBody(req);
      store.video.bookmarks.unshift({
        id: uid('vbm'),
        videoTitle: body.videoTitle || '当前视频',
        time: Number(body.time) || 0,
        label: body.label || `书签 ${Math.floor(body.time || 0)}s`,
        createdAt: new Date().toISOString()
      });
      saveStore();
      return sendJson(res, 201, { bookmarks: store.video.bookmarks });
    }

    if (pathname.startsWith('/api/video/bookmarks/') && method === 'DELETE') {
      const id = pathname.split('/').pop();
      store.video.bookmarks = store.video.bookmarks.filter((b) => b.id !== id);
      saveStore();
      return sendJson(res, 200, { bookmarks: store.video.bookmarks });
    }

    // =========================================================================
    // 4. JOVQO 云盘 APIs (Real Local Disk + AES-256-GCM + Real WebDAV / R2 / B2)
    // =========================================================================
    if (pathname === '/api/cloud/state' && method === 'GET') {
      const usedBytes = store.cloud.files.filter((f) => !f.trashed).reduce((s, f) => s + (f.size || 0), 0);
      const realDisk = getRealDiskStats(CLOUD_DIR);
      return sendJson(res, 200, {
        ...store.cloud,
        usedBytes,
        realDisk,
        quotas: store.quotas.cloud
      });
    }

    if (pathname === '/api/cloud/folders' && method === 'POST') {
      const body = await readJsonBody(req);
      if (!body.name) return sendJson(res, 400, { error: '文件夹名称不能为空' });
      const folder = { id: uid('fld'), name: body.name.slice(0, 60), parentId: body.parentId || 'fld_root', createdAt: new Date().toISOString() };
      store.cloud.folders.push(folder);
      saveStore();
      return sendJson(res, 201, { folder, folders: store.cloud.folders });
    }

    if (pathname === '/api/cloud/upload' && method === 'POST') {
      const body = await readJsonBody(req);
      if (!body.name) return sendJson(res, 400, { error: '文件名不能为空' });
      const id = uid('file');
      const cleanName = path.basename(body.name);
      const diskName = `${id}_${cleanName.replace(/[^a-zA-Z0-9._\-\u4e00-\u9fa5]/g, '_')}`;
      const buf = body.dataBase64 ? Buffer.from(body.dataBase64, 'base64') : Buffer.from(String(body.textContent ?? ''), 'utf8');
      fs.writeFileSync(path.join(CLOUD_DIR, diskName), buf);
      const now = new Date().toISOString();
      const file = {
        id,
        folderId: body.folderId || 'fld_root',
        name: cleanName,
        diskName,
        mime: body.mime || 'application/octet-stream',
        category: detectCategory(cleanName, body.mime || ''),
        size: buf.length,
        starred: false,
        encrypted: false,
        trashed: false,
        createdAt: now,
        updatedAt: now
      };
      store.cloud.files.unshift(file);
      saveStore();
      return sendJson(res, 201, { file, files: store.cloud.files });
    }

    if (pathname.startsWith('/api/cloud/files/') && pathname.endsWith('/content') && method === 'GET') {
      const id = pathname.split('/')[4];
      const f = store.cloud.files.find((x) => x.id === id);
      if (!f) return sendJson(res, 404, { error: '文件不存在' });
      const p = path.join(CLOUD_DIR, path.basename(f.diskName));
      if (!fs.existsSync(p)) return sendJson(res, 404, { error: '磁盘文件不存在' });
      const download = parsedUrl.searchParams.get('download') === '1';
      res.writeHead(200, {
        'Content-Type': f.encrypted ? 'application/octet-stream' : (f.mime || 'application/octet-stream'),
        'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.name)}`
      });
      return fs.createReadStream(p).pipe(res);
    }

    if (pathname.startsWith('/api/cloud/files/') && pathname.endsWith('/encrypt') && method === 'POST') {
      const id = pathname.split('/')[4];
      const body = await readJsonBody(req);
      const passphrase = String(body.passphrase || '');
      if (passphrase.length < 4) return sendJson(res, 400, { error: '口令长度至少 4 位' });
      const f = store.cloud.files.find((x) => x.id === id);
      if (!f) return sendJson(res, 404, { error: '文件不存在' });
      const p = path.join(CLOUD_DIR, path.basename(f.diskName));
      const raw = fs.readFileSync(p);

      if (!f.encrypted) {
        const salt = crypto.randomBytes(16);
        const iv = crypto.randomBytes(12);
        const key = crypto.scryptSync(passphrase, salt, 32);
        const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
        const enc = Buffer.concat([cipher.update(raw), cipher.final()]);
        const tag = cipher.getAuthTag();
        const packed = Buffer.concat([Buffer.from('JVQ1'), salt, iv, tag, enc]);
        fs.writeFileSync(p, packed);
        f.encrypted = true;
        f.size = packed.length;
      } else {
        if (raw.subarray(0, 4).toString() !== 'JVQ1') return sendJson(res, 400, { error: '非 JOVQO 密文格式' });
        const salt = raw.subarray(4, 20);
        const iv = raw.subarray(20, 32);
        const tag = raw.subarray(32, 48);
        const enc = raw.subarray(48);
        const key = crypto.scryptSync(passphrase, salt, 32);
        try {
          const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
          decipher.setAuthTag(tag);
          const dec = Buffer.concat([decipher.update(enc), decipher.final()]);
          fs.writeFileSync(p, dec);
          f.encrypted = false;
          f.size = dec.length;
        } catch (_) {
          return sendJson(res, 403, { error: '口令错误，AES-256-GCM 认证失败' });
        }
      }
      f.updatedAt = new Date().toISOString();
      saveStore();
      return sendJson(res, 200, { file: f, files: store.cloud.files });
    }

    if (pathname.startsWith('/api/cloud/files/') && method === 'PATCH') {
      const id = pathname.split('/')[4];
      const body = await readJsonBody(req);
      const f = store.cloud.files.find((x) => x.id === id);
      if (!f) return sendJson(res, 404, { error: '文件不存在' });
      if (body.name) f.name = path.basename(body.name);
      if (typeof body.starred === 'boolean') f.starred = body.starred;
      if (typeof body.trashed === 'boolean') f.trashed = body.trashed;
      f.updatedAt = new Date().toISOString();
      saveStore();
      return sendJson(res, 200, { file: f, files: store.cloud.files });
    }

    if (pathname.startsWith('/api/cloud/files/') && method === 'DELETE') {
      const id = pathname.split('/')[4];
      const idx = store.cloud.files.findIndex((x) => x.id === id);
      if (idx === -1) return sendJson(res, 404, { error: '文件不存在' });
      const f = store.cloud.files[idx];
      const p = path.join(CLOUD_DIR, path.basename(f.diskName));
      if (fs.existsSync(p)) fs.unlinkSync(p);
      store.cloud.files.splice(idx, 1);
      saveStore();
      return sendJson(res, 200, { files: store.cloud.files });
    }

    if (pathname === '/api/cloud/remote/test' && method === 'POST') {
      const body = await readJsonBody(req);
      const { provider, endpoint, bucket, region, username, password } = body;
      if (!endpoint) return sendJson(res, 400, { error: '请填写服务端点 URL' });

      if (provider === 'webdav') {
        const auth = Buffer.from(`${username || ''}:${password || ''}`).toString('base64');
        const r = await httpRequest(endpoint, {
          method: 'PROPFIND',
          headers: { Authorization: `Basic ${auth}`, Depth: '1' }
        });
        if (r.status >= 200 && r.status < 300) {
          store.cloud.remoteConfig = { provider, endpoint, bucket: '', region: '', username, secretConfigured: Boolean(password) };
          saveStore();
          return sendJson(res, 200, { ok: true, message: `WebDAV 连接验证成功 (HTTP ${r.status})` });
        }
        checkUpstreamQuotaError('WebDAV Storage', r.status, '已触及 WebDAV 服务商限流或鉴权失败，已保留本地磁盘存储可用。', 'WebDAV rate limit or auth error; local disk storage remains available.');
      }

      if (provider === 'r2' || provider === 'b2') {
        if (!bucket || !username || !password) return sendJson(res, 400, { error: '请填写 Bucket、Access Key ID 与 Secret Access Key' });
        const r = await s3SignedRequest({
          endpoint,
          region: region || 'auto',
          accessKeyId: username,
          secretAccessKey: password,
          method: 'GET',
          objectPath: `/${bucket}?list-type=2&max-keys=5`
        });
        if (r.status >= 200 && r.status < 300) {
          store.cloud.remoteConfig = { provider, endpoint, bucket, region: region || 'auto', username, secretConfigured: true };
          saveStore();
          return sendJson(res, 200, { ok: true, message: `${provider.toUpperCase()} S3 SigV4 连接验证成功 (HTTP ${r.status})` });
        }
        checkUpstreamQuotaError(`${provider.toUpperCase()} S3 Storage`, r.status, '已触及免费额度/限流或密钥无效；可继续使用本机磁盘与 AES-256 保险箱。', 'Free-tier limit/rate cap hit or invalid credentials; local disk & AES-256 vault remain active.');
      }

      return sendJson(res, 400, { error: '请选择 webdav / r2 / b2 远程通道' });
    }

    // =========================================================================
    // 5. JOVQO 邮箱 APIs (Real IMAP4rev1 + SMTP / Resend / Brevo + .eml + RSA-2048 PGP)
    // =========================================================================
    if (pathname === '/api/mail/state' && method === 'GET') {
      if (!store.mail.pgp) {
        store.mail.pgp = generatePgpKeypair(store.mail.account.email || 'JOVQO Local User');
        saveStore();
      }
      if (!store.mail.imap) {
        store.mail.imap = { host: '', port: 993, secure: true, user: '', pass: '', mailbox: 'INBOX', mailboxes: ['INBOX'], lastSyncAt: null, totalExists: 0 };
      }
      return sendJson(res, 200, {
        account: store.mail.account,
        transport: {
          provider: store.mail.transport.provider,
          smtpHost: store.mail.transport.smtpHost,
          smtpPort: store.mail.transport.smtpPort,
          smtpSecure: store.mail.transport.smtpSecure,
          smtpUser: store.mail.transport.smtpUser,
          hasSecret: Boolean(store.mail.transport.smtpPass || store.mail.transport.apiKey)
        },
        imap: {
          host: store.mail.imap.host,
          port: store.mail.imap.port,
          secure: store.mail.imap.secure,
          user: store.mail.imap.user,
          hasPass: Boolean(store.mail.imap.pass),
          mailbox: store.mail.imap.mailbox || 'INBOX',
          mailboxes: store.mail.imap.mailboxes || ['INBOX'],
          lastSyncAt: store.mail.imap.lastSyncAt,
          totalExists: store.mail.imap.totalExists || 0
        },
        pgp: {
          identity: store.mail.pgp.identity,
          algorithm: store.mail.pgp.algorithm,
          fingerprint: store.mail.pgp.fingerprint,
          publicKey: store.mail.pgp.publicKey,
          createdAt: store.mail.pgp.createdAt
        },
        contacts: store.mail.contacts,
        messages: store.mail.messages,
        quotas: store.quotas.mail
      });
    }

    if (pathname === '/api/mail/config' && method === 'PATCH') {
      const body = await readJsonBody(req);
      if (!store.mail.imap) store.mail.imap = { host: '', port: 993, secure: true, user: '', pass: '', mailbox: 'INBOX', mailboxes: ['INBOX'], lastSyncAt: null, totalExists: 0 };
      if (body.name !== undefined) store.mail.account.name = String(body.name).trim();
      if (body.email !== undefined) store.mail.account.email = String(body.email).trim();
      if (body.provider) store.mail.transport.provider = body.provider;
      if (body.smtpHost !== undefined) store.mail.transport.smtpHost = String(body.smtpHost).trim();
      if (body.smtpPort !== undefined) store.mail.transport.smtpPort = Number(body.smtpPort) || 465;
      if (typeof body.smtpSecure === 'boolean') store.mail.transport.smtpSecure = body.smtpSecure;
      if (body.smtpUser !== undefined) store.mail.transport.smtpUser = String(body.smtpUser).trim();
      if (body.smtpPass) store.mail.transport.smtpPass = String(body.smtpPass);
      if (body.apiKey) store.mail.transport.apiKey = String(body.apiKey).trim();
      // Real IMAP configuration
      if (body.imapHost !== undefined) store.mail.imap.host = String(body.imapHost).trim();
      if (body.imapPort !== undefined) store.mail.imap.port = Number(body.imapPort) || 993;
      if (typeof body.imapSecure === 'boolean') store.mail.imap.secure = body.imapSecure;
      if (body.imapUser !== undefined) store.mail.imap.user = String(body.imapUser).trim();
      if (body.imapPass) store.mail.imap.pass = String(body.imapPass);
      if (body.imapMailbox !== undefined && String(body.imapMailbox).trim()) store.mail.imap.mailbox = String(body.imapMailbox).trim();
      saveStore();
      return sendJson(res, 200, { ok: true, message: '郵箱真實收發通道 (IMAP / SMTP / API) 設定已儲存至本機' });
    }

    // Real IMAP4rev1 Sync: LOGIN -> LIST -> SELECT -> UID SEARCH -> UID FETCH headers
    if (pathname === '/api/mail/imap/sync' && method === 'POST') {
      const body = await readJsonBody(req);
      if (!store.mail.imap) store.mail.imap = { host: '', port: 993, secure: true, user: '', pass: '', mailbox: 'INBOX', mailboxes: ['INBOX'], lastSyncAt: null, totalExists: 0 };
      const cfg = {
        host: (body.host !== undefined ? String(body.host).trim() : store.mail.imap.host),
        port: Number(body.port || store.mail.imap.port || 993),
        secure: typeof body.secure === 'boolean' ? body.secure : Boolean(store.mail.imap.secure),
        user: (body.user !== undefined ? String(body.user).trim() : store.mail.imap.user),
        pass: (body.pass ? String(body.pass) : store.mail.imap.pass),
        mailbox: (body.mailbox ? String(body.mailbox).trim() : (store.mail.imap.mailbox || 'INBOX')),
        limit: Math.min(50, Math.max(1, Number(body.limit) || 25)),
        rejectUnauthorized: body.rejectUnauthorized !== false
      };

      if (cfg.host && cfg.host !== '127.0.0.1' && cfg.host !== 'localhost') {
        assertOutboundAllowed(store, cfg.host);
      }
      const synced = await listMailboxesAndSync(cfg);
      store.mail.imap.mailboxes = synced.mailboxes;
      store.mail.imap.mailbox = synced.mailbox;
      store.mail.imap.totalExists = synced.totalExists;
      store.mail.imap.lastSyncAt = new Date().toISOString();

      let added = 0;
      for (const rm of synced.messages) {
        const existing = store.mail.messages.find((m) => m.imapUid === rm.uid && m.imapMailbox === rm.mailbox && m.imapHost === cfg.host);
        if (existing) {
          existing.read = rm.read;
          existing.starred = rm.starred;
        } else {
          store.mail.messages.unshift({
            id: uid('imap'),
            folder: 'inbox',
            imapHost: cfg.host,
            imapMailbox: rm.mailbox,
            imapUid: rm.uid,
            fromName: rm.fromName,
            from: rm.from,
            to: rm.to,
            cc: rm.cc,
            subject: rm.subject,
            body: '',
            bodyFetched: false,
            date: rm.date,
            read: rm.read,
            starred: rm.starred,
            size: rm.size,
            signed: false,
            deliveryInfo: `IMAP 实收 (${cfg.host} · ${rm.mailbox} · UID ${rm.uid})`
          });
          added++;
        }
      }
      saveStore();
      return sendJson(res, 200, {
        ok: true,
        host: cfg.host,
        mailbox: synced.mailbox,
        mailboxes: synced.mailboxes,
        totalExists: synced.totalExists,
        fetchedCount: synced.messages.length,
        addedCount: added,
        lastSyncAt: store.mail.imap.lastSyncAt,
        messages: store.mail.messages
      });
    }

    // Real IMAP4rev1 Full Body Fetch: UID FETCH <uid> (BODY.PEEK[]) + MIME decode
    if (pathname === '/api/mail/imap/fetch-body' && method === 'POST') {
      const body = await readJsonBody(req);
      const msg = store.mail.messages.find((m) => m.id === body.messageId);
      if (!msg || !msg.imapUid) return sendJson(res, 404, { error: '找不到对应的 IMAP 邮件记录' });

      const cfg = {
        host: body.host || msg.imapHost || store.mail.imap.host,
        port: Number(body.port || store.mail.imap.port || 993),
        secure: typeof body.secure === 'boolean' ? body.secure : Boolean(store.mail.imap.secure),
        user: body.user || store.mail.imap.user,
        pass: body.pass || store.mail.imap.pass,
        mailbox: msg.imapMailbox || store.mail.imap.mailbox || 'INBOX',
        uid: msg.imapUid,
        rejectUnauthorized: body.rejectUnauthorized !== false
      };
      if (cfg.host && cfg.host !== '127.0.0.1' && cfg.host !== 'localhost') {
        assertOutboundAllowed(store, cfg.host);
      }

      const full = await fetchFullImapMessage(cfg);
      msg.body = full.body;
      msg.attachments = full.attachments || [];
      msg.bodyFetched = true;
      msg.read = true;
      if (full.subject) msg.subject = full.subject;
      saveStore();
      return sendJson(res, 200, { ok: true, message: msg, messages: store.mail.messages });
    }

    if (pathname === '/api/mail/send' && method === 'POST') {
      const body = await readJsonBody(req);
      if (!body.to || !body.subject) return sendJson(res, 400, { error: '收件人与主题不能为空' });
      if (!store.mail.pgp) store.mail.pgp = generatePgpKeypair(store.mail.account.email || 'JOVQO Local User');

      const isDraft = Boolean(body.draft);
      let deliveryInfo = '仅存为本地草稿';
      let signature = null;

      if (body.sign) {
        const signer = crypto.createSign('SHA256');
        signer.update(`${body.subject}\n${body.body || ''}`);
        signature = signer.sign(store.mail.pgp.privateKey, 'base64');
      }

      if (!isDraft) {
        const tr = store.mail.transport;
        const fromAddr = store.mail.account.email || tr.smtpUser;
        if (tr.provider === 'resend') {
          if (!tr.apiKey || !fromAddr) return sendJson(res, 400, { error: '请先在通道配置中填入 Resend 免费 API Key 与发件邮箱' });
          const r = await httpRequest('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${tr.apiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ from: fromAddr, to: [body.to], subject: body.subject, text: body.body || '' })
          });
          checkUpstreamQuotaError('Resend Free Mail API', r.status, '已触及 Resend 免费上限（100封/天 · 3,000封/月），请切换 Brevo/SMTP 或改为本地签名归档导出 .eml。', 'Resend free limit reached (100/day, 3,000/mo); switch to Brevo/SMTP or archive locally as .eml.');
          store.quotas.mail.resend.sentToday++;
          deliveryInfo = '已通过 Resend 真实发送';
        } else if (tr.provider === 'brevo') {
          if (!tr.apiKey || !fromAddr) return sendJson(res, 400, { error: '请先填入 Brevo 免费 API Key 与发件邮箱' });
          const r = await httpRequest('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: { 'api-key': tr.apiKey, 'Content-Type': 'application/json' },
            body: JSON.stringify({ sender: { name: store.mail.account.name || 'JOVQO', email: fromAddr }, to: [{ email: body.to }], subject: body.subject, textContent: body.body || '' })
          });
          checkUpstreamQuotaError('Brevo Free Mail API', r.status, '已触及 Brevo 免费上限（300封/天），请切换 Resend/SMTP 或本地归档导出 .eml。', 'Brevo free limit reached (300/day); switch to Resend/SMTP or archive locally as .eml.');
          store.quotas.mail.brevo.sentToday++;
          deliveryInfo = '已通过 Brevo 真实发送';
        } else if (tr.provider === 'smtp') {
          if (!tr.smtpHost || !tr.smtpUser || !tr.smtpPass) return sendJson(res, 400, { error: '请先配置完整的 SMTP 服务器、账号与授权码' });
          if (tr.smtpHost !== '127.0.0.1' && tr.smtpHost !== 'localhost') {
            assertOutboundAllowed(store, tr.smtpHost);
          }
          await sendSmtpEmail({
            host: tr.smtpHost, port: tr.smtpPort, secure: tr.smtpSecure,
            user: tr.smtpUser, pass: tr.smtpPass, from: fromAddr || tr.smtpUser,
            to: body.to, subject: body.subject, body: body.body || ''
          });
          store.quotas.mail.smtp.sentToday++;
          deliveryInfo = `已通过 SMTP (${tr.smtpHost}) 真实发送`;
        } else {
          // Local archive mode — honestly states it was saved to local outbox/EML, NOT falsely claiming external delivery!
          store.quotas.mail.local.sentToday++;
          deliveryInfo = '离线归档模式：已本地签名归档（未配置外部 SMTP/API，可导出 .eml）';
        }
      }

      const msg = {
        id: uid('msg'),
        folder: isDraft ? 'drafts' : 'sent',
        fromName: store.mail.account.name || '本机发件人',
        from: store.mail.account.email || 'local@unconfigured',
        to: body.to,
        cc: body.cc || '',
        subject: body.subject,
        body: body.body || '',
        bodyFetched: true,
        date: new Date().toISOString(),
        read: true,
        starred: false,
        signed: Boolean(body.sign),
        signature: signature ? signature.slice(0, 72) + '...' : null,
        deliveryInfo
      };
      store.mail.messages.unshift(msg);
      saveStore();
      return sendJson(res, 201, { message: msg, deliveryInfo, messages: store.mail.messages, quotas: store.quotas.mail });
    }

    if (pathname === '/api/mail/import-eml' && method === 'POST') {
      const body = await readJsonBody(req);
      const raw = String(body.rawEml || '');
      if (!raw.trim()) return sendJson(res, 400, { error: 'EML 文件内容为空' });
      const parsed = parseRawRfc822(raw);
      const msg = {
        id: uid('msg'),
        folder: 'inbox',
        fromName: parsed.from || '导入邮件',
        from: parsed.from || 'unknown',
        to: parsed.to || store.mail.account.email || '',
        cc: parsed.cc || '',
        subject: parsed.subject || (body.filename || '导入的 .eml 邮件'),
        body: parsed.body,
        bodyFetched: true,
        attachments: parsed.attachments || [],
        date: parsed.date,
        read: false,
        starred: false,
        signed: false,
        deliveryInfo: '从本地真实 .eml 文件导入'
      };
      store.mail.messages.unshift(msg);
      saveStore();
      return sendJson(res, 201, { message: msg, messages: store.mail.messages });
    }

    if (pathname.startsWith('/api/mail/messages/') && method === 'PATCH') {
      const id = pathname.split('/')[4];
      const body = await readJsonBody(req);
      const msg = store.mail.messages.find((m) => m.id === id);
      if (!msg) return sendJson(res, 404, { error: '邮件不存在' });
      if (typeof body.read === 'boolean') msg.read = body.read;
      if (typeof body.starred === 'boolean') msg.starred = body.starred;
      if (body.folder) msg.folder = body.folder;
      saveStore();
      return sendJson(res, 200, { message: msg, messages: store.mail.messages });
    }

    if (pathname.startsWith('/api/mail/messages/') && method === 'DELETE') {
      const id = pathname.split('/')[4];
      store.mail.messages = store.mail.messages.filter((m) => m.id !== id);
      saveStore();
      return sendJson(res, 200, { messages: store.mail.messages });
    }

    if (pathname === '/api/mail/pgp/regenerate' && method === 'POST') {
      store.mail.pgp = generatePgpKeypair(store.mail.account.email || 'JOVQO Local User');
      saveStore();
      return sendJson(res, 200, {
        pgp: {
          identity: store.mail.pgp.identity,
          algorithm: store.mail.pgp.algorithm,
          fingerprint: store.mail.pgp.fingerprint,
          publicKey: store.mail.pgp.publicKey,
          createdAt: store.mail.pgp.createdAt
        }
      });
    }

    if (pathname === '/api/mail/contacts' && method === 'POST') {
      const body = await readJsonBody(req);
      if (!body.name || !body.email) return sendJson(res, 400, { error: '姓名与邮箱不能为空' });
      store.mail.contacts.unshift({ id: uid('ct'), name: body.name, email: body.email, org: body.org || '', note: body.note || '' });
      saveStore();
      return sendJson(res, 201, { contacts: store.mail.contacts });
    }

    if (pathname.startsWith('/api/mail/contacts/') && method === 'DELETE') {
      const id = pathname.split('/')[4];
      store.mail.contacts = store.mail.contacts.filter((c) => c.id !== id);
      saveStore();
      return sendJson(res, 200, { contacts: store.mail.contacts });
    }

    // =========================================================================
    // 6. JOVQO 地图 APIs (100% Real OSM Tiles + Nominatim + OSRM + Overpass)
    // =========================================================================
    if (pathname === '/api/maps/state' && method === 'GET') {
      return sendJson(res, 200, {
        bookmarks: store.maps.bookmarks,
        cache: getTileCacheStats(),
        quotas: store.quotas.maps
      });
    }

    // Real cached OSM / CARTO / OpenTopoMap Slippy Tile Proxy
    if (pathname.startsWith('/api/maps/tile/') && method === 'GET') {
      const parts = pathname.split('/').filter(Boolean); // api, maps, tile, style, z, x, y
      if (parts.length !== 7) return sendJson(res, 400, { error: '瓦片路径无效' });
      const style = parts[3];
      const z = parseInt(parts[4], 10);
      const x = parseInt(parts[5], 10);
      const y = parseInt(parts[6], 10);
      if (!['osm', 'hot', 'topo'].includes(style) || isNaN(z) || isNaN(x) || isNaN(y) || z < 0 || z > 19) {
        return sendJson(res, 400, { error: '无效的瓦片坐标或图层' });
      }
      const cacheFile = path.join(TILES_DIR, style, String(z), String(x), `${y}.png`);
      if (fs.existsSync(cacheFile)) {
        res.writeHead(200, { 'Content-Type': 'image/png', 'X-JOVQO-Tile-Cache': 'HIT', 'Cache-Control': 'public, max-age=86400' });
        return fs.createReadStream(cacheFile).pipe(res);
      }
      const urls = {
        osm: `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
        hot: `https://a.tile.openstreetmap.fr/hot/${z}/${x}/${y}.png`,
        topo: `https://a.tile.opentopomap.org/${z}/${x}/${y}.png`
      };
      const r = await httpRequest(urls[style], { timeoutMs: 7000 });
      checkUpstreamQuotaError('OpenStreetMap Tile Server', r.status, '已降级使用本地已缓存瓦片或真实 WGS-84 经纬网底图，不绘制假城市。', 'Degraded to locally cached tiles or WGS-84 graticule; zero fabricated cities.');
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(cacheFile, r.buffer);
      store.quotas.maps.osmTile.usedToday++;
      saveStore();
      res.writeHead(200, { 'Content-Type': 'image/png', 'X-JOVQO-Tile-Cache': 'MISS', 'Cache-Control': 'public, max-age=86400' });
      return res.end(r.buffer);
    }

    // Real Nominatim Geocoding (strictly throttled to <= 1 req/sec per OSM policy)
    if (pathname === '/api/maps/search' && method === 'GET') {
      const q = (parsedUrl.searchParams.get('q') || '').trim();
      if (!q) return sendJson(res, 400, { error: '请输入地名或地址' });
      const wait = Math.max(0, 1100 - (Date.now() - lastNominatimTs));
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      lastNominatimTs = Date.now();
      store.quotas.maps.nominatim.usedToday++;
      saveStore();
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&accept-language=zh-CN,en&q=${encodeURIComponent(q)}`;
      const r = await httpRequest(url);
      checkUpstreamQuotaError('OSM Nominatim', r.status, 'Nominatim 官方限流 ≤1次/秒；请稍后再试，或直接在地图上点选 WGS-84 坐标。', 'Nominatim enforces ≤1 req/s; retry shortly or pin WGS-84 coordinates directly on the map.');
      const rows = JSON.parse(r.text);
      return sendJson(res, 200, {
        results: rows.map((p) => ({
          name: p.display_name,
          lat: Number(p.lat),
          lon: Number(p.lon),
          type: p.type || p.class || 'place'
        })),
        quotas: store.quotas.maps
      });
    }

    // Real OSRM Routing
    if (pathname === '/api/maps/route' && method === 'GET') {
      const fromLat = Number(parsedUrl.searchParams.get('fromLat'));
      const fromLon = Number(parsedUrl.searchParams.get('fromLon'));
      const toLat = Number(parsedUrl.searchParams.get('toLat'));
      const toLon = Number(parsedUrl.searchParams.get('toLon'));
      const profile = ['driving', 'cycling', 'foot'].includes(parsedUrl.searchParams.get('profile')) ? parsedUrl.searchParams.get('profile') : 'driving';
      if ([fromLat, fromLon, toLat, toLon].some((v) => isNaN(v))) {
        return sendJson(res, 400, { error: '请提供有效的起终点经纬度坐标' });
      }
      store.quotas.maps.osrm.usedToday++;
      saveStore();
      const url = `https://router.project-osrm.org/route/v1/${profile}/${fromLon},${fromLat};${toLon},${toLat}?overview=full&geometries=geojson&steps=true`;
      const r = await httpRequest(url);
      checkUpstreamQuotaError('OSRM Public Routing', r.status, 'OSRM 公益服务限流或不可用；可使用顶部「球面测距」计算真实 Haversine 距离，绝不伪造假路线。', 'OSRM public server is rate-limited or unreachable; use Haversine spherical measurement instead — zero fake routes.');
      const data = JSON.parse(r.text);
      if (!data.routes || !data.routes.length) return sendJson(res, 404, { error: '未找到可达道路路径' });
      const rt = data.routes[0];
      const steps = ((rt.legs && rt.legs[0] && rt.legs[0].steps) || []).map((s) => ({
        name: s.name || '无名道路',
        maneuver: s.maneuver ? `${s.maneuver.type} ${s.maneuver.modifier || ''}`.trim() : '',
        distanceM: Math.round(s.distance || 0),
        durationSec: Math.round(s.duration || 0)
      }));
      return sendJson(res, 200, {
        distanceKm: Number((rt.distance / 1000).toFixed(2)),
        durationMin: Math.max(1, Math.round(rt.duration / 60)),
        coordinates: rt.geometry.coordinates, // [lon, lat][]
        steps,
        quotas: store.quotas.maps
      });
    }

    if (pathname === '/api/maps/bookmarks' && method === 'POST') {
      const body = await readJsonBody(req);
      if (!body.name || isNaN(Number(body.lat)) || isNaN(Number(body.lon))) {
        return sendJson(res, 400, { error: '请提供有效的标注名称与 WGS-84 经纬度' });
      }
      const bm = {
        id: uid('mp'),
        name: String(body.name).slice(0, 80),
        lat: Number(Number(body.lat).toFixed(6)),
        lon: Number(Number(body.lon).toFixed(6)),
        note: String(body.note || '').slice(0, 160),
        createdAt: new Date().toISOString()
      };
      store.maps.bookmarks.unshift(bm);
      saveStore();
      return sendJson(res, 201, { bookmark: bm, bookmarks: store.maps.bookmarks });
    }

    if (pathname.startsWith('/api/maps/bookmarks/') && method === 'DELETE') {
      const id = pathname.split('/')[4];
      store.maps.bookmarks = store.maps.bookmarks.filter((b) => b.id !== id);
      saveStore();
      return sendJson(res, 200, { bookmarks: store.maps.bookmarks });
    }

    if (pathname === '/api/maps/cache' && method === 'DELETE') {
      if (fs.existsSync(TILES_DIR)) fs.rmSync(TILES_DIR, { recursive: true, force: true });
      fs.mkdirSync(TILES_DIR, { recursive: true });
      return sendJson(res, 200, { cache: getTileCacheStats() });
    }

    // =========================================================================
    // OTA UPDATE (JOVQO standard: check -> notes -> user confirm -> SHA-256
    // verified download -> backup -> replace -> rollback on failure, with
    // live progress + cancellation).
    // The client never supplies download URLs; apply re-checks server-side
    // and only applies the version the check just returned.
    // Progress: GET /api/ota/progress (poll), cancel: POST /api/ota/cancel.
    // =========================================================================
    if (pathname === '/api/ota/progress' && method === 'GET') {
      return sendJson(res, 200, { ok: true, progress: otaProgressSnapshot() });
    }

    if (pathname === '/api/ota/cancel' && method === 'POST') {
      if (otaAbort) {
        otaAbort.abort();
        return sendJson(res, 200, { ok: true, cancelling: true, progress: otaProgressSnapshot() });
      }
      return sendJson(res, 200, { ok: false, reason: 'not_running', progress: otaProgressSnapshot() });
    }

    if (pathname === '/api/ota/check' && method === 'GET') {
      assertOutboundAllowed(store, 'github.com');
      const wasRunning = otaState.running;
      if (!wasRunning) {
        otaState = { ...otaState, stage: 'checking', reason: null,
          updatedAt: new Date().toISOString() };
      }
      const result = await ota.checkLatest(OTA_CURRENT_VERSION, OTA_REPO, {
        assetNameTemplate: OTA_ASSET_NAME_TEMPLATE,
        // Dummy/test overrides only; unset in production.
        githubBase: process.env.JOVQO_OTA_GITHUB_BASE || undefined,
        apiBase: process.env.JOVQO_OTA_API_BASE || undefined,
        onProgress: wasRunning ? undefined : otaApplyProgressEvent
      });
      if (!wasRunning && result.status !== 'error') {
        // Check finished; back to idle until the user confirms an update.
        otaState = { ...otaState, stage: 'idle',
          version: result.update ? result.update.version : otaState.version,
          updatedAt: new Date().toISOString() };
      }
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/ota/apply' && method === 'POST') {
      const body = await readJsonBody(req);
      if (body.confirm !== true && body.confirmed !== true) {
        return sendJson(res, 400, {
          ok: false, refused: true, reason: 'not_confirmed',
          errorZh: '未经用户确认，已拒绝更新。',
          errorEn: 'Update refused: user confirmation required.'
        });
      }
      if (otaAbort) {
        return sendJson(res, 409, {
          ok: false, refused: true, reason: 'busy',
          errorZh: '已有更新正在进行。',
          errorEn: 'An update is already in progress.',
          progress: otaProgressSnapshot()
        });
      }
      assertOutboundAllowed(store, 'github.com');
      const controller = new AbortController();
      otaAbort = controller;
      otaResetState(body.version || null);
      try {
        const check = await ota.checkLatest(OTA_CURRENT_VERSION, OTA_REPO, {
          assetNameTemplate: OTA_ASSET_NAME_TEMPLATE,
          // Dummy/test overrides only; unset in production.
          githubBase: process.env.JOVQO_OTA_GITHUB_BASE || undefined,
          apiBase: process.env.JOVQO_OTA_API_BASE || undefined,
          onProgress: otaApplyProgressEvent, signal: controller.signal
        });
        if (check.status !== 'update') {
          const cancelled = check.reason === 'cancelled';
          if (cancelled) {
            otaSetTerminal('cancelled', 'cancelled',
              '已取消更新，未做任何更改。', 'Update cancelled; nothing was changed.');
            return sendJson(res, 200, {
              ok: false, cancelled: true, reason: 'cancelled',
              messageZh: otaState.messageZh, messageEn: otaState.messageEn,
              progress: otaProgressSnapshot()
            });
          }
          otaSetTerminal('failed', check.status,
            check.message || '检查更新失败，未做任何更改。',
            check.messageEn || 'Update check failed; nothing was changed.');
          return sendJson(res, 409, {
            ok: false, refused: true, reason: check.status, check,
            messageZh: otaState.messageZh, messageEn: otaState.messageEn,
            progress: otaProgressSnapshot()
          });
        }
        if (body.version && body.version !== check.update.version) {
          otaSetTerminal('failed', 'version_mismatch',
            `确认的版本与最新版本不一致 (v${check.update.version})，请重新检查。`,
            `Confirmed version does not match latest (v${check.update.version}); check again.`);
          return sendJson(res, 409, {
            ok: false, refused: true, reason: 'version_mismatch',
            errorZh: otaState.messageZh, errorEn: otaState.messageEn,
            messageZh: otaState.messageZh, messageEn: otaState.messageEn,
            progress: otaProgressSnapshot()
          });
        }
        otaState.version = check.update.version;
        otaState.total = check.update.size || null;
        const destDir = path.join(DATA_DIR, 'ota-downloads');
        let downloaded;
        try {
          downloaded = await ota.downloadVerified(check.update, destDir, {
            onProgress: otaApplyProgressEvent, signal: controller.signal
          });
        } catch (err) {
          if (ota.isAbortError(err)) {
            // ota module already emitted the 'cancelled' stage event;
            // restate it terminally so pollers never see a frozen bar.
            otaSetTerminal('cancelled', 'cancelled',
              '已取消下载，未做任何更改。', 'Download cancelled; nothing was changed.');
            return sendJson(res, 200, {
              ok: false, cancelled: true, reason: 'cancelled',
              messageZh: otaState.messageZh, messageEn: otaState.messageEn,
              progress: otaProgressSnapshot()
            });
          }
          otaSetTerminal('failed', 'download_failed',
            '下载失败：' + err.message, 'Download failed: ' + err.message);
          return sendJson(res, 502, {
            ok: false, reason: 'download_failed', error: err.message,
            messageZh: otaState.messageZh, messageEn: otaState.messageEn,
            progress: otaProgressSnapshot()
          });
        }
        if (!downloaded) {
          otaSetTerminal('failed', 'checksum_failed',
            'SHA-256 校验失败，更新包已删除，未做任何更改。',
            'SHA-256 verification failed; package deleted, nothing changed.');
          return sendJson(res, 422, {
            ok: false, reason: 'checksum_failed',
            errorZh: otaState.messageZh, errorEn: otaState.messageEn,
            messageZh: otaState.messageZh, messageEn: otaState.messageEn,
            progress: otaProgressSnapshot()
          });
        }
        // Packaged executable (not plain node): replace it via the updater
        // script after this process exits. Running under Node (dev/source):
        // stage the verified package and say so honestly instead of faking
        // backup/install stages that never ran.
        const exeName = path.basename(process.execPath).toLowerCase();
        const isPackagedExe = exeName !== 'node' && exeName !== 'node.exe';
        if (process.platform === 'win32' && isPackagedExe
            && !/setup|installer/i.test(downloaded.assetName)) {
          const applied = await ota.applyUpdate({
            confirmed: true,
            currentPath: process.execPath,
            newPath: downloaded.filePath,
            backupPath: `${process.execPath}.bak`,
            pid: process.pid,
            onProgress: otaApplyProgressEvent,
            signal: controller.signal,
            version: downloaded.version
          });
          otaState.staged = false;
          if (!applied.ok) {
            otaSetTerminal(applied.cancelled ? 'cancelled' : 'failed',
              applied.reason || (applied.cancelled ? 'cancelled' : 'apply_failed'),
              applied.message || '更新失败，未做任何更改。',
              applied.messageEn || 'Update failed; nothing was changed.');
          } else {
            otaState.running = false;
            otaState.updatedAt = new Date().toISOString();
          }
          if (applied.ok) {
            // 'installing' was emitted; backup/replace run after exit.
            otaState.percent = 100;
            setTimeout(() => process.exit(0), 500);
          }
          return sendJson(res, 200, { ...applied, version: downloaded.version, staged: false });
        }
        otaState.running = false;
        otaState.staged = true;
        otaApplyProgressEvent({
          stage: 'done', percent: 100, eta: 0, version: downloaded.version,
          message: '更新包已下载并通过 SHA-256 校验，已暂存。当前以源码方式运行，未自动替换：请用新包替换后重启。',
          messageEn: 'Update package downloaded and SHA-256 verified, staged. Running from source, nothing was replaced automatically: replace with the new package and restart.'
        });
        return sendJson(res, 200, {
          ok: true, staged: true, mode: 'staged', version: downloaded.version,
          filePath: downloaded.filePath, sha256: downloaded.sha256,
          messageZh: '更新包已下载并通过 SHA-256 校验，已暂存。当前以源码方式运行，请用新包替换后重启。',
          messageEn: 'Update package downloaded and SHA-256 verified, staged. Running from source: replace with the new package and restart.'
        });
      } finally {
        if (otaAbort === controller) otaAbort = null;
        otaState.running = false;
      }
    }

    return sendJson(res, 404, { error: `未知的 API 路径: ${method} ${pathname}`, errorZh: `未知的 API 路径: ${method} ${pathname}`, errorEn: `Unknown API route: ${method} ${pathname}` });
  } catch (err) {
    if (err && err.payload) {
      return sendJson(res, err.httpStatus || 502, err.payload);
    }
    return sendJson(res, 502, {
      error: err.message || '请求处理失败',
      errorZh: err.message || '请求处理失败',
      errorEn: err.message || 'Request failed'
    });
  }
}

module.exports = { handleApi };
