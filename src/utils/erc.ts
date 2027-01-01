import { getPadSpec } from '../data/componentLibrary';
import { detectParallelWireOverlaps } from './wireRouter';
import { validateWireConnection } from './wireRules';
import type { CanvasState, ErcProblem, PinMappingRecord } from '../types/schematic';

export interface RequiredPortRule {
  /** All listed ports must have at least one connected edge. */
  ports?: Array<{ port: string; suggestTarget: string }>;
  /** At least one port in this group must be connected. */
  oneOf?: Array<{ ports: string[]; suggestTarget: string }>;
}

/**
 * Mandatory interconnect contract per component type (enforced as DRC-REQ-01).
 * Ports omitted from this map are intentionally optional and may remain unconnected.
 */
export const REQUIRED_PORT_RULES: Record<string, RequiredPortRule> = {
  gpio_led: {
    ports: [{ port: 'in', suggestTarget: 'a trigger or digital output (e.g. k_timer.tick, gpio_button.out, not_gate.y, pwm.pwm1)' }],
  },
  gpio_button: {
    oneOf: [{ ports: ['irq', 'out'], suggestTarget: 'an interrupt/digital sink (e.g. gpio_led.in, schmitt.in, logger.in, ble_hid.key, smf.evt)' }],
  },
  pwm: {
    ports: [{ port: 'pwm1', suggestTarget: 'a PWM-capable GPIO Pin (pin.in)' }],
  },
  servo: {
    ports: [{ port: 'pwm', suggestTarget: 'a PWM-capable GPIO Pin (pin.in)' }],
  },
  buzzer: {
    ports: [{ port: 'pwm', suggestTarget: 'a PWM-capable GPIO Pin (pin.in)' }],
  },
  ws2812: {
    ports: [{ port: 'din', suggestTarget: 'a SPI data GPIO Pin (pin.in)' }],
  },
  uart: {
    ports: [
      { port: 'tx', suggestTarget: 'a UART TX GPIO Pin (pin.in)' },
      { port: 'rx', suggestTarget: 'a UART RX GPIO Pin (pin.out)' },
    ],
  },
  i2c: {
    ports: [
      { port: 'sda', suggestTarget: 'an I2C SDA GPIO Pin (pin.in/bidir)' },
      { port: 'scl', suggestTarget: 'an I2C SCL GPIO Pin (pin.in)' },
    ],
  },
  spi: {
    ports: [
      { port: 'sck', suggestTarget: 'an SPI SCK GPIO Pin (pin.in)' },
      { port: 'mosi', suggestTarget: 'an SPI MOSI GPIO Pin (pin.in)' },
      { port: 'miso', suggestTarget: 'an SPI MISO GPIO Pin (pin.out)' },
    ],
  },
  adc: {
    ports: [{ port: 'v_in_p', suggestTarget: 'an SAADC-capable GPIO Pin (P0.02/AIN0, P0.29/AIN5, or P0.31/AIN7)' }],
  },
  battery_mon: {
    ports: [{ port: 'vbat', suggestTarget: 'an SAADC-capable GPIO Pin (P0.02/AIN0, P0.29/AIN5, or P0.31/AIN7)' }],
  },
  comp: {
    ports: [{ port: 'vin', suggestTarget: 'an SAADC/LPCOMP-capable GPIO Pin (P0.02/AIN0, P0.29/AIN5, or P0.31/AIN7)' }],
  },
  pdm: {
    ports: [
      { port: 'clk', suggestTarget: 'a PDM CLK GPIO Pin (pin.in)' },
      { port: 'din', suggestTarget: 'a PDM DIN GPIO Pin (pin.out)' },
    ],
  },
  i2s: {
    ports: [
      { port: 'sck', suggestTarget: 'an I2S SCK GPIO Pin (pin.in)' },
      { port: 'lrck', suggestTarget: 'an I2S LRCK GPIO Pin (pin.in)' },
      { port: 'sdout', suggestTarget: 'an I2S SDOUT GPIO Pin (pin.in)' },
    ],
  },
  qdec: {
    ports: [
      { port: 'a', suggestTarget: 'a quadrature Phase-A GPIO Pin (pin.out)' },
      { port: 'b', suggestTarget: 'a quadrature Phase-B GPIO Pin (pin.out)' },
    ],
  },
  shell: {
    ports: [{ port: 'uart', suggestTarget: 'a serial console bus output (e.g. usb_cdc.cdc or uart.tx)' }],
  },
  logger: {
    ports: [{ port: 'in', suggestTarget: 'a data or event source (e.g. k_timer.tick, uart.rx_data, i2c.rx_data, temp_sensor.sample)' }],
  },
  text_const: {
    ports: [{ port: 'out', suggestTarget: 'a TX/data sink (e.g. uart.tx_data, logger.in, ble_nus.tx, k_msgq.put, zbus.pub)' }],
  },
  and_gate: {
    ports: [
      { port: 'a', suggestTarget: 'a digital/clock output' },
      { port: 'b', suggestTarget: 'a digital/clock output' },
      { port: 'y', suggestTarget: 'a digital input (e.g. dff.d_in, gpio_led.in, or another gate)' },
    ],
  },
  or_gate: {
    ports: [
      { port: 'a', suggestTarget: 'a digital/clock output' },
      { port: 'b', suggestTarget: 'a digital/clock output' },
      { port: 'y', suggestTarget: 'a digital input (e.g. dff.d_in, gpio_led.in, or another gate)' },
    ],
  },
  not_gate: {
    ports: [
      { port: 'a', suggestTarget: 'a digital input source (e.g. gpio_button.out)' },
      { port: 'y', suggestTarget: 'a digital sink (e.g. gpio_led.in or another gate)' },
    ],
  },
  schmitt: {
    ports: [
      { port: 'in', suggestTarget: 'a digital input source (e.g. pin.out or gpio_button.out)' },
      { port: 'out', suggestTarget: 'a digital sink (e.g. gpio_led.in or counter.reset)' },
    ],
  },
  dff: {
    ports: [
      { port: 'd_in', suggestTarget: 'a digital logic output (e.g. and_gate.y)' },
      { port: 'q_out', suggestTarget: 'a digital sink (e.g. status_reg.status_1 or gpio_led.in)' },
    ],
  },
  counter: {
    ports: [{ port: 'count', suggestTarget: 'a digital pulse/clock output (e.g. pwm.un or gpio_button.out)' }],
  },
  rtc: {
    ports: [{ port: 'alarm', suggestTarget: 'an interrupt sink (e.g. logger.in, system_off.enter, k_work.submit)' }],
  },
  watchdog: {
    ports: [{ port: 'feed', suggestTarget: 'a periodic trigger output (e.g. k_timer.tick)' }],
  },
  system_off: {
    ports: [{ port: 'enter', suggestTarget: 'an interrupt trigger (e.g. gpio_button.irq or rtc.alarm)' }],
  },
  ppi_link: {
    ports: [
      { port: 'evt', suggestTarget: 'a hardware event/interrupt output' },
      { port: 'task', suggestTarget: 'a digital task input' },
    ],
  },
  k_msgq: {
    ports: [
      { port: 'put', suggestTarget: 'a producer output (e.g. k_thread.out, adc.sample, uart.rx_data, text_const.out)' },
      { port: 'get', suggestTarget: 'a consumer input (e.g. logger.in, uart.tx_data, ble_nus.tx)' },
    ],
  },
  zbus: {
    ports: [
      { port: 'pub', suggestTarget: 'a publisher output (e.g. temp_sensor.sample, adc.sample, uart.rx_data, text_const.out)' },
      { port: 'sub', suggestTarget: 'a subscriber input (e.g. logger.in, uart.tx_data, ble_nus.tx)' },
    ],
  },
  k_work: {
    ports: [{ port: 'submit', suggestTarget: 'an interrupt trigger (e.g. k_timer.tick or gpio_button.irq)' }],
  },
  smf: {
    ports: [{ port: 'evt', suggestTarget: 'an interrupt trigger (e.g. gpio_button.irq or k_timer.tick)' }],
  },
  usb_hid: {
    ports: [{ port: 'trig', suggestTarget: 'an interrupt trigger (e.g. gpio_button.irq or k_timer.tick)' }],
  },
  ble_hid: {
    ports: [{ port: 'key', suggestTarget: 'an interrupt trigger (e.g. gpio_button.irq)' }],
  },
  ble_hrs: {
    ports: [{ port: 'bpm', suggestTarget: 'a bus data producer (e.g. adc.sample or temp_sensor.sample)' }],
  },
  ble_bas: {
    ports: [{ port: 'pct', suggestTarget: 'a battery voltage producer (e.g. battery_mon.mv)' }],
  },
  ble_beacon: {
    ports: [{ port: 'trig', suggestTarget: 'an interrupt trigger (e.g. k_timer.tick)' }],
  },
  crypto_cc310: {
    ports: [{ port: 'in', suggestTarget: 'a bus data source (e.g. rng.out, uart.rx_data, or k_msgq.get)' }],
  },
  nvs: {
    ports: [{ port: 'write', suggestTarget: 'a bus data source (e.g. adc.sample, temp_sensor.sample, or uart.rx_data)' }],
  },
  littlefs: {
    ports: [{ port: 'io', suggestTarget: 'a bus data source (e.g. temp_sensor.sample, adc.sample, or uart.rx_data)' }],
  },
  esb: {
    ports: [{ port: 'tx', suggestTarget: 'a bus data source (e.g. adc.sample, uart.rx_data, or k_msgq.get)' }],
  },
  mcumgr_ble: {
    ports: [{ port: 'bt', suggestTarget: 'a BLE GATT output (e.g. ble_peripheral.gatt)' }],
  },
  mcumgr_usb: {
    ports: [{ port: 'usb', suggestTarget: 'a USB CDC output (e.g. usb_cdc.cdc)' }],
  },
};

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
    } else if (edge.signalType !== res.resolvedSignalType) {
      problems.push({
        id: `wire_sig_exact_${edge.id}`,
        severity: 'error',
        code: 'DRC-SIG-03',
        message: `Signal type mismatch on wire "${edge.id}" (${srcNode.instanceName}.${srcPort.id} -> ${tgtNode.instanceName}.${tgtPort.id}): declared "${edge.signalType}" but resolved electrical type is "${res.resolvedSignalType}".`,
        nodeId: srcNode.id,
      });
    }
  }

  // 6b. Required port interconnect check (DRC-REQ-01) & UART send->tx_data external payload check (DRC-UART-TX)
  const connectedPortsByNode = new Map<string, Set<string>>();
  for (const edge of canvasState.edges) {
    let srcSet = connectedPortsByNode.get(edge.source);
    if (!srcSet) {
      srcSet = new Set<string>();
      connectedPortsByNode.set(edge.source, srcSet);
    }
    srcSet.add(edge.sourcePort);

    let tgtSet = connectedPortsByNode.get(edge.target);
    if (!tgtSet) {
      tgtSet = new Set<string>();
      connectedPortsByNode.set(edge.target, tgtSet);
    }
    tgtSet.add(edge.targetPort);
  }
  for (const node of canvasState.nodes) {
    const rule = REQUIRED_PORT_RULES[node.type];
    const portSet = connectedPortsByNode.get(node.id) ?? new Set<string>();
    if (rule?.ports) {
      for (const req of rule.ports) {
        if (!portSet.has(req.port)) {
          problems.push({
            id: `req_port_${node.id}_${req.port}`,
            severity: 'error',
            code: 'DRC-REQ-01',
            message: `Required port ${node.instanceName}.${req.port} is unconnected. Connect it to ${req.suggestTarget}.`,
            nodeId: node.id,
          });
        }
      }
    }
    if (rule?.oneOf) {
      for (const group of rule.oneOf) {
        if (!group.ports.some((p) => portSet.has(p))) {
          problems.push({
            id: `req_oneof_${node.id}_${group.ports.join('_')}`,
            severity: 'error',
            code: 'DRC-REQ-01',
            message: `${node.instanceName} requires at least one of [${group.ports.join(', ')}] connected to ${group.suggestTarget}.`,
            nodeId: node.id,
          });
        }
      }
    }
    if (node.type === 'uart' && portSet.has('send') && !portSet.has('tx_data')) {
      problems.push({
        id: `uart_tx_missing_${node.id}`,
        severity: 'error',
        code: 'DRC-UART-TX',
        message: `${node.instanceName}.send is triggered, but ${node.instanceName}.tx_data has no external data source. Connect Text Message Source.out, ADC.sample, I2C.rx_data, SPI.rx_data, BLE_NUS.rx, or another UART.rx_data to ${node.instanceName}.tx_data.`,
        nodeId: node.id,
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

  // 11. Duplicate singleton peripherals (HW-203)
  const singletonTypes = new Set([
    'temp_sensor',
    'comp',
    'rng',
    'watchdog',
    'usb_hid',
    'ppi_link',
    'nvs',
    'system_off',
    'retained_mem',
    'shell',
    'ble_hid',
    'nfct',
    'ble_nus',
  ]);
  const singletonCounts = new Map<string, string[]>();
  for (const n of canvasState.nodes) {
    if (!singletonTypes.has(n.type)) continue;
    const list = singletonCounts.get(n.type) ?? [];
    list.push(n.instanceName);
    singletonCounts.set(n.type, list);
  }
  for (const [stype, names] of singletonCounts.entries()) {
    if (names.length > 1) {
      problems.push({
        id: `singleton_${stype}`,
        severity: 'error',
        code: 'HW-203',
        message: `Hardware/subsystem "${stype}" can only be instantiated once, found: ${names.join(', ')}.`,
      });
    }
  }

  // 12. Shared storage_partition collision (FS-206)
  const hasLittlefs = canvasState.nodes.some((n) => n.type === 'littlefs');
  const hasNvsOrSettings = canvasState.nodes.some((n) => n.type === 'nvs' || n.type === 'settings');
  if (hasLittlefs && hasNvsOrSettings) {
    problems.push({
      id: 'storage_partition_collision',
      severity: 'warning',
      code: 'FS-206',
      message: 'LittleFS and NVS/Settings both mount &storage_partition by default. Assign separate flash partitions before building.',
    });
  }

  // 13. Console collision when both UART and USB CDC are present (CON-207)
  const hasUart = canvasState.nodes.some((n) => n.type === 'uart');
  const hasUsbCdc = canvasState.nodes.some((n) => n.type === 'usb_cdc');
  if (hasUart && hasUsbCdc) {
    problems.push({
      id: 'console_collision_uart_usb',
      severity: 'info',
      code: 'CON-207',
      message: 'Both UART and USB CDC are active. Wire USB_CDC -> Shell to route console over USB, otherwise UART0 is chosen as zephyr,console.',
    });
  }

  // 14. Servo pulse width bounds (PWM-304)
  for (const s of canvasState.nodes.filter((n) => n.type === 'servo')) {
    const minUs = Number(s.properties.minPulseUs ?? 1000);
    const maxUs = Number(s.properties.maxPulseUs ?? 2000);
    if (!Number.isFinite(minUs) || !Number.isFinite(maxUs) || minUs >= maxUs) {
      problems.push({
        id: `servo_pulse_${s.id}`,
        severity: 'error',
        code: 'PWM-304',
        message: `${s.instanceName} pulse range is invalid (minPulseUs=${minUs} >= maxPulseUs=${maxUs}).`,
        nodeId: s.id,
      });
    }
  }

  // 15. k_msgq size and 4-byte alignment check (RTOS-305)
  for (const mq of canvasState.nodes.filter((n) => n.type === 'k_msgq')) {
    const msgSize = Number(mq.properties.msgSizeBytes ?? 8);
    if (!Number.isFinite(msgSize) || msgSize < 4 || msgSize % 4 !== 0) {
      problems.push({
        id: `msgq_align_${mq.id}`,
        severity: 'warning',
        code: 'RTOS-305',
        message: `${mq.instanceName} msgSizeBytes (${msgSize}) should be >= 4 and a multiple of 4 bytes; generator will round up for safe alignment.`,
        nodeId: mq.id,
      });
    }
  }

  // 16. Duplicate instanceName check across schematic blocks (ERC-106)
  const seenNames = new Map<string, string[]>();
  for (const n of canvasState.nodes) {
    if (n.category === 'ref' || n.category === 'frame') continue;
    const key = n.instanceName.trim();
    if (!key) continue;
    const list = seenNames.get(key) ?? [];
    list.push(n.id);
    seenNames.set(key, list);
  }
  for (const [name, ids] of seenNames.entries()) {
    if (ids.length > 1) {
      problems.push({
        id: `dup_name_${name}`,
        severity: 'error',
        code: 'ERC-106',
        message: `Duplicate instance name "${name}" used by ${ids.length} blocks. Rename each block to a unique C identifier.`,
        nodeId: ids[1],
      });
    }
  }

  // 17. Top-level conditional while_cond execution warning (LOOP-306)
  const foreverFrames = canvasState.nodes.filter(
    (f) => f.category === 'frame' && f.type !== 'while_cond' && String(f.properties.loopMode ?? 'forever') !== 'conditional'
  );
  const topCondFrames = canvasState.nodes.filter((f) => {
    const isCond = f.category === 'frame' && (f.type === 'while_cond' || String(f.properties.loopMode ?? 'forever') === 'conditional');
    if (!isCond) return false;
    return !foreverFrames.some(
      (ff) =>
        f.x >= ff.x &&
        f.y >= ff.y &&
        f.x + (f.width ?? 200) <= ff.x + (ff.width ?? 400) &&
        f.y + (f.height ?? 120) <= ff.y + (ff.height ?? 300)
    );
  });
  if (topCondFrames.length > 0 && foreverFrames.length > 0) {
    for (const cf of topCondFrames) {
      problems.push({
        id: `top_while_cond_${cf.id}`,
        severity: 'warning',
        code: 'LOOP-306',
        message: `${cf.instanceName} is outside the main WHILE(1) frame — it executes once BEFORE while(true) starts and may trap boot if its condition stays true.`,
        nodeId: cf.id,
      });
    }
  }

  return problems;
}
