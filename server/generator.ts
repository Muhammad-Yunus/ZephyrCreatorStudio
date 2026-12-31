import { NRF52840_PROMICRO_PADS } from '../src/data/componentLibrary';
import { runElectricalRuleCheck } from '../src/utils/erc';
import type {
  CanvasState,
  GenerateCodeResponse,
  GeneratedFile,
  PinMappingRecord,
  SchematicNode,
} from '../src/types/schematic';

interface ParsedGpio {
  valid: boolean;
  portIdx: 0 | 1;
  portNode: 'gpio0' | 'gpio1';
  num: number;
  saadcAin: number | null;
  requiresNfc: boolean;
}

function parseGpio(pin?: string): ParsedGpio {
  const pad = NRF52840_PROMICRO_PADS.find((p) => p.gpioPin === pin);
  if (pad && pad.portIndex !== null && pad.pinNumber !== null) {
    return {
      valid: true,
      portIdx: pad.portIndex,
      portNode: pad.portIndex === 1 ? 'gpio1' : 'gpio0',
      num: pad.pinNumber,
      saadcAin: pad.saadcAin ?? null,
      requiresNfc: Boolean(pad.requiresNfcAsGpio),
    };
  }
  const match = pin?.match(/^P([01])\.(\d{2})$/i);
  if (match) {
    const portIdx = Number(match[1]) === 1 ? 1 : 0;
    const num = Number(match[2]);
    return {
      valid: true,
      portIdx,
      portNode: portIdx === 1 ? 'gpio1' : 'gpio0',
      num,
      saadcAin: null,
      requiresNfc: portIdx === 0 && (num === 9 || num === 10),
    };
  }
  return { valid: false, portIdx: 0, portNode: 'gpio0', num: 15, saadcAin: null, requiresNfc: false };
}

function sanitizeIdent(value: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9_]/g, '_').replace(/^(\d)/, '_$1');
  return cleaned || 'node';
}

function escapeCString(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
}

function txPowerKconfigSymbol(dbm: number): string {
  const validMap: Record<number, string> = {
    8: 'CONFIG_BT_CTLR_TX_PWR_PLUS_8=y',
    7: 'CONFIG_BT_CTLR_TX_PWR_PLUS_7=y',
    6: 'CONFIG_BT_CTLR_TX_PWR_PLUS_6=y',
    5: 'CONFIG_BT_CTLR_TX_PWR_PLUS_5=y',
    4: 'CONFIG_BT_CTLR_TX_PWR_PLUS_4=y',
    3: 'CONFIG_BT_CTLR_TX_PWR_PLUS_3=y',
    2: 'CONFIG_BT_CTLR_TX_PWR_PLUS_2=y',
    0: 'CONFIG_BT_CTLR_TX_PWR_0=y',
    [-4]: 'CONFIG_BT_CTLR_TX_PWR_MINUS_4=y',
    [-8]: 'CONFIG_BT_CTLR_TX_PWR_MINUS_8=y',
    [-12]: 'CONFIG_BT_CTLR_TX_PWR_MINUS_12=y',
    [-16]: 'CONFIG_BT_CTLR_TX_PWR_MINUS_16=y',
    [-20]: 'CONFIG_BT_CTLR_TX_PWR_MINUS_20=y',
    [-40]: 'CONFIG_BT_CTLR_TX_PWR_MINUS_40=y',
  };
  return validMap[dbm] ?? 'CONFIG_BT_CTLR_TX_PWR_0=y';
}

function pofThresholdEnum(thresholdV: string): string {
  const map: Record<string, string> = {
    '1.7V': 'NRF_POWER_POFTHR_V17',
    '1.8V': 'NRF_POWER_POFTHR_V18',
    '1.9V': 'NRF_POWER_POFTHR_V19',
    '2.0V': 'NRF_POWER_POFTHR_V20',
    '2.1V': 'NRF_POWER_POFTHR_V21',
    '2.2V': 'NRF_POWER_POFTHR_V22',
    '2.3V': 'NRF_POWER_POFTHR_V23',
    '2.4V': 'NRF_POWER_POFTHR_V24',
    '2.5V': 'NRF_POWER_POFTHR_V25',
    '2.6V': 'NRF_POWER_POFTHR_V26',
    '2.7V': 'NRF_POWER_POFTHR_V27',
    '2.8V': 'NRF_POWER_POFTHR_V28',
  };
  return map[thresholdV] ?? 'NRF_POWER_POFTHR_V27';
}

function dedupeLines(lines: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of lines) {
    if (!line || line.startsWith('#')) {
      out.push(line);
      continue;
    }
    if (!seen.has(line)) {
      seen.add(line);
      out.push(line);
    }
  }
  return out;
}

export function estimateMemoryFootprint(canvasState: CanvasState) {
  let flash = 41200; // Base Zephyr kernel + ARM Cortex-M4F vector + clock
  let sram = 12800; // Base kernel + main/idle/ISR stacks

  const has = (types: string[]) => canvasState.nodes.some((n) => types.includes(n.type));

  for (const node of canvasState.nodes) {
    switch (node.type) {
      case 'clock':
      case 'lfclk':
        flash += 1100; sram += 160; break;
      case 'pwm':
      case 'servo':
        flash += 5800; sram += 1400; break;
      case 'ws2812':
        flash += 6400; sram += 1800; break;
      case 'adc':
      case 'battery_mon':
        flash += 8400; sram += 2600; break;
      case 'uart':
        flash += 7200; sram += 2800; break;
      case 'usb_cdc':
        flash += 28400; sram += 8400; break;
      case 'i2c':
        flash += 6200; sram += 1900; break;
      case 'spi':
        flash += 6600; sram += 2100; break;
      case 'qdec':
      case 'temp_sensor':
        flash += 3800; sram += 800; break;
      case 'counter':
      case 'rtc':
        flash += 3100; sram += 720; break;
      case 'watchdog':
        flash += 2200; sram += 256; break;
      case 'ble_peripheral':
      case 'ble_nus':
        flash += 118000; sram += 28600; break;
      case 'ble_beacon':
      case 'ble_central':
        flash += 92000; sram += 21000; break;
      case 'openthread':
        flash += 260000; sram += 68000; break;
      case 'shell':
        flash += 24500; sram += 6200; break;
      case 'logger':
        flash += 9200; sram += Number(node.properties.bufferSize ?? 2048); break;
      case 'nvs':
        flash += 11400; sram += 1800; break;
      case 'k_thread':
        flash += 1200; sram += Number(node.properties.stackSize ?? 1024); break;
      case 'k_msgq':
        flash += 640; sram += Number(node.properties.maxMsgs ?? 16) * Number(node.properties.msgSizeBytes ?? 8); break;
      case 'gpio_led':
      case 'gpio_button':
      case 'pin':
        flash += 420; sram += 96; break;
      case 'buzzer':
        flash += 3400; sram += 640; break;
      case 'comp':
        flash += 2800; sram += 480; break;
      case 'pdm':
        flash += 9400; sram += 6400; break;
      case 'i2s':
        flash += 10800; sram += 8192; break;
      case 'usb_hid':
        flash += 31200; sram += 7200; break;
      case 'usb_msc':
        flash += 36000; sram += 9600; break;
      case 'ble_hid':
        flash += 132000; sram += 32000; break;
      case 'ble_hrs':
      case 'ble_bas':
      case 'ble_dis':
        flash += 4200; sram += 960; break;
      case 'ble_mesh':
        flash += 188000; sram += 48000; break;
      case 'esb':
        flash += 14500; sram += 3400; break;
      case 'nfct':
        flash += 18200; sram += 4096; break;
      case 'rng':
        flash += 2400; sram += 512; break;
      case 'crypto_cc310':
        flash += 48000; sram += 12000; break;
      case 'littlefs':
        flash += 38000; sram += 6200; break;
      case 'settings':
        flash += 12600; sram += 2100; break;
      case 'mcumgr_ble':
      case 'mcumgr_usb':
        flash += 58000; sram += 14000; break;
      case 'system_off':
      case 'pof':
      case 'retained_mem':
      case 'nrf_dfu':
      case 'ppi_link':
        flash += 1800; sram += 256; break;
      case 'zbus':
      case 'smf':
        flash += 4200; sram += 1024; break;
      case 'coredump':
        flash += 6800; sram += 1536; break;
      default:
        flash += 240; sram += 64; break;
    }
  }

  if (has(['pm_mgmt'])) {
    flash += 8400; sram += 1200;
  }

  const flashTotalBytes = 1048576; // nRF52840 1 MB internal flash
  const sramTotalBytes = 262144; // nRF52840 256 KB internal SRAM
  const flashUsable = 979186; // App slot usable flash

  return {
    flashBytes: flash,
    flashTotalBytes,
    flashPercent: Number(((flash / flashUsable) * 100).toFixed(1)),
    sramBytes: sram,
    sramTotalBytes,
    sramPercent: Number(((sram / sramTotalBytes) * 100).toFixed(1)),
  };
}

/**
 * True 1:1 multi-instance nRF Connect SDK (NCS v2.7+) / Zephyr RTOS code & DeviceTree synthesizer.
 * Every single one of the 70 catalog components maps directly into prj.conf,
 * boards/nrf52840_promicro.overlay, zephyr/devicetree_generated.h, and src/main.cpp.
 */
