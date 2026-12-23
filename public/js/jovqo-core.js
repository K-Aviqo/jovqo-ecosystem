/* ==========================================================================
   JOVQO Core Client Runtime — 6-Client Bilingual & Privacy-First Edition
   Brand: JOVQO | Author: JOVQO (JOVQO) | Theme:  Deep Pine + Gold
   ========================================================================== */

(function (global) {
  'use strict';

  const JOVQO = {
    BRAND: 'JOVQO',
    AUTHOR: 'JOVQO',
    VERSION: '1.0.6',

    PRODUCTS: [
      {
        id: 'driver',
        code: 'DRV',
        name: { 'zh-CN': 'JOVQO 驱动工具', en: 'JOVQO Driver Tool' },
        cn: { 'zh-CN': '真实硬件探测与原生驱动安装', en: 'Real Hardware Probe & Native Driver Install' },
        path: '/apps/driver/',
        category: { 'zh-CN': '系统与硬件', en: 'System & Hardware' },
        dataSource: {
          'zh-CN': 'Windows pnputil/msiexec · Linux apt/dpkg/modprobe/sysfs · macOS installer',
          en: 'Windows pnputil/msiexec · Linux apt/dpkg/modprobe/sysfs · macOS installer'
        },
        freeQuota: {
          'zh-CN': '无第三方配额；受宿主机磁盘空间与 OS 管理员权限限制（非无限）',
          en: 'No 3rd-party quota; bounded by host disk & OS admin privileges (not unlimited)'
        },
        desc: {
          'zh-CN': '探测真实 CPU/内存/磁盘/PCI/内核模块，调用系统原生安装器执行驱动安装并回查验证，零模拟。',
          en: 'Probes real CPU/RAM/disk/PCI/kernel modules, runs native OS driver installers with post-install verification, zero simulation.'
        }
      },
      {
        id: 'music',
        code: 'MUS',
        name: { 'zh-CN': 'JOVQO 音乐', en: 'JOVQO Music' },
        cn: { 'zh-CN': '开放曲库与本地 10 段 EQ 播放器', en: 'Open Music Search & Local 10-Band EQ Player' },
        path: '/apps/music/',
        category: { 'zh-CN': '影音娱乐', en: 'Media & Audio' },
        dataSource: {
          'zh-CN': 'iTunes Search / Internet Archive / Jamendo v3 + 本地音频',
          en: 'iTunes Search / Internet Archive / Jamendo v3 + Local Audio'
        },
        freeQuota: {
          'zh-CN': 'iTunes ~20次/分(30s) · Archive 公益限流(单次≤12) · Jamendo 35,000次/月(需Key)',
          en: 'iTunes ~20/min (30s) · Archive fair-use (≤12/query) · Jamendo 35k/mo (Key req.)'
        },
        desc: {
          'zh-CN': '接入免费开放音频源与本地无损音频，内置 Web Audio 10 段参数均衡器与实时频谱，超限双语提示不造假。',
          en: 'Connects to open free-tier audio APIs and local lossless files with Web Audio 10-band EQ & FFT spectrum; honest bilingual over-quota notices.'
        }
      },
      {
        id: 'video',
        code: 'VID',
        name: { 'zh-CN': 'JOVQO 视频', en: 'JOVQO Video' },
        cn: { 'zh-CN': '开放片源与本地高清影院', en: 'Open Video Search & Local Cinema Player' },
        path: '/apps/video/',
        category: { 'zh-CN': '影音娱乐', en: 'Media & Video' },
        dataSource: {
          'zh-CN': 'Internet Archive Movies / Pexels Free API + 直链与本地视频',
          en: 'Internet Archive Movies / Pexels Free API + Direct URL & Local Files'
        },
        freeQuota: {
          'zh-CN': 'Archive 公益限流(单次≤12) · Pexels 200次/时 & 20,000次/月(需Key) · 本地受磁盘限制',
          en: 'Archive fair-use (≤12/query) · Pexels 200/hr & 20k/mo (Key req.) · Local bounded by disk'
        },
        desc: {
          'zh-CN': '检索真实公共领域/CC 影片或播放本地 MP4/WebM，支持 SRT/VTT 字幕、调色滤镜、A-B 循环与 PNG 截帧。',
          en: 'Searches real Public Domain / CC films or plays local MP4/WebM with SRT/VTT subtitles, color LUTs, A-B loop & PNG capture.'
        }
      },
      {
        id: 'cloud',
        code: 'CLD',
        name: { 'zh-CN': 'JOVQO 云盘', en: 'JOVQO Cloud Drive' },
        cn: { 'zh-CN': '本机真实磁盘 + 免费云端适配器', en: 'Local Disk + Free-Tier Cloud Adapters' },
        path: '/apps/cloud/',
        category: { 'zh-CN': '数据与存储', en: 'Data & Storage' },
        dataSource: {
          'zh-CN': '本机磁盘 + Cloudflare R2 / Backblaze B2 (S3 SigV4) / WebDAV',
          en: 'Local Disk + Cloudflare R2 / Backblaze B2 (S3 SigV4) / WebDAV'
        },
        freeQuota: {
          'zh-CN': '本机=真实剩余磁盘(单次≤30MB) · R2 10GB/月 · B2 10GB · 坚果云 1GB上/3GB下/月',
          en: 'Local = real free disk (≤30MB/upload) · R2 10GB/mo · B2 10GB · Jianguoyun 1GB up/3GB down/mo'
        },
        desc: {
          'zh-CN': '真实本地文件系统网盘与免费云存储校验接入，内置 AES-256-GCM 零知识加密保险箱。',
          en: 'Real local filesystem drive and free-tier remote cloud verification with built-in AES-256-GCM zero-knowledge vault.'
        }
      },
      {
        id: 'mail',
        code: 'MAL',
        name: { 'zh-CN': 'JOVQO 邮箱', en: 'JOVQO Mail' },
        cn: { 'zh-CN': '真实 IMAP4rev1 收信 + 免费发信通道', en: 'Real IMAP4rev1 Receive + Free Send Channels' },
        path: '/apps/mail/',
        category: { 'zh-CN': '数据与通信', en: 'Communication' },
        dataSource: {
          'zh-CN': 'IMAP4rev1 / SMTP / Resend / Brevo + 本地 .eml & RSA-2048 PGP',
          en: 'IMAP4rev1 / SMTP / Resend / Brevo + Local .eml & RSA-2048 PGP'
        },
        freeQuota: {
          'zh-CN': 'Resend 3,000封/月(100/天) · Brevo 300封/天 · Gmail 500/天 · Outlook 300/天 · 单次IMAP≤50封',
          en: 'Resend 3k/mo (100/day) · Brevo 300/day · Gmail 500/day · Outlook 300/day · IMAP ≤50/sync'
        },
        desc: {
          'zh-CN': '真实 IMAP4rev1 协议登录收信与完整 MIME 正文读取，支援 SMTP/Resend/Brevo 发信与 RSA-2048 签名。',
          en: 'Real RFC 3501 IMAP4rev1 login, inbox listing & MIME body decoding, SMTP/Resend/Brevo sending, and RSA-2048 PGP signing.'
        }
      },
      {
        id: 'maps',
        code: 'MAP',
        name: { 'zh-CN': 'JOVQO 地图', en: 'JOVQO Maps' },
        cn: { 'zh-CN': 'OpenStreetMap 开放瓦片与真实导航', en: 'OpenStreetMap Tiles & Real OSRM Routing' },
        path: '/apps/maps/',
        category: { 'zh-CN': '出行与空间', en: 'Navigation & Spatial' },
        dataSource: {
          'zh-CN': 'OSM / HOT-OSM / OpenTopoMap + Nominatim + OSRM',
          en: 'OSM / HOT-OSM / OpenTopoMap + Nominatim + OSRM'
        },
        freeQuota: {
          'zh-CN': 'Nominatim ≤1次/秒(内置1.1s节流) · OSM 禁止批量抓取(本地缓存复用) · OSRM 演示限频',
          en: 'Nominatim ≤1 req/s (1.1s throttle) · OSM no bulk scraping (disk cached) · OSRM demo fair-use'
        },
        desc: {
          'zh-CN': '接入真实 OSM 开放瓦片与本地磁盘缓存、Nominatim 地名检索、OSRM 道路规划与 Haversine 球面测距。',
          en: 'Real OSM tiles with local disk cache, throttled Nominatim search, OSRM road routing, and offline Haversine measurement.'
        }
      }
    ],

    iconManifest: {},
    privacyState: { offlineMode: false },

    lang() {
      return global.JOVQO_I18N ? global.JOVQO_I18N.getLang() : 'zh-CN';
    },
    setLang(l) {
      return global.JOVQO_I18N ? global.JOVQO_I18N.setLang(l) : l;
    },
    t(key) {
      return global.JOVQO_I18N ? global.JOVQO_I18N.t(key) : key;
    },
    pick(obj) {
      return global.JOVQO_I18N ? global.JOVQO_I18N.pick(obj) : String(obj ?? '');
    },

    async loadIconManifest() {
      try {
        const res = await fetch('/api/icons/manifest');
        if (res.ok) JOVQO.iconManifest = await res.json();
      } catch (_) {}
      try {
        const pr = await fetch('/api/privacy/state');
        if (pr.ok) JOVQO.privacyState = await pr.json();
      } catch (_) {}
      return JOVQO.iconManifest;
    },

    renderIconSlot(slotId, code = 'SLOT', size = 36) {
      const customUrl = JOVQO.iconManifest && JOVQO.iconManifest[slotId];
      if (customUrl) {
        return `<img src="${JOVQO.escapeHtml(customUrl)}?v=${Date.now()}" alt="${JOVQO.escapeHtml(slotId)}" style="width:${size}px;height:${size}px;object-fit:contain;border-radius:8px;display:block;flex-shrink:0;">`;
      }
      const compact = size < 36;
      const hint = JOVQO.t('slotHint');
      const tip = JOVQO.t('slotTooltip');
      return `
        <div class="icon-slot-placeholder" style="width:${size}px;height:${size}px;" title="${JOVQO.escapeHtml(tip)}">
          <span class="slot-code" style="font-size:${compact ? '9.5px' : '10.5px'};">${JOVQO.escapeHtml(code)}</span>
          ${compact ? '' : `<span class="slot-hint">${JOVQO.escapeHtml(hint)}</span>`}
        </div>
      `;
    },

    async api(endpoint, options = {}) {
      const opts = {
        method: options.method || 'GET',
        headers: { 'Accept-Language': JOVQO.lang(), ...(options.headers || {}) }
      };
      if (options.body !== undefined) {
        if (options.raw) {
          opts.body = options.body;
        } else {
          opts.headers['Content-Type'] = 'application/json';
          opts.body = JSON.stringify(options.body);
        }
      }
      if (options.signal) opts.signal = options.signal; // AbortController
      const res = await fetch(endpoint, opts);
      const ct = res.headers.get('content-type') || '';
      const data = ct.includes('application/json') ? await res.json() : await res.text();
      if (!res.ok) {
        const isEn = JOVQO.lang() === 'en';
        let msg = '';
        if (data && typeof data === 'object') {
          msg = (isEn ? (data.errorEn || data.error) : (data.errorZh || data.error)) || '';
          const fb = isEn ? data.fallbackEn : data.fallbackZh;
          if (fb) msg += (isEn ? ` | Fallback: ${fb}` : `｜降级建议：${fb}`);
        }
        if (!msg) msg = isEn ? `Request failed (HTTP ${res.status})` : `请求失败 (HTTP ${res.status})`;
        const err = new Error(msg);
        err.status = res.status;
        err.data = data;
        throw err;
      }
      return data;
    },

    toast(message, type = 'info') {
      let container = document.getElementById('jovqo-toast-container');
      if (!container) {
        container = document.createElement('div');
        container.id = 'jovqo-toast-container';
        container.className = 'jovqo-toast-container';
        document.body.appendChild(container);
      }
      const el = document.createElement('div');
      el.className = `jovqo-toast ${type}`;
      const dotColor = type === 'success' ? 'var(--jade-400)' : type === 'error' ? 'var(--crimson-400)' : 'var(--gold-400)';
      el.innerHTML = `<span style="width:8px;height:8px;border-radius:50%;background:${dotColor};flex-shrink:0;"></span><span>${JOVQO.escapeHtml(message)}</span>`;
      container.appendChild(el);
      setTimeout(() => {
        el.style.opacity = '0';
        el.style.transform = 'translateY(8px)';
        el.style.transition = 'all 0.22s ease';
        setTimeout(() => el.remove(), 240);
      }, 3800);
    },

    openModal({ title, bodyHtml, width = 620, onMount }) {
      JOVQO.closeModal();
      const backdrop = document.createElement('div');
      backdrop.id = 'jovqo-modal-backdrop';
      backdrop.className = 'jovqo-modal-backdrop';
      backdrop.innerHTML = `
        <div class="jovqo-modal" style="max-width:${width}px" role="dialog" aria-modal="true">
          <div class="jovqo-modal-header">
            <h3 style="font-size:16px;color:var(--gold-300);">${JOVQO.escapeHtml(title)}</h3>
            <button class="btn btn-ghost btn-icon" id="jovqo-modal-close" title="${JOVQO.escapeHtml(JOVQO.t('close'))}">✕</button>
          </div>
          <div id="jovqo-modal-body">${bodyHtml}</div>
        </div>
      `;
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) JOVQO.closeModal();
      });
      document.body.appendChild(backdrop);
      document.getElementById('jovqo-modal-close').onclick = () => JOVQO.closeModal();
      if (typeof onMount === 'function') onMount(document.getElementById('jovqo-modal-body'));
    },

    closeModal() {
      const existing = document.getElementById('jovqo-modal-backdrop');
      if (existing) existing.remove();
    },

    // Unified 3-Pack Privacy Policy & User Controls Modal
    async openPrivacyModal() {
      try {
        JOVQO.privacyState = await JOVQO.api('/api/privacy/state');
      } catch (_) {}
      const lang = JOVQO.lang();
      const P = global.JOVQO_I18N.PRIVACY_SECTIONS[lang];
      const off = Boolean(JOVQO.privacyState && JOVQO.privacyState.offlineMode);

      JOVQO.openModal({
        title: P.title,
        width: 680,
        bodyHtml: `
          <div class="text-muted" style="font-size:12px;margin-bottom:12px;">${JOVQO.escapeHtml(P.subtitle)}</div>
          <div class="glass-subtle flex-between" style="padding:12px 14px;margin-bottom:14px;border-color:${off ? 'var(--gold-400)' : 'rgba(41,194,139,0.35)'};">
            <div>
              <strong style="color:var(--gold-300);">${JOVQO.escapeHtml(P.offlineToggleLabel)}</strong>
              <div style="margin-top:4px;"><span class="badge ${off ? 'badge-gold' : 'badge-jade'}" id="priv-off-badge">${JOVQO.escapeHtml(off ? P.offlineOnBadge : P.offlineOffBadge)}</span></div>
            </div>
            <label class="switch">
              <input type="checkbox" id="priv-off-chk" ${off ? 'checked' : ''}>
              <span class="switch-slider"></span>
            </label>
          </div>
          <div class="flex-col" style="gap:10px;margin-bottom:14px;">
            ${P.items.map((it) => `
              <div class="glass-subtle" style="padding:11px 13px;">
                <div style="font-weight:600;color:var(--gold-300);margin-bottom:4px;">${JOVQO.escapeHtml(it.h)}</div>
                <div class="text-muted" style="font-size:12.5px;line-height:1.6;">${JOVQO.escapeHtml(it.p)}</div>
              </div>
            `).join('')}
          </div>
          <div class="flex-row" style="flex-wrap:wrap;justify-content:flex-end;gap:8px;">
            <button class="btn btn-glass btn-sm" id="priv-clear-tiles">${JOVQO.escapeHtml(P.clearCacheBtn)}</button>
            <button class="btn btn-danger btn-sm" id="priv-revoke-creds">${JOVQO.escapeHtml(P.revokeCredsBtn)}</button>
          </div>
        `,
        onMount(body) {
          body.querySelector('#priv-off-chk').onchange = async (e) => {
            try {
              const r = await JOVQO.api('/api/privacy/settings', { method: 'PATCH', body: { offlineMode: e.target.checked } });
              JOVQO.privacyState = r;
              const b = body.querySelector('#priv-off-badge');
              b.textContent = r.offlineMode ? P.offlineOnBadge : P.offlineOffBadge;
              b.className = `badge ${r.offlineMode ? 'badge-gold' : 'badge-jade'}`;
              JOVQO.toast(r.offlineMode ? P.offlineOnBadge : P.offlineOffBadge, 'success');
              window.dispatchEvent(new CustomEvent('jovqo-privacy-change', { detail: r }));
            } catch (err) { JOVQO.toast(err.message, 'error'); }
          };
          body.querySelector('#priv-revoke-creds').onclick = async () => {
            try {
              await JOVQO.api('/api/privacy/revoke-credentials', { method: 'POST' });
              JOVQO.toast(P.revokeConfirmOk, 'success');
            } catch (err) { JOVQO.toast(err.message, 'error'); }
          };
          body.querySelector('#priv-clear-tiles').onclick = async () => {
            try {
              await JOVQO.api('/api/maps/cache', { method: 'DELETE' });
              JOVQO.toast(lang === 'en' ? 'Local map tile cache cleared.' : '本地地图瓦片缓存已清理。', 'success');
            } catch (err) { JOVQO.toast(err.message, 'error'); }
          };
        }
      });
    },

    // Detailed Free-Source Quota Disclosure Modal for any product
    openQuotaModal(productId) {
      const items = (global.JOVQO_I18N && global.JOVQO_I18N.QUOTA_CATALOG[productId]) || [];
      const isEn = JOVQO.lang() === 'en';
      JOVQO.openModal({
        title: JOVQO.t('quotaDrawerTitle'),
        width: 740,
        bodyHtml: `
          <div class="flex-col" style="gap:12px;">
            ${items.map((it) => `
              <div class="glass-subtle" style="padding:13px 15px;">
                <div class="flex-between" style="flex-wrap:wrap;gap:6px;margin-bottom:6px;">
                  <strong style="color:var(--gold-300);font-size:14px;">${JOVQO.escapeHtml(JOVQO.pick(it.name))}</strong>
                  <span class="badge badge-muted">${JOVQO.escapeHtml(JOVQO.pick(it.auth))}</span>
                </div>
                <div style="font-size:12.5px;margin-bottom:4px;"><span class="text-muted">${isEn ? 'Source: ' : '数据来源：'}</span>${JOVQO.escapeHtml(JOVQO.pick(it.source))}</div>
                <div style="font-size:12.5px;margin-bottom:4px;"><span class="text-muted">${isEn ? 'License: ' : '开源/使用许可：'}</span>${JOVQO.escapeHtml(JOVQO.pick(it.license))}</div>
                <div style="font-size:12.5px;margin-bottom:4px;"><span class="text-gold">${isEn ? 'Official Free Limit: ' : '官方免费上限：'}</span>${JOVQO.escapeHtml(JOVQO.pick(it.limit))}</div>
                <div style="font-size:12.5px;"><span class="text-jade">${isEn ? 'Over-Quota & Fallback: ' : '触及上限表现与降级：'}</span>${JOVQO.escapeHtml(JOVQO.pick(it.degradation))}</div>
              </div>
            `).join('')}
          </div>
        `
      });
    },

    async renderTopbar(container, { productId, title, subtitle, rightHtml = '' }) {
      await JOVQO.loadIconManifest();
      const inIframe = window.self !== window.top;
      const prod = JOVQO.PRODUCTS.find((p) => p.id === productId);
      const code = prod ? prod.code : 'JVQ';
      const titleText = typeof title === 'object' ? JOVQO.pick(title) : (prod ? JOVQO.pick(prod.name) : title);
      const subText = typeof subtitle === 'object' ? JOVQO.pick(subtitle) : (prod ? JOVQO.pick(prod.cn) : subtitle);
      const off = Boolean(JOVQO.privacyState && JOVQO.privacyState.offlineMode);

      container.innerHTML = `
        <div class="jovqo-brand">
          ${inIframe ? '' : `<a href="/" class="btn btn-glass btn-sm">${JOVQO.escapeHtml(JOVQO.t('backHub'))}</a>`}
          ${JOVQO.renderIconSlot(productId, code, 36)}
          <div class="jovqo-brand-text">
            <span class="jovqo-brand-title">${JOVQO.escapeHtml(titleText)}</span>
            <span class="jovqo-brand-sub">${JOVQO.escapeHtml(subText)}</span>
          </div>
        </div>
        <div class="flex-row" style="gap:8px;flex-wrap:wrap;">
          ${rightHtml}
          <button class="btn btn-glass btn-sm" id="tb-quotas-btn">${JOVQO.escapeHtml(JOVQO.t('viewQuotasBtn'))}</button>
          <button class="btn btn-glass btn-sm" id="tb-privacy-btn">${JOVQO.escapeHtml(JOVQO.t('privacyBtn'))}</button>
          <button class="btn btn-glass btn-sm mono" id="tb-lang-btn" title="Switch Language / 切换语言">${JOVQO.escapeHtml(JOVQO.t('langSwitch'))}</button>
          <span class="zero-telemetry-chip">${JOVQO.escapeHtml(off ? JOVQO.t('offlineModeActive') : JOVQO.t('zeroBadge'))}</span>
        </div>
      `;

      const qb = container.querySelector('#tb-quotas-btn');
      if (qb) qb.onclick = () => JOVQO.openQuotaModal(productId);
      const pb = container.querySelector('#tb-privacy-btn');
      if (pb) pb.onclick = () => JOVQO.openPrivacyModal();
      const lb = container.querySelector('#tb-lang-btn');
      if (lb) lb.onclick = () => JOVQO.setLang(JOVQO.lang() === 'en' ? 'zh-CN' : 'en');
    },

    downloadFile(filename, content, mime = 'text/plain;charset=utf-8') {
      const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 150);
    },

    formatBytes(bytes) {
      if (!bytes || bytes <= 0) return '0 B';
      const units = ['B', 'KB', 'MB', 'GB', 'TB'];
      const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
      return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
    },

    formatTime(iso) {
      if (!iso) return '';
      const d = new Date(iso);
      if (isNaN(d.getTime())) return String(iso);
      const pad = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    },

    formatDuration(sec) {
      sec = Math.max(0, Math.floor(sec || 0));
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    },

    escapeHtml(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }
  };

  global.JOVQO = JOVQO;
})(window);
