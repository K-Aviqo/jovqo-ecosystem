'use strict';
/*
 * JOVQO OTA update module — zero-dependency Node (https/http/crypto/fs only).
 * Author: JOVQO
 *
 * Flow (JOVQO product standard, no exceptions):
 *   checkLatest()      -> latest GitHub Release WITHOUT the REST API (the
 *                         unauthenticated API rate limit, 60 req/hour/IP,
 *                         made checks fail with HTTP 403); reports
 *                         update/latest/no_release/error. Order (R2
 *                         FIRST, mirrors next, direct LAST — direct
 *                         github.com from mainland China without a VPN
 *                         times out and must never gate the check):
 *                         (a) the R2 manifest
 *                         https://jovqo.pages.dev/ota/<repo>.json
 *                         ({version, asset, sha256, size, notes},
 *                         strictly validated; downloads then come from
 *                         https://jovqo.pages.dev/ota/files/<repo>/
 *                         <version>/<asset> + same-name .sha256);
 *                         (b) the releases.atom feed via each mirror
 *                         prefix, then the check-only ota.json manifest
 *                         via jsDelivr ({"version":"x.y.z"}; version
 *                         only — downloads still try R2 files first,
 *                         then the mirror chain);
 *                         (c) if that fails too, GET
 *                         github.com/<repo>/releases/latest direct without
 *                         following the redirect — the Location header
 *                         carries .../releases/tag/vX.Y.Z (mirrors do not
 *                         preserve that redirect, so they are never used
 *                         for it);
 *                         (d) releases.atom direct as the last resort.
 *                         The asset name is built from
 *                         opts.assetNameTemplate (default
 *                         '{repoName}-windows-v{version}.zip', the CI naming
 *                         convention) and download/.sha256 URLs are the
 *                         standard .../releases/download/<tag>/<asset>
 *                         [.sha256]. The .sha256 is not probed at check
 *                         time; downloadVerified fetches it first and
 *                         refuses before downloading anything if it cannot
 *                         be fetched or does not verify.
 *                         opts.apiBase (dummy/test servers only) switches
 *                         to the legacy Releases-JSON parsing path;
 *                         production callers never set it.
 *   downloadVerified() -> downloads the asset + its .sha256 file, verifies SHA-256.
 *                         Checksum mismatch deletes the download and returns null.
 *   applyUpdate()      -> refuses unless called with confirmed:true (the user must
 *                         have seen version + release notes and confirmed).
 *                         Windows: writes an updater .bat (wait for exit -> backup ->
 *                         replace -> relaunch; failure restores the backup) and spawns
 *                         it detached; the caller then quits the app.
 *                         Other platforms / inProcess: backup -> replace -> verify,
 *                         restoring the backup on any failure.
 *
 * Progress (JOVQO OTA progress standard):
 *   opts.onProgress(event) receives {stage, downloaded, total, percent,
 *   speed, eta, version, ...} where stage is one of
 *   checking -> downloading -> verifying -> backing-up -> installing -> done,
 *   plus terminal 'failed' / 'cancelled'. downloaded/total are bytes,
 *   percent is 0-100 (null when total is unknown), speed is bytes/second
 *   (smoothed), eta is seconds remaining (null when unknown).
 *   opts.signal (AbortSignal) cancels check/download; a cancelled download
 *   deletes its .part file and rejects with an AbortError (err.cancelled).
 *   applyUpdate honours the signal before the replace starts; once the
 *   in-process replace begins it runs to completion (or rolls back).
 *   Windows-script mode emits 'installing' only: backup/replace happen in
 *   the updater script after exit, so no 'done' is claimed before it runs.
 *
 * R2-first fallback (mainland China, no VPN needed):
 *   Direct github.com is often slow/blocked there, and trying it first
 *   burned the whole check on a dead connection. The check tries the
 *   R2 manifest first; the asset and its .sha256 are tried R2 files
 *   first, then MIRRORS, DIRECT LAST, by prefixing the full original
 *   GitHub URL: gh-proxy.com -> gh-proxy.org -> direct. (Mirror
 *   content re-verified 2026-12-23: only these two mirrors serve a
 *   legitimate releases.atom; every other previously listed mirror
 *   has been removed.)
 *   checkLatest's chain is: R2 manifest -> mirrored releases.atom
 *   (each mirror) -> ota.json manifest, check only (jsDelivr) ->
 *   direct /releases/latest redirect probe -> direct releases.atom.
 *   Per-source timeouts: mirrors <= 8s, manifest <= 5s each,
 *   direct <= 3s — a hard deadline
 *   for check/.sha256 fetches, and a socket-stall (inactivity) timeout
 *   for the asset download itself, so a slow-but-progressing download
 *   is never cut off by total elapsed time;
 *   network errors, timeouts and HTTP 403/429/5xx (and 404, unless every
 *   source 404s) fall through to the next source. Downloads restart from
 *   byte 0 on the next source after a failure/interruption (progress
 *   resets, event.source names the source, sourceReset flags a switch).
 *   opts.mirrorPrefixes replaces the prefix list (tests/custom mirrors);
 *   opts.noMirrors=true disables mirror prefixes;
 *   opts.manifestSources replaces the manifest list (tests/dummy);
 *   opts.noManifest=true disables the manifest fallback;
 *   opts.r2ManifestUrl / opts.r2BaseUrl point the R2 manifest/files
 *   at a dummy server (tests); opts.noR2=true disables the R2 chain.
 *   With a non-github.com opts.githubBase and no explicit R2 override,
 *   no R2 request is made (dummy checks never leak to the real CDN).
 *   Results carry `source` and,
 *   on total failure, an `attempts` summary.
 *
 * Proxy behaviour (verified in both callers, 2026-12-23):
 *   OTA traffic must NOT inherit a system/environment proxy — with a
 *   VPN/proxy off (or a stale proxy left configured) that is exactly
 *   what breaks updates. This module uses Node https/http directly
 *   with `agent: false` on every request: Node does not read
 *   HTTP_PROXY/HTTPS_PROXY/ALL_PROXY or the OS system proxy, and
 *   agent:false also bypasses any globalAgent a host app may have
 *   replaced with a proxy agent. JOVQO Browser calls this from the
 *   Electron main process (window-manager ota:check/ota:apply) — it
 *   does NOT go through Electron session/net (session.fromPartition
 *   serves browser tabs only; no setProxy/net.request anywhere), so
 *   Chromium proxy settings cannot affect OTA. JOVQO Ecosystem calls
 *   it from its Node server (server/api/routes.js). The mirror hosts
 *   are contacted directly, by design.
 *
 * Security notes:
 *   - R2 and mirrors are transport only; verification is NOT relaxed.
 *     An R2 manifest's sha256 becomes update.expectedSha256, so the
 *     .sha256 file AND the downloaded file must both match it. The .sha256
 *     file is fetched through the same fallback chain and must match the
 *     downloaded file. (Legacy apiBase path only: when the Release JSON
 *     asset carries a digest, sha256:<hex>, surfaced as
 *     update.expectedSha256, BOTH the .sha256 content and the downloaded
 *     file must match that digest too.) Any mismatch deletes the download
 *     and refuses; no checksum means no update, mirror or not.
 *   - Only https URLs are fetched, except http on loopback (127.0.0.1/localhost/::1)
 *     so local dummy/test servers work. opts.allowHttp=true overrides (tests only).
 *   - Callers must not let a renderer/client supply download URLs: re-run
 *     checkLatest() server/main-side and apply only the version it returned.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const http = require('http');
const { spawn } = require('child_process');

const DEFAULT_GITHUB_BASE = 'https://github.com';
const DEFAULT_ASSET_NAME_TEMPLATE = '{repoName}-windows-v{version}.zip';
const DEFAULT_TIMEOUT_MS = 30000;
const MAX_JSON_BYTES = 5 * 1024 * 1024;
const MAX_SHA_BYTES = 64 * 1024;
const MAX_REDIRECTS = 5;
const STAGES = ['checking', 'downloading', 'verifying', 'backing-up', 'installing', 'done'];
const PROGRESS_INTERVAL_MS = 100;
// Mirror prefixes, tried in this order BEFORE any direct attempt
// (direct github.com is the last resort, not the first try — from
// mainland China without a VPN it times out and used to drag the
// whole check down with it). A prefix is prepended to the full
// original https://github.com/... URL. Mirror content re-verified
// 2026-12-23: only these two serve a legitimate releases.atom.
const MIRROR_PREFIXES = [
  'https://gh-proxy.com/',
  'https://gh-proxy.org/'
];
// Per-source timeouts. Check/.sha256: hard deadline per source.
// Asset download: socket-stall (inactivity) timeout per source —
// total download time is unbounded while bytes keep flowing.
const MIRROR_TIMEOUT_MS = 8000; // each mirror source, at most
const MANIFEST_TIMEOUT_MS = 5000; // each ota.json manifest source, at most
const DIRECT_TIMEOUT_MS = 3000; // direct github.com, at most
// R2-first chain (own CDN via the JOVQO Pages site): check manifest
// at <R2_OTA_BASE>/<repo>.json, files at
// <R2_OTA_BASE>/files/<repo>/<version>/<asset>[.sha256].
const R2_OTA_BASE = 'https://jovqo.pages.dev/ota';

/**
 * R2 file URL derived from a GitHub release-download URL
 * (/<owner>/<repo>/releases/download/v<version>/<asset> ->
 * <r2Base>/files/<repo>/<version>/<asset>), else null. Only derived
 * for github.com URLs, or when opts.r2BaseUrl points at a dummy R2
 * server (tests); opts.noR2 disables derivation entirely.
 */
