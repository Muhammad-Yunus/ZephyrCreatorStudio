import { getPadSpec } from '../data/componentLibrary';
import type { SchematicNode, SchematicPort, SignalType } from '../types/schematic';

export interface WireValidationResult {
  valid: boolean;
  code?: string;
  severity?: 'error' | 'warning';
  message?: string;
  resolvedSignalType: SignalType;
}

/**
 * Real electrical signal-domain compatibility matrix for Zephyr / nRF52840 schematic routing.
 *
 * Rules:
 * - Analog signals (SAADC/LPCOMP) may only connect to analog ports or verified SAADC GPIO pads.
 * - Bus signals (UART/I2C/SPI/USB/BLE/IPC) may only connect to bus ports or GPIO/USB pads.
 * - Clock signals may feed clock or digital timing inputs.
 * - Digital, PWM, and Interrupt signals share 3.3V CMOS logic domain.
 */
const SIGNAL_COMPAT: Record<SignalType, SignalType[]> = {
  clock: ['clock', 'digital'],
  digital: ['digital', 'clock', 'pwm', 'interrupt'],
  pwm: ['pwm', 'digital'],
  interrupt: ['interrupt', 'digital'],
  analog: ['analog'],
  bus: ['bus'],
};

function isPadTerminal(node: SchematicNode): boolean {
  return node.type === 'pin';
}

function isRefNode(node: SchematicNode): boolean {
  return node.type === 'vref_gnd' || node.category === 'ref';
}

export function validateWireConnection(
  srcNode: SchematicNode,
  srcPort: SchematicPort,
  tgtNode: SchematicNode,
  tgtPort: SchematicPort
): WireValidationResult {
  // 1. Self-loop check
  if (srcNode.id === tgtNode.id && srcPort.id === tgtPort.id) {
    return {
      valid: false,
      code: 'DRC-NET-01',
      severity: 'error',
      message: `Cannot connect port ${srcNode.instanceName}.${srcPort.id} to itself.`,
      resolvedSignalType: srcPort.signalType,
    };
  }

  // 2. Pin direction check (driver contention & dead input-to-input links)
  if (srcPort.direction === 'in' && tgtPort.direction === 'in') {
    return {
      valid: false,
      code: 'DRC-DIR-01',
      severity: 'error',
      message: `Direction mismatch: ${srcNode.instanceName}.${srcPort.id} (IN) cannot drive ${tgtNode.instanceName}.${tgtPort.id} (IN).`,
      resolvedSignalType: srcPort.signalType,
    };
  }
  if (srcPort.direction === 'out' && tgtPort.direction === 'out') {
    return {
      valid: false,
      code: 'DRC-DIR-02',
      severity: 'error',
      message: `Driver contention: ${srcNode.instanceName}.${srcPort.id} (OUT) cannot connect to ${tgtNode.instanceName}.${tgtPort.id} (OUT).`,
      resolvedSignalType: srcPort.signalType,
    };
  }

  // 3. Hardware GPIO pad capability check when either endpoint is a Pin terminal
  const srcIsPin = isPadTerminal(srcNode);
  const tgtIsPin = isPadTerminal(tgtNode);
  const srcIsRef = isRefNode(srcNode);
  const tgtIsRef = isRefNode(tgtNode);

  if (srcIsPin || tgtIsPin) {
    const pinNode = srcIsPin ? srcNode : tgtNode;
    const otherNode = srcIsPin ? tgtNode : srcNode;
    const otherPort = srcIsPin ? tgtPort : srcPort;
    const gpioPin = pinNode.gpioPin ?? String(pinNode.properties.gpioPin ?? '');
    const pad = getPadSpec(gpioPin);

    if (!pad) {
      return {
        valid: false,
        code: 'DRC-PIN-01',
        severity: 'error',
        message: `${pinNode.instanceName} uses unknown pin "${gpioPin}" (not exposed on nRF52840 Pro Micro).`,
        resolvedSignalType: otherPort.signalType,
      };
    }

    if (otherPort.signalType === 'analog' && pad.saadcAin === undefined) {
      return {
        valid: false,
        code: 'DRC-PIN-02',
        severity: 'error',
        message: `Analog mismatch: ${otherNode.instanceName}.${otherPort.id} requires SAADC/AIN, but ${pinNode.instanceName} (${gpioPin}) is digital-only. Use P0.02 (AIN0), P0.29 (AIN5), or P0.31 (AIN7).`,
        resolvedSignalType: otherPort.signalType,
      };
    }

    // GPIO pin pads adapt electrically to the peripheral port's signal domain
    return {
      valid: true,
      resolvedSignalType: otherPort.signalType,
    };
  }

  // 4. Reference ground / Vref compatibility (connects to analog reference or digital tie-low)
  if (srcIsRef || tgtIsRef) {
    const otherPort = srcIsRef ? tgtPort : srcPort;
    if (otherPort.signalType === 'analog' || otherPort.signalType === 'digital') {
      return {
        valid: true,
        resolvedSignalType: otherPort.signalType,
      };
    }
    return {
      valid: false,
      code: 'DRC-SIG-02',
      severity: 'error',
      message: `GND/Vref reference cannot connect directly to ${otherPort.signalType.toUpperCase()} port "${otherPort.id}".`,
      resolvedSignalType: otherPort.signalType,
    };
  }

  // 5. Strict signal domain matching between peripheral / logic / RTOS blocks
  // Exception: Logger.in accepts formatted readings or event pulses from any non-analog domain.
  const isLoggerSink =
    (tgtNode.type === 'logger' && tgtPort.id === 'in') ||
    (srcNode.type === 'logger' && srcPort.id === 'in');
  if (isLoggerSink) {
    const otherPort = tgtNode.type === 'logger' ? srcPort : tgtPort;
    if (otherPort.signalType !== 'analog') {
      return {
        valid: true,
        resolvedSignalType: otherPort.signalType,
      };
    }
  }

  const allowed = SIGNAL_COMPAT[srcPort.signalType] ?? [];
  if (!allowed.includes(tgtPort.signalType)) {
    return {
      valid: false,
      code: 'DRC-SIG-01',
      severity: 'error',
      message: `Signal mismatch: ${srcNode.instanceName}.${srcPort.id} (${srcPort.signalType.toUpperCase()}) is incompatible with ${tgtNode.instanceName}.${tgtPort.id} (${tgtPort.signalType.toUpperCase()}).`,
      resolvedSignalType: srcPort.signalType,
    };
  }

  // 6. Pick most specific signal color/type (e.g. pwm > digital, clock > digital, interrupt > digital)
  const priority: Record<SignalType, number> = {
    analog: 6,
    bus: 5,
    interrupt: 4,
    pwm: 3,
    clock: 2,
    digital: 1,
  };
  const resolved =
    priority[srcPort.signalType] >= priority[tgtPort.signalType]
      ? srcPort.signalType
      : tgtPort.signalType;

  return {
    valid: true,
    resolvedSignalType: resolved,
  };
}
