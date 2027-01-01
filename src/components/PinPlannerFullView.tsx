import { Plus, Trash2, CheckCircle2, AlertTriangle } from 'lucide-react';
import {
  BOARD_IMAGE_PATH,
  NRF52840_PROMICRO_PADS,
  getBoardLabelForGpio,
  getPadSpec,
} from '../data/componentLibrary';
import type { PinMappingRecord, SchematicNode } from '../types/schematic';

interface PinPlannerFullViewProps {
  pinMappings: PinMappingRecord[];
  nodes: SchematicNode[];
  onChangePinMappings: (next: PinMappingRecord[]) => void;
}

export function PinPlannerFullView({
  pinMappings,
  nodes,
  onChangePinMappings,
}: PinPlannerFullViewProps) {
  const gpioOptions = NRF52840_PROMICRO_PADS.filter((p) => p.gpioPin !== null).map((p) => ({
    gpio: p.gpioPin!,
    label: `${p.gpioPin} (${p.boardLabel})${p.saadcAin !== undefined ? ` · AIN${p.saadcAin}` : ''}${p.requiresNfcAsGpio ? ' · NFC' : ''}`,
    caps: p.capabilities.join(', '),
    notes: p.notes ?? '',
  }));

  const peripheralOptions = nodes.filter((n) => !['pin', 'ref', 'gate', 'frame'].includes(n.category));
  const activeGpioSet = new Set(pinMappings.map((p) => p.gpioPin));

  const baseAddrConflictLabels = new Set<string>();
  const labelSet = new Set(pinMappings.map((p) => p.zephyrNodeLabel));
  if (labelSet.has('i2c0') && labelSet.has('spi0')) {
    baseAddrConflictLabels.add('i2c0');
    baseAddrConflictLabels.add('spi0');
  }
  if (labelSet.has('i2c1') && labelSet.has('spi1')) {
    baseAddrConflictLabels.add('i2c1');
    baseAddrConflictLabels.add('spi1');
  }

  const updateRow = (idx: number, patch: Partial<PinMappingRecord>) => {
    onChangePinMappings(pinMappings.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  };

  const addRow = () => {
    if (peripheralOptions.length === 0) return;
    const freePin = gpioOptions.find((g) => !activeGpioSet.has(g.gpio))?.gpio ?? 'P0.31';
    onChangePinMappings([
      ...pinMappings,
      {
        id: Date.now(),
        projectId: pinMappings[0]?.projectId ?? '',
        gpioPin: freePin,
        alias: `Pin_${pinMappings.length + 1}`,
        peripheralNodeId: peripheralOptions[0].id,
        zephyrNodeLabel: String(peripheralOptions[0].properties.zephyrDevice ?? 'gpio0'),
        boardLabel: getBoardLabelForGpio(freePin),
      },
    ]);
  };

  return (
    <div className="flex-1 h-full bg-[#F8FAFC] overflow-hidden flex">
      {/* Left: Verified Board Pinout */}
      <div className="w-[380px] bg-white border-r border-[#E2E8F0] p-5 flex flex-col items-center shrink-0 overflow-y-auto">
        <div className="w-full flex items-center justify-between mb-3">
          <div>
            <h2 className="text-[14px] font-semibold text-[#0F172A]">nRF52840 ProMicro</h2>
            <p className="text-[11.5px] text-slate-500">nice!nano v2 / SuperMini verified pinout</p>
          </div>
          <span className="px-2 py-0.5 rounded-full bg-[#E0F2FE] text-[#0284C7] text-[11px] font-medium tabular-nums">
            {pinMappings.length} active pins
          </span>
        </div>

        <div className="relative w-[220px] h-[420px] flex items-center justify-center my-1">
          <img
            src={BOARD_IMAGE_PATH}
            alt="nRF52840 Pro Micro Pinout"
            referrerPolicy="no-referrer"
            className="w-full h-full object-contain drop-shadow-md"
          />
          {NRF52840_PROMICRO_PADS.filter((p) => p.gpioPin && activeGpioSet.has(p.gpioPin)).map((pad) => {
            const mapping = pinMappings.find((m) => m.gpioPin === pad.gpioPin);
            const mappedNode = mapping ? nodes.find((n) => n.id === mapping.peripheralNodeId) : undefined;
            const invalidAnalog =
              mapping &&
              (mappedNode?.type === 'adc' ||
                mappedNode?.type === 'battery_mon' ||
                mappedNode?.type === 'comp' ||
                /adc|saadc|comp/i.test(mapping.alias)) &&
              pad.saadcAin === undefined;
            return (
              <div
                key={pad.id}
                style={{ left: `${pad.xPct}%`, top: `${pad.yPct}%` }}
                className="absolute -translate-x-1/2 -translate-y-1/2"
                title={`${pad.gpioPin} (${pad.boardLabel}) — ${mapping?.alias ?? ''}`}
              >
                <div
                  className={`w-4 h-4 rounded-full border-2 ${
                    invalidAnalog
                      ? 'border-rose-600 bg-rose-400/40'
                      : 'border-sky-500 bg-sky-400/35'
                  }`}
                />
              </div>
            );
          })}
        </div>

        <div className="w-full mt-3 pt-3 border-t border-[#E2E8F0] space-y-2 text-[11px]">
          <div className="grid grid-cols-2 gap-2">
            <div className="p-2 rounded-md bg-[#F8FAFC] border border-[#E2E8F0]">
              <div className="text-slate-400">SAADC Analog</div>
              <div className="font-mono font-medium text-slate-800">P0.02, 0.29, 0.31</div>
            </div>
            <div className="p-2 rounded-md bg-[#F8FAFC] border border-[#E2E8F0]">
              <div className="text-slate-400">NFC Dual-Use</div>
              <div className="font-mono font-medium text-slate-800">P0.09, P0.10</div>
            </div>
          </div>
          <div className="text-[10.5px] text-slate-500 leading-relaxed">
            P0.17 is digital GPIO only. UARTE, TWIM (I2C), SPIM (SPI), PWM, and QDEC can be multiplexed to any free GPIO via DeviceTree <span className="font-mono">pinctrl</span>.
          </div>
        </div>
      </div>

      {/* Right: Multiplexing Assignment Table */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h1 className="text-[15px] font-semibold text-[#0F172A]">Pin Multiplexing &amp; Assignment Matrix</h1>
            <p className="text-[12px] text-slate-500">
              Hardware capabilities verified against Nordic nRF52840 Product Spec. Syncs live to <span className="font-mono">&amp;pinctrl</span>.
            </p>
          </div>
          <button
            onClick={addRow}
            disabled={peripheralOptions.length === 0}
            title={peripheralOptions.length === 0 ? 'Place a peripheral block on the schematic first' : 'Add pin mapping'}
            className="h-[32px] px-3 rounded-md bg-[#0F172A] hover:bg-[#1E293B] disabled:opacity-45 disabled:cursor-not-allowed text-white text-[12px] font-medium flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Pin Mapping</span>
          </button>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden flex-1 flex flex-col">
          <div className="overflow-auto flex-1">
            <table className="w-full text-left border-collapse">
              <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-slate-600 sticky top-0">
                <tr>
                  <th className="py-2.5 px-3.5 w-[200px]">GPIO Pin (nRF52840)</th>
                  <th className="py-2.5 px-3.5 w-[150px]">Signal Alias</th>
                  <th className="py-2.5 px-3.5">Peripheral Block</th>
                  <th className="py-2.5 px-3.5 w-[140px]">Zephyr Node</th>
                  <th className="py-2.5 px-3.5">Multiplex Capabilities</th>
                  <th className="py-2.5 px-3.5 w-[88px] text-right">Check</th>
                  <th className="py-2.5 px-3.5 w-[44px]" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-[12px]">
                {pinMappings.map((pm, idx) => {
                  const isDup = pinMappings.filter((x) => x.gpioPin === pm.gpioPin).length > 1;
                  const pad = getPadSpec(pm.gpioPin);
                  const node = nodes.find((n) => n.id === pm.peripheralNodeId);
                  const invalidAnalog =
                    (node?.type === 'adc' ||
                      node?.type === 'battery_mon' ||
                      node?.type === 'comp' ||
                      /adc|saadc|comp/i.test(pm.alias)) &&
                    pad?.saadcAin === undefined;

                  return (
                    <tr key={`${pm.id}-${idx}`} className="hover:bg-slate-50/70">
                      <td className="py-2 px-3.5">
                        <select
                          value={pm.gpioPin}
                          onChange={(e) =>
                            updateRow(idx, {
                              gpioPin: e.target.value,
                              boardLabel: getBoardLabelForGpio(e.target.value),
                            })
                          }
                          className={`w-full h-[30px] px-2 rounded border font-mono text-[11.5px] bg-white ${
                            isDup || invalidAnalog ? 'border-rose-400 text-rose-700' : 'border-[#E2E8F0] text-slate-900'
                          }`}
                        >
                          {gpioOptions.map((opt) => (
                            <option key={opt.gpio} value={opt.gpio}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 px-3.5">
                        <input
                          value={pm.alias}
                          onChange={(e) => updateRow(idx, { alias: e.target.value })}
                          className="w-full h-[30px] px-2 rounded border border-[#E2E8F0] font-mono text-[11.5px] text-slate-900"
                        />
                      </td>
                      <td className="py-2 px-3.5">
                        <select
                          value={pm.peripheralNodeId}
                          onChange={(e) => {
                            const target = peripheralOptions.find((p) => p.id === e.target.value);
                            updateRow(idx, {
                              peripheralNodeId: e.target.value,
                              zephyrNodeLabel: String(target?.properties.zephyrDevice ?? pm.zephyrNodeLabel),
                            });
                          }}
                          className="w-full h-[30px] px-2 rounded border border-[#E2E8F0] font-mono text-[11.5px] text-slate-800 bg-white"
                        >
                          {peripheralOptions.map((n) => (
                            <option key={n.id} value={n.id}>
                              {n.instanceName} ({n.subtitle})
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 px-3.5">
                        <input
                          value={pm.zephyrNodeLabel}
                          onChange={(e) => updateRow(idx, { zephyrNodeLabel: e.target.value })}
                          className="w-full h-[30px] px-2 rounded border border-[#E2E8F0] font-mono text-[11.5px] text-slate-900"
                        />
                      </td>
                      <td className="py-2 px-3.5 text-[10.5px] text-slate-500 font-mono">
                        {pad?.capabilities.slice(0, 4).join(', ') ?? 'Unknown'}
                        {pad?.requiresNfcAsGpio && (
                          <span className="ml-1 text-amber-700 font-semibold">(needs NFCT_PINS_AS_GPIOS)</span>
                        )}
                      </td>
                      <td className="py-2 px-3.5 text-right">
                        {isDup ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-600">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>Conflict</span>
                          </span>
                        ) : baseAddrConflictLabels.has(pm.zephyrNodeLabel) ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-600" title="TWIM/SPIM share the same base address">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>Bus Addr</span>
                          </span>
                        ) : invalidAnalog ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-600" title="Use P0.02, P0.29, or P0.31">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>No AIN</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Valid</span>
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-2 text-right">
                        <button
                          onClick={() => onChangePinMappings(pinMappings.filter((_, i) => i !== idx))}
                          className="w-7 h-7 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600 inline-flex items-center justify-center"
                          title="Remove pin mapping"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
