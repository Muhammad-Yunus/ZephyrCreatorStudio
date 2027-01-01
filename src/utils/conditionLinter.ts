import type { PinMappingRecord, SchematicEdge, SchematicNode } from '../types/schematic';

export type ScopeCategory = 'variable' | 'gpio' | 'function' | 'macro' | 'constant';

export interface ScopeSymbol {
  name: string;
  insertText: string;
  category: ScopeCategory;
  cType: string;
  valueType: 'bool' | 'int' | 'ptr' | 'void' | 'unknown';
  description: string;
  source?: string;
  arity?: [number, number]; // [minArgs, maxArgs] for functions/macros
  isVoid?: boolean;
}

export interface ConditionQuickFix {
  label: string;
  replacement: string;
}

export interface ConditionDiagnostic {
  id: string;
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  line: number;
  column: number;
  start: number;
  end: number;
  quickFix?: ConditionQuickFix;
}

export type TokenKind =
  | 'ident'
  | 'number'
  | 'keyword'
  | 'bool'
  | 'operator'
  | 'punct'
  | 'comment'
  | 'string'
  | 'invalid';

export interface ConditionToken {
  kind: TokenKind;
  value: string;
  start: number;
  end: number;
}

export interface ConditionTemplate {
  label: string;
  code: string;
  description: string;
}

export interface ConditionLintResult {
  ok: boolean; // true if zero hard errors
  inferredType: 'bool' | 'int' | 'ptr' | 'void' | 'unknown' | 'error';
  diagnostics: ConditionDiagnostic[];
  tokens: ConditionToken[];
  errorCount: number;
  warningCount: number;
  preview: string;
}

function sanitizeIdent(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned || 'item';
}

function nodeIdent(n: SchematicNode): string {
  return sanitizeIdent(n.instanceName.toLowerCase());
}

/**
 * Mirrors server/generator.ts 1:1 to expose the exact C++17 variables,
 * DeviceTree specs, device handles, helpers, and Zephyr macros in scope inside while (...).
 */