function deriveR2FileUrl(urlStr, opts = {}) {
  if (opts.noR2) return null;
  let u;
  try { u = new URL(String(urlStr || '')); } catch (_) { return null; }
  const customBase = opts.r2BaseUrl ? String(opts.r2BaseUrl).replace(/\/+$/, '') : null;
  if (!customBase && u.hostname.toLowerCase() !== 'github.com') return null;
  const m = u.pathname.match(/^\/[^/]+\/([^/]+)\/releases\/download\/v([^/]+)\/([^/]+)$/);
  if (!m) return null;
  const seg = (x) => {
    try { return encodeURIComponent(decodeURIComponent(x)); } catch (_) { return x; }
  };
  return `${customBase || R2_OTA_BASE}/files/${seg(m[1])}/${seg(m[2])}/${seg(m[3])}`;
}

/** True when urlStr is an R2 OTA file URL (production or dummy base). */
function isR2FileUrl(urlStr, opts = {}) {
  const raw = String(urlStr || '');
  if (opts.r2BaseUrl && raw.startsWith(`${String(opts.r2BaseUrl).replace(/\/+$/, '')}/files/`)) {
    return true;
  }
  try {
    const u = new URL(raw);
    return u.hostname.toLowerCase() === 'jovqo.pages.dev'
      && /^\/ota\/files\/[^/]+\/[^/]+\/[^/]+$/.test(u.pathname);
  } catch (_) { return false; }
}

/**
 * Ordered candidate URLs for one original URL — R2 FIRST (release
 * downloads only), MIRRORS NEXT, DIRECT LAST:
 * [{source:'r2', url}, {source:'gh-proxy.com', url:prefix+url}, ...,
 * {source:'direct', url}]. An R2 file URL itself yields just the R2
 * candidate (downloadVerified appends the GitHub fallback chain from
 * update.fallbackDownloadUrl/fallbackSha256Url). Only github.com URLs
 * get mirror prefixes (an already prefixed or third-party URL is
 * fetched as-is, never double-prefixed). opts.mirrorPrefixes (array)
 * replaces the default list and applies to the URL as given — the
 * test/custom-mirror override (R2 is then derived only when
 * opts.r2BaseUrl is set, so dummy checks never leak to the real CDN).
 * opts.noMirrors disables mirrors; opts.noR2 disables the R2 head.
 */
function buildSourceUrls(urlStr, opts = {}) {
  const direct = { source: 'direct', url: String(urlStr || '') };
  if (isR2FileUrl(direct.url, opts)) return [{ source: 'r2', url: direct.url }];
  const r2Url = deriveR2FileUrl(direct.url, opts);
  const head = r2Url ? [{ source: 'r2', url: r2Url }] : [];
  if (opts.noMirrors) return [...head, direct];
  const custom = Array.isArray(opts.mirrorPrefixes) ? opts.mirrorPrefixes : null;
  if (!custom) {
    let host = '';
    try { host = new URL(direct.url).hostname.toLowerCase(); } catch (_) { return [direct]; }
    if (host !== 'github.com') return [direct];
  }
  const prefixes = custom || MIRROR_PREFIXES;
  const out = [...head];
  for (const raw of prefixes) {
    const prefix = String(raw || '').trim();
    if (!prefix) continue;
    const normalized = prefix.endsWith('/') ? prefix : `${prefix}/`;
    let source = normalized;
    try {
      const pu = new URL(normalized);
      source = pu.hostname + (pu.pathname !== '/' ? pu.pathname.replace(/\/+$/, '') : '');
    } catch (_) { /* keep raw */ }
    out.push({ source, url: normalized + direct.url });
  }
  out.push(direct); // direct github.com: last resort only
  return out;
}

/** Concatenate source chains, de-duplicated by URL (first wins). */
function mergeSourceUrls(...chains) {
  const seen = new Set();
  const out = [];
  for (const chain of chains) {
    for (const item of chain || []) {
      if (!item || seen.has(item.url)) continue;
      seen.add(item.url);
      out.push(item);
    }
  }
  return out;
}

function attemptSummary(attempts) {
  return attempts.map((a) => `${a.source}: ${a.error || `HTTP ${a.status}`}`).join('; ');
}

/**
 * Run one buffered request with a hard deadline via AbortController.
 * A user abort (opts.signal) stays an AbortError; our own deadline becomes
 * a plain timeout Error so the caller falls through to the next source
 * instead of treating it as a cancellation.
 */
async function httpGetWithDeadline(urlStr, opts, timeoutMs) {
  throwIfAborted(opts.signal);
  if (!timeoutMs || timeoutMs <= 0) return httpGet(urlStr, opts);
  const controller = new AbortController();
  let timedOut = false;
  const onUserAbort = () => controller.abort();
  if (opts.signal && typeof opts.signal.addEventListener === 'function') {
    opts.signal.addEventListener('abort', onUserAbort, { once: true });
  }
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  try {
    return await httpGet(urlStr, { ...opts, signal: controller.signal, timeoutMs });
  } catch (err) {
    if (opts.signal && opts.signal.aborted) throw abortError();
    if (timedOut) throw new Error(`Request timed out after ${timeoutMs}ms`);
    throw err;
  } finally {
    clearTimeout(timer);
    if (opts.signal && typeof opts.signal.removeEventListener === 'function') {
      opts.signal.removeEventListener('abort', onUserAbort);
    }
  }
}

function isDirectSource(source) {
  return source === 'direct' || source === 'direct-atom';
}

function isManifestSource(source) {
  return source === 'jsdelivr-manifest' || source === 'pages-manifest';
}

/**
 * Per-source timeout: mirrors <= MIRROR_TIMEOUT_MS (8s), manifest
 * <= MANIFEST_TIMEOUT_MS (5s), direct <= DIRECT_TIMEOUT_MS (3s).
 * An explicit opts.checkTimeoutMs / opts.timeoutMs may only shorten
 * it (tests), never lengthen it past the cap.
 */
function sourceTimeoutMs(source, opts = {}) {
  const cap = isDirectSource(source) ? DIRECT_TIMEOUT_MS
    : (isManifestSource(source) ? MANIFEST_TIMEOUT_MS : MIRROR_TIMEOUT_MS);
  const requested = opts.checkTimeoutMs != null ? opts.checkTimeoutMs : opts.timeoutMs;
  if (requested == null) return cap;
  const n = Number(requested);
  if (!Number.isFinite(n) || n <= 0) return cap;
  return Math.min(n, cap);
}

// ---------------------------------------------------------------- progress
function emitProgress(opts, event) {
  if (opts && typeof opts.onProgress === 'function') {
    try {
      opts.onProgress({
        downloaded: null, total: null, percent: null, speed: null, eta: null,
        version: null, ...event
      });
    } catch (_) { /* a broken UI callback must never break the update */ }
  }
}

function abortError() {
  const err = new Error('Update cancelled by user');
  err.name = 'AbortError';
  err.code = 'ERR_ABORTED';
  err.cancelled = true;
  return err;
}

function isAbortError(err) {
  return !!err && (err.name === 'AbortError' || err.cancelled === true);
}

function throwIfAborted(signal) {
  if (signal && signal.aborted) throw abortError();
}

/** Tracks one asset download: monotonic percent, EMA-smoothed speed, ETA. */
function createProgressTracker(opts) {
  const intervalMs = opts.progressIntervalMs != null
    ? Math.max(0, opts.progressIntervalMs) : PROGRESS_INTERVAL_MS;
  return {
    total: opts.expectedTotal > 0 ? opts.expectedTotal : null,
    lastEmitAt: 0,
    lastSampleAt: Date.now(),
    lastSampleBytes: 0,
    speed: null,
    maxPercent: 0,
    update(downloaded, totalHint, force = false) {
      if (totalHint > 0) this.total = totalHint;
      const now = Date.now();
      const dt = (now - this.lastSampleAt) / 1000;
      if (dt >= 0.05 && downloaded > this.lastSampleBytes) {
        const instant = (downloaded - this.lastSampleBytes) / dt;
        this.speed = this.speed == null ? instant : this.speed * 0.7 + instant * 0.3;
        this.lastSampleAt = now;
        this.lastSampleBytes = downloaded;
      }
      if (!force && now - this.lastEmitAt < intervalMs) return;
      this.lastEmitAt = now;
      let percent = null;
      if (this.total > 0) {
        percent = Math.min(100, (downloaded / this.total) * 100);
        percent = Math.max(this.maxPercent, percent); // never go backwards
        this.maxPercent = percent;
      }
      const eta = (this.total > 0 && this.speed > 0)
        ? Math.max(0, (this.total - downloaded) / this.speed) : null;
      emitProgress(opts, {
        stage: 'downloading', downloaded, total: this.total, percent,
        speed: this.speed, eta, version: opts.progressVersion || null,
        source: opts.progressSource || null
      });
    }
  };
}

