import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import type React from 'react';
import {
  Cpu,
  Maximize2,
  Minus,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  AlertTriangle,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import {
  BOARD_IMAGE_PATH,
  EXPOSED_GPIO_PADS,
  NRF52840_PROMICRO_PADS,
  SAADC_GPIO_PADS,
  formatComponentSummary,
  getBoardLabelForGpio,
  getPadSpec,
} from '../data/componentLibrary';
import { collectWhileLoopScope, lintCCondition } from '../utils/conditionLinter';
import { ConditionEditorModal } from './ConditionEditorModal';
import type { PinMappingRecord, SchematicEdge, SchematicNode } from '../types/schematic';

export type RightSidebarTab = 'pin-planner' | 'properties';

interface PinPlannerSidebarProps {
  activeTab: RightSidebarTab;
  onChangeTab: (tab: RightSidebarTab) => void;
  width: number;
  onChangeWidth: (nextWidth: number) => void;
  collapsed?: boolean;
  onToggleCollapsed?: (next?: boolean) => void;
  pinMappings: PinMappingRecord[];
  nodes?: SchematicNode[];
  edges?: SchematicEdge[];
  selectedNode: SchematicNode | null;
  highlightedNodeId: string | null;
  onHighlightNode: (nodeId: string | null) => void;
  onSelectNode: (nodeId: string) => void;
  onUpdateNodeProperty: (
    nodeId: string,
    updates: {
      instanceName?: string;
      subtitle?: string;
      gpioPin?: string;
      properties?: Record<string, string | number | boolean>;
    }
  ) => void;
}

// Logical SVG coordinate canvas (360 x 380) so board PNG, labels, leader lines,
// and exact pin-hole target circles scale together flawlessly with zero misalignment.
const RIG_W = 360;
const RIG_H = 380;
const BOARD_W = 180; // exact aspect ratio 475 / 900 * 340 ≈ 179.4
const BOARD_H = 340;
const BOARD_X = (RIG_W - BOARD_W) / 2; // 90
const BOARD_Y = (RIG_H - BOARD_H) / 2; // 20

const LEFT_PADS = NRF52840_PROMICRO_PADS.filter((p) => p.side === 'left');
const RIGHT_PADS = NRF52840_PROMICRO_PADS.filter((p) => p.side === 'right');
const LED_PAD = NRF52840_PROMICRO_PADS.find((p) => p.id === 'pad_led1');

function padSvgCoords(pad: { xPct: number; yPct: number }) {
  return {
    cx: BOARD_X + (pad.xPct / 100) * BOARD_W,
    cy: BOARD_Y + (pad.yPct / 100) * BOARD_H,
  };
}

function getPinColor(pm?: PinMappingRecord, kind?: string): string {
  if (pm) {
    if (/adc|saadc|bat/i.test(pm.alias)) return '#D97706';
    if (/tx|rx|uart/i.test(pm.alias)) return '#4F46E5';
    if (/sda|scl|i2c|spi/i.test(pm.alias)) return '#0284C7';
    if (/led|pwm/i.test(pm.alias)) return '#16A34A';
    if (/btn|button|sw|irq/i.test(pm.alias)) return '#DC2626';
    return '#0284C7';
  }
  if (kind === 'power') return '#DC2626';
  if (kind === 'ground') return '#64748B';
  if (kind === 'reset') return '#B45309';
  return '#94A3B8';
}

function GpioSelect({
  label,
  value,
  analogOnly = false,
  onChange,
  hint,
  pinMappings = [],
  currentNodeId,
}: {
  label: string;
  value: string;
  analogOnly?: boolean;
  onChange: (gpio: string) => void;
  hint?: string;
  pinMappings?: PinMappingRecord[];
  currentNodeId?: string;
}) {
  const options = analogOnly ? SAADC_GPIO_PADS : EXPOSED_GPIO_PADS;
  const spec = getPadSpec(value);

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <label className="text-[11px] font-medium text-slate-600">{label}</label>
        {spec?.requiresNfcAsGpio && (
          <span className="text-[9.5px] font-mono text-amber-700">UICR NFC</span>
        )}
        {spec?.saadcAin !== undefined && (
          <span className="text-[9.5px] font-mono text-amber-700">AIN{spec.saadcAin}</span>
        )}
      </div>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full h-[30px] px-2 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11px] text-[#0F172A] focus:outline-none focus:border-sky-400"
      >
        {!options.some((o) => o.gpioPin === value) && value && (
          <option value={value}>{value} (non-standard)</option>
        )}
        {options.map((p) => {
          const usedBy = p.gpioPin
            ? pinMappings.find((pm) => pm.gpioPin === p.gpioPin && pm.peripheralNodeId !== currentNodeId)
            : undefined;
          return (
            <option key={p.gpioPin} value={p.gpioPin}>
              {p.gpioPin} · {p.boardLabel}
              {p.saadcAin !== undefined ? ` (AIN${p.saadcAin})` : ''}
              {p.requiresNfcAsGpio ? ' [NFC]' : ''}
              {p.kind === 'led' ? ' [Onboard LED]' : ''}
              {usedBy ? ` [used by ${usedBy.alias}]` : ''}
            </option>
          );
        })}
      </select>
      {hint && <div className="text-[10px] text-slate-400 leading-snug">{hint}</div>}
    </div>
  );
}