export function collectWhileLoopScope(
  nodes: SchematicNode[],
  edges: SchematicEdge[],
  _pinMappings: PinMappingRecord[],
  activeFrame?: SchematicNode | null
): { symbols: ScopeSymbol[]; templates: ConditionTemplate[] } {
  const symbols: ScopeSymbol[] = [];
  const seen = new Set<string>();
  const add = (sym: ScopeSymbol) => {
    if (seen.has(sym.name)) return;
    seen.add(sym.name);
    symbols.push(sym);
  };

  // Loop control flag (always auto-declared by generator when referenced by a conditional loop)
  add({
    name: 'g_loop_active',
    insertText: 'g_loop_active',
    category: 'variable',
    cType: 'volatile bool',
    valueType: 'bool',
    description: 'Default loop enable flag (declared automatically by generator)',
    source: 'Execution Region',
  });

  if (activeFrame && Number(activeFrame.properties.maxIterations ?? 0) > 0) {
    const iterName = `${nodeIdent(activeFrame)}_iter`;
    add({
      name: iterName,
      insertText: iterName,
      category: 'variable',
      cType: 'uint32_t',
      valueType: 'int',
      description: `Auto iteration counter for ${activeFrame.instanceName}`,
      source: activeFrame.instanceName,
    });
  }

  // Booleans / constants
  add({
    name: 'true',
    insertText: 'true',
    category: 'constant',
    cType: 'bool',
    valueType: 'bool',
    description: 'C++ boolean literal true (1)',
  });
  add({
    name: 'false',
    insertText: 'false',
    category: 'constant',
    cType: 'bool',
    valueType: 'bool',
    description: 'C++ boolean literal false (0)',
  });
  add({
    name: 'NULL',
    insertText: 'NULL',
    category: 'constant',
    cType: 'nullptr',
    valueType: 'ptr',
    description: 'Null pointer constant',
  });
  add({
    name: 'UINT32_MAX',
    insertText: 'UINT32_MAX',
    category: 'macro',
    cType: 'uint32_t',
    valueType: 'int',
    description: 'Maximum 32-bit unsigned integer (0xFFFFFFFFU)',
  });
  add({
    name: 'INT16_MAX',
    insertText: 'INT16_MAX',
    category: 'macro',
    cType: 'int16_t',
    valueType: 'int',
    description: 'Maximum 16-bit signed integer (32767)',
  });

  // Track frame-polled pins (same rule as generator.ts)
  const frameNodes = nodes.filter(
    (n) => n.category === 'frame' && (n.type === 'while_loop' || n.type === 'while_cond')
  );
  const getContainingFrame = (node: SchematicNode): SchematicNode | null => {
    const cx = node.x + node.width / 2;
    const cy = node.y + node.height / 2;
    const enc = frameNodes.filter(
      (f) => cx >= f.x && cx <= f.x + f.width && cy >= f.y && cy <= f.y + f.height
    );
    if (enc.length === 0) return null;
    enc.sort((a, b) => a.width * a.height - b.width * b.height);
    return enc[0];
  };

  const firstInputPinNames: string[] = [];
  const firstAdcRawNames: string[] = [];
  const firstCtrlRegNames: string[] = [];

  for (const n of nodes) {
    const id = nodeIdent(n);
    switch (n.type) {
      case 'gpio_led':
        add({
          name: `g_${id}`,
          insertText: `gpio_pin_get_dt(&g_${id}) > 0`,
          category: 'gpio',
          cType: 'struct gpio_dt_spec',
          valueType: 'ptr',
          description: `LED GPIO (${String(n.properties.gpioPin ?? 'P0.15')})`,
          source: n.instanceName,
        });
        break;
      case 'gpio_button':
        firstInputPinNames.push(`g_${id}`);
        add({
          name: `g_${id}`,
          insertText: `gpio_pin_get_dt(&g_${id}) > 0`,
          category: 'gpio',
          cType: 'struct gpio_dt_spec',
          valueType: 'ptr',
          description: `Button GPIO (${String(n.properties.gpioPin ?? 'P0.24')})`,
          source: n.instanceName,
        });
        add({
          name: `g_${id}_events`,
          insertText: `g_${id}_events`,
          category: 'variable',
          cType: 'volatile uint32_t',
          valueType: 'int',
          description: `Press event counter for ${n.instanceName}`,
          source: n.instanceName,
        });
        break;
      case 'pin': {
        const insideFrame = Boolean(getContainingFrame(n));
        const connectedToLogicOrPin = edges.some((e) => e.source === n.id || e.target === n.id);
        if (insideFrame && connectedToLogicOrPin) {
          const isInput = edges.some((e) => e.source === n.id);
          if (isInput) firstInputPinNames.push(`g_${id}`);
          add({
            name: `g_${id}`,
            insertText: `gpio_pin_get_dt(&g_${id}) > 0`,
            category: 'gpio',
            cType: 'struct gpio_dt_spec',
            valueType: 'ptr',
            description: `Frame-polled pin (${n.gpioPin ?? String(n.properties.gpioPin ?? 'P0.17')})`,
            source: n.instanceName,
          });
        }
        break;
      }
      case 'adc':
        firstAdcRawNames.push(`g_${id}_raw`);
        add({
          name: `g_${id}`,
          insertText: `adc_is_ready_dt(&g_${id})`,
          category: 'variable',
          cType: 'struct adc_dt_spec',
          valueType: 'ptr',
          description: `SAADC channel (${String(n.properties.gpioPin ?? 'P0.02')})`,
          source: n.instanceName,
        });
        add({
          name: `g_${id}_raw`,
          insertText: `g_${id}_raw`,
          category: 'variable',
          cType: 'int16_t',
          valueType: 'int',
          description: `Latest raw SAADC sample from ${n.instanceName}`,
          source: n.instanceName,
        });
        if (edges.some((e) => e.target === n.id && e.targetPort === 'soc')) {
          add({
            name: `g_${id}_soc_req`,
            insertText: `g_${id}_soc_req`,
            category: 'variable',
            cType: 'volatile bool',
            valueType: 'bool',
            description: `Deferred SAADC trigger flag for ${n.instanceName}.soc`,
            source: n.instanceName,
          });
        }
        break;
      case 'battery_mon':
        add({
          name: `g_${id}_raw`,
          insertText: `g_${id}_raw`,
          category: 'variable',
          cType: 'int16_t',
          valueType: 'int',
          description: `Raw battery SAADC reading from ${n.instanceName}`,
          source: n.instanceName,
        });
        if (edges.some((e) => e.target === n.id && e.targetPort === 'soc')) {
          add({
            name: `g_${id}_soc_req`,
            insertText: `g_${id}_soc_req`,
            category: 'variable',
            cType: 'volatile bool',
            valueType: 'bool',
            description: `Deferred conversion flag for ${n.instanceName}.soc`,
            source: n.instanceName,
          });
        }
        break;
      case 'servo':
        if (edges.some((e) => e.target === n.id && e.targetPort === 'step')) {
          add({
            name: `g_${id}_step_req`,
            insertText: `g_${id}_step_req`,
            category: 'variable',
            cType: 'volatile bool',
            valueType: 'bool',
            description: `Step trigger flag for ${n.instanceName}.step`,
            source: n.instanceName,
          });
          add({
            name: `g_${id}_angle`,
            insertText: `g_${id}_angle < 180U`,
            category: 'variable',
            cType: 'uint16_t',
            valueType: 'int',
            description: `Current servo angle (0..180 deg) for ${n.instanceName}`,
            source: n.instanceName,
          });
        }
        break;
      case 'ws2812':
        if (edges.some((e) => e.target === n.id && e.targetPort === 'trig')) {
          add({
            name: `g_${id}_trig_req`,
            insertText: `g_${id}_trig_req`,
            category: 'variable',
            cType: 'volatile bool',
            valueType: 'bool',
            description: `Frame advance flag for ${n.instanceName}.trig`,
            source: n.instanceName,
          });
          add({
            name: `g_${id}_idx`,
            insertText: `g_${id}_idx`,
            category: 'variable',
            cType: 'uint16_t',
            valueType: 'int',
            description: `Active pixel index for ${n.instanceName}`,
            source: n.instanceName,
          });
        }
        break;
      case 'rng':
        if (edges.some((e) => e.target === n.id && e.targetPort === 'req')) {
          add({
            name: `g_${id}_req`,
            insertText: `g_${id}_req`,
            category: 'variable',
            cType: 'volatile bool',
            valueType: 'bool',
            description: `Entropy sample request flag for ${n.instanceName}.req`,
            source: n.instanceName,
          });
        }
        if (edges.some((e) => e.source === n.id && e.sourcePort === 'out') || edges.some((e) => e.target === n.id && e.targetPort === 'req')) {
          add({
            name: `g_${id}_val`,
            insertText: `g_${id}_val`,
            category: 'variable',
            cType: 'uint32_t',
            valueType: 'int',
            description: `Latest TRNG 32-bit value from ${n.instanceName}`,
            source: n.instanceName,
          });
        }
        break;
      case 'control_reg': {
        const regName = `g_${sanitizeIdent(n.instanceName)}`;
        firstCtrlRegNames.push(regName);
        add({
          name: regName,
          insertText: `(${regName} & 0x01U) != 0U`,
          category: 'variable',
          cType: 'volatile uint8_t',
          valueType: 'int',
          description: `8-bit control register (${String(n.properties.initialValue ?? '0x00')})`,
          source: n.instanceName,
        });
        break;
      }
      case 'status_reg': {
        const regName = `g_${sanitizeIdent(n.instanceName)}`;
        add({
          name: regName,
          insertText: `(${regName} & 0x01U) != 0U`,
          category: 'variable',
          cType: 'volatile uint8_t',
          valueType: 'int',
          description: '8-bit status/event flag register',
          source: n.instanceName,
        });
        break;
      }
      case 'dff':
        add({
          name: `g_${id}_q`,
          insertText: `g_${id}_q`,
          category: 'variable',
          cType: 'volatile bool',
          valueType: 'bool',
          description: `D flip-flop latched Q output (${n.instanceName})`,
          source: n.instanceName,
        });
        break;
      case 'schmitt':
        add({
          name: `g_${id}_debounce_ms`,
          insertText: `g_${id}_debounce_ms`,
          category: 'variable',
          cType: 'const uint32_t',
          valueType: 'int',
          description: `Debounce window for ${n.instanceName}`,
          source: n.instanceName,
        });
        break;
      case 'uart': {
        const dev = sanitizeIdent(String(n.properties.zephyrDevice ?? 'uart0'));
        add({
          name: `${dev}_dev`,
          insertText: `device_is_ready(${dev}_dev)`,
          category: 'variable',
          cType: 'const struct device *',
          valueType: 'ptr',
          description: `UART device handle (${dev})`,
          source: n.instanceName,
        });
        break;
      }
      case 'i2c':
      case 'spi':
      case 'qdec': {
        const dev = sanitizeIdent(String(n.properties.zephyrDevice ?? n.type));
        add({
          name: `${dev}_dev`,
          insertText: `device_is_ready(${dev}_dev)`,
          category: 'variable',
          cType: 'const struct device *',
          valueType: 'ptr',
          description: `Device handle (${dev})`,
          source: n.instanceName,
        });
        if ((n.type === 'i2c' || n.type === 'spi') && edges.some((e) => e.target === n.id && e.targetPort === 'xfer')) {
          add({
            name: `g_${id}_xfer_req`,
            insertText: `g_${id}_xfer_req`,
            category: 'variable',
            cType: 'volatile bool',
            valueType: 'bool',
            description: `Deferred bus transfer flag for ${n.instanceName}.xfer`,
            source: n.instanceName,
          });
        }
        break;
      }
      case 'temp_sensor':
        add({
          name: 'temp_dev',
          insertText: 'device_is_ready(temp_dev)',
          category: 'variable',
          cType: 'const struct device *',
          valueType: 'ptr',
          description: 'Internal nRF52840 die temperature device',
          source: n.instanceName,
        });
        if (edges.some((e) => e.target === n.id && e.targetPort === 'soc')) {
          add({
            name: `g_${id}_soc_req`,
            insertText: `g_${id}_soc_req`,
            category: 'variable',
            cType: 'volatile bool',
            valueType: 'bool',
            description: `Deferred temperature sample flag for ${n.instanceName}.soc`,
            source: n.instanceName,
          });
        }
        break;
      case 'watchdog':
        add({
          name: 'wdt_dev',
          insertText: 'device_is_ready(wdt_dev)',
          category: 'variable',
          cType: 'const struct device *',
          valueType: 'ptr',
          description: 'Hardware Watchdog device (wdt0)',
          source: n.instanceName,
        });
        add({
          name: 'g_wdt_channel',
          insertText: 'g_wdt_channel >= 0',
          category: 'variable',
          cType: 'int',
          valueType: 'int',
          description: 'Installed WDT channel index',
          source: n.instanceName,
        });
        break;
      case 'smf':
        if (edges.some((e) => e.target === n.id)) {
          add({
            name: `g_${id}_evt_req`,
            insertText: `g_${id}_evt_req`,
            category: 'variable',
            cType: 'volatile bool',
            valueType: 'bool',
            description: `SMF step event flag for ${n.instanceName}`,
            source: n.instanceName,
          });
        }
        break;
      case 'k_timer':
        if (nodes.some((x) => x.type === 'logger')) {
          add({
            name: `g_${id}_log_req`,
            insertText: `g_${id}_log_req`,
            category: 'variable',
            cType: 'volatile bool',
            valueType: 'bool',
            description: `Timer tick flag for ${n.instanceName}`,
            source: n.instanceName,
          });
        }
        break;
      default:
        break;
    }
  }

  // Standalone helper gates emitted by generator
  if (nodes.some((n) => n.type === 'not_gate')) {
    add({
      name: 'logic_not_eval',
      insertText: 'logic_not_eval(g_loop_active)',
      category: 'function',
      cType: 'bool(bool a)',
      valueType: 'bool',
      description: 'Generated NOT gate helper',
      arity: [1, 1],
    });
  }
  if (nodes.some((n) => n.type === 'and_gate')) {
    add({
      name: 'logic_and_eval',
      insertText: 'logic_and_eval(a, b)',
      category: 'function',
      cType: 'bool(bool a, bool b)',
      valueType: 'bool',
      description: 'Generated AND gate helper',
      arity: [2, 2],
    });
  }
  if (nodes.some((n) => n.type === 'or_gate')) {
    add({
      name: 'logic_or_eval',
      insertText: 'logic_or_eval(a, b)',
      category: 'function',
      cType: 'bool(bool a, bool b)',
      valueType: 'bool',
      description: 'Generated OR gate helper',
      arity: [2, 2],
    });
  }

  // Zephyr RTOS functions & macros available inside main()
  const zephyrBuiltins: ScopeSymbol[] = [
    {
      name: 'gpio_pin_get_dt',
      insertText: `gpio_pin_get_dt(&${firstInputPinNames[0] ?? 'g_pin_button'}) > 0`,
      category: 'function',
      cType: 'int(const struct gpio_dt_spec *)',
      valueType: 'int',
      description: 'Reads logical level of a GPIO (returns 0, 1, or negative errno)',
      arity: [1, 1],
    },
    {
      name: 'gpio_is_ready_dt',
      insertText: `gpio_is_ready_dt(&${firstInputPinNames[0] ?? 'g_pin_button'})`,
      category: 'function',
      cType: 'bool(const struct gpio_dt_spec *)',
      valueType: 'bool',
      description: 'Checks if a GPIO controller is initialized and ready',
      arity: [1, 1],
    },
    {
      name: 'adc_is_ready_dt',
      insertText: 'adc_is_ready_dt(&g_saadc_0)',
      category: 'function',
      cType: 'bool(const struct adc_dt_spec *)',
      valueType: 'bool',
      description: 'Checks if an SAADC channel device is ready',
      arity: [1, 1],
    },
    {
      name: 'device_is_ready',
      insertText: 'device_is_ready(uart0_dev)',
      category: 'function',
      cType: 'bool(const struct device *)',
      valueType: 'bool',
      description: 'Returns true if a Zephyr device is initialized',
      arity: [1, 1],
    },
    {
      name: 'k_uptime_get',
      insertText: 'k_uptime_get() < 10000',
      category: 'function',
      cType: 'int64_t(void)',
      valueType: 'int',
      description: 'System uptime in milliseconds (64-bit)',
      arity: [0, 0],
    },
    {
      name: 'k_uptime_get_32',
      insertText: 'k_uptime_get_32() < 10000U',
      category: 'function',
      cType: 'uint32_t(void)',
      valueType: 'int',
      description: 'System uptime in milliseconds (32-bit)',
      arity: [0, 0],
    },
    {
      name: 'BIT',
      insertText: 'BIT(0)',
      category: 'macro',
      cType: 'unsigned long(n)',
      valueType: 'int',
      description: 'Bitmask macro: (1UL << n)',
      arity: [1, 1],
    },
    {
      name: 'ARRAY_SIZE',
      insertText: 'ARRAY_SIZE(buf)',
      category: 'macro',
      cType: 'size_t(arr)',
      valueType: 'int',
      description: 'Number of elements in a static C array',
      arity: [1, 1],
    },
    {
      name: 'DT_ALIAS',
      insertText: 'DT_ALIAS(sw0)',
      category: 'macro',
      cType: 'devicetree_id',
      valueType: 'unknown',
      description: 'DeviceTree alias node reference (sw0, led0)',
      arity: [1, 1],
    },
    {
      name: 'DT_NODELABEL',
      insertText: 'DT_NODELABEL(uart0)',
      category: 'macro',
      cType: 'devicetree_id',
      valueType: 'unknown',
      description: 'DeviceTree node label reference',
      arity: [1, 1],
    },
    // Void functions registered so linter gives exact error if user puts them in while(...)
    {
      name: 'gpio_pin_set_dt',
      insertText: 'gpio_pin_set_dt',
      category: 'function',
      cType: 'int(spec, val)',
      valueType: 'void',
      description: 'Output setter — not a boolean condition',
      arity: [2, 2],
      isVoid: true,
    },
    {
      name: 'k_msleep',
      insertText: 'k_msleep',
      category: 'function',
      cType: 'int32_t(ms)',
      valueType: 'void',
      description: 'Sleep call — use delayMs property instead',
      arity: [1, 1],
      isVoid: true,
    },
    {
      name: 'uart_write_str',
      insertText: 'uart_write_str',
      category: 'function',
      cType: 'void(dev, str)',
      valueType: 'void',
      description: 'Void helper — cannot evaluate to bool',
      arity: [2, 2],
      isVoid: true,
    },
  ];
  for (const b of zephyrBuiltins) add(b);

  // Contextual quick boolean templates
  const templates: ConditionTemplate[] = [
    {
      label: 'Flag active',
      code: 'g_loop_active',
      description: 'Run while default volatile bool flag is true',
    },
    {
      label: 'Uptime < 10s',
      code: 'k_uptime_get() < 10000',
      description: 'Run for the first 10 seconds after boot',
    },
  ];
  if (firstInputPinNames[0]) {
    templates.push({
      label: 'Pin HIGH',
      code: `gpio_pin_get_dt(&${firstInputPinNames[0]}) > 0`,
      description: `Run while ${firstInputPinNames[0]} reads active/HIGH`,
    });
    templates.push({
      label: 'Flag & !Pin',
      code: `g_loop_active && !(gpio_pin_get_dt(&${firstInputPinNames[0]}) > 0)`,
      description: 'Run while flag is set and input pin is released',
    });
  }
  if (firstAdcRawNames[0]) {
    templates.push({
      label: 'ADC > 2048',
      code: `${firstAdcRawNames[0]} > 2048`,
      description: `Run while ${firstAdcRawNames[0]} exceeds mid-scale threshold`,
    });
  }
  if (firstCtrlRegNames[0]) {
    templates.push({
      label: 'Reg Bit0 set',
      code: `(${firstCtrlRegNames[0]} & 0x01U) != 0U`,
      description: `Run while bit 0 of ${firstCtrlRegNames[0]} is set`,
    });
  }

  return { symbols, templates };
}

