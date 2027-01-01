import { eq } from 'drizzle-orm';
import { db } from './db';
import { projects, schematics, pinMappings, componentConfigs } from './schema';
import { log } from './logger';
import type { CanvasState } from '../src/types/schematic';

export const DEFAULT_PROJECT_ID = 'zephyr-pro-micro-app';
export const TARGET_BOARD = 'nRF52840 ProMicro';

/**
 * Reference nRF52840 Pro Micro schematic.
 * - Pin_ADC is mapped to P0.02 (AIN0), a TRUE hardware SAADC input on nRF52840 Pro Micro.
 * - Every distinct signal net occupies its own orthogonal channel (0 collinear parallel overlaps).
 */
export function buildDefaultCanvasState(): CanvasState {
  return {
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [
      {
        id: 'clock_1',
        type: 'clock',
        category: 'comms',
        title: 'Clock_1',
        subtitle: 'Clock_1',
        instanceName: 'Clock_1',
        x: 176,
        y: 80,
        width: 112,
        height: 96,
        caption: '32 MHz HFCLK',
        ports: [
          { id: 'clk', label: 'clk', side: 'right', offsetY: 48, direction: 'out', signalType: 'clock' },
        ],
        properties: {
          zephyrDevice: 'clock',
          frequencyHz: 32000000,
          source: 'XTAL_32MHZ',
          divider: 1,
        },
      },
      {
        id: 'pwm_1',
        type: 'pwm',
        category: 'logic',
        title: 'PWM',
        subtitle: 'PWM_1',
        instanceName: 'PWM_1',
        x: 416,
        y: 80,
        width: 128,
        height: 144,
        caption: '8-bit / 10-bit',
        ports: [
          { id: 'clock', label: 'clock', side: 'left', offsetY: 48, direction: 'in', signalType: 'clock' },
          { id: 'reset', label: 'reset', side: 'left', offsetY: 64, direction: 'in', signalType: 'digital' },
          { id: 'duty', label: 'duty', side: 'left', offsetY: 80, direction: 'in', signalType: 'digital' },
          { id: 'ov', label: 'ov', side: 'right', offsetY: 48, direction: 'out', signalType: 'digital' },
          { id: 'un', label: 'un', side: 'right', offsetY: 64, direction: 'out', signalType: 'digital' },
          { id: 'pwm1', label: 'pwm1', side: 'right', offsetY: 96, direction: 'out', signalType: 'pwm' },
          { id: 'pwm2', label: 'pwm2', side: 'right', offsetY: 112, direction: 'out', signalType: 'pwm' },
        ],
        properties: {
          zephyrDevice: 'pwm0',
          frequencyHz: 10000,
          resolutionBits: 10,
          dutyCyclePercent: 50,
          channel: 0,
          polarity: 'PWM_POLARITY_NORMAL',
          gpioPin: 'P0.15',
        },
      },
      {
        id: 'pin_led',
        type: 'pin',
        category: 'pin',
        title: 'Pin_LED',
        subtitle: 'P0.15 / LED1',
        instanceName: 'Pin_LED',
        gpioPin: 'P0.15',
        boardLabel: 'LED1',
        pinSide: 'left',
        x: 624,
        y: 160,
        width: 112,
        height: 32,
        ports: [
          { id: 'in', label: '', side: 'left', offsetY: 16, direction: 'in', signalType: 'pwm' },
        ],
        properties: {
          zephyrDevice: 'pwm0',
          gpioPin: 'P0.15',
          boardLabel: 'LED1',
          direction: 'GPIO_OUTPUT_ACTIVE',
          pullMode: 'None',
          alias: 'Pin_LED',
        },
      },
      {
        id: 'adc_1',
        type: 'adc',
        category: 'analog',
        title: 'ADC_1',
        subtitle: 'ADC / SAADC',
        instanceName: 'ADC_1',
        x: 176,
        y: 240,
        width: 128,
        height: 112,
        caption: '[0.6V internal]',
        ports: [
          { id: 'v_in_p', label: 'v_in+', side: 'left', offsetY: 48, direction: 'in', signalType: 'analog' },
          { id: 'v_in_n', label: 'v_in-', side: 'left', offsetY: 64, direction: 'in', signalType: 'analog' },
          { id: 'vref', label: 'vref', side: 'left', offsetY: 80, direction: 'in', signalType: 'analog' },
          { id: 'soc', label: 'soc', side: 'right', offsetY: 48, direction: 'in', signalType: 'digital' },
          { id: 'eoc', label: 'eoc', side: 'right', offsetY: 64, direction: 'out', signalType: 'interrupt' },
          { id: 'sample', label: 'sample', side: 'right', offsetY: 80, direction: 'out', signalType: 'bus' },
        ],
        properties: {
          zephyrDevice: 'adc',
          resolutionBits: 12,
          reference: 'ADC_REF_INTERNAL',
          gain: 'ADC_GAIN_1_6',
          acquisitionTime: 'ADC_ACQ_TIME_DEFAULT',
          sampleRateHz: 1000,
          channel: 0,
          gpioPin: 'P0.02',
        },
      },
      {
        id: 'pin_adc',
        type: 'pin',
        category: 'pin',
        title: 'Pin_ADC',
        subtitle: 'P0.02 / AIN0',
        instanceName: 'Pin_ADC',
        gpioPin: 'P0.02',
        boardLabel: 'A0 (AIN0)',
        pinSide: 'right',
        x: 16,
        y: 272,
        width: 112,
        height: 32,
        ports: [
          { id: 'out', label: '', side: 'right', offsetY: 16, direction: 'out', signalType: 'analog' },
        ],
        properties: {
          zephyrDevice: 'adc',
          gpioPin: 'P0.02',
          boardLabel: 'A0 (AIN0)',
          direction: 'ANALOG_INPUT',
          pullMode: 'None',
          alias: 'Pin_ADC',
        },
      },
      {
        id: 'vin_1',
        type: 'vref_gnd',
        category: 'ref',
        title: 'Vin_1',
        subtitle: 'GND',
        instanceName: 'Vin_1',
        x: 112,
        y: 336,
        width: 32,
        height: 32,
        ports: [
          { id: 'ref', label: '', side: 'top', offsetY: 0, offsetX: 16, direction: 'out', signalType: 'analog' },
        ],
        properties: {
          zephyrDevice: 'gnd',
          voltageMv: 0,
          label: 'Vin_1',
        },
      },
      {
        id: 'and_1',
        type: 'and_gate',
        category: 'gate',
        title: 'AND_1',
        subtitle: 'Logic AND',
        instanceName: 'AND_1',
        x: 416,
        y: 288,
        width: 64,
        height: 64,
        ports: [
          { id: 'a', label: '', side: 'left', offsetY: 16, direction: 'in', signalType: 'digital' },
          { id: 'b', label: '', side: 'left', offsetY: 48, direction: 'in', signalType: 'digital' },
          { id: 'y', label: '', side: 'right', offsetY: 32, direction: 'out', signalType: 'digital' },
        ],
        properties: {
          zephyrDevice: 'ppi_and',
          inputs: 2,
          mode: 'Hardware PPI / Software eval',
        },
      },
      {
        id: 'dff_1',
        type: 'dff',
        category: 'gate',
        title: 'DFF_1',
        subtitle: 'D Flip-Flop',
        instanceName: 'DFF_1',
        x: 512,
        y: 304,
        width: 64,
        height: 64,
        ports: [
          { id: 'd_in', label: '', side: 'left', offsetY: 16, direction: 'in', signalType: 'digital' },
          { id: 'clk_in', label: '', side: 'left', offsetY: 48, direction: 'in', signalType: 'digital' },
          { id: 'q_out', label: '', side: 'right', offsetY: 16, direction: 'out', signalType: 'digital' },
        ],
        properties: {
          zephyrDevice: 'gpiote_latch',
          trigger: 'RISING_EDGE',
          initialState: 0,
        },
      },
      {
        id: 'counter_1',
        type: 'counter',
        category: 'logic',
        title: 'Counter_1',
        subtitle: 'Counter',
        instanceName: 'Counter_1',
        x: 256,
        y: 400,
        width: 112,
        height: 96,
        ports: [
          { id: 'count', label: 'count', side: 'left', offsetY: 48, direction: 'in', signalType: 'digital' },
          { id: 'reset', label: 'reset', side: 'left', offsetY: 64, direction: 'in', signalType: 'digital' },
          { id: 'interrupt', label: 'interrupt', side: 'right', offsetY: 80, direction: 'out', signalType: 'interrupt' },
        ],
        properties: {
          zephyrDevice: 'timer1',
          bitWidth: 32,
          prescaler: 1,
          periodTicks: 16000,
          mode: 'COUNTER_MODE_UP',
        },
      },
      {
        id: 'schmitt_1',
        type: 'schmitt',
        category: 'gate',
        title: 'Schmitt_1',
        subtitle: 'Debounce',
        instanceName: 'Schmitt_1',
        x: 160,
        y: 448,
        width: 48,
        height: 32,
        ports: [
          { id: 'in', label: '', side: 'left', offsetY: 16, direction: 'in', signalType: 'digital' },
          { id: 'out', label: '', side: 'right', offsetY: 16, direction: 'out', signalType: 'digital' },
        ],
        properties: {
          zephyrDevice: 'gpio_debounce',
          debounceMs: 25,
          hysteresisMv: 350,
        },
      },
      {
        id: 'pin_button',
        type: 'pin',
        category: 'pin',
        title: 'Pin_Button',
        subtitle: 'P0.24 / D5',
        instanceName: 'Pin_Button',
        gpioPin: 'P0.24',
        boardLabel: 'D5',
        pinSide: 'right',
        x: 16,
        y: 448,
        width: 112,
        height: 32,
        ports: [
          { id: 'out', label: '', side: 'right', offsetY: 16, direction: 'out', signalType: 'digital' },
        ],
        properties: {
          zephyrDevice: 'sw0',
          gpioPin: 'P0.24',
          boardLabel: 'D5',
          direction: 'GPIO_INPUT | GPIO_PULL_UP',
          pullMode: 'Pull-Up',
          alias: 'Pin_Button',
        },
      },
      {
        id: 'control_reg_1',
        type: 'control_reg',
        category: 'logic',
        title: 'Control Reg',
        subtitle: 'Control_Reg_1',
        instanceName: 'Control_Reg_1',
        x: 624,
        y: 240,
        width: 128,
        height: 112,
        ports: [
          { id: 'control_0', label: 'control_0', side: 'right', offsetY: 48, direction: 'out', signalType: 'digital' },
          { id: 'control_1', label: 'control_1', side: 'right', offsetY: 64, direction: 'out', signalType: 'digital' },
          { id: 'control_2', label: 'control_2', side: 'right', offsetY: 80, direction: 'out', signalType: 'digital' },
        ],
        properties: {
          zephyrDevice: 'control_reg0',
          registerWidth: 3,
          initialValue: '0x00',
          busMode: 'Memory Mapped',
        },
      },
      {
        id: 'status_reg_1',
        type: 'status_reg',
        category: 'logic',
        title: 'Status Reg',
        subtitle: 'Status_Reg_1',
        instanceName: 'Status_Reg_1',
        x: 624,
        y: 384,
        width: 128,
        height: 128,
        ports: [
          { id: 'status_0', label: 'status_0', side: 'left', offsetY: 48, direction: 'in', signalType: 'digital' },
          { id: 'status_1', label: 'status_1', side: 'left', offsetY: 64, direction: 'in', signalType: 'digital' },
          { id: 'clock', label: 'clock', side: 'left', offsetY: 80, direction: 'in', signalType: 'clock' },
          { id: 'interrupt', label: 'irq_in', side: 'left', offsetY: 96, direction: 'in', signalType: 'interrupt' },
        ],
        properties: {
          zephyrDevice: 'status_reg0',
          registerWidth: 3,
          stickyBits: true,
          interruptEnabled: true,
        },
      },
      {
        id: 'uart_1',
        type: 'uart',
        category: 'comms',
        title: 'UART_1',
        subtitle: 'UART / nrf_uarte',
        instanceName: 'UART_1',
        x: 784,
        y: 80,
        width: 160,
        height: 128,
        ports: [
          { id: 'send', label: 'send', side: 'left', offsetY: 48, direction: 'in', signalType: 'interrupt' },
          { id: 'tx_data', label: 'tx_data', side: 'left', offsetY: 64, direction: 'in', signalType: 'bus' },
          { id: 'rx_data', label: 'rx_data', side: 'left', offsetY: 80, direction: 'out', signalType: 'bus' },
          { id: 'rx', label: 'rx', side: 'right', offsetY: 48, direction: 'in', signalType: 'bus' },
          { id: 'tx', label: 'tx', side: 'right', offsetY: 64, direction: 'out', signalType: 'bus' },
          { id: 'tx_interrupt', label: 'tx_interrupt', side: 'right', offsetY: 80, direction: 'out', signalType: 'interrupt' },
          { id: 'rx_interrupt', label: 'rx_interrupt', side: 'right', offsetY: 96, direction: 'out', signalType: 'interrupt' },
        ],
        properties: {
          zephyrDevice: 'uart0',
          baudRate: 115200,
          dataBits: 8,
          parity: 'NONE',
          stopBits: 1,
          flowControl: 'NONE',
          txPin: 'P0.06',
          rxPin: 'P0.08',
        },
      },
      {
        id: 'pin_rx',
        type: 'pin',
        category: 'pin',
        title: 'Pin_RX',
        subtitle: 'P0.08 / D0',
        instanceName: 'Pin_RX',
        gpioPin: 'P0.08',
        boardLabel: 'D0',
        pinSide: 'left',
        x: 976,
        y: 112,
        width: 112,
        height: 32,
        ports: [
          { id: 'out', label: '', side: 'left', offsetY: 16, direction: 'out', signalType: 'bus' },
        ],
        properties: {
          zephyrDevice: 'uart0',
          gpioPin: 'P0.08',
          boardLabel: 'D0',
          direction: 'UART_RX',
          pullMode: 'Pull-Up',
          alias: 'Pin_RX',
        },
      },
      {
        id: 'pin_tx',
        type: 'pin',
        category: 'pin',
        title: 'Pin_TX',
        subtitle: 'P0.06 / D1',
        instanceName: 'Pin_TX',
        gpioPin: 'P0.06',
        boardLabel: 'D1',
        pinSide: 'left',
        x: 976,
        y: 160,
        width: 112,
        height: 32,
        ports: [
          { id: 'in', label: '', side: 'left', offsetY: 16, direction: 'in', signalType: 'bus' },
        ],
        properties: {
          zephyrDevice: 'uart0',
          gpioPin: 'P0.06',
          boardLabel: 'D1',
          direction: 'UART_TX',
          pullMode: 'None',
          alias: 'Pin_TX',
        },
      },
      {
        id: 'i2c_1',
        type: 'i2c',
        category: 'comms',
        title: 'I2C_1',
        subtitle: 'I2C Master / twim',
        instanceName: 'I2C_1',
        x: 800,
        y: 240,
        width: 128,
        height: 112,
        ports: [
          { id: 'sda', label: 'sda', side: 'right', offsetY: 48, direction: 'bidir', signalType: 'bus' },
          { id: 'scl', label: 'scl', side: 'right', offsetY: 64, direction: 'out', signalType: 'bus' },
          { id: 'interrupt', label: 'interrupt', side: 'right', offsetY: 80, direction: 'out', signalType: 'interrupt' },
        ],
        properties: {
          zephyrDevice: 'i2c0',
          clockFrequency: 'I2C_BITRATE_FAST',
          speedKhz: 400,
          addressing: '7-bit',
          pullUpsEnabled: true,
          sdaPin: 'P0.20',
          sclPin: 'P0.22',
        },
      },
      {
        id: 'pin_sda',
        type: 'pin',
        category: 'pin',
        title: 'Pin_SDA',
        subtitle: 'P0.20 / D3',
        instanceName: 'Pin_SDA',
        gpioPin: 'P0.20',
        boardLabel: 'D3',
        pinSide: 'left',
        x: 976,
        y: 272,
        width: 112,
        height: 32,
        ports: [
          { id: 'bidir', label: '', side: 'left', offsetY: 16, direction: 'bidir', signalType: 'bus' },
        ],
        properties: {
          zephyrDevice: 'i2c0',
          gpioPin: 'P0.20',
          boardLabel: 'D3',
          direction: 'I2C_SDA (Open-Drain)',
          pullMode: 'Pull-Up',
          alias: 'Pin_SDA',
        },
      },
      {
        id: 'pin_scl',
        type: 'pin',
        category: 'pin',
        title: 'Pin_SCL',
        subtitle: 'P0.22 / D4',
        instanceName: 'Pin_SCL',
        gpioPin: 'P0.22',
        boardLabel: 'D4',
        pinSide: 'left',
        x: 976,
        y: 320,
        width: 112,
        height: 32,
        ports: [
          { id: 'in', label: '', side: 'left', offsetY: 16, direction: 'in', signalType: 'bus' },
        ],
        properties: {
          zephyrDevice: 'i2c0',
          gpioPin: 'P0.22',
          boardLabel: 'D4',
          direction: 'I2C_SCL (Open-Drain)',
          pullMode: 'Pull-Up',
          alias: 'Pin_SCL',
        },
      },
    ],
    edges: [
      // Same net trunk from Clock_1.clk with junction at (352, 128)
      {
        id: 'e_clk_pwm',
        source: 'clock_1',
        sourcePort: 'clk',
        target: 'pwm_1',
        targetPort: 'clock',
        signalType: 'clock',
        waypoints: [{ x: 352, y: 128 }],
      },
      {
        id: 'e_clk_and',
        source: 'clock_1',
        sourcePort: 'clk',
        target: 'and_1',
        targetPort: 'a',
        signalType: 'clock',
        waypoints: [
          { x: 352, y: 128 },
          { x: 352, y: 304 },
        ],
      },
      // PWM_1.pwm1 -> Pin_LED (straight horizontal y=176)
      {
        id: 'e_pwm_led',
        source: 'pwm_1',
        sourcePort: 'pwm1',
        target: 'pin_led',
        targetPort: 'in',
        signalType: 'pwm',
      },
      // PWM_1.ov (out) -> AND_1.b (in) via dedicated track x=560, y=272, x=384
      {
        id: 'e_pwm_reset_and',
        source: 'pwm_1',
        sourcePort: 'ov',
        target: 'and_1',
        targetPort: 'b',
        signalType: 'digital',
        waypoints: [
          { x: 560, y: 128 },
          { x: 560, y: 272 },
          { x: 384, y: 272 },
          { x: 384, y: 336 },
        ],
      },
      // PWM_1.un (out) -> Counter_1.count (in) via dedicated track x=576, y=256, x=368, y=384, x=224
      {
        id: 'e_pwm_counter',
        source: 'pwm_1',
        sourcePort: 'un',
        target: 'counter_1',
        targetPort: 'count',
        signalType: 'digital',
        waypoints: [
          { x: 576, y: 144 },
          { x: 576, y: 256 },
          { x: 368, y: 256 },
          { x: 368, y: 384 },
          { x: 224, y: 384 },
          { x: 224, y: 448 },
        ],
      },
      // PWM_1.pwm2 -> Status_Reg_1.status_0 (dedicated track x=592)
      {
        id: 'e_pwm2_status0',
        source: 'pwm_1',
        sourcePort: 'pwm2',
        target: 'status_reg_1',
        targetPort: 'status_0',
        signalType: 'pwm',
        waypoints: [
          { x: 592, y: 192 },
          { x: 592, y: 432 },
        ],
      },
      // AND_1.y -> DFF_1.d_in (straight horizontal y=320)
      {
        id: 'e_and_dff',
        source: 'and_1',
        sourcePort: 'y',
        target: 'dff_1',
        targetPort: 'd_in',
        signalType: 'digital',
      },
      // DFF_1.q_out (right@16 -> 576,320) -> Status_Reg_1.status_1 (624,448) via dedicated track x=608
      {
        id: 'e_dff_status_clk',
        source: 'dff_1',
        sourcePort: 'q_out',
        target: 'status_reg_1',
        targetPort: 'status_1',
        signalType: 'digital',
        waypoints: [
          { x: 608, y: 320 },
          { x: 608, y: 448 },
        ],
      },
      // Counter_1.interrupt (out) -> Status_Reg_1.interrupt (in) (straight horizontal y=480)
      {
        id: 'e_counter_irq',
        source: 'counter_1',
        sourcePort: 'interrupt',
        target: 'status_reg_1',
        targetPort: 'interrupt',
        signalType: 'interrupt',
      },
      // Pin_ADC -> ADC_1.v_in_p (straight horizontal y=288)
      {
        id: 'e_pin_adc',
        source: 'pin_adc',
        sourcePort: 'out',
        target: 'adc_1',
        targetPort: 'v_in_p',
        signalType: 'analog',
      },
      // Vin_1.ref (out, analog) -> ADC_1.v_in_n (in, analog)
      {
        id: 'e_adc_vin',
        source: 'vin_1',
        sourcePort: 'ref',
        target: 'adc_1',
        targetPort: 'v_in_n',
        signalType: 'analog',
        waypoints: [
          { x: 128, y: 304 },
        ],
      },
      // Pin_Button -> Schmitt_1.in (straight horizontal y=464)
      {
        id: 'e_btn_schmitt',
        source: 'pin_button',
        sourcePort: 'out',
        target: 'schmitt_1',
        targetPort: 'in',
        signalType: 'digital',
      },
      // Schmitt_1.out -> Counter_1.reset (straight horizontal y=464)
      {
        id: 'e_schmitt_cnt',
        source: 'schmitt_1',
        sourcePort: 'out',
        target: 'counter_1',
        targetPort: 'reset',
        signalType: 'digital',
      },
      // UART_1.rx -> Pin_RX (straight horizontal y=128)
      {
        id: 'e_uart_rx',
        source: 'uart_1',
        sourcePort: 'rx',
        target: 'pin_rx',
        targetPort: 'out',
        signalType: 'bus',
      },
      // UART_1.tx -> Pin_TX (dedicated track x=960)
      {
        id: 'e_uart_tx',
        source: 'uart_1',
        sourcePort: 'tx',
        target: 'pin_tx',
        targetPort: 'in',
        signalType: 'bus',
        waypoints: [
          { x: 960, y: 144 },
          { x: 960, y: 176 },
        ],
      },
      // I2C_1.sda -> Pin_SDA (straight horizontal y=288)
      {
        id: 'e_i2c_sda',
        source: 'i2c_1',
        sourcePort: 'sda',
        target: 'pin_sda',
        targetPort: 'bidir',
        signalType: 'bus',
      },
      // I2C_1.scl -> Pin_SCL (dedicated track x=960)
      {
        id: 'e_i2c_scl',
        source: 'i2c_1',
        sourcePort: 'scl',
        target: 'pin_scl',
        targetPort: 'in',
        signalType: 'bus',
        waypoints: [
          { x: 960, y: 304 },
          { x: 960, y: 336 },
        ],
      },
    ],
  };
}