// ---------------------------------------------------------------- versions
function parseVersion(v) {
  const m = String(v == null ? '' : v).trim().replace(/^v/i, '')
    .match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  if (!m) return null;
  return {
    major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]),
    prerelease: m[4] ? m[4].split('.') : null,
    raw: String(v).trim().replace(/^v/i, '')
  };
}

/** -1 if a<b, 0 if equal, 1 if a>b. Unparseable versions compare as 0.0.0. */
function compareVersions(a, b) {
  const pa = parseVersion(a) || { major: 0, minor: 0, patch: 0, prerelease: null };
  const pb = parseVersion(b) || { major: 0, minor: 0, patch: 0, prerelease: null };
  for (const k of ['major', 'minor', 'patch']) {
    if (pa[k] !== pb[k]) return pa[k] > pb[k] ? 1 : -1;
  }
  // A release outranks its own prereleases (1.0.0 > 1.0.0-beta).
  if (!pa.prerelease && pb.prerelease) return 1;
  if (pa.prerelease && !pb.prerelease) return -1;
  if (pa.prerelease && pb.prerelease) {
    const len = Math.max(pa.prerelease.length, pb.prerelease.length);
    for (let i = 0; i < len; i++) {
      const x = pa.prerelease[i]; const y = pb.prerelease[i];
      if (x === undefined) return -1;
      if (y === undefined) return 1;
      const nx = /^\d+$/.test(x) ? Number(x) : null;
      const ny = /^\d+$/.test(y) ? Number(y) : null;
      if (nx !== null && ny !== null) { if (nx !== ny) return nx > ny ? 1 : -1; }
      else if (nx !== null) return -1;
      else if (ny !== null) return 1;
      else if (x !== y) return x > y ? 1 : -1;
    }
  }
  return 0;
}

// ---------------------------------------------------------------- http core
function isLoopbackHost(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
}

function assertUrlAllowed(urlStr, opts) {
  let u;
  try { u = new URL(urlStr); } catch (_) { throw new Error(`Invalid URL: ${urlStr}`); }
  if (u.protocol === 'https:') return u;
  if (u.protocol === 'http:' && (isLoopbackHost(u.hostname) || (opts && opts.allowHttp))) return u;
  throw new Error(`Refusing non-https URL: ${urlStr}`);
}

/** GET with redirect following. Resolves {status, headers, body:Buffer} for
 *  buffered mode, or streams to a file when destPath is given (hashing en
 *  route and reporting download progress). opts.signal aborts either mode. */
function httpGet(urlStr, opts = {}, destPath = null, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = assertUrlAllowed(urlStr, opts);
      throwIfAborted(opts.signal);
    } catch (e) { return reject(e); }
    const lib = u.protocol === 'https:' ? https : http;
    let settled = false;
    let req = null;
    let resRef = null;
    let outRef = null;
    const cleanup = () => {
      if (opts.signal && typeof opts.signal.removeEventListener === 'function') {
        opts.signal.removeEventListener('abort', onAbort);
      }
    };
    const done = (fn, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(value);
    };
    const fail = (err) => done(reject,
      (opts.signal && opts.signal.aborted) ? abortError() : err);
    const onAbort = () => {
      const err = abortError();
      try { if (resRef) resRef.destroy(); } catch (_) { /* ignore */ }
      try { if (req) req.destroy(); } catch (_) { /* ignore */ }
      if (outRef && !outRef.closed) {
        // Reject only after the file handle closes so callers can delete
        // the .part file immediately (matters on Windows).
        outRef.once('close', () => done(reject, err));
        try { outRef.destroy(); } catch (_) { done(reject, err); }
        setTimeout(() => done(reject, err), 1000).unref();
      } else {
        done(reject, err);
      }
    };
    if (opts.signal && typeof opts.signal.addEventListener === 'function') {
      opts.signal.addEventListener('abort', onAbort, { once: true });
    }
    req = lib.get(u, {
      // agent:false = fresh direct Agent per request. Never inherit a
      // proxy: Node https/http ignores HTTP(S)_PROXY env vars and the OS
      // system proxy, and this also bypasses any globalAgent replaced
      // by the host app. OTA must work with the VPN/proxy OFF.
      agent: false,
      headers: {
        'User-Agent': opts.userAgent || 'JOVQO-OTA/1.1',
        Accept: opts.accept || '*/*'
      },
      timeout: opts.timeoutMs || DEFAULT_TIMEOUT_MS
    }, (res) => {
      resRef = res;
      const status = res.statusCode || 0;
      if (!opts.noFollowRedirect
        && [301, 302, 303, 307, 308].includes(status) && res.headers.location) {
        res.resume();
        if (redirectCount >= MAX_REDIRECTS) return fail(new Error('Too many redirects'));
        const next = new URL(res.headers.location, u).toString();
        return done(resolve, httpGet(next, opts, destPath, redirectCount + 1));
      }
      if (destPath) {
        if (status < 200 || status >= 300) {
          res.resume();
          return done(resolve, { status, headers: res.headers, filePath: null, sha256: null, size: 0 });
        }
        const hash = crypto.createHash('sha256');
        let size = 0;
        const tracker = opts._tracker || (opts._tracker = createProgressTracker(opts));
        const headerTotal = Number(res.headers['content-length']) || null;
        tracker.update(0, headerTotal, true);
        outRef = fs.createWriteStream(destPath);
        res.on('data', (chunk) => {
          hash.update(chunk);
          size += chunk.length;
          tracker.update(size, headerTotal);
        });
        res.pipe(outRef);
        outRef.on('finish', () => {
          tracker.update(size, headerTotal || size, true);
          done(resolve, {
            status, headers: res.headers, filePath: destPath,
            sha256: hash.digest('hex'), size
          });
        });
        outRef.on('error', fail);
        res.on('error', fail);
        return;
      }
      const chunks = [];
      let total = 0;
      const cap = opts.maxBytes || MAX_JSON_BYTES;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > cap) { req.destroy(new Error(`Response exceeds ${cap} bytes`)); return; }
        chunks.push(chunk);
      });
      res.on('end', () => done(resolve,
        { status, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on('error', fail);
    });
    req.on('timeout', () => req.destroy(new Error('Request timed out')));
    req.on('error', fail);
  });
}

// ---------------------------------------------------------------- check
function pickAsset(assets, opts) {
  const files = assets.filter((a) => a && a.name && a.browser_download_url
    && !/\.sha256$/i.test(a.name));
  if (!files.length) return null;
  if (opts.assetPattern) {
    const re = opts.assetPattern instanceof RegExp ? opts.assetPattern : new RegExp(opts.assetPattern, 'i');
    const hit = files.find((a) => re.test(a.name));
    if (hit) return hit;
    return null; // caller asked for a specific asset kind; do not substitute
  }
  // Default preference: Windows executable, then zip, then first asset.
  return files.find((a) => /\.exe$/i.test(a.name))
    || files.find((a) => /\.zip$/i.test(a.name))
    || files[0];
}

function pickShaAsset(assets, assetName) {
  const shas = assets.filter((a) => a && a.name && /\.sha256$/i.test(a.name) && a.browser_download_url);
  const exact = shas.find((a) => a.name.toLowerCase() === `${assetName}.sha256`.toLowerCase());
  if (exact) return exact;
  if (shas.length === 1) return shas[0];
  return null; // none, or ambiguous several with no exact match -> refuse
}

