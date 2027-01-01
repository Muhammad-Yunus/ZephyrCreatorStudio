import { COMPONENT_LIBRARY, getBoardLabelForGpio, type ComponentTemplate } from './componentLibrary';
import { runElectricalRuleCheck } from '../utils/erc';
import type {
  CanvasState,
  PinMappingRecord,
  SchematicEdge,
  SchematicNode,
  SignalType,
} from '../types/schematic';

export const EXAMPLE_CATEGORIES = [
  'Basic',
  'Peripherals & Protocols',
  'BLE & Wireless',
  'RTOS & Concurrency',
  'Low Power & OTA',
] as const;

export type ExampleCategory = (typeof EXAMPLE_CATEGORIES)[number];

export interface PresetExampleMeta {
  id: string;
  name: string;
  category: ExampleCategory;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  description: string;
  blocksCount: number;
  pinsCount: number;
  uses: string[];
}

interface PresetDef {
  id: string;
  name: string;
  category: ExampleCategory;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  description: string;
  build: (projectId: string) => {
    nodes: SchematicNode[];
    edges: SchematicEdge[];
    pinMappings: PinMappingRecord[];
  };
}

function getTemplate(type: string): ComponentTemplate {
  const tpl = COMPONENT_LIBRARY.find((c) => c.type === type);
  if (!tpl) {
    throw new Error(`Unknown component template type "${type}" in preset definition.`);
  }
  return tpl;
}

function makeNode(
  id: string,
  type: string,
  instanceName: string,
  x: number,
  y: number,
  overrides?: {
    title?: string;
    subtitle?: string;
    width?: number;
    height?: number;
    caption?: string;
    gpioPin?: string;
    boardLabel?: string;
    pinSide?: 'left' | 'right';
    properties?: Record<string, string | number | boolean>;
    ports?: SchematicNode['ports'];
  }
): SchematicNode {
  const tpl = getTemplate(type);
  const gpioPin = overrides?.gpioPin ?? (typeof tpl.defaultProperties.gpioPin === 'string' && type === 'pin' ? tpl.defaultProperties.gpioPin : undefined);
  const boardLabel = overrides?.boardLabel ?? (gpioPin ? getBoardLabelForGpio(gpioPin) : undefined);

  return {
    id,
    type: tpl.type,
    category: tpl.category,
    title: overrides?.title ?? (type === 'pin' ? instanceName : tpl.label),
    subtitle: overrides?.subtitle ?? (gpioPin && type === 'pin' ? `${gpioPin} / ${boardLabel}` : instanceName),
    instanceName,
    x,
    y,
    width: overrides?.width ?? tpl.defaultWidth,
    height: overrides?.height ?? tpl.defaultHeight,
    caption: overrides?.caption ?? tpl.caption,
    gpioPin,
    boardLabel,
    pinSide: overrides?.pinSide,
    ports: overrides?.ports ? overrides.ports.map((p) => ({ ...p })) : tpl.ports.map((p) => ({ ...p })),
    properties: {
      ...tpl.defaultProperties,
      ...(gpioPin && type === 'pin' ? { gpioPin, boardLabel: boardLabel ?? '' } : {}),
      ...(overrides?.properties ?? {}),
    },
  };
}

function makePin(
  id: string,
  instanceName: string,
  gpioPin: string,
  x: number,
  y: number,
  side: 'left' | 'right',
  direction: 'in' | 'out',
  signalType: SignalType,
  zephyrDevice = 'gpio0'
): SchematicNode {
  const boardLabel = getBoardLabelForGpio(gpioPin);
  return {
    id,
    type: 'pin',
    category: 'pin',
    title: instanceName,
    subtitle: `${gpioPin} / ${boardLabel}`,
    instanceName,
    gpioPin,
    boardLabel,
    pinSide: side,
    x,
    y,
    width: 112,
    height: 32,
    ports: [
      { id: direction === 'out' ? 'out' : 'in', label: '', side, offsetY: 16, direction, signalType },
    ],
    properties: {
      zephyrDevice,
      gpioPin,
      boardLabel,
      direction: direction === 'out' ? 'GPIO_INPUT' : 'GPIO_OUTPUT_ACTIVE',
      pullMode: 'None',
      alias: instanceName,
    },
  };
}

function makeEdge(
  id: string,
  source: string,
  sourcePort: string,
  target: string,
  targetPort: string,
  signalType: SignalType
): SchematicEdge {
  return { id, source, sourcePort, target, targetPort, signalType };
}

function makeMap(
  id: number,
  projectId: string,
  gpioPin: string,
  alias: string,
  peripheralNodeId: string,
  zephyrNodeLabel: string,
  signalType?: SignalType
): PinMappingRecord {
  return {
    id,
    projectId,
    gpioPin,
    alias,
    peripheralNodeId,
    zephyrNodeLabel,
    boardLabel: getBoardLabelForGpio(gpioPin),
    signalType,
  };
}

