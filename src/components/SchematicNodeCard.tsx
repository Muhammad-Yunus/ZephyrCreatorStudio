import type React from 'react';
import { ComponentLibraryIcon } from '../utils/componentIcons';
import { COMPONENT_LIBRARY, HEADER_COLORS, SIGNAL_COLORS } from '../data/componentLibrary';
import type { SchematicNode, SchematicPort, ToolMode } from '../types/schematic';

interface SchematicNodeCardProps {
  node: SchematicNode;
  isSelected: boolean;
  isHighlighted: boolean;
  toolMode: ToolMode;
  activeWirePort: { nodeId: string; portId: string } | null;
  getPortCompatibility?: (node: SchematicNode, port: SchematicPort) => 'source' | 'compatible' | 'incompatible' | null;
  onMouseDownNode: (e: React.MouseEvent, node: SchematicNode) => void;
  onDoubleClickNode: (node: SchematicNode) => void;
  onClickPort: (e: React.MouseEvent, node: SchematicNode, port: SchematicPort) => void;
}

function PortHandle({
  node,
  port,
  isWireMode,
  isWireSource,
  compatibility,
  hasBorder = true,
  onClickPort,
}: {
  node: SchematicNode;
  port: SchematicPort;
  isWireMode: boolean;
  isWireSource: boolean;
  compatibility?: 'source' | 'compatible' | 'incompatible' | null;
  hasBorder?: boolean;
  onClickPort: (e: React.MouseEvent, node: SchematicNode, port: SchematicPort) => void;
}) {
  const color = SIGNAL_COLORS[port.signalType];
  const isLeft = port.side === 'left';
  const isRight = port.side === 'right';
  const isTop = port.side === 'top';

  // Border-box compensation: bordered cards have 1px CSS border so padding box starts at (+1,+1),
  // requiring -5px (4px half-handle + 1px border). Borderless SVG symbols require exact -4px.
  const offset = hasBorder ? 5 : 4;
  const posStyle: React.CSSProperties = isLeft
    ? { left: -offset, top: port.offsetY - offset }
    : isRight
    ? { right: -offset, top: port.offsetY - offset }
    : isTop
    ? { left: (port.offsetX ?? node.width / 2) - offset, top: -offset }
    : { left: (port.offsetX ?? node.width / 2) - offset, bottom: -offset };

  const labelStyle: React.CSSProperties = isLeft
    ? { left: 8, top: port.offsetY - 7 }
    : { right: 8, top: port.offsetY - 7 };

  return (
    <>
      {port.label && (isLeft || isRight) && (
        <span
          className="absolute text-[9.5px] font-mono leading-none text-slate-700 pointer-events-none select-none whitespace-nowrap"
          style={labelStyle}
        >
          {port.label}
        </span>
      )}
      <button
        type="button"
        onMouseDown={(e) => {
          e.stopPropagation();
        }}
        onClick={(e) => {
          e.stopPropagation();
          onClickPort(e, node, port);
        }}
        title={`${node.instanceName}.${port.id} (${port.direction.toUpperCase()} · ${port.signalType})`}
        style={{
          ...posStyle,
          borderColor:
            compatibility === 'compatible'
              ? '#059669'
              : compatibility === 'incompatible'
              ? '#E11D48'
              : color,
          backgroundColor: isWireSource ? color : compatibility === 'compatible' ? '#D1FAE5' : '#FFFFFF',
        }}
        className={`absolute w-[8px] h-[8px] border-[1.5px] z-20 transition-transform before:content-[''] before:absolute before:-inset-[4px] ${
          isWireMode ? 'hover:scale-150 cursor-crosshair' : 'cursor-pointer hover:scale-125'
        } ${
          isWireSource
            ? 'scale-125 ring-2 ring-sky-400'
            : compatibility === 'compatible'
            ? 'scale-125 ring-2 ring-emerald-400/70'
            : compatibility === 'incompatible'
            ? 'opacity-45 cursor-not-allowed'
            : ''
        }`}
      />
    </>
  );
}

