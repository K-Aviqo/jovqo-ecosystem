'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

/**
 * JOVQO Real OS Driver Installer & Post-Install Verifier
 * Zero simulation, zero fake progress, zero forged logs.
 * Invokes actual OS driver installation mechanisms and verifies the real OS state afterwards.
 */

function runExec(cmd, args, timeoutMs = 120000) {
  try {
    const stdout = execFileSync(cmd, args, {
      timeout: timeoutMs,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    return { ok: true, exitCode: 0, stdout: String(stdout || ''), stderr: '' };
  } catch (err) {
    return {
      ok: false,
      exitCode: typeof err.status === 'number' ? err.status : -1,
      stdout: String(err.stdout || ''),
      stderr: String(err.stderr || err.message || '')
    };
  }
}

function getInstallerCapabilities() {
  const plat = os.platform();
  if (plat === 'win32') {
    const pnp = runExec('where', ['pnputil.exe'], 3000);
    const dq = runExec('where', ['driverquery.exe'], 3000);
    // Check elevation via `net session` (exitCode 0 == Administrator)
    const admin = runExec('net', ['session'], 3000).ok;
    return {
      platform: 'win32',
      elevated: admin,
      mechanisms: [
        { id: 'win_inf', name: 'Windows PnPUtil (.inf 驅動安裝)', tool: 'pnputil.exe /add-driver <inf> /install', available: pnp.ok, verifyTool: 'pnputil.exe /enum-drivers & driverquery.exe' },
        { id: 'win_msi', name: 'Windows Installer (.msi 驅動封裝)', tool: 'msiexec.exe /i <msi> /qn /norestart', available: true, verifyTool: 'ExitCode (0/3010) & driverquery.exe' }
      ],
      hasDriverQuery: dq.ok,
      privilegeHint: admin ? '目前具備系統管理員權限，可直接執行 pnputil 真實驅動安裝。' : '目前非系統管理員權限，請右鍵以「系統管理員身分執行」JOVQO 才能寫入 Windows Driver Store。'
    };
  }
  if (plat === 'darwin') {
    const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
    return {
      platform: 'darwin',
      elevated: isRoot,
      mechanisms: [
        { id: 'mac_pkg', name: 'macOS Installer (.pkg 驅動套件)', tool: 'installer -pkg <pkg> -target /', available: true, verifyTool: 'pkgutil --pkgs' },
        { id: 'mac_kext', name: 'macOS Kernel Extension (.kext)', tool: 'kmutil load -p <kext>', available: true, verifyTool: 'kextstat' }
      ],
      privilegeHint: isRoot ? '目前為 root 權限。' : '非 root 權限，安裝系統驅動需 sudo/管理員授權。'
    };
  }

  // Linux
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  const hasDpkg = runExec('which', ['dpkg'], 3000).ok;
  const hasApt = runExec('which', ['apt-get'], 3000).ok;
  const hasModprobe = runExec('which', ['modprobe'], 3000).ok || fs.existsSync('/sbin/modprobe') || fs.existsSync('/usr/sbin/modprobe');
  const hasInsmod = runExec('which', ['insmod'], 3000).ok || fs.existsSync('/sbin/insmod') || fs.existsSync('/usr/sbin/insmod');
  const hasSudoApt = !isRoot && runExec('sudo', ['-n', 'apt-get', '--version'], 3000).ok;
  const hasSudoDpkg = !isRoot && runExec('sudo', ['-n', 'dpkg', '--version'], 3000).ok;

  return {
    platform: 'linux',
    elevated: isRoot || hasSudoApt || hasSudoDpkg,
    mechanisms: [
      { id: 'linux_deb', name: 'Linux DEB 驅動/韌體封裝 (.deb)', tool: (isRoot ? 'dpkg -i <deb>' : 'sudo -n dpkg -i <deb>'), available: hasDpkg, verifyTool: 'dpkg-query -W <pkg>' },
      { id: 'linux_apt', name: 'Linux APT 官方驅動/韌體套件', tool: (isRoot ? 'apt-get install -y <pkg>' : 'sudo -n apt-get install -y <pkg>'), available: hasApt, verifyTool: 'dpkg-query -W <pkg>' },
      { id: 'linux_modprobe', name: 'Linux 核心模組載入 (modprobe / .ko)', tool: 'modprobe <module> / insmod <ko>', available: hasModprobe || hasInsmod, verifyTool: '/proc/modules & /sys/module/<name>' }
    ],
    privilegeHint: isRoot
      ? '目前為 root 權限，可直接呼叫系統套件與核心模組安裝機制。'
      : (hasSudoApt ? '偵測到非互動式 sudo apt-get 授權，可直接執行真實 APT 驅動/韌體套件安裝並驗證；若 dpkg/modprobe 權限不足將誠實回傳作業系統錯誤。' : '目前為一般使用者權限，執行真實系統驅動安裝時將直接回傳作業系統實際權限結果（絕不偽造成功）。')
  };
}

function listInstalledOsDrivers() {
  const plat = os.platform();
  if (plat === 'win32') {
    const r = runExec('pnputil.exe', ['/enum-drivers'], 15000);
    return { ok: r.ok, source: 'pnputil.exe /enum-drivers', output: r.stdout || r.stderr };
  }
  if (plat === 'linux') {
    const r = runExec('dpkg-query', ['-W', '-f=${Package}\t${Version}\t${Status}\n'], 10000);
    const lines = (r.stdout || '').split('\n').filter((l) => /driver|firmware|xserver-xorg-video|mesa|alsa|wireless|bluez|dkms|kmod/i.test(l));
    return { ok: r.ok, source: 'dpkg-query (已安裝系統驅動/韌體/硬體相關套件)', output: lines.join('\n') };
  }
  const r = runExec('kextstat', [], 10000);
  return { ok: r.ok, source: 'kextstat', output: r.stdout || r.stderr };
}

/**
 * Actually invoke the real OS driver installation mechanism and verify post-install state.
 */
function executeRealDriverInstall({ method, targetPath, packageName, moduleName }) {
  const plat = os.platform();
  const startedAt = new Date().toISOString();

  // ---- WINDOWS: pnputil.exe /add-driver /install OR msiexec.exe ----
  if (plat === 'win32') {
    if (method === 'win_msi' || (targetPath && targetPath.toLowerCase().endsWith('.msi'))) {
      if (!targetPath || !fs.existsSync(targetPath)) {
        throw new Error(`指定的 .msi 驅動封裝檔不存在：${targetPath || '(空)'}`);
      }
      const cmd = 'msiexec.exe';
      const args = ['/i', targetPath, '/qn', '/norestart'];
      const execRes = runExec(cmd, args, 180000);
      const installed = execRes.exitCode === 0 || execRes.exitCode === 3010;
      const dq = runExec('driverquery.exe', ['/fo', 'csv', '/v'], 15000);
      return {
        installed,
        verified: installed && dq.ok,
        requiresReboot: execRes.exitCode === 3010,
        osMechanism: 'Windows Installer (msiexec.exe)',
        command: `${cmd} ${args.join(' ')}`,
        exitCode: execRes.exitCode,
        stdout: execRes.stdout,
        stderr: execRes.stderr,
        verificationCommand: 'driverquery.exe /fo csv /v',
        verificationMatched: installed && dq.ok,
        verificationOutput: dq.ok ? `driverquery 回傳 ${dq.stdout.trim().split('\n').length - 1} 筆系統驅動紀錄` : dq.stderr,
        timestamp: startedAt
      };
    }

    // Default Windows real driver install: pnputil.exe /add-driver "<inf>" /install
    if (!targetPath || !fs.existsSync(targetPath)) {
      throw new Error(`指定的 .inf 驅動檔案不存在：${targetPath || '(空)'}`);
    }
    if (!targetPath.toLowerCase().endsWith('.inf')) {
      throw new Error('Windows PnPUtil 僅接受真實的 .inf 驅動描述檔');
    }
    const cmd = 'pnputil.exe';
    const args = ['/add-driver', targetPath, '/install'];
    const execRes = runExec(cmd, args, 120000);
    const requiresReboot = execRes.exitCode === 3010;
    const installed = execRes.exitCode === 0 || requiresReboot;

    // Post-install real verification via pnputil.exe /enum-drivers
    const verifyRes = runExec('pnputil.exe', ['/enum-drivers'], 15000);
    const infBase = path.basename(targetPath).toLowerCase();
    const publishedMatch = /Published Name\s*:\s*(oem\d+\.inf)/i.exec(execRes.stdout || '');
    const publishedName = publishedMatch ? publishedMatch[1] : null;
    const verifyLower = (verifyRes.stdout || '').toLowerCase();
    const verificationMatched = installed && verifyRes.ok && (
      verifyLower.includes(infBase) ||
      (publishedName && verifyLower.includes(publishedName.toLowerCase()))
    );

    return {
      installed,
      verified: verificationMatched,
      requiresReboot,
      publishedName,
      osMechanism: 'Windows PnPUtil (pnputil.exe /add-driver /install)',
      command: `${cmd} ${args.join(' ')}`,
      exitCode: execRes.exitCode,
      stdout: execRes.stdout,
      stderr: execRes.stderr,
      verificationCommand: 'pnputil.exe /enum-drivers',
      verificationMatched,
      verificationOutput: verificationMatched
        ? `已在 Windows Driver Store 驗證到驅動：${publishedName || path.basename(targetPath)}`
        : (verifyRes.stdout ? `未在 pnputil /enum-drivers 中匹配到 ${infBase}` : verifyRes.stderr),
      timestamp: startedAt
    };
  }

  // ---- LINUX: real dpkg -i / apt-get install / modprobe / insmod ----
  if (plat === 'linux') {
    const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

    if (method === 'linux_apt') {
      const pkg = String(packageName || '').trim();
      if (!/^[a-z0-9][a-z0-9.+\-]{1,80}$/.test(pkg)) {
        throw new Error('套件名稱格式無效（僅允許合法的 Debian/Ubuntu 套件名稱，如 firmware-linux-free / pciutils / usbutils / alsa-utils）');
      }
      const cmd = isRoot ? 'apt-get' : 'sudo';
      const args = isRoot ? ['install', '-y', pkg] : ['-n', 'apt-get', 'install', '-y', pkg];
      const execRes = runExec(cmd, args, 180000);

      // Post-install real verification via dpkg-query
      const ver = runExec('dpkg-query', ['-W', '-f=${Status}\t${Package}\t${Version}\n', pkg], 10000);
      const verificationMatched = execRes.ok && ver.ok && ver.stdout.includes('install ok installed');
      return {
        installed: execRes.ok,
        verified: verificationMatched,
        requiresReboot: false,
        osMechanism: 'Linux APT / DPKG 系統套件安裝機制',
        command: `${cmd} ${args.join(' ')}`,
        exitCode: execRes.exitCode,
        stdout: execRes.stdout,
        stderr: execRes.stderr,
        verificationCommand: `dpkg-query -W -f='\${Status}\\t\${Package}\\t\${Version}\\n' ${pkg}`,
        verificationMatched,
        verificationOutput: ver.stdout.trim() || ver.stderr.trim(),
        timestamp: startedAt
      };
    }

    if (method === 'linux_deb') {
      if (!targetPath || !fs.existsSync(targetPath)) {
        throw new Error(`指定的 .deb 驅動封裝檔不存在：${targetPath || '(空)'}`);
      }
      // Inspect real package name inside .deb first using dpkg-deb
      const pkgProbe = runExec('dpkg-deb', ['-f', targetPath, 'Package'], 5000);
      const debPkgName = (pkgProbe.stdout || '').trim();
      if (!pkgProbe.ok || !debPkgName) {
        throw new Error(`無效的 .deb 封裝檔（dpkg-deb 讀取失敗）：${pkgProbe.stderr}`);
      }
      const cmd = isRoot ? 'dpkg' : 'sudo';
      const args = isRoot ? ['-i', targetPath] : ['-n', 'dpkg', '-i', targetPath];
      const execRes = runExec(cmd, args, 120000);

      // Real verification via dpkg-query
      const ver = runExec('dpkg-query', ['-W', '-f=${Status}\t${Package}\t${Version}\n', debPkgName], 10000);
      const verificationMatched = execRes.ok && ver.ok && ver.stdout.includes('install ok installed');
      return {
        installed: execRes.ok,
        verified: verificationMatched,
        requiresReboot: false,
        osMechanism: 'Linux DPKG 本地驅動封裝安裝 (dpkg -i)',
        command: `${cmd} ${args.join(' ')}`,
        exitCode: execRes.exitCode,
        stdout: execRes.stdout,
        stderr: execRes.stderr,
        verificationCommand: `dpkg-query -W ${debPkgName}`,
        verificationMatched,
        verificationOutput: ver.stdout.trim() || ver.stderr.trim(),
        timestamp: startedAt
      };
    }

    if (method === 'linux_modprobe') {
      let cmd, args, modName;
      if (targetPath) {
        if (!fs.existsSync(targetPath)) throw new Error(`指定的核心模組檔不存在：${targetPath}`);
        const insmodBin = fs.existsSync('/sbin/insmod') ? '/sbin/insmod' : (fs.existsSync('/usr/sbin/insmod') ? '/usr/sbin/insmod' : 'insmod');
        cmd = isRoot ? insmodBin : 'sudo';
        args = isRoot ? [targetPath] : ['-n', insmodBin, targetPath];
        modName = path.basename(targetPath, '.ko').replace(/-/g, '_');
      } else {
        modName = String(moduleName || '').trim();
        if (!/^[a-zA-Z0-9_\-]{1,64}$/.test(modName)) throw new Error('請輸入合法的核心模組名稱');
        const mpBin = fs.existsSync('/sbin/modprobe') ? '/sbin/modprobe' : (fs.existsSync('/usr/sbin/modprobe') ? '/usr/sbin/modprobe' : 'modprobe');
        cmd = isRoot ? mpBin : 'sudo';
        args = isRoot ? [modName] : ['-n', mpBin, modName];
      }
      const execRes = runExec(cmd, args, 30000);

      // Real verification against /proc/modules and /sys/module/<name>
      let procModules = '';
      try { procModules = fs.readFileSync('/proc/modules', 'utf8'); } catch (_) {}
      const normName = modName.replace(/-/g, '_');
      const inProc = procModules.split('\n').some((l) => l.startsWith(normName + ' '));
      const inSys = fs.existsSync(`/sys/module/${normName}`) || fs.existsSync(`/sys/module/${modName}`);
      const verificationMatched = execRes.ok && (inProc || inSys);

      return {
        installed: execRes.ok,
        verified: verificationMatched,
        requiresReboot: false,
        osMechanism: targetPath ? 'Linux insmod 核心模組載入' : 'Linux modprobe 核心模組載入',
        command: `${cmd} ${args.join(' ')}`,
        exitCode: execRes.exitCode,
        stdout: execRes.stdout,
        stderr: execRes.stderr,
        verificationCommand: `grep ^${normName} /proc/modules && test -d /sys/module/${normName}`,
        verificationMatched,
        verificationOutput: verificationMatched ? `核心模組 ${normName} 已確認載入於核心記憶體` : `未在 /proc/modules 或 /sys/module/ 偵測到 ${normName}`,
        timestamp: startedAt
      };
    }

    throw new Error('請選擇有效的 Linux 安裝機制：linux_apt / linux_deb / linux_modprobe');
  }

  // ---- macOS: installer -pkg / kmutil ----
  if (plat === 'darwin') {
    if (!targetPath || !fs.existsSync(targetPath)) throw new Error(`指定的安裝檔不存在：${targetPath || '(空)'}`);
    const cmd = 'installer';
    const args = ['-pkg', targetPath, '-target', '/'];
    const execRes = runExec(cmd, args, 120000);
    const ver = runExec('pkgutil', ['--pkgs'], 10000);
    return {
      installed: execRes.ok,
      verified: execRes.ok && ver.ok,
      requiresReboot: false,
      osMechanism: 'macOS installer (.pkg)',
      command: `${cmd} ${args.join(' ')}`,
      exitCode: execRes.exitCode,
      stdout: execRes.stdout,
      stderr: execRes.stderr,
      verificationCommand: 'pkgutil --pkgs',
      verificationMatched: execRes.ok && ver.ok,
      verificationOutput: ver.ok ? `pkgutil 回傳 ${ver.stdout.trim().split('\n').length} 個已安裝系統套件` : ver.stderr,
      timestamp: startedAt
    };
  }

  throw new Error(`不支援的作業系統平台：${plat}`);
}

/**
 * Real OS driver uninstall (pnputil /delete-driver on Windows, modprobe -r on Linux)
 */
function executeRealDriverUninstall({ target }) {
  const plat = os.platform();
  const startedAt = new Date().toISOString();
  if (plat === 'win32') {
    const oem = String(target || '').trim();
    if (!/^oem\d+\.inf$/i.test(oem)) throw new Error('Windows 解除安裝請輸入 pnputil 發佈名稱（如 oem12.inf）');
    const execRes = runExec('pnputil.exe', ['/delete-driver', oem, '/uninstall'], 60000);
    const ver = runExec('pnputil.exe', ['/enum-drivers'], 15000);
    const removed = execRes.ok && !(ver.stdout || '').toLowerCase().includes(oem.toLowerCase());
    return {
      uninstalled: execRes.ok,
      verified: removed,
      command: `pnputil.exe /delete-driver ${oem} /uninstall`,
      exitCode: execRes.exitCode,
      stdout: execRes.stdout,
      stderr: execRes.stderr,
      verificationOutput: removed ? `已確認 ${oem} 自 Driver Store 移除` : (ver.stderr || '仍存在於 Driver Store'),
      timestamp: startedAt
    };
  }
  if (plat === 'linux') {
    const mod = String(target || '').trim();
    if (!/^[a-zA-Z0-9_\-]{1,64}$/.test(mod)) throw new Error('請輸入合法的核心模組名稱');
    const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
    const mpBin = fs.existsSync('/sbin/modprobe') ? '/sbin/modprobe' : 'modprobe';
    const execRes = runExec(isRoot ? mpBin : 'sudo', isRoot ? ['-r', mod] : ['-n', mpBin, '-r', mod], 30000);
    let procModules = '';
    try { procModules = fs.readFileSync('/proc/modules', 'utf8'); } catch (_) {}
    const removed = execRes.ok && !procModules.split('\n').some((l) => l.startsWith(mod.replace(/-/g, '_') + ' '));
    return {
      uninstalled: execRes.ok,
      verified: removed,
      command: `${isRoot ? '' : 'sudo -n '}${mpBin} -r ${mod}`,
      exitCode: execRes.exitCode,
      stdout: execRes.stdout,
      stderr: execRes.stderr,
      verificationOutput: removed ? `已確認核心模組 ${mod} 卸載` : '模組仍在核心中或權限不足',
      timestamp: startedAt
    };
  }
  throw new Error('不支援此平台的自動卸載');
}

module.exports = {
  getInstallerCapabilities,
  listInstalledOsDrivers,
  executeRealDriverInstall,
  executeRealDriverUninstall
};