const PRESETS: PresetDef[] = [
  // ================= BASIC (6) =================
  {
    id: 'blink-led',
    name: 'Blinking LED (GPIO)',
    category: 'Basic',
    difficulty: 'Beginner',
    description: 'Blink onboard blue LED (P0.15) at 500 ms interval driven by a Zephyr k_timer.',
    build: (pid) => ({
      nodes: [
        makeNode('timer_1', 'k_timer', 'Timer_1', 128, 112, { properties: { periodMs: 500, initialDelayMs: 500, oneShot: false } }),
        makeNode('led_1', 'gpio_led', 'LED_1', 352, 112, { properties: { zephyrDevice: 'gpio0', gpioPin: 'P0.15', activeLevel: 'ACTIVE_HIGH', initialState: 'OFF' } }),
        makeNode('log_1', 'logger', 'Logger_1', 352, 240, { properties: { logLevel: 'INF', backend: 'UART' } }),
      ],
      edges: [
        makeEdge('e1', 'timer_1', 'tick', 'led_1', 'in', 'interrupt'),
        makeEdge('e2', 'timer_1', 'tick', 'log_1', 'in', 'interrupt'),
      ],
      pinMappings: [
        makeMap(1, pid, 'P0.15', 'LED_1', 'led_1', 'gpio0', 'digital'),
      ],
    }),
  },
  {
    id: 'button-isr-debounce',
    name: 'Button & LED (ISR + Debounce)',
    category: 'Basic',
    difficulty: 'Beginner',
    description: 'Interrupt-driven push button (P0.24) with Schmitt debounce controlling onboard LED (P0.15).',
    build: (pid) => ({
      nodes: [
        makeNode('btn_1', 'gpio_button', 'Btn_1', 144, 112, { properties: { zephyrDevice: 'gpio0', gpioPin: 'P0.24', pullMode: 'GPIO_PULL_UP', activeLevel: 'ACTIVE_LOW', debounceMs: 25 } }),
        makeNode('schmitt_1', 'schmitt', 'Debounce_1', 336, 144),
        makeNode('led_1', 'gpio_led', 'LED_1', 480, 112, { properties: { zephyrDevice: 'gpio0', gpioPin: 'P0.15', activeLevel: 'ACTIVE_HIGH' } }),
        makeNode('log_1', 'logger', 'Logger_1', 480, 240),
      ],
      edges: [
        makeEdge('e1', 'btn_1', 'out', 'schmitt_1', 'in', 'digital'),
        makeEdge('e2', 'schmitt_1', 'out', 'led_1', 'in', 'digital'),
        makeEdge('e3', 'btn_1', 'irq', 'log_1', 'in', 'interrupt'),
      ],
      pinMappings: [
        makeMap(1, pid, 'P0.24', 'Btn_1', 'btn_1', 'gpio0', 'interrupt'),
        makeMap(2, pid, 'P0.15', 'LED_1', 'led_1', 'gpio0', 'digital'),
      ],
    }),
  },
  {
    id: 'print-serial-uart0',
    name: 'Print Serial (UART0)',
    category: 'Basic',
    difficulty: 'Beginner',
    description: 'Periodic serial output over hardware UARTE0 (TX P0.06, RX P0.08) injected externally from a reusable Text Message Source block.',
    build: (pid) => ({
      nodes: [
        makeNode('timer_1', 'k_timer', 'Timer_1', 48, 80, { properties: { periodMs: 1000, initialDelayMs: 1000 } }),
        makeNode('text_1', 'text_const', 'Text_1', 48, 224, { properties: { text: 'Hello from nRF52840 ProMicro!', appendCrlf: true } }),
        makeNode('uart_1', 'uart', 'UART_1', 320, 128, { properties: { zephyrDevice: 'uart0', baudRate: 115200, txPin: 'P0.06', rxPin: 'P0.08' } }),
        makePin('pin_rx', 'Pin_RX', 'P0.08', 560, 160, 'left', 'out', 'bus', 'uart0'),
        makePin('pin_tx', 'Pin_TX', 'P0.06', 560, 208, 'left', 'in', 'bus', 'uart0'),
        makeNode('log_1', 'logger', 'Logger_1', 560, 288),
      ],
      edges: [
        makeEdge('e1', 'timer_1', 'tick', 'uart_1', 'send', 'interrupt'),
        makeEdge('e2', 'text_1', 'out', 'uart_1', 'tx_data', 'bus'),
        makeEdge('e3', 'pin_rx', 'out', 'uart_1', 'rx', 'bus'),
        makeEdge('e4', 'uart_1', 'tx', 'pin_tx', 'in', 'bus'),
        makeEdge('e5', 'uart_1', 'tx_interrupt', 'log_1', 'in', 'interrupt'),
      ],
      pinMappings: [
        makeMap(1, pid, 'P0.06', 'UART0_TX', 'uart_1', 'uart0', 'bus'),
        makeMap(2, pid, 'P0.08', 'UART0_RX', 'uart_1', 'uart0', 'bus'),
      ],
    }),
  },
  {
    id: 'usb-cdc-shell',
    name: 'USB CDC Serial & Shell CLI',
    category: 'Basic',
    difficulty: 'Beginner',
    description: 'Native USB-C virtual COM port console routed directly to interactive Zephyr Shell CLI.',
    build: (pid) => ({
      nodes: [
        makeNode('usb_1', 'usb_cdc', 'USB_CDC_1', 128, 112),
        makeNode('shell_1', 'shell', 'Shell_1', 352, 112),
        makeNode('timer_1', 'k_timer', 'Timer_1', 128, 240, { properties: { periodMs: 1000 } }),
        makeNode('led_1', 'gpio_led', 'LED_1', 352, 240, { properties: { gpioPin: 'P0.15' } }),
      ],
      edges: [
        makeEdge('e1', 'usb_1', 'cdc', 'shell_1', 'uart', 'bus'),
        makeEdge('e2', 'timer_1', 'tick', 'led_1', 'in', 'interrupt'),
      ],
      pinMappings: [
        makeMap(1, pid, 'P0.15', 'Status_LED', 'led_1', 'gpio0', 'digital'),
      ],
    }),
  },
  {
    id: 'read-adc-uart',
    name: 'Read SAADC to UART0',
    category: 'Basic',
    difficulty: 'Beginner',
    description: 'Sample real analog input P0.02 (AIN0) on timer trigger and stream formatted values directly to UART0.',
    build: (pid) => ({
      nodes: [
        makePin('pin_adc', 'Pin_ADC', 'P0.02', 48, 128, 'right', 'out', 'analog', 'adc'),
        makeNode('gnd_1', 'vref_gnd', 'GND_1', 128, 256, { title: 'GND', subtitle: '0V' }),
        makeNode('adc_1', 'adc', 'ADC_1', 224, 96, { properties: { zephyrDevice: 'adc', gpioPin: 'P0.02', resolutionBits: 12 } }),
        makeNode('timer_1', 'k_timer', 'Timer_1', 224, 240, { properties: { periodMs: 500 } }),
        makeNode('uart_1', 'uart', 'UART_1', 448, 112, { properties: { zephyrDevice: 'uart0', baudRate: 115200, txPin: 'P0.06', rxPin: 'P0.08' } }),
        makePin('pin_tx', 'Pin_TX', 'P0.06', 688, 160, 'left', 'in', 'bus', 'uart0'),
        makePin('pin_rx', 'Pin_RX', 'P0.08', 688, 208, 'left', 'out', 'bus', 'uart0'),
      ],
      edges: [
        makeEdge('e1', 'pin_adc', 'out', 'adc_1', 'v_in_p', 'analog'),
        makeEdge('e2', 'gnd_1', 'ref', 'adc_1', 'v_in_n', 'analog'),
        makeEdge('e3', 'timer_1', 'tick', 'adc_1', 'soc', 'interrupt'),
        makeEdge('e4', 'adc_1', 'sample', 'uart_1', 'tx_data', 'bus'),
        makeEdge('e5', 'uart_1', 'tx', 'pin_tx', 'in', 'bus'),
        makeEdge('e6', 'pin_rx', 'out', 'uart_1', 'rx', 'bus'),
      ],
      pinMappings: [
        makeMap(1, pid, 'P0.02', 'ADC_AIN0', 'adc_1', 'adc', 'analog'),
        makeMap(2, pid, 'P0.06', 'UART0_TX', 'uart_1', 'uart0', 'bus'),
        makeMap(3, pid, 'P0.08', 'UART0_RX', 'uart_1', 'uart0', 'bus'),
      ],
    }),
  },
  {
    id: 'while-loop-logic',
    name: 'WHILE(1) Main Loop Frame',
    category: 'Basic',
    difficulty: 'Beginner',
    description: 'Visual execution-region loop frame containing a button inverter driving the onboard blue LED.',
    build: (pid) => ({
      nodes: [
        makeNode('loop_main', 'while_loop', 'Main_Loop', 64, 64, { width: 640, height: 224, properties: { loopMode: 'forever', sleepMs: 20 } }),
        makeNode('btn_1', 'gpio_button', 'Btn_1', 112, 128, { properties: { gpioPin: 'P0.24', pullMode: 'GPIO_PULL_UP', activeLevel: 'ACTIVE_LOW' } }),
        makeNode('not_1', 'not_gate', 'Invert_1', 336, 160),
        makeNode('led_1', 'gpio_led', 'LED_1', 496, 128, { properties: { gpioPin: 'P0.15' } }),
      ],
      edges: [
        makeEdge('e1', 'btn_1', 'out', 'not_1', 'a', 'digital'),
        makeEdge('e2', 'not_1', 'y', 'led_1', 'in', 'digital'),
      ],
      pinMappings: [
        makeMap(1, pid, 'P0.24', 'Btn_1', 'btn_1', 'gpio0', 'digital'),
        makeMap(2, pid, 'P0.15', 'LED_1', 'led_1', 'gpio0', 'digital'),
      ],
    }),
  },

  // ================= PERIPHERALS & PROTOCOLS (6) =================
  {
    id: 'pwm-servo-control',
    name: 'PWM Servo Control',
    category: 'Peripherals & Protocols',
    difficulty: 'Intermediate',
    description: '50 Hz RC servo swept smoothly on each k_timer tick with optional Log Subsystem tracing.',
    build: (pid) => ({
      nodes: [
        makeNode('timer_1', 'k_timer', 'Timer_1', 96, 112, { properties: { periodMs: 250 } }),
        makeNode('servo_1', 'servo', 'Servo_1', 320, 112, { properties: { zephyrDevice: 'pwm0', channel: 0, gpioPin: 'P0.17', minPulseUs: 1000, maxPulseUs: 2000, angleDeg: 90, stepDeg: 15 } }),
        makePin('pin_srv', 'Pin_Servo', 'P0.17', 544, 144, 'left', 'in', 'pwm', 'pwm0'),
        makeNode('log_1', 'logger', 'Logger_1', 320, 240),
      ],
      edges: [
        makeEdge('e1', 'timer_1', 'tick', 'servo_1', 'step', 'interrupt'),
        makeEdge('e2', 'servo_1', 'pwm', 'pin_srv', 'in', 'pwm'),
        makeEdge('e3', 'timer_1', 'tick', 'log_1', 'in', 'interrupt'),
      ],
      pinMappings: [
        makeMap(1, pid, 'P0.17', 'Servo_PWM', 'servo_1', 'pwm0', 'pwm'),
      ],
    }),
  },
  {
    id: 'i2c-sensor-bus',
    name: 'I2C0 Sensor Bus (400 kHz)',
    category: 'Peripherals & Protocols',
    difficulty: 'Intermediate',
    description: 'Hardware TWIM0 master on P0.17/P0.20 polled by k_timer and streaming readings to UART0.',
    build: (pid) => ({
      nodes: [
        makeNode('timer_1', 'k_timer', 'Timer_1', 80, 112, { properties: { periodMs: 1000 } }),
        makeNode('i2c_1', 'i2c', 'I2C_1', 272, 112, { properties: { zephyrDevice: 'i2c0', speedKhz: 400, sdaPin: 'P0.17', sclPin: 'P0.20', slaveAddr: '0x76' } }),
        makePin('pin_sda', 'Pin_SDA', 'P0.17', 512, 128, 'left', 'in', 'bus', 'i2c0'),
        makePin('pin_scl', 'Pin_SCL', 'P0.20', 512, 176, 'left', 'in', 'bus', 'i2c0'),
        makeNode('uart_1', 'uart', 'UART_1', 272, 272, { properties: { zephyrDevice: 'uart0', baudRate: 115200, txPin: 'P0.06', rxPin: 'P0.08' } }),
        makePin('pin_rx', 'Pin_RX', 'P0.08', 512, 304, 'left', 'out', 'bus', 'uart0'),
        makePin('pin_tx', 'Pin_TX', 'P0.06', 512, 352, 'left', 'in', 'bus', 'uart0'),
      ],
      edges: [
        makeEdge('e1', 'timer_1', 'tick', 'i2c_1', 'xfer', 'interrupt'),
        makeEdge('e2', 'i2c_1', 'sda', 'pin_sda', 'in', 'bus'),
        makeEdge('e3', 'i2c_1', 'scl', 'pin_scl', 'in', 'bus'),
        makeEdge('e4', 'i2c_1', 'rx_data', 'uart_1', 'tx_data', 'bus'),
        makeEdge('e5', 'pin_rx', 'out', 'uart_1', 'rx', 'bus'),
        makeEdge('e6', 'uart_1', 'tx', 'pin_tx', 'in', 'bus'),
      ],
      pinMappings: [
        makeMap(1, pid, 'P0.17', 'I2C0_SDA', 'i2c_1', 'i2c0', 'bus'),
        makeMap(2, pid, 'P0.20', 'I2C0_SCL', 'i2c_1', 'i2c0', 'bus'),
        makeMap(3, pid, 'P0.06', 'UART0_TX', 'uart_1', 'uart0', 'bus'),
        makeMap(4, pid, 'P0.08', 'UART0_RX', 'uart_1', 'uart0', 'bus'),
      ],
    }),
  },
  {
    id: 'dual-bus-spi-i2c',
    name: 'Dual Bus: I2C0 + SPI1',
    category: 'Peripherals & Protocols',
    difficulty: 'Intermediate',
    description: 'Conflict-free simultaneous TWIM0 (0x40003000) and SPIM1 (0x40004000) peripheral buses.',
    build: (pid) => ({
      nodes: [
        makeNode('timer_1', 'k_timer', 'Timer_1', 48, 176, { properties: { periodMs: 500 } }),
        makeNode('i2c_1', 'i2c', 'I2C_1', 256, 64, { properties: { zephyrDevice: 'i2c0', speedKhz: 400, sdaPin: 'P0.17', sclPin: 'P0.20', slaveAddr: '0x48' } }),
        makeNode('spi_1', 'spi', 'SPI_1', 256, 256, { properties: { zephyrDevice: 'spi1', frequencyHz: 8000000, sckPin: 'P1.13', mosiPin: 'P1.15', misoPin: 'P1.11', csPin: 'P0.22' } }),
        makePin('pin_sda', 'Pin_SDA', 'P0.17', 480, 96, 'left', 'in', 'bus', 'i2c0'),
        makePin('pin_scl', 'Pin_SCL', 'P0.20', 480, 144, 'left', 'in', 'bus', 'i2c0'),
        makePin('pin_sck', 'Pin_SCK', 'P1.13', 480, 288, 'left', 'in', 'bus', 'spi1'),
        makePin('pin_mosi', 'Pin_MOSI', 'P1.15', 480, 336, 'left', 'in', 'bus', 'spi1'),
        makePin('pin_miso', 'Pin_MISO', 'P1.11', 480, 384, 'left', 'out', 'bus', 'spi1'),
        makeNode('log_1', 'logger', 'Log_I2C', 640, 64),
        makeNode('log_2', 'logger', 'Log_SPI', 640, 256),
      ],
      edges: [
        makeEdge('e1', 'timer_1', 'tick', 'i2c_1', 'xfer', 'interrupt'),
        makeEdge('e2', 'timer_1', 'tick', 'spi_1', 'xfer', 'interrupt'),
        makeEdge('e3', 'i2c_1', 'sda', 'pin_sda', 'in', 'bus'),
        makeEdge('e4', 'i2c_1', 'scl', 'pin_scl', 'in', 'bus'),
        makeEdge('e5', 'spi_1', 'sck', 'pin_sck', 'in', 'bus'),
        makeEdge('e6', 'spi_1', 'mosi', 'pin_mosi', 'in', 'bus'),
        makeEdge('e7', 'pin_miso', 'out', 'spi_1', 'miso', 'bus'),
        makeEdge('e8', 'i2c_1', 'rx_data', 'log_1', 'in', 'bus'),
        makeEdge('e9', 'spi_1', 'rx_data', 'log_2', 'in', 'bus'),
      ],
      pinMappings: [
        makeMap(1, pid, 'P0.17', 'I2C0_SDA', 'i2c_1', 'i2c0', 'bus'),
        makeMap(2, pid, 'P0.20', 'I2C0_SCL', 'i2c_1', 'i2c0', 'bus'),
        makeMap(3, pid, 'P1.13', 'SPI1_SCK', 'spi_1', 'spi1', 'bus'),
        makeMap(4, pid, 'P1.15', 'SPI1_MOSI', 'spi_1', 'spi1', 'bus'),
        makeMap(5, pid, 'P1.11', 'SPI1_MISO', 'spi_1', 'spi1', 'bus'),
        makeMap(6, pid, 'P0.22', 'SPI1_CS', 'spi_1', 'spi1', 'digital'),
      ],
    }),
  },
  {
    id: 'ws2812-neopixel',
    name: 'WS2812 NeoPixel Strip',
    category: 'Peripherals & Protocols',
    difficulty: 'Intermediate',
    description: 'Addressable RGB LED strip driven via SPIM1 with DeviceTree led-strip bindings.',
    build: (pid) => ({
      nodes: [
        makeNode('timer_1', 'k_timer', 'Timer_1', 96, 128, { properties: { periodMs: 300 } }),
        makeNode('ws_1', 'ws2812', 'WS2812_1', 320, 128, { properties: { spiInstance: 'spi1', gpioPin: 'P1.06', chainLength: 8 } }),
        makePin('pin_din', 'Pin_DIN', 'P1.06', 544, 160, 'left', 'in', 'bus', 'spi1'),
      ],
      edges: [
        makeEdge('e1', 'timer_1', 'tick', 'ws_1', 'trig', 'interrupt'),
        makeEdge('e2', 'ws_1', 'din', 'pin_din', 'in', 'bus'),
      ],
      pinMappings: [
        makeMap(1, pid, 'P1.06', 'WS2812_DIN', 'ws_1', 'spi1', 'bus'),
      ],
    }),
  },
  {
    id: 'rotary-qdec-buzzer',
    name: 'Rotary Encoder & Buzzer',
    category: 'Peripherals & Protocols',
    difficulty: 'Intermediate',
    description: 'Hardware quadrature decoder (QDEC0) paired with non-blocking PWM piezo buzzer feedback.',
    build: (pid) => ({
      nodes: [
        makePin('pin_a', 'Pin_EncA', 'P0.22', 48, 128, 'right', 'out', 'digital', 'qdec0'),
        makePin('pin_b', 'Pin_EncB', 'P0.24', 48, 176, 'right', 'out', 'digital', 'qdec0'),
        makeNode('qdec_1', 'qdec', 'QDEC_1', 224, 112, { properties: { zephyrDevice: 'qdec0', pinA: 'P0.22', pinB: 'P0.24', stepsPerRev: 24 } }),
        makeNode('btn_1', 'gpio_button', 'Btn_Click', 224, 240, { properties: { gpioPin: 'P1.00', activeLevel: 'ACTIVE_LOW', pullMode: 'GPIO_PULL_UP' } }),
        makeNode('buz_1', 'buzzer', 'Buzzer_1', 432, 240, { properties: { zephyrDevice: 'pwm1', gpioPin: 'P0.20', toneHz: 2400, durationMs: 80 } }),
        makePin('pin_buz', 'Pin_Buz', 'P0.20', 624, 288, 'left', 'in', 'pwm', 'pwm1'),
        makeNode('log_1', 'logger', 'Logger_1', 432, 112),
      ],
      edges: [
        makeEdge('e1', 'pin_a', 'out', 'qdec_1', 'a', 'digital'),
        makeEdge('e2', 'pin_b', 'out', 'qdec_1', 'b', 'digital'),
        makeEdge('e3', 'qdec_1', 'rotation', 'log_1', 'in', 'bus'),
        makeEdge('e4', 'btn_1', 'irq', 'buz_1', 'trig', 'interrupt'),
        makeEdge('e5', 'buz_1', 'pwm', 'pin_buz', 'in', 'pwm'),
      ],
      pinMappings: [
        makeMap(1, pid, 'P0.22', 'QDEC_A', 'qdec_1', 'qdec0', 'digital'),
        makeMap(2, pid, 'P0.24', 'QDEC_B', 'qdec_1', 'qdec0', 'digital'),
        makeMap(3, pid, 'P1.00', 'Enc_Btn', 'btn_1', 'gpio0', 'interrupt'),
        makeMap(4, pid, 'P0.20', 'Buzzer_PWM', 'buz_1', 'pwm1', 'pwm'),
      ],
    }),
  },
  {
    id: 'analog-comp-threshold',
    name: 'Analog Comparator (nrfx_comp)',
    category: 'Peripherals & Protocols',
    difficulty: 'Intermediate',
    description: 'Hardware nrfx_comp voltage threshold detector on P0.31 (AIN7) raising logger events.',
    build: (pid) => ({
      nodes: [
        makePin('pin_ain', 'Pin_AIN7', 'P0.31', 64, 144, 'right', 'out', 'analog', 'comp'),
        makeNode('comp_1', 'comp', 'Comp_1', 256, 112, { properties: { zephyrDevice: 'comp', gpioPin: 'P0.31', thresholdMv: 1650 } }),
        makeNode('log_1', 'logger', 'Logger_1', 480, 112),
      ],
      edges: [
        makeEdge('e1', 'pin_ain', 'out', 'comp_1', 'vin', 'analog'),
        makeEdge('e2', 'comp_1', 'out', 'log_1', 'in', 'interrupt'),
      ],
      pinMappings: [
        makeMap(1, pid, 'P0.31', 'COMP_AIN7', 'comp_1', 'comp', 'analog'),
      ],
    }),
  },

  // ================= BLE & WIRELESS (4) =================
  {
    id: 'ble-nus-bridge',
    name: 'BLE Nordic UART (NUS)',
    category: 'BLE & Wireless',
    difficulty: 'Intermediate',
    description: 'Wireless BLE UART bridge streaming SAADC telemetry safely when connected.',
    build: (pid) => ({
      nodes: [
        makePin('pin_adc', 'Pin_ADC', 'P0.02', 48, 128, 'right', 'out', 'analog', 'adc'),
        makeNode('timer_1', 'k_timer', 'Timer_1', 48, 224, { properties: { periodMs: 1000 } }),
        makeNode('adc_1', 'adc', 'ADC_1', 240, 112, { properties: { zephyrDevice: 'adc', gpioPin: 'P0.02' } }),
        makeNode('nus_1', 'ble_nus', 'BLE_NUS_1', 448, 112, { properties: { deviceName: 'ProMicro-NUS' } }),
        makeNode('uart_1', 'uart', 'UART_1', 448, 256, { properties: { zephyrDevice: 'uart0', baudRate: 115200, txPin: 'P0.06', rxPin: 'P0.08' } }),
        makePin('pin_rx', 'Pin_RX', 'P0.08', 688, 288, 'left', 'out', 'bus', 'uart0'),
        makePin('pin_tx', 'Pin_TX', 'P0.06', 688, 336, 'left', 'in', 'bus', 'uart0'),
      ],
      edges: [
        makeEdge('e0', 'pin_adc', 'out', 'adc_1', 'v_in_p', 'analog'),
        makeEdge('e1', 'timer_1', 'tick', 'adc_1', 'soc', 'interrupt'),
        makeEdge('e2', 'adc_1', 'sample', 'nus_1', 'tx', 'bus'),
        makeEdge('e3', 'nus_1', 'rx', 'uart_1', 'tx_data', 'bus'),
        makeEdge('e4', 'pin_rx', 'out', 'uart_1', 'rx', 'bus'),
        makeEdge('e5', 'uart_1', 'tx', 'pin_tx', 'in', 'bus'),
      ],
      pinMappings: [
        makeMap(1, pid, 'P0.02', 'ADC_AIN0', 'adc_1', 'adc', 'analog'),
        makeMap(2, pid, 'P0.06', 'UART0_TX', 'uart_1', 'uart0', 'bus'),
        makeMap(3, pid, 'P0.08', 'UART0_RX', 'uart_1', 'uart0', 'bus'),
      ],
    }),
  },
  {
    id: 'ble-hid-keyboard',
    name: 'BLE HID Wireless Keyboard',
    category: 'BLE & Wireless',
    difficulty: 'Intermediate',
    description: 'HID-over-GATT wireless keypad button sending reports over Bluetooth LE.',
    build: (pid) => ({
      nodes: [
        makeNode('btn_1', 'gpio_button', 'Key_1', 80, 112, { properties: { gpioPin: 'P0.24', activeLevel: 'ACTIVE_LOW', pullMode: 'GPIO_PULL_UP' } }),
        makeNode('hid_1', 'ble_hid', 'BLE_HID_1', 304, 112, { properties: { deviceName: 'ProMicro-KB' } }),
        makeNode('dis_1', 'ble_dis', 'BLE_DIS_1', 512, 112),
      ],
      edges: [
        makeEdge('e1', 'btn_1', 'irq', 'hid_1', 'key', 'interrupt'),
        makeEdge('e2', 'hid_1', 'gatt', 'dis_1', 'gatt', 'bus'),
      ],
      pinMappings: [
        makeMap(1, pid, 'P0.24', 'Key_1', 'btn_1', 'gpio0', 'interrupt'),
      ],
    }),
  },
  {
    id: 'ble-battery-telemetry',
    name: 'BLE Battery & Temp Monitor',
    category: 'BLE & Wireless',
    difficulty: 'Intermediate',
    description: 'Periodic LiPo voltage monitor (AIN5) and die temperature broadcaster over BLE BAS/HRS.',
    build: (pid) => ({
      nodes: [
        makePin('pin_vbat', 'Pin_VBAT', 'P0.29', 48, 64, 'right', 'out', 'analog', 'adc'),
        makeNode('timer_1', 'k_timer', 'Timer_1', 48, 176, { properties: { periodMs: 2000 } }),
        makeNode('bat_1', 'battery_mon', 'Battery_1', 256, 80, { properties: { zephyrDevice: 'adc', gpioPin: 'P0.29', dividerRatio: 2.0 } }),
        makeNode('temp_1', 'temp_sensor', 'Temp_1', 256, 224),
        makeNode('bas_1', 'ble_bas', 'BLE_BAS_1', 480, 80),
        makeNode('log_1', 'logger', 'Logger_1', 480, 224),
      ],
      edges: [
        makeEdge('e0', 'pin_vbat', 'out', 'bat_1', 'vbat', 'analog'),
        makeEdge('e1', 'timer_1', 'tick', 'bat_1', 'soc', 'interrupt'),
        makeEdge('e2', 'timer_1', 'tick', 'temp_1', 'soc', 'interrupt'),
        makeEdge('e3', 'bat_1', 'mv', 'bas_1', 'pct', 'bus'),
        makeEdge('e4', 'temp_1', 'sample', 'log_1', 'in', 'bus'),
      ],
      pinMappings: [
        makeMap(1, pid, 'P0.29', 'VBAT_AIN5', 'bat_1', 'adc', 'analog'),
      ],
    }),
  },
  {
    id: 'openthread-nfc-node',
    name: 'OpenThread 802.15.4 + NFC',
    category: 'BLE & Wireless',
    difficulty: 'Advanced',
    description: 'IEEE 802.15.4 OpenThread IPv6 mesh node paired with NFC-A tap-to-pair URL tag.',
    build: (pid) => ({
      nodes: [
        makeNode('thread_1', 'openthread', 'Thread_1', 128, 96, { properties: { channel: 15, panId: '0x1234' } }),
        makeNode('nfct_1', 'nfct', 'NFCT_1', 128, 256, { properties: { urlPayload: 'https://zephyrproject.org' } }),
        makeNode('log_1', 'logger', 'Logger_1', 400, 96),
        makeNode('log_2', 'logger', 'Logger_2', 400, 256),
      ],
      edges: [
        makeEdge('e1', 'thread_1', 'net', 'log_1', 'in', 'bus'),
        makeEdge('e2', 'nfct_1', 'field', 'log_2', 'in', 'interrupt'),
      ],
      pinMappings: [],
    }),
  },

  // ================= RTOS & CONCURRENCY (3) =================
  {
    id: 'rtos-multithreading',
    name: 'RTOS Threads, MsgQ & Mutex',
    category: 'RTOS & Concurrency',
    difficulty: 'Advanced',
    description: 'Producer-consumer pipeline using k_thread, aligned k_msgq, and k_mutex synchronization.',
    build: (pid) => ({
      nodes: [
        makeNode('timer_1', 'k_timer', 'Timer_1', 48, 128, { properties: { periodMs: 500 } }),
        makeNode('thr_1', 'k_thread', 'Worker_1', 224, 112, { properties: { stackSize: 1024, priority: 5 } }),
        makeNode('mq_1', 'k_msgq', 'MsgQ_1', 416, 112, { properties: { msgSizeBytes: 8, maxMsgs: 16 } }),
        makeNode('log_1', 'logger', 'Logger_1', 608, 112),
        makeNode('mtx_1', 'k_mutex', 'Mutex_1', 416, 240),
      ],
      edges: [
        makeEdge('e1', 'timer_1', 'tick', 'thr_1', 'run', 'interrupt'),
        makeEdge('e2', 'thr_1', 'out', 'mq_1', 'put', 'bus'),
        makeEdge('e3', 'mq_1', 'get', 'log_1', 'in', 'bus'),
      ],
      pinMappings: [],
    }),
  },
  {
    id: 'zbus-smf-pipeline',
    name: 'Zbus PubSub + State Machine',
    category: 'RTOS & Concurrency',
    difficulty: 'Advanced',
    description: 'Decoupled Zbus sensor channel paired with Zephyr State Machine Framework (SMF).',
    build: (pid) => ({
      nodes: [
        makeNode('btn_1', 'gpio_button', 'Btn_Mode', 80, 96, { properties: { gpioPin: 'P0.24' } }),
        makeNode('smf_1', 'smf', 'FSM_1', 288, 96, { properties: { initialState: 'IDLE' } }),
        makeNode('log_1', 'logger', 'Log_FSM', 528, 96),
        makeNode('temp_1', 'temp_sensor', 'Temp_1', 80, 256),
        makeNode('zbus_1', 'zbus', 'Zbus_1', 288, 256),
        makeNode('log_2', 'logger', 'Log_Zbus', 528, 256),
      ],
      edges: [
        makeEdge('e1', 'btn_1', 'irq', 'smf_1', 'evt', 'interrupt'),
        makeEdge('e2', 'smf_1', 'state', 'log_1', 'in', 'digital'),
        makeEdge('e3', 'temp_1', 'sample', 'zbus_1', 'pub', 'bus'),
        makeEdge('e4', 'zbus_1', 'sub', 'log_2', 'in', 'bus'),
      ],
      pinMappings: [
        makeMap(1, pid, 'P0.24', 'Btn_Mode', 'btn_1', 'gpio0', 'interrupt'),
      ],
    }),
  },
  {
    id: 'watchdog-workqueue',
    name: 'Watchdog + Workqueue Recovery',
    category: 'RTOS & Concurrency',
    difficulty: 'Advanced',
    description: 'Periodic hardware WDT0 feeding combined with deferred k_work bottom-half task.',
    build: (pid) => ({
      nodes: [
        makeNode('timer_1', 'k_timer', 'Timer_1', 80, 128, { properties: { periodMs: 1000 } }),
        makeNode('wdt_1', 'watchdog', 'WDT_1', 304, 80, { properties: { zephyrDevice: 'wdt0', timeoutMs: 5000 } }),
        makeNode('work_1', 'k_work', 'Work_1', 304, 224),
        makeNode('led_1', 'gpio_led', 'LED_1', 512, 224, { properties: { gpioPin: 'P0.15' } }),
      ],
      edges: [
        makeEdge('e1', 'timer_1', 'tick', 'wdt_1', 'feed', 'interrupt'),
        makeEdge('e2', 'timer_1', 'tick', 'work_1', 'submit', 'interrupt'),
        makeEdge('e3', 'work_1', 'done', 'led_1', 'in', 'digital'),
      ],
      pinMappings: [
        makeMap(1, pid, 'P0.15', 'Heartbeat_LED', 'led_1', 'gpio0', 'digital'),
      ],
    }),
  },

  // ================= LOW POWER & OTA (3) =================
  {
    id: 'system-off-rtc-wake',
    name: 'System OFF Ultra-Low Power',
    category: 'Low Power & OTA',
    difficulty: 'Advanced',
    description: 'nRF52840 deep sleep (~0.4 uA) with DC/DC enabled, retained RAM counter, and button wake.',
    build: (pid) => ({
      nodes: [
        makeNode('pwr_ctrl', 'control_reg', 'Power_En', 80, 48, { properties: { initialValue: '0x01' } }),
        makeNode('dcdc_1', 'dcdc', 'DCDC_1', 272, 64),
        makeNode('btn_1', 'gpio_button', 'Wake_Btn', 80, 208, { properties: { gpioPin: 'P0.24', activeLevel: 'ACTIVE_LOW', pullMode: 'GPIO_PULL_UP' } }),
        makeNode('off_1', 'system_off', 'SysOff_1', 304, 208, { properties: { gpioPin: 'P0.24', activeLevel: 'ACTIVE_LOW' } }),
        makeNode('ret_1', 'retained_mem', 'RetRAM_1', 464, 64),
        makeNode('log_1', 'logger', 'Logger_1', 640, 112),
      ],
      edges: [
        makeEdge('e0', 'pwr_ctrl', 'control_0', 'dcdc_1', 'en', 'digital'),
        makeEdge('e1', 'btn_1', 'irq', 'off_1', 'enter', 'interrupt'),
        makeEdge('e2', 'ret_1', 'data', 'log_1', 'in', 'bus'),
      ],
      pinMappings: [
        makeMap(1, pid, 'P0.24', 'Wake_Btn', 'btn_1', 'gpio0', 'interrupt'),
      ],
    }),
  },
  {
    id: 'mcuboot-ble-ota',
    name: 'MCUboot + BLE OTA (MCUmgr)',
    category: 'Low Power & OTA',
    difficulty: 'Advanced',
    description: 'Signed dual-bank MCUboot bootloader paired with wireless SMP DFU over Bluetooth LE.',
    build: (pid) => ({
      nodes: [
        makeNode('ble_1', 'ble_peripheral', 'BLE_1', 80, 112),
        makeNode('ota_1', 'mcumgr_ble', 'MCUmgr_BLE', 304, 112),
        makeNode('boot_1', 'mcuboot', 'MCUboot_1', 304, 240),
        makeNode('rng_1', 'rng', 'TRNG_1', 528, 112),
      ],
      edges: [
        makeEdge('e1', 'ble_1', 'gatt', 'ota_1', 'bt', 'bus'),
      ],
      pinMappings: [],
    }),
  },
  {
    id: 'uf2-littlefs-logger',
    name: 'LittleFS Logger + UF2 Output',
    category: 'Low Power & OTA',
    difficulty: 'Intermediate',
    description: 'Resilient flash filesystem logging paired with stock nice!nano UF2 firmware output.',
    build: (pid) => ({
      nodes: [
        makeNode('timer_1', 'k_timer', 'Timer_1', 64, 112, { properties: { periodMs: 2000 } }),
        makeNode('temp_1', 'temp_sensor', 'Temp_1', 240, 112),
        makeNode('fs_1', 'littlefs', 'LittleFS_1', 448, 112),
        makeNode('uf2_1', 'nrf_dfu', 'UF2_1', 448, 240),
      ],
      edges: [
        makeEdge('e1', 'timer_1', 'tick', 'temp_1', 'soc', 'interrupt'),
        makeEdge('e2', 'temp_1', 'sample', 'fs_1', 'io', 'bus'),
      ],
      pinMappings: [],
    }),
  },
];

