# JOVQO 共同隐私说明 / JOVQO Unified Privacy Notice

> **适用范围 / Scope**：JOVQO 三包共同口径（JOVQO 浏览器 / JOVQO 输入法 / JOVQO 生态套件）  
> **母品牌 / Brand**：JOVQO ｜ **作者 / Author**：JOVQO (JOVQO)  
> **版本 / Version**：v1.0.0

---

## 简体中文

### 1. 默认外联状态
- **默认零后台外联**：启动后仅监听本机回环地址 `127.0.0.1`，不向任何 JOVQO 服务器或第三方服务器发送遥测、统计、崩溃报告、更新检查或心跳请求。
- **按需触发机制**：仅在您主动点击「检索」「IMAP 收信」「发信」「地图加载/检索/导航」「远程云连通性测试」或操作系统包管理器安装驱动时，才向对应目标主机发起连接。
- **离线防外联开关**：您可在生态中枢或任意客户端顶部点击「隐私说明 → 严格离线模式」一键阻断全部外部主机访问（本地离线功能与已缓存瓦片不受影响）。

### 2. 数据收集、本地存储与上传边界
- **零收集、零遥测**：本软件不收集、不追踪、不画像、不出售任何个人身份信息、使用行为或设备指纹；前端页面零外部 CDN 脚本、字体或追踪像素。
- **本地存储路径**：所有数据均保存在本机应用目录 `./data/`（或环境变量 `JOVQO_DATA_DIR` 指定目录）：
  - `data/jovqo-store.json`：设置、收藏、书签、邮件索引、配置与配额计数
  - `data/cloud-files/`：本地云盘文件（支持 scrypt + AES-256-GCM 磁盘加密，口令永不落盘、永不上传）
  - `data/driver-backups/`：硬件/驱动快照 JSON
  - `data/media/`：本地导入音频文件
  - `data/map-tiles/`：已浏览地图瓦片的本地磁盘复用缓存
  - `data/driver-staging/`：本地驱动安装包暂存
- **本地加密与密钥边界**：RSA-2048 PGP 密钥对在本机生成，私钥永不上传；云盘加密口令仅在内存中即时派生密钥，不写入存储文件。
- **上传边界**：除您主动发起的邮件发送（SMTP/Resend/Brevo）、远程云验证（R2/B2/WebDAV）或开放 API 查询关键词外，不会向任何外部节点上传本地文件或数据库。

### 3. 可选第三方服务与开放数据源清单
以下服务均为您**主动选择触发**，遵循各自官方隐私条款与免费额度上限：
- **音频开放源**：Apple iTunes Search API (`itunes.apple.com`)、Internet Archive (`archive.org`)、Jamendo API (`api.jamendo.com`，需自填 Key)
- **视频开放源**：Internet Archive (`archive.org`)、Pexels Free Video API (`api.pexels.com`，需自填 Key)
- **远程云存储（可选）**：Cloudflare R2、Backblaze B2、用户自填 WebDAV 端点
- **邮件协议与发信通道（可选）**：用户自填 IMAP4rev1 / SMTP 邮件服务器、Resend API (`api.resend.com`)、Brevo API (`api.brevo.com`)
- **开放地理服务**：OpenStreetMap Tile Server (`tile.openstreetmap.org`)、HOT-OSM (`a.tile.openstreetmap.fr`)、OpenTopoMap (`a.tile.opentopomap.org`)、OSM Nominatim (`nominatim.openstreetmap.org`)、OSRM Public Demo (`router.project-osrm.org`)
- **操作系统驱动源（仅主动安装时）**：Windows `pnputil`/`msiexec`（本地文件）或 Linux 宿主机配置的 `apt` 软件源

### 4. 用户开关与撤销方式
- **即时阻断外联**：在任意页面顶部打开「隐私说明」→ 开启「严格离线模式」（立即持久化并在服务端强制拦截所有外部请求，返回 HTTP 403 双语说明）。
- **一键撤销全部本地凭据**：在「隐私说明」中点击「一键撤销全部本地密钥/密码」（或调用 `POST /api/privacy/revoke-credentials`），立即清除已保存的 Jamendo Client ID、Pexels API Key、R2/B2/WebDAV 配置、IMAP 密码与 SMTP/Resend/Brevo 密钥。
- **清理地图缓存**：在「隐私说明」或地图「瓦片缓存」面板点击「清理本地瓦片缓存」（或 `DELETE /api/maps/cache`）。
- **彻底抹除本地数据**：关闭程序后直接删除 `./data/` 目录及浏览器中该域名的 `localStorage`（仅存 `jovqo_lang` 语言偏好），即可完全恢复初始干净状态。

