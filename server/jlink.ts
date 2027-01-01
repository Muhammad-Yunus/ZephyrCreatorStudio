import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { log } from './logger';
import { resolveProjectDir } from './workspace';
import type {
  JlinkDetectResponse,
  JlinkFlashResponse,
  JlinkProbe,
  JlinkSettings,
  JlinkStatusResponse,
  JlinkTargetResponse,
  JlinkToolInfo,
} from '../src/types/schematic';

const execFileAsync = promisify(execFile);

export const DEFAULT_JLINK_SETTINGS: JlinkSettings = {
  runner: 'auto',
  device: 'nRF52840_xxAA',
  interface: 'SWD',
  speedKhz: 4000,
  serialNumber: '',
  verifyAfterFlash: true,
  resetAfterFlash: true,
};

function getJlinkCandidates(): string[] {
  const isWin = process.platform === 'win32';
  if (isWin) {
    return [
      'JLink.exe',
      'JLinkExe',
      'C:\\Program Files\\SEGGER\\JLink\\JLink.exe',
      'C:\\Program Files (x86)\\SEGGER\\JLink\\JLink.exe',
    ];
  }
  return [
    'JLinkExe',
    '/opt/SEGGER/JLink/JLinkExe',
    '/usr/bin/JLinkExe',
    '/usr/local/bin/JLinkExe',
    '/Applications/SEGGER/JLink/JLinkExe',
  ];
}

function getNrfjprogCandidates(): string[] {
  const isWin = process.platform === 'win32';
  if (isWin) {
    return [
      'nrfjprog.exe',
      'nrfjprog',
      'C:\\Program Files\\Nordic Semiconductor\\nrf-command-line-tools\\bin\\nrfjprog.exe',
    ];
  }
  return ['nrfjprog', '/usr/local/bin/nrfjprog', '/opt/nrf-command-line-tools/bin/nrfjprog'];
}

async function probeTool(
  name: JlinkToolInfo['name'],
  candidates: string[],
  versionArgs: string[]
): Promise<JlinkToolInfo> {
  for (const bin of candidates) {
    try {
      const { stdout, stderr } = await execFileAsync(bin, versionArgs, {
        timeout: 2500,
        windowsHide: true,
      });
      const text = (stdout || stderr || '').trim().split(/\r?\n/)[0]?.slice(0, 90) ?? '';
      return { name, found: true, path: bin, version: text || 'detected' };
    } catch (err) {
      // JLinkExe returns non-zero when invoked with -h/-v on some older versions even if binary exists
      const e = err as { code?: string; stdout?: string; stderr?: string };
      if (e.code !== 'ENOENT' && (e.stdout || e.stderr)) {
        const line = `${e.stdout ?? ''}\n${e.stderr ?? ''}`
          .split(/\r?\n/)
          .find((l) => /SEGGER|J-Link|nrfjprog|West/i.test(l));
        if (line) {
          return { name, found: true, path: bin, version: line.trim().slice(0, 90) };
        }
      }
    }
  }
  return { name, found: false };
}

async function withTempJlinkScript<T>(scriptContent: string, fn: (scriptPath: string) => Promise<T>): Promise<T> {
  const tempPath = path.join(os.tmpdir(), `zcs-jlink-${crypto.randomBytes(6).toString('hex')}.jlink`);
  fs.writeFileSync(tempPath, scriptContent, 'utf-8');
  try {
    return await fn(tempPath);
  } finally {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {
      // Ignore cleanup error on temp script
    }
  }
}