export function PinPlannerSidebar({
  activeTab,
  onChangeTab,
  width,
  onChangeWidth,
  collapsed: controlledCollapsed,
  onToggleCollapsed,
  pinMappings,
  nodes = [],
  edges = [],
  selectedNode,
  highlightedNodeId,
  onHighlightNode,
  onSelectNode,
  onUpdateNodeProperty,
}: PinPlannerSidebarProps) {
  const [internalCollapsed, setInternalCollapsed] = useState(false);
  const isCollapsed = controlledCollapsed ?? internalCollapsed;
  const setCollapsed = (next: boolean) => {
    if (onToggleCollapsed) onToggleCollapsed(next);
    else setInternalCollapsed(next);
  };
  const chipStageRef = useRef<HTMLDivElement>(null);
  const [boardError, setBoardError] = useState(false);
  const [conditionModalOpen, setConditionModalOpen] = useState(false);

  const isLoopFrameSelected =
    selectedNode?.type === 'while_loop' || selectedNode?.type === 'while_cond';
  const conditionScope = useMemo(
    () =>
      isLoopFrameSelected && selectedNode
        ? collectWhileLoopScope(nodes, edges, pinMappings, selectedNode)
        : null,
    [isLoopFrameSelected, selectedNode, nodes, edges, pinMappings]
  );
  const conditionLint = useMemo(() => {
    if (!isLoopFrameSelected || !selectedNode || !conditionScope) return null;
    const expr = String(selectedNode.properties.condition ?? 'g_loop_active');
    return lintCCondition(expr, conditionScope.symbols);
  }, [isLoopFrameSelected, selectedNode, conditionScope]);

  // Mouse-wheel zoom & pan for the transparent PCB diagram
  const [chipZoom, setChipZoom] = useState(1);
  const [chipPan, setChipPan] = useState({ x: 0, y: 0 });
  const [chipPanning, setChipPanning] = useState<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const [resizingWidth, setResizingWidth] = useState(false);
  const [hoveredGpio, setHoveredGpio] = useState<string | null>(null);

  const chipZoomRef = useRef(chipZoom);
  chipZoomRef.current = chipZoom;

  const pinByGpio = new Map<string, PinMappingRecord>();
  for (const pm of pinMappings) {
    pinByGpio.set(pm.gpioPin, pm);
  }

  const applyChipZoom = useCallback((nextRaw: number) => {
    const next = Math.max(0.7, Math.min(3.2, Number(nextRaw.toFixed(2))));
    setChipZoom(next);
    if (next <= 1) setChipPan({ x: 0, y: 0 });
  }, []);

  // Mouse wheel zoom inside Pin Planner stage
  useEffect(() => {
    if (activeTab !== 'pin-planner') return;
    const el = chipStageRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
      applyChipZoom(chipZoomRef.current * factor);
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [activeTab, applyChipZoom]);

  // Drag-to-pan board
  useEffect(() => {
    if (!chipPanning) return;
    const onMove = (e: MouseEvent) => {
      setChipPan({
        x: Math.round(chipPanning.origX + (e.clientX - chipPanning.startX)),
        y: Math.round(chipPanning.origY + (e.clientY - chipPanning.startY)),
      });
    };
    const onUp = () => setChipPanning(null);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [chipPanning]);

  // Left-edge drag resize for right sidebar width
  useEffect(() => {
    if (!resizingWidth) return;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    const onMove = (e: MouseEvent) => {
      const next = Math.max(260, Math.min(620, Math.round(window.innerWidth - e.clientX)));
      onChangeWidth(next);
    };
    const onUp = () => {
      setResizingWidth(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [resizingWidth, onChangeWidth]);

  const handleStageMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    setChipPanning({
      startX: e.clientX,
      startY: e.clientY,
      origX: chipPan.x,
      origY: chipPan.y,
    });
  };

  const renderHeaderPadCallout = (pad: typeof LEFT_PADS[number], side: 'left' | 'right') => {
    const { cx, cy } = padSvgCoords(pad);
    const pm = pad.gpioPin ? pinByGpio.get(pad.gpioPin) : undefined;
    const isActive = Boolean(pm);
    const isHighlighted = Boolean(
      (pm && highlightedNodeId === pm.peripheralNodeId) ||
        (pad.gpioPin && hoveredGpio === pad.gpioPin)
    );
    const color = getPinColor(pm, pad.kind);
    const labelX = side === 'left' ? 70 : RIG_W - 70;
    const lineEndX = side === 'left' ? 72 : RIG_W - 72;
    const textAnchor = side === 'left' ? 'end' : 'start';
    const primaryLabel = pm
      ? pm.alias.replace(/^Pin_/, '')
      : pad.gpioPin
      ? pad.gpioPin
      : pad.silkscreen;
    const subLabel = pad.gpioPin
      ? `${pad.saadcAin !== undefined ? `AIN${pad.saadcAin}` : pad.boardLabel}`
      : '';

    return (
      <g
        key={pad.id}
        className={pm ? 'cursor-pointer' : 'cursor-default'}
        onMouseEnter={() => {
          if (pad.gpioPin) setHoveredGpio(pad.gpioPin);
          if (pm) onHighlightNode(pm.peripheralNodeId);
        }}
        onMouseLeave={() => {
          setHoveredGpio(null);
          if (pm) onHighlightNode(null);
        }}
        onClick={() => {
          if (pm) onSelectNode(pm.peripheralNodeId);
        }}
      >
        {/* Leader line connecting label cleanly to the EXACT physical hole center */}
        <line
          x1={lineEndX}
          y1={cy}
          x2={cx}
          y2={cy}
          stroke={isActive || isHighlighted ? color : '#CBD5E1'}
          strokeWidth={isHighlighted ? 2 : isActive ? 1.4 : 0.9}
          strokeDasharray={isActive ? undefined : '2 2'}
        />

        {/* Target circle right ON the gold pin hole */}
        <circle
          cx={cx}
          cy={cy}
          r={isHighlighted ? 6.2 : isActive ? 4.8 : 2.8}
          fill={isActive ? `${color}33` : 'none'}
          stroke={isActive || isHighlighted ? color : '#94A3B8'}
          strokeWidth={isHighlighted ? 2 : isActive ? 1.6 : 1}
        />
        {(isActive || isHighlighted) && (
          <circle cx={cx} cy={cy} r={2.1} fill={color} />
        )}

        {/* Crisp pill background behind text label */}
        <rect
          x={side === 'left' ? 4 : RIG_W - 70}
          y={cy - 8.5}
          width={66}
          height={17}
          rx={3}
          fill={isHighlighted ? '#E0F2FE' : isActive ? `${color}15` : 'transparent'}
          stroke={isHighlighted ? '#0284C7' : isActive ? `${color}80` : 'transparent'}
          strokeWidth={isHighlighted ? 1.2 : 0.8}
        />

        <text
          x={side === 'left' ? labelX - 4 : labelX + 4}
          y={cy - (subLabel ? 0.5 : -3)}
          textAnchor={textAnchor}
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          fontSize={isActive ? 7.8 : 7.2}
          fontWeight={isActive ? 700 : 500}
          fill={isActive ? '#0F172A' : pad.kind === 'power' ? '#B91C1C' : '#64748B'}
        >
          {primaryLabel}
        </text>
        {subLabel && (
          <text
            x={side === 'left' ? labelX - 4 : labelX + 4}
            y={cy + 6.5}
            textAnchor={textAnchor}
            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
            fontSize={6.2}
            fill={pad.saadcAin !== undefined ? '#B45309' : '#64748B'}
          >
            {pad.gpioPin && pm ? `${pad.gpioPin} · ${subLabel}` : subLabel}
          </text>
        )}
      </g>
    );
  };

  const renderOnboardLedCallout = () => {
    if (!LED_PAD) return null;
    const { cx, cy } = padSvgCoords(LED_PAD);
    const pm = LED_PAD.gpioPin ? pinByGpio.get(LED_PAD.gpioPin) : undefined;
    const isActive = Boolean(pm);
    const isHighlighted = Boolean(
      (pm && highlightedNodeId === pm.peripheralNodeId) || hoveredGpio === 'P0.15'
    );
    const color = getPinColor(pm, 'led');

    return (
      <g
        key="pad_led1"
        className={pm ? 'cursor-pointer' : 'cursor-default'}
        onMouseEnter={() => {
          setHoveredGpio('P0.15');
          if (pm) onHighlightNode(pm.peripheralNodeId);
        }}
        onMouseLeave={() => {
          setHoveredGpio(null);
          if (pm) onHighlightNode(null);
        }}
        onClick={() => pm && onSelectNode(pm.peripheralNodeId)}
      >
        {/* Elbow leader line pointing directly at the onboard blue SMD LED */}
        <polyline
          points={`${cx},${cy} ${cx + 22},${cy - 22} ${RIG_W - 72},${cy - 22}`}
          fill="none"
          stroke={isActive || isHighlighted ? color : '#94A3B8'}
          strokeWidth={isHighlighted ? 2 : isActive ? 1.4 : 0.9}
        />
        <circle
          cx={cx}
          cy={cy}
          r={isHighlighted ? 6 : isActive ? 4.5 : 3}
          fill={isActive ? `${color}40` : 'none'}
          stroke={color}
          strokeWidth={isHighlighted ? 2 : 1.5}
        />
        <circle cx={cx} cy={cy} r={1.8} fill={color} />
        <rect
          x={RIG_W - 70}
          y={cy - 30}
          width={66}
          height={16}
          rx={3}
          fill={isHighlighted ? '#E0F2FE' : isActive ? '#DCFCE7' : '#F1F5F9'}
          stroke={isHighlighted ? '#0284C7' : isActive ? '#16A34A' : '#CBD5E1'}
          strokeWidth={0.9}
        />
        <text
          x={RIG_W - 66}
          y={cy - 22.5}
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          fontSize={7.2}
          fontWeight={700}
          fill="#0F172A"
        >
          LED1 (P0.15)
        </text>
        <text
          x={RIG_W - 66}
          y={cy - 16}
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          fontSize={5.8}
          fill="#166534"
        >
          {pm ? pm.alias : 'Onboard Blue'}
        </text>
      </g>
    );
  };

  if (isCollapsed) {
    return (
      <aside className="w-[38px] shrink-0 h-full bg-[#F8FAFC] border-l border-[#E2E8F0] flex flex-col items-center py-2.5 gap-2 select-none z-20">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          title="Expand Pin Planner & Properties"
          aria-label="Expand Pin Planner & Properties"
          className="w-[26px] h-[26px] rounded-md border border-[#E2E8F0] bg-white hover:bg-sky-50 hover:border-[#66A9DC] text-slate-600 hover:text-[#0070C5] flex items-center justify-center transition-colors"
        >
          <PanelRightOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>

        <div className="w-5 border-t border-[#E2E8F0] my-0.5" />

        <button
          type="button"
          onClick={() => {
            onChangeTab('pin-planner');
            setCollapsed(false);
          }}
          title={`Pin Planner (${pinMappings.length} pins)`}
          aria-label="Open Pin Planner"
          className={`w-[26px] h-[26px] rounded-md flex items-center justify-center transition-colors ${
            activeTab === 'pin-planner'
              ? 'bg-[#E0F2FE] text-[#0284C7]'
              : 'text-slate-500 hover:bg-slate-200/70 hover:text-[#0F172A]'
          }`}
        >
          <Cpu className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={() => {
            onChangeTab('properties');
            setCollapsed(false);
          }}
          title="Component Properties"
          aria-label="Open Component Properties"
          className={`w-[26px] h-[26px] rounded-md flex items-center justify-center transition-colors ${
            activeTab === 'properties'
              ? 'bg-[#E0F2FE] text-[#0284C7]'
              : 'text-slate-500 hover:bg-slate-200/70 hover:text-[#0F172A]'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={() => setCollapsed(false)}
          title="Expand Pin Planner & Properties"
          className="w-full flex items-start justify-center pt-1 text-[10.5px] font-semibold tracking-wider uppercase text-slate-400 hover:text-[#0070C5] transition-colors"
        >
          <span className="[writing-mode:vertical-rl] whitespace-nowrap">
            {activeTab === 'pin-planner' ? `Pins (${pinMappings.length})` : 'Properties'}
          </span>
        </button>
      </aside>
    );
  }

  return (
    <aside
      style={{ width: `${width}px` }}
      className="relative bg-white border-l border-[#E2E8F0] flex flex-col shrink-0 h-full overflow-hidden select-none"
    >
      {/* Left-edge horizontal resize handle */}
      <div
        onMouseDown={(e) => {
          e.preventDefault();
          setResizingWidth(true);
        }}
        title="Drag to resize right panel"
        className="absolute top-0 left-0 w-[5px] h-full cursor-col-resize z-40 group flex items-center justify-center hover:bg-sky-400/30 transition-colors"
      >
        <span className="w-[2px] h-10 rounded-full bg-transparent group-hover:bg-sky-500/70 transition-colors" />
      </div>

      {/* Right Sidebar Two-Tab Header: Pin Planner | Properties */}
      <div className="h-[38px] px-2 border-b border-[#E2E8F0] bg-[#FCFDFF] flex items-center justify-between gap-1 shrink-0">
        <div className="flex items-center gap-1 h-full min-w-0">
          <button
            type="button"
            onClick={() => onChangeTab('pin-planner')}
            className={`h-[30px] px-2 rounded-md text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              activeTab === 'pin-planner'
                ? 'bg-white text-[#0F172A] shadow-xs border border-[#E2E8F0]'
                : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100/70 border border-transparent'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Pin Planner</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeTab('properties')}
            className={`h-[30px] px-2 rounded-md text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              activeTab === 'properties'
                ? 'bg-white text-[#0F172A] shadow-xs border border-[#E2E8F0]'
                : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100/70 border border-transparent'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Properties</span>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <span className="px-1.5 py-0.5 rounded-full bg-[#E0F2FE] text-[#0284C7] text-[10px] font-medium whitespace-nowrap tabular-nums">
            {pinMappings.length} pins
          </span>
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            title="Collapse Pin Planner & Properties"
            aria-label="Collapse Pin Planner & Properties"
            className="w-[24px] h-[24px] rounded-md border border-transparent hover:border-[#E2E8F0] hover:bg-white text-slate-500 hover:text-[#0F172A] flex items-center justify-center transition-colors"
          >
            <PanelRightClose className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* ================= TAB 1: PIN PLANNER ================= */}
      {activeTab === 'pin-planner' && (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {/* Transparent PCB Diagram with Exact Leader Lines & Hole Circles */}
          <div
            ref={chipStageRef}
            onMouseDown={handleStageMouseDown}
            className={`relative flex-[1.55] min-h-[240px] overflow-hidden bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-center ${
              chipPanning ? 'cursor-grabbing' : chipZoom > 1 ? 'cursor-grab' : 'cursor-default'
            }`}
            title="Scroll mouse wheel to zoom board · Drag to pan when zoomed"
          >
            <svg
              viewBox={`0 0 ${RIG_W} ${RIG_H}`}
              className="w-full h-full max-w-full max-h-full origin-center transition-transform duration-75"
              style={{
                transform: `translate(${chipPan.x}px, ${chipPan.y}px) scale(${chipZoom})`,
              }}
            >
              {/* Pure Transparent nRF52840 Pro Micro PNG (no white box, no gray glow!) */}
              {!boardError ? (
                <image
                  href={BOARD_IMAGE_PATH}
                  x={BOARD_X}
                  y={BOARD_Y}
                  width={BOARD_W}
                  height={BOARD_H}
                  preserveAspectRatio="xMidYMid meet"
                  onError={() => setBoardError(true)}
                />
              ) : (
                <g>
                  <rect
                    x={BOARD_X}
                    y={BOARD_Y}
                    width={BOARD_W}
                    height={BOARD_H}
                    rx={6}
                    fill="#1E293B"
                  />
                  <text
                    x={RIG_W / 2}
                    y={RIG_H / 2}
                    textAnchor="middle"
                    fill="#FFFFFF"
                    fontSize={12}
                    fontFamily="ui-monospace, monospace"
                  >
                    nRF52840 ProMicro
                  </text>
                </g>
              )}

              {/* Left Header Callouts + Leader Lines + Exact Hole Target Circles */}
              {LEFT_PADS.map((p) => renderHeaderPadCallout(p, 'left'))}

              {/* Right Header Callouts + Leader Lines + Exact Hole Target Circles */}
              {RIGHT_PADS.map((p) => renderHeaderPadCallout(p, 'right'))}

              {/* Onboard Blue SMD LED (P0.15) */}
              {renderOnboardLedCallout()}
            </svg>

            {/* Compact Zoom Toolbar */}
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className="absolute bottom-2 right-2 flex items-center bg-white/95 border border-[#E2E8F0] rounded-md shadow-xs overflow-hidden z-20"
            >
              <button
                type="button"
                onClick={() => applyChipZoom(chipZoom - 0.25)}
                title="Zoom Out Board"
                className="w-[22px] h-[22px] flex items-center justify-center text-slate-600 hover:bg-slate-100"
              >
                <Minus className="w-3 h-3" />
              </button>
              <span className="px-1.5 text-[10px] font-mono text-slate-700 tabular-nums border-x border-slate-100">
                {Math.round(chipZoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => applyChipZoom(chipZoom + 0.25)}
                title="Zoom In Board"
                className="w-[22px] h-[22px] flex items-center justify-center text-slate-600 hover:bg-slate-100"
              >
                <Plus className="w-3 h-3" />
              </button>
              {(chipZoom !== 1 || chipPan.x !== 0 || chipPan.y !== 0) && (
                <button
                  type="button"
                  onClick={() => {
                    setChipZoom(1);
                    setChipPan({ x: 0, y: 0 });
                  }}
                  title="Reset Board View"
                  className="w-[22px] h-[22px] flex items-center justify-center text-slate-500 hover:bg-slate-100 border-l border-slate-100"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {/* Scrollable Active Pin Assignments List */}
          <div className="flex-1 min-h-[110px] overflow-y-auto px-3 py-2 space-y-1.5 bg-white">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-0.5 mb-1">
              Active Pin Mappings ({pinMappings.length})
            </div>
            {pinMappings.map((pm) => {
              const isActiveRow = highlightedNodeId === pm.peripheralNodeId;
              const pad = getPadSpec(pm.gpioPin);
              const boardLabel = pm.boardLabel ?? getBoardLabelForGpio(pm.gpioPin);
              const isInvalidAnalog = /adc|saadc|bat/i.test(pm.alias) && pad?.saadcAin === undefined;
              const color = getPinColor(pm);

              return (
                <button
                  key={`${pm.gpioPin}-${pm.alias}`}
                  type="button"
                  onMouseEnter={() => {
                    setHoveredGpio(pm.gpioPin);
                    onHighlightNode(pm.peripheralNodeId);
                  }}
                  onMouseLeave={() => {
                    setHoveredGpio(null);
                    onHighlightNode(null);
                  }}
                  onClick={() => onSelectNode(pm.peripheralNodeId)}
                  className={`w-full h-[29px] px-2.5 rounded-md border flex items-center justify-between text-left transition-colors ${
                    isInvalidAnalog
                      ? 'border-rose-300 bg-rose-50/70'
                      : isActiveRow
                      ? 'border-sky-300 bg-sky-50/70'
                      : 'border-[#E2E8F0] bg-[#FCFDFF] hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-[7px] h-[7px] rounded-full shrink-0"
                      style={{ backgroundColor: isInvalidAnalog ? '#E11D48' : color }}
                    />
                    <span className="font-mono text-[11px] text-[#0F172A] truncate tabular-nums">
                      {pm.gpioPin} {pm.alias}
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-slate-400 shrink-0 ml-2">{boardLabel}</span>
                </button>
              );
            })}
            <div className="pt-1.5 text-[10.5px] text-slate-400 text-center">
              Double-click any block on the canvas to edit its Properties.
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 2: COMPONENT PROPERTIES ================= */}
      {activeTab === 'properties' && (
        <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3 text-[11.5px] select-text bg-white">
          {selectedNode ? (
            <>
              <div className="px-2.5 py-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] space-y-0.5">
                <div className="font-mono text-[11px] font-semibold text-[#0F172A] truncate">
                  {formatComponentSummary(selectedNode)}
                </div>
                <div className="text-[10px] text-slate-500">
                  Target: nRF52840 ProMicro · Type: <span className="font-mono">{selectedNode.type}</span>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-slate-600">Instance Name</label>
                {(() => {
                  const trimmed = selectedNode.instanceName.trim();
                  const isValidIdent = /^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed);
                  const isDuplicate =
                    Boolean(trimmed) &&
                    nodes.some((n) => n.id !== selectedNode.id && n.instanceName === trimmed);
                  const nameWarning = !trimmed
                    ? 'Instance name cannot be empty.'
                    : !isValidIdent
                    ? 'Use a valid C identifier (letters, digits, underscore; start with letter/_).'
                    : isDuplicate
                    ? `Duplicate instance name "${trimmed}" on canvas.`
                    : null;
                  return (
                    <>
                      <input
                        type="text"
                        value={selectedNode.instanceName}
                        onChange={(e) =>
                          onUpdateNodeProperty(selectedNode.id, { instanceName: e.target.value })
                        }
                        className={`w-full h-[30px] px-2.5 rounded-md border bg-white font-mono text-[11.5px] text-[#0F172A] focus:outline-none ${
                          nameWarning ? 'border-amber-400 focus:border-amber-500' : 'border-[#E2E8F0] focus:border-sky-400'
                        }`}
                      />
                      {nameWarning && (
                        <div className="text-[10px] text-amber-700 flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          <span>{nameWarning}</span>
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-slate-600">Zephyr Device / Node</label>
                {(() => {
                  const devChoices: Record<string, string[]> = {
                    pwm: ['pwm0', 'pwm1', 'pwm2', 'pwm3'],
                    uart: ['uart0', 'uart1'],
                    i2c: ['i2c0', 'i2c1'],
                    spi: ['spi1', 'spi2', 'spi3'],
                    counter: ['timer1', 'timer2', 'timer3', 'timer4'],
                    rtc: ['rtc0', 'rtc2'],
                    adc: ['adc'],
                    qdec: ['qdec0'],
                    pdm: ['pdm0'],
                    i2s: ['i2s0'],
                    watchdog: ['wdt0'],
                    comp: ['comp'],
                  };
                  const choices = devChoices[selectedNode.type];
                  const currentVal = String(selectedNode.properties.zephyrDevice ?? '');
                  if (choices) {
                    const opts = choices.includes(currentVal) || !currentVal ? choices : [currentVal, ...choices];
                    return (
                      <select
                        value={currentVal || opts[0]}
                        onChange={(e) =>
                          onUpdateNodeProperty(selectedNode.id, {
                            properties: { ...selectedNode.properties, zephyrDevice: e.target.value },
                          })
                        }
                        className="w-full h-[30px] px-2.5 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11.5px] text-[#0F172A] focus:outline-none focus:border-sky-400"
                      >
                        {opts.map((opt) => (
                          <option key={opt} value={opt}>
                            &amp;{opt}
                          </option>
                        ))}
                      </select>
                    );
                  }
                  return (
                    <input
                      type="text"
                      value={currentVal}
                      onChange={(e) =>
                        onUpdateNodeProperty(selectedNode.id, {
                          properties: { ...selectedNode.properties, zephyrDevice: e.target.value },
                        })
                      }
                      className="w-full h-[30px] px-2.5 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11.5px] text-[#0F172A] focus:outline-none focus:border-sky-400"
                    />
                  );
                })()}
              </div>

              {/* ---- REAL HARDWARE PIN & PARAMETER CONFIGURATORS ---- */}

              {selectedNode.type === 'pwm' && (
                <>
                  <GpioSelect
                    label="PWM Output Pin"
                    value={String(selectedNode.properties.gpioPin ?? 'P0.15')}
                    pinMappings={pinMappings}
                    currentNodeId={selectedNode.id}
                    hint="Any nRF52840 exposed GPIO via pinctrl PWM_OUT0 (P0.15 = onboard blue LED)."
                    onChange={(gpioPin) =>
                      onUpdateNodeProperty(selectedNode.id, {
                        properties: { ...selectedNode.properties, gpioPin },
                      })
                    }
                  />
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-medium text-slate-600">Frequency</label>
                      <span className="text-[10.5px] font-mono text-slate-400">1 – 8,000,000 Hz</span>
                    </div>
                    <input
                      type="number"
                      min={1}
                      max={8000000}
                      value={Number(selectedNode.properties.frequencyHz ?? 10000)}
                      onChange={(e) =>
                        onUpdateNodeProperty(selectedNode.id, {
                          properties: { ...selectedNode.properties, frequencyHz: Number(e.target.value) || 1 },
                        })
                      }
                      className="w-full h-[30px] px-2.5 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11.5px] tabular-nums"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600">Resolution</label>
                      <select
                        value={String(selectedNode.properties.resolutionBits ?? 10)}
                        onChange={(e) =>
                          onUpdateNodeProperty(selectedNode.id, {
                            properties: { ...selectedNode.properties, resolutionBits: Number(e.target.value) },
                          })
                        }
                        className="w-full h-[30px] px-2 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11px]"
                      >
                        <option value="8">8-bit</option>
                        <option value="10">10-bit</option>
                        <option value="12">12-bit</option>
                        <option value="15">15-bit</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600">Duty (%)</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={Number(selectedNode.properties.dutyCyclePercent ?? 50)}
                        onChange={(e) =>
                          onUpdateNodeProperty(selectedNode.id, {
                            properties: {
                              ...selectedNode.properties,
                              dutyCyclePercent: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                            },
                          })
                        }
                        className="w-full h-[30px] px-2.5 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11.5px] tabular-nums"
                      />
                    </div>
                  </div>
                </>
              )}

              {(selectedNode.type === 'adc' ||
                selectedNode.type === 'battery_mon' ||
                selectedNode.type === 'comp') && (
                <>
                  <GpioSelect
                    label="Analog Input Pin (SAADC / LPCOMP)"
                    analogOnly
                    value={String(selectedNode.properties.gpioPin ?? 'P0.02')}
                    pinMappings={pinMappings}
                    currentNodeId={selectedNode.id}
                    hint="nRF52840 ProMicro ONLY exposes 3 real analog pads: P0.02 (AIN0), P0.29 (AIN5), P0.31 (AIN7)."
                    onChange={(gpioPin) =>
                      onUpdateNodeProperty(selectedNode.id, {
                        properties: { ...selectedNode.properties, gpioPin },
                      })
                    }
                  />
                  {selectedNode.type === 'adc' && (
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-slate-600">Resolution</label>
                        <select
                          value={String(selectedNode.properties.resolutionBits ?? 12)}
                          onChange={(e) =>
                            onUpdateNodeProperty(selectedNode.id, {
                              properties: { ...selectedNode.properties, resolutionBits: Number(e.target.value) },
                            })
                          }
                          className="w-full h-[30px] px-2 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11px]"
                        >
                          <option value="8">8-bit</option>
                          <option value="10">10-bit</option>
                          <option value="12">12-bit</option>
                          <option value="14">14-bit (OS)</option>
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-slate-600">Gain</label>
                        <select
                          value={String(selectedNode.properties.gain ?? 'ADC_GAIN_1_6')}
                          onChange={(e) =>
                            onUpdateNodeProperty(selectedNode.id, {
                              properties: { ...selectedNode.properties, gain: e.target.value },
                            })
                          }
                          className="w-full h-[30px] px-2 rounded-md border border-[#E2E8F0] bg-white font-mono text-[10.5px]"
                        >
                          <option value="ADC_GAIN_1_6">1/6 (0–3.6V)</option>
                          <option value="ADC_GAIN_1_5">1/5 (0–3.0V)</option>
                          <option value="ADC_GAIN_1_4">1/4 (0–2.4V)</option>
                          <option value="ADC_GAIN_1">1x (0–0.6V)</option>
                        </select>
                      </div>
                    </div>
                  )}
                </>
              )}

              {selectedNode.type === 'uart' && (
                <>
                  <GpioSelect
                    label="TX Pin (UART_TX)"
                    value={String(selectedNode.properties.txPin ?? 'P0.06')}
                    pinMappings={pinMappings}
                    currentNodeId={selectedNode.id}
                    onChange={(txPin) =>
                      onUpdateNodeProperty(selectedNode.id, {
                        properties: { ...selectedNode.properties, txPin },
                      })
                    }
                  />
                  <GpioSelect
                    label="RX Pin (UART_RX)"
                    value={String(selectedNode.properties.rxPin ?? 'P0.08')}
                    pinMappings={pinMappings}
                    currentNodeId={selectedNode.id}
                    onChange={(rxPin) =>
                      onUpdateNodeProperty(selectedNode.id, {
                        properties: { ...selectedNode.properties, rxPin },
                      })
                    }
                  />
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-slate-600">Baud Rate (bps)</label>
                    <select
                      value={String(selectedNode.properties.baudRate ?? 115200)}
                      onChange={(e) =>
                        onUpdateNodeProperty(selectedNode.id, {
                          properties: { ...selectedNode.properties, baudRate: Number(e.target.value) },
                        })
                      }
                      className="w-full h-[30px] px-2.5 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11.5px]"
                    >
                      <option value="9600">9600</option>
                      <option value="19200">19200</option>
                      <option value="38400">38400</option>
                      <option value="57600">57600</option>
                      <option value="115200">115200</option>
                      <option value="230400">230400</option>
                      <option value="460800">460800</option>
                      <option value="921600">921600</option>
                    </select>
                  </div>
                  <div className="text-[10px] text-slate-400 leading-snug bg-slate-50 border border-slate-200/80 rounded-md px-2.5 py-2">
                    TX data must always be injected externally into <code>tx_data</code> (e.g., from a <code>Text Message Source</code>, <code>ADC</code>, <code>I2C</code>, <code>SPI</code>, <code>BLE_NUS</code>, or another <code>UART.rx_data</code>). Triggering <code>send</code> emits any wired external payload and fires <code>tx_interrupt</code>. RX drains non-blockingly via <code>uart_poll_in</code> to <code>rx_data</code> and fires <code>rx_interrupt</code>.
                  </div>
                </>
              )}

              {selectedNode.type === 'text_const' && (
                <>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-slate-600">
                      Message Text Payload
                    </label>
                    <input
                      type="text"
                      value={String(selectedNode.properties.text ?? '')}
                      placeholder="Hello from nRF52840 ProMicro!"
                      onChange={(e) =>
                        onUpdateNodeProperty(selectedNode.id, {
                          properties: { ...selectedNode.properties, text: e.target.value },
                        })
                      }
                      className="w-full h-[30px] px-2.5 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11px] text-[#0F172A] focus:outline-none focus:border-sky-400"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={selectedNode.properties.appendCrlf !== false}
                      onChange={(e) =>
                        onUpdateNodeProperty(selectedNode.id, {
                          properties: { ...selectedNode.properties, appendCrlf: e.target.checked },
                        })
                      }
                      className="rounded border-slate-300"
                    />
                    Append <code>\r\n</code> (CRLF line ending)
                  </label>
                  <div className="text-[10px] text-slate-400 leading-snug bg-slate-50 border border-slate-200/80 rounded-md px-2.5 py-2">
                    Wire <code>out</code> to <code>UART.tx_data</code>, <code>Logger.in</code>, <code>BLE_NUS.tx</code>, <code>MsgQ.put</code>, or <code>Zbus.pub</code>. Optionally wire a timer or button to <code>trig</code> to transmit on each event.
                  </div>
                </>
              )}

              {selectedNode.type === 'i2c' && (
                <>
                  <GpioSelect
                    label="SDA Pin (TWIM_SDA)"
                    value={String(selectedNode.properties.sdaPin ?? 'P0.20')}
                    pinMappings={pinMappings}
                    currentNodeId={selectedNode.id}
                    onChange={(sdaPin) =>
                      onUpdateNodeProperty(selectedNode.id, {
                        properties: { ...selectedNode.properties, sdaPin },
                      })
                    }
                  />
                  <GpioSelect
                    label="SCL Pin (TWIM_SCL)"
                    value={String(selectedNode.properties.sclPin ?? 'P0.22')}
                    pinMappings={pinMappings}
                    currentNodeId={selectedNode.id}
                    onChange={(sclPin) =>
                      onUpdateNodeProperty(selectedNode.id, {
                        properties: { ...selectedNode.properties, sclPin },
                      })
                    }
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600">Bus Speed</label>
                      <select
                        value={String(selectedNode.properties.speedKhz ?? 400)}
                        onChange={(e) => {
                          const speed = Number(e.target.value);
                          onUpdateNodeProperty(selectedNode.id, {
                            properties: {
                              ...selectedNode.properties,
                              speedKhz: speed,
                              clockFrequency:
                                speed >= 1000
                                  ? 'I2C_BITRATE_FAST_PLUS'
                                  : speed === 400
                                  ? 'I2C_BITRATE_FAST'
                                  : 'I2C_BITRATE_STANDARD',
                            },
                          });
                        }}
                        className="w-full h-[30px] px-2 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11px]"
                      >
                        <option value="100">100 kHz</option>
                        <option value="400">400 kHz</option>
                        <option value="1000">1000 kHz</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600">Slave Addr (hex)</label>
                      <input
                        type="text"
                        value={String(selectedNode.properties.slaveAddr ?? '0x48')}
                        placeholder="0x48"
                        onChange={(e) =>
                          onUpdateNodeProperty(selectedNode.id, {
                            properties: { ...selectedNode.properties, slaveAddr: e.target.value },
                          })
                        }
                        className="w-full h-[30px] px-2 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11px] tabular-nums"
                      />
                    </div>
                  </div>
                  <div className="p-2 rounded bg-sky-50 border border-sky-200 text-[10px] text-sky-800 flex items-start gap-1.5">
                    <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                    <span>
                      On nRF52840, <strong>i2c0</strong> shares base address <code>0x40003000</code> with <strong>spi0</strong>. Use <strong>spi1/spi2</strong> alongside i2c0.
                    </span>
                  </div>
                </>
              )}

              {selectedNode.type === 'spi' && (
                <>
                  <GpioSelect
                    label="SCK Pin (SPIM_SCK)"
                    value={String(selectedNode.properties.sckPin ?? 'P1.15')}
                    pinMappings={pinMappings}
                    currentNodeId={selectedNode.id}
                    onChange={(sckPin) =>
                      onUpdateNodeProperty(selectedNode.id, {
                        properties: { ...selectedNode.properties, sckPin },
                      })
                    }
                  />
                  <GpioSelect
                    label="MOSI Pin (SPIM_MOSI)"
                    value={String(selectedNode.properties.mosiPin ?? 'P1.13')}
                    pinMappings={pinMappings}
                    currentNodeId={selectedNode.id}
                    onChange={(mosiPin) =>
                      onUpdateNodeProperty(selectedNode.id, {
                        properties: { ...selectedNode.properties, mosiPin },
                      })
                    }
                  />
                  <GpioSelect
                    label="MISO Pin (SPIM_MISO)"
                    value={String(selectedNode.properties.misoPin ?? 'P1.11')}
                    pinMappings={pinMappings}
                    currentNodeId={selectedNode.id}
                    onChange={(misoPin) =>
                      onUpdateNodeProperty(selectedNode.id, {
                        properties: { ...selectedNode.properties, misoPin },
                      })
                    }
                  />
                  <GpioSelect
                    label="CS Pin (GPIO_ACTIVE_LOW)"
                    value={String(selectedNode.properties.csPin ?? 'P0.11')}
                    pinMappings={pinMappings}
                    currentNodeId={selectedNode.id}
                    onChange={(csPin) =>
                      onUpdateNodeProperty(selectedNode.id, {
                        properties: { ...selectedNode.properties, csPin },
                      })
                    }
                  />
                </>
              )}

              {['servo', 'buzzer', 'ws2812', 'gpio_led', 'gpio_button', 'system_off', 'pin'].includes(selectedNode.type) && (
                <GpioSelect
                  label={
                    selectedNode.type === 'system_off'
                      ? 'Wake-Up GPIO Pin (SENSE)'
                      : selectedNode.type === 'gpio_button'
                      ? 'Button Input Pin'
                      : 'Assigned Hardware GPIO Pin'
                  }
                  value={
                    selectedNode.type === 'pin'
                      ? selectedNode.gpioPin ?? String(selectedNode.properties.gpioPin ?? 'P0.17')
                      : String(selectedNode.properties.gpioPin ?? 'P0.15')
                  }
                  pinMappings={pinMappings}
                  currentNodeId={selectedNode.id}
                  onChange={(gpioPin) =>
                    onUpdateNodeProperty(selectedNode.id, {
                      gpioPin: selectedNode.type === 'pin' ? gpioPin : undefined,
                      subtitle:
                        selectedNode.type === 'pin'
                          ? `${gpioPin} / ${getBoardLabelForGpio(gpioPin)}`
                          : undefined,
                      properties: { ...selectedNode.properties, gpioPin },
                    })
                  }
                />
              )}

              {selectedNode.type === 'qdec' && (
                <>
                  <GpioSelect
                    label="Phase A Pin"
                    value={String(selectedNode.properties.pinA ?? 'P1.04')}
                    pinMappings={pinMappings}
                    currentNodeId={selectedNode.id}
                    onChange={(pinA) =>
                      onUpdateNodeProperty(selectedNode.id, {
                        properties: { ...selectedNode.properties, pinA },
                      })
                    }
                  />
                  <GpioSelect
                    label="Phase B Pin"
                    value={String(selectedNode.properties.pinB ?? 'P1.06')}
                    pinMappings={pinMappings}
                    currentNodeId={selectedNode.id}
                    onChange={(pinB) =>
                      onUpdateNodeProperty(selectedNode.id, {
                        properties: { ...selectedNode.properties, pinB },
                      })
                    }
                  />
                </>
              )}

              {selectedNode.type === 'pdm' && (
                <>
                  <GpioSelect
                    label="PDM CLK Pin"
                    value={String(selectedNode.properties.clkPin ?? 'P1.04')}
                    pinMappings={pinMappings}
                    currentNodeId={selectedNode.id}
                    onChange={(clkPin) =>
                      onUpdateNodeProperty(selectedNode.id, {
                        properties: { ...selectedNode.properties, clkPin },
                      })
                    }
                  />
                  <GpioSelect
                    label="PDM DIN Pin"
                    value={String(selectedNode.properties.dinPin ?? 'P1.06')}
                    pinMappings={pinMappings}
                    currentNodeId={selectedNode.id}
                    onChange={(dinPin) =>
                      onUpdateNodeProperty(selectedNode.id, {
                        properties: { ...selectedNode.properties, dinPin },
                      })
                    }
                  />
                </>
              )}

              {selectedNode.type === 'i2s' && (
                <>
                  <GpioSelect
                    label="I2S SCK Pin"
                    value={String(selectedNode.properties.sckPin ?? 'P1.15')}
                    pinMappings={pinMappings}
                    currentNodeId={selectedNode.id}
                    onChange={(sckPin) =>
                      onUpdateNodeProperty(selectedNode.id, {
                        properties: { ...selectedNode.properties, sckPin },
                      })
                    }
                  />
                  <GpioSelect
                    label="I2S LRCK Pin"
                    value={String(selectedNode.properties.lrckPin ?? 'P1.13')}
                    pinMappings={pinMappings}
                    currentNodeId={selectedNode.id}
                    onChange={(lrckPin) =>
                      onUpdateNodeProperty(selectedNode.id, {
                        properties: { ...selectedNode.properties, lrckPin },
                      })
                    }
                  />
                  <GpioSelect
                    label="I2S SDOUT Pin"
                    value={String(selectedNode.properties.sdoutPin ?? 'P1.11')}
                    pinMappings={pinMappings}
                    currentNodeId={selectedNode.id}
                    onChange={(sdoutPin) =>
                      onUpdateNodeProperty(selectedNode.id, {
                        properties: { ...selectedNode.properties, sdoutPin },
                      })
                    }
                  />
                </>
              )}

              {(selectedNode.type === 'while_loop' || selectedNode.type === 'while_cond') && (
                <div className="space-y-2.5 p-2.5 rounded-lg border border-sky-200 bg-sky-50/40">
                  <div className="text-[11px] font-semibold text-[#0070C5]">
                    Execution Region Loop Settings
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10.5px] font-medium text-slate-600">Loop Mode</label>
                    <select
                      value={String(selectedNode.properties.loopMode ?? (selectedNode.type === 'while_cond' ? 'conditional' : 'forever'))}
                      onChange={(e) => {
                        const mode = e.target.value;
                        onUpdateNodeProperty(selectedNode.id, {
                          properties: {
                            ...selectedNode.properties,
                            loopMode: mode,
                            condition: mode === 'forever' ? 'true' : String(selectedNode.properties.condition === 'true' ? 'g_loop_active' : selectedNode.properties.condition ?? 'g_loop_active'),
                          },
                        });
                      }}
                      className="w-full h-[28px] px-2 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11px]"
                    >
                      <option value="forever">WHILE (1) — Forever Loop</option>
                      <option value="conditional">WHILE (cond) — Conditional Loop</option>
                    </select>
                  </div>

                  {String(selectedNode.properties.loopMode ?? (selectedNode.type === 'while_cond' ? 'conditional' : 'forever')) === 'conditional' && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className="block text-[10.5px] font-medium text-slate-600 font-mono">
                          condition (bool)
                        </label>
                        {conditionLint && (
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono font-semibold border ${
                              conditionLint.errorCount > 0
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : conditionLint.inferredType === 'bool'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-amber-50 text-amber-700 border-amber-200'
                            }`}
                          >
                            {conditionLint.errorCount > 0 ? (
                              <AlertCircle className="w-2.5 h-2.5" />
                            ) : conditionLint.inferredType === 'bool' ? (
                              <CheckCircle2 className="w-2.5 h-2.5" />
                            ) : (
                              <AlertTriangle className="w-2.5 h-2.5" />
                            )}
                            {conditionLint.errorCount > 0
                              ? `${conditionLint.errorCount} ERR`
                              : conditionLint.inferredType === 'bool'
                              ? 'BOOL'
                              : conditionLint.inferredType.toUpperCase()}
                          </span>
                        )}
                      </div>

                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => setConditionModalOpen(true)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setConditionModalOpen(true);
                          }
                        }}
                        className="w-full rounded-md border border-[#CBD5E1] bg-[#0F172A] hover:border-[#0070C5] px-2.5 py-2 font-mono text-[11px] text-slate-100 cursor-pointer transition-colors"
                        title="Click to open expandable C Condition Editor with linter & scope hints"
                      >
                        <div className="truncate">
                          <span className="text-[#AF7FE4]">while</span> (
                          <span className="text-[#7DD2F7]">
                            {String(selectedNode.properties.condition ?? 'g_loop_active')}
                          </span>
                          )
                        </div>
                      </div>

                      {conditionLint && conditionLint.diagnostics.length > 0 && (
                        <div
                          className={`text-[9.5px] leading-snug rounded px-2 py-1 border ${
                            conditionLint.errorCount > 0
                              ? 'bg-rose-50 border-rose-200 text-rose-700'
                              : 'bg-amber-50 border-amber-200 text-amber-800'
                          }`}
                        >
                          <span className="font-mono font-semibold mr-1">
                            {conditionLint.diagnostics[0].code}
                          </span>
                          {conditionLint.diagnostics[0].message}
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => setConditionModalOpen(true)}
                        className="w-full h-[28px] px-2.5 rounded-md border border-[#338DD1]/60 bg-white hover:bg-sky-50 text-[#0070C5] text-[11px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <Maximize2 className="w-3 h-3" />
                        <span>Expand C Condition Editor</span>
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="block text-[10.5px] font-medium text-slate-600 font-mono">delayMs</label>
                      <input
                        type="number"
                        min={1}
                        max={60000}
                        value={Number(selectedNode.properties.delayMs ?? (selectedNode.type === 'while_cond' ? 50 : 20))}
                        onChange={(e) =>
                          onUpdateNodeProperty(selectedNode.id, {
                            properties: {
                              ...selectedNode.properties,
                              delayMs: Math.max(1, Number(e.target.value) || 10),
                            },
                          })
                        }
                        className="w-full h-[28px] px-2 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11px] tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[10.5px] font-medium text-slate-600 font-mono">maxIterations</label>
                      <input
                        type="number"
                        min={0}
                        max={1000000}
                        value={Number(selectedNode.properties.maxIterations ?? 0)}
                        onChange={(e) =>
                          onUpdateNodeProperty(selectedNode.id, {
                            properties: {
                              ...selectedNode.properties,
                              maxIterations: Math.max(0, Number(e.target.value) || 0),
                            },
                          })
                        }
                        className="w-full h-[28px] px-2 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11px] tabular-nums"
                      />
                    </div>
                  </div>
                  <div className="text-[9.5px] text-slate-500 leading-snug">
                    Any schematic block placed inside this dashed frame is synthesized strictly inside its <span className="font-mono">while</span> loop body. Set <span className="font-mono">maxIterations</span> to 0 for unbounded.
                  </div>
                </div>
              )}

              {/* Remaining scalar properties (BLE TX power, stack size, MTU, mount point, etc.) */}
              {Object.entries(selectedNode.properties)
                .filter(
                  ([k]) =>
                    ![
                      'zephyrDevice',
                      'gpioPin',
                      'txPin',
                      'rxPin',
                      'sdaPin',
                      'sclPin',
                      'sckPin',
                      'mosiPin',
                      'misoPin',
                      'csPin',
                      'pinA',
                      'pinB',
                      'clkPin',
                      'dinPin',
                      'lrckPin',
                      'sdoutPin',
                      'resolutionBits',
                      'dutyCyclePercent',
                      'baudRate',
                      'speedKhz',
                      'clockFrequency',
                      'gain',
                      'boardLabel',
                      'text',
                      'appendCrlf',
                      'loopMode',
                      'condition',
                      'delayMs',
                      'maxIterations',
                      'label',
                      'slaveAddr',
                    ].includes(k) && !(k === 'frequencyHz' && selectedNode.type === 'pwm')
                )
                .map(([key, val]) => {
                  const enumOptions: Record<string, string[]> = {
                    source:
                      selectedNode.type === 'lfclk'
                        ? ['XTAL_32KHZ', 'RC_32KHZ', 'SYNTH']
                        : ['XTAL_32MHZ', 'RC_HFCLK'],
                    reference: ['ADC_REF_INTERNAL', 'ADC_REF_VDD_1_4', 'ADC_REF_VDD_1_2'],
                    acquisitionTime: [
                      'ADC_ACQ_TIME_DEFAULT',
                      'ADC_ACQ_TIME(ADC_ACQ_TIME_MICROSECONDS, 3)',
                      'ADC_ACQ_TIME(ADC_ACQ_TIME_MICROSECONDS, 5)',
                      'ADC_ACQ_TIME(ADC_ACQ_TIME_MICROSECONDS, 10)',
                      'ADC_ACQ_TIME(ADC_ACQ_TIME_MICROSECONDS, 15)',
                      'ADC_ACQ_TIME(ADC_ACQ_TIME_MICROSECONDS, 20)',
                      'ADC_ACQ_TIME(ADC_ACQ_TIME_MICROSECONDS, 40)',
                    ],
                    parity: ['NONE', 'EVEN', 'ODD'],
                    regulatorMode: ['NRF5X_REG_MODE_DCDC', 'NRF5X_REG_MODE_LDO'],
                    backend:
                      selectedNode.type === 'shell'
                        ? ['uart', 'usb', 'rtt']
                        : selectedNode.type === 'coredump'
                        ? ['LOGGING', 'FLASH_PARTITION']
                        : ['NVS', 'FCB', 'LITTLEFS'],
                    primitive: ['mutex', 'sem', 'spinlock'],
                    role: ['PTX', 'PRX'],
                    deviceClass: ['Keyboard', 'Mouse', 'Gamepad'],
                    thresholdV: ['1.7V', '1.8V', '1.9V', '2.0V', '2.1V', '2.2V', '2.3V', '2.4V', '2.5V', '2.6V', '2.7V', '2.8V'],
                    signature: ['ECDSA_P256', 'ED25519', 'RSA_2048'],
                    trigger: ['RISING_EDGE', 'FALLING_EDGE'],
                  };
                  const choices = enumOptions[key];
                  return (
                    <div key={key} className="space-y-1">
                      <label className="block text-[10.5px] font-medium text-slate-500 font-mono">{key}</label>
                      {key === 'txPowerDbm' ? (
                        <select
                          value={String(val)}
                          onChange={(e) =>
                            onUpdateNodeProperty(selectedNode.id, {
                              properties: { ...selectedNode.properties, [key]: Number(e.target.value) },
                            })
                          }
                          className="w-full h-[28px] px-2 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11px]"
                        >
                          {[-40, -20, -16, -12, -8, -4, 0, 2, 4, 6, 8].map((dbm) => (
                            <option key={dbm} value={dbm}>
                              {dbm > 0 ? `+${dbm}` : dbm} dBm
                            </option>
                          ))}
                        </select>
                      ) : key === 'level' && selectedNode.type === 'logger' ? (
                        <select
                          value={String(val)}
                          onChange={(e) =>
                            onUpdateNodeProperty(selectedNode.id, {
                              properties: { ...selectedNode.properties, [key]: Number(e.target.value) },
                            })
                          }
                          className="w-full h-[28px] px-2 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11px]"
                        >
                          <option value="0">0 — NONE</option>
                          <option value="1">1 — ERR</option>
                          <option value="2">2 — WRN</option>
                          <option value="3">3 — INF</option>
                          <option value="4">4 — DBG</option>
                        </select>
                      ) : choices ? (
                        <select
                          value={String(val)}
                          onChange={(e) =>
                            onUpdateNodeProperty(selectedNode.id, {
                              properties: { ...selectedNode.properties, [key]: e.target.value },
                            })
                          }
                          className="w-full h-[28px] px-2 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11px]"
                        >
                          {(choices.includes(String(val)) ? choices : [String(val), ...choices]).map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : typeof val === 'boolean' ? (
                        <label className="flex items-center gap-2 text-[11.5px] text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={val}
                            onChange={(e) =>
                              onUpdateNodeProperty(selectedNode.id, {
                                properties: { ...selectedNode.properties, [key]: e.target.checked },
                              })
                            }
                          />
                          <span>{val ? 'Enabled' : 'Disabled'}</span>
                        </label>
                      ) : (
                        <>
                          <input
                            type={typeof val === 'number' ? 'number' : 'text'}
                            value={String(val)}
                            onChange={(e) =>
                              onUpdateNodeProperty(selectedNode.id, {
                                properties: {
                                  ...selectedNode.properties,
                                  [key]: typeof val === 'number' ? Number(e.target.value) || 0 : e.target.value,
                                },
                              })
                            }
                            className="w-full h-[28px] px-2 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11px] text-[#0F172A] tabular-nums"
                          />
                          {(() => {
                            const num = Number(val);
                            let warn: string | null = null;
                            if (key === 'baudRate' && (num < 1200 || num > 1000000)) {
                              warn = 'Recommended range: 1200–1,000,000 bps.';
                            } else if (key === 'stackSize' && (num < 256 || num > 65536)) {
                              warn = 'Recommended range: 256–65,536 bytes.';
                            } else if (key === 'msgSizeBytes' && (num < 4 || num % 4 !== 0)) {
                              warn = 'k_msgq requires multiple of 4 bytes (>= 4) for ARM alignment.';
                            } else if (
                              selectedNode.type === 'servo' &&
                              (key === 'minPulseUs' || key === 'maxPulseUs') &&
                              Number(selectedNode.properties.minPulseUs ?? 500) >= Number(selectedNode.properties.maxPulseUs ?? 2500)
                            ) {
                              warn = 'minPulseUs must be strictly less than maxPulseUs.';
                            }
                            return warn ? (
                              <div className="text-[9.5px] text-amber-700 flex items-center gap-1">
                                <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                                <span>{warn}</span>
                              </div>
                            ) : null;
                          })()}
                        </>
                      )}
                    </div>
                  );
                })}
            </>
          ) : (
            <div className="py-12 px-3 text-center space-y-2">
              <SlidersHorizontal className="w-7 h-7 text-slate-300 mx-auto" />
              <div className="text-[12px] font-medium text-slate-600">No block selected</div>
              <div className="text-[11px] text-slate-400 leading-relaxed">
                Double-click any peripheral, pin, or Zephyr SDK block on the schematic canvas to inspect and edit its real nRF52840 ProMicro properties.
              </div>
            </div>
          )}
        </div>
      )}
      {selectedNode && isLoopFrameSelected && (
        <ConditionEditorModal
          open={conditionModalOpen}
          frameNode={selectedNode}
          nodes={nodes}
          edges={edges}
          pinMappings={pinMappings}
          initialCondition={String(selectedNode.properties.condition ?? 'g_loop_active')}
          onClose={() => setConditionModalOpen(false)}
          onApply={(nextCondition) =>
            onUpdateNodeProperty(selectedNode.id, {
              properties: {
                ...selectedNode.properties,
                loopMode: 'conditional',
                condition: nextCondition,
              },
            })
          }
        />
      )}
    </aside>
  );
}
