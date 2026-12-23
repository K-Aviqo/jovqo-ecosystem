# JOVQO 生态客户端套件 / JOVQO Ecosystem Suite (v1.0.2)

> **母品牌 / Brand**：JOVQO ｜ **作者 / Author**：JOVQO (JOVQO)  
> **视觉主题 / Theme**：深松绿 + 鎏金 ( Deep Pine Green + Gold)  
> **严格边界 / Scope**：仅包含 **驱动工具、音乐、视频、云盘、邮箱、地图** 6 大客户端（ERP 已独立完成，浏览器/输入法由单独任务推进）  
> **图标策略 / Icons**：保留中性「待 JOVQO 发图」占位槽位（不自行定稿）；发图后放入 `public/assets/icons/` 或在生态中枢内上传即可全局生效  
> **核心原则 / Policy**：**零遥测 · 零假数据 · 永久免费 · 简体中文 / English 完整双语切换**

---

## 一、快速启动（双击即运行，免安装 Node.js） / Quick Start

- **Windows 用户（推荐）**：直接双击 `dist/JOVQO-Ecosystem-v1.0.0-win64.exe`（或解压 `JOVQO-Ecosystem-v1.0.0-runnable.zip` 后双击其中的 `.exe`）。采用 Go 1.24 零外部依赖交叉编译并内嵌全部前端，**无需预先安装 Node.js，无需敲命令**，启动后自动分配本地端口并唤起默认浏览器。
- **Linux 原生运行**：直接运行 `./dist/JOVQO-Ecosystem-v1.0.0-linux-amd64`（静态编译，免 Node.js）。
- **源码 / Node.js 运行**：执行 `./start.sh`（macOS/Linux）、`start.bat`（Windows）或 `npm start`（需 Node.js 18+，零第三方 npm 依赖）。
- **双语切换**：点击生态中枢或任意客户端顶部栏的 `EN / 中文` 按钮即可实时切换全站简体中文 / English，自动同步主框架与内嵌客户端，无残留混排文案。

---

## 二、核心真实能力 / Core Capabilities

1. **驱动真安装与系统后置验证 (`JOVQO Driver`)**：
   - Windows：调用系统原生 `pnputil.exe /add-driver "<inf>" /install` 或 `msiexec.exe /i "<msi>" /qn /norestart`，安装后立即执行 `pnputil.exe /enum-drivers` 与 `driverquery.exe` 核验结果；支持 `pnputil.exe /delete-driver <oemXX.inf> /uninstall` 真卸载。
   - Linux：调用系统原生 `dpkg -i` / `apt-get install -y` / `modprobe` / `insmod`，安装后立即通过 `dpkg-query -W` 或 `/proc/modules` 核验真实状态；权限不足或包不存在时诚实返回 OS 退出码与 stderr，绝不模拟假进度。
2. **邮箱真实 IMAP4rev1 收信 (`JOVQO Mail`)**：
   - 纯原生 TLS/TCP 实现 RFC 3501 IMAP4rev1 协议（支持 IMAPS 993 / 143），真实执行 `LOGIN`、`LIST`、`SELECT`、`UID SEARCH ALL`、`UID FETCH` 列表头及 `UID FETCH <uid> BODY.PEEK[]` 全文拉取，支持 RFC 2047 UTF-8 中文主题、Multipart MIME、Base64 / Quoted-Printable 解码与附件识别；支持 SMTP / Resend / Brevo 发信、`.eml` 导入导出与本地 RSA-2048 PGP 签名。
3. **统一隐私说明与严格离线模式**：详见 [PRIVACY.md](./PRIVACY.md) 及应用顶部「隐私说明 / Privacy」面板，支持一键开启「严格离线模式」（服务端强制拦截所有外部请求并返回 HTTP 403 双语提示）与一键撤销全部本地保存的第三方 API Key / 密码。

---

## 三、免费数据源上限、来源许可与超限降级明示 / Free Data Sources & Official Limits

> **严格承诺**：本表及所有客户端 UI **绝不把任何免费额度或本地能力标为“无限”**；当上游触及免费上限 (HTTP 429)、鉴权失效 (HTTP 401/403)、网络不可达或开启严格离线模式时，客户端均显示可理解的中英双语提示，**绝不以假数据掩盖**。

