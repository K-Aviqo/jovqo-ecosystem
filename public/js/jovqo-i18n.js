/* ==========================================================================
   JOVQO Ecosystem i18n, Unified Privacy Policy & Free-Source Quota Registry
   Languages: zh-CN (简体中文) | en (English)
   Strict zero-residual bilingual coverage across Hub & all 6 clients.
   ========================================================================== */

(function (global) {
  'use strict';

  const STORAGE_KEY = 'jovqo_lang';

  const QUOTA_CATALOG = {
    driver: [
      {
        id: 'os_local',
        name: { 'zh-CN': '本机 OS 硬件探针与原生安装器', en: 'Local OS Hardware Probe & Native Installer' },
        source: { 'zh-CN': 'Windows pnputil/msiexec/driverquery · Linux apt/dpkg/modprobe/sysfs · macOS installer/kextstat', en: 'Windows pnputil/msiexec/driverquery · Linux apt/dpkg/modprobe/sysfs · macOS installer/kextstat' },
        license: { 'zh-CN': '本机操作系统内置工具（随宿主 OS 许可）', en: 'Built-in OS utilities (subject to host OS license)' },
        auth: { 'zh-CN': '免 Key / 免注册（系统级写入需管理员或 root 权限）', en: 'No key / No signup (Admin or root required for system writes)' },
        limit: { 'zh-CN': '无第三方 API 次数配额；受宿主机磁盘空间、硬件接口可见性与当前用户权限限制（非无限）', en: 'No third-party API quota; bounded by host disk space, hardware visibility & OS privileges (not unlimited)' },
        degradation: { 'zh-CN': '权限不足、工具缺失或包无效时，如实返回 OS 退出码与 stderr，降级为只读硬件探测与本地快照导出，绝不模拟假成功。', en: 'On missing privilege, missing tool, or invalid package, returns raw OS exit code & stderr and degrades to read-only inspection & snapshot export without faking success.' }
      }
    ],
    music: [
      {
        id: 'itunes',
        name: { 'zh-CN': 'iTunes Search API', en: 'iTunes Search API' },
        source: { 'zh-CN': 'Apple iTunes Search API (itunes.apple.com)', en: 'Apple iTunes Search API (itunes.apple.com)' },
        license: { 'zh-CN': 'Apple 免费开放检索条款（仅限 30 秒正版试听片段与元数据）', en: 'Apple Search API Terms (30-sec official preview clips & metadata only)' },
        auth: { 'zh-CN': '免 Key / 免注册', en: 'No API key / No signup' },
        limit: { 'zh-CN': '约 20 次请求 / 分钟（官方动态限流）；单次查询返回上限 20 条；音频仅 30 秒试听', en: '~20 requests / minute (Apple dynamic rate limit); max 20 items/query; 30-sec previews only' },
        degradation: { 'zh-CN': '触发 HTTP 429/403 或网络受限时显示双语提示，不生成假歌曲；可等待 1 分钟冷却、切换 Internet Archive 或播放本地音频。', en: 'On HTTP 429/403 or network block, shows bilingual error with zero fake tracks; wait 1 min, switch to Internet Archive, or play local audio.' }
      },
      {
        id: 'archive',
        name: { 'zh-CN': 'Internet Archive Audio', en: 'Internet Archive Audio' },
        source: { 'zh-CN': 'Internet Archive (archive.org)', en: 'Internet Archive (archive.org)' },
        license: { 'zh-CN': '公共领域 (Public Domain) / Creative Commons（以单条作品声明为准）', en: 'Public Domain / Creative Commons (per-item license applies)' },
        auth: { 'zh-CN': '免 Key / 免注册', en: 'No API key / No signup' },
        limit: { 'zh-CN': '公益共享带宽（官方无固定月度上限但限制高频抓取）；本客户端单次检索上限 12 条、元数据解析上限 8 条', en: 'Non-profit shared bandwidth (fair-use throttling); client caps search at 12 rows & 8 metadata resolutions per query' },
        degradation: { 'zh-CN': '上游超时或 HTTP 429/503 时给出双语提示，可切换 iTunes 或导入本地无损 WAV/FLAC/MP3 播放。', en: 'On upstream timeout or HTTP 429/503, displays bilingual notice; switch to iTunes or import local WAV/FLAC/MP3 files.' }
      },
      {
        id: 'jamendo',
        name: { 'zh-CN': 'Jamendo API v3.0', en: 'Jamendo API v3.0' },
        source: { 'zh-CN': 'Jamendo Developer API (api.jamendo.com)', en: 'Jamendo Developer API (api.jamendo.com)' },
        license: { 'zh-CN': 'Creative Commons 独立音乐（非商业免费条款）', en: 'Creative Commons Indie Music (Non-commercial free tier)' },
        auth: { 'zh-CN': '需注册并填入个人免费 Client ID', en: 'Registration & free personal Client ID required' },
        limit: { 'zh-CN': '35,000 次请求 / 月（非商业免费档硬上限）；单次返回上限 20 条', en: '35,000 requests / month (non-commercial free tier hard cap); max 20 items/query' },
        degradation: { 'zh-CN': '未配置 Key 或超出月度 35,000 次限额（HTTP 429）时直接提示原因，降级使用 iTunes / Archive / 本地音频。', en: 'When key is missing or 35,000/mo quota is exceeded (HTTP 429), explains clearly and falls back to iTunes, Archive, or local audio.' }
      }
    ],
    video: [
      {
        id: 'archive',
        name: { 'zh-CN': 'Internet Archive Movies', en: 'Internet Archive Movies' },
        source: { 'zh-CN': 'Internet Archive Moving Image Archive (archive.org)', en: 'Internet Archive Moving Image Archive (archive.org)' },
        license: { 'zh-CN': '公共领域 / Creative Commons（以单部影片声明为准）', en: 'Public Domain / Creative Commons (per-film license applies)' },
        auth: { 'zh-CN': '免 Key / 免注册', en: 'No API key / No signup' },
        limit: { 'zh-CN': '公益共享带宽（公平使用限流）；本客户端单次检索上限 12 条、流地址解析上限 6 部', en: 'Non-profit shared bandwidth (fair-use rate limit); client caps search at 12 rows & 6 stream resolutions/query' },
        degradation: { 'zh-CN': '接口限流或超时时以双语告知，不生成假演示视频；可粘贴合法直链或打开本地 MP4/WebM 文件。', en: 'On rate limit or timeout, shows bilingual error with zero fake videos; load a direct MP4/WebM URL or local video file.' }
      },
      {
        id: 'pexels',
        name: { 'zh-CN': 'Pexels Free Video API', en: 'Pexels Free Video API' },
        source: { 'zh-CN': 'Pexels API (api.pexels.com)', en: 'Pexels API (api.pexels.com)' },
        license: { 'zh-CN': 'Pexels License（免费使用，禁止转售原素材）', en: 'Pexels License (free to use, no raw stock resale)' },
        auth: { 'zh-CN': '需注册并填入个人免费 API Key', en: 'Registration & free personal API Key required' },
        limit: { 'zh-CN': '200 次请求 / 小时，20,000 次请求 / 月（官方免费档硬上限）；单次返回上限 12 条', en: '200 requests / hour & 20,000 requests / month (official hard cap); max 12 items/query' },
        degradation: { 'zh-CN': '触及 200 次/时或 20,000 次/月上限（HTTP 429）时提示等待下小时重置，并可降级使用 Archive.org 或本地视频播放。', en: 'When 200/hr or 20,000/mo limit triggers HTTP 429, advises waiting for next hourly window or falling back to Archive.org / local video.' }
      }
    ],
    cloud: [
      {
        id: 'local',
        name: { 'zh-CN': '本机真实磁盘 + AES-256-GCM 保险箱', en: 'Local Host Disk + AES-256-GCM Vault' },
        source: { 'zh-CN': '宿主机本地文件系统 (data/cloud-files/)', en: 'Local host filesystem (data/cloud-files/)' },
        license: { 'zh-CN': '本地私有数据（100% 归用户所有）', en: 'Local private data (100% user-owned)' },
        auth: { 'zh-CN': '免 Key / 免注册', en: 'No key / No signup' },
        limit: { 'zh-CN': '容量上限 = 宿主机真实磁盘剩余空间；单次 HTTP 上传限制 30 MB（非无限）', en: 'Capacity cap = real host free disk space; single HTTP upload cap 30 MB (not unlimited)' },
        degradation: { 'zh-CN': '磁盘空间不足或超 30 MB 时直接拒绝写入并双语提示，不静默截断数据。', en: 'Rejects writes with bilingual notice if disk is full or payload exceeds 30 MB; never silently truncates.' }
      },
      {
        id: 'r2',
        name: { 'zh-CN': 'Cloudflare R2 (S3 兼容免费档)', en: 'Cloudflare R2 (S3-Compatible Free Tier)' },
        source: { 'zh-CN': 'Cloudflare R2 Object Storage', en: 'Cloudflare R2 Object Storage' },
        license: { 'zh-CN': 'Cloudflare Self-Serve Subscription Agreement', en: 'Cloudflare Self-Serve Subscription Agreement' },
        auth: { 'zh-CN': '需注册 Cloudflare 账号并配置 R2 Access Key / Secret', en: 'Cloudflare account & R2 Access Key / Secret required' },
        limit: { 'zh-CN': '10 GB 存储 / 月，1,000,000 次 Class A 写入 / 月，10,000,000 次 Class B 读取 / 月，零出站流量费（超额按官方计费）', en: '10 GB storage/mo, 1M Class A writes/mo, 10M Class B reads/mo, $0 egress (overage billed by Cloudflare)' },
        degradation: { 'zh-CN': '鉴权失败、超额或离线时返回 HTTP 状态并降级为本机磁盘存储，本地文件与加密保险箱不受影响。', en: 'On auth error, quota limit, or offline state, reports HTTP status and degrades safely to local disk storage.' }
      },
      {
        id: 'b2',
        name: { 'zh-CN': 'Backblaze B2 (S3 兼容免费档)', en: 'Backblaze B2 (S3-Compatible Free Tier)' },
        source: { 'zh-CN': 'Backblaze B2 Cloud Storage', en: 'Backblaze B2 Cloud Storage' },
        license: { 'zh-CN': 'Backblaze Terms of Service', en: 'Backblaze Terms of Service' },
        auth: { 'zh-CN': '需注册 Backblaze 账号并配置 Key ID / Application Key', en: 'Backblaze account & Key ID / Application Key required' },
        limit: { 'zh-CN': '10 GB 存储空间；每日免费下载上限为平均存储量的 3 倍；每日免费 Class B 交易 2,500 次', en: '10 GB storage; free daily egress up to 3x avg storage; 2,500 free Class B transactions/day' },
        degradation: { 'zh-CN': '触发日限额或连接受阻时明确提示并回退本机磁盘存储。', en: 'On daily cap or network block, reports error clearly and falls back to local disk.' }
      },
      {
        id: 'webdav',
        name: { 'zh-CN': '标准 WebDAV (坚果云 / Nextcloud / Alist)', en: 'Standard WebDAV (Jianguoyun / Nextcloud / Alist)' },
        source: { 'zh-CN': '用户自选 WebDAV 服务端点', en: 'User-configured WebDAV endpoint' },
        license: { 'zh-CN': '依所接 WebDAV 服务商协议而定', en: 'Subject to chosen WebDAV provider terms' },
        auth: { 'zh-CN': '需填入 WebDAV 地址、账号与应用密码', en: 'WebDAV URL, username & app password required' },
        limit: { 'zh-CN': '坚果云免费版：上传 1 GB / 月、下载 3 GB / 月；自建 Nextcloud / Alist 受自建服务器磁盘与带宽限制', en: 'Jianguoyun Free: 1 GB upload/mo & 3 GB download/mo; self-hosted Nextcloud/Alist bounded by host disk & bandwidth' },
        degradation: { 'zh-CN': '远程 401/403/507 超额或离线时双语报错，降级使用本地磁盘网盘。', en: 'On remote 401/403/507 quota error or offline state, reports bilingual error and falls back to local disk.' }
      }
    ],
    mail: [
      {
        id: 'imap_smtp',
        name: { 'zh-CN': '标准 IMAP4rev1 / SMTP (Gmail / Outlook / QQ / 163)', en: 'Standard IMAP4rev1 / SMTP (Gmail / Outlook / QQ / 163)' },
        source: { 'zh-CN': '用户自选邮箱服务商标准协议直连', en: 'Direct standard protocol connection to user mail provider' },
        license: { 'zh-CN': 'RFC 3501 / RFC 5321 开放标准；依各邮箱服务商条款', en: 'RFC 3501 / RFC 5321 open standards; subject to provider ToS' },
        auth: { 'zh-CN': '需邮箱账号与 IMAP/SMTP 应用专用密码（授权码）', en: 'Email account & IMAP/SMTP app password required' },
        limit: { 'zh-CN': 'Gmail 500 封/天 · Outlook 300 封/天 · QQ/163 免费版约 50~100 封/天；本客户端单次 IMAP 同步上限 50 封', en: 'Gmail 500/day · Outlook 300/day · QQ/163 Free ~50–100/day; client caps each IMAP sync at 50 messages' },
        degradation: { 'zh-CN': '密码错误、触发发信日上限或网络受阻时如实展示 IMAP/SMTP 原始响应，可降级为本地 .eml 导入导出与 RSA-2048 离线签名。', en: 'On auth failure, daily send cap, or network error, displays raw IMAP/SMTP status and falls back to local .eml import/export & offline RSA-2048 signing.' }
      },
      {
        id: 'resend',
        name: { 'zh-CN': 'Resend Free Tier API', en: 'Resend Free Tier API' },
        source: { 'zh-CN': 'Resend Email API (api.resend.com)', en: 'Resend Email API (api.resend.com)' },
        license: { 'zh-CN': 'Resend Terms of Service（免费档需验证发件域名）', en: 'Resend Terms of Service (free tier requires verified domain)' },
        auth: { 'zh-CN': '需注册 Resend 并填入免费 API Key', en: 'Resend account & free API Key required' },
        limit: { 'zh-CN': '3,000 封 / 月，100 封 / 天，速率 2 次 / 秒（官方免费档硬上限）', en: '3,000 emails / month, 100 / day, 2 req/sec (official free tier hard cap)' },
        degradation: { 'zh-CN': '超 100 封/天或 3,000 封/月（HTTP 429）时给出双语提示，不假装发送成功；可切换 Brevo / SMTP 或存为本地草稿导出 .eml。', en: 'When 100/day or 3,000/mo returns HTTP 429, shows bilingual error (never fakes delivery); switch to Brevo/SMTP or export .eml.' }
      },
      {
        id: 'brevo',
        name: { 'zh-CN': 'Brevo (Sendinblue) Free Tier API', en: 'Brevo (Sendinblue) Free Tier API' },
        source: { 'zh-CN': 'Brevo Transactional API (api.brevo.com)', en: 'Brevo Transactional API (api.brevo.com)' },
        license: { 'zh-CN': 'Brevo Terms of Use', en: 'Brevo Terms of Use' },
        auth: { 'zh-CN': '需注册 Brevo 并填入免费 API Key', en: 'Brevo account & free API Key required' },
        limit: { 'zh-CN': '300 封 / 天（约 9,000 封 / 月，官方免费档硬上限）', en: '300 emails / day (~9,000 / month, official free tier hard cap)' },
        degradation: { 'zh-CN': '触及 300 封/天上限（HTTP 429/402）时停止发送并双语告知，可切换 SMTP 或本地归档。', en: 'When 300/day limit hits HTTP 429/402, halts with bilingual notice; switch to SMTP or local archive.' }
      }
    ],
    maps: [
      {
        id: 'osm_tile',
        name: { 'zh-CN': 'OpenStreetMap / HOT-OSM / OpenTopoMap 瓦片', en: 'OpenStreetMap / HOT-OSM / OpenTopoMap Tiles' },
        source: { 'zh-CN': 'tile.openstreetmap.org / tile.openstreetmap.fr/hot / tile.opentopomap.org', en: 'tile.openstreetmap.org / tile.openstreetmap.fr/hot / tile.opentopomap.org' },
        license: { 'zh-CN': 'ODbL 1.0 / CC-BY-SA 3.0（必须保留 © OpenStreetMap contributors 署名）', en: 'ODbL 1.0 / CC-BY-SA 3.0 (© OpenStreetMap contributors attribution required)' },
        auth: { 'zh-CN': '免 Key / 免注册（遵循合规 User-Agent 与本地缓存复用政策）', en: 'No key / No signup (compliant User-Agent & local cache reuse required)' },
        limit: { 'zh-CN': '公益共享瓦片服务器：严禁批量离线抓取，单会话按需加载并缓存于 data/map-tiles/（缩放级别 2–17）', en: 'Community tile servers: bulk scraping prohibited; on-demand loading cached in data/map-tiles/ (zoom 2–17)' },
        degradation: { 'zh-CN': '瓦片限流或离线时自动优先读取本地磁盘缓存，无缓存区域诚实显示真实 WGS-84 经纬网，绝不伪造假地图。', en: 'On rate limit or offline mode, serves cached tiles from disk and renders honest WGS-84 graticule for uncached areas (no fake map).' }
      },
      {
        id: 'nominatim',
        name: { 'zh-CN': 'OSM Nominatim 地名检索', en: 'OSM Nominatim Geocoder' },
        source: { 'zh-CN': 'nominatim.openstreetmap.org', en: 'nominatim.openstreetmap.org' },
        license: { 'zh-CN': 'ODbL 1.0 · Nominatim Usage Policy', en: 'ODbL 1.0 · Nominatim Usage Policy' },
        auth: { 'zh-CN': '免 Key / 免注册', en: 'No key / No signup' },
        limit: { 'zh-CN': '官方硬上限：≤ 1 次请求 / 秒（后端强制内置 1.1 秒节流队列）；单次最多返回 10 条结果；禁止自动补全高频请求', en: 'Official hard cap: ≤ 1 req/sec (backend enforces 1.1s throttle); max 10 results/query; no high-frequency autocomplete' },
        degradation: { 'zh-CN': 'HTTP 429 或网络不可用时双语提示，不返回假 POI；用户仍可在地图上直接点击收藏真实 WGS-84 坐标与球面测距。', en: 'On HTTP 429 or network block, shows bilingual notice with zero fake POIs; manual WGS-84 pinning & Haversine measurement remain available.' }
      },
      {
        id: 'osrm',
        name: { 'zh-CN': 'OSRM Public Demo 路径规划', en: 'OSRM Public Demo Router' },
        source: { 'zh-CN': 'router.project-osrm.org', en: 'router.project-osrm.org' },
        license: { 'zh-CN': 'BSD-2-Clause 开源引擎 + OSM ODbL 路网数据', en: 'BSD-2-Clause engine + OSM ODbL road network data' },
        auth: { 'zh-CN': '免 Key / 免注册', en: 'No key / No signup' },
        limit: { 'zh-CN': '公益演示服务器：仅限人工低频交互式规划（驾车/骑行/步行），不保证 SLA 且禁止高频商业压测', en: 'Public demo server: low-frequency interactive routing only (drive/bike/foot); no SLA, no commercial load' },
        degradation: { 'zh-CN': '演示节点限流或离线时双语告知，不伪造假路线；可降级使用内置离线 Haversine 球面测距工具计算两点直线距离。', en: 'On demo limit or offline state, notifies bilingually with zero fake routes; use built-in offline Haversine distance tool instead.' }
      }
    ]
  };

  const PRIVACY_SECTIONS = {
    'zh-CN': {
      title: 'JOVQO 三包共同隐私说明（浏览器 / 输入法 / 生态统一口径）',
      subtitle: '母品牌 JOVQO · 作者 JOVQO · 零遥测 · 零假数据 · 本地优先',
      items: [
        {
          h: '1. 默认外联状态（严格离线优先）',
          p: '软件启动与空闲期间默认发起 0 次外部网络请求：无自动更新探测、无遥测心跳、无外部字体/图标 CDN。仅当您主动点击检索、地图加载、IMAP/SMTP 收发或远程云校验时，才会向您明确选定的目标服务发起单次请求；开启「严格离线模式」后，后端将在程序级阻断全部外部出站连接。'
        },
        {
          h: '2. 数据收集、本地存储与上传边界',
          p: 'JOVQO 不收集任何使用统计、设备指纹、崩溃日志或账号信息，且不运营任何中心化用户服务器。全部数据（设置、云盘文件、AES-256-GCM 密文、驱动快照、PGP 私钥、本地瓦片缓存）均仅保存于本机 data/ 目录。除您主动触发并指定的第三方开放/自配服务外，绝不上传任何字节。'
        },
        {
          h: '3. 可选第三方服务清单',
          p: '仅在您主动使用时按需直连：iTunes Search、Internet Archive、Jamendo、Pexels、Cloudflare R2、Backblaze B2、自选 WebDAV、自选 IMAP/SMTP、Resend、Brevo、OpenStreetMap / HOT-OSM / OpenTopoMap、Nominatim、OSRM。各服务均受其官方隐私条款与免费额度上限约束，详见各客户端额度公示栏。'
        },
        {
          h: '4. 用户控制开关与一键撤销方式',
          p: '您可随时：(a) 在顶部或本面板一键开启「严格离线模式」阻断全部外联；(b) 点击「一键清除所有已保存凭证」立即抹除本机保存的 API Key、IMAP/SMTP 密码与远程云配置；(c) 清理本地地图瓦片缓存、删除快照/文件，或直接删除程序同级 data/ 目录彻底清除全部本地数据。'
        }
      ],
      offlineToggleLabel: '严格离线模式（阻断全部外部网络请求）',
      offlineOnBadge: '已阻断全部外联',
      offlineOffBadge: '按需外联（默认静默 0 请求）',
      revokeCredsBtn: '一键撤销并清除所有第三方密钥与密码',
      clearCacheBtn: '清除本地地图瓦片缓存',
      revokeConfirmOk: '已彻底清除所有本地保存的第三方 API Key、IMAP/SMTP 密码与远程云凭证。'
    },
    en: {
      title: 'JOVQO Unified Privacy Notice (Consistent Across Browser, IME & Ecosystem)',
      subtitle: 'Brand: JOVQO · Author: JOVQO · Zero Telemetry · Zero Fake Data · Local-First',
      items: [
        {
          h: '1. Default Outbound Network Status (Strict Offline-First)',
          p: 'At startup and while idle, JOVQO sends 0 external network requests: no telemetry beacons, no update checks, no external font/icon CDNs. Outbound traffic occurs ONLY when you explicitly trigger a search, map tile fetch, IMAP/SMTP sync, or remote cloud check. Enabling "Strict Offline Mode" blocks all outbound connections at the backend layer.'
        },
        {
          h: '2. Data Collection, Local Storage & Upload Boundaries',
          p: 'JOVQO collects zero analytics, zero device fingerprints, zero crash telemetry, and operates no central servers. All user data (settings, cloud files, AES-256-GCM vault ciphertexts, driver snapshots, RSA-2048 PGP private keys, cached tiles) stays 100% on your local disk under ./data/. Nothing is uploaded unless you explicitly send it to a third-party service you configure.'
        },
        {
          h: '3. Optional Third-Party Services',
          p: 'Contacted strictly on explicit user action: iTunes Search, Internet Archive, Jamendo, Pexels, Cloudflare R2, Backblaze B2, custom WebDAV, custom IMAP/SMTP, Resend, Brevo, OpenStreetMap / HOT-OSM / OpenTopoMap, Nominatim, and OSRM. Each is governed by its own terms and official free-tier limits disclosed in each client.'
        },
        {
          h: '4. User Controls & Instant Revocation',
          p: 'At any time you can: (a) toggle "Strict Offline Mode" to block all external traffic; (b) click "Revoke & Wipe All Saved Credentials" to erase all stored API keys, IMAP/SMTP passwords, and remote storage configs; (c) purge local map tile cache, delete individual records, or delete the ./data/ folder to remove all local state.'
        }
      ],
      offlineToggleLabel: 'Strict Offline Mode (block all external outbound requests)',
      offlineOnBadge: 'All Outbound Blocked',
      offlineOffBadge: 'On-Demand Only (0 Idle Traffic)',
      revokeCredsBtn: 'Revoke & Wipe All Saved Third-Party Keys/Passwords',
      clearCacheBtn: 'Clear Local Map Tile Cache',
      revokeConfirmOk: 'All locally saved API keys, IMAP/SMTP passwords, and remote cloud credentials have been wiped.'
    }
  };

  const UI_STRINGS = {
    'zh-CN': {
      hubTitle: 'JOVQO 生态客户端套件',
      hubSub: '母品牌 JOVQO · 作者 JOVQO · 深松绿+金',
      backHub: '← 生态中枢',
      zeroBadge: '零遥测 · 零假数据',
      privacyBtn: '隐私说明',
      otaBtn: '检查更新',
      iconSlotsBtn: '图标槽位（待 JOVQO发图）',
      downloadBtn: '⬇ 运行包与源码',
      popoutBtn: '独立页 ↗',
      searchPlaceholder: '检索本地文件、邮件、曲库、坐标 (Ctrl+K)',
      sidebarOverview: '生态总览与额度表',
      sidebarSection: '六大客户端（多任务保活）',
      sidebarAuthor: 'JOVQO · 作者 JOVQO',
      sidebarIcons: '图标已替换：',
      sidebarSlotsUnit: '槽位',
      heroTag: 'JOVQO ECOSYSTEM · 6 CLIENTS · ZERO TELEMETRY · ZERO FAKE DATA',
      heroH1: 'JOVQO 生态六大客户端（真实开放数据 · 零假数据）',
      heroDesc: '本生态仅包含 驱动工具、音乐、视频、云盘、邮箱、地图 六大客户端（ERP 已独立完成，浏览器与输入法由独立任务承接，绝不重复开发）。全站图标保持中性「待发图」占位槽位，等待 JOVQO 发图后一键替换。',
      heroBadge1: '零遥测 · 默认 0 外联',
      heroBadge2: '明示免费额度上限 · 绝不标无限',
      heroBadge3: '图标待 JOVQO发图定稿',
      hostCardTitle: '宿主机真实运行态',
      hostReading: '正在读取...',
      sixClientsH2: '六大生态客户端',
      sixClientsHint: '点击卡片在左侧多任务保活打开，或点右侧「独立页」新标签打开',
      openClient: '打开客户端 →',
      quotaTableH2: '免费数据源／服务官方额度上限、许可与降级总表',
      colClient: '客户端',
      colSource: '数据源与许可',
      colAuth: 'Key / 注册',
      colLimit: '官方免费上限（次数/容量/速率/周期）',
      colDegrade: '超限表现与降级方式',
      footerLeft: '母品牌 JOVQO · 作者 JOVQO · 主题：深松绿+金 · 零遥测永久免费',
      footerRight: '6 客户端 · 真实开放 API · 零假数据 · 简体中文 / English 双语',
      slotHint: '待发图',
      slotTooltip: '图标待 JOVQO发图定稿 · 放入 public/assets/icons/ 自动替换',
      close: '关闭',
      offlineModeActive: '当前已开启严格离线模式',
      quotaDrawerTitle: '免费数据源上限、许可与降级明细',
      viewQuotasBtn: '额度上限明细',
      langSwitch: 'EN',
      noMatchSearch: '本地真实库暂无匹配项'
    },
    en: {
      hubTitle: 'JOVQO Ecosystem Suite',
      hubSub: 'Brand: JOVQO · Author: JOVQO ·  Deep Pine & Gold',
      backHub: '← Ecosystem Hub',
      zeroBadge: 'Zero Telemetry · Zero Fake Data',
      privacyBtn: 'Privacy',
      otaBtn: 'Check for Updates',
      iconSlotsBtn: 'Icon Slots (Pending JOVQO)',
      downloadBtn: '⬇ EXE & Source',
      popoutBtn: 'Pop Out ↗',
      searchPlaceholder: 'Search local files, mail, tracks, pins (Ctrl+K)',
      sidebarOverview: 'Overview & Free Quotas',
      sidebarSection: '6 Clients (Multitasking)',
      sidebarAuthor: 'JOVQO · Author JOVQO',
      sidebarIcons: 'Icons replaced: ',
      sidebarSlotsUnit: 'slots',
      heroTag: 'JOVQO ECOSYSTEM · 6 CLIENTS · ZERO TELEMETRY · ZERO FAKE DATA',
      heroH1: 'JOVQO 6-Client Ecosystem (Real Open Data · Zero Fake Data)',
      heroDesc: 'Strictly scoped to 6 clients: Driver Tool, Music, Video, Cloud Drive, Mail, and Maps (ERP is already built; Browser & IME have dedicated tasks). All icons remain neutral placeholders awaiting JOVQO official artwork.',
      heroBadge1: 'Zero Telemetry · 0 Idle Outbound',
      heroBadge2: 'Explicit Free Quotas · Never Claimed Unlimited',
      heroBadge3: 'Icon Slots Pending Artwork',
      hostCardTitle: 'Live Host Runtime Status',
      hostReading: 'Reading host...',
      sixClientsH2: 'Six Ecosystem Clients',
      sixClientsHint: 'Click a card to launch in persistent sidebar stage, or open standalone.',
      openClient: 'Open Client →',
      quotaTableH2: 'Free Data Sources: Official Limits, Licenses & Degradation Matrix',
      colClient: 'Client',
      colSource: 'Source & License',
      colAuth: 'Key / Signup',
      colLimit: 'Official Free Limit (Count / Size / Rate / Cycle)',
      colDegrade: 'Over-Quota Behavior & Fallback',
      footerLeft: 'Brand: JOVQO · Author: JOVQO · Theme:  Deep Pine & Gold · Zero Telemetry & Free',
      footerRight: '6 Clients · Real Open APIs · Zero Fake Data · zh-CN / English',
      slotHint: 'TBD',
      slotTooltip: 'Placeholder icon slot awaiting JOVQO artwork in public/assets/icons/',
      close: 'Close',
      offlineModeActive: 'Strict Offline Mode Active',
      quotaDrawerTitle: 'Free Source Limits, Licenses & Degradation Details',
      viewQuotasBtn: 'Quota Limits',
      langSwitch: '中文',
      noMatchSearch: 'No matching local records found'
    }
  };

  function getLang() {
    try {
      const v = localStorage.getItem(STORAGE_KEY);
      if (v === 'en' || v === 'zh-CN') return v;
    } catch (_) {}
    return 'zh-CN';
  }

  function setLang(lang) {
    const next = lang === 'en' ? 'en' : 'zh-CN';
    try { localStorage.setItem(STORAGE_KEY, next); } catch (_) {}
    document.documentElement.lang = next;
    // Notify embedded iframes
    document.querySelectorAll('iframe').forEach((fr) => {
      try { fr.contentWindow.postMessage({ type: 'jovqo-lang', lang: next }, '*'); } catch (_) {}
    });
    window.dispatchEvent(new CustomEvent('jovqo-lang-change', { detail: { lang: next } }));
    return next;
  }

  function t(key) {
    const lang = getLang();
    return (UI_STRINGS[lang] && UI_STRINGS[lang][key]) || UI_STRINGS['zh-CN'][key] || key;
  }

  function pick(obj) {
    if (!obj || typeof obj !== 'object') return String(obj ?? '');
    const lang = getLang();
    return obj[lang] ?? obj['zh-CN'] ?? obj.en ?? '';
  }

  // Listen to parent Hub language broadcast inside iframes
  window.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'jovqo-lang' && (e.data.lang === 'en' || e.data.lang === 'zh-CN')) {
      try { localStorage.setItem(STORAGE_KEY, e.data.lang); } catch (_) {}
      document.documentElement.lang = e.data.lang;
      window.dispatchEvent(new CustomEvent('jovqo-lang-change', { detail: { lang: e.data.lang } }));
    }
  });

  global.JOVQO_I18N = {
    QUOTA_CATALOG,
    PRIVACY_SECTIONS,
    UI_STRINGS,
    getLang,
    setLang,
    t,
    pick
  };
})(window);