export async function inspectJlinkStatus(settings: JlinkSettings): Promise<JlinkStatusResponse> {
  const [jlinkTool, nrfjprogTool, westTool] = await Promise.all([
    probeTool('JLinkExe', getJlinkCandidates(), ['-?']),
    probeTool('nrfjprog', getNrfjprogCandidates(), ['--version']),
    probeTool('west', ['west'], ['--version']),
  ]);

  let activeRunner: 'jlink' | 'nrfjprog' | null = null;
  if (settings.runner === 'jlink') {
    activeRunner = jlinkTool.found ? 'jlink' : null;
  } else if (settings.runner === 'nrfjprog') {
    activeRunner = nrfjprogTool.found ? 'nrfjprog' : null;
  } else {
    activeRunner = jlinkTool.found ? 'jlink' : nrfjprogTool.found ? 'nrfjprog' : null;
  }

  return {
    available: activeRunner !== null,
    activeRunner,
    tools: [jlinkTool, nrfjprogTool, westTool],
    settings,
    checkedAt: new Date().toISOString(),
  };
}

function sanitizeSerial(serial?: string): string {
  const cleaned = (serial ?? '').trim();
  return /^\d{1,16}$/.test(cleaned) ? cleaned : '';
}

function sanitizeDevice(device?: string): string {
  const cleaned = (device ?? DEFAULT_JLINK_SETTINGS.device).trim();
  return /^[a-zA-Z0-9_-]{3,40}$/.test(cleaned) ? cleaned : DEFAULT_JLINK_SETTINGS.device;
}

function sanitizeSpeed(speedKhz?: number): number {
  const n = Math.round(Number(speedKhz) || DEFAULT_JLINK_SETTINGS.speedKhz);
  return Math.min(50000, Math.max(100, n));
}

export async function detectJlinkProbes(settings: JlinkSettings): Promise<JlinkDetectResponse> {
  const status = await inspectJlinkStatus(settings);
  const checkedAt = new Date().toISOString();
  const jlink = status.tools.find((t) => t.name === 'JLinkExe');
  const nrfjprog = status.tools.find((t) => t.name === 'nrfjprog');

  if (!status.activeRunner) {
    return {
      ok: false,
      toolAvailable: false,
      runner: null,
      probes: [],
      message:
        'Neither SEGGER JLinkExe nor Nordic nrfjprog is installed on this host. Install SEGGER J-Link Software & Documentation Pack locally to detect physical SWD probes.',
      logs: [
        '[jlink] Probing host for JLinkExe and nrfjprog binaries...',
        `[miss]  JLinkExe : ${jlink?.found ? jlink.path : 'not found'}`,
        `[miss]  nrfjprog : ${nrfjprog?.found ? nrfjprog.path : 'not found'}`,
      ],
      checkedAt,
    };
  }

  if (status.activeRunner === 'nrfjprog' && nrfjprog?.path) {
    try {
      const { stdout, stderr } = await execFileAsync(nrfjprog.path, ['--ids'], {
        timeout: 8000,
        windowsHide: true,
      });
      const lines = `${stdout}\n${stderr}`.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const probes: JlinkProbe[] = lines
        .filter((l) => /^\d{6,16}$/.test(l))
        .map((sn) => ({
          serialNumber: sn,
          productName: 'SEGGER J-Link (via nrfjprog)',
          connection: 'USB / SWD',
          source: 'nrfjprog',
        }));
      return {
        ok: probes.length > 0,
        toolAvailable: true,
        runner: 'nrfjprog',
        probes,
        message:
          probes.length > 0
            ? `Detected ${probes.length} J-Link probe(s) via nrfjprog.`
            : 'nrfjprog is installed, but no J-Link USB probes were detected.',
        logs: [`$ ${nrfjprog.path} --ids`, ...lines],
        checkedAt,
      };
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; message?: string };
      return {
        ok: false,
        toolAvailable: true,
        runner: 'nrfjprog',
        probes: [],
        message: e.message ?? 'Failed to query nrfjprog probes.',
        logs: `${e.stdout ?? ''}\n${e.stderr ?? ''}`.split(/\r?\n/).filter(Boolean),
        checkedAt,
      };
    }
  }

  // SEGGER JLinkExe ShowEmuList
  const jlinkBin = jlink!.path!;
  return withTempJlinkScript('ShowEmuList\nq\n', async (scriptPath) => {
    try {
      const { stdout, stderr } = await execFileAsync(
        jlinkBin,
        ['-NoGui', '1', '-ExitOnError', '1', '-CommandFile', scriptPath],
        { timeout: 10000, windowsHide: true }
      );
      const lines = `${stdout}\n${stderr}`.split(/\r?\n/).filter(Boolean);
      const probes: JlinkProbe[] = [];
      for (const line of lines) {
        const m = line.match(/J-Link\[(\d+)\]:\s*Connection:\s*([^,]+),\s*Serial number:\s*(\d+),\s*ProductName:\s*(.+)$/i);
        if (m) {
          probes.push({
            serialNumber: m[3],
            productName: m[4].trim(),
            connection: m[2].trim(),
            source: 'jlink',
          });
        }
      }
      return {
        ok: probes.length > 0,
        toolAvailable: true,
        runner: 'jlink',
        probes,
        message:
          probes.length > 0
            ? `Detected ${probes.length} J-Link SWD probe(s).`
            : 'JLinkExe is installed, but no J-Link probes are currently connected over USB.',
        logs: [`$ ${jlinkBin} -NoGui 1 -CommandFile <ShowEmuList>`, ...lines],
        checkedAt,
      };
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; message?: string };
      const lines = `${e.stdout ?? ''}\n${e.stderr ?? ''}`.split(/\r?\n/).filter(Boolean);
      return {
        ok: false,
        toolAvailable: true,
        runner: 'jlink',
        probes: [],
        message: e.message ?? 'JLinkExe probe scan failed.',
        logs: lines.length > 0 ? lines : [e.message ?? 'Unknown JLinkExe error'],
        checkedAt,
      };
    }
  });
}

