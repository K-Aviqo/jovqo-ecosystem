'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { handleApi } = require('./api/routes');
const { MEDIA_DIR, loadStore } = require('./store');

const PORT = Number(process.env.PORT) || 3860;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const DIST_DIR = path.join(__dirname, '..', 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.vtt': 'text/vtt; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.zip': 'application/zip',
  '.gz': 'application/gzip'
};

function serveFileWithRange(req, res, filePath) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch (_) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('404 Not Found');
  }

  if (stat.isDirectory()) {
    const idx = path.join(filePath, 'index.html');
    if (fs.existsSync(idx)) return serveFileWithRange(req, res, idx);
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('404 Not Found');
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const commonHeaders = {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'X-JOVQO-Zero-Telemetry': 'true',
    'X-JOVQO-Zero-Fake-Data': 'true'
  };

  const range = req.headers.range;
  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    if (match) {
      const start = match[1] ? parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(parseInt(match[2], 10), stat.size - 1) : stat.size - 1;
      if (start >= stat.size || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        return res.end();
      }
      res.writeHead(206, {
        ...commonHeaders,
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Content-Length': end - start + 1
      });
      return fs.createReadStream(filePath, { start, end }).pipe(res);
    }
  }

  res.writeHead(200, { ...commonHeaders, 'Content-Length': stat.size });
  return fs.createReadStream(filePath).pipe(res);
}

function safeResolve(baseDir, relPath) {
  const clean = decodeURIComponent(relPath).replace(/^\/+/, '');
  const resolved = path.resolve(baseDir, clean);
  if (!resolved.startsWith(path.resolve(baseDir))) return null;
  return resolved;
}

loadStore();

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
  const pathname = parsedUrl.pathname;

  if (pathname === '/favicon.ico') {
    res.writeHead(204);
    return res.end();
  }

  if (pathname.startsWith('/api/')) {
    return handleApi(req, res, parsedUrl);
  }

  if (pathname.startsWith('/media/')) {
    const filePath = safeResolve(MEDIA_DIR, pathname.slice('/media/'.length));
    if (!filePath) { res.writeHead(403); return res.end('Forbidden'); }
    return serveFileWithRange(req, res, filePath);
  }

  if (pathname.startsWith('/dist/')) {
    const filePath = safeResolve(DIST_DIR, pathname.slice('/dist/'.length));
    if (!filePath) { res.writeHead(403); return res.end('Forbidden'); }
    return serveFileWithRange(req, res, filePath);
  }

  const targetRel = pathname === '/' ? 'index.html' : pathname;
  const resolved = safeResolve(PUBLIC_DIR, targetRel);
  if (!resolved) { res.writeHead(403); return res.end('Forbidden'); }
  return serveFileWithRange(req, res, resolved);
});

server.listen(PORT, HOST, () => {
  console.log(`[JOVQO Ecosystem 6-Client Edition] http://127.0.0.1:${PORT} | Brand: JOVQO | Author: JOVQO | Zero-Telemetry · Zero-Fake-Data`);
});
