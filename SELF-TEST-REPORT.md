# JOVQO 生态系统自测报告 / JOVQO Ecosystem Self-Test Report (v1.0.1)

> **母品牌 / Brand**：JOVQO ｜ **作者 / Author**：JOVQO (JOVQO)  
> **交付范围 / Scope**：仅限 6 大客户端（驱动工具、音乐、视频、云盘、邮箱、地图）+ 生态中枢  
> **测试日期 / Date**：2026-12-20

---

## 1. 测试环境 / Test Environment

| 项目 | 环境实测信息 |
|---|---|
| 操作系统与内核 | Ubuntu 24.04 Linux (`x86_64`, 4 vCPU, ~97.9 GB 磁盘) |
| Node.js 运行时 | `v22.23.5`（零外部 npm 依赖） |
| Go 交叉编译工具链 | `go1.24.3 linux/amd64`（`CGO_ENABLED=0` 编译 Windows PE32+ `.exe` 与 Linux 静态二进制） |
| 系统包管理工具 | `apt-get`、`dpkg`、`dpkg-query`（本机具备非交互 `sudo -n apt-get` 权限） |
| 浏览器实机审计环境 | 内置 Chromium 桌面视口 `1440×900`（实测 7 个页面简中/English 切换与弹窗） |
| 网络边界说明 | 构建沙箱默认对部分外部公网 API 存在出口限制，本地回环 (`127.0.0.1`) 完全畅通 |

---

## 2. 一键自拉起 E2E 测试命令与步骤 / One-Command Self-Bootstrapping E2E

### 标准复现命令（无需人工预启动任何服务或预置状态）
```bash
cd jovqo-ecosystem
npm test
# 等价命令：node scripts/test-e2e.js
```

### 自动执行与清理全流程
1. **静态合规与免费源上限审计**：验证严格 6 客户端边界（无 ERP/Browser/IME/VPN 目录）、7 个 HTML 内联 JS 语法、零外部 CDN/遥测标签、双语共享库接入、`QUOTA_CATALOG` 覆盖全部 6 客户端 5 维度（来源/许可/认证/官方上限/降级方式）、`PRIVACY.md` 与 `README.md` 合规，以及**全仓零虚假“无限/无限制/unlimited”声明**。
2. **PE32+ `.exe` 格式校验**：验证 `dist/JOVQO-Ecosystem-v1.0.1-win64.exe` 文件头 `MZ` + `PE\0\0` + `0x8664 (x86-64)` 与体积（> 4 MB）。
3. **自动选空闲端口并自拉起全部服务与依赖**：
   - 自动分配临时空闲端口拉起本地 RFC 3501 IMAP4rev1 测试服与本地 HTTP 429 限流模拟服；
   - 自动分配空闲端口并创建隔离临时目录 `os.tmpdir()/jovqo-e2e-node-*`，拉起 `node server/index.js`，轮询 `/api/ecosystem/summary` 等待就绪；
   - 自动分配另一空闲端口并创建隔离临时目录 `os.tmpdir()/jovqo-e2e-go-*`，拉起同源编译的原生二进制 `dist/JOVQO-Ecosystem-v1.0.1-linux-amd64`（`JOVQO_NO_BROWSER=1`），轮询等待就绪。
4. **双运行时全量实测**：同时对 Node.js 与 Go 独立二进制执行全套接口与功能断言。
5. **自动清理验证**：在 `finally` 与 `SIGINT`/`SIGTERM` 钩子中终止所有子进程并删除所有临时数据目录，最后断言无残留进程、临时目录已不存在。

---

## 3. 测试结果汇总 / Pass & Fail Summary

| 测试套件 | 执行范围 | 通过 (PASS) | 失败 (FAIL) | 结论 |
|---|---|---:|---:|---|
| 一键自拉起自动化 E2E (`npm test`) | 静态合规 + 免费源上限审计 + Windows EXE 校验 + Node.js 与 Go 双端实时功能 + 自动清理 | **100** | **0** | **全部通过** |
| 浏览器实机双语与界面审计 (`1440×900`) | Hub + 6 客户端共 7 页简中/English 切换、零残留中文扫描 (`[\u4e00-\u9fff]+`)、隐私与额度弹窗 | **7/7 页面** | **0** | **全部通过** |

---

## 4. 关键验证证据 / Concrete Evidence

1. **免费数据源上限明示与 HTTP 429 限流降级**：
   - `QUOTA_CATALOG`、`server/store.js`、`cmd/jovqo-exe/main.go`、`README.md` 及 7 个前端页面均通过无“无限/无限制/unlimited”静态与运行时断言；
   - `POST /api/cloud/remote/test` 指向本地 HTTP 429 限流模拟服时，真实返回 `HTTP 429`、`limitReached: true` 及双语 `errorZh`/`errorEn`/`fallbackZh`/`fallbackEn`，绝不伪造连接成功。
