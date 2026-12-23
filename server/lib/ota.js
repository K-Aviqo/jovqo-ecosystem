'use strict';
/*
 * JOVQO OTA update module — zero-dependency Node (https/http/crypto/fs only).
 * Author: JOVQO
 *
 * Flow (JOVQO product standard, no exceptions):
 *   checkLatest()      -> GitHub Releases latest; reports update/latest/no_release/error.
 *                         A release without a matching .sha256 asset is REFUSED here
 *                         (status:'error', reason:'missing_sha256'), never offered.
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
 * Security notes:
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

const DEFAULT_API_BASE = 'https://api.github.com';
const DEFAULT_TIMEOUT_MS = 30000;
const MAX_JSON_BYTES = 5 * 1024 * 1024;
const MAX_SHA_BYTES = 64 * 1024;
const MAX_REDIRECTS = 5;
const STAGES = ['checking', 'downloading', 'verifying', 'backing-up', 'installing', 'done'];
const PROGRESS_INTERVAL_MS = 100;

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
        speed: this.speed, eta, version: opts.progressVersion || null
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
      headers: {
        'User-Agent': opts.userAgent || 'JOVQO-OTA/1.1',
        Accept: opts.accept || '*/*'
      },
      timeout: opts.timeoutMs || DEFAULT_TIMEOUT_MS
    }, (res) => {
      resRef = res;
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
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
 * repo: 'owner/name'. opts: {apiBase, assetPattern, timeoutMs, userAgent, allowHttp}
 * Returns one of:
 *   {status:'update', currentVersion, repo, update:{version, tag, notes,
 *      downloadUrl, sha256Url, assetName, sha256Name, publishedAt, htmlUrl}}
 *   {status:'latest', currentVersion, repo, latestVersion}
 *   {status:'no_release', currentVersion, repo, reason, message, messageEn}
 *   {status:'error', currentVersion, repo, reason, message, messageEn, ...}
 * Never throws for network/HTTP problems; never invents a version.
 */
async function checkLatest(currentVersion, repo, opts = {}) {
  emitProgress(opts, { stage: 'checking', currentVersion: String(currentVersion || '') });
  const result = await checkLatestInner(currentVersion, repo, opts);
  if (result.status === 'error') {
    emitProgress(opts, {
      stage: result.reason === 'cancelled' ? 'cancelled' : 'failed',
      reason: result.reason, message: result.message, messageEn: result.messageEn,
      version: result.latestVersion || null
    });
  } else {
    emitProgress(opts, {
      stage: 'checking', status: result.status,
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
  const apiBase = (opts.apiBase || DEFAULT_API_BASE).replace(/\/+$/, '');
  const url = `${apiBase}/repos/${base.repo}/releases/latest`;
  let res;
  try {
    res = await httpGet(url, { ...opts, accept: 'application/vnd.github+json' });
  } catch (err) {
    if (isAbortError(err)) {
      return { ...base, status: 'error', reason: 'cancelled',
        message: '已取消检查更新。', messageEn: 'Update check cancelled.' };
    }
    return { ...base, status: 'error', reason: 'network',
      message: `检查更新失败: ${err.message}`, messageEn: `Update check failed: ${err.message}` };
  }
  if (res.status === 404) {
    return { ...base, status: 'no_release', reason: 'not_found',
      message: '暂无已发布的版本。', messageEn: 'No published release yet.' };
  }
  if (res.status === 403 || res.status === 429) {
    return { ...base, status: 'error', reason: 'rate_limited', httpStatus: res.status,
      message: `更新服务限流 (HTTP ${res.status})，请稍后再试。`,
      messageEn: `Update service rate-limited (HTTP ${res.status}); try again later.` };
  }
  if (res.status < 200 || res.status >= 300) {
    return { ...base, status: 'error', reason: 'http', httpStatus: res.status,
      message: `检查更新失败 (HTTP ${res.status})。`,
      messageEn: `Update check failed (HTTP ${res.status}).` };
  }
  let rel;
  try { rel = JSON.parse(res.body.toString('utf8')); } catch (_) {
    return { ...base, status: 'error', reason: 'bad_json',
      message: '更新服务返回了无法解析的数据。', messageEn: 'Update service returned unparseable data.' };
  }
  if (!rel || rel.draft || !rel.tag_name) {
    return { ...base, status: 'no_release', reason: 'no_tag',
      message: '暂无已发布的版本。', messageEn: 'No published release yet.' };
  }
  const latestVersion = String(rel.tag_name).replace(/^v/i, '');
  if (!parseVersion(latestVersion)) {
    return { ...base, status: 'error', reason: 'bad_version', latestVersion,
      message: `发布版本号无法识别: ${rel.tag_name}`,
      messageEn: `Unrecognized release version: ${rel.tag_name}` };
  }
  if (compareVersions(latestVersion, base.currentVersion) <= 0) {
    return { ...base, status: 'latest', latestVersion,
      message: '已是最新版本。', messageEn: 'You are on the latest version.' };
  }
  const assets = Array.isArray(rel.assets) ? rel.assets : [];
  const asset = pickAsset(assets, opts);
  if (!asset) {
    return { ...base, status: 'error', reason: 'no_asset', latestVersion,
      message: `新版本 v${latestVersion} 没有可下载的安装包，已拒绝更新。`,
      messageEn: `Release v${latestVersion} has no downloadable asset; update refused.` };
  }
  const sha = pickShaAsset(assets, asset.name);
  if (!sha) {
    return { ...base, status: 'error', reason: 'missing_sha256', latestVersion,
      message: `新版本 v${latestVersion} 缺少 SHA-256 校验文件，已拒绝更新。`,
      messageEn: `Release v${latestVersion} has no SHA-256 checksum file; update refused.` };
  }
  return {
    ...base,
    status: 'update',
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
 * Returns {filePath, sha256, size, assetName, version} on success.
 * Returns null (and deletes the partial download) when the checksum file is
 * missing/unparseable or the checksum does not match. Throws on network/HTTP
 * errors so callers can tell "unreachable" apart from "tampered/corrupt".
 * opts.onProgress reports downloading/verifying/failed/cancelled events;
 * opts.signal cancels (rejects AbortError, .part deleted).
 */
async function downloadVerified(info, destDir, opts = {}) {
  const update = info && info.update ? info.update : info;
  if (!update || !update.downloadUrl || !update.assetName) {
    throw new Error('downloadVerified: missing update info');
  }
  const version = update.version || null;
  if (!update.sha256Url) {
    // No checksum file -> refuse, download nothing.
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
  try {
    throwIfAborted(opts.signal);
    emitProgress(opts, {
      stage: 'downloading', downloaded: 0, total: totalHint,
      percent: totalHint ? 0 : null, speed: 0, eta: null, version
    });
    const shaRes = await httpGet(update.sha256Url, { ...opts, maxBytes: MAX_SHA_BYTES });
    if (shaRes.status < 200 || shaRes.status >= 300) {
      throw new Error(`Checksum download failed (HTTP ${shaRes.status})`);
    }
    const expected = parseSha256Text(shaRes.body.toString('utf8'));
    if (!expected) {
      emitProgress(opts, {
        stage: 'failed', reason: 'bad_sha256', version,
        message: 'SHA-256 校验文件无法解析，已拒绝更新。',
        messageEn: 'SHA-256 checksum file unparseable; update refused.'
      });
      return null;
    }
    try { fs.unlinkSync(partPath); } catch (_) { /* not present */ }
    const dl = await httpGet(update.downloadUrl, {
      ...opts, expectedTotal: totalHint, progressVersion: version, _tracker: null
    }, partPath);
    if (!dl.filePath || dl.status < 200 || dl.status >= 300) {
      throw new Error(`Asset download failed (HTTP ${dl.status})`);
    }
    emitProgress(opts, {
      stage: 'verifying', downloaded: dl.size, total: dl.size,
      percent: 100, eta: 0, version
    });
    if (dl.sha256 !== expected) {
      try { fs.unlinkSync(partPath); } catch (_) { /* ignore */ }
      emitProgress(opts, {
        stage: 'failed', reason: 'checksum_failed',
        downloaded: dl.size, total: dl.size, percent: 100, version,
        message: 'SHA-256 校验失败，更新包已删除，未做任何更改。',
        messageEn: 'SHA-256 verification failed; package deleted, nothing changed.'
      });
      return null; // checksum mismatch: corrupt or tampered, never keep it
    }
    fs.renameSync(partPath, finalPath);
    emitProgress(opts, {
      stage: 'verifying', verified: true, downloaded: dl.size, total: dl.size,
      percent: 100, eta: 0, version
    });
    return {
      filePath: finalPath, sha256: dl.sha256, size: dl.size,
      assetName: safeName, version
    };
  } catch (err) {
    try { fs.unlinkSync(partPath); } catch (_) { /* ignore */ }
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
  sha256File,
  DEFAULT_API_BASE
};