---

## English

### 1. Default Outbound Status
- **Zero Idle Outbound Traffic**: On startup, the app binds exclusively to loopback `127.0.0.1` and emits **zero** telemetry, analytics, crash reports, update pings, or background beacons to JOVQO or any third party.
- **On-Demand Only**: Outbound connections occur solely when you explicitly click Search, Sync IMAP, Send Mail, Map Tile/Search/Route, Remote Cloud Verify, or invoke OS package installation.
- **Strict Offline Mode**: Open **Privacy** in the top bar of the Hub or any client and enable **Strict Offline Mode** to block all external hosts server-side (HTTP 403) while keeping local offline features and cached tiles functional.

### 2. Data Collection, Local Storage & Upload Boundaries
- **Zero Collection / Zero Telemetry**: No personal data, analytics, behavioral tracking, or hardware fingerprinting is ever collected or transmitted. Zero external CDNs, fonts, or tracking pixels exist in any HTML/CSS/JS asset.
- **Local Storage Locations**: All state stays on your machine under `./data/` (or `JOVQO_DATA_DIR`):
  - `data/jovqo-store.json`: preferences, bookmarks, mail index, quota counters, and optional user configs
  - `data/cloud-files/`: local cloud files (optional scrypt + AES-256-GCM disk encryption; passphrases are never stored or uploaded)
  - `data/driver-backups/`: real hardware/driver inventory JSON snapshots
  - `data/media/`: locally imported audio files
  - `data/map-tiles/`: local disk cache of visited map tiles
  - `data/driver-staging/`: staged local driver packages
- **Cryptographic Key Boundary**: RSA-2048 PGP keypairs are generated locally; private keys never leave your device. Vault passphrases exist only in memory during encrypt/decrypt operations.
- **Upload Boundary**: Nothing is uploaded externally unless you explicitly trigger mail delivery (SMTP/Resend/Brevo), remote cloud verification (R2/B2/WebDAV), or submit search keywords to an open API.

### 3. Optional Third-Party Services & Open Data Sources
All external services below are strictly opt-in / user-triggered and governed by their respective terms and free-tier caps:
- **Audio APIs**: Apple iTunes Search API (`itunes.apple.com`), Internet Archive (`archive.org`), Jamendo API (`api.jamendo.com`, optional user Key)
- **Video APIs**: Internet Archive (`archive.org`), Pexels Free Video API (`api.pexels.com`, optional user Key)
- **Remote Storage (Optional)**: Cloudflare R2, Backblaze B2, user-specified WebDAV endpoint
- **Mail Protocols & APIs (Optional)**: User-configured IMAP4rev1 / SMTP servers, Resend API (`api.resend.com`), Brevo API (`api.brevo.com`)
- **Open Geo Services**: OpenStreetMap (`tile.openstreetmap.org`), HOT-OSM (`a.tile.openstreetmap.fr`), OpenTopoMap (`a.tile.opentopomap.org`), OSM Nominatim (`nominatim.openstreetmap.org`), OSRM Public Demo (`router.project-osrm.org`)
- **OS Driver Mechanisms (On-Demand Install Only)**: Local Windows `pnputil`/`msiexec` or host Linux `apt` repositories

### 4. User Switches & Revocation Methods
- **Block All External Traffic**: Click **Privacy** in the top bar → enable **Strict Offline Mode** (persisted and enforced server-side; external API/IMAP/SMTP requests return HTTP 403 with bilingual notice).
- **One-Click Credential Revocation**: Click **Revoke All Local Keys / Passwords** inside **Privacy** (or call `POST /api/privacy/revoke-credentials`) to immediately wipe Jamendo Client ID, Pexels API Key, R2/B2/WebDAV settings, IMAP password, and SMTP/Resend/Brevo secrets.
- **Clear Map Tile Cache**: Click **Clear Local Tile Cache** inside **Privacy** or Maps → Tile Cache (`DELETE /api/maps/cache`).
- **Complete Local Data Wipe**: Stop the app and delete `./data/` plus `localStorage` (`jovqo_lang`) to return to a completely clean state.