function parseHexWord(output: string, addrHex: string): number | null {
  const escaped = addrHex.toLowerCase().replace('0x', '');
  const re = new RegExp(`(?:0x)?${escaped}\\s*=\\s*([0-9A-Fa-f]{8})`);
  const match = output.match(re);
  if (!match) return null;
  return Number.parseInt(match[1], 16) >>> 0;
}

export async function readNrf52840Target(settings: JlinkSettings): Promise<JlinkTargetResponse> {
  const status = await inspectJlinkStatus(settings);
  const checkedAt = new Date().toISOString();
  const device = sanitizeDevice(settings.device);
  const speedKhz = sanitizeSpeed(settings.speedKhz);
  const serial = sanitizeSerial(settings.serialNumber);

  if (!status.activeRunner) {
    return {
      ok: false,
      connected: false,
      isNrf52840: false,
      toolAvailable: false,
      runner: null,
      device,
      interface: 'SWD',
      speedKhz,
      vtrefVolts: null,
      partCode: null,
      variant: null,
      deviceId: null,
      flashKb: null,
      ramKb: null,
      message:
        'Cannot read nRF52840 over SWD because neither JLinkExe nor nrfjprog is installed on this host.',
      logs: [
        '[swd] JLinkExe / nrfjprog not found on host.',
        `[next] Install SEGGER J-Link tools locally and connect SWDIO, SWCLK, GND, and VTref (3.3V) to your nRF52840 Pro Micro.`,
      ],
      checkedAt,
    };
  }

  const jlinkBin = status.tools.find((t) => t.name === 'JLinkExe')?.path;
  const nrfjprogBin = status.tools.find((t) => t.name === 'nrfjprog')?.path;

  if (status.activeRunner === 'nrfjprog' && nrfjprogBin) {
    const args = ['--family', 'NRF52', '--memrd', '0x10000100', '--n', '20', '--clockspeed', String(speedKhz)];
    if (serial) args.push('--snr', serial);
    try {
      const { stdout, stderr } = await execFileAsync(nrfjprogBin, args, {
        timeout: 12000,
        windowsHide: true,
      });
      const text = `${stdout}\n${stderr}`;
      const lines = text.split(/\r?\n/).filter(Boolean);
      const partVal = text.match(/0x10000100:\s*([0-9A-Fa-f]{8})/)?.[1] ?? null;
      const isNrf52840 = partVal !== null && Number.parseInt(partVal, 16) === 0x00052840;
      const partCode = partVal ? `0x${partVal.toUpperCase()}` : null;
      return {
        ok: isNrf52840,
        connected: partVal !== null,
        isNrf52840,
        toolAvailable: true,
        runner: 'nrfjprog',
        device,
        interface: 'SWD',
        speedKhz,
        vtrefVolts: null,
        partCode,
        variant: null,
        deviceId: null,
        flashKb: isNrf52840 ? 1024 : null,
        ramKb: isNrf52840 ? 256 : null,
        message: isNrf52840
          ? 'Verified nRF52840 target (FICR PART = 0x00052840) via nrfjprog SWD.'
          : partCode
          ? `Connected to SWD target, unexpected FICR PART ${partCode} (expected 0x00052840).`
          : 'Could not read nRF52840 FICR registers over SWD.',
        logs: [`$ ${nrfjprogBin} ${args.join(' ')}`, ...lines],
        checkedAt,
      };
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; message?: string };
      const lines = `${e.stdout ?? ''}\n${e.stderr ?? ''}`.split(/\r?\n/).filter(Boolean);
      return {
        ok: false,
        connected: false,
        isNrf52840: false,
        toolAvailable: true,
        runner: 'nrfjprog',
        device,
        interface: 'SWD',
        speedKhz,
        vtrefVolts: null,
        partCode: null,
        variant: null,
        deviceId: null,
        flashKb: null,
        ramKb: null,
        message: e.message ?? 'SWD target read failed via nrfjprog.',
        logs: lines.length > 0 ? lines : [e.message ?? 'Unknown nrfjprog error'],
        checkedAt,
      };
    }
  }

  // SEGGER JLinkExe FICR read script:
  // 0x10000060/64 = DEVICEID[0..1], 0x10000100 = INFO.PART, 0x10000104 = INFO.VARIANT,
  // 0x1000010C = INFO.RAM (KB), 0x10000110 = INFO.FLASH (KB)
  const script = [
    `si SWD`,
    `speed ${speedKhz}`,
    `device ${device}`,
    `connect`,
    `mem32 0x10000060 2`,
    `mem32 0x10000100 5`,
    `q`,
    ``,
  ].join('\n');

  const args = ['-NoGui', '1', '-ExitOnError', '1'];
  if (serial) args.push('-SelectEmuBySN', serial);

  return withTempJlinkScript(script, async (scriptPath) => {
    args.push('-CommandFile', scriptPath);
    try {
      const { stdout, stderr } = await execFileAsync(jlinkBin!, args, {
        timeout: 12000,
        windowsHide: true,
      });
      const text = `${stdout}\n${stderr}`;
      const lines = text.split(/\r?\n/).filter(Boolean);

      const vtrefMatch = text.match(/VTref\s*=\s*([0-9]+(?:\.[0-9]+)?)\s*V/i);
      const vtrefVolts = vtrefMatch ? Number(vtrefMatch[1]) : null;
      const connected = /Cortex-M4 identified|Found SW-DP|Connected to target/i.test(text);

      const devId0 = parseHexWord(text, '10000060');
      const devId1 = parseHexWord(text, '10000064');
      const part = parseHexWord(text, '10000100');
      const variantWord = parseHexWord(text, '10000104');
      const ramWord = parseHexWord(text, '1000010C');
      const flashWord = parseHexWord(text, '10000110');

      const partCode = part !== null ? `0x${part.toString(16).toUpperCase().padStart(8, '0')}` : null;
      const isNrf52840 = part === 0x00052840;
      const variant =
        variantWord !== null
          ? [24, 16, 8, 0]
              .map((s) => String.fromCharCode((variantWord >>> s) & 0xff))
              .join('')
              .replace(/[^\x20-\x7E]/g, '')
          : null;
      const deviceId =
        devId0 !== null && devId1 !== null
          ? `${devId1.toString(16).toUpperCase().padStart(8, '0')}${devId0.toString(16).toUpperCase().padStart(8, '0')}`
          : null;
      const flashKb = flashWord !== null && flashWord > 0 && flashWord <= 4096 ? flashWord : null;
      const ramKb = ramWord !== null && ramWord > 0 && ramWord <= 1024 ? ramWord : null;

      return {
        ok: connected && isNrf52840,
        connected,
        isNrf52840,
        toolAvailable: true,
        runner: 'jlink',
        device,
        interface: 'SWD',
        speedKhz,
        vtrefVolts,
        partCode,
        variant: variant || null,
        deviceId,
        flashKb,
        ramKb,
        message: isNrf52840
          ? `Verified nRF52840 Pro Micro target (PART ${partCode}${variant ? `, ${variant}` : ''}${
              vtrefVolts !== null ? `, VTref ${vtrefVolts.toFixed(2)}V` : ''
            }).`
          : connected
          ? `SWD connected, but FICR PART (${partCode ?? 'unreadable'}) does not match nRF52840 (0x00052840).`
          : 'Failed to connect to target over SWD. Check probe USB, SWDIO/SWCLK/GND wiring, and VTref power.',
        logs: [`$ ${jlinkBin} -NoGui 1 -Device ${device} -If SWD -Speed ${speedKhz}`, ...lines],
        checkedAt,
      };
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; message?: string };
      const lines = `${e.stdout ?? ''}\n${e.stderr ?? ''}`.split(/\r?\n/).filter(Boolean);
      return {
        ok: false,
        connected: false,
        isNrf52840: false,
        toolAvailable: true,
        runner: 'jlink',
        device,
        interface: 'SWD',
        speedKhz,
        vtrefVolts: null,
        partCode: null,
        variant: null,
        deviceId: null,
        flashKb: null,
        ramKb: null,
        message: e.message ?? 'J-Link SWD connection failed.',
        logs: lines.length > 0 ? lines : [e.message ?? 'Unknown JLinkExe error'],
        checkedAt,
      };
    }
  });
}