export function generateZephyrProject(
  projectId: string,
  projectName: string,
  _targetBoard: string,
  canvasState: CanvasState,
  pinMappings: PinMappingRecord[]
): GenerateCodeResponse {
  const nodes = canvasState.nodes;
  const edges = canvasState.edges;
  const safeProject = sanitizeIdent(projectName);

  // Run full DRC validation so issues are surfaced explicitly inside synthesized header & output
  const drcProblems = runElectricalRuleCheck(canvasState, pinMappings);
  const drcErrors = drcProblems.filter((p) => p.severity === 'error');

  const byType = (t: string): SchematicNode[] => nodes.filter((n) => n.type === t);

  const clockNodes = byType('clock');
  const lfclkNodes = byType('lfclk');
  const dcdcNodes = byType('dcdc');
  const tempNodes = byType('temp_sensor');
  const pmNodes = byType('pm_mgmt');
  const systemOffNodes = byType('system_off');
  const pofNodes = byType('pof');
  const retainedMemNodes = byType('retained_mem');
  const pinNodes = byType('pin');
  const ledNodes = byType('gpio_led');
  const btnNodes = byType('gpio_button');
  const pwmNodes = byType('pwm');
  const servoNodes = byType('servo');
  const buzzerNodes = byType('buzzer');
  const ws2812Nodes = byType('ws2812');
  const counterNodes = byType('counter');
  const rtcNodes = byType('rtc');
  const wdtNodes = byType('watchdog');
  const kTimerNodes = byType('k_timer');
  const adcNodes = byType('adc');
  const batteryNodes = byType('battery_mon');
  const compNodes = byType('comp');
  const pdmNodes = byType('pdm');
  const i2sNodes = byType('i2s');
  const uartNodes = byType('uart');
  const i2cNodes = byType('i2c');
  const spiNodes = byType('spi');
  const usbNodes = byType('usb_cdc');
  const usbHidNodes = byType('usb_hid');
  const usbMscNodes = byType('usb_msc');
  const qdecNodes = byType('qdec');
  const blePeriphs = byType('ble_peripheral');
  const bleNusNodes = byType('ble_nus');
  const bleHidNodes = byType('ble_hid');
  const bleHrsNodes = byType('ble_hrs');
  const bleBasNodes = byType('ble_bas');
  const bleDisNodes = byType('ble_dis');
  const bleBeacons = byType('ble_beacon');
  const bleCentrals = byType('ble_central');
  const bleMeshNodes = byType('ble_mesh');
  const threadStackNodes = byType('openthread');
  const esbNodes = byType('esb');
  const nfctNodes = byType('nfct');
  const rngNodes = byType('rng');
  const cryptoNodes = byType('crypto_cc310');
  const nvsNodes = byType('nvs');
  const littlefsNodes = byType('littlefs');
  const settingsNodes = byType('settings');
  const mcuBootNodes = byType('mcuboot');
  const mcumgrBleNodes = byType('mcumgr_ble');
  const mcumgrUsbNodes = byType('mcumgr_usb');
  const uf2Nodes = byType('nrf_dfu');
  const kThreadNodes = byType('k_thread');
  const kWorkNodes = byType('k_work');
  const kMsgqNodes = byType('k_msgq');
  const kMutexNodes = byType('k_mutex');
  const zbusNodes = byType('zbus');
  const smfNodes = byType('smf');
  const shellNodes = byType('shell');
  const logNodes = byType('logger');
  const coredumpNodes = byType('coredump');
  const ctrlRegNodes = byType('control_reg');
  const statusRegNodes = byType('status_reg');
  const ppiNodes = byType('ppi_link');
  const andNodes = byType('and_gate');
  const orNodes = byType('or_gate');
  const notNodes = byType('not_gate');
  const dffNodes = byType('dff');
  const schmittNodes = byType('schmitt');
  const frameNodes = nodes.filter(
    (n) => n.category === 'frame' && (n.type === 'while_loop' || n.type === 'while_cond')
  );

  const isNodeInsideFrame = (node: SchematicNode, frame: SchematicNode): boolean => {
    const cx = node.x + node.width / 2;
    const cy = node.y + node.height / 2;
    return cx >= frame.x && cx <= frame.x + frame.width && cy >= frame.y && cy <= frame.y + frame.height;
  };
  const getContainingFrame = (node: SchematicNode): SchematicNode | null => {
    const enclosing = frameNodes.filter((f) => isNodeInsideFrame(node, f));
    if (enclosing.length === 0) return null;
    enclosing.sort((a, b) => a.width * a.height - b.width * b.height);
    return enclosing[0];
  };
  const getContainingFrameById = (nodeId: string | null): SchematicNode | null => {
    if (!nodeId) return null;
    const node = nodes.find((n) => n.id === nodeId);
    if (!node) return null;
    return getContainingFrame(node);
  };
  const isConditionalFrame = (f: SchematicNode): boolean =>
    f.type === 'while_cond' || String(f.properties.loopMode ?? 'forever') === 'conditional';
  const sanitizeLoopCondition = (raw: string): string => {
    const cleaned = raw
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '')
      .replace(/[;{}]/g, '')
      .replace(/[^\w\s()&|!<>=+\-*/.,?:]/g, '')
      .trim();
    return cleaned || 'g_loop_active';
  };

  // Pre-scan pin-to-logic-to-pin polling chains sitting inside Execution Region frames
  // so DeviceTree overlay & main.cpp declare every polled pin cleanly with zero duplicates.
  const frameInputPins = new Set<string>();
  const frameOutputPins = new Set<string>();
  const framePolledPinIds = new Set<string>();
  const logicTypesForFrame = new Set(['not_gate', 'and_gate', 'or_gate', 'schmitt', 'control_reg', 'pin', 'gpio_button']);

  const tracePinInputs = (frameId: string, nodeId: string, visited: Set<string>, foundInputs: Set<string>) => {
    if (visited.has(nodeId)) return;
    visited.add(nodeId);
    const n = nodes.find((x) => x.id === nodeId);
    if (!n) return;
    if (n.type === 'pin') {
      foundInputs.add(n.id);
      return;
    }
    if (!['not_gate', 'and_gate', 'or_gate', 'schmitt'].includes(n.type)) return;
    if (getContainingFrame(n)?.id !== frameId) return;
    for (const e of edges) {
      if (e.target === nodeId) {
        tracePinInputs(frameId, e.source, visited, foundInputs);
      }
    }
  };

  for (const frame of frameNodes) {
    const insidePins = pinNodes.filter((p) => getContainingFrame(p)?.id === frame.id);
    for (const dst of insidePins) {
      const incoming = edges.filter((e) => e.target === dst.id);
      if (incoming.length === 0) continue;
      const fromLogicOrPin = incoming.some((e) => {
        const src = nodes.find((x) => x.id === e.source);
        return Boolean(src && logicTypesForFrame.has(src.type) && (src.type === 'pin' || getContainingFrame(src)?.id === frame.id));
      });
      if (!fromLogicOrPin) continue;
      const localInputs = new Set<string>();
      for (const e of incoming) {
        tracePinInputs(frame.id, e.source, new Set<string>([dst.id]), localInputs);
      }
      if (localInputs.size > 0 || incoming.some((e) => {
        const src = nodes.find((x) => x.id === e.source);
        return src?.type === 'control_reg' && getContainingFrame(src)?.id === frame.id;
      })) {
        frameOutputPins.add(dst.id);
        framePolledPinIds.add(dst.id);
        for (const inId of localInputs) {
          frameInputPins.add(inId);
          framePolledPinIds.add(inId);
        }
      }
    }
    // Also register pin inputs driving gpio_led blocks inside a frame
    const insideLeds = ledNodes.filter((l) => getContainingFrame(l)?.id === frame.id);
    for (const led of insideLeds) {
      const incoming = edges.filter((e) => e.target === led.id && e.targetPort === 'in');
      const localInputs = new Set<string>();
      for (const e of incoming) {
        tracePinInputs(frame.id, e.source, new Set<string>([led.id]), localInputs);
      }
      for (const inId of localInputs) {
        frameInputPins.add(inId);
        framePolledPinIds.add(inId);
      }
    }
  }

  const usesBle =
    blePeriphs.length +
      bleNusNodes.length +
      bleBeacons.length +
      bleCentrals.length +
      bleHidNodes.length +
      bleHrsNodes.length +
      bleBasNodes.length +
      bleDisNodes.length +
      bleMeshNodes.length +
      mcumgrBleNodes.length >
    0;

  const usesUsb = usbNodes.length + usbHidNodes.length + usbMscNodes.length + mcumgrUsbNodes.length > 0;
  const usesUsbShell = shellNodes.some((s) => String(s.properties.backend ?? 'uart') === 'usb');
  const usesNfcPins =
    nfctNodes.length === 0 && pinMappings.some((pm) => parseGpio(pm.gpioPin).requiresNfc);

  const findMappedPin = (nodeId: string, aliasRegex: RegExp, fallbackPin: string): ParsedGpio => {
    const pm =
      pinMappings.find((p) => p.peripheralNodeId === nodeId && aliasRegex.test(p.alias)) ??
      pinMappings.find((p) => aliasRegex.test(p.alias));
    return parseGpio(pm?.gpioPin ?? fallbackPin);
  };

  const hasLogger = logNodes.length > 0;
  const hasGpio =
    pinNodes.length +
      ledNodes.length +
      btnNodes.length +
      statusRegNodes.length +
      ctrlRegNodes.length +
      schmittNodes.length >
    0;

  // ==================== 1. prj.conf (nRF Connect SDK v2.7+ valid Kconfig) ====================
  const rawKconfig: string[] = [
    `# nRF Connect SDK / Zephyr Kconfig — Synthesized 1:1 from ${projectName}`,
    `# Target Board: nRF52840 ProMicro (nrf52840_qiaa)`,
    `# Active Schematic Blocks: ${nodes.filter((n) => !['pin', 'ref'].includes(n.category)).length}`,
    `# DRC Status: ${drcErrors.length} errors, ${drcProblems.filter((p) => p.severity === 'warning').length} warnings`,
    ``,
    `CONFIG_CPP=y`,
    `CONFIG_STD_CPP17=y`,
  ];
  if (hasGpio) {
    rawKconfig.push(`CONFIG_GPIO=y`);
  }

  if (clockNodes.length > 0 || lfclkNodes.length > 0) {
    rawKconfig.push(`CONFIG_CLOCK_CONTROL=y`, `CONFIG_CLOCK_CONTROL_NRF=y`);
  }
  if (lfclkNodes.length > 0) {
    const src = String(lfclkNodes[0].properties.source ?? 'XTAL_32KHZ');
    rawKconfig.push(
      src === 'RC_32KHZ' ? `CONFIG_CLOCK_CONTROL_NRF_K32SRC_RC=y` : `CONFIG_CLOCK_CONTROL_NRF_K32SRC_XTAL=y`
    );
  }
  if (usesNfcPins) rawKconfig.push(`CONFIG_NFCT_PINS_AS_GPIOS=y`);
  if (pmNodes.length > 0) rawKconfig.push(`CONFIG_PM=y`, `CONFIG_PM_DEVICE=y`);
  if (systemOffNodes.length > 0) rawKconfig.push(`CONFIG_POWEROFF=y`);
  if (pofNodes.length > 0) rawKconfig.push(`CONFIG_NRFX_POWER=y`);
  if (retainedMemNodes.length > 0) rawKconfig.push(`CONFIG_RETAINED_MEM=y`, `CONFIG_RETENTION=y`);

  // Logging (strictly 1:1 with Logger block on schematic)
  const logLevel = hasLogger ? Math.max(0, Math.min(4, Number(logNodes[0].properties.level ?? 3))) : 0;
  const logBuf = hasLogger ? Math.max(256, Number(logNodes[0].properties.bufferSize ?? 2048)) : 0;
  if (hasLogger) {
    rawKconfig.push(`CONFIG_LOG=y`, `CONFIG_LOG_DEFAULT_LEVEL=${logLevel}`, `CONFIG_LOG_BUFFER_SIZE=${logBuf}`);
  }

  // Peripherals
  if (pwmNodes.length + servoNodes.length + buzzerNodes.length > 0) rawKconfig.push(`CONFIG_PWM=y`);
  if (ws2812Nodes.length > 0) rawKconfig.push(`CONFIG_LED_STRIP=y`, `CONFIG_WS2812_STRIP_SPI=y`, `CONFIG_SPI=y`);
  if (adcNodes.length + batteryNodes.length > 0) rawKconfig.push(`CONFIG_ADC=y`);
  if (compNodes.length > 0) rawKconfig.push(`CONFIG_COMPARATOR=y`, `CONFIG_NRFX_COMP=y`);
  if (pdmNodes.length > 0) rawKconfig.push(`CONFIG_AUDIO=y`, `CONFIG_AUDIO_DMIC=y`, `CONFIG_NRFX_PDM=y`);
  if (i2sNodes.length > 0) rawKconfig.push(`CONFIG_I2S=y`, `CONFIG_I2S_NRFX=y`);
  if (uartNodes.length > 0 || (shellNodes.length > 0 && !usesUsbShell) || mcumgrUsbNodes.length > 0) {
    rawKconfig.push(`CONFIG_SERIAL=y`, `CONFIG_UART_INTERRUPT_DRIVEN=y`, `CONFIG_CONSOLE=y`, `CONFIG_UART_CONSOLE=y`);
  }
  if (usesUsb || usesUsbShell) {
    rawKconfig.push(
      `CONFIG_USB_DEVICE_STACK=y`,
      `CONFIG_USB_DEVICE_PRODUCT="${projectName}"`,
      `CONFIG_USB_DEVICE_INITIALIZE_AT_BOOT=n`
    );
  }
  if (usbNodes.length > 0 || usesUsbShell || mcumgrUsbNodes.length > 0) {
    rawKconfig.push(`CONFIG_USB_CDC_ACM=y`, `CONFIG_SERIAL=y`, `CONFIG_UART_LINE_CTRL=y`);
  }
  if (usbHidNodes.length > 0) rawKconfig.push(`CONFIG_USB_DEVICE_HID=y`, `CONFIG_USB_HID_DEVICE_COUNT=1`);
  if (usbMscNodes.length > 0) {
    rawKconfig.push(
      `CONFIG_USB_MASS_STORAGE=y`,
      `CONFIG_DISK_ACCESS=y`,
      `CONFIG_MASS_STORAGE_DISK_NAME="${String(usbMscNodes[0].properties.volumeName ?? 'RAM')}"`,
      `CONFIG_DISK_DRIVER_RAM=y`
    );
  }
  if (i2cNodes.length > 0) rawKconfig.push(`CONFIG_I2C=y`);
  if (spiNodes.length > 0) rawKconfig.push(`CONFIG_SPI=y`);
  if (qdecNodes.length + tempNodes.length > 0) rawKconfig.push(`CONFIG_SENSOR=y`);
  if (counterNodes.length + rtcNodes.length > 0) rawKconfig.push(`CONFIG_COUNTER=y`);
  if (wdtNodes.length > 0) rawKconfig.push(`CONFIG_WATCHDOG=y`);
  if (ppiNodes.length > 0) rawKconfig.push(`CONFIG_NRFX_PPI=y`);
  if (shellNodes.length > 0) {
    rawKconfig.push(`CONFIG_SHELL=y`, `CONFIG_SHELL_BACKEND_SERIAL=y`);
    if (shellNodes[0].properties.prompt) {
      rawKconfig.push(`CONFIG_SHELL_PROMPT_UART="${String(shellNodes[0].properties.prompt)}"`);
    }
  }
  if (zbusNodes.length > 0) rawKconfig.push(`CONFIG_ZBUS=y`);
  if (smfNodes.length > 0) rawKconfig.push(`CONFIG_SMF=y`);
  if (coredumpNodes.length > 0) {
    const cdBackend = String(coredumpNodes[0].properties.backend ?? 'LOGGING');
    rawKconfig.push(
      `CONFIG_DEBUG_COREDUMP=y`,
      cdBackend === 'FLASH'
        ? `CONFIG_DEBUG_COREDUMP_BACKEND_FLASH_PARTITION=y`
        : `CONFIG_DEBUG_COREDUMP_BACKEND_LOGGING=y`,
      `CONFIG_DEBUG_COREDUMP_MEMORY_DUMP_MIN=y`
    );
  }

  // Security & Storage
  if (rngNodes.length > 0) rawKconfig.push(`CONFIG_ENTROPY_GENERATOR=y`);
  if (cryptoNodes.length > 0) {
    rawKconfig.push(
      `CONFIG_NRF_SECURITY=y`,
      `CONFIG_MBEDTLS_PSA_CRYPTO_C=y`,
      `CONFIG_PSA_CRYPTO_DRIVER_CC3XX=y`
    );
  }
  if (nvsNodes.length + settingsNodes.length > 0) {
    rawKconfig.push(`CONFIG_FLASH=y`, `CONFIG_FLASH_PAGE_LAYOUT=y`, `CONFIG_FLASH_MAP=y`, `CONFIG_NVS=y`);
  }
  if (littlefsNodes.length > 0) {
    rawKconfig.push(
      `CONFIG_FLASH=y`,
      `CONFIG_FLASH_PAGE_LAYOUT=y`,
      `CONFIG_FLASH_MAP=y`,
      `CONFIG_FILE_SYSTEM=y`,
      `CONFIG_FILE_SYSTEM_LITTLEFS=y`
    );
  }
  if (settingsNodes.length > 0) rawKconfig.push(`CONFIG_SETTINGS=y`, `CONFIG_SETTINGS_NVS=y`);

  // Bootloader / OTA / UF2 (nRF Connect SDK)
  if (mcuBootNodes.length > 0 || mcumgrBleNodes.length > 0 || mcumgrUsbNodes.length > 0) {
    rawKconfig.push(
      `CONFIG_BOOTLOADER_MCUBOOT=y`,
      `CONFIG_IMG_MANAGER=y`,
      `CONFIG_FLASH=y`,
      `CONFIG_FLASH_MAP=y`,
      `CONFIG_STREAM_FLASH=y`
    );
  }
  if (mcumgrBleNodes.length + mcumgrUsbNodes.length > 0) {
    rawKconfig.push(
      `CONFIG_MCUMGR=y`,
      `CONFIG_MCUMGR_GRP_IMG=y`,
      `CONFIG_MCUMGR_GRP_OS=y`,
      `CONFIG_NET_BUF=y`,
      `CONFIG_ZCBOR=y`
    );
  }
  if (mcumgrBleNodes.length > 0) {
    rawKconfig.push(`CONFIG_MCUMGR_TRANSPORT_BT=y`, `CONFIG_MCUMGR_TRANSPORT_BT_CONN_PARAM_CONTROL=y`);
  }
  if (mcumgrUsbNodes.length > 0) rawKconfig.push(`CONFIG_MCUMGR_TRANSPORT_UART=y`);
  if (uf2Nodes.length > 0) rawKconfig.push(`CONFIG_BUILD_OUTPUT_UF2=y`);

  // Wireless stacks (nRF Connect SDK)
  if (usesBle) {
    const devName = String(
      blePeriphs[0]?.properties.deviceName ??
        bleNusNodes[0]?.properties.deviceName ??
        bleHidNodes[0]?.properties.deviceName ??
        bleBeacons[0]?.properties.deviceName ??
        mcumgrBleNodes[0]?.properties.deviceName ??
        'Zephyr_ProMicro'
    );
    const txDbm = Number(
      blePeriphs[0]?.properties.txPowerDbm ??
        bleNusNodes[0]?.properties.txPowerDbm ??
        bleHidNodes[0]?.properties.txPowerDbm ??
        bleBeacons[0]?.properties.txPowerDbm ??
        0
    );
    rawKconfig.push(
      `CONFIG_BT=y`,
      `CONFIG_BT_DEVICE_NAME="${devName}"`,
      txPowerKconfigSymbol(txDbm)
    );
    if (
      blePeriphs.length +
        bleNusNodes.length +
        bleHidNodes.length +
        bleHrsNodes.length +
        bleBasNodes.length +
        mcumgrBleNodes.length >
      0
    ) {
      rawKconfig.push(`CONFIG_BT_PERIPHERAL=y`, `CONFIG_BT_GATT_DYNAMIC_DB=y`);
    }
    if (bleNusNodes.length > 0) {
      const mtu = Number(bleNusNodes[0].properties.mtuSize ?? 247);
      rawKconfig.push(`CONFIG_BT_NUS=y`, `CONFIG_BT_L2CAP_TX_MTU=${mtu}`, `CONFIG_BT_BUF_ACL_RX_SIZE=${Math.max(251, mtu + 4)}`);
    }
    if (bleHidNodes.length > 0) {
      rawKconfig.push(
        `CONFIG_BT_HIDS=y`,
        `CONFIG_BT_HIDS_MAX_CLIENT_COUNT=1`,
        `CONFIG_BT_SMP=y`,
        `CONFIG_BT_BONDABLE=y`,
        `CONFIG_BT_SETTINGS=y`,
        `CONFIG_SETTINGS=y`,
        `CONFIG_FLASH=y`,
        `CONFIG_FLASH_MAP=y`,
        `CONFIG_NVS=y`
      );
    }
    if (bleHrsNodes.length > 0) rawKconfig.push(`CONFIG_BT_HRS=y`);
    if (bleBasNodes.length > 0) rawKconfig.push(`CONFIG_BT_BAS=y`);
    if (bleDisNodes.length > 0) {
      rawKconfig.push(
        `CONFIG_BT_DIS=y`,
        `CONFIG_BT_DIS_MODEL="${String(bleDisNodes[0].properties.model ?? 'nRF52840 ProMicro')}"`,
        `CONFIG_BT_DIS_MANUF="${String(bleDisNodes[0].properties.manufacturer ?? 'Zephyr Studio')}"`
      );
    }
    if (bleBeacons.length > 0) rawKconfig.push(`CONFIG_BT_BROADCASTER=y`);
    if (bleCentrals.length > 0) rawKconfig.push(`CONFIG_BT_CENTRAL=y`, `CONFIG_BT_OBSERVER=y`);
    if (bleMeshNodes.length > 0) {
      rawKconfig.push(
        `CONFIG_BT_MESH=y`,
        `CONFIG_BT_MESH_PB_ADV=y`,
        `CONFIG_BT_MESH_RELAY=${bleMeshNodes[0].properties.relay !== false ? 'y' : 'n'}`,
        `CONFIG_BT_MESH_LOW_POWER=${bleMeshNodes[0].properties.lowPowerNode ? 'y' : 'n'}`
      );
    }
    rawKconfig.push(`CONFIG_BT_RX_STACK_SIZE=2048`);
  }
  if (threadStackNodes.length > 0) {
    const ch = Number(threadStackNodes[0].properties.channel ?? 15);
    const pan = String(threadStackNodes[0].properties.panId ?? '0x1234');
    rawKconfig.push(
      `CONFIG_NETWORKING=y`,
      `CONFIG_NET_L2_OPENTHREAD=y`,
      `CONFIG_OPENTHREAD_MTD=y`,
      `CONFIG_OPENTHREAD_CHANNEL=${ch}`,
      `CONFIG_OPENTHREAD_PANID=${pan}`
    );
  }
  if (esbNodes.length > 0) rawKconfig.push(`CONFIG_ESB=y`);
  if (nfctNodes.length > 0) rawKconfig.push(`CONFIG_NFC_T2T_NRFXLIB=y`, `CONFIG_NFC_NDEF=y`);

  const mainStack = usesBle || threadStackNodes.length > 0 || cryptoNodes.length > 0 ? 4096 : 2048;
  rawKconfig.push(``, `# Thread Stack Sizing`, `CONFIG_MAIN_STACK_SIZE=${mainStack}`, `CONFIG_SYSTEM_WORKQUEUE_STACK_SIZE=2048`);

  const kconfig = dedupeLines(rawKconfig);
  const kconfigFlags = kconfig.filter((l) => l.startsWith('CONFIG_'));

  // ==================== 2. boards/nrf52840_promicro.overlay ====================
  const dtsRootChildren: string[] = [];
  const dtsAliases: string[] = [];
  const dtsChosen: string[] = [];
  const pinctrlGroups: string[] = [];
  const pinctrlSeen = new Set<string>();
  const dtsOverrides: string[] = [];

  const addPinctrl = (name: string, body: string) => {
    if (pinctrlSeen.has(name)) return;
    pinctrlSeen.add(name);
    pinctrlGroups.push(body);
  };

  if (usesNfcPins) {
    dtsOverrides.push(`&uicr {\n\tnfct-pins-as-gpios;\n};`);
  }

  const usbWiredToShell = edges.some((e) => {
    const s = nodes.find((n) => n.id === e.source);
    const t = nodes.find((n) => n.id === e.target);
    return (
      (s?.type === 'usb_cdc' && t?.type === 'shell') ||
      (t?.type === 'usb_cdc' && s?.type === 'shell')
    );
  });

  if (usesUsbShell || usbWiredToShell) {
    dtsChosen.push(`zephyr,console = &cdc_acm_uart0; /* bound from USB_CDC -> Shell */`);
    dtsChosen.push(`zephyr,shell-uart = &cdc_acm_uart0;`);
  } else if (uartNodes.length > 0) {
    const dev = sanitizeIdent(String(uartNodes[0].properties.zephyrDevice ?? 'uart0'));
    dtsChosen.push(`zephyr,console = &${dev};`);
    if (shellNodes.length > 0) {
      dtsChosen.push(`zephyr,shell-uart = &${dev};`);
    }
  } else if (usbNodes.length > 0) {
    dtsChosen.push(`zephyr,console = &cdc_acm_uart0;`);
  }

  // GPIO LEDs (plus any frame-polled output pin nodes not already listed)
  const ledEntries: { label: string; pin: ParsedGpio; activeLow: boolean; blinkMs: number }[] = [];
  const ledLabelSet = new Set<string>();
  for (const l of ledNodes) {
    const label = sanitizeIdent(l.instanceName.toLowerCase());
    ledLabelSet.add(label);
    ledEntries.push({
      label,
      pin: parseGpio(String(l.properties.gpioPin ?? 'P0.15')),
      activeLow: Boolean(l.properties.activeLow),
      blinkMs: Math.max(50, Number(l.properties.blinkMs ?? 500)),
    });
  }
  for (const p of pinNodes) {
    if (!frameOutputPins.has(p.id)) continue;
    const label = sanitizeIdent(p.instanceName.toLowerCase());
    if (ledLabelSet.has(label)) continue;
    ledLabelSet.add(label);
    ledEntries.push({
      label,
      pin: parseGpio(p.gpioPin ?? String(p.properties.gpioPin ?? 'P0.15')),
      activeLow: false,
      blinkMs: 0,
    });
  }
  const ledPinNode = pinNodes.find((p) => /led/i.test(p.instanceName) && !framePolledPinIds.has(p.id));
  if (ledPinNode && ledEntries.length === 0) {
    ledEntries.push({
      label: sanitizeIdent(ledPinNode.instanceName.toLowerCase()),
      pin: parseGpio(ledPinNode.gpioPin ?? 'P0.15'),
      activeLow: false,
      blinkMs: 500,
    });
  }
  if (ledEntries.length > 0) {
    dtsAliases.push(`led0 = &${ledEntries[0].label};`);
    dtsRootChildren.push(
      `\tleds {\n\t\tcompatible = "gpio-leds";\n` +
        ledEntries
          .map(
            (e) =>
              `\t\t${e.label}: ${e.label} {\n\t\t\tgpios = <&${e.pin.portNode} ${e.pin.num} ${e.activeLow ? 'GPIO_ACTIVE_LOW' : 'GPIO_ACTIVE_HIGH'}>;\n\t\t};`
          )
          .join('\n') +
        `\n\t};`
    );
  }

  // Buttons (plus any frame-polled input pin nodes not already listed)
  const btnEntries: { label: string; pin: ParsedGpio; pullUp: boolean }[] = [];
  const btnLabelSet = new Set<string>();
  for (const b of btnNodes) {
    const label = sanitizeIdent(b.instanceName.toLowerCase());
    btnLabelSet.add(label);
    btnEntries.push({
      label,
      pin: parseGpio(String(b.properties.gpioPin ?? 'P0.24')),
      pullUp: b.properties.pullUp !== false,
    });
  }
  for (const p of pinNodes) {
    if (!frameInputPins.has(p.id)) continue;
    const label = sanitizeIdent(p.instanceName.toLowerCase());
    if (btnLabelSet.has(label)) continue;
    btnLabelSet.add(label);
    btnEntries.push({
      label,
      pin: parseGpio(p.gpioPin ?? String(p.properties.gpioPin ?? 'P0.24')),
      pullUp: true,
    });
  }
  const btnPinNode = pinNodes.find((p) => /button|btn|sw/i.test(p.instanceName) && !framePolledPinIds.has(p.id));
  if (btnPinNode && btnEntries.length === 0) {
    btnEntries.push({
      label: sanitizeIdent(btnPinNode.instanceName.toLowerCase()),
      pin: parseGpio(btnPinNode.gpioPin ?? 'P0.24'),
      pullUp: true,
    });
  }
  if (btnEntries.length > 0) {
    dtsAliases.push(`sw0 = &${btnEntries[0].label};`);
    dtsRootChildren.push(
      `\tbuttons {\n\t\tcompatible = "gpio-keys";\n` +
        btnEntries
          .map(
            (b) =>
              `\t\t${b.label}: ${b.label} {\n\t\t\tgpios = <&${b.pin.portNode} ${b.pin.num} (${b.pullUp ? 'GPIO_PULL_UP | ' : ''}GPIO_ACTIVE_LOW)>;\n\t\t};`
          )
          .join('\n') +
        `\n\t};`
    );
  }

  // PWM + Servo + Buzzer (collected together BEFORE pushing pwm_leds root node!)
  const pwmLedChildren: string[] = [];
  pwmNodes.forEach((p, idx) => {
    const dev = sanitizeIdent(String(p.properties.zephyrDevice ?? `pwm${idx}`));
    const freqHz = Math.max(1, Number(p.properties.frequencyHz ?? 10000));
    const periodNs = Math.round(1_000_000_000 / freqHz);
    const outPin = findMappedPin(p.id, /led|pwm/i, String(p.properties.gpioPin ?? 'P0.15'));
    const childName = sanitizeIdent(p.instanceName.toLowerCase());
    if (idx === 0) dtsAliases.push(`pwm-led0 = &${childName};`);
    pwmLedChildren.push(
      `\t\t${childName}: ${childName} {\n\t\t\tpwms = <&${dev} 0 ${periodNs} PWM_POLARITY_NORMAL>;\n\t\t};`
    );
    addPinctrl(
      `${dev}_default`,
      `\t${dev}_default: ${dev}_default {\n\t\tgroup1 {\n\t\t\tpsels = <NRF_PSEL(PWM_OUT0, ${outPin.portIdx}, ${outPin.num})>;\n\t\t};\n\t};`
    );
    dtsOverrides.push(
      `&${dev} {\n\tstatus = "okay";\n\tpinctrl-0 = <&${dev}_default>;\n\tpinctrl-names = "default";\n};`
    );
  });

  servoNodes.forEach((s, idx) => {
    const dev = sanitizeIdent(String(s.properties.zephyrDevice ?? `pwm${pwmNodes.length + idx}`));
    const freqHz = Math.max(1, Number(s.properties.frequencyHz ?? 50));
    const periodNs = Math.round(1_000_000_000 / freqHz);
    const outPin = parseGpio(String(s.properties.gpioPin ?? 'P0.11'));
    const childName = sanitizeIdent(s.instanceName.toLowerCase());
    pwmLedChildren.push(
      `\t\t${childName}: ${childName} {\n\t\t\tpwms = <&${dev} 0 ${periodNs} PWM_POLARITY_NORMAL>;\n\t\t};`
    );
    addPinctrl(
      `${dev}_default`,
      `\t${dev}_default: ${dev}_default {\n\t\tgroup1 {\n\t\t\tpsels = <NRF_PSEL(PWM_OUT0, ${outPin.portIdx}, ${outPin.num})>;\n\t\t};\n\t};`
    );
    dtsOverrides.push(
      `&${dev} {\n\tstatus = "okay";\n\tpinctrl-0 = <&${dev}_default>;\n\tpinctrl-names = "default";\n};`
    );
  });

  buzzerNodes.forEach((b, idx) => {
    const dev = sanitizeIdent(String(b.properties.zephyrDevice ?? `pwm${pwmNodes.length + servoNodes.length + idx}`));
    const pin = parseGpio(String(b.properties.gpioPin ?? 'P1.00'));
    const freqHz = Math.max(20, Number(b.properties.frequencyHz ?? 2000));
    const childName = sanitizeIdent(b.instanceName.toLowerCase());
    pwmLedChildren.push(
      `\t\t${childName}: ${childName} {\n\t\t\tpwms = <&${dev} 0 ${Math.round(1_000_000_000 / freqHz)} PWM_POLARITY_NORMAL>;\n\t\t};`
    );
    addPinctrl(
      `${dev}_default`,
      `\t${dev}_default: ${dev}_default {\n\t\tgroup1 {\n\t\t\tpsels = <NRF_PSEL(PWM_OUT0, ${pin.portIdx}, ${pin.num})>;\n\t\t};\n\t};`
    );
    dtsOverrides.push(
      `&${dev} {\n\tstatus = "okay";\n\tpinctrl-0 = <&${dev}_default>;\n\tpinctrl-names = "default";\n};`
    );
  });

  if (pwmLedChildren.length > 0) {
    dtsRootChildren.push(`\tpwm_leds {\n\t\tcompatible = "pwm-leds";\n${pwmLedChildren.join('\n')}\n\t};`);
  }

  // UART
  uartNodes.forEach((u, idx) => {
    const dev = sanitizeIdent(String(u.properties.zephyrDevice ?? `uart${idx}`));
    const baud = Number(u.properties.baudRate ?? 115200);
    const txPin = findMappedPin(u.id, /tx/i, String(u.properties.txPin ?? 'P0.06'));
    const rxPin = findMappedPin(u.id, /rx/i, String(u.properties.rxPin ?? 'P0.08'));
    addPinctrl(
      `${dev}_default`,
      `\t${dev}_default: ${dev}_default {\n\t\tgroup1 {\n\t\t\tpsels = <NRF_PSEL(UART_TX, ${txPin.portIdx}, ${txPin.num})>,\n\t\t\t        <NRF_PSEL(UART_RX, ${rxPin.portIdx}, ${rxPin.num})>;\n\t\t};\n\t};`
    );
    dtsOverrides.push(
      `&${dev} {\n\tcompatible = "nordic,nrf-uarte";\n\tstatus = "okay";\n\tcurrent-speed = <${baud}>;\n\tpinctrl-0 = <&${dev}_default>;\n\tpinctrl-names = "default";\n};`
    );
  });

  // USB CDC ACM (required for usb_cdc, usb_shell, or mcumgr_usb)
  if (usbNodes.length > 0 || usesUsbShell || mcumgrUsbNodes.length > 0) {
    dtsOverrides.push(
      `&zephyr_udc0 {\n\tstatus = "okay";\n\tcdc_acm_uart0: cdc_acm_uart0 {\n\t\tcompatible = "zephyr,cdc-acm-uart";\n\t};\n};`
    );
  } else if (usbHidNodes.length > 0 || usbMscNodes.length > 0) {
    dtsOverrides.push(`&zephyr_udc0 {\n\tstatus = "okay";\n};`);
  }

  // I2C
  i2cNodes.forEach((c, idx) => {
    const dev = sanitizeIdent(String(c.properties.zephyrDevice ?? `i2c${idx}`));
    const speedKhz = Number(c.properties.speedKhz ?? 400);
    const sdaPin = findMappedPin(c.id, /sda/i, String(c.properties.sdaPin ?? 'P0.20'));
    const sclPin = findMappedPin(c.id, /scl/i, String(c.properties.sclPin ?? 'P0.22'));
    const pullUpLine = c.properties.pullUpsEnabled === false ? '' : '\n\t\t\tbias-pull-up;';
    addPinctrl(
      `${dev}_default`,
      `\t${dev}_default: ${dev}_default {\n\t\tgroup1 {\n\t\t\tpsels = <NRF_PSEL(TWIM_SDA, ${sdaPin.portIdx}, ${sdaPin.num})>,\n\t\t\t        <NRF_PSEL(TWIM_SCL, ${sclPin.portIdx}, ${sclPin.num})>;${pullUpLine}\n\t\t};\n\t};`
    );
    dtsOverrides.push(
      `&${dev} {\n\tcompatible = "nordic,nrf-twim";\n\tstatus = "okay";\n\tclock-frequency = <${speedKhz === 400 ? 'I2C_BITRATE_FAST' : 'I2C_BITRATE_STANDARD'}>;\n\tpinctrl-0 = <&${dev}_default>;\n\tpinctrl-names = "default";\n};`
    );
  });

  // SPI
  spiNodes.forEach((s) => {
    const dev = sanitizeIdent(String(s.properties.zephyrDevice ?? 'spi1'));
    const mosi = parseGpio(String(s.properties.mosiPin ?? 'P1.13'));
    const miso = parseGpio(String(s.properties.misoPin ?? 'P1.11'));
    const sck = parseGpio(String(s.properties.sckPin ?? 'P1.15'));
    const cs = parseGpio(String(s.properties.csPin ?? 'P0.11'));
    addPinctrl(
      `${dev}_default`,
      `\t${dev}_default: ${dev}_default {\n\t\tgroup1 {\n\t\t\tpsels = <NRF_PSEL(SPIM_SCK, ${sck.portIdx}, ${sck.num})>,\n\t\t\t        <NRF_PSEL(SPIM_MOSI, ${mosi.portIdx}, ${mosi.num})>,\n\t\t\t        <NRF_PSEL(SPIM_MISO, ${miso.portIdx}, ${miso.num})>;\n\t\t};\n\t};`
    );
    dtsOverrides.push(
      `&${dev} {\n\tcompatible = "nordic,nrf-spim";\n\tstatus = "okay";\n\tcs-gpios = <&${cs.portNode} ${cs.num} GPIO_ACTIVE_LOW>;\n\tpinctrl-0 = <&${dev}_default>;\n\tpinctrl-names = "default";\n};`
    );
  });

  // WS2812 RGB Strip (SPI MOSI timing)
  ws2812Nodes.forEach((w) => {
    const dev = sanitizeIdent(String(w.properties.spiInstance ?? 'spi1'));
    const din = parseGpio(String(w.properties.gpioPin ?? 'P1.15'));
    const len = Math.max(1, Number(w.properties.chainLength ?? 8));
    const childName = sanitizeIdent(w.instanceName.toLowerCase());
    addPinctrl(
      `${dev}_ws2812`,
      `\t${dev}_ws2812: ${dev}_ws2812 {\n\t\tgroup1 {\n\t\t\tpsels = <NRF_PSEL(SPIM_MOSI, ${din.portIdx}, ${din.num})>;\n\t\t};\n\t};`
    );
    dtsOverrides.push(
      `&${dev} {\n\tcompatible = "nordic,nrf-spim";\n\tstatus = "okay";\n\tpinctrl-0 = <&${dev}_ws2812>;\n\tpinctrl-names = "default";\n\t${childName}: ws2812@0 {\n\t\tcompatible = "worldsemi,ws2812-spi";\n\t\treg = <0>;\n\t\tspi-max-frequency = <4000000>;\n\t\tchain-length = <${len}>;\n\t\tcolor-mapping = <LED_COLOR_ID_GREEN LED_COLOR_ID_RED LED_COLOR_ID_BLUE>;\n\t\tspi-one-frame = <0x70>;\n\t\tspi-zero-frame = <0x40>;\n\t};\n};`
    );
  });

  // QDEC
  qdecNodes.forEach((q) => {
    const dev = sanitizeIdent(String(q.properties.zephyrDevice ?? 'qdec0'));
    const pinA = parseGpio(String(q.properties.pinA ?? 'P1.04'));
    const pinB = parseGpio(String(q.properties.pinB ?? 'P1.06'));
    addPinctrl(
      `${dev}_default`,
      `\t${dev}_default: ${dev}_default {\n\t\tgroup1 {\n\t\t\tpsels = <NRF_PSEL(QDEC_A, ${pinA.portIdx}, ${pinA.num})>,\n\t\t\t        <NRF_PSEL(QDEC_B, ${pinB.portIdx}, ${pinB.num})>;\n\t\t\tbias-pull-up;\n\t\t};\n\t};`
    );
    dtsOverrides.push(
      `&${dev} {\n\tstatus = "okay";\n\tsteps = <${Number(q.properties.stepsPerRev ?? 24)}>;\n\tled-pre = <500>;\n\tpinctrl-0 = <&${dev}_default>;\n\tpinctrl-names = "default";\n};`
    );
  });

  // SAADC channels + MANDATORY zephyr,user io-channels node!
  const saadcChannels: string[] = [];
  const ioChannelRefs: string[] = [];
  adcNodes.forEach((a, idx) => {
    const pin = findMappedPin(a.id, /adc|saadc/i, String(a.properties.gpioPin ?? 'P0.02'));
    const ain = pin.saadcAin !== null ? `NRF_SAADC_AIN${pin.saadcAin}` : `NRF_SAADC_AIN0 /* ERROR: non-AIN pin */`;
    saadcChannels.push(
      `\tchannel@${idx} {\n\t\treg = <${idx}>;\n\t\tzephyr,gain = "${String(a.properties.gain ?? 'ADC_GAIN_1_6')}";\n\t\tzephyr,reference = "${String(a.properties.reference ?? 'ADC_REF_INTERNAL')}";\n\t\tzephyr,acquisition-time = <${String(a.properties.acquisitionTime ?? 'ADC_ACQ_TIME_DEFAULT')}>;\n\t\tzephyr,input-positive = <${ain}>;\n\t\tzephyr,resolution = <${Number(a.properties.resolutionBits ?? 12)}>;\n\t};`
    );
    ioChannelRefs.push(`<&adc ${idx}>`);
  });
  batteryNodes.forEach((b, idx) => {
    const reg = adcNodes.length + idx;
    const pin = parseGpio(String(b.properties.gpioPin ?? 'P0.29'));
    const ain = pin.saadcAin !== null ? `NRF_SAADC_AIN${pin.saadcAin}` : `NRF_SAADC_AIN5 /* ERROR: non-AIN pin */`;
    saadcChannels.push(
      `\tchannel@${reg} {\n\t\treg = <${reg}>;\n\t\tzephyr,gain = "ADC_GAIN_1_6";\n\t\tzephyr,reference = "ADC_REF_INTERNAL";\n\t\tzephyr,acquisition-time = <ADC_ACQ_TIME_DEFAULT>;\n\t\tzephyr,input-positive = <${ain}>;\n\t\tzephyr,resolution = <12>;\n\t};`
    );
    ioChannelRefs.push(`<&adc ${reg}>`);
  });
  if (saadcChannels.length > 0) {
    dtsRootChildren.push(`\tzephyr,user {\n\t\tio-channels = ${ioChannelRefs.join(', ')};\n\t};`);
    dtsOverrides.push(
      `&adc {\n\tstatus = "okay";\n\t#address-cells = <1>;\n\t#size-cells = <0>;\n\n${saadcChannels.join('\n\n')}\n};`
    );
  }

  // Counters / RTC / Watchdog / Temp (valid nRF52840 DTS nodes — NO fake nordic,nrf-counter!)
  counterNodes.forEach((c) => {
    const dev = sanitizeIdent(String(c.properties.zephyrDevice ?? 'timer1'));
    const prescaler = Math.max(0, Math.min(9, Number(c.properties.prescaler ?? 0)));
    dtsOverrides.push(`&${dev} {\n\tstatus = "okay";\n\tprescaler = <${prescaler}>;\n};`);
  });
  rtcNodes.forEach((r) => {
    const dev = sanitizeIdent(String(r.properties.zephyrDevice ?? 'rtc2'));
    dtsOverrides.push(`&${dev} {\n\tstatus = "okay";\n};`);
  });
  wdtNodes.forEach((w) => {
    const dev = sanitizeIdent(String(w.properties.zephyrDevice ?? 'wdt0'));
    dtsOverrides.push(`&${dev} {\n\tstatus = "okay";\n};`);
  });
  if (tempNodes.length > 0) {
    dtsOverrides.push(`&temp {\n\tstatus = "okay";\n};`);
  }

  // PDM Microphone
  pdmNodes.forEach((p) => {
    const clk = parseGpio(String(p.properties.clkPin ?? 'P1.04'));
    const din = parseGpio(String(p.properties.dinPin ?? 'P1.06'));
    addPinctrl(
      'pdm0_default',
      `\tpdm0_default: pdm0_default {\n\t\tgroup1 {\n\t\t\tpsels = <NRF_PSEL(PDM_CLK, ${clk.portIdx}, ${clk.num})>,\n\t\t\t        <NRF_PSEL(PDM_DIN, ${din.portIdx}, ${din.num})>;\n\t\t};\n\t};`
    );
    dtsOverrides.push(`&pdm0 {\n\tstatus = "okay";\n\tpinctrl-0 = <&pdm0_default>;\n\tpinctrl-names = "default";\n};`);
  });

  // I2S Audio Output
  i2sNodes.forEach((a) => {
    const sck = parseGpio(String(a.properties.sckPin ?? 'P1.15'));
    const lrck = parseGpio(String(a.properties.lrckPin ?? 'P1.13'));
    const sdout = parseGpio(String(a.properties.sdoutPin ?? 'P1.11'));
    addPinctrl(
      'i2s0_default',
      `\ti2s0_default: i2s0_default {\n\t\tgroup1 {\n\t\t\tpsels = <NRF_PSEL(I2S_SCK_M, ${sck.portIdx}, ${sck.num})>,\n\t\t\t        <NRF_PSEL(I2S_LRCK_M, ${lrck.portIdx}, ${lrck.num})>,\n\t\t\t        <NRF_PSEL(I2S_SDOUT, ${sdout.portIdx}, ${sdout.num})>;\n\t\t};\n\t};`
    );
    dtsOverrides.push(`&i2s0 {\n\tstatus = "okay";\n\tpinctrl-0 = <&i2s0_default>;\n\tpinctrl-names = "default";\n};`);
  });

  // Analog Comparator (nordic,nrf-comp)
  if (compNodes.length > 0) {
    const pin = parseGpio(String(compNodes[0].properties.gpioPin ?? 'P0.31'));
    const ainStr = pin.saadcAin !== null ? `AIN${pin.saadcAin}` : 'AIN7';
    dtsOverrides.push(`&comp {\n\tstatus = "okay";\n\tmain-mode = "SE";\n\tpsel = "${ainStr}";\n\trefsel = "INT_2V4";\n};`);
  }

  if (nfctNodes.length > 0) dtsOverrides.push(`&nfct {\n\tstatus = "okay";\n};`);
  if (rngNodes.length > 0 || cryptoNodes.length > 0) dtsOverrides.push(`&rng {\n\tstatus = "okay";\n};`);
  if (cryptoNodes.length > 0) dtsOverrides.push(`&cryptocell {\n\tstatus = "okay";\n};`);
  if (dcdcNodes.length > 0) {
    const mode = String(dcdcNodes[0].properties.regulatorMode ?? 'NRF5X_REG_MODE_DCDC');
    dtsOverrides.push(`&reg1 {\n\tregulator-initial-mode = <${mode}>;\n};`);
  }
  if (littlefsNodes.length > 0) {
    dtsRootChildren.push(
      `\tfstab {\n\t\tcompatible = "zephyr,fstab";\n\t\tlfs1: lfs1 {\n\t\t\tcompatible = "zephyr,fstab,littlefs";\n\t\t\tmount-point = "${String(littlefsNodes[0].properties.mountPoint ?? '/lfs')}";\n\t\t\tpartition = <&storage_partition>;\n\t\t\tautomount;\n\t\t\tread-size = <16>;\n\t\t\tprog-size = <16>;\n\t\t\tcache-size = <64>;\n\t\t\tlookahead-size = <32>;\n\t\t\tblock-cycles = <512>;\n\t\t};\n\t};`
    );
  }
  if (systemOffNodes.length > 0) {
    const wakePin = parseGpio(String(systemOffNodes[0].properties.gpioPin ?? 'P0.24'));
    const activeFlag = systemOffNodes[0].properties.activeLow !== false ? '(GPIO_PULL_UP | GPIO_ACTIVE_LOW)' : '(GPIO_PULL_DOWN | GPIO_ACTIVE_HIGH)';
    dtsRootChildren.push(
      `\twake_source {\n\t\tcompatible = "gpio-keys";\n\t\tsys_off_wake: sys_off_wake {\n\t\t\tgpios = <&${wakePin.portNode} ${wakePin.num} ${activeFlag}>;\n\t\t};\n\t};`
    );
  }

  const overlayContent = [
    `/*`,
    ` * nRF Connect SDK / Zephyr DeviceTree Overlay — Synthesized 1:1 from ${projectName}`,
    ` * Target Board: nRF52840 ProMicro (nice!nano v2 / SuperMini compatible)`,
    ` * Source: main.cysch (${nodes.length} nodes, ${edges.length} nets, ${pinMappings.length} mapped pins)`,
    ` */`,
    ``,
    `/ {`,
    `\tmodel = "nRF52840 ProMicro (${projectName})";`,
    `\tcompatible = "nordic,nrf52840-promicro", "nordic,nrf52840-qiaa";`,
    dtsChosen.length > 0 ? `\n\tchosen {\n${dtsChosen.map((c) => `\t\t${c}`).join('\n')}\n\t};` : '',
    dtsAliases.length > 0 ? `\n\taliases {\n${dtsAliases.map((a) => `\t\t${a}`).join('\n')}\n\t};` : '',
    dtsRootChildren.length > 0 ? `\n${dtsRootChildren.join('\n\n')}` : '',
    `};`,
    pinctrlGroups.length > 0 ? `\n&pinctrl {\n${pinctrlGroups.join('\n\n')}\n};` : '',
    dtsOverrides.length > 0 ? `\n${dtsOverrides.join('\n\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  // ==================== 3. zephyr/devicetree_generated.h (Preview) ====================
  const dtHeader = [
    `/*`,
    ` * DeviceTree header preview (synthesized by Zephyr Creator Studio).`,
    ` * When building with west, NCS/Zephyr regenerates the canonical build/zephyr/include/generated/devicetree_generated.h.`,
    ` */`,
    `#ifndef ZEPHYR_INCLUDE_DEVICETREE_GENERATED_PREVIEW_H_`,
    `#define ZEPHYR_INCLUDE_DEVICETREE_GENERATED_PREVIEW_H_`,
    ``,
    ...pinMappings.map((pm) => {
      const p = parseGpio(pm.gpioPin);
      return `#define DT_ALIAS_${sanitizeIdent(pm.alias.toUpperCase())}_PIN ${p.num} /* ${pm.gpioPin} (&${p.portNode}) -> ${pm.zephyrNodeLabel} */`;
    }),
    ``,
    ...pwmNodes.map((n) => {
      const f = Math.max(1, Number(n.properties.frequencyHz ?? 10000));
      return `#define DT_LABEL_${sanitizeIdent(n.instanceName.toUpperCase())}_PERIOD_NS ${Math.round(1_000_000_000 / f)}`;
    }),
    ...uartNodes.map(
      (n) => `#define DT_LABEL_${sanitizeIdent(n.instanceName.toUpperCase())}_BAUD ${Number(n.properties.baudRate ?? 115200)}`
    ),
    ...i2cNodes.map(
      (n) => `#define DT_LABEL_${sanitizeIdent(n.instanceName.toUpperCase())}_CLOCK_HZ ${Number(n.properties.speedKhz ?? 400) * 1000}`
    ),
    ...adcNodes.map(
      (n) => `#define DT_LABEL_${sanitizeIdent(n.instanceName.toUpperCase())}_RESOLUTION_BITS ${Number(n.properties.resolutionBits ?? 12)}`
    ),
    ``,
    `#endif /* ZEPHYR_INCLUDE_DEVICETREE_GENERATED_PREVIEW_H_ */`,
  ].join('\n');

  // ==================== 4. src/main.cpp (Dynamic 1:1 C++17 Firmware — ALL 70 blocks covered) ====================
  const includeSet = new Set<string>([
    `#include <zephyr/kernel.h>`,
    `#include <zephyr/device.h>`,
    `#include <zephyr/devicetree.h>`,
    `#include <cstdint>`,
  ]);
  if (hasGpio) {
    includeSet.add(`#include <zephyr/drivers/gpio.h>`);
  }
  if (hasLogger) {
    includeSet.add(`#include <zephyr/logging/log.h>`);
  }

  if (clockNodes.length > 0 || lfclkNodes.length > 0) {
    includeSet.add(`#include <zephyr/drivers/clock_control.h>`);
    includeSet.add(`#include <zephyr/drivers/clock_control/nrf_clock_control.h>`);
  }
  if (pwmNodes.length + servoNodes.length + buzzerNodes.length > 0) includeSet.add(`#include <zephyr/drivers/pwm.h>`);
  if (ws2812Nodes.length > 0) includeSet.add(`#include <zephyr/drivers/led_strip.h>`);
  if (adcNodes.length + batteryNodes.length > 0) includeSet.add(`#include <zephyr/drivers/adc.h>`);
  if (compNodes.length > 0) includeSet.add(`#include <zephyr/drivers/comparator.h>`);
  if (pdmNodes.length > 0) includeSet.add(`#include <zephyr/audio/dmic.h>`);
  if (i2sNodes.length > 0) includeSet.add(`#include <zephyr/drivers/i2s.h>`);
  if (uartNodes.length > 0 || usbNodes.length > 0) includeSet.add(`#include <zephyr/drivers/uart.h>`);
  if (usesUsb || usesUsbShell) includeSet.add(`#include <zephyr/usb/usb_device.h>`);
  if (usbHidNodes.length > 0) includeSet.add(`#include <zephyr/usb/class/usb_hid.h>`);
  if (i2cNodes.length > 0) includeSet.add(`#include <zephyr/drivers/i2c.h>`);
  if (spiNodes.length > 0) includeSet.add(`#include <zephyr/drivers/spi.h>`);
  if (qdecNodes.length + tempNodes.length > 0) includeSet.add(`#include <zephyr/drivers/sensor.h>`);
  if (counterNodes.length + rtcNodes.length > 0) includeSet.add(`#include <zephyr/drivers/counter.h>`);
  if (wdtNodes.length > 0) includeSet.add(`#include <zephyr/drivers/watchdog.h>`);
  if (pofNodes.length > 0) includeSet.add(`#include <hal/nrf_power.h>`);
  if (ppiNodes.length > 0) includeSet.add(`#include <nrfx_ppi.h>`);
  if (nvsNodes.length > 0) {
    includeSet.add(`#include <zephyr/drivers/flash.h>`);
    includeSet.add(`#include <zephyr/fs/nvs.h>`);
    includeSet.add(`#include <zephyr/storage/flash_map.h>`);
  }
  if (shellNodes.length > 0) includeSet.add(`#include <zephyr/shell/shell.h>`);
  if (systemOffNodes.length > 0) includeSet.add(`#include <zephyr/sys/poweroff.h>`);
  if (littlefsNodes.length > 0) {
    includeSet.add(`#include <zephyr/fs/fs.h>`);
    includeSet.add(`#include <zephyr/fs/littlefs.h>`);
  }
  if (settingsNodes.length > 0) includeSet.add(`#include <zephyr/settings/settings.h>`);
  if (zbusNodes.length > 0) includeSet.add(`#include <zephyr/zbus/zbus.h>`);
  if (smfNodes.length > 0) includeSet.add(`#include <zephyr/smf.h>`);
  if (rngNodes.length > 0) includeSet.add(`#include <zephyr/drivers/entropy.h>`);
  if (cryptoNodes.length > 0) includeSet.add(`#include <psa/crypto.h>`);
  if (esbNodes.length > 0) includeSet.add(`#include <esb.h>`);
  if (nfctNodes.length > 0) {
    includeSet.add(`#include <nfc_t2t_lib.h>`);
    includeSet.add(`#include <nfc/ndef/uri_msg.h>`);
  }
  if (usesBle) {
    includeSet.add(`#include <zephyr/bluetooth/bluetooth.h>`);
    includeSet.add(`#include <zephyr/bluetooth/hci.h>`);
    includeSet.add(`#include <zephyr/bluetooth/conn.h>`);
    includeSet.add(`#include <zephyr/bluetooth/gatt.h>`);
    if (bleNusNodes.length > 0) includeSet.add(`#include <bluetooth/services/nus.h>`);
    if (bleHidNodes.length > 0) includeSet.add(`#include <bluetooth/services/hids.h>`);
    if (bleHrsNodes.length > 0) includeSet.add(`#include <zephyr/bluetooth/services/hrs.h>`);
    if (bleBasNodes.length > 0) includeSet.add(`#include <zephyr/bluetooth/services/bas.h>`);
  }

  // ==================== Wire-Driven 1:1 Netlist Graph Helpers ====================
  const nodeById = new Map<string, SchematicNode>(nodes.map((n) => [n.id, n]));

  interface NormalizedLink {
    fromNode: SchematicNode;
    fromPort: string;
    toNode: SchematicNode;
    toPort: string;
    edgeId: string;
  }

  // Normalize edges so data/event flow always runs driver (out) -> consumer (in/bidir),
  // regardless of which port the user clicked first on the canvas.
  const normalizedLinks: NormalizedLink[] = [];
  for (const e of edges) {
    const s = nodeById.get(e.source);
    const t = nodeById.get(e.target);
    if (!s || !t) continue;
    const sp = s.ports.find((p) => p.id === e.sourcePort);
    const tp = t.ports.find((p) => p.id === e.targetPort);
    if (sp?.direction === 'in' && tp && tp.direction !== 'in') {
      normalizedLinks.push({ fromNode: t, fromPort: tp.id, toNode: s, toPort: sp.id, edgeId: e.id });
    } else {
      normalizedLinks.push({ fromNode: s, fromPort: e.sourcePort, toNode: t, toPort: e.targetPort, edgeId: e.id });
    }
  }

  const getOutTargets = (nodeId: string, portId?: string) =>
    normalizedLinks.filter(
      (l) => l.fromNode.id === nodeId && (portId === undefined || l.fromPort === portId)
    );

  const getInSources = (nodeId: string, portId?: string) =>
    normalizedLinks.filter(
      (l) => l.toNode.id === nodeId && (portId === undefined || l.toPort === portId)
    );

  interface ResolvedTriggerTarget {
    node: SchematicNode;
    port: string;
    debounceMs: number | null;
    via: string[];
  }

  // Follow event/trigger wires transparently through Schmitt debounce & PPI bridges.
  const resolveEventChain = (startNodeId: string, startPortId?: string): ResolvedTriggerTarget[] => {
    const results: ResolvedTriggerTarget[] = [];
    const visited = new Set<string>();
    const queue: { nodeId: string; portId?: string; debounceMs: number | null; via: string[] }[] = [
      { nodeId: startNodeId, portId: startPortId, debounceMs: null, via: [] },
    ];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const outs = getOutTargets(cur.nodeId, cur.portId);
      for (const link of outs) {
        const key = `${link.toNode.id}:${link.toPort}`;
        if (visited.has(key)) continue;
        visited.add(key);
        if (link.toNode.type === 'schmitt') {
          const dms = Math.max(1, Number(link.toNode.properties.debounceMs ?? 25));
          queue.push({
            nodeId: link.toNode.id,
            portId: undefined,
            debounceMs: cur.debounceMs !== null ? Math.max(cur.debounceMs, dms) : dms,
            via: [...cur.via, link.toNode.instanceName],
          });
        } else if (link.toNode.type === 'ppi_link') {
          queue.push({
            nodeId: link.toNode.id,
            portId: undefined,
            debounceMs: cur.debounceMs,
            via: [...cur.via, link.toNode.instanceName],
          });
        } else if (link.toNode.type !== 'pin' && link.toNode.type !== 'vref_gnd') {
          results.push({
            node: link.toNode,
            port: link.toPort,
            debounceMs: cur.debounceMs,
            via: cur.via,
          });
        }
      }
    }
    return results;
  };

  const nodeIdent = (n: SchematicNode) => sanitizeIdent(n.instanceName.toLowerCase());
  const uartDevVar = (n: SchematicNode) => `${sanitizeIdent(String(n.properties.zephyrDevice ?? 'uart0'))}_dev`;

  // Track which blocks need ISR-safe deferred request flags or helpers
  const uartSendFlagNodes = new Set<string>();
  const uartNeedsWriteHelper = new Set<string>();
  const adcSocFlagNodes = new Set<string>();
  const wdtFeedFlagNodes = new Set<string>();
  const smfEvtFlagNodes = new Set<string>();
  const thrEvtFlagNodes = new Set<string>();
  const buzTrigFlagNodes = new Set<string>();
  const timerLogFlagNodes = new Set<string>();
  const btnLogFlagNodes = new Set<string>();
  let needsCstdio = false;
  let needsCstring = false;

  // Pre-scan wired triggers & data sinks so globals and includes are emitted cleanly
  const eventSourceNodes: SchematicNode[] = [...kTimerNodes, ...btnNodes, ...compNodes, ...nfctNodes, ...rtcNodes];
  for (const src of eventSourceNodes) {
    const outPort =
      src.type === 'k_timer'
        ? 'tick'
        : src.type === 'gpio_button'
        ? 'irq'
        : src.type === 'comp'
        ? 'out'
        : src.type === 'rtc'
        ? 'alarm'
        : 'evt';
    for (const tgt of resolveEventChain(src.id, outPort)) {
      if (tgt.node.type === 'uart' && tgt.port === 'send') {
        uartSendFlagNodes.add(tgt.node.id);
        uartNeedsWriteHelper.add(tgt.node.id);
      } else if (tgt.node.type === 'adc' && tgt.port === 'soc') {
        adcSocFlagNodes.add(tgt.node.id);
      } else if (tgt.node.type === 'watchdog' && tgt.port === 'feed') {
        wdtFeedFlagNodes.add(tgt.node.id);
      } else if (tgt.node.type === 'smf' && tgt.port === 'evt') {
        smfEvtFlagNodes.add(tgt.node.id);
      } else if (tgt.node.type === 'k_thread' && tgt.port === 'run') {
        thrEvtFlagNodes.add(tgt.node.id);
      } else if (tgt.node.type === 'buzzer' && tgt.port === 'trig') {
        buzTrigFlagNodes.add(tgt.node.id);
      } else if (tgt.node.type === 'logger' && tgt.port === 'in') {
        if (src.type === 'k_timer') timerLogFlagNodes.add(src.id);
        if (src.type === 'gpio_button') btnLogFlagNodes.add(src.id);
      }
    }
  }

  for (const u of uartNodes) {
    if (getInSources(u.id, 'tx_data').length > 0) {
      uartNeedsWriteHelper.add(u.id);
      needsCstdio = true;
    }
  }

  const dataProducerCheck = [...adcNodes, ...tempNodes, ...batteryNodes, ...qdecNodes];
  for (const p of dataProducerCheck) {
    const outPort = p.type === 'battery_mon' ? 'mv' : p.type === 'qdec' ? 'rotation' : 'sample';
    for (const lnk of getOutTargets(p.id, outPort)) {
      if (lnk.toNode.type === 'ble_nus' && lnk.toPort === 'tx') {
        needsCstdio = true;
        needsCstring = true;
      }
      if (lnk.toNode.type === 'uart' && lnk.toPort === 'tx_data') {
        needsCstdio = true;
        uartNeedsWriteHelper.add(lnk.toNode.id);
      }
    }
  }

  if (needsCstdio) includeSet.add(`#include <cstdio>`);
  if (needsCstring) includeSet.add(`#include <cstring>`);

  const globals: string[] = [];
  const initCode: string[] = [];
  const loopCode: string[] = [];
  const frameLoopLines = new Map<string, string[]>();
  const pushLoopLine = (ownerNodeId: string | null, code: string) => {
    const f = getContainingFrameById(ownerNodeId);
    if (f) {
      const list = frameLoopLines.get(f.id) ?? [];
      list.push(code);
      frameLoopLines.set(f.id, list);
    } else {
      loopCode.push(code);
    }
  };
  // Declare default loop control flag when any conditional frame references g_loop_active
  const usesDefaultLoopFlag = frameNodes.some(
    (f) => isConditionalFrame(f) && /\bg_loop_active\b/.test(sanitizeLoopCondition(String(f.properties.condition ?? 'g_loop_active')))
  );
  if (usesDefaultLoopFlag) {
    globals.push(`static volatile bool g_loop_active = true;`);
  }

  // Shared polling UART string helper — emitted ONLY when at least one UART has wired send/tx_data
  if (uartNeedsWriteHelper.size > 0) {
    globals.push(
      `static void uart_write_str(const struct device *dev, const char *str) {\n    if (!dev || !device_is_ready(dev) || !str) return;\n    while (*str != '\\0') {\n        uart_poll_out(dev, (unsigned char)(*str++));\n    }\n}`
    );
  }

  // Helper: emit 1:1 data forwarding statements ONLY for sinks explicitly wired to producer.outPort
  const emitDataForwarding = (
    srcNode: SchematicNode,
    outPort: string,
    valueExpr: string,
    fmtSpec: string,
    label: string,
    indent: string,
    extraArgs?: string
  ): string[] => {
    const lines: string[] = [];
    const args = extraArgs ? `${valueExpr}, ${extraArgs}` : valueExpr;
    const targets = getOutTargets(srcNode.id, outPort).filter(
      (l) => l.toNode.type !== 'pin' && l.toNode.type !== 'vref_gnd'
    );
    if (targets.length === 0) {
      lines.push(`${indent}/* ${srcNode.instanceName}.${outPort} not wired to UART / Logger / BLE sink */`);
      return lines;
    }
    for (const lnk of targets) {
      const tgt = lnk.toNode;
      if (tgt.type === 'uart' && lnk.toPort === 'tx_data') {
        const devVar = uartDevVar(tgt);
        lines.push(
          `${indent}/* Wire ${srcNode.instanceName}.${outPort} -> ${tgt.instanceName}.tx_data */\n` +
            `${indent}{\n` +
            `${indent}    char tx_buf[64];\n` +
            `${indent}    snprintf(tx_buf, sizeof(tx_buf), "${label}=${fmtSpec}\\r\\n", ${args});\n` +
            `${indent}    uart_write_str(${devVar}, tx_buf);\n` +
            `${indent}}`
        );
      } else if (tgt.type === 'logger' && lnk.toPort === 'in') {
        if (hasLogger) {
          lines.push(
            `${indent}/* Wire ${srcNode.instanceName}.${outPort} -> ${tgt.instanceName}.in */\n` +
              `${indent}LOG_INF("${label}=${fmtSpec}", ${args});`
          );
        }
      } else if (tgt.type === 'ble_nus' && lnk.toPort === 'tx') {
        lines.push(
          `${indent}/* Wire ${srcNode.instanceName}.${outPort} -> ${tgt.instanceName}.tx */\n` +
            `${indent}{\n` +
            `${indent}    char nus_buf[64];\n` +
            `${indent}    snprintf(nus_buf, sizeof(nus_buf), "${label}=${fmtSpec}\\r\\n", ${args});\n` +
            `${indent}    bt_nus_send(NULL, reinterpret_cast<const uint8_t *>(nus_buf), strlen(nus_buf));\n` +
            `${indent}}`
        );
      } else if (tgt.type === 'ble_bas' && lnk.toPort === 'pct') {
        lines.push(
          `${indent}/* Wire ${srcNode.instanceName}.${outPort} -> ${tgt.instanceName}.pct */\n` +
            `${indent}bt_bas_set_battery_level(static_cast<uint8_t>(${valueExpr}));`
        );
      } else if (tgt.type === 'zbus' && lnk.toPort === 'pub') {
        const ch = sanitizeIdent(String(tgt.properties.channelName ?? 'sensor_chan'));
        lines.push(
          `${indent}/* Wire ${srcNode.instanceName}.${outPort} -> ${tgt.instanceName}.pub */\n` +
            `${indent}struct ${ch}_msg zmsg = { .value = static_cast<int32_t>(${valueExpr}) };\n` +
            `${indent}zbus_chan_pub(&${ch}, &zmsg, K_NO_WAIT);`
        );
      } else if (tgt.type === 'k_msgq' && lnk.toPort === 'put') {
        const qid = nodeIdent(tgt);
        lines.push(
          `${indent}/* Wire ${srcNode.instanceName}.${outPort} -> ${tgt.instanceName}.put */\n` +
            `${indent}int32_t qmsg = static_cast<int32_t>(${valueExpr});\n` +
            `${indent}k_msgq_put(&g_${qid}, &qmsg, K_NO_WAIT);`
        );
      }
    }
    return lines;
  };

  // Helper: build C statements for an event callback (k_timer ISR / button ISR / comp / nfc)
  const buildEventActionLines = (
    srcNode: SchematicNode,
    outPort: string,
    indent: string,
    contextTag: string
  ): { statements: string[]; maxDebounceMs: number | null } => {
    const resolved = resolveEventChain(srcNode.id, outPort);
    const statements: string[] = [];
    let maxDebounceMs: number | null = null;
    for (const r of resolved) {
      if (r.debounceMs !== null) {
        maxDebounceMs = maxDebounceMs !== null ? Math.max(maxDebounceMs, r.debounceMs) : r.debounceMs;
      }
      const viaNote = r.via.length > 0 ? ` via ${r.via.join(' -> ')}` : '';
      const tid = nodeIdent(r.node);
      if (r.node.type === 'gpio_led' && r.port === 'in') {
        statements.push(
          `${indent}/* ${srcNode.instanceName}.${outPort}${viaNote} -> ${r.node.instanceName}.in */\n` +
            `${indent}gpio_pin_toggle_dt(&g_${tid});`
        );
      } else if (r.node.type === 'uart' && r.port === 'send') {
        statements.push(
          `${indent}/* ${srcNode.instanceName}.${outPort}${viaNote} -> ${r.node.instanceName}.send (serviced in main loop) */\n` +
            `${indent}g_${tid}_send_req = true;`
        );
      } else if (r.node.type === 'adc' && r.port === 'soc') {
        statements.push(
          `${indent}/* ${srcNode.instanceName}.${outPort}${viaNote} -> ${r.node.instanceName}.soc (serviced in main loop) */\n` +
            `${indent}g_${tid}_soc_req = true;`
        );
      } else if (r.node.type === 'k_work' && r.port === 'trigger') {
        statements.push(
          `${indent}/* ${srcNode.instanceName}.${outPort}${viaNote} -> ${r.node.instanceName}.trig */\n` +
            `${indent}k_work_submit(&g_${tid});`
        );
      } else if (r.node.type === 'k_thread' && r.port === 'run') {
        statements.push(
          `${indent}/* ${srcNode.instanceName}.${outPort}${viaNote} -> ${r.node.instanceName}.evt */\n` +
            `${indent}g_${tid}_evt = true;`
        );
      } else if (r.node.type === 'watchdog' && r.port === 'feed') {
        statements.push(
          `${indent}/* ${srcNode.instanceName}.${outPort}${viaNote} -> ${r.node.instanceName}.feed */\n` +
            `${indent}g_${tid}_feed_req = true;`
        );
      } else if (r.node.type === 'smf' && r.port === 'evt') {
        statements.push(
          `${indent}/* ${srcNode.instanceName}.${outPort}${viaNote} -> ${r.node.instanceName}.evt */\n` +
            `${indent}g_${tid}_evt_req = true;`
        );
      } else if (r.node.type === 'buzzer' && r.port === 'trig') {
        statements.push(
          `${indent}/* ${srcNode.instanceName}.${outPort}${viaNote} -> ${r.node.instanceName}.trig */\n` +
            `${indent}g_${tid}_beep_req = true;`
        );
      } else if (r.node.type === 'logger' && r.port === 'in') {
        statements.push(
          `${indent}/* ${srcNode.instanceName}.${outPort}${viaNote} -> ${r.node.instanceName}.in */\n` +
            `${indent}g_${contextTag}_log_req = true;`
        );
      }
    }
    return { statements, maxDebounceMs };
  };

  // Control / Status Registers
  ctrlRegNodes.forEach((n) => {
    globals.push(`static volatile uint8_t g_${sanitizeIdent(n.instanceName)} = ${String(n.properties.initialValue ?? '0x00')};`);
  });
  statusRegNodes.forEach((n) => {
    globals.push(`static volatile uint8_t g_${sanitizeIdent(n.instanceName)} = 0x00;`);
  });

  // Digital Logic primitives (mapped 1:1 to real C++ evaluation helpers)
  if (andNodes.length > 0) {
    globals.push(`static inline bool logic_and_eval(bool a, bool b) { return a && b; }`);
  }
  if (orNodes.length > 0) {
    globals.push(`static inline bool logic_or_eval(bool a, bool b) { return a || b; }`);
  }
  if (notNodes.length > 0) {
    globals.push(`static inline bool logic_not_eval(bool a) { return !a; }`);
  }
  dffNodes.forEach((d) => {
    const id = nodeIdent(d);
    globals.push(`static volatile bool g_${id}_q = ${Number(d.properties.initialState ?? 0) ? 'true' : 'false'};`);
  });
  schmittNodes.forEach((s) => {
    const id = nodeIdent(s);
    globals.push(`static const uint32_t g_${id}_debounce_ms = ${Math.max(1, Number(s.properties.debounceMs ?? 25))}U;`);
  });

  // HFCLK / LFCLK
  if (clockNodes.length > 0) {
    initCode.push(
      `    const struct device *clk_dev = DEVICE_DT_GET(DT_NODELABEL(clock));\n    if (device_is_ready(clk_dev)) {\n        clock_control_on(clk_dev, CLOCK_CONTROL_NRF_SUBSYS_HF);\n        LOG_INF("HFCLK 32 MHz XTAL active");\n    }`
    );
  }
  if (lfclkNodes.length > 0) {
    initCode.push(
      `    LOG_INF("LFCLK 32.768 kHz configured (${String(lfclkNodes[0].properties.source ?? 'XTAL_32KHZ')})");`
    );
  }

  // USB Device Stack enable (explicitly noting Shell binding when USB_CDC -> Shell is wired)
  if (usesUsb || usesUsbShell) {
    const usbShellNote = usbWiredToShell || usesUsbShell
      ? `    /* USB_CDC.cdc -> Shell_USB.io: DeviceTree routes zephyr,console & zephyr,shell-uart to &cdc_acm_uart0 */\n`
      : '';
    initCode.push(
      `${usbShellNote}    if (usb_enable(NULL) != 0) {\n        LOG_ERR("Failed to enable USB device stack");\n    } else {\n        LOG_INF("USB-C device stack enabled (cdc_acm_uart0)");\n    }`
    );
  }

  // GPIO LEDs — declared BEFORE button/timer ISRs so callbacks can reference &g_<led_id> directly!
  ledNodes.forEach((l) => {
    const id = nodeIdent(l);
    const hasDriverWire = getInSources(l.id, 'in').length > 0;
    globals.push(`static const struct gpio_dt_spec g_${id} = GPIO_DT_SPEC_GET(DT_NODELABEL(${id}), gpios);`);
    initCode.push(
      `    if (gpio_is_ready_dt(&g_${id})) {\n        gpio_pin_configure_dt(&g_${id}, GPIO_OUTPUT_INACTIVE);\n    }`
    );
    if (!hasDriverWire && Number(l.properties.blinkMs ?? 0) > 0) {
      pushLoopLine(
        l.id,
        `        /* ${l.instanceName}.in is unwired — free-running fallback toggle */\n        gpio_pin_toggle_dt(&g_${id});`
      );
    }
  });
  // Frame-polled GPIO pin terminals (declared explicitly 1:1 for Execution Region chains)
  const declaredFramePinGlobals = new Set<string>();
  for (const p of pinNodes) {
    if (!framePolledPinIds.has(p.id)) continue;
    const id = nodeIdent(p);
    if (declaredFramePinGlobals.has(id)) continue;
    declaredFramePinGlobals.add(id);
    globals.push(`static const struct gpio_dt_spec g_${id} = GPIO_DT_SPEC_GET(DT_NODELABEL(${id}), gpios);`);
    const isOut = frameOutputPins.has(p.id);
    initCode.push(
      `    if (gpio_is_ready_dt(&g_${id})) {\n        gpio_pin_configure_dt(&g_${id}, ${isOut ? 'GPIO_OUTPUT_INACTIVE' : 'GPIO_INPUT'});\n    }`
    );
  }
  // Standalone LED Pin terminal when no gpio_led, pwm, or frame-polled pin is present
  if (ledNodes.length === 0 && pwmNodes.length === 0 && ledEntries.length > 0 && frameOutputPins.size === 0) {
    globals.push(`static const struct gpio_dt_spec g_led0 = GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios);`);
    initCode.push(`    if (gpio_is_ready_dt(&g_led0)) {\n        gpio_pin_configure_dt(&g_led0, GPIO_OUTPUT_ACTIVE);\n    }`);
  }

  // Deferred workqueues, threads, watchdog & SMF flags declared BEFORE ISRs/timer callbacks
  kWorkNodes.forEach((w) => {
    const id = nodeIdent(w);
    globals.push(
      `static void ${id}_handler(struct k_work *work) {\n    ARG_UNUSED(work);\n    LOG_DBG("${w.instanceName} executed");\n}\nK_WORK_DEFINE(g_${id}, ${id}_handler);`
    );
  });
  kThreadNodes.forEach((t) => {
    const id = nodeIdent(t);
    const stack = Number(t.properties.stackSize ?? 1024);
    const prio = Number(t.properties.priority ?? 7);
    const loopMs = Number(t.properties.loopMs ?? 100);
    const isTriggered = thrEvtFlagNodes.has(t.id);
    if (isTriggered) {
      globals.push(`static volatile bool g_${id}_evt = false;`);
    }
    const body = isTriggered
      ? `        if (g_${id}_evt) {\n            g_${id}_evt = false;\n            LOG_DBG("${t.instanceName} woken by wired event");\n        }\n        k_msleep(${loopMs});`
      : `        k_msleep(${loopMs});`;
    globals.push(
      `static void ${id}_entry(void *a, void *b, void *c) {\n    ARG_UNUSED(a); ARG_UNUSED(b); ARG_UNUSED(c);\n    while (true) {\n${body}\n    }\n}\nK_THREAD_DEFINE(g_${id}, ${stack}, ${id}_entry, NULL, NULL, NULL, ${prio}, 0, 0);`
    );
  });

  // Declare ISR-safe request flags BEFORE callbacks
  for (const uid of uartSendFlagNodes) {
    const u = nodeById.get(uid);
    if (u) globals.push(`static volatile bool g_${nodeIdent(u)}_send_req = false;`);
  }
  for (const aid of adcSocFlagNodes) {
    const a = nodeById.get(aid);
    if (a) globals.push(`static volatile bool g_${nodeIdent(a)}_soc_req = false;`);
  }
  for (const wid of wdtFeedFlagNodes) {
    const w = nodeById.get(wid);
    if (w) globals.push(`static volatile bool g_${nodeIdent(w)}_feed_req = false;`);
  }
  for (const sid of smfEvtFlagNodes) {
    const s = nodeById.get(sid);
    if (s) globals.push(`static volatile bool g_${nodeIdent(s)}_evt_req = false;`);
  }
  for (const bid of buzTrigFlagNodes) {
    const b = nodeById.get(bid);
    if (b) globals.push(`static volatile bool g_${nodeIdent(b)}_beep_req = false;`);
  }
  for (const tid of timerLogFlagNodes) {
    const t = nodeById.get(tid);
    if (t) globals.push(`static volatile bool g_${nodeIdent(t)}_log_req = false;`);
  }
  for (const bid of btnLogFlagNodes) {
    const b = nodeById.get(bid);
    if (b) globals.push(`static volatile bool g_${nodeIdent(b)}_log_req = false;`);
  }

  // Push Buttons & ISRs — strictly 1:1 with wired targets and Schmitt debounce
  if (btnNodes.length > 0) {
    btnNodes.forEach((b) => {
      const id = nodeIdent(b);
      const { statements, maxDebounceMs } = buildEventActionLines(b, 'irq', '    ', id);
      const debounceGuard =
        maxDebounceMs !== null
          ? `    int64_t now_ms = k_uptime_get();\n    if ((now_ms - g_${id}_last_ms) < ${maxDebounceMs}LL) {\n        return;\n    }\n    g_${id}_last_ms = now_ms;\n`
          : '';
      const lastMsDecl = maxDebounceMs !== null ? `static volatile int64_t g_${id}_last_ms = 0;\n` : '';
      const statusBit = statusRegNodes[0] ? `    g_${sanitizeIdent(statusRegNodes[0].instanceName)} |= (1U << 0);\n` : '';
      const actionBody =
        statements.length > 0
          ? statements.join('\n') + '\n'
          : `    /* ${b.instanceName}.irq is not wired to any target block */\n`;

      globals.push(
        `static const struct gpio_dt_spec g_${id} = GPIO_DT_SPEC_GET(DT_NODELABEL(${id}), gpios);\n` +
          `static struct gpio_callback g_${id}_cb;\n` +
          `static volatile uint32_t g_${id}_events = 0;\n` +
          lastMsDecl +
          `static void ${id}_isr(const struct device *dev, struct gpio_callback *cb, uint32_t pins) {\n` +
          `    ARG_UNUSED(dev); ARG_UNUSED(cb); ARG_UNUSED(pins);\n` +
          debounceGuard +
          `    g_${id}_events++;\n` +
          statusBit +
          actionBody +
          `}`
      );
      initCode.push(
        `    if (gpio_is_ready_dt(&g_${id})) {\n` +
          `        gpio_pin_configure_dt(&g_${id}, GPIO_INPUT);\n` +
          `        gpio_pin_interrupt_configure_dt(&g_${id}, GPIO_INT_EDGE_TO_ACTIVE);\n` +
          `        gpio_init_callback(&g_${id}_cb, ${id}_isr, BIT(g_${id}.pin));\n` +
          `        gpio_add_callback(g_${id}.port, &g_${id}_cb);\n` +
          `        LOG_INF("${b.instanceName} ISR ready on pin %u", g_${id}.pin);\n` +
          `    } else {\n` +
          `        LOG_ERR("${b.instanceName} GPIO device not ready");\n` +
          `    }`
      );
      if (btnLogFlagNodes.has(b.id) && hasLogger) {
        pushLoopLine(
          b.id,
          `        if (g_${id}_log_req) {\n            g_${id}_log_req = false;\n            LOG_INF("${b.instanceName} triggered (count=%u)", g_${id}_events);\n        }`
        );
      }
    });
  } else if (btnEntries.length > 0 && frameInputPins.size === 0) {
    // Standalone button pin terminal fallback
    globals.push(
      `static const struct gpio_dt_spec g_sw0 = GPIO_DT_SPEC_GET(DT_ALIAS(sw0), gpios);`,
      `static struct gpio_callback g_sw0_cb;`,
      `static volatile uint32_t g_button_events = 0;`,
      `static void button_isr(const struct device *dev, struct gpio_callback *cb, uint32_t pins) {\n    ARG_UNUSED(dev); ARG_UNUSED(cb); ARG_UNUSED(pins);\n    g_button_events++;\n${statusRegNodes[0] ? `    g_${sanitizeIdent(statusRegNodes[0].instanceName)} |= (1U << 0);\n` : ''}}`
    );
    initCode.push(
      `    if (gpio_is_ready_dt(&g_sw0)) {\n        gpio_pin_configure_dt(&g_sw0, GPIO_INPUT);\n        gpio_pin_interrupt_configure_dt(&g_sw0, GPIO_INT_EDGE_TO_ACTIVE);\n        gpio_init_callback(&g_sw0_cb, button_isr, BIT(g_sw0.pin));\n        gpio_add_callback(g_sw0.port, &g_sw0_cb);\n        LOG_INF("Button ISR ready on pin %u", g_sw0.pin);\n    } else {\n        LOG_ERR("Button GPIO device not ready");\n    }`
    );
  }

  // PWM outputs
  pwmNodes.forEach((p, idx) => {
    const id = nodeIdent(p);
    const freqHz = Math.max(1, Number(p.properties.frequencyHz ?? 10000));
    const periodNs = Math.round(1_000_000_000 / freqHz);
    const duty = Math.max(0, Math.min(100, Number(p.properties.dutyCyclePercent ?? 50)));
    const pulseNs = Math.round((periodNs * duty) / 100);
    globals.push(`static const struct pwm_dt_spec g_${id} = PWM_DT_SPEC_GET(DT_NODELABEL(${id}));`);
    initCode.push(
      `    if (pwm_is_ready_dt(&g_${id})) {\n        int rc = pwm_set_dt(&g_${id}, ${periodNs}U, ${pulseNs}U);\n        if (rc < 0) LOG_ERR("${p.instanceName} set failed: %d", rc);\n        else LOG_INF("${p.instanceName} active: ${freqHz} Hz, ${duty}%% duty");\n    } else {\n        LOG_ERR("${p.instanceName} device not ready");\n    }`
    );
    if (idx === 0 && statusRegNodes.length > 0) {
      pushLoopLine(p.id, `        /* ${p.instanceName} -> ${statusRegNodes[0].instanceName} feedback monitored */`);
    }
  });

  // Servo outputs
  servoNodes.forEach((s) => {
    const id = nodeIdent(s);
    const freqHz = Math.max(1, Number(s.properties.frequencyHz ?? 50));
    const periodNs = Math.round(1_000_000_000 / freqHz);
    const minUs = Number(s.properties.minPulseUs ?? 1000);
    const maxUs = Number(s.properties.maxPulseUs ?? 2000);
    const angle = Math.max(0, Math.min(180, Number(s.properties.initialAngleDeg ?? 90)));
    const pulseUs = Math.round(minUs + ((maxUs - minUs) * angle) / 180);
    globals.push(`static const struct pwm_dt_spec g_${id} = PWM_DT_SPEC_GET(DT_NODELABEL(${id}));`);
    initCode.push(
      `    if (pwm_is_ready_dt(&g_${id})) {\n        pwm_set_dt(&g_${id}, ${periodNs}U, PWM_USEC(${pulseUs}));\n        LOG_INF("${s.instanceName} positioned to %u deg", ${angle}U);\n    }`
    );
  });

  // Piezo Buzzer (PWM) — plays on wired trigger if connected, else single boot chime
  buzzerNodes.forEach((b) => {
    const id = nodeIdent(b);
    const freqHz = Math.max(20, Number(b.properties.frequencyHz ?? 2000));
    const periodNs = Math.round(1_000_000_000 / freqHz);
    const dur = Math.max(10, Number(b.properties.durationMs ?? 120));
    globals.push(`static const struct pwm_dt_spec g_${id} = PWM_DT_SPEC_GET(DT_NODELABEL(${id}));`);
    if (buzTrigFlagNodes.has(b.id)) {
      initCode.push(`    /* ${b.instanceName}.trig wired — beep plays when trigger fires */`);
      loopCode.push(
        `        if (g_${id}_beep_req && pwm_is_ready_dt(&g_${id})) {\n            g_${id}_beep_req = false;\n            pwm_set_dt(&g_${id}, ${periodNs}U, ${Math.round(periodNs / 2)}U);\n            k_msleep(${dur});\n            pwm_set_dt(&g_${id}, 0U, 0U);\n        }`
      );
    } else {
      initCode.push(
        `    if (pwm_is_ready_dt(&g_${id})) {\n        pwm_set_dt(&g_${id}, ${periodNs}U, ${Math.round(periodNs / 2)}U);\n        k_msleep(${dur});\n        pwm_set_dt(&g_${id}, 0U, 0U);\n    }`
      );
    }
  });

  // WS2812 RGB Strip
  ws2812Nodes.forEach((w) => {
    const id = nodeIdent(w);
    const len = Math.max(1, Number(w.properties.chainLength ?? 8));
    globals.push(`static struct led_rgb g_${id}_pixels[${len}];`);
    initCode.push(
      `    const struct device *${id}_dev = DEVICE_DT_GET(DT_NODELABEL(${id}));\n    if (device_is_ready(${id}_dev)) {\n        g_${id}_pixels[0] = { .r = 0, .g = 32, .b = 64 };\n        led_strip_update_rgb(${id}_dev, g_${id}_pixels, ${len});\n        LOG_INF("${w.instanceName} ready (%u LEDs)", ${len}U);\n    }`
    );
  });

  // UART — 1:1 with editable txMessage (sent on wired .send) & wired .tx_data sinks
  uartNodes.forEach((u) => {
    const dev = sanitizeIdent(String(u.properties.zephyrDevice ?? 'uart0'));
    const uid = nodeIdent(u);
    initCode.push(
      `    const struct device *${dev}_dev = DEVICE_DT_GET(DT_NODELABEL(${dev}));\n    if (device_is_ready(${dev}_dev)) {\n        LOG_INF("${u.instanceName} (${dev}) ready @ ${Number(u.properties.baudRate ?? 115200)} bps");\n    } else {\n        LOG_ERR("${u.instanceName} (${dev}) not ready");\n    }`
    );
    if (uartSendFlagNodes.has(u.id)) {
      const rawMsg = String(u.properties.txMessage ?? 'Hello from nRF52840 ProMicro!');
      const normalizedMsg = rawMsg.endsWith('\n') ? rawMsg : `${rawMsg}\r\n`;
      globals.push(`static const char g_${uid}_msg[] = "${escapeCString(normalizedMsg)}";`);
      loopCode.push(
        `        /* Serviced when a wired timer/button triggers ${u.instanceName}.send */\n` +
          `        if (g_${uid}_send_req) {\n` +
          `            g_${uid}_send_req = false;\n` +
          `            uart_write_str(${dev}_dev, g_${uid}_msg);\n` +
          `        }`
      );
    }
    const txOutLinks = getOutTargets(u.id, 'tx');
    for (const lnk of txOutLinks) {
      if (lnk.toNode.type === 'ble_nus') {
        initCode.push(`    /* Wire ${u.instanceName}.tx -> ${lnk.toNode.instanceName}.tx BLE UART bridge active */`);
      } else if (lnk.toNode.type === 'shell') {
        initCode.push(`    /* Wire ${u.instanceName}.tx -> ${lnk.toNode.instanceName}.io UART Shell console active */`);
      }
    }
  });

  // USB HID Keyboard
  if (usbHidNodes.length > 0) {
    globals.push(`static const uint8_t g_hid_report_desc[] = HID_KEYBOARD_REPORT_DESC();`);
    initCode.push(
      `    const struct device *hid_dev = device_get_binding("HID_0");\n    if (hid_dev != NULL) {\n        usb_hid_register_device(hid_dev, g_hid_report_desc, sizeof(g_hid_report_desc), NULL);\n        usb_hid_init(hid_dev);\n        LOG_INF("USB HID (${String(usbHidNodes[0].properties.deviceClass ?? 'Keyboard')}) initialized");\n    }`
    );
  }

  // I2C
  i2cNodes.forEach((c) => {
    const dev = sanitizeIdent(String(c.properties.zephyrDevice ?? 'i2c0'));
    initCode.push(
      `    const struct device *${dev}_dev = DEVICE_DT_GET(DT_NODELABEL(${dev}));\n    if (device_is_ready(${dev}_dev)) {\n        LOG_INF("${c.instanceName} (${dev}) ready @ ${Number(c.properties.speedKhz ?? 400)} kHz");\n    } else {\n        LOG_ERR("${c.instanceName} (${dev}) not ready");\n    }`
    );
  });

  // SPI
  spiNodes.forEach((s) => {
    const dev = sanitizeIdent(String(s.properties.zephyrDevice ?? 'spi1'));
    initCode.push(
      `    const struct device *${dev}_dev = DEVICE_DT_GET(DT_NODELABEL(${dev}));\n    if (device_is_ready(${dev}_dev)) {\n        LOG_INF("${s.instanceName} (${dev}) ready @ ${Number(s.properties.maxFrequencyHz ?? 8000000)} Hz");\n    }`
    );
  });

  // QDEC — forwards rotation strictly to wired .rotation sinks (no hidden LOG_DBG)
  qdecNodes.forEach((q) => {
    const dev = sanitizeIdent(String(q.properties.zephyrDevice ?? 'qdec0'));
    initCode.push(
      `    const struct device *${dev}_dev = DEVICE_DT_GET(DT_NODELABEL(${dev}));\n    if (device_is_ready(${dev}_dev)) {\n        LOG_INF("${q.instanceName} (${dev}) ready (%u steps/rev)", ${Number(q.properties.stepsPerRev ?? 24)}U);\n    }`
    );
    const fwd = emitDataForwarding(q, 'rotation', 'qv.val1', '%d', q.instanceName, '                ');
    const hasRealSink = getOutTargets(q.id, 'rotation').some(
      (l) => l.toNode.type !== 'pin' && l.toNode.type !== 'vref_gnd'
    );
    if (hasRealSink) {
      pushLoopLine(
        q.id,
        `        if (device_is_ready(${dev}_dev)) {\n            struct sensor_value qv;\n            if (sensor_sample_fetch(${dev}_dev) == 0 && sensor_channel_get(${dev}_dev, SENSOR_CHAN_ROTATION, &qv) == 0) {\n${fwd.join('\n')}\n            }\n        }`
      );
    } else {
      pushLoopLine(q.id, `        /* ${q.instanceName}.rotation not wired to UART / Logger / BLE sink */`);
    }
  });

  // SAADC channels — triggered strictly by .soc wire if connected, forwarded strictly to .sample sinks
  adcNodes.forEach((a, idx) => {
    const id = nodeIdent(a);
    const res = Number(a.properties.resolutionBits ?? 12);
    const isSocTriggered = adcSocFlagNodes.has(a.id);
    globals.push(
      `static const struct adc_dt_spec g_${id} = ADC_DT_SPEC_GET_BY_IDX(DT_PATH(zephyr_user), ${idx});`,
      `static int16_t g_${id}_raw = 0;`
    );
    initCode.push(
      `    if (adc_is_ready_dt(&g_${id})) {\n        int rc = adc_channel_setup_dt(&g_${id});\n        LOG_INF("${a.instanceName} SAADC ready (${res}-bit, rc=%d)", rc);\n    } else {\n        LOG_ERR("${a.instanceName} SAADC not ready");\n    }`
    );
    const innerIndent = isSocTriggered ? '                    ' : '                ';
    const fwd = emitDataForwarding(a, 'sample', `g_${id}_raw`, '%d', a.instanceName, innerIndent);
    const readBlock =
      `${isSocTriggered ? '            ' : '        '}if (adc_is_ready_dt(&g_${id})) {\n` +
      `${isSocTriggered ? '                ' : '            '}struct adc_sequence seq = { .buffer = &g_${id}_raw, .buffer_size = sizeof(g_${id}_raw) };\n` +
      `${isSocTriggered ? '                ' : '            '}adc_sequence_init_dt(&g_${id}, &seq);\n` +
      `${isSocTriggered ? '                ' : '            '}if (adc_read_dt(&g_${id}, &seq) == 0) {\n` +
      `${fwd.join('\n')}\n` +
      `${isSocTriggered ? '                ' : '            '}}\n` +
      `${isSocTriggered ? '            ' : '        '}}`;

    if (isSocTriggered) {
      pushLoopLine(
        a.id,
        `        /* Triggered strictly by wired ${a.instanceName}.soc */\n` +
          `        if (g_${id}_soc_req) {\n` +
          `            g_${id}_soc_req = false;\n` +
          `${readBlock}\n` +
          `        }`
      );
    } else {
      pushLoopLine(a.id, readBlock);
    }
  });

  // Battery Monitor SAADC — computes LiPo % and forwards strictly to wired .mv sinks (ble_bas, uart, logger, etc.)
  batteryNodes.forEach((b, idx) => {
    const ioIdx = adcNodes.length + idx;
    const id = nodeIdent(b);
    const ratio = Number(b.properties.dividerRatio ?? 2.0);
    globals.push(
      `static const struct adc_dt_spec g_${id} = ADC_DT_SPEC_GET_BY_IDX(DT_PATH(zephyr_user), ${ioIdx});`,
      `static int16_t g_${id}_raw = 0;`
    );
    initCode.push(
      `    if (adc_is_ready_dt(&g_${id})) {\n        adc_channel_setup_dt(&g_${id});\n        LOG_INF("${b.instanceName} LiPo SAADC divider=%.2f ready", ${ratio.toFixed(2)});\n    }`
    );
    const targets = getOutTargets(b.id, 'mv').filter(
      (l) => l.toNode.type !== 'pin' && l.toNode.type !== 'vref_gnd'
    );
    if (targets.length > 0) {
      const fwd = emitDataForwarding(b, 'mv', `${id}_pct`, '%d%%', b.instanceName, '                ');
      pushLoopLine(
        b.id,
        `        if (adc_is_ready_dt(&g_${id})) {\n` +
          `            struct adc_sequence seq = { .buffer = &g_${id}_raw, .buffer_size = sizeof(g_${id}_raw) };\n` +
          `            adc_sequence_init_dt(&g_${id}, &seq);\n` +
          `            if (adc_read_dt(&g_${id}, &seq) == 0) {\n` +
          `                int32_t mv = g_${id}_raw;\n` +
          `                adc_raw_to_millivolts_dt(&g_${id}, &mv);\n` +
          `                int32_t vbat_mv = static_cast<int32_t>(mv * ${ratio.toFixed(2)}f);\n` +
          `                int ${id}_pct = (vbat_mv <= 3300) ? 0 : (vbat_mv >= 4200 ? 100 : (vbat_mv - 3300) / 9);\n` +
          `${fwd.join('\n')}\n` +
          `            }\n` +
          `        }`
      );
    } else {
      pushLoopLine(b.id, `        /* ${b.instanceName}.mV not wired to BLE BAS / UART / Logger sink */`);
    }
  });

  // Analog Comparator (COMP)
  if (compNodes.length > 0) {
    initCode.push(
      `    const struct device *comp_dev = DEVICE_DT_GET(DT_NODELABEL(comp));\n    if (device_is_ready(comp_dev)) {\n        comparator_set_trigger(comp_dev, COMPARATOR_TRIGGER_RISING_EDGE);\n        LOG_INF("COMP ready on ${String(compNodes[0].properties.gpioPin ?? 'P0.31')}");\n    }`
    );
    compNodes.forEach((c) => {
      const { statements } = buildEventActionLines(c, 'out', '    ', nodeIdent(c));
      if (statements.length > 0) {
        globals.push(
          `static void ${nodeIdent(c)}_evt_cb(const struct device *dev, void *user_data) {\n    ARG_UNUSED(dev); ARG_UNUSED(user_data);\n${statements.join('\n')}\n}`
        );
        initCode.push(
          `    if (device_is_ready(comp_dev)) {\n        comparator_set_event_callback(comp_dev, ${nodeIdent(c)}_evt_cb, NULL);\n    }`
        );
      }
    });
  }

  // PDM Microphone
  if (pdmNodes.length > 0) {
    const sr = Number(pdmNodes[0].properties.sampleRateHz ?? 16000);
    initCode.push(
      `    const struct device *dmic_dev = DEVICE_DT_GET(DT_NODELABEL(pdm0));\n    if (device_is_ready(dmic_dev)) {\n        LOG_INF("PDM0 microphone ready (%u Hz)", ${sr}U);\n    }`
    );
  }

  // I2S Audio Output
  if (i2sNodes.length > 0) {
    const sr = Number(i2sNodes[0].properties.sampleRateHz ?? 44100);
    initCode.push(
      `    const struct device *i2s_dev = DEVICE_DT_GET(DT_NODELABEL(i2s0));\n    if (device_is_ready(i2s_dev)) {\n        struct i2s_config cfg = { .word_size = 16, .channels = 2, .format = I2S_FMT_DATA_FORMAT_I2S, .options = I2S_OPT_BIT_CLK_MASTER | I2S_OPT_FRAME_CLK_MASTER, .frame_clk_freq = ${sr}U };\n        i2s_configure(i2s_dev, I2S_DIR_TX, &cfg);\n        LOG_INF("I2S0 stereo output ready (%u Hz)", ${sr}U);\n    }`
    );
  }

  // Hardware Counter & RTC
  counterNodes.forEach((c) => {
    const dev = sanitizeIdent(String(c.properties.zephyrDevice ?? 'timer1'));
    initCode.push(
      `    const struct device *${dev}_dev = DEVICE_DT_GET(DT_NODELABEL(${dev}));\n    if (device_is_ready(${dev}_dev)) {\n        counter_start(${dev}_dev);\n        LOG_INF("${c.instanceName} (${dev}) started");\n    }`
    );
  });
  rtcNodes.forEach((r) => {
    const dev = sanitizeIdent(String(r.properties.zephyrDevice ?? 'rtc2'));
    initCode.push(
      `    const struct device *${dev}_dev = DEVICE_DT_GET(DT_NODELABEL(${dev}));\n    if (device_is_ready(${dev}_dev)) {\n        counter_start(${dev}_dev);\n        LOG_INF("${r.instanceName} (${dev}) alarm=${Number(r.properties.alarmMs ?? 1000)} ms");\n    }`
    );
  });

  // Die Temperature Sensor — forwards strictly to wired .sample sinks (no hidden LOG_INF)
  tempNodes.forEach((tn) => {
    initCode.push(
      `    const struct device *temp_dev = DEVICE_DT_GET_ANY(nordic_nrf_temp);\n    if (temp_dev && device_is_ready(temp_dev)) {\n        LOG_INF("${tn.instanceName} die temperature sensor ready");\n    }`
    );
    const hasRealSink = getOutTargets(tn.id, 'sample').some(
      (l) => l.toNode.type !== 'pin' && l.toNode.type !== 'vref_gnd'
    );
    if (hasRealSink) {
      const fwd = emitDataForwarding(
        tn,
        'sample',
        't.val1',
        '%d.%02d',
        tn.instanceName,
        '                ',
        't.val2 / 10000'
      );
      pushLoopLine(
        tn.id,
        `        if (temp_dev && device_is_ready(temp_dev)) {\n            struct sensor_value t;\n            if (sensor_sample_fetch(temp_dev) == 0 && sensor_channel_get(temp_dev, SENSOR_CHAN_DIE_TEMP, &t) == 0) {\n${fwd.join('\n')}\n            }\n        }`
      );
    } else {
      pushLoopLine(tn.id, `        /* ${tn.instanceName}.sample not wired to UART / Logger / BLE sink */`);
    }
  });

  // Watchdog — feeds strictly on wired .feed trigger if connected
  wdtNodes.forEach((w) => {
    const wid = nodeIdent(w);
    const timeoutMs = Number(w.properties.timeoutMs ?? 5000);
    globals.push(`static int g_wdt_channel = -1;`);
    initCode.push(
      `    const struct device *wdt_dev = DEVICE_DT_GET(DT_NODELABEL(wdt0));\n    if (device_is_ready(wdt_dev)) {\n        struct wdt_timeout_cfg wdt_cfg = { .window = { .min = 0U, .max = ${timeoutMs}U }, .callback = NULL, .flags = WDT_FLAG_RESET_SOC };\n        g_wdt_channel = wdt_install_timeout(wdt_dev, &wdt_cfg);\n        if (g_wdt_channel >= 0) wdt_setup(wdt_dev, ${w.properties.pauseInSleep ? 'WDT_OPT_PAUSE_IN_SLEEP' : '0'});\n        LOG_INF("${w.instanceName} armed (${timeoutMs} ms)");\n    }`
    );
    if (wdtFeedFlagNodes.has(w.id)) {
      pushLoopLine(
        w.id,
        `        if (g_${wid}_feed_req && g_wdt_channel >= 0) {\n            g_${wid}_feed_req = false;\n            wdt_feed(wdt_dev, g_wdt_channel);\n        }`
      );
    } else {
      pushLoopLine(
        w.id,
        `        /* ${w.instanceName}.feed unwired — free-running safety feed */\n        if (g_wdt_channel >= 0) wdt_feed(wdt_dev, g_wdt_channel);`
      );
    }
  });

  // Power-Fail Comparator (POF)
  if (pofNodes.length > 0) {
    const thr = pofThresholdEnum(String(pofNodes[0].properties.thresholdV ?? '2.7V'));
    initCode.push(`    nrf_power_pofcon_set(NRF_POWER, true, ${thr});\n    LOG_INF("POF brownout detector armed (${String(pofNodes[0].properties.thresholdV ?? '2.7V')})");`);
  }

  // PPI Channel
  if (ppiNodes.length > 0) {
    globals.push(`static nrf_ppi_channel_t g_ppi_ch;`);
    initCode.push(
      `    if (nrfx_ppi_channel_alloc(&g_ppi_ch) == NRFX_SUCCESS) {\n        LOG_INF("PPI hardware channel %u allocated", g_ppi_ch);\n    }`
    );
  }

  // NVS / Settings / LittleFS / TRNG / CryptoCell-310
  if (nvsNodes.length > 0) {
    globals.push(`static struct nvs_fs g_nvs;`);
    initCode.push(
      `    g_nvs.flash_device = FIXED_PARTITION_DEVICE(storage_partition);\n    g_nvs.offset = FIXED_PARTITION_OFFSET(storage_partition);\n    if (device_is_ready(g_nvs.flash_device)) {\n        struct flash_pages_info info;\n        flash_get_page_info_by_offs(g_nvs.flash_device, g_nvs.offset, &info);\n        g_nvs.sector_size = info.size;\n        g_nvs.sector_count = ${Number(nvsNodes[0].properties.sectorCount ?? 3)};\n        nvs_mount(&g_nvs);\n        LOG_INF("NVS mounted (%u sectors)", g_nvs.sector_count);\n    }`
    );
  }
  if (settingsNodes.length > 0) {
    initCode.push(`    int s_err = settings_subsys_init();\n    if (!s_err) settings_load();\n    LOG_INF("Settings subsystem init: %d", s_err);`);
  }
  if (littlefsNodes.length > 0) {
    initCode.push(`    LOG_INF("LittleFS automount configured at ${String(littlefsNodes[0].properties.mountPoint ?? '/lfs')}");`);
  }
  if (rngNodes.length > 0) {
    initCode.push(
      `    const struct device *rng_dev = DEVICE_DT_GET(DT_CHOSEN(zephyr_entropy));\n    if (device_is_ready(rng_dev)) {\n        uint8_t rnd[4] = {0};\n        entropy_get_entropy(rng_dev, rnd, sizeof(rnd));\n        LOG_INF("TRNG seed: %02x%02x%02x%02x", rnd[0], rnd[1], rnd[2], rnd[3]);\n    }`
    );
  }
  if (cryptoNodes.length > 0) {
    initCode.push(
      `    if (psa_crypto_init() == PSA_SUCCESS) {\n        LOG_INF("CryptoCell-310 PSA Crypto ready (${String(cryptoNodes[0].properties.algorithm ?? 'SHA256_AES128')})");\n    }`
    );
  }

  // Bluetooth LE + NUS + HID + HRS + BAS + Central Scanner
  if (bleNusNodes.length > 0) {
    globals.push(
      `static void nus_received(struct bt_conn *conn, const uint8_t *const data, uint16_t len) {\n    ARG_UNUSED(conn); LOG_INF("NUS RX (%u B)", len);\n    (void)data;\n}\nstatic struct bt_nus_cb g_nus_cb = { .received = nus_received };`
    );
  }
  if (bleHidNodes.length > 0) {
    globals.push(`BT_HIDS_DEF(g_hids_obj, 8);`);
  }
  if (usesBle) {
    const startAdv =
      blePeriphs.length > 0 || bleNusNodes.length > 0 || bleBeacons.length > 0 || bleHidNodes.length > 0
        ? `        static const struct bt_data ad[] = { BT_DATA_BYTES(BT_DATA_FLAGS, (BT_LE_AD_GENERAL | BT_LE_AD_NO_BREDR)) };\n        bt_le_adv_start(${bleBeacons.length > 0 && blePeriphs.length === 0 && bleNusNodes.length === 0 ? 'BT_LE_ADV_NCONN' : 'BT_LE_ADV_CONN_NAME'}, ad, ARRAY_SIZE(ad), NULL, 0);\n        LOG_INF("BLE advertising started");`
        : '';
    const extraBleInit = [
      bleNusNodes.length > 0 ? `        bt_nus_init(&g_nus_cb);` : '',
      bleBasNodes.length > 0 ? `        bt_bas_set_battery_level(100);` : '',
      bleHrsNodes.length > 0 ? `        bt_hrs_notify(72);` : '',
      bleCentrals.length > 0 ? `        bt_le_scan_start(BT_LE_SCAN_PASSIVE, NULL);` : '',
      startAdv,
    ]
      .filter(Boolean)
      .join('\n');
    initCode.push(
      `    int bt_err = bt_enable(NULL);\n    if (bt_err) {\n        LOG_ERR("Bluetooth init failed (err %d)", bt_err);\n    } else {\n        LOG_INF("Bluetooth LE stack initialized");\n${extraBleInit}\n    }`
    );
  }

  // ESB 2.4 GHz Radio (NCS)
  if (esbNodes.length > 0) {
    const role = String(esbNodes[0].properties.role ?? 'PTX') === 'PRX' ? 'ESB_MODE_PRX' : 'ESB_MODE_PTX';
    initCode.push(
      `    struct esb_config esb_cfg = ESB_DEFAULT_CONFIG;\n    esb_cfg.mode = ${role};\n    if (esb_init(&esb_cfg) == 0) {\n        esb_set_rf_channel(${Number(esbNodes[0].properties.rfChannel ?? 42)}U);\n        LOG_INF("ESB 2.4 GHz ready (ch %u)", ${Number(esbNodes[0].properties.rfChannel ?? 42)}U);\n    }`
    );
  }

  // NFC-A Tag (P0.09/P0.10) — executes wired .evt actions on NFC_T2T_EVENT_FIELD_ON
  if (nfctNodes.length > 0) {
    const url = escapeCString(String(nfctNodes[0].properties.urlPayload ?? 'https://zephyrproject.org'));
    const { statements } = buildEventActionLines(nfctNodes[0], 'evt', '        ', nodeIdent(nfctNodes[0]));
    const fieldOnBody =
      statements.length > 0
        ? `    if (evt == NFC_T2T_EVENT_FIELD_ON) {\n${statements.join('\n')}\n    }\n`
        : '';
    globals.push(
      `static uint8_t g_ndef_msg_buf[128];\nstatic void nfc_callback(void *ctx, nfc_t2t_event_t evt, const uint8_t *data, size_t len) {\n    ARG_UNUSED(ctx); ARG_UNUSED(evt); ARG_UNUSED(data); ARG_UNUSED(len);\n${fieldOnBody}}`
    );
    initCode.push(
      `    uint32_t ndef_len = sizeof(g_ndef_msg_buf);\n    if (nfc_t2t_setup(nfc_callback, NULL) == 0 &&\n        nfc_ndef_uri_msg_encode(NFC_URI_NONE, (const uint8_t *)"${url}", sizeof("${url}") - 1, g_ndef_msg_buf, &ndef_len) == 0) {\n        nfc_t2t_payload_set(g_ndef_msg_buf, ndef_len);\n        nfc_t2t_emulation_start();\n        LOG_INF("NFC-A tag active (P0.09/P0.10)");\n    }`
    );
  }

  // System OFF Wake-Up
  if (systemOffNodes.length > 0) {
    globals.push(`static const struct gpio_dt_spec g_wake = GPIO_DT_SPEC_GET(DT_NODELABEL(sys_off_wake), gpios);`);
    initCode.push(
      `    if (gpio_is_ready_dt(&g_wake)) {\n        gpio_pin_configure_dt(&g_wake, GPIO_INPUT);\n        gpio_pin_interrupt_configure_dt(&g_wake, GPIO_INT_LEVEL_ACTIVE);\n    }\n    /* Call sys_poweroff() when ready to enter <1uA deep sleep */`
    );
  }

  // Retained RAM
  if (retainedMemNodes.length > 0) {
    globals.push(`static uint32_t g_boot_count __attribute__((section(".noinit")));`);
    initCode.push(`    g_boot_count++;\n    LOG_INF("Retained boot count: %u", g_boot_count);`);
  }

  // Shell custom status command
  if (shellNodes.length > 0) {
    globals.push(
      `static int cmd_studio_status(const struct shell *sh, size_t argc, char **argv) {\n    ARG_UNUSED(argc); ARG_UNUSED(argv);\n    shell_print(sh, "${escapeCString(projectName)} on nRF52840 ProMicro | blocks=${nodes.length} pins=${pinMappings.length} drc_errors=${drcErrors.length}");\n    return 0;\n}\nSHELL_CMD_REGISTER(status, NULL, "Print Zephyr Creator Studio firmware status", cmd_studio_status);`
    );
  }

  // MCUmgr / OTA / PM / Thread notes
  if (mcumgrBleNodes.length > 0) initCode.push(`    LOG_INF("MCUmgr SMP OTA over BLE enabled");`);
  if (mcumgrUsbNodes.length > 0) initCode.push(`    LOG_INF("MCUmgr SMP DFU over USB CDC/UART enabled");`);
  if (pmNodes.length > 0) initCode.push(`    LOG_INF("Zephyr System PM active (${String(pmNodes[0].properties.policy ?? 'PM_POLICY_DEFAULT')})");`);
  if (threadStackNodes.length > 0) initCode.push(`    LOG_INF("OpenThread 802.15.4 ready (ch=%u, PAN=%s)", ${Number(threadStackNodes[0].properties.channel ?? 15)}U, "${String(threadStackNodes[0].properties.panId ?? '0x1234')}");`);

  // Zbus / SMF / Kernel primitives
  zbusNodes.forEach((z) => {
    const ch = sanitizeIdent(String(z.properties.channelName ?? 'sensor_chan'));
    globals.push(
      `struct ${ch}_msg { int32_t value; };\nZBUS_CHAN_DEFINE(${ch}, struct ${ch}_msg, NULL, NULL, ZBUS_OBSERVERS_EMPTY, ZBUS_MSG_INIT(.value = 0));`
    );
  });
  smfNodes.forEach((s) => {
    const id = nodeIdent(s);
    globals.push(
      `enum ${id}_state { ${id.toUpperCase()}_IDLE, ${id.toUpperCase()}_ACTIVE };\nstatic struct smf_ctx g_${id}_ctx;\nstatic void ${id}_idle_run(void *o) { ARG_UNUSED(o); }\nstatic const struct smf_state ${id}_states[] = {\n    [${id.toUpperCase()}_IDLE] = SMF_CREATE_STATE(NULL, ${id}_idle_run, NULL),\n    [${id.toUpperCase()}_ACTIVE] = SMF_CREATE_STATE(NULL, ${id}_idle_run, NULL),\n};`
    );
    initCode.push(`    smf_set_initial(&g_${id}_ctx, &${id}_states[${id.toUpperCase()}_IDLE]);`);
    if (smfEvtFlagNodes.has(s.id)) {
      pushLoopLine(
        s.id,
        `        if (g_${id}_evt_req) {\n            g_${id}_evt_req = false;\n            smf_run_state(&g_${id}_ctx);\n        }`
      );
    } else {
      pushLoopLine(s.id, `        smf_run_state(&g_${id}_ctx);`);
    }
  });
  kMsgqNodes.forEach((m) => {
    const id = nodeIdent(m);
    globals.push(`K_MSGQ_DEFINE(g_${id}, ${Number(m.properties.msgSizeBytes ?? 8)}, ${Number(m.properties.maxMsgs ?? 16)}, 4);`);
  });
  kMutexNodes.forEach((m) => {
    const id = nodeIdent(m);
    globals.push(m.properties.primitive === 'sem' ? `K_SEM_DEFINE(g_${id}, 0, 1);` : `K_MUTEX_DEFINE(g_${id});`);
  });

  // Soft Timers (k_timer) — callbacks strictly execute 1:1 wired actions!
  kTimerNodes.forEach((t) => {
    const id = nodeIdent(t);
    const p = Number(t.properties.periodMs ?? 500);
    const { statements } = buildEventActionLines(t, 'tick', '    ', id);
    const cbBody =
      statements.length > 0
        ? statements.join('\n')
        : `    /* ${t.instanceName}.tick is not wired to any target block */`;
    globals.push(
      `static void ${id}_cb(struct k_timer *tmr) {\n    ARG_UNUSED(tmr);\n${cbBody}\n}\nK_TIMER_DEFINE(g_${id}, ${id}_cb, NULL);`
    );
    initCode.push(`    k_timer_start(&g_${id}, K_MSEC(${Number(t.properties.initialDelayMs ?? p)}), K_MSEC(${p}));`);
    if (timerLogFlagNodes.has(t.id) && hasLogger) {
      pushLoopLine(
        t.id,
        `        if (g_${id}_log_req) {\n            g_${id}_log_req = false;\n            LOG_INF("${t.instanceName} tick");\n        }`
      );
    }
  });

  // Synthesize 1:1 combinational pin -> logic gate -> pin/LED polling chains inside Execution Region frames
  const emitLogicExprForNode = (
    frameId: string,
    nodeId: string,
    indent: string,
    emittedVars: Map<string, string>,
    chainLines: string[],
    visited: Set<string>,
    namesUsed: string[]
  ): string | null => {
    const cached = emittedVars.get(nodeId);
    if (cached) return cached;
    if (visited.has(nodeId)) return null;
    visited.add(nodeId);
    const n = nodes.find((x) => x.id === nodeId);
    if (!n) return null;
    const id = nodeIdent(n);

    if (n.type === 'pin') {
      const varName = `${id}_val`;
      chainLines.push(`${indent}const bool ${varName} = (gpio_pin_get_dt(&g_${id}) > 0);`);
      emittedVars.set(nodeId, varName);
      namesUsed.push(n.instanceName);
      return varName;
    }
    // Respect strict visual containment: logic gates moved outside this frame are NOT emitted inside it
    if (getContainingFrame(n)?.id !== frameId) return null;
    if (n.type === 'gpio_button') {
      const varName = `${id}_val`;
      chainLines.push(`${indent}const bool ${varName} = (gpio_pin_get_dt(&g_${id}) > 0);`);
      emittedVars.set(nodeId, varName);
      namesUsed.push(n.instanceName);
      return varName;
    }
    if (n.type === 'control_reg') {
      const varName = `${id}_bit0`;
      chainLines.push(`${indent}const bool ${varName} = ((g_${sanitizeIdent(n.instanceName)} & 0x01U) != 0U);`);
      emittedVars.set(nodeId, varName);
      namesUsed.push(n.instanceName);
      return varName;
    }
    if (n.type === 'not_gate') {
      const inEdge = edges.find((e) => e.target === nodeId);
      if (!inEdge) return null;
      const arg = emitLogicExprForNode(frameId, inEdge.source, indent, emittedVars, chainLines, visited, namesUsed);
      if (!arg) return null;
      const varName = `${id}_out`;
      chainLines.push(`${indent}const bool ${varName} = logic_not_eval(${arg});`);
      emittedVars.set(nodeId, varName);
      namesUsed.push(n.instanceName);
      return varName;
    }
    if (n.type === 'and_gate' || n.type === 'or_gate') {
      const inA = edges.find((e) => e.target === nodeId && e.targetPort === 'a');
      const inB = edges.find((e) => e.target === nodeId && e.targetPort === 'b');
      if (!inA || !inB) return null;
      const argA = emitLogicExprForNode(frameId, inA.source, indent, emittedVars, chainLines, visited, namesUsed);
      const argB = emitLogicExprForNode(frameId, inB.source, indent, emittedVars, chainLines, visited, namesUsed);
      if (!argA || !argB) return null;
      const varName = `${id}_out`;
      const fn = n.type === 'and_gate' ? 'logic_and_eval' : 'logic_or_eval';
      chainLines.push(`${indent}const bool ${varName} = ${fn}(${argA}, ${argB});`);
      emittedVars.set(nodeId, varName);
      namesUsed.push(n.instanceName);
      return varName;
    }
    if (n.type === 'schmitt') {
      const inEdge = edges.find((e) => e.target === nodeId);
      if (!inEdge) return null;
      const arg = emitLogicExprForNode(frameId, inEdge.source, indent, emittedVars, chainLines, visited, namesUsed);
      if (arg) namesUsed.push(n.instanceName);
      return arg;
    }
    return null;
  };

  for (const frame of frameNodes) {
    const insidePins = pinNodes.filter((p) => getContainingFrame(p)?.id === frame.id && frameOutputPins.has(p.id));
    const insideLeds = ledNodes.filter((l) => getContainingFrame(l)?.id === frame.id);
    const emittedVars = new Map<string, string>();
    const chainLines: string[] = [];

    for (const dst of insidePins) {
      const inEdge = edges.find((e) => e.target === dst.id);
      if (!inEdge) continue;
      const namesUsed: string[] = [];
      const exprVar = emitLogicExprForNode(frame.id, inEdge.source, '        ', emittedVars, chainLines, new Set<string>([dst.id]), namesUsed);
      if (!exprVar) continue;
      const dstId = nodeIdent(dst);
      namesUsed.push(dst.instanceName);
      chainLines.unshift(`        /* 1:1 Wire Chain: ${namesUsed.join(' -> ')} */`);
      chainLines.push(`        gpio_pin_set_dt(&g_${dstId}, ${exprVar} ? 1 : 0);`);
    }

    for (const led of insideLeds) {
      const inEdge = edges.find((e) => e.target === led.id && e.targetPort === 'in');
      if (!inEdge) continue;
      const src = nodes.find((x) => x.id === inEdge.source);
      if (!src || !['pin', 'not_gate', 'and_gate', 'or_gate', 'schmitt', 'control_reg'].includes(src.type)) continue;
      const namesUsed: string[] = [];
      const exprVar = emitLogicExprForNode(frame.id, inEdge.source, '        ', emittedVars, chainLines, new Set<string>([led.id]), namesUsed);
      if (!exprVar) continue;
      const ledId = nodeIdent(led);
      namesUsed.push(led.instanceName);
      chainLines.unshift(`        /* 1:1 Wire Chain: ${namesUsed.join(' -> ')} */`);
      chainLines.push(`        gpio_pin_set_dt(&g_${ledId}, ${exprVar} ? 1 : 0);`);
    }

    if (chainLines.length > 0) {
      const list = frameLoopLines.get(frame.id) ?? [];
      list.unshift(chainLines.join('\n'));
      frameLoopLines.set(frame.id, list);
    }
  }

  const netlistComments = edges.map(
    (e) => ` *   ${e.source}.${e.sourcePort} -> ${e.target}.${e.targetPort} (${e.signalType})`
  );
  const drcComment =
    drcErrors.length > 0
      ? ` * DRC WARNING: ${drcErrors.length} electrical/interconnect error(s):\n` +
        drcErrors.map((e) => ` *   [${e.code}] ${e.message}`).join('\n')
      : ` * DRC Status: PASS (0 errors)`;

  // Strip LOG_* statements strictly 1:1 when no Logger block exists on the schematic
  const stripLogCalls = (snippet: string): string => {
    if (hasLogger) return snippet;
    const withoutCalls = snippet
      .replace(/^\s*LOG_(?:INF|ERR|WRN|DBG)\([^;]*;\s*\r?\n?/gm, '')
      .replace(/\bLOG_(?:INF|ERR|WRN|DBG)\([^;]*;\s*/g, '')
      .replace(/\s*else\s*\{\s*\}/g, '');
    return withoutCalls;
  };

  const finalGlobals = globals.map(stripLogCalls).filter((s) => s.trim().length > 0);
  const finalInit = initCode.map(stripLogCalls).filter((s) => s.trim().length > 0);
  const finalLoop = loopCode.map(stripLogCalls).filter((s) => s.trim().length > 0);

  const reindent = (block: string, spaces: number) => {
    const lines = block.split('\n');
    const nonEmpty = lines.filter((l) => l.trim().length > 0);
    const minIndent = nonEmpty.reduce((min, l) => {
      const m = l.match(/^ */);
      return Math.min(min, m ? m[0].length : 0);
    }, Infinity);
    const base = Number.isFinite(minIndent) ? minIndent : 0;
    return lines
      .map((line) => (line.trim().length === 0 ? '' : `${' '.repeat(spaces)}${line.slice(base)}`))
      .join('\n');
  };

  const formatFrameBody = (frame: SchematicNode, bodyIndent: number): string => {
    const rawItems = (frameLoopLines.get(frame.id) ?? []).map(stripLogCalls).filter((s) => s.trim().length > 0);
    if (rawItems.length === 0) {
      return `${' '.repeat(bodyIndent)}/* No runnable blocks placed inside ${frame.instanceName} */`;
    }
    return rawItems.map((b) => reindent(b, bodyIndent)).join('\n');
  };

  const renderCondFrameBlock = (frame: SchematicNode, indentSpaces: number): string => {
    const ind = ' '.repeat(indentSpaces);
    const fid = nodeIdent(frame);
    const cond = sanitizeLoopCondition(String(frame.properties.condition ?? 'g_loop_active'));
    const delayMs = Math.max(1, Number(frame.properties.delayMs ?? 50));
    const maxIter = Math.max(0, Number(frame.properties.maxIterations ?? 0));
    const iterDecl = maxIter > 0 ? `${ind}uint32_t ${fid}_iter = 0U;\n` : '';
    const whileCond = maxIter > 0 ? `(${cond}) && (${fid}_iter++ < ${maxIter}U)` : cond;
    const body = formatFrameBody(frame, indentSpaces + 4);
    return (
      `${ind}/* Execution Region: ${frame.instanceName} (WHILE conditional) */\n` +
      iterDecl +
      `${ind}while (${whileCond}) {\n` +
      `${body}\n` +
      `${ind}    k_msleep(${delayMs});\n` +
      `${ind}}`
    );
  };

  const foreverFrames = frameNodes.filter((f) => !isConditionalFrame(f));
  const condFrames = frameNodes.filter((f) => isConditionalFrame(f));
  const topLevelCondFrames = condFrames.filter((cf) => !foreverFrames.some((ff) => isNodeInsideFrame(cf, ff)));

  const logLevelMacroMap = ['LOG_LEVEL_NONE', 'LOG_LEVEL_ERR', 'LOG_LEVEL_WRN', 'LOG_LEVEL_INF', 'LOG_LEVEL_DBG'];
  const logLevelMacro = logLevelMacroMap[logLevel] ?? 'LOG_LEVEL_INF';
  const logRegisterLine = hasLogger
    ? `LOG_MODULE_REGISTER(${safeProject}, ${logLevelMacro});\n\n`
    : '';
  const bootLogLine = hasLogger
    ? `    LOG_INF("Booting ${projectName} on nRF52840 ProMicro (%zu blocks, %zu pins)", ${nodes.length}U, ${pinMappings.length}U);\n\n`
    : '';
  const btnEventCounterExpr =
    btnNodes.length > 0
      ? `g_${nodeIdent(btnNodes[0])}_events`
      : btnEntries.length > 0
      ? 'g_button_events'
      : '0U';
  const statusRegLoopLine = statusRegNodes[0]
    ? `        if (g_${sanitizeIdent(statusRegNodes[0].instanceName)} & 0x01U) {\n            g_${sanitizeIdent(statusRegNodes[0].instanceName)} &= ~0x01U;${
        hasLogger
          ? `\n            LOG_INF("Event captured (count=%u)", ${btnEventCounterExpr});`
          : ''
      }\n        }`
    : '';

  const preMainLoops = topLevelCondFrames.map((cf) => renderCondFrameBlock(cf, 4)).join('\n\n');
  let mainWhileBlock: string;
  if (foreverFrames.length > 0) {
    const primaryFrame = foreverFrames[0];
    const mainDelayMs = Math.max(1, Number(primaryFrame.properties.delayMs ?? 20));
    const sections: string[] = [];
    for (const ff of foreverFrames) {
      const header = foreverFrames.length > 1 ? `        /* Execution Region: ${ff.instanceName} (WHILE (1)) */\n` : '';
      sections.push(`${header}${formatFrameBody(ff, 8)}`);
      const nestedConds = condFrames.filter((cf) => isNodeInsideFrame(cf, ff));
      for (const ncf of nestedConds) {
        sections.push(renderCondFrameBlock(ncf, 8));
      }
    }
    if (finalLoop.length > 0) {
      sections.push(`        /* Outside execution frames (default main loop) */\n${finalLoop.join('\n')}`);
    }
    if (statusRegLoopLine) sections.push(statusRegLoopLine);
    mainWhileBlock =
      `${preMainLoops ? `${preMainLoops}\n\n` : ''}` +
      `    /* Execution Region: ${primaryFrame.instanceName} (WHILE (1)) */\n` +
      `    while (true) {\n` +
      `${sections.join('\n')}\n` +
      `        k_msleep(${mainDelayMs});\n` +
      `    }`;
  } else {
    mainWhileBlock =
      `${preMainLoops ? `${preMainLoops}\n\n` : ''}` +
      `    while (true) {\n` +
      `${finalLoop.join('\n') || '        /* Main RTOS idle loop */'}\n` +
      `${statusRegLoopLine ? `${statusRegLoopLine}\n` : ''}` +
      `        k_msleep(100);\n` +
      `    }`;
  }

  const mainCpp = `/*
 * ${projectName} — Synthesized 1:1 from main.cysch
 * Target: nRF52840 ProMicro (nrf52840_qiaa) | nRF Connect SDK (Zephyr C++17)
${drcComment}
 *
 * Connected Schematic Netlist (${edges.length} wires):
${netlistComments.join('\n') || ' *   (no wires connected)'}
 */

${Array.from(includeSet).join('\n')}

${logRegisterLine}${finalGlobals.join('\n\n')}${finalGlobals.length > 0 ? '\n\n' : ''}int main(void)
{
${bootLogLine}${finalInit.join('\n\n') || '    /* No hardware peripherals placed on schematic yet */'}

${mainWhileBlock}

    return 0;
}
`;

  // ==================== 5. CMakeLists.txt ====================
  const cmakeLists = [
    `cmake_minimum_required(VERSION 3.20.0)`,
    ``,
    `set(DTC_OVERLAY_FILE "\${CMAKE_CURRENT_SOURCE_DIR}/boards/nrf52840_promicro.overlay")`,
    `find_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})`,
    `project(${safeProject} LANGUAGES C CXX)`,
    ``,
    `target_sources(app PRIVATE src/main.cpp)`,
    `target_compile_features(app PRIVATE cxx_std_17)`,
  ].join('\n');

  // ==================== 6. west.yml (nRF Connect SDK v2.7.0) ====================
  const westYml = [
    `manifest:`,
    `  remotes:`,
    `    - name: ncs`,
    `      url-base: https://github.com/nrfconnect`,
    `  projects:`,
    `    - name: nrf`,
    `      remote: ncs`,
    `      repo-path: sdk-nrf`,
    `      revision: v2.7.0`,
    `      import: true`,
    `  self:`,
    `    path: ${safeProject}`,
  ].join('\n');

  // ==================== 7. README.md ====================
  const readmeMd = [
    `# ${projectName}`,
    ``,
    `Generated by **Zephyr Creator Studio** targeting **nRF52840 ProMicro** with **nRF Connect SDK (NCS v2.7+)** backend.`,
    ``,
    `## Build & Flash locally with West (NCS)`,
    ``,
    `\`\`\`bash`,
    `# 1. Verify / install nRF Connect SDK / Zephyr toolchain:`,
    `./scripts/setup-zephyr.sh     # Linux / macOS`,
    `./scripts/setup-zephyr.ps1    # Windows PowerShell`,
    ``,
    `# 2. Build firmware (nRF Connect SDK v2.7+ target syntax):`,
    `west build -p auto -b nrf52840dk/nrf52840 . -- -DDTC_OVERLAY_FILE=boards/nrf52840_promicro.overlay`,
    ``,
    `# Or for nice!nano v2 compatible Pro Micro boards:`,
    `west build -p auto -b nice_nano_v2 . -- -DDTC_OVERLAY_FILE=boards/nrf52840_promicro.overlay`,
    ``,
    `# 3. Flash via UF2 / J-Link / SWD:`,
    `west flash`,
    `\`\`\``,
    ``,
    `> **DRC Check at generation time**: ${drcErrors.length} error(s), ${drcProblems.filter((p) => p.severity === 'warning').length} warning(s).`,
  ].join('\n');

  const files: GeneratedFile[] = [
    { path: 'src/main.cpp', language: 'cpp', content: mainCpp, description: 'C++17 nRF Connect SDK / Zephyr firmware' },
    { path: 'boards/nrf52840_promicro.overlay', language: 'dts', content: overlayContent, description: 'DeviceTree overlay & pinctrl' },
    { path: 'zephyr/devicetree_generated.h', language: 'c', content: dtHeader, description: 'Resolved devicetree preview macros' },
    { path: 'prj.conf', language: 'ini', content: kconfig.join('\n'), description: 'nRF Connect SDK Kconfig flags' },
    { path: 'CMakeLists.txt', language: 'cmake', content: cmakeLists, description: 'West / CMake build script' },
    { path: 'west.yml', language: 'yaml', content: westYml, description: 'nRF Connect SDK v2.7.0 west manifest' },
    { path: 'README.md', language: 'md', content: readmeMd, description: 'Local NCS build & flash guide' },
  ];

  const mem = estimateMemoryFootprint(canvasState);

  return {
    projectId,
    generatedAt: new Date().toISOString(),
    files,
    kconfigFlags,
    summary: {
      peripherals: nodes.filter((n) => !['pin', 'ref'].includes(n.category)).length,
      activePins: pinMappings.length,
      wires: edges.length,
      flashEstimateBytes: mem.flashBytes,
      flashPercent: mem.flashPercent,
      sramEstimateBytes: mem.sramBytes,
      sramPercent: mem.sramPercent,
    },
  };
}