// ---------- Tokenizer ----------
const FORBIDDEN_KEYWORDS = new Set([
  'if',
  'else',
  'for',
  'while',
  'do',
  'switch',
  'case',
  'default',
  'return',
  'break',
  'continue',
  'goto',
  'struct',
  'class',
  'enum',
  'union',
  'typedef',
  'void',
  'int',
  'bool',
  'float',
  'double',
  'char',
  'uint8_t',
  'uint16_t',
  'uint32_t',
  'int16_t',
  'int32_t',
  'static',
  'const',
  'volatile',
]);

const TWO_CHAR_OPS = new Set([
  '&&',
  '||',
  '==',
  '!=',
  '<=',
  '>=',
  '<<',
  '>>',
  '->',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '&=',
  '|=',
  '^=',
  '++',
  '--',
]);

const ONE_CHAR_OPS = new Set(['!', '~', '&', '|', '^', '<', '>', '=', '+', '-', '*', '/', '%', '?']);
const PUNCT_CHARS = new Set(['(', ')', '[', ']', '{', '}', ',', '.', ';', ':']);

export function tokenizeCCondition(input: string): {
  tokens: ConditionToken[];
  unclosedCommentAt: number | null;
} {
  const tokens: ConditionToken[] = [];
  let i = 0;
  let unclosedCommentAt: number | null = null;

  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Line comment
    if (ch === '/' && input[i + 1] === '/') {
      const start = i;
      while (i < input.length && input[i] !== '\n') i++;
      tokens.push({ kind: 'comment', value: input.slice(start, i), start, end: i });
      continue;
    }

    // Block comment
    if (ch === '/' && input[i + 1] === '*') {
      const start = i;
      const closeIdx = input.indexOf('*/', i + 2);
      if (closeIdx === -1) {
        unclosedCommentAt = start;
        tokens.push({ kind: 'comment', value: input.slice(start), start, end: input.length });
        break;
      }
      i = closeIdx + 2;
      tokens.push({ kind: 'comment', value: input.slice(start, i), start, end: i });
      continue;
    }

    // String / char literals
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i;
      i++;
      while (i < input.length && input[i] !== quote) {
        if (input[i] === '\\' && i + 1 < input.length) i += 2;
        else i++;
      }
      if (i < input.length) i++;
      tokens.push({ kind: 'string', value: input.slice(start, i), start, end: i });
      continue;
    }

    // Numbers (hex, bin, dec, float + U/UL/ULL/f suffix)
    if (/[0-9]/.test(ch)) {
      const start = i;
      if (ch === '0' && (input[i + 1] === 'x' || input[i + 1] === 'X')) {
        i += 2;
        while (i < input.length && /[0-9a-fA-F]/.test(input[i])) i++;
      } else if (ch === '0' && (input[i + 1] === 'b' || input[i + 1] === 'B')) {
        i += 2;
        while (i < input.length && /[01]/.test(input[i])) i++;
      } else {
        while (i < input.length && /[0-9.]/.test(input[i])) i++;
      }
      while (i < input.length && /[uUlLfF]/.test(input[i])) i++;
      tokens.push({ kind: 'number', value: input.slice(start, i), start, end: i });
      continue;
    }

    // Identifiers & keywords
    if (/[a-zA-Z_]/.test(ch)) {
      const start = i;
      while (i < input.length && /[a-zA-Z0-9_]/.test(input[i])) i++;
      const value = input.slice(start, i);
      const kind: TokenKind =
        value === 'true' || value === 'false'
          ? 'bool'
          : FORBIDDEN_KEYWORDS.has(value) || value === 'sizeof'
          ? 'keyword'
          : 'ident';
      tokens.push({ kind, value, start, end: i });
      continue;
    }

    // 2-char operators
    const pair = input.slice(i, i + 2);
    if (TWO_CHAR_OPS.has(pair)) {
      tokens.push({ kind: 'operator', value: pair, start: i, end: i + 2 });
      i += 2;
      continue;
    }

    // 1-char operators
    if (ONE_CHAR_OPS.has(ch)) {
      tokens.push({ kind: 'operator', value: ch, start: i, end: i + 1 });
      i++;
      continue;
    }

    // Punctuation
    if (PUNCT_CHARS.has(ch)) {
      tokens.push({ kind: 'punct', value: ch, start: i, end: i + 1 });
      i++;
      continue;
    }

    tokens.push({ kind: 'invalid', value: ch, start: i, end: i + 1 });
    i++;
  }

  return { tokens, unclosedCommentAt };
}