export function resolveProjectFirmwareArtifact(projectId: string): string | null {
  let projDir = '';
  try {
    projDir = resolveProjectDir(projectId);
  } catch {
    return null;
  }

  const candidates = [
    path.join(projDir, 'build', 'zephyr', 'zephyr.hex'),
    path.join(projDir, 'build', 'zephyr', 'zephyr.elf'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export function resolveProjectUf2Artifact(projectId: string): string | null {
  let projDir = '';
  try {
    projDir = resolveProjectDir(projectId);
  } catch {
    return null;
  }
  const uf2Path = path.join(projDir, 'build', 'zephyr', 'zephyr.uf2');
  return fs.existsSync(uf2Path) ? uf2Path : null;
}

export async function flashViaJlinkSwd(
  projectId: string,
  settings: JlinkSettings,
  options?: { projectUpdatedAt?: string; force?: boolean }
): Promise<JlinkFlashResponse> {
  const startMs = Date.now();
  const checkedAt = new Date().toISOString();
  const device = sanitizeDevice(settings.device);
  const speedKhz = sanitizeSpeed(settings.speedKhz);
  const serial = sanitizeSerial(settings.serialNumber);

  const status = await inspectJlinkStatus(settings);
  const artifactPath = resolveProjectFirmwareArtifact(projectId);
  const snFlag = serial ? ` --snr ${serial}` : '';
  const recommendedCmd =
    status.activeRunner === 'nrfjprog'
      ? `nrfjprog --family NRF52 --program build/zephyr/zephyr.hex --sectorerase${
          settings.verifyAfterFlash ? ' --verify' : ''
        }${settings.resetAfterFlash ? ' --reset' : ''} --clockspeed ${speedKhz}${snFlag}`
      : `west flash --runner jlink --device ${device} --speed ${speedKhz}${
          serial ? ` --dev-id ${serial}` : ''
        }`;

  if (!status.activeRunner) {
    return {
      ok: false,
      flashed: false,
      toolAvailable: false,
      artifactExists: artifactPath !== null,
      artifactPath,
      runner: null,
      command: recommendedCmd,
      durationMs: Date.now() - startMs,
      message:
        'J-Link SWD CLI (JLinkExe / nrfjprog) is not installed on this host. Install SEGGER J-Link Software locally or flash the exported ZIP build via J-Link SWD.',
      logs: [
        `[jlink] Flashing aborted — no J-Link SWD binary found on ${process.platform}-${process.arch}.`,
        `[cfg]   Device: ${device} | Interface: SWD | Speed: ${speedKhz} kHz | Serial: ${serial || 'auto'}`,
        artifactPath
          ? `[ok]    Artifact found: ${artifactPath}`
          : `[miss]  No compiled build/zephyr/zephyr.hex or zephyr.elf found yet.`,
        `[next]  Run locally after building with west:`,
        `        ${recommendedCmd}`,
      ],
      errors: ['SEGGER JLinkExe / nrfjprog not found on host'],
      checkedAt,
    };
  }

  if (!artifactPath) {
    let expectedDir = `<workspace>/${projectId}`;
    try {
      expectedDir = resolveProjectDir(projectId);
    } catch {
      // keep fallback label
    }
    return {
      ok: false,
      flashed: false,
      toolAvailable: true,
      artifactExists: false,
      artifactPath: null,
      runner: status.activeRunner,
      command: recommendedCmd,
      durationMs: Date.now() - startMs,
      message:
        'No compiled zephyr.hex or zephyr.elf found for this project yet. Build the project first before flashing via J-Link SWD.',
      logs: [
        `[miss]  ${path.join(expectedDir, 'build', 'zephyr', 'zephyr.hex')} not found`,
        `[miss]  ${path.join(expectedDir, 'build', 'zephyr', 'zephyr.elf')} not found`,
        `[next]  Click "Build (Zephyr C/C++)" first, then click "Flash (J-Link SWD)".`,
      ],
      errors: ['Compiled firmware binary missing'],
      checkedAt,
    };
  }

  // Guard against flashing an outdated binary when schematic changed after the last build
  if (options?.projectUpdatedAt && !options.force) {
    try {
      const artifactStat = fs.statSync(artifactPath);
      const updatedMs = Date.parse(options.projectUpdatedAt);
      if (Number.isFinite(updatedMs) && artifactStat.mtimeMs + 1500 < updatedMs) {
        return {
          ok: false,
          flashed: false,
          toolAvailable: true,
          artifactExists: true,
          artifactPath,
          runner: status.activeRunner,
          command: recommendedCmd,
          durationMs: Date.now() - startMs,
          staleArtifact: true,
          message:
            'Firmware binary is older than the latest schematic changes. Rebuild first before flashing, or confirm Force Flash.',
          logs: [
            `[warn]  Artifact ${path.basename(artifactPath)} was built at ${new Date(artifactStat.mtimeMs).toISOString()}.`,
            `[warn]  Project schematic was updated at ${options.projectUpdatedAt}.`,
            `[next]  Rebuild the project first so flashed firmware matches the canvas 1:1.`,
          ],
          errors: ['Compiled firmware binary is out of date'],
          checkedAt,
        };
      }
    } catch {
      // ignore stat failure and continue
    }
  }

  log('INFO', 'jlink', 'Starting J-Link SWD flash', {
    projectId,
    runner: status.activeRunner,
    device,
    speedKhz,
    serial: serial || 'auto',
    artifactPath,
  });

  if (status.activeRunner === 'nrfjprog') {
    const nrfjprogBin = status.tools.find((t) => t.name === 'nrfjprog')!.path!;
    const args = ['--family', 'NRF52', '--program', artifactPath, '--sectorerase', '--clockspeed', String(speedKhz)];
    if (settings.verifyAfterFlash) args.push('--verify');
    if (settings.resetAfterFlash) args.push('--reset');
    if (serial) args.push('--snr', serial);
    try {
      const { stdout, stderr } = await execFileAsync(nrfjprogBin, args, {
        timeout: 60_000,
        windowsHide: true,
      });
      const lines = `${stdout}\n${stderr}`.split(/\r?\n/).filter(Boolean);
      return {
        ok: true,
        flashed: true,
        toolAvailable: true,
        artifactExists: true,
        artifactPath,
        runner: 'nrfjprog',
        command: `${nrfjprogBin} ${args.join(' ')}`,
        durationMs: Date.now() - startMs,
        message: 'Successfully flashed nRF52840 Pro Micro via nrfjprog / J-Link SWD.',
        logs: [`$ ${nrfjprogBin} ${args.join(' ')}`, ...lines],
        errors: [],
        checkedAt,
      };
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; message?: string };
      const lines = `${e.stdout ?? ''}\n${e.stderr ?? ''}`.split(/\r?\n/).filter(Boolean);
      return {
        ok: false,
        flashed: false,
        toolAvailable: true,
        artifactExists: true,
        artifactPath,
        runner: 'nrfjprog',
        command: `${nrfjprogBin} ${args.join(' ')}`,
        durationMs: Date.now() - startMs,
        message: e.message ?? 'nrfjprog SWD flash failed.',
        logs: lines.length > 0 ? lines : [e.message ?? 'Unknown nrfjprog flash error'],
        errors: [e.message ?? 'nrfjprog exited with non-zero status'],
        checkedAt,
      };
    }
  }

  // SEGGER JLinkExe SWD flash script
  const jlinkBin = status.tools.find((t) => t.name === 'JLinkExe')!.path!;
  const safeArtifact = artifactPath.replace(/\\/g, '/');
  const scriptLines = [
    'si SWD',
    `speed ${speedKhz}`,
    `device ${device}`,
    `exec SetVerifyDownload = ${settings.verifyAfterFlash ? 1 : 0}`,
    'connect',
    'r',
    'h',
    `loadfile "${safeArtifact}"`,
  ];
  if (settings.resetAfterFlash) {
    scriptLines.push('r', 'g');
  }
  scriptLines.push('q', '');

  const args = ['-NoGui', '1', '-ExitOnError', '1'];
  if (serial) args.push('-SelectEmuBySN', serial);

  return withTempJlinkScript(scriptLines.join('\n'), async (scriptPath) => {
    args.push('-CommandFile', scriptPath);
    try {
      const { stdout, stderr } = await execFileAsync(jlinkBin, args, {
        timeout: 60_000,
        windowsHide: true,
      });
      const lines = `${stdout}\n${stderr}`.split(/\r?\n/).filter(Boolean);
      return {
        ok: true,
        flashed: true,
        toolAvailable: true,
        artifactExists: true,
        artifactPath,
        runner: 'jlink',
        command: `${jlinkBin} -NoGui 1 -Device ${device} -If SWD -Speed ${speedKhz}${serial ? ` -SelectEmuBySN ${serial}` : ''}`,
        durationMs: Date.now() - startMs,
        message: `Successfully flashed ${path.basename(artifactPath)} to ${device} via J-Link SWD.`,
        logs: [`$ ${jlinkBin} -Device ${device} -If SWD -Speed ${speedKhz}`, ...lines],
        errors: [],
        checkedAt,
      };
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; message?: string };
      const lines = `${e.stdout ?? ''}\n${e.stderr ?? ''}`.split(/\r?\n/).filter(Boolean);
      return {
        ok: false,
        flashed: false,
        toolAvailable: true,
        artifactExists: true,
        artifactPath,
        runner: 'jlink',
        command: `${jlinkBin} -NoGui 1 -Device ${device} -If SWD -Speed ${speedKhz}`,
        durationMs: Date.now() - startMs,
        message: e.message ?? 'J-Link SWD flash failed.',
        logs: lines.length > 0 ? lines : [e.message ?? 'Unknown JLinkExe flash error'],
        errors: [e.message ?? 'JLinkExe exited with non-zero status'],
        checkedAt,
      };
    }
  });
}