export function SchematicNodeCard({
  node,
  isSelected,
  isHighlighted,
  toolMode,
  activeWirePort,
  getPortCompatibility,
  onMouseDownNode,
  onDoubleClickNode,
  onClickPort,
}: SchematicNodeCardProps) {
  const isWireMode = toolMode === 'wire';

  // Pin Terminal
  if (node.type === 'pin') {
    const isLeftTerminal = node.pinSide === 'left';
    const port = node.ports[0];
    const portColor = port ? SIGNAL_COLORS[port.signalType] : '#64748B';

    return (
      <div
        onMouseDown={(e) => onMouseDownNode(e, node)} onDoubleClick={(e) => { e.stopPropagation(); onDoubleClickNode(node); }}
        style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
        className={`absolute select-none flex items-center ${
          isLeftTerminal ? 'flex-row gap-1.5' : 'flex-row-reverse gap-1.5'
        } ${isSelected || isHighlighted ? 'z-20' : 'z-10'} ${
          toolMode === 'select' ? 'cursor-move' : 'cursor-pointer'
        }`}
      >
        <div
          className={`relative w-[16px] h-[16px] shrink-0 bg-white border rounded-[1px] flex items-center justify-center transition-shadow ${
            isSelected || isHighlighted ? 'border-sky-600 ring-2 ring-sky-300' : 'border-slate-600'
          }`}
        >
          <svg width="14" height="14" viewBox="0 0 14 14" className="text-slate-600">
            <line x1="2" y1="2" x2="12" y2="12" stroke="currentColor" strokeWidth="1" />
            <line x1="12" y1="2" x2="2" y2="12" stroke="currentColor" strokeWidth="1" />
          </svg>
          {port && (() => {
            const compat = getPortCompatibility?.(node, port) ?? null;
            return (
              <button
                type="button"
                onMouseDown={(e) => {
                  e.stopPropagation();
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  onClickPort(e, node, port);
                }}
                style={{
                  borderColor:
                    compat === 'compatible'
                      ? '#059669'
                      : compat === 'incompatible'
                      ? '#E11D48'
                      : portColor,
                  backgroundColor: compat === 'compatible' ? '#D1FAE5' : '#FFFFFF',
                  [isLeftTerminal ? 'left' : 'right']: -5,
                  top: 3,
                }}
                className={`absolute w-[8px] h-[8px] border-[1.5px] z-30 hover:scale-125 cursor-crosshair ${
                  compat === 'source'
                    ? 'scale-125 ring-2 ring-sky-400'
                    : compat === 'compatible'
                    ? 'scale-125 ring-2 ring-emerald-400/70'
                    : compat === 'incompatible'
                    ? 'opacity-45 cursor-not-allowed'
                    : ''
                }`}
                title={`${node.instanceName} (${node.gpioPin ?? ''} · ${port.direction.toUpperCase()} · ${port.signalType})`}
              />
            );
          })()}
        </div>
        <div className={`leading-tight min-w-0 ${isLeftTerminal ? 'text-left' : 'text-right'}`}>
          <div className="text-[11px] font-semibold text-[#0F172A] leading-[1.15] whitespace-nowrap">
            {node.instanceName}
          </div>
          <div className="text-[9.5px] font-mono text-[#15803D] leading-[1.15] whitespace-nowrap">
            {node.subtitle}
          </div>
        </div>
      </div>
    );
  }

  // Ground / Vref
  if (node.type === 'vref_gnd') {
    const port = node.ports[0];
    return (
      <div
        onMouseDown={(e) => onMouseDownNode(e, node)} onDoubleClick={(e) => { e.stopPropagation(); onDoubleClickNode(node); }}
        style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
        className="absolute select-none flex flex-col items-center cursor-move"
      >
        <svg width="32" height="16" viewBox="0 0 32 16" className="text-[#2563EB]">
          <line x1="16" y1="0" x2="16" y2="11" stroke="currentColor" strokeWidth="1.5" />
          <line x1="5" y1="11" x2="27" y2="11" stroke="currentColor" strokeWidth="1.75" />
        </svg>
        <span className="text-[9.5px] font-mono text-[#1D4ED8] leading-none mt-0.5 whitespace-nowrap">{node.instanceName}</span>
        {port && (
          <PortHandle
            node={node}
            port={port}
            isWireMode={isWireMode}
            isWireSource={activeWirePort?.nodeId === node.id && activeWirePort?.portId === port.id}
            compatibility={getPortCompatibility?.(node, port) ?? null}
            hasBorder={false}
            onClickPort={onClickPort}
          />
        )}
      </div>
    );
  }

  // AND Gate (64x64: ports a=16, b=48, y=32 — exact 16px grid dots)
  if (node.type === 'and_gate') {
    const active = isSelected || isHighlighted;
    return (
      <div
        onMouseDown={(e) => onMouseDownNode(e, node)} onDoubleClick={(e) => { e.stopPropagation(); onDoubleClickNode(node); }}
        style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
        className={`absolute select-none cursor-move ${active ? 'drop-shadow-[0_0_0_2px_rgba(2,132,199,0.5)]' : ''}`}
      >
        <svg width={node.width} height={node.height} viewBox="0 0 64 64">
          <path d="M10 8 H32 A24 24 0 0 1 32 56 H10 Z" fill="#FFFFFF" stroke={active ? '#0284C7' : '#334155'} strokeWidth="1.4" />
          <line x1="0" y1="16" x2="10" y2="16" stroke="#334155" strokeWidth="1.4" />
          <line x1="0" y1="48" x2="10" y2="48" stroke="#334155" strokeWidth="1.4" />
          <line x1="56" y1="32" x2="64" y2="32" stroke="#334155" strokeWidth="1.4" />
        </svg>
        {node.ports.map((port) => (
          <PortHandle key={port.id} node={node} port={port} isWireMode={isWireMode} isWireSource={activeWirePort?.nodeId === node.id && activeWirePort?.portId === port.id} compatibility={getPortCompatibility?.(node, port) ?? null} hasBorder={false} onClickPort={onClickPort} />
        ))}
      </div>
    );
  }

  // OR Gate (64x64: ports a=16, b=48, y=32 — exact 16px grid dots)
  if (node.type === 'or_gate') {
    const active = isSelected || isHighlighted;
    return (
      <div
        onMouseDown={(e) => onMouseDownNode(e, node)} onDoubleClick={(e) => { e.stopPropagation(); onDoubleClickNode(node); }}
        style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
        className={`absolute select-none cursor-move ${active ? 'drop-shadow-[0_0_0_2px_rgba(2,132,199,0.5)]' : ''}`}
      >
        <svg width={node.width} height={node.height} viewBox="0 0 64 64">
          <path d="M8 8 Q22 32 8 56 Q34 56 54 32 Q34 8 8 8 Z" fill="#FFFFFF" stroke={active ? '#0284C7' : '#334155'} strokeWidth="1.4" />
          <line x1="0" y1="16" x2="12" y2="16" stroke="#334155" strokeWidth="1.4" />
          <line x1="0" y1="48" x2="12" y2="48" stroke="#334155" strokeWidth="1.4" />
          <line x1="54" y1="32" x2="64" y2="32" stroke="#334155" strokeWidth="1.4" />
        </svg>
        {node.ports.map((port) => (
          <PortHandle key={port.id} node={node} port={port} isWireMode={isWireMode} isWireSource={activeWirePort?.nodeId === node.id && activeWirePort?.portId === port.id} compatibility={getPortCompatibility?.(node, port) ?? null} hasBorder={false} onClickPort={onClickPort} />
        ))}
      </div>
    );
  }

  // NOT Gate (48x32: ports a=16, y=16 — exact 16px grid dots)
  if (node.type === 'not_gate') {
    const active = isSelected || isHighlighted;
    return (
      <div
        onMouseDown={(e) => onMouseDownNode(e, node)} onDoubleClick={(e) => { e.stopPropagation(); onDoubleClickNode(node); }}
        style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
        className={`absolute select-none cursor-move ${active ? 'drop-shadow-[0_0_0_2px_rgba(2,132,199,0.5)]' : ''}`}
      >
        <svg width={node.width} height={node.height} viewBox="0 0 48 32">
          <polygon points="8,4 34,16 8,28" fill="#FFFFFF" stroke={active ? '#0284C7' : '#334155'} strokeWidth="1.4" />
          <circle cx="38" cy="16" r="3.5" fill="#FFFFFF" stroke={active ? '#0284C7' : '#334155'} strokeWidth="1.4" />
          <line x1="0" y1="16" x2="8" y2="16" stroke="#334155" strokeWidth="1.4" />
          <line x1="41.5" y1="16" x2="48" y2="16" stroke="#334155" strokeWidth="1.4" />
        </svg>
        {node.ports.map((port) => (
          <PortHandle key={port.id} node={node} port={port} isWireMode={isWireMode} isWireSource={activeWirePort?.nodeId === node.id && activeWirePort?.portId === port.id} compatibility={getPortCompatibility?.(node, port) ?? null} hasBorder={false} onClickPort={onClickPort} />
        ))}
      </div>
    );
  }

  // D Flip-Flop (64x64: ports d_in=left@16, clk_in=left@48, q_out=right@16)
  if (node.type === 'dff') {
    const active = isSelected || isHighlighted;
    return (
      <div
        onMouseDown={(e) => onMouseDownNode(e, node)} onDoubleClick={(e) => { e.stopPropagation(); onDoubleClickNode(node); }}
        style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
        className={`absolute select-none bg-[#F8FAFC] border rounded-[2px] cursor-move ${
          active ? 'border-sky-600 ring-2 ring-sky-200' : 'border-[#475569]'
        }`}
      >
        <svg width={node.width} height={node.height} viewBox="0 0 64 64" className="pointer-events-none block">
          <text x="8" y="19" fontSize="10" fontFamily="monospace" fontWeight="600" fill="#0F172A">D</text>
          <text x="54" y="19" textAnchor="end" fontSize="10" fontFamily="monospace" fontWeight="600" fill="#0F172A">Q</text>
          <polygon points="0,41 7,47 0,53" fill="none" stroke="#334155" strokeWidth="1.2" />
          <text x="10" y="50" fontSize="8" fontFamily="monospace" fill="#475569">CLK</text>
          <text x="32" y="35" textAnchor="middle" fontSize="8" fontFamily="monospace" fill="#64748B">DFF</text>
        </svg>
        {node.ports.map((port) => (
          <PortHandle
            key={port.id}
            node={node}
            port={{ ...port, label: '' }}
            isWireMode={isWireMode}
            isWireSource={activeWirePort?.nodeId === node.id && activeWirePort?.portId === port.id}
            compatibility={getPortCompatibility?.(node, port) ?? null}
            onClickPort={onClickPort}
          />
        ))}
      </div>
    );
  }

  // Schmitt Trigger (48x32: ports in=16, out=16)
  if (node.type === 'schmitt') {
    const active = isSelected || isHighlighted;
    return (
      <div
        onMouseDown={(e) => onMouseDownNode(e, node)} onDoubleClick={(e) => { e.stopPropagation(); onDoubleClickNode(node); }}
        style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
        className={`absolute select-none bg-white border rounded-[2px] cursor-move flex items-center justify-center ${
          active ? 'border-sky-600 ring-2 ring-sky-200' : 'border-[#475569]'
        }`}
      >
        <svg width="26" height="20" viewBox="0 0 26 20" className="text-slate-700">
          <path d="M5 15 H14 L18 5 H22" fill="none" stroke="currentColor" strokeWidth="1.25" />
          <path d="M8 15 L12 5" fill="none" stroke="currentColor" strokeWidth="1.25" />
          <line x1="2" y1="5" x2="18" y2="5" stroke="currentColor" strokeWidth="0.7" strokeOpacity="0.4" />
        </svg>
        {node.ports.map((port) => (
          <PortHandle key={port.id} node={node} port={port} isWireMode={isWireMode} isWireSource={activeWirePort?.nodeId === node.id && activeWirePort?.portId === port.id} compatibility={getPortCompatibility?.(node, port) ?? null} onClickPort={onClickPort} />
        ))}
      </div>
    );
  }

  // Standard Peripheral / Software Block Card
  const colors = HEADER_COLORS[node.category] ?? HEADER_COLORS.rtos;
  const iconSizeClass =
    node.height <= 80 ? 'w-4 h-4' : node.height <= 96 ? 'w-[18px] h-[18px]' : 'w-5 h-5';
  const nodeGroup = COMPONENT_LIBRARY.find((c) => c.type === node.type)?.group ?? 'RTOS & SDK';

  return (
    <div
      onMouseDown={(e) => onMouseDownNode(e, node)} onDoubleClick={(e) => { e.stopPropagation(); onDoubleClickNode(node); }}
      style={{
        left: node.x,
        top: node.y,
        width: node.width,
        height: node.height,
        borderColor: isSelected || isHighlighted ? '#0284C7' : colors.border,
      }}
      className={`absolute bg-[#F8FAFC] border rounded-[2px] select-none transition-shadow flex flex-col ${
        isSelected || isHighlighted
          ? 'ring-2 ring-sky-300 shadow-[0_2px_10px_rgba(2,132,199,0.18)] z-20'
          : 'shadow-[0_1px_2px_rgba(15,23,42,0.06)] z-10'
      } ${toolMode === 'select' ? 'cursor-move' : 'cursor-pointer'}`}
    >
      <div
        style={{ backgroundColor: colors.bg, borderBottomColor: colors.border }}
        className="h-[22px] shrink-0 border-b flex items-center justify-center px-1.5"
      >
        <span className="text-[11px] font-semibold tracking-[-0.01em] text-[#0F172A] truncate">
          {node.title}
        </span>
      </div>

      <div className="flex-1 min-h-0 flex flex-col items-center justify-center px-1.5 py-0.5 overflow-hidden">
        <div className="w-full text-center text-[9.5px] font-medium text-slate-700 leading-tight truncate shrink-0">
          {node.subtitle}
        </div>

        <div className="flex-1 min-h-0 w-full flex flex-col items-center justify-center overflow-hidden">
          {(node.type === 'clock' || node.type === 'lfclk') && (
            <div className="self-start ml-1 w-[62px] h-[24px] bg-white/90 border border-slate-400/80 rounded-[2px] flex items-center justify-center">
              <svg width="52" height="15" viewBox="0 0 62 18">
                <path d="M2 14 H10 V4 H20 V14 H30 V4 H40 V14 H50 V4 H60" fill="none" stroke="#2563EB" strokeWidth="1.4" />
              </svg>
            </div>
          )}

          {node.type === 'pwm' && (
            <div className="mt-auto mb-0.5 w-[52px] h-[26px] bg-white/90 border border-slate-400/80 rounded-[2px] flex flex-col items-center justify-center px-1">
              <svg width="42" height="13" viewBox="0 0 44 15">
                <path d="M2 13 V3 H14 V13 H26 V3 H38 V13 H42" fill="none" stroke="#16A34A" strokeWidth="1.35" />
              </svg>
              <span className="text-[7px] font-mono text-slate-600 leading-none mt-0.5 tabular-nums">
                {String(node.properties.dutyCyclePercent ?? 50)}% duty
              </span>
            </div>
          )}

          {node.type === 'uart' && (
            <div className="mt-auto mb-0.5 px-1.5 py-[1px] bg-white/90 border border-slate-300 rounded-[2px] text-[8px] font-mono text-slate-700 tabular-nums max-w-[90px] truncate">
              {String(node.properties.baudRate ?? 115200)} bps
            </div>
          )}

          {node.type === 'text_const' && (
            <div
              title={String(node.properties.text ?? '')}
              className="px-1.5 py-[1px] bg-sky-50 border border-sky-200 rounded-[2px] text-[8px] font-mono text-sky-800 truncate max-w-[92px]"
            >
              &quot;{String(node.properties.text ?? '').trim() || '(empty)'}&quot;
              {node.properties.appendCrlf !== false ? '\\r\\n' : ''}
            </div>
          )}

          {node.type === 'control_reg' && (
            <div className="self-start ml-0.5 w-[56px] h-[36px] bg-white/90 border border-slate-400/80 rounded-[2px] flex flex-col items-center justify-center gap-0.5 p-0.5">
              <div className="flex items-center gap-1">
                <span className="w-[6px] h-[6px] border border-slate-400 bg-slate-50" />
                <span className="w-[6px] h-[6px] border border-slate-400 bg-slate-50" />
                <span className="w-[6px] h-[6px] border border-slate-400 bg-slate-50" />
              </div>
              <span className="text-[7.5px] font-mono text-slate-700 leading-none">[0n..RC]</span>
              <svg width="32" height="7" viewBox="0 0 36 8">
                <line x1="2" y1="4" x2="31" y2="4" stroke="#16A34A" strokeWidth="1.2" />
                <polyline points="28,1.5 32,4 28,6.5" fill="none" stroke="#16A34A" strokeWidth="1.2" />
              </svg>
            </div>
          )}

          {node.type === 'status_reg' && (
            <div className="self-end mr-0.5 w-[56px] h-[38px] bg-white/90 border border-slate-400/80 rounded-[2px] flex flex-col items-center justify-center gap-0.5 p-0.5">
              <svg width="32" height="7" viewBox="0 0 36 8">
                <line x1="4" y1="4" x2="34" y2="4" stroke="#2563EB" strokeWidth="1.2" />
                <polyline points="8,1.5 4,4 8,6.5" fill="none" stroke="#2563EB" strokeWidth="1.2" />
              </svg>
              <span className="text-[7.5px] font-mono text-slate-700 leading-none">[SD_SX]</span>
              <div className="flex items-center gap-1">
                <span className="w-[6px] h-[6px] border border-blue-400 bg-blue-50" />
                <span className="w-[6px] h-[6px] border border-blue-400 bg-blue-50" />
                <span className="w-[6px] h-[6px] border border-blue-400 bg-blue-50" />
              </div>
            </div>
          )}

          {/* Clean flat centered vector icon (no inner box/glow) for all other blocks */}
          {!['clock', 'lfclk', 'pwm', 'uart', 'text_const', 'control_reg', 'status_reg'].includes(node.type) && (
            <ComponentLibraryIcon type={node.type} group={nodeGroup} className={iconSizeClass} bare />
          )}
        </div>
      </div>

      {node.caption && (
        <div className="h-[15px] shrink-0 text-center text-[8.5px] leading-[15px] font-mono text-slate-600 pointer-events-none truncate px-1.5">
          {node.caption}
        </div>
      )}

      {node.ports.map((port) => (
        <PortHandle
          key={port.id}
          node={node}
          port={port}
          isWireMode={isWireMode}
          isWireSource={activeWirePort?.nodeId === node.id && activeWirePort?.portId === port.id}
          compatibility={getPortCompatibility?.(node, port) ?? null}
          onClickPort={onClickPort}
        />
      ))}
    </div>
  );
}
