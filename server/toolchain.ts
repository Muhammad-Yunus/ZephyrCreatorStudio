import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { log } from './logger';
import type { ToolchainStatusResponse, ToolchainToolStatus } from '../src/types/schematic';

const execFileAsync = promisify(execFile);
const activeBuilds = new Map<string, { proc: ChildProcess; cancelled: boolean; startedAt: number }>();

export function isBuildActive(projectId: string): boolean {
  return activeBuilds.has(projectId);
}

const WEST_BUILD_TIMEOUT_MS = 600_000;

function terminateProcessTree(proc: ChildProcess): void {
  const pid = proc.pid;
  if (!pid) {
    try {
      proc.kill('SIGTERM');
    } catch {
      // Already exited
    }
    return;
  }

  if (process.platform === 'win32') {
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {
      // Ignore errors if process already exited
    });
    return;
  }

  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      proc.kill('SIGTERM');
    } catch {
      // Already exited
    }
  }
  setTimeout(() => {
    if (proc.exitCode === null && proc.signalCode === null) {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        try {
          proc.kill('SIGKILL');
        } catch {
          // Already exited
        }
      }
    }
  }, 2500).unref();
}

export function cancelActiveBuild(projectId: string): { cancelled: boolean; message: string } {
  const entry = activeBuilds.get(projectId);
  if (!entry) {
    return { cancelled: false, message: 'No active build for this project.' };
  }
  entry.cancelled = true;
  log('WARN', 'west-build', 'Cancelling active west build', {
    projectId,
    elapsedMs: Date.now() - entry.startedAt,
  });
  try {
    terminateProcessTree(entry.proc);
  } catch (err) {
    log('WARN', 'west-build', 'Failed to terminate build process tree', {
      projectId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
  return { cancelled: true, message: 'Build cancellation requested.' };
}

export interface EnvConfigFile {
  zephyrBase?: string;
  zephyrSdkDir?: string;
  toolchainBundleDir?: string;
  pythonHome?: string;
  pythonPathEnv?: string;
  westPath?: string;
  cmakePath?: string;
  ninjaPath?: string;
  dtcPath?: string;
  pythonPath?: string;
  gccPath?: string;
  gitPath?: string;
  gperfPath?: string;
  nrfutilPath?: string;
  jlinkPath?: string;
  nrfjprogPath?: string;
  vscodeExtensionInstalled?: boolean;
  source?: string;
  checkedAt?: string;
}

export function getEnvConfigPath(): string {
  return path.join(os.homedir(), '.zephyr-creator-studio', 'env.json');
}

function stripJsonc(text: string): string {
  const noBom = text.replace(/^\uFEFF/, '');
  let out = '';
  let inStr = false;
  for (let i = 0; i < noBom.length; i++) {
    const ch = noBom[i];
    if (inStr) {
      out += ch;
      if (ch === '\\' && i + 1 < noBom.length) {
        out += noBom[++i];
      } else if (ch === '"') {
        inStr = false;
      }
    } else if (ch === '"') {
      inStr = true;
      out += ch;
    } else if (ch === '/' && noBom[i + 1] === '/') {
      while (i < noBom.length && noBom[i] !== '\n') i++;
      out += '\n';
    } else if (ch === '/' && noBom[i + 1] === '*') {
      i += 2;
      while (i + 1 < noBom.length && !(noBom[i] === '*' && noBom[i + 1] === '/')) i++;
      i++;
    } else {
      out += ch;
    }
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

function loadJsonFileSafe<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(stripJsonc(raw)) as T;
  } catch (err) {
    log('WARN', 'toolchain', 'Failed to parse JSON config file', {
      path: filePath,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

function loadEnvConfig(): EnvConfigFile {
  return loadJsonFileSafe<EnvConfigFile>(getEnvConfigPath()) ?? {};
}

function expandHome(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  let p = raw.trim();
  if (!p || p.toUpperCase() === 'PATH') return '';
  p = p.replace(/\$\{env:HOME\}|\$\{userHome\}/g, os.homedir());
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) {
    return path.join(os.homedir(), p.slice(2));
  }
  return p;
}

function resolveZephyrBaseDir(raw?: string | null): string | null {
  const dir = expandHome(raw);
  if (!dir) return null;
  try {
    if (fs.existsSync(path.join(dir, 'CMakeLists.txt'))) {
      return dir;
    }
    const nested = path.join(dir, 'zephyr');
    if (fs.existsSync(path.join(nested, 'CMakeLists.txt'))) {
      return nested;
    }
  } catch {
    // ignore unreadable path
  }
  return null;
}

function getVsCodeSettingsPaths(): string[] {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming');
    return [
      path.join(process.cwd(), '.vscode', 'settings.json'),
      path.join(appData, 'Code', 'User', 'settings.json'),
      path.join(appData, 'Code - Insiders', 'User', 'settings.json'),
      path.join(appData, 'VSCodium', 'User', 'settings.json'),
    ];
  }
  if (process.platform === 'darwin') {
    return [
      path.join(process.cwd(), '.vscode', 'settings.json'),
      path.join(home, 'Library', 'Application Support', 'Code', 'User', 'settings.json'),
      path.join(home, 'Library', 'Application Support', 'Code - Insiders', 'User', 'settings.json'),
      path.join(home, 'Library', 'Application Support', 'VSCodium', 'User', 'settings.json'),
    ];
  }
  return [
    path.join(process.cwd(), '.vscode', 'settings.json'),
    path.join(home, '.config', 'Code', 'User', 'settings.json'),
    path.join(home, '.config', 'Code - Insiders', 'User', 'settings.json'),
    path.join(home, '.config', 'VSCodium', 'User', 'settings.json'),
    path.join(home, '.vscode-server', 'data', 'Machine', 'settings.json'),
  ];
}

function getDefaultNcsRoots(extraRoots: string[]): string[] {
  const isWin = process.platform === 'win32';
  const home = os.homedir();
  const base = isWin
    ? ['C:\\ncs', path.join(home, 'ncs')]
    : process.platform === 'darwin'
    ? ['/opt/nordic/ncs', path.join(home, 'ncs'), '/opt/ncs']
    : [path.join(home, 'ncs'), '/opt/nordic/ncs', '/opt/ncs', '/usr/local/ncs'];

  const all = [...extraRoots.map(expandHome).filter(Boolean), ...base];
  if (isWin) {
    // Probe common secondary Windows drives (D:..Z:) where NCS may be installed
    for (const letter of 'DEFGHIJKLMNOPQRSTUVWXYZ') {
      const cand = `${letter}:\\ncs`;
      try {
        if (fs.existsSync(cand)) all.push(cand);
      } catch {
        // ignore unmounted drive
      }
    }
  }
  return Array.from(new Set(all));
}

function listOrderedBundleDirs(tcRoot: string): string[] {
  const ordered: string[] = [];
  const manifestPath = path.join(tcRoot, 'toolchains.json');
  if (fs.existsSync(manifestPath)) {
    const raw = loadJsonFileSafe<unknown>(manifestPath);
    const registries = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : [];
    const defaults: string[] = [];
    const others: string[] = [];
    for (const reg of registries) {
      if (!reg || typeof reg !== 'object') continue;
      const r = reg as {
        default_toolchain?: { ncs_version?: string };
        toolchains?: Array<{ identifier?: { bundle_id?: string }; ncs_versions?: string[] }>;
      };
      const defVer = r.default_toolchain?.ncs_version;
      for (const tc of r.toolchains ?? []) {
        const bid = tc?.identifier?.bundle_id;
        if (!bid) continue;
        const full = path.join(tcRoot, bid);
        if (fs.existsSync(full)) {
          if (defVer && Array.isArray(tc.ncs_versions) && tc.ncs_versions.includes(defVer)) {
            defaults.push(full);
          } else {
            others.push(full);
          }
        }
      }
    }
    ordered.push(...defaults, ...others);
  }
  try {
    for (const entry of fs.readdirSync(tcRoot, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        ordered.push(path.join(tcRoot, entry.name));
      }
    }
  } catch {
    // ignore unreadable dir
  }
  return Array.from(new Set(ordered));
}

function getBundleBinSubdirs(isWin: boolean): string[] {
  return isWin
    ? ['opt\\bin\\Scripts', 'opt\\bin', 'git\\cmd', 'git\\bin', 'mingw64\\bin', 'usr\\local\\bin', 'usr\\bin', 'cmake\\bin', 'ninja\\bin', 'python']
    : ['usr/local/bin', 'opt/bin', 'opt/bin/Scripts', 'usr/bin', 'bin'];
}

function compareSemverDesc(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.replace(/^v/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return b.localeCompare(a);
}

interface DiscoveredCandidates {
  west: string[];
  cmake: string[];
  ninja: string[];
  dtc: string[];
  python: string[];
  gcc: string[];
  git: string[];
  zephyrBases: string[];
  sdkDirs: string[];
  bundleDirs: string[];
}

function discoverNcsAndVsCodeCandidates(cfg: EnvConfigFile): DiscoveredCandidates {
  const isWin = process.platform === 'win32';
  const exe = (n: string) => (isWin ? `${n}.exe` : n);
  const out: DiscoveredCandidates = {
    west: [],
    cmake: [],
    ninja: [],
    dtc: [],
    python: [],
    gcc: [],
    git: [],
    zephyrBases: [],
    sdkDirs: [],
    bundleDirs: [],
  };

  const vsExtraRoots: string[] = [];
  for (const sf of getVsCodeSettingsPaths()) {
    const settings = loadJsonFileSafe<Record<string, unknown>>(sf);
    if (!settings) continue;
    for (const key of ['nrf-connect.topdir', 'nrf-connect.toolchain.path', 'nrf-connect.sdkManager.home']) {
      const val = settings[key];
      if (typeof val === 'string') {
        const expanded = expandHome(val);
        if (expanded) vsExtraRoots.push(expanded);
      }
    }
  }

  const pushBundle = (tc: string) => {
    if (!tc || !fs.existsSync(tc)) return;
    out.bundleDirs.push(tc);
    for (const sd of getBundleBinSubdirs(isWin)) {
      const dir = path.join(tc, sd);
      if (!fs.existsSync(dir)) continue;
      out.west.push(path.join(dir, exe('west')));
      out.cmake.push(path.join(dir, exe('cmake')));
      out.ninja.push(path.join(dir, exe('ninja')));
      out.dtc.push(path.join(dir, exe('dtc')));
      out.python.push(path.join(dir, exe(isWin ? 'python' : 'python3')));
      if (!isWin) out.python.push(path.join(dir, 'python'));
      out.git.push(path.join(dir, exe('git')));
    }
    const sdkCandidates = [path.join(tc, 'opt', 'zephyr-sdk'), path.join(tc, 'zephyr-sdk')];
    for (const parent of [path.join(tc, 'opt'), tc]) {
      try {
        if (fs.existsSync(parent)) {
          for (const entry of fs.readdirSync(parent, { withFileTypes: true })) {
            if (entry.isDirectory() && entry.name.startsWith('zephyr-sdk-')) {
              sdkCandidates.push(path.join(parent, entry.name));
            }
          }
        }
      } catch {
        // ignore unreadable dir
      }
    }
    for (const sdk of sdkCandidates) {
      const gcc = path.join(sdk, 'arm-zephyr-eabi', 'bin', exe('arm-zephyr-eabi-gcc'));
      if (fs.existsSync(gcc)) {
        out.sdkDirs.push(sdk);
        out.gcc.push(gcc);
      }
    }
    const directGcc = path.join(tc, 'arm-zephyr-eabi', 'bin', exe('arm-zephyr-eabi-gcc'));
    if (fs.existsSync(directGcc)) out.gcc.push(directGcc);
  };

  if (cfg.toolchainBundleDir) pushBundle(expandHome(cfg.toolchainBundleDir));

  const ncsRoots = getDefaultNcsRoots(vsExtraRoots);
  for (const root of ncsRoots) {
    if (!fs.existsSync(root)) continue;

    // Direct ZEPHYR_BASE or NCS topdir (e.g. ~/ncs/v2.7.0)
    const zb = resolveZephyrBaseDir(root);
    if (zb) out.zephyrBases.push(zb);

    // Direct bundle dir (e.g. nrf-connect.toolchain.path)
    if (fs.existsSync(path.join(root, 'opt')) || fs.existsSync(path.join(root, 'usr', 'local', 'bin'))) {
      pushBundle(root);
    }

    // toolchains/ subdir with toolchains.json
    const tcRoot = fs.existsSync(path.join(root, 'toolchains')) ? path.join(root, 'toolchains') : root;
    if (tcRoot !== root || path.basename(root) === 'toolchains') {
      for (const b of listOrderedBundleDirs(tcRoot)) {
        pushBundle(b);
      }
    }

    // Versioned SDK folders (v3.x / v2.x sorted newest first)
    try {
      const versioned = fs
        .readdirSync(root, { withFileTypes: true })
        .filter((e) => e.isDirectory() && /^v\d+/.test(e.name))
        .map((e) => e.name)
        .sort(compareSemverDesc);
      for (const name of versioned) {
        const vzb = resolveZephyrBaseDir(path.join(root, name));
        if (vzb) out.zephyrBases.push(vzb);
      }
    } catch {
      // ignore unreadable dir
    }
  }

  // Standalone Zephyr workspace & SDKs
  const standaloneWs = path.join(os.homedir(), 'zephyrproject', 'zephyr');
  const wsZb = resolveZephyrBaseDir(standaloneWs);
  if (wsZb) out.zephyrBases.push(wsZb);

  const sdkParents = isWin ? [os.homedir(), 'C:\\', 'C:\\Program Files'] : [os.homedir(), '/opt', '/usr/local'];
  for (const parent of sdkParents) {
    try {
      if (!fs.existsSync(parent)) continue;
      for (const entry of fs.readdirSync(parent, { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name.startsWith('zephyr-sdk-')) {
          const sdk = path.join(parent, entry.name);
          const gcc = path.join(sdk, 'arm-zephyr-eabi', 'bin', exe('arm-zephyr-eabi-gcc'));
          if (fs.existsSync(gcc)) {
            out.sdkDirs.push(sdk);
            out.gcc.push(gcc);
          }
        }
      }
    } catch {
      // ignore
    }
  }

  // venv / ~/.local/bin west
  out.west.push(
    isWin
      ? path.join(os.homedir(), 'zephyrproject', '.venv', 'Scripts', 'west.exe')
      : path.join(os.homedir(), 'zephyrproject', '.venv', 'bin', 'west')
  );
  if (!isWin) {
    out.west.push(path.join(os.homedir(), '.local', 'bin', 'west'));
  }

  // Deduplicate keeping priority order
  return {
    west: Array.from(new Set(out.west)),
    cmake: Array.from(new Set(out.cmake)),
    ninja: Array.from(new Set(out.ninja)),
    dtc: Array.from(new Set(out.dtc)),
    python: Array.from(new Set(out.python)),
    gcc: Array.from(new Set(out.gcc)),
    git: Array.from(new Set(out.git)),
    zephyrBases: Array.from(new Set(out.zephyrBases)),
    sdkDirs: Array.from(new Set(out.sdkDirs)),
    bundleDirs: Array.from(new Set(out.bundleDirs)),
  };
}

function inferNcsBundleDir(candidatePath?: string | null): string | null {
  if (!candidatePath) return null;
  const normalized = candidatePath.replace(/\\/g, '/');
  const m = normalized.match(/^(.*?)\/(?:opt\/(?:bin|zephyr-sdk)|usr\/(?:local\/)?bin|mingw64\/bin|git\/(?:cmd|bin))(?:\/|$)/i);
  if (m?.[1]) {
    const root = process.platform === 'win32' ? m[1].replace(/\//g, '\\') : m[1];
    if (
      fs.existsSync(path.join(root, 'opt', 'bin')) ||
      fs.existsSync(path.join(root, 'usr', 'local', 'bin'))
    ) {
      return root;
    }
  }
  return null;
}

function buildBundleEnv(
  bundleDir: string | null | undefined,
  cfg?: EnvConfigFile,
  extraPathDirs: string[] = []
): NodeJS.ProcessEnv {
  const isWin = process.platform === 'win32';
  const env: NodeJS.ProcessEnv = { ...process.env };
  const pathDirs = [...extraPathDirs];

  if (bundleDir && fs.existsSync(bundleDir)) {
    for (const sd of getBundleBinSubdirs(isWin)) {
      const dir = path.join(bundleDir, sd);
      if (fs.existsSync(dir)) pathDirs.push(dir);
    }
    const sdkGccBin = path.join(bundleDir, 'opt', 'zephyr-sdk', 'arm-zephyr-eabi', 'bin');
    if (fs.existsSync(sdkGccBin)) pathDirs.push(sdkGccBin);

    const optBin = path.join(bundleDir, 'opt', 'bin');
    const pyExe = path.join(optBin, isWin ? 'python.exe' : 'python3');
    if (fs.existsSync(pyExe) || fs.existsSync(path.join(optBin, 'python'))) {
      env.PYTHONHOME = optBin;
    }

    const pyPaths: string[] = [];
    for (const rel of isWin ? ['opt\\bin\\Lib', 'opt\\bin\\Lib\\site-packages'] : ['opt/bin/Lib', 'opt/bin/Lib/site-packages']) {
      const d = path.join(bundleDir, rel);
      if (fs.existsSync(d)) pyPaths.push(d);
    }
    if (!isWin) {
      for (const libParent of [path.join(bundleDir, 'usr', 'local', 'lib'), path.join(bundleDir, 'usr', 'lib')]) {
        try {
          if (!fs.existsSync(libParent)) continue;
          for (const entry of fs.readdirSync(libParent, { withFileTypes: true })) {
            if (entry.isDirectory() && entry.name.startsWith('python')) {
              for (const sub of ['site-packages', 'dist-packages']) {
                const sp = path.join(libParent, entry.name, sub);
                if (fs.existsSync(sp)) pyPaths.push(sp);
              }
            }
          }
        } catch {
          // ignore unreadable lib dir
        }
      }
    }
    if (pyPaths.length > 0) {
      const prevPyPath = env.PYTHONPATH ? [env.PYTHONPATH] : [];
      env.PYTHONPATH = Array.from(new Set([...pyPaths, ...prevPyPath])).join(path.delimiter);
    }
  }

  if (cfg?.pythonHome && !env.PYTHONHOME && fs.existsSync(expandHome(cfg.pythonHome))) {
    env.PYTHONHOME = expandHome(cfg.pythonHome);
  }
  if (cfg?.pythonPathEnv && !env.PYTHONPATH) {
    env.PYTHONPATH = cfg.pythonPathEnv;
  }

  const existingPath = process.env.PATH ?? process.env.Path ?? '';
  const mergedPath = Array.from(new Set([...pathDirs, ...existingPath.split(path.delimiter).filter(Boolean)])).join(path.delimiter);
  env.PATH = mergedPath;
  if (isWin) env.Path = mergedPath;
  return env;
}

let cachedReadyStatus: { value: ToolchainStatusResponse; expiresAt: number } | null = null;
const READY_CACHE_TTL_MS = 30_000;

async function probeBinary(
  name: string,
  candidates: string[],
  versionArgs: string[],
  required: boolean,
  requirePython3 = false
): Promise<ToolchainToolStatus> {
  const seen = new Set<string>();
  const timeoutMs = name === 'west' ? 10_000 : 6_000;
  for (const raw of candidates) {
    const bin = raw.trim();
    if (!bin || seen.has(bin)) continue;
    seen.add(bin);
    // Reject Microsoft Store zero-byte Python stub on Windows
    if (requirePython3 && /\\Microsoft\\WindowsApps\\python/i.test(bin)) continue;
    // If candidate is an absolute path, skip straight if missing (avoids spawning ENOENT)
    if (path.isAbsolute(bin) && !fs.existsSync(bin)) continue;
    const bundleDir = inferNcsBundleDir(bin);
    const maxAttempts = name === 'west' ? 2 : 1;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const { stdout, stderr } = await execFileAsync(bin, versionArgs, {
          timeout: timeoutMs,
          windowsHide: true,
          env: bundleDir ? buildBundleEnv(bundleDir) : process.env,
        });
        const text = (stdout || stderr || '').trim().split(/\r?\n/)[0]?.slice(0, 80) ?? '';
        if (requirePython3 && !/Python 3/i.test(text)) break;
        return { name, found: true, path: bin, version: text, required };
      } catch (err) {
        const e = err as { code?: string | number; killed?: boolean; signal?: string; stderr?: string; stdout?: string; message?: string };
        // Expected when probing candidate paths / PATH entries for uninstalled tools
        if (e.code === 'ENOENT') break;
        const timedOut = e.killed === true || e.code === 'ETIMEDOUT' || e.signal === 'SIGTERM';
        if (timedOut && attempt < maxAttempts) {
          log('WARN', 'toolchain', 'Tool probe timed out — retrying once', { name, bin, timeoutMs });
          continue;
        }
        const detail = (e.stderr || e.stdout || e.message || '').trim().split(/\r?\n/).pop()?.slice(0, 140);
        log(timedOut ? 'WARN' : 'DEBUG', 'toolchain', timedOut ? 'Tool probe timed out' : 'Tool probe candidate exited non-zero', {
          name,
          bin,
          bundleDir,
          timeoutMs,
          detail,
        });
        break;
      }
    }
  }
  return { name, found: false, required };
}

export async function inspectToolchain(options?: { refresh?: boolean }): Promise<ToolchainStatusResponse> {
  if (!options?.refresh && cachedReadyStatus && Date.now() < cachedReadyStatus.expiresAt) {
    return cachedReadyStatus.value;
  }

  const cfg = loadEnvConfig();
  const isWin = process.platform === 'win32';
  const discovered = discoverNcsAndVsCodeCandidates(cfg);

  const zephyrBase =
    resolveZephyrBaseDir(process.env.ZEPHYR_BASE) ??
    resolveZephyrBaseDir(cfg.zephyrBase) ??
    discovered.zephyrBases[0] ??
    null;

  const envSdk = expandHome(process.env.ZEPHYR_SDK_INSTALL_DIR);
  const cfgSdk = expandHome(cfg.zephyrSdkDir);
  const zephyrSdkDir =
    (envSdk && fs.existsSync(envSdk) ? envSdk : null) ??
    (cfgSdk && fs.existsSync(cfgSdk) ? cfgSdk : null) ??
    discovered.sdkDirs[0] ??
    null;

  const gccSdkCandidate = zephyrSdkDir
    ? path.join(zephyrSdkDir, 'arm-zephyr-eabi', 'bin', isWin ? 'arm-zephyr-eabi-gcc.exe' : 'arm-zephyr-eabi-gcc')
    : '';

  const tools = await Promise.all([
    probeBinary('west', [expandHome(cfg.westPath), ...discovered.west, isWin ? 'west.exe' : 'west'], ['--version'], true),
    probeBinary('cmake', [expandHome(cfg.cmakePath), ...discovered.cmake, isWin ? 'cmake.exe' : 'cmake'], ['--version'], true),
    probeBinary('ninja', [expandHome(cfg.ninjaPath), ...discovered.ninja, isWin ? 'ninja.exe' : 'ninja'], ['--version'], true),
    probeBinary('dtc', [expandHome(cfg.dtcPath), ...discovered.dtc, isWin ? 'dtc.exe' : 'dtc'], ['--version'], true),
    probeBinary(
      isWin ? 'python' : 'python3',
      [expandHome(cfg.pythonPath), ...discovered.python, isWin ? 'python.exe' : 'python3', 'python'],
      ['--version'],
      true,
      true
    ),
    probeBinary(
      'arm-zephyr-eabi-gcc',
      [expandHome(cfg.gccPath), gccSdkCandidate, ...discovered.gcc, isWin ? 'arm-zephyr-eabi-gcc.exe' : 'arm-zephyr-eabi-gcc'],
      ['--version'],
      true
    ),
    probeBinary('git', [expandHome(cfg.gitPath), ...discovered.git, isWin ? 'git.exe' : 'git'], ['--version'], false),
  ]);

  const missingRequired = tools.filter((t) => t.required && !t.found).map((t) => t.name);
  if (!zephyrBase) {
    missingRequired.push('ZEPHYR_BASE');
  }

  log('INFO', 'toolchain', 'Inspected host Zephyr / nRF Connect SDK toolchain', {
    platform: `${process.platform}-${process.arch}`,
    ready: missingRequired.length === 0,
    zephyrBase,
    zephyrSdkDir,
    bundlesScanned: discovered.bundleDirs.length,
    missingRequired,
  });

  const status: ToolchainStatusResponse = {
    ready: missingRequired.length === 0,
    platform: `${process.platform}-${process.arch}`,
    zephyrBase,
    zephyrSdkDir,
    envConfigPath: getEnvConfigPath(),
    tools,
    missingRequired,
    checkedAt: new Date().toISOString(),
  };

  if (status.ready) {
    cachedReadyStatus = { value: status, expiresAt: Date.now() + READY_CACHE_TTL_MS };
  } else {
    cachedReadyStatus = null;
  }

  return status;
}

/**
 * Safely executes real `west build` using spawn (NO shell interpolation)
 * inside a confined workspace build directory, injecting discovered NCS
 * toolchain bin directories into PATH so CMake/Ninja/DTC/GCC match 1:1.
 */
export type SupportedBoardTarget = 'nrf52840dk/nrf52840' | 'nice_nano@2.0.0/nrf52840';

export function normalizeBoardTarget(raw?: string | null): SupportedBoardTarget {
  if (raw === 'nice_nano@2.0.0/nrf52840' || raw === 'nice_nano_v2') {
    return 'nice_nano@2.0.0/nrf52840';
  }
  return 'nrf52840dk/nrf52840';
}

export async function runRealWestBuild(
  projectId: string,
  buildDir: string,
  pristine: boolean,
  toolchain: ToolchainStatusResponse,
  boardTarget?: string,
  options?: { onLog?: (line: string) => void; signal?: AbortSignal }
): Promise<{
  success: boolean;
  cancelled?: boolean;
  durationMs: number;
  logs: string[];
  errors: string[];
  artifactPath: string | null;
  uf2Path: string | null;
  flashBytes: number | null;
  sramBytes: number | null;
}> {
  if (activeBuilds.has(projectId)) {
    return {
      success: false,
      durationMs: 0,
      logs: ['[warn] A build is already running for this project. Cancel it first or wait for completion.'],
      errors: ['Build already in progress'],
      artifactPath: null,
      uf2Path: null,
      flashBytes: null,
      sramBytes: null,
    };
  }

  const westTool = toolchain.tools.find((t) => t.name === 'west' && t.found);
  const westBin = westTool?.path ?? 'west';
  const startMs = Date.now();
  const target = normalizeBoardTarget(boardTarget);

  const args = [
    'build',
    '-p',
    pristine ? 'always' : 'auto',
    '-b',
    target,
    '-d',
    path.join(buildDir, 'build'),
    buildDir,
    '--',
    '-DDTC_OVERLAY_FILE=boards/nrf52840_promicro.overlay',
  ];

  // Prepend detected tool directories and inject scoped NCS Python env (PYTHONHOME/PYTHONPATH) when running from a Nordic bundle
  const cfg = loadEnvConfig();
  const extraPathDirs: string[] = [];
  for (const t of toolchain.tools) {
    if (t.found && t.path && path.isAbsolute(t.path)) {
      const dir = path.dirname(t.path);
      if (fs.existsSync(dir)) extraPathDirs.push(dir);
    }
  }
  const bundleDir =
    inferNcsBundleDir(westBin) ??
    inferNcsBundleDir(toolchain.zephyrSdkDir) ??
    (cfg.toolchainBundleDir && fs.existsSync(expandHome(cfg.toolchainBundleDir)) ? expandHome(cfg.toolchainBundleDir) : null);

  const env: NodeJS.ProcessEnv = {
    ...buildBundleEnv(bundleDir, bundleDir ? cfg : undefined, extraPathDirs),
    ...(toolchain.zephyrBase ? { ZEPHYR_BASE: toolchain.zephyrBase } : {}),
    ...(toolchain.zephyrSdkDir ? { ZEPHYR_SDK_INSTALL_DIR: toolchain.zephyrSdkDir } : {}),
  };

  log('INFO', 'west-build', 'Starting streaming west build', {
    projectId,
    boardTarget: target,
    pristine,
    westBin,
    bundleDir,
    pythonHome: env.PYTHONHOME ?? null,
    zephyrBase: toolchain.zephyrBase,
    zephyrSdkDir: toolchain.zephyrSdkDir,
    args,
  });

  return new Promise((resolve) => {
    const logs: string[] = [];
    let settled = false;
    let timedOut = false;
    let stdoutRemainder = '';
    let stderrRemainder = '';

    const pushLine = (raw: string) => {
      const line = raw.trimEnd();
      if (!line) return;
      if (logs.length < 4000) logs.push(line);
      options?.onLog?.(line);
    };

    const proc = spawn(westBin, args, {
      cwd: buildDir,
      env,
      windowsHide: true,
      detached: process.platform !== 'win32',
    });

    const entry = { proc, cancelled: false, startedAt: startMs };
    activeBuilds.set(projectId, entry);

    const onAbort = () => {
      cancelActiveBuild(projectId);
    };
    if (options?.signal) {
      if (options.signal.aborted) {
        onAbort();
      } else {
        options.signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    const timeoutSec = Math.round(WEST_BUILD_TIMEOUT_MS / 1000);
    const timer = setTimeout(() => {
      timedOut = true;
      pushLine(`[error] west build timed out after ${timeoutSec}s — terminating process tree.`);
      cancelActiveBuild(projectId);
    }, WEST_BUILD_TIMEOUT_MS);
    timer.unref();

    const finish = (code: number | null, errMessage?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options?.signal?.removeEventListener('abort', onAbort);
      activeBuilds.delete(projectId);

      if (stdoutRemainder) pushLine(stdoutRemainder);
      if (stderrRemainder) pushLine(stderrRemainder);

      const durationMs = Date.now() - startMs;
      const appName = path.basename(buildDir);
      const outRoot = path.join(buildDir, 'build');
      const mergedHexPath = path.join(outRoot, 'merged.hex');
      const hexCandidates = [
        mergedHexPath,
        path.join(outRoot, 'zephyr', 'zephyr.hex'),
        path.join(outRoot, appName, 'zephyr', 'zephyr.hex'),
      ];
      const elfCandidates = [
        path.join(outRoot, 'zephyr', 'zephyr.elf'),
        path.join(outRoot, appName, 'zephyr', 'zephyr.elf'),
      ];
      const uf2Candidates = [
        path.join(outRoot, 'zephyr', 'zephyr.uf2'),
        path.join(outRoot, appName, 'zephyr', 'zephyr.uf2'),
      ];
      const artifact =
        hexCandidates.find((p) => fs.existsSync(p)) ??
        elfCandidates.find((p) => fs.existsSync(p)) ??
        null;
      const uf2Path = uf2Candidates.find((p) => fs.existsSync(p)) ?? null;

      let flashBytes: number | null = null;
      let sramBytes: number | null = null;
      for (const line of logs) {
        const fMatch = line.match(/FLASH:\s+(\d+)\s*B/i);
        const rMatch = line.match(/RAM:\s+(\d+)\s*B/i);
        if (fMatch) flashBytes = Number(fMatch[1]);
        if (rMatch) sramBytes = Number(rMatch[1]);
      }

      if (entry.cancelled) {
        log('WARN', 'west-build', timedOut ? 'west build timed out' : 'west build cancelled by user', {
          projectId,
          durationMs,
        });
        resolve({
          success: false,
          cancelled: !timedOut,
          durationMs,
          logs: logs.length > 0 ? logs : [timedOut ? 'west build timed out' : 'west build cancelled'],
          errors: [timedOut ? `west build timed out after ${timeoutSec}s` : 'Build cancelled by user'],
          artifactPath: null,
          uf2Path: null,
          flashBytes: null,
          sramBytes: null,
        });
        return;
      }

      if (code === 0) {
        const summaryParts = [`${(durationMs / 1000).toFixed(1)}s`];
        if (flashBytes !== null) summaryParts.push(`FLASH ${flashBytes.toLocaleString()} B`);
        if (sramBytes !== null) summaryParts.push(`RAM ${sramBytes.toLocaleString()} B`);
        if (artifact) summaryParts.push(path.basename(artifact));
        pushLine(`[ok] Build SUCCESS (${summaryParts.join(' · ')})`);
        log('INFO', 'west-build', 'west build succeeded', { projectId, durationMs, flashBytes, sramBytes, uf2: Boolean(uf2Path), artifact });
        resolve({
          success: true,
          durationMs,
          logs,
          errors: [],
          artifactPath: artifact,
          uf2Path,
          flashBytes,
          sramBytes,
        });
      } else {
        const msg = errMessage ?? `west build exited with code ${code ?? 'unknown'}`;
        pushLine(`[error] Build FAILED — ${msg}`);
        log('ERROR', 'west-build', 'west build failed', { projectId, durationMs, code, error: msg });
        resolve({
          success: false,
          durationMs,
          logs: logs.length > 0 ? logs : [msg],
          errors: [msg],
          artifactPath: null,
          uf2Path: null,
          flashBytes: null,
          sramBytes: null,
        });
      }
    };

    proc.stdout?.on('data', (chunk: Buffer) => {
      const text = stdoutRemainder + chunk.toString('utf-8');
      const parts = text.split(/\r?\n/);
      stdoutRemainder = parts.pop() ?? '';
      for (const p of parts) pushLine(p);
    });

    proc.stderr?.on('data', (chunk: Buffer) => {
      const text = stderrRemainder + chunk.toString('utf-8');
      const parts = text.split(/\r?\n/);
      stderrRemainder = parts.pop() ?? '';
      for (const p of parts) pushLine(p);
    });

    proc.on('error', (err) => {
      pushLine(`[error] Failed to spawn west: ${err.message}`);
      finish(null, err.message);
    });

    proc.on('close', (code) => {
      finish(code);
    });
  });
}