function summarizeMeta(def: PresetDef): PresetExampleMeta {
  const built = def.build('__meta__');
  const uses = Array.from(new Set(built.nodes.map((n) => n.type)));
  return {
    id: def.id,
    name: def.name,
    category: def.category,
    difficulty: def.difficulty,
    description: def.description,
    blocksCount: built.nodes.length,
    pinsCount: built.pinMappings.length,
    uses,
  };
}

export function listPresetExamples(): PresetExampleMeta[] {
  return PRESETS.map(summarizeMeta);
}

export function buildExampleProject(
  exampleId: string,
  projectId: string
): { meta: PresetExampleMeta; canvasState: CanvasState; pinMappings: PinMappingRecord[] } | null {
  const def = PRESETS.find((p) => p.id === exampleId);
  if (!def) return null;

  const built = def.build(projectId);
  const canvasState: CanvasState = {
    nodes: built.nodes,
    edges: built.edges,
    viewport: { x: 0, y: 0, zoom: 1 },
  };

  // Enforce DRC integrity check on every preset
  const errors = runElectricalRuleCheck(canvasState, built.pinMappings).filter(
    (p) => p.severity === 'error'
  );
  if (errors.length > 0) {
    throw new Error(
      `Preset "${exampleId}" failed DRC: ${errors.map((e) => `[${e.code}] ${e.message}`).join('; ')}`
    );
  }

  return {
    meta: summarizeMeta(def),
    canvasState,
    pinMappings: built.pinMappings,
  };
}