function offsetToLineCol(text: string, offset: number): { line: number; column: number } {
  const safe = Math.max(0, Math.min(text.length, offset));
  let line = 1;
  let lastNl = -1;
  for (let i = 0; i < safe; i++) {
    if (text[i] === '\n') {
      line++;
      lastNl = i;
    }
  }
  return { line, column: safe - lastNl };
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

function findClosestSymbol(name: string, scope: ScopeSymbol[]): ScopeSymbol | null {
  let best: ScopeSymbol | null = null;
  let bestDist = Infinity;
  const low = name.toLowerCase();
  for (const s of scope) {
    if (s.isVoid) continue;
    const d = levenshtein(low, s.name.toLowerCase());
    if (d < bestDist && d <= Math.max(2, Math.floor(s.name.length / 3))) {
      bestDist = d;
      best = s;
    }
  }
  return best;
}

type ExprType = 'bool' | 'int' | 'ptr' | 'void' | 'unknown' | 'error';

/**
 * Full C boolean condition linter:
 * - Lexical & syntax check (balanced parens, no assignments/statements, valid operators, arity)
 * - Scope validation against actual globals/pins/macros available on the canvas
 * - Boolean evaluation enforcement with one-click quick fixes
 */
export function lintCCondition(raw: string, scope: ScopeSymbol[]): ConditionLintResult {
  const { tokens, unclosedCommentAt } = tokenizeCCondition(raw);
  const diagnostics: ConditionDiagnostic[] = [];
  const scopeMap = new Map(scope.map((s) => [s.name, s]));
  let diagSeq = 0;

  const pushDiag = (
    severity: ConditionDiagnostic['severity'],
    code: string,
    message: string,
    start: number,
    end: number,
    quickFix?: ConditionQuickFix
  ) => {
    const { line, column } = offsetToLineCol(raw, start);
    diagnostics.push({ id: `cd_${++diagSeq}`, severity, code, message, line, column, start, end, quickFix });
  };

  if (unclosedCommentAt !== null) {
    pushDiag('error', 'C-SYN-01', 'Unclosed block comment /* ... */', unclosedCommentAt, raw.length);
  }

  const codeTokens = tokens.filter((t) => t.kind !== 'comment');
  if (codeTokens.length === 0) {
    pushDiag('error', 'C-EMPTY-01', 'Condition expression cannot be empty. Provide a boolean expression.', 0, 0, {
      label: 'Use g_loop_active',
      replacement: 'g_loop_active',
    });
    return {
      ok: false,
      inferredType: 'error',
      diagnostics,
      tokens,
      errorCount: diagnostics.filter((d) => d.severity === 'error').length,
      warningCount: 0,
      preview: 'while (/* empty */)',
    };
  }

  // Early token-level checks
  for (const t of codeTokens) {
    if (t.kind === 'invalid') {
      pushDiag('error', 'C-LEX-01', `Invalid character "${t.value}" in C condition expression.`, t.start, t.end);
    } else if (t.value === ';' || t.value === '{' || t.value === '}') {
      pushDiag(
        'error',
        'C-SYN-02',
        `Disallowed statement token "${t.value}" inside while (...) condition.`,
        t.start,
        t.end
      );
    } else if (t.kind === 'keyword' && FORBIDDEN_KEYWORDS.has(t.value)) {
      pushDiag(
        'error',
        'C-SYN-03',
        `Keyword "${t.value}" is not allowed inside a while (...) boolean expression.`,
        t.start,
        t.end
      );
    } else if (t.value === '=') {
      const fixed = `${raw.slice(0, t.start)}==${raw.slice(t.end)}`;
      pushDiag(
        'error',
        'C-ASSIGN-01',
        'Assignment "=" inside while (...) condition — did you mean equality comparison "=="?',
        t.start,
        t.end,
        { label: 'Change "=" to "=="', replacement: fixed }
      );
    } else if (['+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '++', '--'].includes(t.value)) {
      pushDiag(
        'error',
        'C-ASSIGN-02',
        `Side-effect operator "${t.value}" is discouraged/disallowed inside while (...) condition.`,
        t.start,
        t.end
      );
    } else if (t.kind === 'string' && !t.value.endsWith(t.value[0])) {
      pushDiag('error', 'C-LEX-02', 'Unterminated string/character literal.', t.start, t.end);
    }
  }

  // Recursive descent parser with type inference
  let pos = 0;
  const peek = () => codeTokens[pos] ?? null;
  const consume = () => codeTokens[pos++] ?? null;

  const parseExpr = (): ExprType => parseTernary();

  const parseTernary = (): ExprType => {
    const cond = parseOr();
    if (peek()?.value === '?') {
      consume();
      const thenT = parseExpr();
      if (peek()?.value !== ':') {
        const cur = peek() ?? codeTokens[codeTokens.length - 1];
        pushDiag('error', 'C-SYN-04', 'Expected ":" in ternary expression.', cur.start, cur.end);
        return 'error';
      }
      consume();
      const elseT = parseTernary();
      if (cond === 'void') {
        pushDiag('error', 'C-BOOL-02', 'Void expression cannot be used as ternary condition.', 0, 0);
      }
      if (thenT === elseT) return thenT;
      if (thenT === 'bool' && elseT === 'bool') return 'bool';
      return 'unknown';
    }
    return cond;
  };

  const parseOr = (): ExprType => {
    let left = parseAnd();
    while (peek()?.value === '||') {
      const op = consume()!;
      const right = parseAnd();
      if (left === 'void' || right === 'void') {
        pushDiag('error', 'C-BOOL-02', 'Void operand cannot be used with "||".', op.start, op.end);
      }
      left = 'bool';
    }
    return left;
  };

  const parseAnd = (): ExprType => {
    let left = parseBitOr();
    while (peek()?.value === '&&') {
      const op = consume()!;
      const right = parseBitOr();
      if (left === 'void' || right === 'void') {
        pushDiag('error', 'C-BOOL-02', 'Void operand cannot be used with "&&".', op.start, op.end);
      }
      left = 'bool';
    }
    return left;
  };

  const parseBitOr = (): ExprType => {
    let left = parseBitXor();
    while (peek()?.value === '|') {
      consume();
      parseBitXor();
      left = 'int';
    }
    return left;
  };

  const parseBitXor = (): ExprType => {
    let left = parseBitAnd();
    while (peek()?.value === '^') {
      consume();
      parseBitAnd();
      left = 'int';
    }
    return left;
  };

  const parseBitAnd = (): ExprType => {
    let left = parseEquality();
    while (peek()?.value === '&') {
      consume();
      parseEquality();
      left = 'int';
    }
    return left;
  };

  const parseEquality = (): ExprType => {
    let left = parseRelational();
    while (peek() && ['==', '!='].includes(peek()!.value)) {
      const op = consume()!;
      const right = parseRelational();
      if (left === 'void' || right === 'void') {
        pushDiag('error', 'C-BOOL-02', `Cannot compare void expression with "${op.value}".`, op.start, op.end);
      }
      left = 'bool';
    }
    return left;
  };

  const parseRelational = (): ExprType => {
    let left = parseShift();
    while (peek() && ['<', '<=', '>', '>='].includes(peek()!.value)) {
      const op = consume()!;
      const right = parseShift();
      if (left === 'void' || right === 'void') {
        pushDiag('error', 'C-BOOL-02', `Cannot compare void expression with "${op.value}".`, op.start, op.end);
      }
      left = 'bool';
    }
    return left;
  };

  const parseShift = (): ExprType => {
    let left = parseAdditive();
    while (peek() && ['<<', '>>'].includes(peek()!.value)) {
      consume();
      parseAdditive();
      left = 'int';
    }
    return left;
  };

  const parseAdditive = (): ExprType => {
    let left = parseMultiplicative();
    while (peek() && ['+', '-'].includes(peek()!.value)) {
      consume();
      parseMultiplicative();
      left = 'int';
    }
    return left;
  };

  const parseMultiplicative = (): ExprType => {
    let left = parseUnary();
    while (peek() && ['*', '/', '%'].includes(peek()!.value)) {
      consume();
      parseUnary();
      left = 'int';
    }
    return left;
  };

  const parseUnary = (): ExprType => {
    const t = peek();
    if (!t) {
      const last = codeTokens[codeTokens.length - 1];
      pushDiag('error', 'C-SYN-05', 'Unexpected end of expression; expected operand.', last.end, last.end);
      return 'error';
    }
    if (t.value === '!') {
      consume();
      const sub = parseUnary();
      if (sub === 'void') {
        pushDiag('error', 'C-BOOL-02', 'Cannot negate a void expression.', t.start, t.end);
      }
      return 'bool';
    }
    if (t.value === '~' || t.value === '+' || t.value === '-') {
      consume();
      parseUnary();
      return 'int';
    }
    if (t.value === '&') {
      consume();
      parseUnary();
      return 'ptr';
    }
    if (t.value === '*') {
      consume();
      parseUnary();
      return 'unknown';
    }
    if (t.value === 'sizeof') {
      consume();
      if (peek()?.value === '(') {
        consume();
        let depth = 1;
        while (peek() && depth > 0) {
          const cur = consume()!;
          if (cur.value === '(') depth++;
          else if (cur.value === ')') depth--;
        }
      }
      return 'int';
    }
    return parsePostfix();
  };

  const parsePostfix = (): ExprType => {
    let type = parsePrimary();
    while (peek()) {
      const t = peek()!;
      if (t.value === '[') {
        consume();
        parseExpr();
        if (peek()?.value !== ']') {
          pushDiag('error', 'C-SYN-06', 'Missing closing "]" bracket.', t.start, t.end);
        } else {
          consume();
        }
        type = 'unknown';
      } else if (t.value === '.' || t.value === '->') {
        consume();
        const field = peek();
        if (!field || field.kind !== 'ident') {
          pushDiag('error', 'C-SYN-07', `Expected field name after "${t.value}".`, t.start, t.end);
          return 'error';
        }
        consume();
        type = 'unknown';
      } else {
        break;
      }
    }
    return type;
  };

  const parsePrimary = (): ExprType => {
    const t = peek();
    if (!t) {
      const last = codeTokens[codeTokens.length - 1];
      pushDiag('error', 'C-SYN-05', 'Unexpected end of expression.', last.end, last.end);
      return 'error';
    }

    if (t.value === '(') {
      consume();
      if (peek()?.value === ')') {
        pushDiag('error', 'C-SYN-08', 'Empty parentheses "()" are invalid.', t.start, peek()!.end);
        consume();
        return 'error';
      }
      const inner = parseExpr();
      if (peek()?.value !== ')') {
        pushDiag('error', 'C-SYN-06', 'Missing closing ")" parenthesis.', t.start, t.end);
      } else {
        consume();
      }
      return inner;
    }

    if (t.kind === 'bool') {
      consume();
      return 'bool';
    }

    if (t.kind === 'number') {
      consume();
      return 'int';
    }

    if (t.kind === 'string') {
      consume();
      return 'ptr';
    }

    if (t.kind === 'ident') {
      consume();
      const sym = scopeMap.get(t.value);
      // Function / macro call
      if (peek()?.value === '(') {
        const openP = consume()!;
        let argCount = 0;
        if (peek()?.value !== ')') {
          while (peek()) {
            argCount++;
            parseExpr();
            if (peek()?.value === ',') {
              consume();
            } else {
              break;
            }
          }
        }
        if (peek()?.value !== ')') {
          pushDiag('error', 'C-SYN-06', `Missing closing ")" in call to ${t.value}(...).`, openP.start, openP.end);
        } else {
          consume();
        }
        if (!sym) {
          const near = findClosestSymbol(t.value, scope);
          pushDiag(
            'warning',
            'C-SCOPE-01',
            `Function or macro "${t.value}" is not declared in canvas scope.${near ? ` Did you mean "${near.name}"?` : ''}`,
            t.start,
            t.end
          );
          return 'unknown';
        }
        if (sym.arity && (argCount < sym.arity[0] || argCount > sym.arity[1])) {
          const expected = sym.arity[0] === sym.arity[1] ? `${sym.arity[0]}` : `${sym.arity[0]}–${sym.arity[1]}`;
          pushDiag(
            'error',
            'C-ARITY-01',
            `"${sym.name}" expects ${expected} argument(s), got ${argCount}.`,
            t.start,
            t.end
          );
        }
        if (sym.isVoid) {
          pushDiag(
            'error',
            'C-BOOL-02',
            `"${sym.name}(...)" is a side-effect / void helper and cannot evaluate to a boolean condition.`,
            t.start,
            t.end
          );
          return 'void';
        }
        return sym.valueType;
      }

      if (!sym) {
        const near = findClosestSymbol(t.value, scope);
        pushDiag(
          'warning',
          'C-SCOPE-02',
          `Identifier "${t.value}" is not found in current canvas scope.${near ? ` Did you mean "${near.name}"?` : ''}`,
          t.start,
          t.end,
          near
            ? {
                label: `Replace with ${near.name}`,
                replacement: `${raw.slice(0, t.start)}${near.name}${raw.slice(t.end)}`,
              }
            : undefined
        );
        return 'unknown';
      }
      if (sym.isVoid) {
        pushDiag(
          'error',
          'C-BOOL-02',
          `"${sym.name}" is not a boolean variable.`,
          t.start,
          t.end
        );
        return 'void';
      }
      return sym.valueType;
    }

    pushDiag('error', 'C-SYN-09', `Unexpected token "${t.value}" in condition expression.`, t.start, t.end);
    consume();
    return 'error';
  };

  let inferredType: ExprType = 'error';
  const hasHardTokenErr = diagnostics.some((d) => ['C-SYN-02', 'C-SYN-03', 'C-ASSIGN-01', 'C-ASSIGN-02', 'C-LEX-01'].includes(d.code));
  if (!hasHardTokenErr) {
    inferredType = parseExpr();
    if (pos < codeTokens.length) {
      const extra = codeTokens[pos];
      pushDiag(
        'error',
        'C-SYN-10',
        `Unexpected trailing token "${extra.value}" after expression.`,
        extra.start,
        extra.end
      );
    }
  }

  // Top-level Boolean evaluation enforcement
  const trimmed = raw.trim();
  if (inferredType === 'int') {
    const isPinCall = /^\s*gpio_pin_get_dt\s*\(/.test(trimmed);
    const fixText = isPinCall ? `${trimmed} > 0` : `(${trimmed}) != 0`;
    if (trimmed === '0' || trimmed === '1') {
      pushDiag(
        'error',
        'C-BOOL-01',
        `Integer literal "${trimmed}" is not a boolean. Use explicit "${trimmed === '1' ? 'true' : 'false'}".`,
        0,
        raw.length,
        { label: `Use ${trimmed === '1' ? 'true' : 'false'}`, replacement: trimmed === '1' ? 'true' : 'false' }
      );
    } else {
      pushDiag(
        'error',
        'C-BOOL-01',
        `Condition must evaluate to boolean (true/false), not integer. Add an explicit comparison operator.`,
        0,
        raw.length,
        { label: `Make boolean: ${isPinCall ? '> 0' : '!= 0'}`, replacement: fixText }
      );
    }
  } else if (inferredType === 'ptr') {
    pushDiag(
      'error',
      'C-BOOL-03',
      'Condition must evaluate to boolean (true/false), not pointer/struct. Use != NULL or wrap with device_is_ready(...) / gpio_pin_get_dt(...) > 0.',
      0,
      raw.length,
      { label: 'Compare != NULL', replacement: `(${trimmed}) != NULL` }
    );
  } else if (inferredType === 'bool' && trimmed === 'false') {
    pushDiag(
      'info',
      'C-LOOP-01',
      'Condition is constant "false" — this while loop body will never execute.',
      0,
      raw.length
    );
  } else if (inferredType === 'bool' && trimmed === 'true') {
    pushDiag(
      'info',
      'C-LOOP-02',
      'Condition is constant "true" — loop runs forever until reset or break.',
      0,
      raw.length
    );
  }

  // Deduplicate identical messages at same offset
  const seenDiag = new Set<string>();
  const uniqueDiags = diagnostics.filter((d) => {
    const key = `${d.code}:${d.start}:${d.message}`;
    if (seenDiag.has(key)) return false;
    seenDiag.add(key);
    return true;
  });

  const errorCount = uniqueDiags.filter((d) => d.severity === 'error').length;
  const warningCount = uniqueDiags.filter((d) => d.severity === 'warning').length;
  const collapsed = trimmed
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    ok: errorCount === 0,
    inferredType,
    diagnostics: uniqueDiags,
    tokens,
    errorCount,
    warningCount,
    preview: `while (${collapsed || '/* empty */'})`,
  };
}
