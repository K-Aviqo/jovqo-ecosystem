'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.JOVQO_DATA_DIR
  ? path.resolve(process.env.JOVQO_DATA_DIR)
  : path.join(__dirname, '..', 'data');
const STORE_PATH = path.join(DATA_DIR, 'jovqo-store.json');
const CLOUD_DIR = path.join(DATA_DIR, 'cloud-files');
const BACKUP_DIR = path.join(DATA_DIR, 'driver-backups');
const MEDIA_DIR = path.join(DATA_DIR, 'media');
const TILES_DIR = path.join(DATA_DIR, 'map-tiles');
const ICONS_DIR = process.env.JOVQO_ICONS_DIR
  ? path.resolve(process.env.JOVQO_ICONS_DIR)
  : path.join(__dirname, '..', 'public', 'assets', 'icons');

function ensureDirs() {
  for (const d of [DATA_DIR, CLOUD_DIR, BACKUP_DIR, MEDIA_DIR, TILES_DIR, ICONS_DIR]) {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  }
}

function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

/**
 * STRICT ZERO-FAKE-DATA INITIAL STORE
 * Contains ONLY real metadata, explicit official free-tier quota specifications,
 * privacy controls, and empty user collections.
 */
function buildInitialData() {
  const now = new Date().toISOString();
  return {
    meta: {
      brand: 'JOVQO',
      author: 'JOVQO',
      version: '1.0.0',
      theme: '深松绿+金',
      scope: ['driver', 'music', 'video', 'cloud', 'mail', 'maps'],
      excludedByUser: ['erp (已开发好)', 'browser (已有单独任务)', 'ime (已有单独任务)'],
      iconsStatus: '待 JOVQO发图定稿（中性占位槽位）',
      zeroTelemetry: true,
      zeroFakeData: true,
      freeForever: true,
      createdAt: now,
      updatedAt: now
    },

    privacy: {
      offlineMode: false,
      defaultOutbound: 'zero-idle-on-demand-only',
      updatedAt: now
    },

    // Real free-tier / open-data quota declarations & real local usage counters (NEVER claim unlimited)
    quotas: {
      music: {
        itunes: { name: 'iTunes Search API', auth: '免 Key / 免注册', license: 'Apple Search API Terms', limit: '约 20 次请求/分钟；单次返回上限 20 条；仅 30 秒试听', degradation: '超限(429)或受阻时双语提示，不生成假歌曲；可切 Archive 或本地音频', usedToday: 0 },
        archive: { name: 'Internet Archive Audio', auth: '免 Key / 免注册', license: 'Public Domain / Creative Commons', limit: '公益共享带宽（公平使用限流）；单次检索上限 12 条、解析上限 8 条', degradation: '超时或限流时双语提示；可切 iTunes 或本地无损音频', usedToday: 0 },
        jamendo: { name: 'Jamendo API v3.0', auth: '需免费 Client ID', license: 'Creative Commons (非商业)', limit: '35,000 次请求/月（官方免费硬上限）；单次返回上限 20 条', degradation: '缺 Key 或超月额度(429)时双语提示并降级至 iTunes / Archive / 本地音频', usedToday: 0 },
        local: { name: '本地音频库', auth: '免联网', license: '用户私有文件', limit: '受宿主机真实磁盘可用空间与单次 30 MB HTTP 上传限制', degradation: '超 30 MB 或磁盘满时拒绝写入并提示', usedToday: 0 }
      },
      video: {
        archive: { name: 'Internet Archive Movies', auth: '免 Key / 免注册', license: 'Public Domain / Creative Commons', limit: '公益共享带宽（公平使用限流）；单次查询上限 12 条、解析上限 6 部', degradation: '限流或不可达时双语提示，绝不生成假影片；可加载直链或本地视频', usedToday: 0 },
        pexels: { name: 'Pexels Free Video API', auth: '需免费 API Key', license: 'Pexels License', limit: '200 次/小时，20,000 次/月（官方免费硬上限）；单次上限 12 条', degradation: '触发 429 超限时提示等待下小时重置，降级至 Archive 或本地视频', usedToday: 0 },
        local: { name: '本地视频与直链流', auth: '免联网', license: '用户自有媒体', limit: '受宿主机本地存储与浏览器解码能力限制', degradation: '格式不支持或链路失效时直接报错，不伪造画面', usedToday: 0 }
      },
      cloud: {
        local: { name: '本机真实磁盘存储', auth: '免 Key / 免注册', license: '用户私有数据', limit: '上限 = 宿主机真实磁盘剩余空间；单次上传限制 30 MB（含 AES-256-GCM 保险箱）', degradation: '空间不足或超 30 MB 拒绝写入并双语提示' },
        r2: { name: 'Cloudflare R2 (S3 兼容)', auth: '需 Cloudflare 免费账号密钥', license: 'Cloudflare Terms', limit: '10 GB 存储/月，100万次写入/月，1000万次读取/月，零出站费（超额官方计费）', degradation: '鉴权失败、超额或离线时报错并安全降级回本机磁盘' },
        b2: { name: 'Backblaze B2 (S3 兼容)', auth: '需 Backblaze 免费账号密钥', license: 'Backblaze Terms', limit: '10 GB 存储，每日免费下载 3 倍存储量，每日 2,500 次 Class B 交易', degradation: '触发日限额或离线时报错并降级本机磁盘' },
        webdav: { name: 'WebDAV (坚果云 / Nextcloud / Alist)', auth: '需地址与授权码', license: '依所接服务商协议', limit: '坚果云免费版：上传 1 GB/月、下载 3 GB/月；自建受宿主机磁盘与带宽限制', degradation: '401/403/507 超额或离线时双语报错并降级本机磁盘' }
      },
      mail: {
        smtp: { name: '标准 IMAP4rev1 / SMTP (Gmail / Outlook / QQ / 163)', auth: '需邮箱授权码', license: 'RFC 3501 / RFC 5321', limit: 'Gmail 500封/天 · Outlook 300封/天 · QQ/163 约 50~100封/天；单次 IMAP 同步上限 50 封', degradation: '密码错误或触及日发信上限时展示原始响应，可降级为本地 .eml 归档与 PGP 签名', sentToday: 0 },
        resend: { name: 'Resend Free Tier API', auth: '需免费 API Key', license: 'Resend Terms', limit: '3,000 封/月，100 封/天，速率 2 次/秒（官方免费硬上限）', degradation: '超限(429)双语提示并停止发送，可切 Brevo/SMTP 或导出 .eml', sentToday: 0 },
        brevo: { name: 'Brevo (Sendinblue) Free API', auth: '需免费 API Key', license: 'Brevo Terms', limit: '300 封/天（约 9,000 封/月，官方免费硬上限）', degradation: '触及 300 封/天(429/402)双语提示，可切 SMTP 或本地草稿', sentToday: 0 },
        local: { name: '本地 .eml 归档与 RSA-2048 PGP', auth: '免联网', license: '用户私有数据', limit: '受宿主机真实磁盘空间限制', degradation: '不伪造外部送达，明确标注为本地离线归档', sentToday: 0 }
      },
      maps: {
        osmTile: { name: 'OpenStreetMap / HOT-OSM / OpenTopoMap 瓦片', auth: '免 Key / 免注册', license: 'ODbL 1.0 / CC-BY-SA 3.0', limit: '公益共享瓦片（严禁批量抓取，按需加载并本地磁盘缓存复用，缩放 2–17）', degradation: '限流或离线优先读本地缓存，无缓存区域诚实显示真实 WGS-84 经纬网', usedToday: 0 },
        nominatim: { name: 'OSM Nominatim 地名检索', auth: '免 Key / 免注册', license: 'ODbL 1.0 · Nominatim Policy', limit: '官方硬上限：≤ 1 次请求/秒（后端强制 1.1s 节流）；单次最多返回 10 条', degradation: '超限(429)或离线时双语报错不返回假 POI，可手工点地图收藏 WGS-84 坐标', usedToday: 0 },
        osrm: { name: 'OSRM Public Demo 路径规划', auth: '免 Key / 免注册', license: 'BSD-2-Clause + ODbL', limit: '公益演示节点：仅限人工低频交互规划，不保证 SLA', degradation: '限流或离线时双语报错不造假路线，可降级使用离线 Haversine 球面测距', usedToday: 0 }
      }
    },

    // 1. JOVQO 驱动工具 — 100% real host snapshots & real OS install execution logs only
    driver: {
      lastScanAt: null,
      backups: [],
      installLogs: []
    },

    // 2. JOVQO 音乐 — starts empty until user searches open APIs or imports local files
    music: {
      config: {
        jamendoClientId: ''
      },
      tracks: [],
      playlists: [
        { id: 'pl_all', name: '我的全部曲库', trackIds: [] }
      ],
      eqPreset: '原声平坦',
      eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    },

    // 3. JOVQO 视频 — starts empty until user searches open APIs or loads local/URL videos
    video: {
      config: {
        pexelsApiKey: ''
      },
      videos: [],
      bookmarks: []
    },

    // 4. JOVQO 云盘 — starts empty (real files added by user live in data/cloud-files/)
    cloud: {
      folders: [
        { id: 'fld_root', name: '根目录', parentId: null, createdAt: now }
      ],
      files: [],
      shares: [],
      remoteConfig: {
        provider: 'local', // local | webdav | r2 | b2
        endpoint: '',
        bucket: '',
        region: 'auto',
        username: '',
        secretConfigured: false
      }
    },

    // 5. JOVQO 邮箱 — starts empty until user syncs real IMAP, imports .eml, or sends via SMTP/Resend/Brevo
    mail: {
      account: {
        name: '',
        email: '',
        signature: '——\n通过 JOVQO 邮箱客户端发送（零遥测 · 永久免费）'
      },
      transport: {
        provider: 'local', // local | smtp | resend | brevo
        smtpHost: '',
        smtpPort: 465,
        smtpSecure: true,
        smtpUser: '',
        smtpPass: '',
        apiKey: ''
      },
      imap: {
        host: '',
        port: 993,
        secure: true,
        user: '',
        pass: '',
        mailbox: 'INBOX',
        mailboxes: ['INBOX'],
        lastSyncAt: null,
        totalExists: 0
      },
      pgp: null,
      contacts: [],
      messages: []
    },

    // 6. JOVQO 地图 — starts empty until user pins real coordinates / searches Nominatim
    maps: {
      bookmarks: []
    }
  };
}

let _cache = null;

function loadStore() {
  ensureDirs();
  if (_cache) return _cache;
  if (fs.existsSync(STORE_PATH)) {
    try {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      _cache = JSON.parse(raw);
      return _cache;
    } catch (e) {
      console.error('[JOVQO Store] Corrupt store file, recreating:', e.message);
    }
  }
  _cache = buildInitialData();
  saveStore();
  return _cache;
}

function saveStore() {
  ensureDirs();
  if (!_cache) return;
  _cache.meta.updatedAt = new Date().toISOString();
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(_cache, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

module.exports = {
  DATA_DIR,
  STORE_PATH,
  CLOUD_DIR,
  BACKUP_DIR,
  MEDIA_DIR,
  TILES_DIR,
  ICONS_DIR,
  uid,
  ensureDirs,
  loadStore,
  saveStore
};
