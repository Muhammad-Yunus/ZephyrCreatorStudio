import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { log } from './logger';
import type { ToolchainStatusResponse, ToolchainToolStatus } from '../src/types/schematic';

const execFileAsync = promisify(execFile);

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

  const tools = await Promise.all([
    probeBinary('west', [cfg.westPath ?? '', 'west'], ['--version'], true),
    probeBinary('cmake', [cfg.cmakePath ?? '', 'cmake'], ['--version'], true),
    probeBinary('ninja', [cfg.ninjaPath ?? '', 'ninja'], ['--version'], true),
    probeBinary('dtc', [cfg.dtcPath ?? '', 'dtc'], ['--version'], true),
    probeBinary(isWin ? 'python' : 'python3', [cfg.pythonPath ?? '', isWin ? 'python' : 'python3', 'python'], ['--version'], true),
    probeBinary('arm-zephyr-eabi-gcc', [cfg.gccPath ?? '', gccSdkCandidate, 'arm-zephyr-eabi-gcc'], ['--version'], true),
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
export async function runRealWestBuild(
  projectId: string,
  buildDir: string,
  pristine: boolean,
  toolchain: ToolchainStatusResponse
): Promise<{
  success: boolean;
  durationMs: number;
  logs: string[];
  errors: string[];
  artifactPath: string | null;
  flashBytes: number | null;
  sramBytes: number | null;
}> {
  const westTool = toolchain.tools.find((t) => t.name === 'west' && t.found);
  const westBin = westTool?.path ?? 'west';
  const startMs = Date.now();

  const args = [
    'build',
    '-p',
    pristine ? 'always' : 'auto',
    '-b',
    'nrf52840dk_nrf52840',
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

  log('INFO', 'west-build', 'Starting real west build', { projectId, args });

  try {
    const { stdout, stderr } = await execFileAsync(westBin, args, {
      cwd: buildDir,
      env,
      timeout: 180_000,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    });

    const combined = `${stdout}\n${stderr}`.split(/\r?\n/).filter(Boolean);
    const elfPath = path.join(buildDir, 'build', 'zephyr', 'zephyr.elf');
    const hexPath = path.join(buildDir, 'build', 'zephyr', 'zephyr.hex');
    const artifact = fs.existsSync(hexPath) ? hexPath : fs.existsSync(elfPath) ? elfPath : null;

    let flashBytes: number | null = null;
    let sramBytes: number | null = null;
    for (const line of combined) {
      const fMatch = line.match(/FLASH:\s+(\d+)\s*B/i);
      const rMatch = line.match(/RAM:\s+(\d+)\s*B/i);
      if (fMatch) flashBytes = Number(fMatch[1]);
      if (rMatch) sramBytes = Number(rMatch[1]);
    }

    return {
      success: true,
      durationMs: Date.now() - startMs,
      logs: combined,
      errors: [],
      artifactPath: artifact,
      flashBytes,
      sramBytes,
    };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    const lines = `${e.stdout ?? ''}\n${e.stderr ?? ''}`.split(/\r?\n/).filter(Boolean);
    return {
      success: false,
      durationMs: Date.now() - startMs,
      logs: lines.length > 0 ? lines : [e.message ?? 'west build failed'],
      errors: [e.message ?? 'west build exited with non-zero status'],
      artifactPath: null,
      flashBytes: null,
      sramBytes: null,
    };
  }
}