/**
 * checkLatest(currentVersion, repo, opts)
 * repo: 'owner/name'. opts: {assetNameTemplate, githubBase, apiBase,
 *   assetPattern (legacy apiBase path only), timeoutMs, checkTimeoutMs,
 *   mirrorPrefixes, noMirrors, manifestSources, noManifest,
 *   userAgent, allowHttp, signal, onProgress}
 *
 * Default path never touches the GitHub REST API (unauthenticated rate
 * limit), R2 first / mirrors next / direct last: (a) R2 manifest
 * (full {version, asset, sha256, size, notes}, strictly validated);
 * (b) releases.atom via each mirror prefix, then ota.json manifest
 * via jsDelivr (check only); (c) direct GET
 * <githubBase>/<repo>/releases/latest without following the
 * redirect, tag parsed from Location; (d) releases.atom direct.
 * Asset/.sha256 URLs are
 * built from the tag + assetNameTemplate (placeholders {repoName},
 * {owner}, {version}, {tag}; default DEFAULT_ASSET_NAME_TEMPLATE).
 * opts.githubBase overrides https://github.com (dummy/test servers).
 * opts.apiBase (dummy/test servers only) selects the legacy
 * Releases-JSON path instead; production callers never set it.
 *
 * Returns one of:
 *   {status:'update', currentVersion, repo, source, update:{version, tag,
 *      name, notes, downloadUrl, sha256Url, assetName, sha256Name, size,
 *      expectedSha256, source, publishedAt, htmlUrl}}
 *      (notes/publishedAt come from the atom entry when that path was
 *      used, notes:'' on the redirect path; on the R2 path downloadUrl/
 *      sha256Url point at R2 files, fallbackDownloadUrl/
 *      fallbackSha256Url carry the GitHub chain, size is the manifest
 *      size and expectedSha256 is the manifest sha256; otherwise
 *      expectedSha256 is null except on the legacy apiBase path — the
 *      .sha256 file check in downloadVerified is mandatory either way)
 *   {status:'latest', currentVersion, repo, latestVersion, source}
 *   {status:'no_release', currentVersion, repo, reason, message, messageEn}
 *      (only when every source 404s / reports no stable release, or the
 *      legacy JSON release has no usable tag)
 *   {status:'error', currentVersion, repo, reason, message, messageEn,
 *      attempts:[{source, status|error}], ...} when every source fails
 * Never throws for network/HTTP problems; never invents a version.
 */
async function checkLatest(currentVersion, repo, opts = {}) {
  emitProgress(opts, { stage: 'checking', currentVersion: String(currentVersion || '') });
  const result = await checkLatestInner(currentVersion, repo, opts);
  if (result.status === 'error') {
    emitProgress(opts, {
      stage: result.reason === 'cancelled' ? 'cancelled' : 'failed',
      reason: result.reason, message: result.message, messageEn: result.messageEn,
      version: result.latestVersion || null, source: result.source || null
    });
  } else {
    emitProgress(opts, {
      stage: 'checking', status: result.status, source: result.source || null,
      version: result.update ? result.update.version : (result.latestVersion || null)
    });
  }
  return result;
}

async function checkLatestInner(currentVersion, repo, opts = {}) {
  const base = { currentVersion: String(currentVersion || ''), repo: String(repo || '') };
  if (!/^[\w.-]+\/[\w.-]+$/.test(base.repo)) {
    return { ...base, status: 'error', reason: 'bad_repo',
      message: `仓库名无效: ${base.repo}`, messageEn: `Invalid repository: ${base.repo}` };
  }
  // Legacy Releases-JSON path, dummy/test servers only (see header).
  if (opts.apiBase) return checkLatestViaApi(base, opts);
  return checkLatestViaWeb(base, opts);
}

function githubBaseOf(opts) {
  return String((opts && opts.githubBase) || DEFAULT_GITHUB_BASE).replace(/\/+$/, '');
}

function cancelledCheck(base, source) {
  return { ...base, status: 'error', reason: 'cancelled', source,
    message: '已取消检查更新。', messageEn: 'Update check cancelled.' };
}

/** Shared tail: every source failed. All-404 means truly no release. */
function checkFailure(base, attempts) {
  if (attempts.length && attempts.every((a) => a.status === 404)) {
    return { ...base, status: 'no_release', reason: 'not_found', source: null, attempts,
      message: '暂无已发布的版本。', messageEn: 'No published release yet.' };
  }
  const summary = attemptSummary(attempts);
  const allRateLimited = attempts.length > 0
    && attempts.every((a) => a.status === 403 || a.status === 429);
  const anyNetwork = attempts.some((a) => a.error);
  return { ...base, status: 'error', source: null, attempts,
    reason: allRateLimited ? 'rate_limited' : (anyNetwork ? 'network' : 'http'),
    httpStatus: attempts.length ? (attempts[attempts.length - 1].status || null) : null,
    message: allRateLimited
      ? `更新服务限流，请稍后再试。(${summary})`
      : `检查更新失败，所有来源均不可用。(${summary})`,
    messageEn: allRateLimited
      ? `Update service rate-limited; try again later. (${summary})`
      : `Update check failed on every source. (${summary})` };
}

/** Tag from a /releases/latest redirect Location, else null. */
function tagFromReleaseLocation(location, baseUrl) {
  let pathname;
  try { pathname = new URL(location, baseUrl).pathname; } catch (_) { return null; }
  const m = pathname.match(/\/releases\/tag\/([^/]+)\/?$/);
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch (_) { return m[1]; }
}

