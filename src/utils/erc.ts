import { getPadSpec } from '../data/componentLibrary';
import { detectParallelWireOverlaps } from './wireRouter';
import { validateWireConnection } from './wireRules';
import type { CanvasState, ErcProblem, PinMappingRecord } from '../types/schematic';

export function runElectricalRuleCheck(
  canvasState: CanvasState,
  pinMappings: PinMappingRecord[]
): ErcProblem[] {
  const problems: ErcProblem[] = [];

  const nfctActive = canvasState.nodes.some((n) => n.type === 'nfct');

  // 1. Duplicate GPIO pin assignments
  const seenPins = new Map<string, string[]>();
  for (const pm of pinMappings) {
    const existing = seenPins.get(pm.gpioPin) ?? [];
    existing.push(pm.alias);
    seenPins.set(pm.gpioPin, existing);
  }
  for (const [pin, aliases] of seenPins.entries()) {
    if (aliases.length > 1) {
      problems.push({
        id: `pin_conflict_${pin}`,
        severity: 'error',
        code: 'ERC-101',
        message: `GPIO conflict on ${pin}: assigned to ${aliases.join(' and ')}.`,
      });
    }
  }

  // 2. Real SAADC AIN & NFC-A pad validation (nRF52840 Pro Micro ONLY exposes AIN0/P0.02, AIN5/P0.29, AIN7/P0.31)
  for (const pm of pinMappings) {
    const pad = getPadSpec(pm.gpioPin);
    if (!pad) {
      problems.push({
        id: `unknown_pad_${pm.gpioPin}_${pm.alias}`,
        severity: 'error',
        code: 'PIN-102',
        message: `${pm.alias} is assigned to ${pm.gpioPin}, which is not exposed on nRF52840 Pro Micro.`,
        nodeId: pm.peripheralNodeId,
      });
      continue;
    }

    const node = canvasState.nodes.find((n) => n.id === pm.peripheralNodeId);
    const isAnalog =
      node?.type === 'adc' ||
      node?.type === 'battery_mon' ||
      node?.type === 'comp' ||
      /adc|saadc|bat|comp/i.test(pm.alias);

    if (isAnalog && pad.saadcAin === undefined) {
      problems.push({
        id: `saadc_invalid_${pm.alias}`,
        severity: 'error',
        code: 'SAADC-103',
        message: `${pm.alias} (${pm.gpioPin}) does not support hardware SAADC/LPCOMP! Use P0.02 (AIN0), P0.29 (AIN5), or P0.31 (AIN7).`,
        nodeId: pm.peripheralNodeId,
      });
    }

    if (pad.requiresNfcAsGpio) {
      if (nfctActive) {
        problems.push({
          id: `nfc_conflict_${pm.gpioPin}`,
          severity: 'error',
          code: 'NFC-105',
          message: `Pin ${pm.gpioPin} (${pm.alias}) conflicts with active NFC-A Tag block (requires dedicated P0.09/P0.10).`,
          nodeId: pm.peripheralNodeId,
        });
      } else {
        problems.push({
          id: `nfc_gpio_${pm.gpioPin}`,
          severity: 'info',
          code: 'UICR-104',
          message: `${pm.alias} uses NFC pad ${pm.gpioPin}. Code generator will emit nfct-pins-as-gpios in UICR automatically.`,
          nodeId: pm.peripheralNodeId,
        });
      }
    }
  }

  // 3. Direct block property analog pin checks (even if not in pinMappings table yet)
  for (const n of canvasState.nodes) {
    if (n.type === 'adc' || n.type === 'battery_mon' || n.type === 'comp') {
      const pin = String(n.properties.gpioPin ?? '');
      const pad = getPadSpec(pin);
      if (pin && (!pad || pad.saadcAin === undefined)) {
        problems.push({
          id: `prop_saadc_${n.id}`,
          severity: 'error',
          code: 'SAADC-103',
          message: `${n.instanceName} gpioPin (${pin}) lacks hardware AIN! Choose P0.02 (AIN0), P0.29 (AIN5), or P0.31 (AIN7).`,
          nodeId: n.id,
        });
      }
    }
  }

  // 4. Real nRF52840 shared peripheral base address & duplicate instance conflicts
  const usedBase = new Map<string, string[]>();
  const usedInstance = new Map<string, string[]>();
  for (const n of canvasState.nodes) {
    if (n.type === 'pin' || n.category === 'ref' || n.category === 'gate' || n.category === 'frame') continue;
    const dev = String(n.properties.zephyrDevice ?? '').trim();
    if (!dev) continue;

    if (dev === 'i2c0' || dev === 'spi0') {
      const list = usedBase.get('0x40003000 (TWIM0/SPIM0)') ?? [];
      list.push(`${n.instanceName} (${dev})`);
      usedBase.set('0x40003000 (TWIM0/SPIM0)', list);
    }
    if (dev === 'i2c1' || dev === 'spi1') {
      const list = usedBase.get('0x40004000 (TWIM1/SPIM1)') ?? [];
      list.push(`${n.instanceName} (${dev})`);
      usedBase.set('0x40004000 (TWIM1/SPIM1)', list);
    }

    if (/^(pwm[0-3]|uart[01]|i2c[01]|spi[0-3]|timer[1-4]|rtc[02]|pdm0|i2s0|qdec0|wdt0)$/.test(dev)) {
      const list = usedInstance.get(dev) ?? [];
      list.push(n.instanceName);
      usedInstance.set(dev, list);
    }

    if (n.type === 'ws2812') {
      const spiInst = String(n.properties.spiInstance ?? 'spi1');
      const list = usedInstance.get(spiInst) ?? [];
      list.push(`${n.instanceName} (WS2812)`);
      usedInstance.set(spiInst, list);
    }
  }
  for (const [addr, users] of usedBase.entries()) {
    if (users.length > 1) {
      problems.push({
        id: `addr_conflict_${addr}`,
        severity: 'error',
        code: 'HW-201',
        message: `Shared peripheral address ${addr} conflict: ${users.join(' & ')}. Move one to another instance (e.g. spi1/i2c1/spi2).`,
      });
    }
  }
  for (const [inst, users] of usedInstance.entries()) {
    if (users.length > 1) {
      problems.push({
        id: `inst_conflict_${inst}`,
        severity: 'error',
        code: 'HW-202',
        message: `Duplicate peripheral instance "${inst}" claimed by: ${users.join(' & ')}. Assign unique hardware instances.`,
      });
    }
  }

  // 5. Bootloader conflict check (MCUboot vs stock UF2 nice!nano bootloader)
  const hasMcuboot = canvasState.nodes.some((n) => n.type === 'mcuboot' || n.type === 'mcumgr_ble' || n.type === 'mcumgr_usb');
  const hasUf2 = canvasState.nodes.some((n) => n.type === 'nrf_dfu');
  if (hasMcuboot && hasUf2) {
    problems.push({
      id: 'ota_uf2_conflict',
      severity: 'warning',
      code: 'OTA-205',
      message: 'Both MCUboot/MCUmgr and UF2 Bootloader Compat are enabled. MCUboot uses slot0 partitioning; UF2 expects stock nice!nano bootloader.',
    });
  }

  // 6. Wire Interconnect DRC validation (direction, signal domain, analog pad matching)
  for (const edge of canvasState.edges) {
    const srcNode = canvasState.nodes.find((n) => n.id === edge.source);
    const tgtNode = canvasState.nodes.find((n) => n.id === edge.target);
    if (!srcNode || !tgtNode) {
      problems.push({
        id: `dangling_edge_${edge.id}`,
        severity: 'error',
        code: 'DRC-NET-02',
        message: `Broken wire "${edge.id}" references a missing schematic node.`,
      });
      continue;
    }
    const srcPort = srcNode.ports.find((p) => p.id === edge.sourcePort);
    const tgtPort = tgtNode.ports.find((p) => p.id === edge.targetPort);
    if (!srcPort || !tgtPort) {
      problems.push({
        id: `dangling_port_${edge.id}`,
        severity: 'error',
        code: 'DRC-NET-03',
        message: `Broken wire "${edge.id}" references a missing port (${edge.source}.${edge.sourcePort} -> ${edge.target}.${edge.targetPort}).`,
        nodeId: srcNode.id,
      });
      continue;
    }
    const res = validateWireConnection(srcNode, srcPort, tgtNode, tgtPort);
    if (!res.valid) {
      problems.push({
        id: `wire_drc_${edge.id}`,
        severity: res.severity ?? 'error',
        code: res.code ?? 'DRC-SIG-01',
        message: res.message ?? `Incompatible wire connection on ${edge.id}.`,
        nodeId: srcNode.id,
      });
    }
  }

  // 7. PWM / Servo / Buzzer frequency bounds
  for (const n of canvasState.nodes.filter((x) => ['pwm', 'servo', 'buzzer'].includes(x.type))) {
    const freq = Number(n.properties.frequencyHz ?? 10000);
    if (freq < 1 || freq > 8_000_000) {
      problems.push({
        id: `pwm_freq_${n.id}`,
        severity: 'error',
        code: 'PWM-301',
        message: `${n.instanceName} frequency (${freq} Hz) is outside nRF52840 PWM range (1 Hz – 8 MHz).`,
        nodeId: n.id,
      });
    }
  }

  // 8. ADC resolution & I2C bitrate sanity
  for (const adc of canvasState.nodes.filter((n) => n.type === 'adc')) {
    const res = Number(adc.properties.resolutionBits ?? 12);
    if (![8, 10, 12, 14].includes(res)) {
      problems.push({
        id: `adc_res_${adc.id}`,
        severity: 'error',
        code: 'SAADC-302',
        message: `${adc.instanceName} resolution (${res}-bit) is unsupported on nRF52840 SAADC (valid: 8, 10, 12, 14).`,
        nodeId: adc.id,
      });
    }
  }
  for (const i2c of canvasState.nodes.filter((n) => n.type === 'i2c')) {
    const spd = Number(i2c.properties.speedKhz ?? 400);
    if (![100, 400].includes(spd)) {
      problems.push({
        id: `i2c_spd_${i2c.id}`,
        severity: 'warning',
        code: 'I2C-303',
        message: `${i2c.instanceName} speed (${spd} kHz) is non-standard for nRF52840 TWIM (use 100 or 400 kHz).`,
        nodeId: i2c.id,
      });
    }
  }

  // 9. Parallel overlapping wires between different nets
  const overlaps = detectParallelWireOverlaps(canvasState);
  for (const ov of overlaps.slice(0, 6)) {
    problems.push({
      id: `wire_ov_${ov.edgeA}_${ov.edgeB}`,
      severity: 'warning',
      code: 'ROUTE-401',
      message: `Parallel wire overlap detected between nets ${ov.edgeA} and ${ov.edgeB} (${ov.orientation} @ ${ov.coord}px).`,
    });
  }

  // 10. Floating hardware components
  const connectedIds = new Set<string>();
  for (const e of canvasState.edges) {
    connectedIds.add(e.source);
    connectedIds.add(e.target);
  }
  for (const n of canvasState.nodes) {
    if (['ref', 'rtos', 'wireless', 'frame'].includes(n.category) || n.ports.length === 0) continue;
    if (!connectedIds.has(n.id) && n.type !== 'control_reg') {
      problems.push({
        id: `floating_${n.id}`,
        severity: 'warning',
        code: 'ERC-202',
        message: `Component ${n.instanceName} has no connected wires on the schematic.`,
        nodeId: n.id,
      });
    }
  }

  return problems;
}
