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
    entry.proc.kill('SIGTERM');
    setTimeout(() => {
      if (entry.proc.exitCode === null && entry.proc.signalCode === null) {
        try {
          entry.proc.kill('SIGKILL');
        } catch {
          // Process already exited
        }
      }
    }, 2500).unref();
  } catch (err) {
    log('WARN', 'west-build', 'Failed to send SIGTERM to build process', {
      projectId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
  return { cancelled: true, message: 'Build cancellation requested.' };
}

export interface EnvConfigFile {
  zephyrBase?: string;
  zephyrSdkDir?: string;
  westPath?: string;
  cmakePath?: string;
  ninjaPath?: string;
  dtcPath?: string;
  pythonPath?: string;
  gccPath?: string;
}

export function getEnvConfigPath(): string {
  return path.join(os.homedir(), '.zephyr-creator-studio', 'env.json');
}

function loadEnvConfig(): EnvConfigFile {
  const cfgPath = getEnvConfigPath();
  try {
    if (fs.existsSync(cfgPath)) {
      const raw = fs.readFileSync(cfgPath, 'utf-8');
      return JSON.parse(raw) as EnvConfigFile;
    }
  } catch (err) {
    log('WARN', 'toolchain', 'Failed to parse env.json config', {
      path: cfgPath,
      error: err instanceof Error ? err.message : String(err),
    });
  }
  return {};
}

async function probeBinary(
  name: string,
  candidates: string[],
  versionArgs: string[],
  required: boolean
): Promise<ToolchainToolStatus> {
  for (const bin of candidates) {
    if (!bin) continue;
    try {
      const { stdout, stderr } = await execFileAsync(bin, versionArgs, {
        timeout: 2500,
        windowsHide: true,
      });
      const text = (stdout || stderr || '').trim().split('\n')[0]?.slice(0, 80) ?? '';
      return { name, found: true, path: bin, version: text, required };
    } catch {
      // Try next candidate
    }
  }
  return { name, found: false, required };
}

export async function inspectToolchain(): Promise<ToolchainStatusResponse> {
  const cfg = loadEnvConfig();
  const isWin = process.platform === 'win32';
  const zephyrBase = process.env.ZEPHYR_BASE ?? cfg.zephyrBase ?? null;
  const zephyrSdkDir = process.env.ZEPHYR_SDK_INSTALL_DIR ?? cfg.zephyrSdkDir ?? null;

  const gccSdkCandidate = zephyrSdkDir
    ? path.join(zephyrSdkDir, 'arm-zephyr-eabi', 'bin', isWin ? 'arm-zephyr-eabi-gcc.exe' : 'arm-zephyr-eabi-gcc')
    : '';

  const ncsToolCandidates = (() => {
    const roots = isWin
      ? ['C:\\ncs\\toolchains', path.join(os.homedir(), 'ncs', 'toolchains')]
      : ['/opt/nordic/ncs/toolchains', path.join(os.homedir(), 'ncs', 'toolchains')];
    const bins: { west: string[]; cmake: string[]; ninja: string[]; dtc: string[]; python: string[]; gcc: string[] } = {
      west: [],
      cmake: [],
      ninja: [],
      dtc: [],
      python: [],
      gcc: [],
    };
    for (const r of roots) {
      if (!fs.existsSync(r)) continue;
      try {
        for (const entry of fs.readdirSync(r, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const tc = path.join(r, entry.name);
          const optBin = isWin ? path.join(tc, 'opt', 'bin') : path.join(tc, 'usr', 'bin');
          const optScripts = isWin ? path.join(tc, 'opt', 'bin', 'Scripts') : path.join(tc, 'usr', 'local', 'bin');
          bins.west.push(path.join(optScripts, isWin ? 'west.exe' : 'west'));
          bins.cmake.push(path.join(optBin, isWin ? 'cmake.exe' : 'cmake'));
          bins.ninja.push(path.join(optBin, isWin ? 'ninja.exe' : 'ninja'));
          bins.dtc.push(path.join(optBin, isWin ? 'dtc.exe' : 'dtc'));
          bins.python.push(path.join(optBin, isWin ? 'python.exe' : 'python3'));
          bins.gcc.push(path.join(tc, 'opt', 'zephyr-sdk', 'arm-zephyr-eabi', 'bin', isWin ? 'arm-zephyr-eabi-gcc.exe' : 'arm-zephyr-eabi-gcc'));
        }
      } catch {
        // ignore unreadable dir
      }
    }
    return bins;
  })();

  const tools = await Promise.all([
    probeBinary('west', [cfg.westPath ?? '', ...ncsToolCandidates.west, 'west'], ['--version'], true),
    probeBinary('cmake', [cfg.cmakePath ?? '', ...ncsToolCandidates.cmake, 'cmake'], ['--version'], true),
    probeBinary('ninja', [cfg.ninjaPath ?? '', ...ncsToolCandidates.ninja, 'ninja'], ['--version'], true),
    probeBinary('dtc', [cfg.dtcPath ?? '', ...ncsToolCandidates.dtc, 'dtc'], ['--version'], true),
    probeBinary(isWin ? 'python' : 'python3', [cfg.pythonPath ?? '', ...ncsToolCandidates.python, isWin ? 'python' : 'python3', 'python'], ['--version'], true),
    probeBinary('arm-zephyr-eabi-gcc', [cfg.gccPath ?? '', gccSdkCandidate, ...ncsToolCandidates.gcc, 'arm-zephyr-eabi-gcc'], ['--version'], true),
    probeBinary('git', ['git'], ['--version'], false),
  ]);

  const missingRequired = tools.filter((t) => t.required && !t.found).map((t) => t.name);
  if (!zephyrBase || !fs.existsSync(zephyrBase)) {
    missingRequired.push('ZEPHYR_BASE');
  }

  return {
    ready: missingRequired.length === 0,
    platform: `${process.platform}-${process.arch}`,
    zephyrBase: zephyrBase && fs.existsSync(zephyrBase) ? zephyrBase : null,
    zephyrSdkDir: zephyrSdkDir && fs.existsSync(zephyrSdkDir) ? zephyrSdkDir : null,
    envConfigPath: getEnvConfigPath(),
    tools,
    missingRequired,
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Safely executes real `west build` using execFile (NO shell interpolation)
 * inside a confined workspace build directory.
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

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...(toolchain.zephyrBase ? { ZEPHYR_BASE: toolchain.zephyrBase } : {}),
    ...(toolchain.zephyrSdkDir ? { ZEPHYR_SDK_INSTALL_DIR: toolchain.zephyrSdkDir } : {}),
  };

  log('INFO', 'west-build', 'Starting streaming west build', { projectId, boardTarget: target, pristine, args });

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

    const timer = setTimeout(() => {
      timedOut = true;
      pushLine('[error] west build timed out after 180s — terminating process.');
      cancelActiveBuild(projectId);
    }, 180_000);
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
      const elfPath = path.join(buildDir, 'build', 'zephyr', 'zephyr.elf');
      const hexPath = path.join(buildDir, 'build', 'zephyr', 'zephyr.hex');
      const uf2PathCandidate = path.join(buildDir, 'build', 'zephyr', 'zephyr.uf2');
      const artifact = fs.existsSync(hexPath) ? hexPath : fs.existsSync(elfPath) ? elfPath : null;
      const uf2Path = fs.existsSync(uf2PathCandidate) ? uf2PathCandidate : null;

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
          errors: [timedOut ? 'west build timed out after 180s' : 'Build cancelled by user'],
          artifactPath: null,
          uf2Path: null,
          flashBytes: null,
          sramBytes: null,
        });
        return;
      }

      if (code === 0) {
        log('INFO', 'west-build', 'west build succeeded', { projectId, durationMs, flashBytes, sramBytes, uf2: Boolean(uf2Path) });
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