2. **共同隐私说明、严格离线模式与一键撤销凭证**：
   - `GET /api/privacy/state` 默认返回 `offlineMode: false`、`defaultOutbound: "zero-idle-on-demand-only"`；
   - 开启 `offlineMode: true` 后，Node.js 与 Go 双端均实测拦截外联请求：`GET /api/music/search?provider=itunes`、`GET /api/maps/search`、外部 `POST /api/mail/imap/sync` 全部返回 `HTTP 403` + `offlineBlocked: true` + 双语降级提示；
   - `POST /api/privacy/revoke-credentials` 实测一键清零本地已保存的 Jamendo Client ID、Pexels API Key 与 IMAP 密码。
3. **驱动真安装与系统后置验证**：
   - 传入不存在包名 `jovqo-nonexistent-driver-xyz999`，Node.js 与 Go 双端均实测返回 `HTTP 422`、`installed: false`、`verified: false`、`exitCode: 100`；
   - 传入真实系统包 `usbutils`，实测调用 `sudo -n apt-get install -y usbutils` 并经 `dpkg-query` 核验返回 `install ok installed usbutils 1:017-3build1`。
4. **邮箱真实 IMAP4rev1 收信**：
   - 错误密码遭服务器拒绝 (`AUTHENTICATIONFAILED`)；
   - 正确凭证完成真实 TCP `LOGIN → LIST → SELECT → UID SEARCH ALL → UID FETCH`，成功拉取 2 封邮件、发现 `Archive` 目录、解码 RFC 2047 UTF-8 Base64 中文主题，并通过 `UID FETCH 102 BODY.PEEK[]` 解码完整 Multipart MIME 中文正文与真实附件 `verify.txt`。
5. **云盘真实磁盘写入与 AES-256-GCM 零知识加解密**：
   - Node.js (scrypt) 与 Go (PBKDF2-SHA256) 双端均通过真实写入 → 加密 → 错口令返回 `403` → 正确口令解密并 100% 还原明文 `JOVQO-AES-VERIFY`。
6. **双语零残留实机审计**：
   - 浏览器切换至 `EN` 后，逐一访问 `/` 及 `/apps/{driver,music,video,cloud,mail,maps}/`，扫描 `document.body.innerText` 全部 7 页及 Music/Maps 英文额度弹窗均录得 **0 处残留中文**（仅保留语言切换按钮自身 `中文`）与 **0 条 JS 运行时错误**。

---

## 5. 未测项与风险说明 / Untested Items & Risks

| 未测项 | 原因说明 | 风险与缓解措施 |
|---|---|---|
| **Windows 实机双击 `.exe` 与 `pnputil.exe` / `msiexec.exe` 真实驱动安装** | 当前构建与自测环境为 Linux x86_64 VM，无法原生运行 Win32 PE32+ 可执行文件或调用 Windows Driver Store | 已在 Linux 校验 PE32+ 头结构 (`0x8664`)，且同源 Go 代码 (`cmd/jovqo-exe/main.go`) 编译的 Linux 二进制已通过 100% E2E 验证；建议在目标 Windows 10/11 主机上以管理员身份进行一次实机冒烟测试（注意 Windows SmartScreen 首次可能对未签名个人二进制弹出提示，点击「仍要运行」即可） |
| **macOS `installer` / `kextstat` 驱动机制** | 无 macOS 宿主机 | 代码路径按标准 CLI 编写，未在 macOS 实机运行 |
| **真实公网第三方免费额度耗尽现场（Apple iTunes / Pexels / Jamendo / Resend / Brevo / R2 / B2 / OSM）** | 构建沙箱网络出口受限，且 Jamendo / Pexels / Resend / Brevo / R2 / B2 均需用户自备账号 Key，不宜在测试中消耗真实第三方额度 | 已通过本地 HTTP 429 模拟服与严格离线模式阻断完整验证了后端双语超限/断网响应与前端降级提示；各官方免费上限按 2026 年公开文档标注，若上游服务商后续调整免费政策，请以其官网最新条款为准 |
| **公网商业邮箱 IMAPS 993 (Gmail / QQ / 163 / Outlook) 真实账号收信** | 未配置个人真实邮箱授权码 | 已通过完整 RFC 3501 IMAP4rev1 本地服务器验证全部指令与 MIME/Base64/RFC2047 解码；部分邮箱（如 QQ/163）需用户先在网页端开启 IMAP 服务并生成独立授权码，而非登录密码 |
| **正式品牌图标视觉验收** | 遵循指令“图标等 JOVQO 发图，不要自己定稿”，当前全部保持中性占位槽位 | JOVQO 发图后只需将图片放入 `public/assets/icons/` 或在中枢「图标槽位」面板上传即可即时生效，无需改代码 |