export function buildDefaultPinMappings(projectId: string) {
  return [
    { projectId, gpioPin: 'P0.15', alias: 'Pin_LED', peripheralNodeId: 'pwm_1', zephyrNodeLabel: 'pwm0' },
    { projectId, gpioPin: 'P0.06', alias: 'Pin_TX', peripheralNodeId: 'uart_1', zephyrNodeLabel: 'uart0' },
    { projectId, gpioPin: 'P0.08', alias: 'Pin_RX', peripheralNodeId: 'uart_1', zephyrNodeLabel: 'uart0' },
    { projectId, gpioPin: 'P0.02', alias: 'Pin_ADC', peripheralNodeId: 'adc_1', zephyrNodeLabel: 'adc' },
    { projectId, gpioPin: 'P0.20', alias: 'Pin_SDA', peripheralNodeId: 'i2c_1', zephyrNodeLabel: 'i2c0' },
    { projectId, gpioPin: 'P0.22', alias: 'Pin_SCL', peripheralNodeId: 'i2c_1', zephyrNodeLabel: 'i2c0' },
    { projectId, gpioPin: 'P0.24', alias: 'Pin_Button', peripheralNodeId: 'counter_1', zephyrNodeLabel: 'sw0' },
  ];
}

export function seedDatabase() {
  const now = new Date().toISOString();
  const canvasState = buildDefaultCanvasState();
  const existing = db.select().from(projects).where(eq(projects.id, DEFAULT_PROJECT_ID)).get();

  if (!existing) {
    db.insert(projects)
      .values({
        id: DEFAULT_PROJECT_ID,
        name: 'zephyr_pro_micro_app',
        description:
          'Reference nRF52840 Pro Micro schematic with HFCLK, PWM LED driver (P0.15), hardware SAADC (P0.02/AIN0), debounced button counter (P0.24), UART0 (P0.06/P0.08), and I2C0 (P0.20/P0.22).',
        targetBoard: TARGET_BOARD,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    db.insert(schematics)
      .values({
        projectId: DEFAULT_PROJECT_ID,
        filename: 'main.cysch',
        canvasState: JSON.stringify(canvasState),
      })
      .run();

    db.insert(pinMappings).values(buildDefaultPinMappings(DEFAULT_PROJECT_ID)).run();

    const configs = canvasState.nodes
      .filter((n) => !['pin', 'ref'].includes(n.category))
      .map((n) => ({
        projectId: DEFAULT_PROJECT_ID,
        nodeId: n.id,
        componentType: n.type,
        instanceName: n.instanceName,
        propertiesJson: JSON.stringify(n.properties),
      }));
    if (configs.length > 0) {
      db.insert(componentConfigs).values(configs).run();
    }
    log('INFO', 'seed', 'Seeded reference project zephyr_pro_micro_app');
  } else {
    // Auto-migrate legacy inaccurate P0.17 ADC pin or mismatched wire-DRC reference schematic in existing DB
    const legacyAdcPin = db
      .select()
      .from(pinMappings)
      .where(eq(pinMappings.projectId, DEFAULT_PROJECT_ID))
      .all()
      .find((p) => p.alias === 'Pin_ADC' && p.gpioPin === 'P0.17');

    const isOffGrid = (state: CanvasState): boolean => {
      if (state.nodes.some((n) => n.x % 16 !== 0 || n.y % 16 !== 0 || n.width % 16 !== 0 || n.height % 16 !== 0)) {
        return true;
      }
      if (
        state.nodes.some((n) =>
          n.ports.some((p) => p.offsetY % 16 !== 0 || (p.offsetX !== undefined && p.offsetX % 16 !== 0))
        )
      ) {
        return true;
      }
      if (state.edges.some((e) => (e.waypoints ?? []).some((w) => w.x % 16 !== 0 || w.y % 16 !== 0))) {
        return true;
      }
      return false;
    };

    const schRow = db
      .select()
      .from(schematics)
      .where(eq(schematics.projectId, DEFAULT_PROJECT_ID))
      .get();
    let hasLegacyDrcWires = false;
    let hasOffGrid = false;
    if (schRow?.canvasState) {
      try {
        const parsed = JSON.parse(schRow.canvasState) as CanvasState;
        const hasSwappedDff = parsed.nodes.some(
          (n) =>
            n.type === 'dff' &&
            n.ports.some(
              (p) =>
                (p.id === 'q_out' && p.side !== 'right') ||
                (p.id === 'clk_in' && p.side !== 'left') ||
                p.label !== ''
            )
        );
        hasLegacyDrcWires =
          hasSwappedDff ||
          parsed.edges.some(
            (e) =>
              (e.id === 'e_pwm_led' && e.sourcePort === 'ov') ||
              (e.id === 'e_pwm_reset_and' && e.sourcePort === 'reset') ||
              (e.id === 'e_pwm_counter' && e.sourcePort === 'duty') ||
              (e.id === 'e_counter_irq' && e.targetPort === 'interrupt' && e.signalType !== 'interrupt')
          );
        hasOffGrid = isOffGrid(parsed);
      } catch {
        hasLegacyDrcWires = false;
        hasOffGrid = false;
      }
    }

    if (legacyAdcPin || hasLegacyDrcWires || hasOffGrid) {
      db.update(schematics)
        .set({ canvasState: JSON.stringify(canvasState) })
        .where(eq(schematics.projectId, DEFAULT_PROJECT_ID))
        .run();
      db.delete(pinMappings).where(eq(pinMappings.projectId, DEFAULT_PROJECT_ID)).run();
      db.insert(pinMappings).values(buildDefaultPinMappings(DEFAULT_PROJECT_ID)).run();
      db.update(projects)
        .set({ updatedAt: now, targetBoard: TARGET_BOARD })
        .where(eq(projects.id, DEFAULT_PROJECT_ID))
        .run();
      log('INFO', 'seed', 'Upgraded zephyr_pro_micro_app to 16px grid-locked DRC-clean schematic');
    }
  }

  // Ensure second sample project uses valid P0.02 SAADC pin and 16px grid alignment
  const sensorId = 'ble-env-node';
  const buildSensorCanvas = (): CanvasState => {
    const pick = (id: string) => canvasState.nodes.find((n) => n.id === id)!;
    return {
      viewport: { x: 0, y: 0, zoom: 1 },
      nodes: [
        pick('clock_1'),
        pick('i2c_1'),
        pick('pin_sda'),
        pick('pin_scl'),
        pick('adc_1'),
        pick('pin_adc'),
        pick('uart_1'),
        pick('pin_rx'),
        pick('pin_tx'),
      ],
      edges: [
        canvasState.edges.find((e) => e.id === 'e_i2c_sda')!,
        canvasState.edges.find((e) => e.id === 'e_i2c_scl')!,
        canvasState.edges.find((e) => e.id === 'e_pin_adc')!,
        canvasState.edges.find((e) => e.id === 'e_uart_rx')!,
        canvasState.edges.find((e) => e.id === 'e_uart_tx')!,
      ],
    };
  };

  const sensorExisting = db.select().from(projects).where(eq(projects.id, sensorId)).get();
  if (!sensorExisting) {
    const sensorCanvas = buildSensorCanvas();

    db.insert(projects)
      .values({
        id: sensorId,
        name: 'ble_env_sensor_node',
        description: 'Low-power I2C environmental sensor & SAADC battery monitor (P0.02/AIN0) with UART debug.',
        targetBoard: TARGET_BOARD,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    db.insert(schematics)
      .values({
        projectId: sensorId,
        filename: 'sensor.cysch',
        canvasState: JSON.stringify(sensorCanvas),
      })
      .run();

    db.insert(pinMappings)
      .values([
        { projectId: sensorId, gpioPin: 'P0.20', alias: 'Pin_SDA', peripheralNodeId: 'i2c_1', zephyrNodeLabel: 'i2c0' },
        { projectId: sensorId, gpioPin: 'P0.22', alias: 'Pin_SCL', peripheralNodeId: 'i2c_1', zephyrNodeLabel: 'i2c0' },
        { projectId: sensorId, gpioPin: 'P0.02', alias: 'Pin_ADC', peripheralNodeId: 'adc_1', zephyrNodeLabel: 'adc' },
        { projectId: sensorId, gpioPin: 'P0.06', alias: 'Pin_TX', peripheralNodeId: 'uart_1', zephyrNodeLabel: 'uart0' },
        { projectId: sensorId, gpioPin: 'P0.08', alias: 'Pin_RX', peripheralNodeId: 'uart_1', zephyrNodeLabel: 'uart0' },
      ])
      .run();
  } else {
    const sensorSch = db.select().from(schematics).where(eq(schematics.projectId, sensorId)).get();
    if (sensorSch?.canvasState) {
      try {
        const parsed = JSON.parse(sensorSch.canvasState) as CanvasState;
        const off =
          parsed.nodes.some(
            (n) =>
              n.x % 16 !== 0 ||
              n.y % 16 !== 0 ||
              n.width % 16 !== 0 ||
              n.height % 16 !== 0 ||
              n.ports.some((p) => p.offsetY % 16 !== 0 || (p.offsetX !== undefined && p.offsetX % 16 !== 0))
          ) ||
          parsed.edges.some((e) => (e.waypoints ?? []).some((w) => w.x % 16 !== 0 || w.y % 16 !== 0));
        if (off) {
          db.update(schematics)
            .set({ canvasState: JSON.stringify(buildSensorCanvas()) })
            .where(eq(schematics.projectId, sensorId))
            .run();
          log('INFO', 'seed', 'Upgraded ble_env_sensor_node to 16px grid-locked schematic');
        }
      } catch {
        // leave corrupted payload untouched
      }
    }
  }
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith('seed.ts');
if (isDirectRun) {
  seedDatabase();
  log('INFO', 'seed', 'Database seed finished cleanly');
}
