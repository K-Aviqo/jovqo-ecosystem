'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const VERSION = '1.0.6';

function ensureCleanDir(dir) {
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function copyRecursive(src, dst) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const ent of fs.readdirSync(src)) {
      copyRecursive(path.join(src, ent), path.join(dst, ent));
    }
  } else {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

console.log('=== JOVQO 6客户端生态 独立双撃 EXE + 完整可运行包 + 全套源码构建器 ===');
fs.mkdirSync(DIST, { recursive: true });

// 1. Build native standalone zero-dependency Windows x64 .exe & Linux x64 binary (embeds public/)
const winExeName = `JOVQO-Ecosystem-v${VERSION}-win64.exe`;
const linuxBinName = `JOVQO-Ecosystem-v${VERSION}-linux-amd64`;
const winExePath = path.join(DIST, winExeName);
const linuxBinPath = path.join(DIST, linuxBinName);

console.log('  [BUILD] Cross-compiling native Windows x64 standalone .exe (no Node.js required)...');
execSync(`GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o "${winExePath}" ./cmd/jovqo-exe`, {
  cwd: ROOT,
  stdio: 'inherit'
});

console.log('  [BUILD] Compiling native Linux x64 standalone binary...');
execSync(`GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o "${linuxBinPath}" ./cmd/jovqo-exe`, {
  cwd: ROOT,
  stdio: 'inherit'
});
fs.chmodSync(linuxBinPath, 0o755);

// 2. Stage archives
const STAGE = path.join(DIST, '_staging');
ensureCleanDir(STAGE);

const srcName = `JOVQO-Ecosystem-v${VERSION}-source`;
const runName = `JOVQO-Ecosystem-v${VERSION}-runnable`;
const srcDir = path.join(STAGE, srcName);
const runDir = path.join(STAGE, runName);
fs.mkdirSync(srcDir, { recursive: true });
fs.mkdirSync(runDir, { recursive: true });

// Full source includes Node backend, Go standalone exe source, frontend, scripts, docs & reports
for (const item of ['package.json', 'go.mod', 'webembed.go', 'LICENSE', 'README.md', 'PRIVACY.md', 'SELF-TEST-REPORT.md', 'start.sh', 'start.bat', 'server', 'cmd', 'public', 'scripts']) {
  copyRecursive(path.join(ROOT, item), path.join(srcDir, item));
}

// Runnable bundle includes double-click Windows .exe right at root + Linux native binary + Node fallback + docs
fs.copyFileSync(winExePath, path.join(runDir, winExeName));
fs.copyFileSync(linuxBinPath, path.join(runDir, linuxBinName));
fs.chmodSync(path.join(runDir, linuxBinName), 0o755);
for (const item of ['package.json', 'LICENSE', 'README.md', 'PRIVACY.md', 'SELF-TEST-REPORT.md', 'start.sh', 'start.bat', 'server', 'public', 'scripts']) {
  copyRecursive(path.join(ROOT, item), path.join(runDir, item));
}
for (const sub of ['cloud-files', 'driver-backups', 'media', 'map-tiles', 'icons', 'driver-staging']) {
  fs.mkdirSync(path.join(runDir, 'data', sub), { recursive: true });
}

fs.chmodSync(path.join(srcDir, 'start.sh'), 0o755);
fs.chmodSync(path.join(runDir, 'start.sh'), 0o755);

const archives = [
  { name: `${srcName}.tar.gz`, cmd: `tar -czf "${path.join(DIST, srcName + '.tar.gz')}" -C "${STAGE}" "${srcName}"` },
  { name: `${srcName}.zip`, cmd: `cd "${STAGE}" && zip -qr "${path.join(DIST, srcName + '.zip')}" "${srcName}"` },
  { name: `${runName}.tar.gz`, cmd: `tar -czf "${path.join(DIST, runName + '.tar.gz')}" -C "${STAGE}" "${runName}"` },
  { name: `${runName}.zip`, cmd: `cd "${STAGE}" && zip -qr "${path.join(DIST, runName + '.zip')}" "${runName}"` }
];

for (const out of archives) {
  const target = path.join(DIST, out.name);
  if (fs.existsSync(target)) fs.unlinkSync(target);
  execSync(out.cmd, { stdio: 'inherit' });
}

fs.rmSync(STAGE, { recursive: true, force: true });

// 3. Emit SHA256SUMS.txt covering standalone binaries & archives
const releaseFiles = [
  winExeName,
  linuxBinName,
  `${runName}.zip`,
  `${runName}.tar.gz`,
  `${srcName}.zip`,
  `${srcName}.tar.gz`
];

const lines = [];
for (const name of releaseFiles) {
  const fp = path.join(DIST, name);
  const buf = fs.readFileSync(fp);
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  lines.push(`${hash}  ${name}`);
  console.log(`  [BUILT] dist/${name} (${(buf.length / 1024).toFixed(1)} KB)  sha256:${hash.slice(0, 16)}...`);
}
fs.writeFileSync(path.join(DIST, 'SHA256SUMS.txt'), lines.join('\n') + '\n', 'utf8');
console.log('  [BUILT] dist/SHA256SUMS.txt');
console.log('=== 打包构建完成 ===');