function decodeXmlEntities(text) {
  const codePoint = (n) => (n >= 0 && n <= 0x10FFFF ? String.fromCodePoint(n) : '');
  return String(text || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => codePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => codePoint(Number(d)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Atom <content type="html"> (entity-escaped HTML) -> plain-text notes.
 *  Entities are decoded twice: once for the XML escaping of the HTML,
 *  once for HTML entities inside the text itself (&amp; -> &). */
function stripHtmlToText(html) {
  const text = decodeXmlEntities(html)
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(p|li|h[1-6]|div|tr)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '');
  return decodeXmlEntities(text)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Parse a GitHub releases.atom feed. Returns null when the body is not a
 * feed at all (e.g. a mirror error page), {tag:null, entryCount} when the
 * feed carries no stable release, else {tag, version, name, notes,
 * publishedAt, entryCount} for the newest stable entry. Prerelease and
 * unparseable tags are skipped, matching /releases/latest semantics.
 */
function parseReleaseAtom(xml) {
  const text = String(xml || '');
  if (!/<feed[\s>]/i.test(text)) return null;
  const entries = text.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  for (const entry of entries) {
    const tagMatch = entry.match(/\/releases\/tag\/([^"'\s<>/]+)/);
    if (!tagMatch) continue;
    let tag = tagMatch[1];
    try { tag = decodeURIComponent(tag); } catch (_) { /* keep raw */ }
    tag = decodeXmlEntities(tag);
    const version = tag.replace(/^v/i, '');
    const parsed = parseVersion(version);
    if (!parsed || parsed.prerelease) continue;
    const titleM = entry.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const contentM = entry.match(/<content[^>]*>([\s\S]*?)<\/content>/i);
    const updatedM = entry.match(/<updated>([\s\S]*?)<\/updated>/i)
      || entry.match(/<published>([\s\S]*?)<\/published>/i);
    return {
      tag, version,
      name: titleM ? stripHtmlToText(titleM[1]) : tag,
      notes: contentM ? stripHtmlToText(contentM[1]) : '',
      publishedAt: updatedM ? decodeXmlEntities(updatedM[1]).trim() : null,
      entryCount: entries.length
    };
  }
  return { tag: null, entryCount: entries.length };
}

/** Asset file name from the caller's template ({repoName}/{owner}/
 *  {version}/{tag}); unknown placeholders are left in place so the
 *  caller-side validation in processTagRelease can refuse them. */
function buildAssetName(template, repo, version, tag) {
  const parts = String(repo || '').split('/');
  return String(template || DEFAULT_ASSET_NAME_TEMPLATE)
    .replace(/\{repoName\}/g, parts[1] || '')
    .replace(/\{owner\}/g, parts[0] || '')
    .replace(/\{version\}/g, String(version || ''))
    .replace(/\{tag\}/g, String(tag || ''));
}

/** Turn a resolved latest tag (+ optional atom notes) into a check result,
 *  building the conventional download/.sha256 URLs. `source` names which
 *  transport (direct redirect / mirror atom / direct atom) delivered it. */
function processTagRelease(info, base, opts, source) {
  const latestVersion = info.version;
  if (compareVersions(latestVersion, base.currentVersion) <= 0) {
    return { ...base, status: 'latest', latestVersion, source,
      message: '已是最新版本。', messageEn: 'You are on the latest version.' };
  }
  const assetName = buildAssetName(opts.assetNameTemplate, base.repo, latestVersion, info.tag);
  if (!assetName || /[/\\]/.test(assetName) || /\{[^}]*\}/.test(assetName)) {
    return { ...base, status: 'error', reason: 'bad_asset_template', latestVersion, source,
      message: `更新包文件名模板无效: ${opts.assetNameTemplate}`,
      messageEn: `Invalid asset name template: ${opts.assetNameTemplate}` };
  }
  const githubBase = githubBaseOf(opts);
  const downloadUrl = `${githubBase}/${base.repo}/releases/download/`
    + `${encodeURIComponent(info.tag)}/${encodeURIComponent(assetName)}`;
  return {
    ...base,
    status: 'update',
    source,
    update: {
      version: latestVersion,
      tag: info.tag,
      name: info.name || info.tag,
      notes: info.notes || '',
      downloadUrl,
      sha256Url: `${downloadUrl}.sha256`,
      assetName,
      sha256Name: `${assetName}.sha256`,
      size: null,
      // No API digest on this path; downloadVerified still requires the
      // same-name .sha256 file to verify before anything is installed.
      expectedSha256: null,
      source,
      publishedAt: info.publishedAt || null,
      htmlUrl: `${githubBase}/${base.repo}/releases/tag/${encodeURIComponent(info.tag)}`
    }
  };
}

/** One releases.atom attempt. Returns {result} on a definitive answer
 *  (update/latest/bad template), {attempt} to record and keep trying,
 *  or {cancelled: source}. */
async function tryAtomSource(source, sourceUrl, base, opts) {
  let res;
  try {
    res = await httpGetWithDeadline(sourceUrl,
      { ...opts, accept: 'application/atom+xml, application/xml, text/xml' },
      sourceTimeoutMs(source, opts));
  } catch (err) {
    if (isAbortError(err) || (opts.signal && opts.signal.aborted)) {
      return { cancelled: source };
    }
    return { attempt: { source, error: err.message } };
  }
  if (res.status < 200 || res.status >= 300) {
    return { attempt: { source, status: res.status } };
  }
  const parsed = parseReleaseAtom(res.body.toString('utf8'));
  if (!parsed) {
    // A mirror answering 200 with garbage must not end the check.
    return { attempt: { source, error: 'unparseable response' } };
  }
  if (!parsed.tag) {
    // A real feed with no stable release: counts as a 404 for the
    // all-sources no_release decision, but a later source may still
    // know a release this one does not, so keep trying.
    return { attempt: { source, status: 404 } };
  }
  return { result: processTagRelease(parsed, base, opts, source) };
}


/**
 * Ordered check-only ota.json manifest sources for a repo: jsDelivr
 * (the repo's own ota.json on main). The jovqo.pages.dev copy is the
 * R2 manifest, tried FIRST with full-field validation (see
 * buildR2ManifestUrl), so it is not repeated here. A check-only
 * manifest only ever supplies a version number; asset/.sha256
 * download URLs are still the canonical github.com ones (the
 * download chain itself still tries R2 files first).
 * opts.manifestSources ([{source, url}] or [url]) replaces the list
 * (dummy/test servers); opts.noManifest=true disables it. With a
 * non-github.com opts.githubBase (dummy/test server) and no explicit
 * manifestSources, no manifest is tried — a dummy check must never
 * leak to the real manifest hosts.
 */
function buildManifestSources(repo, opts = {}) {
  if (opts.noManifest) return [];
  if (Array.isArray(opts.manifestSources)) {
    const out = [];
    for (const entry of opts.manifestSources) {
      if (!entry) continue;
      if (typeof entry === 'string') {
        let source = entry;
        try { source = new URL(entry).hostname; } catch (_) { /* keep raw */ }
        out.push({ source, url: entry });
      } else if (entry.url) {
        out.push({ source: String(entry.source || entry.url), url: String(entry.url) });
      }
    }
    return out;
  }
  let host = '';
  try { host = new URL(githubBaseOf(opts)).hostname.toLowerCase(); } catch (_) { return []; }
  if (host !== 'github.com') return [];
  const parts = String(repo || '').split('/');
  if (!parts[0] || !parts[1]) return [];
  return [
    { source: 'jsdelivr-manifest',
      url: `https://cdn.jsdelivr.net/gh/${parts[0]}/${parts[1]}@main/ota.json` }
  ];
}

/** ota.json body -> strict "x.y.z" version string, else null.
 *  Anything else (garbage, missing/non-string version, prerelease)
 *  is not a manifest answer and the caller falls through. */
function parseManifestVersion(text) {
  let data;
  try { data = JSON.parse(String(text || '')); } catch (_) { return null; }
  if (!data || typeof data.version !== 'string') return null;
  const version = data.version.trim().replace(/^v/i, '');
  if (!/^\d+\.\d+\.\d+$/.test(version)) return null;
  return version;
}

/** One ota.json manifest attempt (check only, <= MANIFEST_TIMEOUT_MS).
 *  Same outcome shape as tryAtomSource. */
async function tryManifestSource(source, sourceUrl, base, opts) {
  let res;
  try {
    res = await httpGetWithDeadline(sourceUrl,
      { ...opts, accept: 'application/json', maxBytes: MAX_SHA_BYTES },
      Math.min(sourceTimeoutMs(source, opts), MANIFEST_TIMEOUT_MS));
  } catch (err) {
    if (isAbortError(err) || (opts.signal && opts.signal.aborted)) {
      return { cancelled: source };
    }
    return { attempt: { source, error: err.message } };
  }
  if (res.status < 200 || res.status >= 300) {
    return { attempt: { source, status: res.status } };
  }
  const version = parseManifestVersion(res.body.toString('utf8'));
  if (!version) {
    return { attempt: { source, error: 'unparseable manifest' } };
  }
  return { result: processTagRelease(
    { tag: `v${version}`, version, name: `v${version}`, notes: '', publishedAt: null },
    base, opts, source) };
}

/** R2 manifest URL for a repo, or null when the R2 head is off:
 * opts.noR2, or a non-github.com opts.githubBase (dummy server)
 * without an explicit opts.r2ManifestUrl / opts.r2BaseUrl override —
 * a dummy check must never leak to the real CDN. */
function buildR2ManifestUrl(repo, opts = {}) {
  if (opts.noR2) return null;
  if (opts.r2ManifestUrl) return String(opts.r2ManifestUrl);
  const parts = String(repo || '').split('/');
  if (!parts[0] || !parts[1]) return null;
  if (opts.r2BaseUrl) {
    return `${String(opts.r2BaseUrl).replace(/\/+$/, '')}/${parts[1]}.json`;
  }
  let host = '';
  try { host = new URL(githubBaseOf(opts)).hostname.toLowerCase(); } catch (_) { return null; }
  if (host !== 'github.com') return null;
  return `${R2_OTA_BASE}/${parts[1]}.json`;
}

/** R2 manifest body -> {version, asset, sha256, size, notes}, else
 * null. Strict: x.y.z version, safe asset basename (.zip/.exe, no
 * path separators or traversal), 64-hex sha256, positive integer
 * size, optional string notes. Anything else (including a legacy
 * version-only manifest) is not an R2 answer and the caller falls
 * through to the mirror chain. */
function parseR2Manifest(text) {
  let data;
  try { data = JSON.parse(String(text || '')); } catch (_) { return null; }
  if (!data || typeof data !== 'object') return null;
  const version = typeof data.version === 'string'
    ? data.version.trim().replace(/^v/i, '') : '';
  if (!/^\d+\.\d+\.\d+$/.test(version)) return null;
  const asset = typeof data.asset === 'string' ? data.asset : '';
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.(zip|exe)$/.test(asset) || asset.includes('..')) {
    return null;
  }
  let sha256 = typeof data.sha256 === 'string' ? data.sha256.trim().toLowerCase() : '';
  if (sha256.startsWith('sha256:')) sha256 = sha256.slice('sha256:'.length);
  if (!/^[0-9a-f]{64}$/.test(sha256)) return null;
  const size = data.size;
  if (!Number.isInteger(size) || size <= 0) return null;
  const notes = data.notes == null ? '' : data.notes;
  if (typeof notes !== 'string') return null;
  return { version, asset, sha256, size, notes: notes.slice(0, 2000) };
}

/** One R2 manifest attempt (<= MANIFEST_TIMEOUT_MS). Same outcome
 * shape as tryAtomSource; a valid manifest is a definitive answer
 * (update with R2 download URLs + GitHub fallback, or latest). */
async function tryR2ManifestSource(manifestUrl, base, opts) {
  const source = 'r2';
  let res;
  try {
    res = await httpGetWithDeadline(manifestUrl,
      { ...opts, accept: 'application/json', maxBytes: MAX_SHA_BYTES },
      Math.min(sourceTimeoutMs(source, opts), MANIFEST_TIMEOUT_MS));
  } catch (err) {
    if (isAbortError(err) || (opts.signal && opts.signal.aborted)) {
      return { cancelled: source };
    }
    return { attempt: { source, error: err.message } };
  }
  if (res.status < 200 || res.status >= 300) {
    return { attempt: { source, status: res.status } };
  }
  const manifest = parseR2Manifest(res.body.toString('utf8'));
  if (!manifest) {
    return { attempt: { source, error: 'unparseable R2 manifest' } };
  }
  const { version, asset, sha256, size, notes } = manifest;
  if (compareVersions(version, base.currentVersion) <= 0) {
    return { result: { ...base, status: 'latest', latestVersion: version, source,
      message: '已是最新版本。', messageEn: 'You are on the latest version.' } };
  }
  // Files live beside the manifest: <r2Base>/files/<repo>/<version>/<asset>.
  let r2Base = opts.r2BaseUrl ? String(opts.r2BaseUrl).replace(/\/+$/, '') : null;
  if (!r2Base) {
    try { r2Base = `${new URL(manifestUrl).origin}/ota`; } catch (_) { r2Base = R2_OTA_BASE; }
  }
  const repoName = String(base.repo).split('/')[1] || '';
  const downloadUrl = `${r2Base}/files/${encodeURIComponent(repoName)}`
    + `/${encodeURIComponent(version)}/${encodeURIComponent(asset)}`;
  const githubBase = githubBaseOf(opts);
  const fallbackDownloadUrl = `${githubBase}/${base.repo}/releases/download/`
    + `v${encodeURIComponent(version)}/${encodeURIComponent(asset)}`;
  return { result: {
    ...base,
    status: 'update',
    source,
    update: {
      version,
      tag: `v${version}`,
      name: `v${version}`,
      notes,
      downloadUrl,
      sha256Url: `${downloadUrl}.sha256`,
      fallbackDownloadUrl,
      fallbackSha256Url: `${fallbackDownloadUrl}.sha256`,
      assetName: asset,
      sha256Name: `${asset}.sha256`,
      size,
      // Manifest digest: downloadVerified requires the .sha256 file
      // content AND the downloaded file to match it (three-way).
      expectedSha256: sha256,
      source,
      publishedAt: null,
      htmlUrl: `${githubBase}/${base.repo}/releases/tag/v${encodeURIComponent(version)}`
    }
  } };
}

/** Default check, R2 FIRST / MIRRORS NEXT / DIRECT LAST: (a) R2
 * manifest, (b) releases.atom via each mirror, then ota.json
 * manifest via jsDelivr (check only), (c) direct /releases/latest
 * redirect, (d) direct releases.atom. No REST API, no rate limit.
 * Direct github.com from
 *  mainland China without a VPN times out, so it must never gate the
 *  check; its timeout is also the shortest (3s vs 8s per mirror). */
async function checkLatestViaWeb(base, opts) {
  const githubBase = githubBaseOf(opts);
  const attempts = [];
  const atomUrl = `${githubBase}/${base.repo}/releases.atom`;
  const atomSources = buildSourceUrls(atomUrl, opts);
  const mirrorAtomSources = atomSources.filter((x) => x.source !== 'direct');
  const directAtom = atomSources.find((x) => x.source === 'direct');

  // (a) R2 manifest first (own CDN, full-field strict validation).
  const r2ManifestUrl = buildR2ManifestUrl(base.repo, opts);
  if (r2ManifestUrl) {
    const outcome = await tryR2ManifestSource(r2ManifestUrl, base, opts);
    if (outcome.cancelled) return cancelledCheck(base, outcome.cancelled);
    if (outcome.result) return outcome.result;
    attempts.push(outcome.attempt);
  }

  // (b) Mirrored atom, each mirror in order.
  for (const { source, url: sourceUrl } of mirrorAtomSources) {
    const outcome = await tryAtomSource(source, sourceUrl, base, opts);
    if (outcome.cancelled) return cancelledCheck(base, outcome.cancelled);
    if (outcome.result) return outcome.result;
    attempts.push(outcome.attempt);
  }

  // (c) Check-only ota.json manifest via jsDelivr.
  // Only reached when R2 and every mirror failed; direct is still last.
  for (const { source, url: sourceUrl } of buildManifestSources(base.repo, opts)) {
    const outcome = await tryManifestSource(source, sourceUrl, base, opts);
    if (outcome.cancelled) return cancelledCheck(base, outcome.cancelled);
    if (outcome.result) return outcome.result;
    attempts.push(outcome.attempt);
  }

  // (d) Direct redirect probe. Mirrors are never used here: they do not
  // preserve the /releases/latest -> /releases/tag/<tag> redirect.
  const latestUrl = `${githubBase}/${base.repo}/releases/latest`;
  try {
    const res = await httpGetWithDeadline(latestUrl,
      { ...opts, accept: 'text/html', noFollowRedirect: true },
      sourceTimeoutMs('direct', opts));
    const location = res.headers && res.headers.location;
    if ([301, 302, 303, 307, 308].includes(res.status) && location) {
      const tag = tagFromReleaseLocation(location, latestUrl);
      const version = tag ? tag.replace(/^v/i, '') : '';
      const parsed = tag ? parseVersion(version) : null;
      if (tag && parsed && !parsed.prerelease) {
        return processTagRelease(
          { tag, version, name: tag, notes: '', publishedAt: null }, base, opts, 'direct');
      }
      if (tag && !parsed) {
        // Direct GitHub is authoritative: a latest tag we cannot parse
        // will not become parseable via the direct atom feed either.
        return { ...base, status: 'error', reason: 'bad_version', latestVersion: version,
          source: 'direct',
          message: `发布版本号无法识别: ${tag}`,
          messageEn: `Unrecognized release version: ${tag}` };
      }
      attempts.push({ source: 'direct',
        error: tag ? `latest tag is a prerelease: ${tag}` : `unexpected redirect: ${location}` });
    } else if (res.status >= 200 && res.status < 300) {
      attempts.push({ source: 'direct', status: res.status, error: 'no redirect from releases/latest' });
    } else {
      // 404 (no release / no repo), 403/429, 5xx: try direct atom;
      // only when EVERY source 404s is it truly "no release".
      attempts.push({ source: 'direct', status: res.status });
    }
  } catch (err) {
    if (isAbortError(err) || (opts.signal && opts.signal.aborted)) {
      return cancelledCheck(base, 'direct');
    }
    attempts.push({ source: 'direct', error: err.message });
  }

  // (e) Direct atom, last resort.
  if (directAtom) {
    const outcome = await tryAtomSource('direct-atom', directAtom.url, base, opts);
    if (outcome.cancelled) return cancelledCheck(base, outcome.cancelled);
    if (outcome.result) return outcome.result;
    attempts.push(outcome.attempt);
  }
  return checkFailure(base, attempts);
}

/** Legacy Releases-JSON check for dummy/test servers (opts.apiBase).
 *  Production callers never set apiBase; see checkLatestViaWeb. */
async function checkLatestViaApi(base, opts) {
  const apiBase = String(opts.apiBase).replace(/\/+$/, '');
  const url = `${apiBase}/repos/${base.repo}/releases/latest`;
  const sources = buildSourceUrls(url, opts);
  const attempts = [];
  for (const { source, url: sourceUrl } of sources) {
    let res;
    try {
      res = await httpGetWithDeadline(sourceUrl,
        { ...opts, accept: 'application/vnd.github+json' },
        sourceTimeoutMs(source, opts));
    } catch (err) {
      if (isAbortError(err) || (opts.signal && opts.signal.aborted)) {
        return cancelledCheck(base, source);
      }
      attempts.push({ source, error: err.message });
      continue;
    }
    if (res.status < 200 || res.status >= 300) {
      attempts.push({ source, status: res.status });
      continue;
    }
    let rel;
    try { rel = JSON.parse(res.body.toString('utf8')); } catch (_) {
      attempts.push({ source, error: 'unparseable response' });
      continue;
    }
    return processRelease(rel, base, opts, source);
  }
  return checkFailure(base, attempts);
}

/** Turn a parsed latest-release JSON into a check result. `source` names
 *  which transport (direct/mirror) delivered it. */
function processRelease(rel, base, opts, source) {
  if (!rel || rel.draft || !rel.tag_name) {
    return { ...base, status: 'no_release', reason: 'no_tag', source,
      message: '暂无已发布的版本。', messageEn: 'No published release yet.' };
  }
  const latestVersion = String(rel.tag_name).replace(/^v/i, '');
  if (!parseVersion(latestVersion)) {
    return { ...base, status: 'error', reason: 'bad_version', latestVersion, source,
      message: `发布版本号无法识别: ${rel.tag_name}`,
      messageEn: `Unrecognized release version: ${rel.tag_name}` };
  }
  if (compareVersions(latestVersion, base.currentVersion) <= 0) {
    return { ...base, status: 'latest', latestVersion, source,
      message: '已是最新版本。', messageEn: 'You are on the latest version.' };
  }
  const assets = Array.isArray(rel.assets) ? rel.assets : [];
  const asset = pickAsset(assets, opts);
  if (!asset) {
    return { ...base, status: 'error', reason: 'no_asset', latestVersion, source,
      message: `新版本 v${latestVersion} 没有可下载的安装包，已拒绝更新。`,
      messageEn: `Release v${latestVersion} has no downloadable asset; update refused.` };
  }
  const sha = pickShaAsset(assets, asset.name);
  if (!sha) {
    return { ...base, status: 'error', reason: 'missing_sha256', latestVersion, source,
      message: `新版本 v${latestVersion} 缺少 SHA-256 校验文件，已拒绝更新。`,
      messageEn: `Release v${latestVersion} has no SHA-256 checksum file; update refused.` };
  }
  return {
    ...base,
    status: 'update',
    source,
    update: {
      version: latestVersion,
      tag: rel.tag_name,
      name: rel.name || rel.tag_name,
      notes: rel.body || '',
      downloadUrl: asset.browser_download_url,
      sha256Url: sha.browser_download_url,
      assetName: asset.name,
      sha256Name: sha.name,
      size: asset.size || null,
      // Legacy apiBase asset digest (sha256:<hex>) when provided;
      // downloadVerified requires file AND .sha256 to match it.
      expectedSha256: parseAssetDigest(asset.digest),
      source,
      publishedAt: rel.published_at || null,
      htmlUrl: rel.html_url || null
    }
  };
}

// ---------------------------------------------------------------- download
function parseSha256Text(text) {
  const m = String(text || '').match(/\b[0-9a-fA-F]{64}\b/);
  return m ? m[0].toLowerCase() : null;
}

/** Legacy asset digest "sha256:<hex>" -> lowercase hex, else null. */
function parseAssetDigest(digest) {
  const m = String(digest || '').trim().match(/^sha256:([0-9a-fA-F]{64})$/i);
  return m ? m[1].toLowerCase() : null;
}

function normalizeExpectedSha256(update) {
  if (!update) return null;
  if (/^[0-9a-fA-F]{64}$/.test(String(update.expectedSha256 || ''))) {
    return String(update.expectedSha256).toLowerCase();
  }
  return parseAssetDigest(update.digest);
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const rs = fs.createReadStream(filePath);
    rs.on('data', (c) => hash.update(c));
    rs.on('end', () => resolve(hash.digest('hex')));
    rs.on('error', reject);
  });
}

/**
 * downloadVerified(info, destDir, opts)
 * info: the `update` object from checkLatest (or the whole check result).
 * Downloads the .sha256 first, then the asset to <destDir>/<assetName>.part,
 * verifies SHA-256, and only then renames to <destDir>/<assetName>.
 * Both files go through the R2-first chain (R2 files -> mirrors ->
 * direct last; update.fallbackDownloadUrl/fallbackSha256Url supply
 * the GitHub chain when the primary URLs are R2): a
 * failed/interrupted/corrupt attempt restarts from byte 0 on the next
 * source and progress resets (sourceReset event). Verification is never
 * relaxed: when info.expectedSha256 (legacy apiBase digest) is present, the
 * .sha256 content AND the downloaded file must both equal it; without a
 * digest the .sha256 content must still match the file. A source serving
 * a mismatching checksum/file is discarded and the next source tried;
 * if no source verifies, the download is deleted and null returned.
 * Returns {filePath, sha256, size, assetName, version, source} on success.
 * Returns null when no source yields a verifiable checksum/file (missing,
 * unparseable, or mismatching everywhere). Throws on pure network/HTTP
 * failure of every source (err.attempts carries the per-source summary)
 * so callers can tell "unreachable" apart from "tampered/corrupt".
 * opts.onProgress reports downloading/verifying/failed/cancelled events;
 * opts.signal cancels (rejects AbortError, .part deleted, no more sources).
 */
async function downloadVerified(info, destDir, opts = {}) {
  const update = info && info.update ? info.update : info;
  if (!update || !update.downloadUrl || !update.assetName) {
    throw new Error('downloadVerified: missing update info');
  }
  const version = update.version || null;
  const digest = normalizeExpectedSha256(update);
  if (!update.sha256Url) {
    // No checksum file -> refuse, download nothing (digest or not).
    emitProgress(opts, {
      stage: 'failed', reason: 'missing_sha256', version,
      message: '缺少 SHA-256 校验文件，已拒绝更新。',
      messageEn: 'No SHA-256 checksum file; update refused.'
    });
    return null;
  }
  fs.mkdirSync(destDir, { recursive: true });
  const safeName = path.basename(update.assetName);
  const partPath = path.join(destDir, `${safeName}.part`);
  const finalPath = path.join(destDir, safeName);
  const totalHint = update.size > 0 ? update.size : null;
  const removePart = () => { try { fs.unlinkSync(partPath); } catch (_) { /* ignore */ } };
  try {
    throwIfAborted(opts.signal);
    emitProgress(opts, {
      stage: 'downloading', downloaded: 0, total: totalHint,
      percent: totalHint ? 0 : null, speed: 0, eta: null, version, source: null
    });

    // ---- .sha256 through the fallback chain ----
    const shaAttempts = [];
    let expected = null;
    let shaSource = null;
    let sawBadSha = false;
    let sawDigestMismatch = false;
    const shaSources = mergeSourceUrls(
      buildSourceUrls(update.sha256Url, opts),
      update.fallbackSha256Url ? buildSourceUrls(update.fallbackSha256Url, opts) : []);
    for (const { source, url: sourceUrl } of shaSources) {
      throwIfAborted(opts.signal);
      let shaRes;
      try {
        shaRes = await httpGetWithDeadline(sourceUrl,
          { ...opts, maxBytes: MAX_SHA_BYTES }, sourceTimeoutMs(source, opts));
      } catch (err) {
        if (isAbortError(err) || (opts.signal && opts.signal.aborted)) throw abortError();
        shaAttempts.push({ source, error: err.message });
        continue;
      }
      if (shaRes.status < 200 || shaRes.status >= 300) {
        shaAttempts.push({ source, status: shaRes.status });
        continue;
      }
      const parsed = parseSha256Text(shaRes.body.toString('utf8'));
      if (!parsed) {
        sawBadSha = true;
        shaAttempts.push({ source, error: 'unparseable .sha256' });
        continue;
      }
      if (digest && parsed !== digest) {
        // Checksum file disagrees with the expected digest: this
        // source is stale or tampered; never trust it, try the next.
        sawDigestMismatch = true;
        shaAttempts.push({ source, error: '.sha256 does not match release digest' });
        continue;
      }
      expected = parsed;
      shaSource = source;
      break;
    }
    if (!expected) {
      removePart();
      if (sawDigestMismatch || sawBadSha) {
        emitProgress(opts, {
          stage: 'failed', version,
          reason: sawDigestMismatch ? 'digest_mismatch' : 'bad_sha256',
          message: sawDigestMismatch
            ? 'SHA-256 校验文件与发布摘要不一致，已拒绝更新。'
            : 'SHA-256 校验文件无法解析，已拒绝更新。',
          messageEn: sawDigestMismatch
            ? 'SHA-256 checksum file does not match the release digest; update refused.'
            : 'SHA-256 checksum file unparseable; update refused.'
        });
        return null;
      }
      const err = new Error(
        `Checksum download failed on every source (${attemptSummary(shaAttempts)})`);
      err.attempts = shaAttempts;
      throw err;
    }

    // ---- asset through the fallback chain ----
    const dlAttempts = [];
    let sawChecksumMismatch = false;
    const assetSources = mergeSourceUrls(
      buildSourceUrls(update.downloadUrl, opts),
      update.fallbackDownloadUrl ? buildSourceUrls(update.fallbackDownloadUrl, opts) : []);
    for (let i = 0; i < assetSources.length; i++) {
      const { source, url: sourceUrl } = assetSources[i];
      throwIfAborted(opts.signal);
      removePart();
      // Fresh tracker per source: progress restarts from 0 on a switch.
      emitProgress(opts, {
        stage: 'downloading', downloaded: 0, total: totalHint,
        percent: totalHint ? 0 : null, speed: 0, eta: null, version,
        source, sourceReset: i > 0
      });
      let dl;
      try {
        dl = await httpGet(sourceUrl, {
          ...opts, expectedTotal: totalHint, progressVersion: version,
          progressSource: source, _tracker: null,
          // Socket-stall timeout per source (R2/mirror <=8s, direct <=3s):
          // a hung source falls through to the next one, while a
          // progressing download is never cut off by total time.
          timeoutMs: sourceTimeoutMs(source, { timeoutMs: opts.timeoutMs })
        }, partPath);
      } catch (err) {
        removePart();
        if (isAbortError(err) || (opts.signal && opts.signal.aborted)) throw abortError();
        dlAttempts.push({ source, error: err.message });
        continue; // interrupted/failed: re-download from the next source
      }
      if (!dl.filePath || dl.status < 200 || dl.status >= 300) {
        removePart();
        dlAttempts.push({ source, status: dl.status });
        continue;
      }
      emitProgress(opts, {
        stage: 'verifying', downloaded: dl.size, total: dl.size,
        percent: 100, eta: 0, version, source
      });
      if (dl.sha256 !== expected || (digest && dl.sha256 !== digest)) {
        removePart();
        sawChecksumMismatch = true;
        dlAttempts.push({ source, error: 'SHA-256 mismatch' });
        continue; // corrupt/tampered copy: discard, try the next source
      }
      fs.renameSync(partPath, finalPath);
      emitProgress(opts, {
        stage: 'verifying', verified: true, downloaded: dl.size, total: dl.size,
        percent: 100, eta: 0, version, source
      });
      return {
        filePath: finalPath, sha256: dl.sha256, size: dl.size,
        assetName: safeName, version, source, shaSource,
        expectedSha256: digest
      };
    }
    removePart();
    if (sawChecksumMismatch) {
      emitProgress(opts, {
        stage: 'failed', reason: 'checksum_failed', version,
        message: 'SHA-256 校验失败，更新包已删除，未做任何更改。',
        messageEn: 'SHA-256 verification failed; package deleted, nothing changed.'
      });
      return null; // no source verified: corrupt or tampered, never keep it
    }
    const err = new Error(
      `Asset download failed on every source (${attemptSummary(dlAttempts)})`);
    err.attempts = dlAttempts;
    throw err;
  } catch (err) {
    removePart();
    if (isAbortError(err)) {
      emitProgress(opts, {
        stage: 'cancelled', reason: 'cancelled', version,
        message: '已取消下载，未做任何更改。',
        messageEn: 'Download cancelled; nothing was changed.'
      });
      throw abortError();
    }
    emitProgress(opts, {
      stage: 'failed', reason: 'download_failed', version,
      message: `下载失败: ${err.message}`,
      messageEn: `Download failed: ${err.message}`
    });
    throw err;
  }
}

// ---------------------------------------------------------------- apply
function batEscape(p) {
  // Inside a .bat file a literal % must be doubled; paths are quoted by caller.
  return String(p).replace(/%/g, '%%');
}

/**
 * buildUpdaterScript(currentPath, newPath, backupPath, opts)
 * Returns a Windows .bat (CRLF) that: waits for opts.pid to exit (if given),
 * backs up current -> backup, copies new -> current, relaunches current.
 * If the copy fails it restores the backup and relaunches the old version.
 */
function buildUpdaterScript(currentPath, newPath, backupPath, opts = {}) {
  const cur = batEscape(currentPath);
  const neu = batEscape(newPath);
  const bak = batEscape(backupPath);
  const pid = Number(opts.pid) || 0;
  const waitSeconds = Math.max(1, Number(opts.waitSeconds) || 60);
  const lines = [
    '@echo off',
    'rem JOVQO OTA updater - generated, do not edit',
    'setlocal EnableExtensions',
    `set "CUR=${cur}"`,
    `set "NEW=${neu}"`,
    `set "BAK=${bak}"`
  ];
  if (pid > 0) {
    lines.push(
      `set /a WAITED=0`,
      ':wait_exit',
      `tasklist /FI "PID eq ${pid}" 2>NUL | find /I "${pid}" >NUL`,
      'if errorlevel 1 goto exited',
      `if %WAITED% GEQ ${waitSeconds} goto exited`,
      'timeout /t 1 /nobreak >NUL',
      'set /a WAITED+=1',
      'goto wait_exit',
      ':exited'
    );
  }
  lines.push(
    'rem Backup current version',
    'copy /Y "%CUR%" "%BAK%" >NUL',
    'if errorlevel 1 goto rollback',
    'rem Replace with the verified new version',
    'copy /Y "%NEW%" "%CUR%" >NUL',
    'if errorlevel 1 goto rollback',
    'rem Success: relaunch new version, keep backup for manual recovery',
    'start "" "%CUR%"',
    'goto done',
    ':rollback',
    'rem Replace failed: restore backup and relaunch the old version',
    'if exist "%BAK%" copy /Y "%BAK%" "%CUR%" >NUL',
    'start "" "%CUR%"',
    ':done',
    'endlocal',
    'del "%~f0"'
  );
  return lines.join('\r\n') + '\r\n';
}

function copyFileSyncSafe(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

/** Restore backupPath over currentPath. Returns true on success. */
function rollback(backupPath, currentPath) {
  try {
    if (!fs.existsSync(backupPath)) return false;
    copyFileSyncSafe(backupPath, currentPath);
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * applyUpdate({confirmed, currentPath, newPath, backupPath, pid, platform,
 *              scriptPath, inProcess, spawnFn})
 * Refuses (returns {ok:false, refused:true, reason:'not_confirmed'}) unless
 * confirmed === true. The user must confirm after seeing version + notes;
 * there is deliberately no way to apply silently through this API.
 *
 * Windows (default): writes the updater .bat and spawns it detached, returns
 * {ok:true, mode:'windows-script', scriptPath}; caller must then quit so the
 * script can replace the executable.
 * inProcess / non-Windows: backup -> replace -> hash-verify, restoring the
 * backup on failure; returns {ok:true, mode:'in-process', backupPath} or
 * {ok:false, rolledBack:true, error}.
 */
async function applyUpdate(options = {}) {
  const {
    confirmed, currentPath, newPath,
    backupPath = currentPath ? `${currentPath}.bak` : null,
    pid = process.pid,
    platform = process.platform,
    scriptPath = null,
    inProcess = false,
    spawnFn = spawn,
    onProgress = null,
    signal = null,
    version = null
  } = options;
  const progressOpts = { onProgress };
  const cancelledResult = () => {
    emitProgress(progressOpts, {
      stage: 'cancelled', reason: 'cancelled', version,
      message: '已取消更新，未做任何更改。',
      messageEn: 'Update cancelled; nothing was changed.'
    });
    return { ok: false, cancelled: true, reason: 'cancelled',
      message: '已取消更新，未做任何更改。',
      messageEn: 'Update cancelled; nothing was changed.' };
  };

  if (confirmed !== true) {
    emitProgress(progressOpts, { stage: 'failed', reason: 'not_confirmed', version });
    return { ok: false, refused: true, reason: 'not_confirmed',
      message: '未经用户确认，已拒绝更新。',
      messageEn: 'Update refused: user confirmation required.' };
  }
  if (!currentPath || !newPath || !fs.existsSync(newPath)) {
    emitProgress(progressOpts, { stage: 'failed', reason: 'missing_file', version });
    return { ok: false, refused: true, reason: 'missing_file',
      message: '更新文件不存在，已拒绝更新。',
      messageEn: 'Update file missing; update refused.' };
  }
  if (signal && signal.aborted) return cancelledResult();

  if (platform === 'win32' && !inProcess) {
    const batPath = scriptPath
      || path.join(path.dirname(currentPath), 'jovqo-ota-updater.bat');
    fs.writeFileSync(batPath, buildUpdaterScript(currentPath, newPath, backupPath, { pid }), 'utf8');
    // Backup + replace run in the script after this process exits; report
    // 'installing' honestly and do not claim 'done' before it has run.
    emitProgress(progressOpts, {
      stage: 'installing', mode: 'windows-script', version,
      message: '校验通过，重启后将备份旧版并安装新版，失败自动回滚。',
      messageEn: 'Verified. On restart the old version is backed up, the new one installed, and failures roll back automatically.'
    });
    const child = spawnFn('cmd.exe', ['/c', batPath], {
      detached: true, stdio: 'ignore', windowsHide: true
    });
    if (child && typeof child.unref === 'function') child.unref();
    return { ok: true, mode: 'windows-script', scriptPath: batPath, backupPath };
  }

  // In-process replace (Linux/macOS, and tests): backup, replace, verify.
  let newSize = null;
  try { newSize = fs.statSync(newPath).size; } catch (_) { /* keep null */ }
  try {
    emitProgress(progressOpts, {
      stage: 'backing-up', downloaded: newSize, total: newSize, version,
      message: '正在备份当前版本…', messageEn: 'Backing up the current version…'
    });
    if (fs.existsSync(currentPath)) copyFileSyncSafe(currentPath, backupPath);
    // Last cancellation point: current version is still untouched.
    if (signal && signal.aborted) return cancelledResult();
    emitProgress(progressOpts, {
      stage: 'installing', downloaded: newSize, total: newSize, version,
      message: '正在安装新版本…', messageEn: 'Installing the new version…'
    });
    copyFileSyncSafe(newPath, currentPath);
    const [newHash, curHash] = await Promise.all([sha256File(newPath), sha256File(currentPath)]);
    if (newHash !== curHash) throw new Error('Post-replace hash mismatch');
    emitProgress(progressOpts, {
      stage: 'done', downloaded: newSize, total: newSize, percent: 100,
      eta: 0, version,
      message: '更新完成。', messageEn: 'Update complete.'
    });
    return { ok: true, mode: 'in-process', backupPath };
  } catch (err) {
    const rolledBack = rollback(backupPath, currentPath);
    emitProgress(progressOpts, {
      stage: 'failed', reason: 'apply_failed', rolledBack, version,
      message: rolledBack ? '更新失败，已回滚到上一版本。' : '更新失败，回滚也未成功。',
      messageEn: rolledBack ? 'Update failed; rolled back.' : 'Update and rollback both failed.'
    });
    return { ok: false, rolledBack, error: err.message,
      message: rolledBack ? '更新失败，已回滚到上一版本。' : '更新失败，回滚也未成功。',
      messageEn: rolledBack ? 'Update failed; rolled back.' : 'Update and rollback both failed.' };
  }
}

module.exports = {
  STAGES,
  isAbortError,
  checkLatest,
  downloadVerified,
  buildUpdaterScript,
  applyUpdate,
  rollback,
  compareVersions,
  parseVersion,
  parseSha256Text,
  parseAssetDigest,
  buildSourceUrls,
  MIRROR_PREFIXES,
  MIRROR_TIMEOUT_MS,
  MANIFEST_TIMEOUT_MS,
  buildManifestSources,
  parseManifestVersion,
  R2_OTA_BASE,
  buildR2ManifestUrl,
  parseR2Manifest,
  deriveR2FileUrl,
  DIRECT_TIMEOUT_MS,
  sourceTimeoutMs,
  sha256File,
  parseReleaseAtom,
  buildAssetName,
  DEFAULT_GITHUB_BASE,
  DEFAULT_ASSET_NAME_TEMPLATE
};