| 客户端 | 数据源 / 协议 | 来源与许可 | 是否需 Key / 注册 | 官方免费额度上限（次数 / 容量 / 速率 / 周期） | 触及上限或不可用时的实际表现与降级方式 |
|---|---|---|---|---|---|
| **JOVQO 驱动工具** | 本机 OS 硬件与驱动接口 | 本机系统内核 (`/sys`, `/proc`, `pnputil`, `dpkg`) · 系统原生 | 免 Key / 免注册（写入安装需管理员/sudo 权限） | 受宿主机物理硬件、可用磁盘及操作系统权限约束；单次安装包上传上限 **30 MB** | 权限不足或包无效时返回 HTTP 422、真实 OS 退出码与 stderr，不伪造进度；只读硬件扫描与 JSON 快照始终可用 |
| **JOVQO 音乐** | Apple iTunes Search API | Apple Inc. (`itunes.apple.com`) · Apple Search API Terms | 免 Key / 免注册 | 官方软限流约 **20 次请求/分钟**；单次最多返回 **20 条**；仅提供 **30 秒 AAC 试听流** | 触发 HTTP 429/403 或离线时显示双语限流说明并清空结果，不造假歌；可等待 1 分钟冷却、切换 Internet Archive 或导入本地音频 |
| **JOVQO 音乐** | Internet Archive Audio | Internet Archive (`archive.org`) · Public Domain / CC | 免 Key / 免注册 | 公益共享带宽（公平使用限流，无 SLA）；单次检索上限 **12 条**、元数据解析 **≤ 8 条** | 限流或超时时显示双语错误提示，不生成假音频；可切换 iTunes 或播放本地音频 |
| **JOVQO 音乐** | Jamendo API v3.0 | Jamendo (`api.jamendo.com`) · Creative Commons (非商业) | **需注册免费 Client ID** | 官方非商业免费硬上限：**35,000 次请求/月**；单次最多返回 **20 条** | 超额或 Key 无效时返回 HTTP 429/502 双语提示；可切换免 Key 的 iTunes/Archive 或本地音频 |
| **JOVQO 音乐** | 本地音频库 + 10 段 EQ | 本机磁盘 (`data/media/`) · 用户私有媒体 | 免联网 / 免 Key | 受宿主机真实磁盘可用空间与单次 HTTP 上传 **30 MB** 限制 | 磁盘不足或单文件超 30 MB 时明确报错拒绝，不截断或造假 |
| **JOVQO 视频** | Internet Archive Movies | Internet Archive (`archive.org`) · Public Domain / CC | 免 Key / 免注册 | 公益共享带宽（公平使用限流）；单次查询上限 **12 条**、元数据解析 **≤ 6 条** | 不可用或限流时返回双语提示，不造假影片；可切换 Pexels、本地视频或直链 MP4 |
| **JOVQO 视频** | Pexels Free Video API | Pexels (`api.pexels.com`) · Pexels License | **需注册免费 API Key** | 官方免费硬上限：**200 次请求/小时**、**20,000 次请求/月**；单次最多 **12 条** | 超额 (HTTP 429) 时提示等待小时/月窗口重置，不返回假片源；可降级使用 Archive.org 或本地视频 |
| **JOVQO 视频** | 本地视频与直链流 | 本机浏览器 HTML5 / 用户直链 · 用户自有媒体 | 免联网（直链按需联网） | 受宿主机存储空间、内存与浏览器原生解码能力 (MP4/WebM) 约束 | 跨域远程流禁用 Canvas 截帧时会明确双语提示；本地文件支持完整字幕、调色、A-B 循环与 PNG 截帧 |
| **JOVQO 云盘** | 本机真实磁盘 + AES-256-GCM 保险箱 | 宿主机文件系统 (`data/cloud-files/`) · 用户私有 | 免 Key / 免注册 | 容量上限 = 宿主机真实磁盘剩余空间；单次 HTTP 上传上限 **30 MB** | 超过 30 MB 或口令错误时明确返回 HTTP 400/403，不丢失原文件 |
| **JOVQO 云盘** | Cloudflare R2 (S3 SigV4) | Cloudflare (`*.r2.cloudflarestorage.com`) · Cloudflare Terms | **需注册账号并生成 Access Key** | 官方免费额度：**10 GB 存储/月**、**100 万次 Class A 写入/月**、**1,000 万次 Class B 读取/月**、零出站费 | 鉴权失败或超限返回真实 HTTP 状态码与双语提示；自动保留本机磁盘云盘可用 |
| **JOVQO 云盘** | Backblaze B2 (S3 SigV4) | Backblaze (`s3.*.backblazeb2.com`) · Backblaze Terms | **需注册账号并生成 Key** | 官方免费额度：**10 GB 存储**、每日免费下载 **3 倍日均存储量**、每日 **2,500 次 Class B** | 触发每日上限 (403/429) 时诚实报错；自动降级至本机磁盘与 AES-256 保险箱 |
| **JOVQO 云盘** | 标准 WebDAV | 坚果云 / 自建 Nextcloud / Alist · 依服务商协议 | **需服务端点与授权密码** | 坚果云免费版：**上传 1 GB/月、下载 3 GB/月**；自建实例受自身服务器硬盘与带宽约束 | 触及 HTTP 429/401/507 时返回双语限流/鉴权说明，本机存储照常运行 |
| **JOVQO 邮箱** | 标准 IMAP4rev1 收信 & SMTP 发信 | 您的邮件服务商 · RFC 3501 / RFC 5321 | **需邮箱账号与应用授权码** | 单次 IMAP 同步最多拉取 **50 封**；容量与发信受服务商免费上限约束（Gmail 15 GB / 500封/天；Outlook 15 GB / 300封/天；QQ/163 约 50~100封/天） | 密码错或并发/日限超额时返回真实 IMAP/SMTP 拒绝报文（绝不伪造收发成功）；可切换 `.eml` 本地导入导出 |
| **JOVQO 邮箱** | Resend Free Tier API | Resend (`api.resend.com`) · Resend Terms | **需注册并配置免费 API Key** | 官方免费硬上限：**3,000 封/月**、**100 封/天**、速率 **2 次/秒** | 超额 (HTTP 429) 时双语提示并拒绝伪造送达；可切换 Brevo/SMTP 或本地签名归档导出 `.eml` |
| **JOVQO 邮箱** | Brevo Free API | Brevo (`api.brevo.com`) · Brevo Terms | **需注册并配置免费 API Key** | 官方免费硬上限：**300 封/天**（约 9,000 封/月） | 超额 (HTTP 429) 时双语提示；可切换 Resend/SMTP 或本地签名归档 |
| **JOVQO 邮箱** | 本地 `.eml` 归档 + RSA-2048 PGP | 本机磁盘 (`data/jovqo-store.json`) · 用户私有 | 免联网 / 免 Key | 受宿主机磁盘空间限制 | 离线归档模式明确标注「仅本地签名归档，未发送至外部服务器」 |
| **JOVQO 地图** | OpenStreetMap / HOT-OSM / OpenTopoMap 瓦片 | OpenStreetMap Foundation / HOT / OpenTopoMap · ODbL 1.0 / CC-BY-SA | 免 Key / 免注册 | 公益共享瓦片政策：严禁批量抓取，缩放 **2–17**，客户端强制本机磁盘复用缓存 (`data/map-tiles/`) | 限流、断网或严格离线时优先命中本地已缓存瓦片，未命中区域降级显示真实 **WGS-84 经纬网底图**，绝不绘制假城市 |
| **JOVQO 地图** | OSM Nominatim 地名检索 | OpenStreetMap Nominatim (`nominatim.openstreetmap.org`) · ODbL 1.0 | 免 Key / 免注册 | 官方硬上限：**≤ 1 次请求/秒**（后端强制 **1.1 秒** 串行节流）；单次最多 **8 条** | 触及 429/不可达时展示双语提示并保持结果为空；可在地图上直接点击收藏真实 WGS-84 坐标 |
| **JOVQO 地图** | OSRM Public Demo 路径规划 | Project OSRM (`router.project-osrm.org`) · BSD-2-Clause + ODbL | 免 Key / 免注册 | 公益演示节点：仅限人工低频交互规划（驾车/骑行/步行），不保证 SLA | 限流或不可达时显示双语错误提示，绝不伪造路线；可降级使用离线 **Haversine 球面测距** 与 GeoJSON 导出 |

---

## 四、一键自拉起 E2E 测试与源码构建 / One-Command E2E & Build

端到端测试脚本 [scripts/test-e2e.js](./scripts/test-e2e.js) 支持**从完全干净状态一条命令自拉起运行**，无需事先启动任何服务或预置状态：自动选择空闲临时端口、创建隔离临时数据目录、拉起 Node.js 服务 + 同源 Go 原生二进制 + 本地 RFC 3501 IMAP 测试服 + 本地 HTTP 429 限流模拟服，等待健康就绪后执行全量断言，跑完（或遇中断信号）自动终止全部子进程并彻底删除临时目录。

```bash
# 1. 从干净状态一键自拉起运行完整 E2E 自动化验证（推荐命令）
npm test
# （等价于：node scripts/test-e2e.js）

# 2. 重新编译 Windows 双击 .exe、Linux 原生二进制并生成全部归档与 SHA256SUMS.txt
npm run build
```

详细测试环境、通过/失败计数、实测证据与未测项风险请参见 [SELF-TEST-REPORT.md](./SELF-TEST-REPORT.md)，共同隐私口径请参见 [PRIVACY.md](./PRIVACY.md)。
