import { useState, useRef, useMemo, useEffect } from 'react';
import type React from 'react';
import {
  Activity,
  AlertTriangle,
  Cpu,
  LayoutGrid,
  Maximize2,
  Minus,
  MousePointer2,
  Plus,
  Search,
  SlidersVertical,
  Trash2,
  Waypoints,
  X,
} from 'lucide-react';
import {
  COMPONENT_LIBRARY,
  LIBRARY_GROUPS,
  SIGNAL_COLORS,
  TARGET_BOARD_NAME,
  type ComponentTemplate,
  type LibraryGroup,
} from '../data/componentLibrary';
import {
  detectWireCrossings,
  getPortPosition,
  pointsToSvgPath,
  routeAllEdges,
} from '../utils/wireRouter';
import { ComponentLibraryIcon } from '../utils/componentIcons';
import { validateWireConnection } from '../utils/wireRules';
import { SchematicNodeCard } from './SchematicNodeCard';
import type {
  CanvasState,
  SchematicEdge,
  SchematicNode,
  SchematicPort,
  ToolMode,
} from '../types/schematic';

interface SchematicCanvasProps {
  canvasState: CanvasState;
  selectedNodeId: string | null;
  highlightedNodeId: string | null;
  showGrid: boolean;
  snapToGrid: boolean;
  onSelectNode: (nodeId: string | null) => void;
  onDoubleClickNode: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onChangeCanvas: (next: CanvasState, persist?: boolean) => void;
  onToggleGrid: () => void;
  onToggleSnap: () => void;
}

export function SchematicCanvas({
  canvasState,
  selectedNodeId,
  highlightedNodeId,
  showGrid,
  snapToGrid,
  onSelectNode,
  onDoubleClickNode,
  onDeleteNode,
  onChangeCanvas,
  onToggleGrid,
  onToggleSnap,
}: SchematicCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [toolMode, setToolMode] = useState<ToolMode>('select');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [activeDrawer, setActiveDrawer] = useState<'palette' | 'mcu' | 'constraints' | null>(null);
  const [libSearch, setLibSearch] = useState('');
  const [libGroup, setLibGroup] = useState<'All' | LibraryGroup>('All');
  const [activeWirePort, setActiveWirePort] = useState<{ nodeId: string; portId: string } | null>(null);
  const [wireError, setWireError] = useState<{ code: string; message: string } | null>(null);
  const wireErrorTimerRef = useRef<number | null>(null);
  const [probedEdge, setProbedEdge] = useState<{ edge: SchematicEdge; x: number; y: number } | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);

  const [dragging, setDragging] = useState<{
    nodeId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    isFrame?: boolean;
    containedOrigins?: Record<string, { x: number; y: number }>;
  } | null>(null);

  const [resizing, setResizing] = useState<{
    nodeId: string;
    startClientX: number;
    startClientY: number;
    origW: number;
    origH: number;
  } | null>(null);

  const [panning, setPanning] = useState<{
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const [spacePressed, setSpacePressed] = useState(false);

  const canvasStateRef = useRef(canvasState);
  canvasStateRef.current = canvasState;
  const wheelPersistTimerRef = useRef<number | null>(null);

  const { viewport, nodes, edges } = canvasState;
  const frameNodes = useMemo(() => nodes.filter((n) => n.category === 'frame'), [nodes]);
  const componentNodes = useMemo(() => nodes.filter((n) => n.category !== 'frame'), [nodes]);

  const bounds = useMemo(() => {
    let minX = 0;
    let minY = 0;
    let maxX = 1120;
    let maxY = 560;
    for (const n of nodes) {
      minX = Math.min(minX, n.x - 24);
      minY = Math.min(minY, n.y - 24);
      maxX = Math.max(maxX, n.x + n.width + 40);
      maxY = Math.max(maxY, n.y + n.height + 40);
    }
    return { minX, minY, width: maxX - minX, height: maxY - minY };
  }, [nodes]);

  // Obstacle-avoiding 16px-grid routed wire paths (never fold behind or over blocks)
  const routedPaths = useMemo(() => routeAllEdges(edges, nodes), [edges, nodes]);

  // Perpendicular crossing jump-bridges (clear visual separation of crossing nets)
  const crossings = useMemo(() => detectWireCrossings(edges, nodes, routedPaths), [edges, nodes, routedPaths]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.width < 1100 && viewport.zoom === 1 && viewport.x === 0 && viewport.y === 0) {
      const fit = Math.max(0.65, Math.min(1, Number(((rect.width - 40) / 1080).toFixed(2))));
      onChangeCanvas({ ...canvasState, viewport: { x: 16, y: 8, zoom: fit } }, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cursor-centered mouse scroll wheel zoom (non-passive so browser page never scrolls)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      // Allow inner scrollable drawers (e.g. Component Library) to scroll naturally
      const target = e.target as HTMLElement | null;
      if (target && target.closest('.overflow-y-auto')) return;

      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const pointerX = e.clientX - rect.left;
      const pointerY = e.clientY - rect.top;

      const current = canvasStateRef.current;
      const oldZoom = current.viewport.zoom;
      const zoomFactor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const nextZoom = Math.max(0.35, Math.min(3, Number((oldZoom * zoomFactor).toFixed(3))));
      if (nextZoom === oldZoom) return;

      // Keep world coordinate under cursor pinned while zooming
      const worldX = (pointerX - current.viewport.x) / oldZoom;
      const worldY = (pointerY - current.viewport.y) / oldZoom;
      const nextX = Math.round(pointerX - worldX * nextZoom);
      const nextY = Math.round(pointerY - worldY * nextZoom);

      const nextState: CanvasState = {
        ...current,
        viewport: { x: nextX, y: nextY, zoom: nextZoom },
      };
      onChangeCanvas(nextState, false);

      if (wheelPersistTimerRef.current) window.clearTimeout(wheelPersistTimerRef.current);
      wheelPersistTimerRef.current = window.setTimeout(() => {
        onChangeCanvas(canvasStateRef.current, true);
      }, 280);
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      if (wheelPersistTimerRef.current) window.clearTimeout(wheelPersistTimerRef.current);
      if (wireErrorTimerRef.current) window.clearTimeout(wireErrorTimerRef.current);
    };
  }, [onChangeCanvas]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (resizing) {
        const dx = (e.clientX - resizing.startClientX) / viewport.zoom;
        const dy = (e.clientY - resizing.startClientY) / viewport.zoom;
        const step = snapToGrid ? 16 : 1;
        const nextW = Math.max(192, Math.round((resizing.origW + dx) / step) * step);
        const nextH = Math.max(112, Math.round((resizing.origH + dy) / step) * step);

        onChangeCanvas(
          {
            ...canvasState,
            nodes: canvasState.nodes.map((n) =>
              n.id === resizing.nodeId ? { ...n, width: nextW, height: nextH } : n
            ),
          },
          false
        );
      } else if (dragging) {
        const dx = (e.clientX - dragging.startClientX) / viewport.zoom;
        const dy = (e.clientY - dragging.startClientY) / viewport.zoom;
        const step = snapToGrid ? 16 : 1;
        const nextX = Math.round((dragging.origX + dx) / step) * step;
        const nextY = Math.round((dragging.origY + dy) / step) * step;
        const deltaX = nextX - dragging.origX;
        const deltaY = nextY - dragging.origY;
        const movedIds = new Set<string>([dragging.nodeId]);
        if (dragging.isFrame && dragging.containedOrigins) {
          for (const cid of Object.keys(dragging.containedOrigins)) {
            movedIds.add(cid);
          }
        }

        onChangeCanvas(
          {
            ...canvasState,
            nodes: canvasState.nodes.map((n) => {
              if (n.id === dragging.nodeId) return { ...n, x: nextX, y: nextY };
              const origin = dragging.containedOrigins?.[n.id];
              if (dragging.isFrame && origin) {
                return { ...n, x: origin.x + deltaX, y: origin.y + deltaY };
              }
              return n;
            }),
            edges: canvasState.edges.map((ed) =>
              movedIds.has(ed.source) || movedIds.has(ed.target)
                ? { ...ed, waypoints: undefined }
                : ed
            ),
          },
          false
        );
      } else if (panning) {
        onChangeCanvas(
          {
            ...canvasState,
            viewport: {
              ...viewport,
              x: Math.round(panning.origX + (e.clientX - panning.startClientX)),
              y: Math.round(panning.origY + (e.clientY - panning.startClientY)),
            },
          },
          false
        );
      }
    };

    const onUp = () => {
      if (resizing) {
        setResizing(null);
        onChangeCanvas(canvasState, true);
      }
      if (dragging) {
        setDragging(null);
        onChangeCanvas(canvasState, true);
      }
      if (panning) {
        setPanning(null);
        onChangeCanvas(canvasState, true);
      }
    };

    if (resizing || dragging || panning) {
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      return () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
    }
  }, [resizing, dragging, panning, canvasState, viewport, snapToGrid, onChangeCanvas]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return;
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        setSpacePressed(true);
      }
      if (e.key === 'Escape') {
        setActiveWirePort(null);
        setWireError(null);
        setProbedEdge(null);
        setToolMode('select');
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedEdgeId) {
          onChangeCanvas(
            { ...canvasState, edges: canvasState.edges.filter((ed) => ed.id !== selectedEdgeId) },
            true
          );
          setSelectedEdgeId(null);
        } else if (selectedNodeId) {
          onDeleteNode(selectedNodeId);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };
    const onBlur = () => setSpacePressed(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [selectedEdgeId, selectedNodeId, canvasState, onChangeCanvas, onDeleteNode]);

  const handleMouseDownNode = (e: React.MouseEvent, node: SchematicNode) => {
    // Allow middle-button or Space+left drag to pan even starting over a node
    if (e.button === 1 || (e.button === 0 && spacePressed)) {
      e.preventDefault();
      e.stopPropagation();
      setPanning({
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: viewport.x,
        origY: viewport.y,
      });
      return;
    }
    if (e.button !== 0) return;
    e.stopPropagation();
    onSelectNode(node.id);
    setSelectedEdgeId(null);
    setProbedEdge(null);

    if (toolMode === 'select') {
      const isFrame = node.category === 'frame';
      const containedOrigins: Record<string, { x: number; y: number }> = {};
      if (isFrame) {
        for (const other of nodes) {
          if (other.id === node.id) continue;
          const cx = other.x + other.width / 2;
          const cy = other.y + other.height / 2;
          if (cx >= node.x && cx <= node.x + node.width && cy >= node.y && cy <= node.y + node.height) {
            containedOrigins[other.id] = { x: other.x, y: other.y };
          }
        }
      }
      setDragging({
        nodeId: node.id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: node.x,
        origY: node.y,
        isFrame,
        containedOrigins: isFrame ? containedOrigins : undefined,
      });
    }
  };

  const handleMouseDownResizeFrame = (e: React.MouseEvent, node: SchematicNode) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    onSelectNode(node.id);
    setSelectedEdgeId(null);
    setProbedEdge(null);
    setResizing({
      nodeId: node.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origW: node.width,
      origH: node.height,
    });
  };

  const handleCanvasMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    if (e.button === 1) e.preventDefault();
    if (e.button === 0 && !spacePressed) {
      setActiveWirePort(null);
      setProbedEdge(null);
      setSelectedEdgeId(null);
      onSelectNode(null);
    }
    setPanning({
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: viewport.x,
      origY: viewport.y,
    });
  };

  const handleClickPort = (_e: React.MouseEvent, node: SchematicNode, port: SchematicPort) => {
    if (toolMode === 'probe') {
      const linkedEdge = edges.find(
        (ed) =>
          (ed.source === node.id && ed.sourcePort === port.id) ||
          (ed.target === node.id && ed.targetPort === port.id)
      );
      if (linkedEdge) {
        const pos = getPortPosition(node, port.id);
        if (pos) setProbedEdge({ edge: linkedEdge, x: pos.x, y: pos.y });
      }
      return;
    }

    if (!activeWirePort) {
      setToolMode('wire');
      setWireError(null);
      setActiveWirePort({ nodeId: node.id, portId: port.id });
    } else if (activeWirePort.nodeId === node.id && activeWirePort.portId === port.id) {
      setActiveWirePort(null);
      setWireError(null);
    } else {
      const srcNode = nodes.find((n) => n.id === activeWirePort.nodeId);
      const srcPort = srcNode?.ports.find((p) => p.id === activeWirePort.portId);
      if (!srcNode || !srcPort) {
        setActiveWirePort(null);
        return;
      }

      const check = validateWireConnection(srcNode, srcPort, node, port);
      if (!check.valid) {
        setWireError({
          code: check.code ?? 'DRC-WIRE',
          message: check.message ?? 'Incompatible wire connection.',
        });
        if (wireErrorTimerRef.current) window.clearTimeout(wireErrorTimerRef.current);
        wireErrorTimerRef.current = window.setTimeout(() => setWireError(null), 5000);
        return;
      }

      setWireError(null);
      const exists = edges.some(
        (ed) =>
          (ed.source === srcNode.id && ed.sourcePort === srcPort.id && ed.target === node.id && ed.targetPort === port.id) ||
          (ed.target === srcNode.id && ed.targetPort === srcPort.id && ed.source === node.id && ed.sourcePort === port.id)
      );
      if (!exists) {
        // Normalize edge direction to flow out -> in whenever possible
        const shouldSwap = srcPort.direction === 'in' && port.direction === 'out';
        const newEdge: SchematicEdge = {
          id: `e_${Date.now().toString(36)}`,
          source: shouldSwap ? node.id : srcNode.id,
          sourcePort: shouldSwap ? port.id : srcPort.id,
          target: shouldSwap ? srcNode.id : node.id,
          targetPort: shouldSwap ? srcPort.id : port.id,
          signalType: check.resolvedSignalType,
        };
        onChangeCanvas({ ...canvasState, edges: [...edges, newEdge] }, true);
      }
      setActiveWirePort(null);
    }
  };

  const getPortCompatibility = (
    node: SchematicNode,
    port: SchematicPort
  ): 'source' | 'compatible' | 'incompatible' | null => {
    if (!activeWirePort) return null;
    if (activeWirePort.nodeId === node.id && activeWirePort.portId === port.id) return 'source';
    const srcNode = nodes.find((n) => n.id === activeWirePort.nodeId);
    const srcPort = srcNode?.ports.find((p) => p.id === activeWirePort.portId);
    if (!srcNode || !srcPort) return null;
    return validateWireConnection(srcNode, srcPort, node, port).valid ? 'compatible' : 'incompatible';
  };

  const handleAddComponent = (template: ComponentTemplate) => {
    const existingCount = nodes.filter((n) => n.type === template.type).length;
    const baseName =
      template.type === 'while_loop'
        ? 'Main_Loop'
        : template.type === 'while_cond'
        ? 'Cond_Loop'
        : template.type
            .split('_')
            .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
            .join('_');
    const instanceName =
      template.category === 'frame' && existingCount === 0 ? baseName : `${baseName}_${existingCount + 1}`;

    const newNode: SchematicNode = {
      id: `${template.type}_${Date.now().toString(36)}`,
      type: template.type,
      category: template.category,
      title: template.label,
      subtitle: template.type === 'pin' ? 'P0.17 / D2' : instanceName,
      instanceName,
      gpioPin: template.type === 'pin' ? 'P0.17' : undefined,
      boardLabel: template.type === 'pin' ? 'D2' : undefined,
      pinSide: template.type === 'pin' ? 'left' : undefined,
      x: Math.round((360 - viewport.x) / viewport.zoom / 16) * 16 + (existingCount % 5) * 32,
      y: Math.round((200 - viewport.y) / viewport.zoom / 16) * 16 + (existingCount % 5) * 32,
      width: template.defaultWidth,
      height: template.defaultHeight,
      caption: template.caption,
      ports: template.ports.map((p) => ({ ...p })),
      properties: { ...template.defaultProperties },
    };

    onChangeCanvas({ ...canvasState, nodes: [...nodes, newNode] }, true);
    onSelectNode(newNode.id);
  };

  const filteredLibrary = useMemo(() => {
    const q = libSearch.trim().toLowerCase();
    return COMPONENT_LIBRARY.filter((c) => {
      if (libGroup !== 'All' && c.group !== libGroup) return false;
      if (!q) return true;
      return (
        c.label.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.group.toLowerCase().includes(q) ||
        (c.kconfigHint?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [libSearch, libGroup]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const existing = nodes
      .filter((n) => n.instanceName.toLowerCase().includes(q) || n.subtitle.toLowerCase().includes(q))
      .slice(0, 4)
      .map((n) => ({ kind: 'node' as const, label: n.instanceName, sub: n.subtitle, node: n }));
    const catalog = COMPONENT_LIBRARY.filter(
      (c) => c.label.toLowerCase().includes(q) || c.description.toLowerCase().includes(q)
    )
      .slice(0, 5)
      .map((c) => ({ kind: 'template' as const, label: c.label, sub: `${c.group} · ${c.description}`, template: c }));
    return [...existing, ...catalog];
  }, [searchQuery, nodes]);

  // Valid junction dots where the SAME net splits
  const junctions = useMemo(() => {
    const map = new Map<string, { x: number; y: number; color: string; count: number }>();
    for (const edge of edges) {
      if (edge.waypoints && edge.waypoints.length > 0) {
        const key = `${edge.source}:${edge.sourcePort}@${edge.waypoints[0].x},${edge.waypoints[0].y}`;
        const prev = map.get(key);
        if (prev) prev.count += 1;
        else
          map.set(key, {
            x: edge.waypoints[0].x,
            y: edge.waypoints[0].y,
            color: SIGNAL_COLORS[edge.signalType],
            count: 1,
          });
      }
    }
    return Array.from(map.values()).filter((j) => j.count >= 2);
  }, [edges]);

  return (
    <div
      ref={containerRef}
      onMouseDown={handleCanvasMouseDown}
      className={`relative flex-1 h-full overflow-hidden bg-[#FCFDFF] ${
        panning ? 'cursor-grabbing' : spacePressed ? 'cursor-grab' : toolMode === 'wire' ? 'cursor-crosshair' : 'cursor-default'
      }`}
    >
      {/* World-locked 16px dot grid — stays pinned to exact (16k, 16m) coords at ANY zoom/pan */}
      {showGrid && (
        <svg
          className="absolute inset-0 w-full h-full pointer-events-none"
          aria-hidden="true"
        >
          <defs>
            <pattern
              id="schematic-grid-dots"
              width={16 * viewport.zoom}
              height={16 * viewport.zoom}
              patternUnits="userSpaceOnUse"
              x={viewport.x}
              y={viewport.y}
            >
              <circle cx="0" cy="0" r={Math.max(0.75, 1.05 * Math.min(viewport.zoom, 1.5))} fill="#CBD5E1" />
              <circle cx={16 * viewport.zoom} cy="0" r={Math.max(0.75, 1.05 * Math.min(viewport.zoom, 1.5))} fill="#CBD5E1" />
              <circle cx="0" cy={16 * viewport.zoom} r={Math.max(0.75, 1.05 * Math.min(viewport.zoom, 1.5))} fill="#CBD5E1" />
              <circle cx={16 * viewport.zoom} cy={16 * viewport.zoom} r={Math.max(0.75, 1.05 * Math.min(viewport.zoom, 1.5))} fill="#CBD5E1" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#schematic-grid-dots)" />
        </svg>
      )}

      {/* Transformed Schematic World */}
      <div
        className="absolute inset-0 origin-top-left"
        style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})` }}
      >
        {/* Execution Region Loop Frames (rendered BEHIND wires & blocks so inner schematic stays fully interactive) */}
        {frameNodes.map((frame) => {
          const isConditional =
            frame.type === 'while_cond' || String(frame.properties.loopMode ?? 'forever') === 'conditional';
          const isSelected = selectedNodeId === frame.id;
          const isHighlighted = highlightedNodeId === frame.id;
          const condText = isConditional ? String(frame.properties.condition ?? 'g_loop_active') : '1';
          const delayMs = Number(frame.properties.delayMs ?? (isConditional ? 50 : 20));
          const maxIter = Number(frame.properties.maxIterations ?? 0);
          const strokeColor = isConditional ? '#9454DB' : '#0070C5';
          const insideCount = componentNodes.filter((n) => {
            const cx = n.x + n.width / 2;
            const cy = n.y + n.height / 2;
            return cx >= frame.x && cx <= frame.x + frame.width && cy >= frame.y && cy <= frame.y + frame.height;
          }).length;

          return (
            <div
              key={frame.id}
              style={{
                left: frame.x,
                top: frame.y,
                width: frame.width,
                height: frame.height,
                borderColor: strokeColor,
                backgroundColor: isConditional ? 'rgba(148, 84, 219, 0.035)' : 'rgba(0, 112, 197, 0.035)',
              }}
              className={`absolute rounded-none border-2 border-dashed pointer-events-none select-none transition-shadow ${
                isSelected || isHighlighted ? 'ring-2 ring-offset-1 ring-[#338DD1]/50' : ''
              }`}
            >
              {/* Top-left clickable tab bar (drag to move frame + contained blocks, double-click for Properties) */}
              <div
                onMouseDown={(e) => handleMouseDownNode(e, frame)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  onDoubleClickNode(frame.id);
                }}
                style={{
                  backgroundColor: isConditional ? '#F3E8FF' : '#E0F2FE',
                  borderColor: strokeColor,
                  color: isConditional ? '#581C87' : '#0C4A6E',
                }}
                className="pointer-events-auto cursor-move inline-flex items-center gap-1.5 px-2.5 h-[24px] border-r-2 border-b-2 text-[11px] font-mono font-semibold whitespace-nowrap max-w-full overflow-hidden"
                title="Drag tab to move loop region and blocks inside · Double-click to edit condition & delay"
              >
                <span className="truncate">
                  WHILE ({condText}) · {frame.instanceName}
                </span>
                <span className="text-[9.5px] font-normal opacity-75 shrink-0">
                  {delayMs}ms{maxIter > 0 ? ` · max ${maxIter}` : ''} · {insideCount} blk
                </span>
              </div>

              {/* Subtle border drag strip along bottom/right/top edges */}
              <div
                onMouseDown={(e) => handleMouseDownNode(e, frame)}
                className="pointer-events-auto cursor-move absolute -top-1 left-0 right-0 h-[6px]"
              />
              <div
                onMouseDown={(e) => handleMouseDownNode(e, frame)}
                className="pointer-events-auto cursor-move absolute top-0 bottom-0 -left-1 w-[6px]"
              />

              {/* Bottom-right 16px-grid resize handle */}
              <div
                onMouseDown={(e) => handleMouseDownResizeFrame(e, frame)}
                style={{
                  borderColor: strokeColor,
                  backgroundColor: '#FFFFFF',
                }}
                className="pointer-events-auto absolute -right-[2px] -bottom-[2px] w-[14px] h-[14px] border-2 cursor-nwse-resize flex items-center justify-center hover:brightness-95"
                title="Drag to resize Execution Region frame (snaps to 16px grid)"
              >
                <span
                  style={{ borderColor: strokeColor }}
                  className="w-[6px] h-[6px] border-r-2 border-b-2"
                />
              </div>
            </div>
          );
        })}

        <svg
          width="1600"
          height="1000"
          viewBox="0 0 1600 1000"
          className="absolute top-0 left-0 pointer-events-none overflow-visible"
        >
          {edges.map((edge) => {
            const srcNode = nodes.find((n) => n.id === edge.source);
            const tgtNode = nodes.find((n) => n.id === edge.target);
            if (!srcNode || !tgtNode) return null;
            const start = getPortPosition(srcNode, edge.sourcePort);
            const end = getPortPosition(tgtNode, edge.targetPort);
            if (!start || !end) return null;

            const pts = routedPaths.get(edge.id);
            if (!pts) return null;
            const pathD = pointsToSvgPath(pts);
            const color = SIGNAL_COLORS[edge.signalType];
            const isSelected = selectedEdgeId === edge.id;

            return (
              <g key={edge.id}>
                <path
                  d={pathD}
                  fill="none"
                  stroke="transparent"
                  strokeWidth="12"
                  className="pointer-events-auto cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (toolMode === 'probe') {
                      setProbedEdge({
                        edge,
                        x: Math.round((start.x + end.x) / 2),
                        y: Math.round((start.y + end.y) / 2),
                      });
                    } else {
                      setSelectedEdgeId(edge.id);
                      onSelectNode(null);
                    }
                  }}
                />
                {isSelected && (
                  <path
                    d={pathD}
                    fill="none"
                    stroke="#38BDF8"
                    strokeWidth="5"
                    strokeOpacity="0.45"
                    strokeLinejoin="round"
                  />
                )}
                <path
                  d={pathD}
                  fill="none"
                  stroke={color}
                  strokeWidth={isSelected ? '2.2' : '1.5'}
                  strokeLinejoin="round"
                />
              </g>
            );
          })}

          {/* Classic EDA jumping-bridge arcs on perpendicular wire crossings */}
          {crossings.map((pt) => {
            const r = 5.5;
            const hColor = SIGNAL_COLORS[pt.hSignalType];
            const vColor = SIGNAL_COLORS[pt.vSignalType];
            const isSelectedH = selectedEdgeId === pt.hEdgeId;
            const isSelectedV = selectedEdgeId === pt.vEdgeId;
            return (
              <g key={`jump_${pt.x}_${pt.y}`} pointerEvents="none">
                {/* Break the flat horizontal wire segment across the crossing */}
                <line
                  x1={pt.x - r}
                  y1={pt.y}
                  x2={pt.x + r}
                  y2={pt.y}
                  stroke={showGrid ? '#F8FAFC' : '#FCFDFF'}
                  strokeWidth="4.5"
                />
                {/* Re-draw continuous vertical wire straight underneath the hop */}
                <line
                  x1={pt.x}
                  y1={pt.y - 4.5}
                  x2={pt.x}
                  y2={pt.y + 4.5}
                  stroke={isSelectedV ? '#0284C7' : vColor}
                  strokeWidth={isSelectedV ? '2.2' : '1.5'}
                />
                {/* Halo + semicircular schematic bridge hop in the horizontal net's color */}
                <path
                  d={`M ${pt.x - r} ${pt.y} A ${r} ${r} 0 0 1 ${pt.x + r} ${pt.y}`}
                  fill="none"
                  stroke={showGrid ? '#F8FAFC' : '#FCFDFF'}
                  strokeWidth="3.2"
                />
                <path
                  d={`M ${pt.x - r} ${pt.y} A ${r} ${r} 0 0 1 ${pt.x + r} ${pt.y}`}
                  fill="none"
                  stroke={isSelectedH ? '#0284C7' : hColor}
                  strokeWidth={isSelectedH ? '2.2' : '1.5'}
                  strokeLinecap="round"
                />
              </g>
            );
          })}

          {/* Same-net branch junction solder dots */}
          {junctions.map((j) => (
            <circle key={`${j.x}-${j.y}`} cx={j.x} cy={j.y} r="3" fill={j.color} />
          ))}
        </svg>

        {componentNodes.map((node) => (
          <SchematicNodeCard
            key={node.id}
            node={node}
            isSelected={selectedNodeId === node.id}
            isHighlighted={highlightedNodeId === node.id}
            toolMode={toolMode}
            activeWirePort={activeWirePort}
            getPortCompatibility={getPortCompatibility}
            onMouseDownNode={handleMouseDownNode}
            onDoubleClickNode={(n) => onDoubleClickNode(n.id)}
            onClickPort={handleClickPort}
          />
        ))}

        {/* Signal Probe Inspector */}
        {probedEdge && (
          <div
            style={{ left: probedEdge.x + 12, top: probedEdge.y - 20 }}
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute z-30 w-[224px] bg-white border border-[#E2E8F0] rounded-lg shadow-lg p-2.5 text-[11px]"
          >
            <div className="flex items-center justify-between mb-1.5">
              <span className="font-semibold text-[#0F172A] flex items-center gap-1">
                <Activity className="w-3.5 h-3.5 text-sky-600" />
                Net Inspector
              </span>
              <button onClick={() => setProbedEdge(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-3 h-3" />
              </button>
            </div>
            <div className="font-mono text-[10.5px] text-slate-600 space-y-1">
              <div>
                Src: <span className="text-slate-900">{probedEdge.edge.source}.{probedEdge.edge.sourcePort}</span>
              </div>
              <div>
                Dst: <span className="text-slate-900">{probedEdge.edge.target}.{probedEdge.edge.targetPort}</span>
              </div>
              <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                <span>Signal</span>
                <span className="font-semibold" style={{ color: SIGNAL_COLORS[probedEdge.edge.signalType] }}>
                  {probedEdge.edge.signalType.toUpperCase()}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Domain</span>
                <span className="text-slate-900">3.3V nRF52840</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Floating Top-Left Controls */}
      <div
        className="absolute top-3 left-3.5 flex items-center gap-2.5 z-30"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="h-[34px] bg-white border border-[#E2E8F0] rounded-lg shadow-[0_1px_3px_rgba(15,23,42,0.06)] p-1 flex items-center gap-0.5">
          <button
            onClick={() => {
              setToolMode('select');
              setActiveWirePort(null);
            }}
            className={`h-[26px] px-2.5 rounded-[5px] text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              toolMode === 'select' ? 'bg-[#F1F5F9] text-[#0F172A]' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <MousePointer2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Select</span>
          </button>
          <button
            onClick={() => setToolMode('wire')}
            className={`h-[26px] px-2.5 rounded-[5px] text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              toolMode === 'wire' ? 'bg-[#E0F2FE] text-[#0284C7]' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <Waypoints className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Wire</span>
          </button>
          <button
            onClick={() => {
              setToolMode('probe');
              setActiveWirePort(null);
            }}
            className={`h-[26px] px-2.5 rounded-[5px] text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              toolMode === 'probe' ? 'bg-[#FEF3C7] text-[#B45309]' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <Activity className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Probe</span>
          </button>
        </div>

        {/* Quick Search */}
        <div className="relative">
          <div className="h-[34px] w-[228px] bg-white border border-[#E2E8F0] rounded-lg shadow-[0_1px_3px_rgba(15,23,42,0.06)] px-2.5 flex items-center gap-2 focus-within:border-sky-400">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" strokeWidth={1.75} />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
              placeholder="Quick Search components..."
              className="w-full text-[12px] text-slate-800 placeholder:text-slate-400 focus:outline-none bg-transparent"
            />
          </div>

          {searchFocused && searchResults.length > 0 && (
            <div className="absolute left-0 top-[38px] w-[300px] bg-white border border-[#E2E8F0] rounded-lg shadow-lg py-1 z-40">
              {searchResults.map((item, idx) => (
                <button
                  key={`${item.kind}-${item.label}-${idx}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    if (item.kind === 'node') onSelectNode(item.node.id);
                    else handleAddComponent(item.template);
                    setSearchQuery('');
                    setSearchFocused(false);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-slate-50 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-slate-900 truncate">{item.label}</div>
                    <div className="text-[10.5px] text-slate-500 truncate">{item.sub}</div>
                  </div>
                  <span className="text-[10px] font-mono text-slate-400 shrink-0">
                    {item.kind === 'node' ? 'Focus' : '+ Add'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {activeWirePort && (
          <div className="h-[30px] px-2.5 rounded-md bg-sky-50 border border-sky-200 text-[11.5px] text-sky-800 flex items-center gap-1.5">
            <span>Connect</span>
            <span className="font-mono font-medium">{activeWirePort.portId}</span>
            <span>to highlighted green port…</span>
            <button
              onClick={() => {
                setActiveWirePort(null);
                setWireError(null);
              }}
              className="ml-1 text-sky-600 hover:text-sky-900"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {wireError && (
          <div className="max-w-[420px] px-2.5 py-1.5 rounded-md bg-rose-50 border border-rose-300 shadow-sm text-[11px] text-rose-800 flex items-center gap-2">
            <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            <span className="font-mono font-semibold shrink-0">{wireError.code}</span>
            <span className="truncate">{wireError.message}</span>
            <button
              onClick={() => setWireError(null)}
              className="ml-0.5 text-rose-500 hover:text-rose-800 shrink-0"
              aria-label="Dismiss DRC error"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {(selectedEdgeId || selectedNodeId) && !activeWirePort && (
          <button
            onClick={() => {
              if (selectedEdgeId) {
                onChangeCanvas(
                  { ...canvasState, edges: edges.filter((ed) => ed.id !== selectedEdgeId) },
                  true
                );
                setSelectedEdgeId(null);
              } else if (selectedNodeId) {
                onDeleteNode(selectedNodeId);
              }
            }}
            className="h-[30px] px-2.5 rounded-md bg-white hover:bg-rose-50 border border-[#E2E8F0] hover:border-rose-200 text-[11.5px] text-slate-600 hover:text-rose-700 flex items-center gap-1 transition-colors"
            title="Delete selected item (Del)"
          >
            <Trash2 className="w-3 h-3" />
            <span>{selectedEdgeId ? 'Delete Wire' : 'Remove Block'}</span>
          </button>
        )}
      </div>

      {/* Floating Left Vertical Toolbar — Strictly NO Folder icon & NO duplicate Settings icon */}
      <div
        className="absolute left-3.5 top-1/2 -translate-y-1/2 w-[38px] bg-white border border-[#E2E8F0] rounded-xl shadow-[0_2px_8px_rgba(15,23,42,0.06)] py-2 flex flex-col items-center gap-1 z-30"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <button
          onClick={() => setActiveDrawer(activeDrawer === 'palette' ? null : 'palette')}
          title={`Component Library (${COMPONENT_LIBRARY.length} blocks)`}
          className={`w-[28px] h-[28px] rounded-lg flex items-center justify-center transition-colors ${
            activeDrawer === 'palette' ? 'bg-[#E0F2FE] text-[#0284C7]' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <LayoutGrid className="w-[15px] h-[15px]" strokeWidth={1.75} />
        </button>
        <button
          onClick={() => setActiveDrawer(activeDrawer === 'mcu' ? null : 'mcu')}
          title="nRF52840 ProMicro Resources"
          className={`w-[28px] h-[28px] rounded-lg flex items-center justify-center transition-colors ${
            activeDrawer === 'mcu' ? 'bg-[#E0F2FE] text-[#0284C7]' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Cpu className="w-[15px] h-[15px]" strokeWidth={1.75} />
        </button>
        <button
          onClick={() => setActiveDrawer(activeDrawer === 'constraints' ? null : 'constraints')}
          title="Grid & Routing Options"
          className={`w-[28px] h-[28px] rounded-lg flex items-center justify-center transition-colors ${
            activeDrawer === 'constraints' ? 'bg-[#E0F2FE] text-[#0284C7]' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <SlidersVertical className="w-[15px] h-[15px]" strokeWidth={1.75} />
        </button>
      </div>

      {/* Expandable Left Panel: Full Zephyr Component Library (38+ Hardware & Software Blocks) */}
      {activeDrawer === 'palette' && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute left-[60px] top-[56px] w-[288px] max-h-[calc(100%-156px)] bg-white border border-[#E2E8F0] rounded-xl shadow-lg overflow-hidden flex flex-col z-30"
        >
          <div className="px-3 py-2 border-b border-[#E2E8F0] flex items-center justify-between bg-[#F8FAFC] shrink-0">
            <div>
              <div className="text-[12px] font-semibold text-[#0F172A]">Zephyr Component Library</div>
              <div className="text-[10px] text-slate-500">{COMPONENT_LIBRARY.length} hardware &amp; RTOS blocks</div>
            </div>
            <button onClick={() => setActiveDrawer(null)} className="text-slate-400 hover:text-slate-700">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="p-2 border-b border-[#E2E8F0] space-y-1.5 bg-white shrink-0">
            <div className="h-[28px] px-2 rounded-md border border-[#E2E8F0] flex items-center gap-1.5 bg-[#FCFDFF]">
              <Search className="w-3 h-3 text-slate-400" />
              <input
                value={libSearch}
                onChange={(e) => setLibSearch(e.target.value)}
                placeholder="Filter BLE, SPI, Timer, RTOS..."
                className="w-full text-[11px] text-slate-800 placeholder:text-slate-400 focus:outline-none bg-transparent"
              />
            </div>
            <div className="flex flex-wrap gap-1">
              {(['All', ...LIBRARY_GROUPS] as const).map((grp) => (
                <button
                  key={grp}
                  onClick={() => setLibGroup(grp)}
                  className={`px-1.5 py-0.5 rounded text-[9.5px] font-medium transition-colors ${
                    libGroup === grp
                      ? 'bg-[#0F172A] text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {grp === 'BLE & Wireless'
                    ? 'BLE / RF'
                    : grp === 'RTOS & SDK'
                    ? 'RTOS'
                    : grp === 'Clock & Power'
                    ? 'Clock'
                    : grp === 'Low Power'
                    ? 'LowPwr'
                    : grp === 'GPIO & Timers'
                    ? 'GPIO'
                    : grp === 'Analog & Audio'
                    ? 'Analog'
                    : grp === 'Wired Comms'
                    ? 'Comms'
                    : grp === 'Security & Storage'
                    ? 'Sec/FS'
                    : grp === 'OTA & Bootloader'
                    ? 'OTA'
                    : grp === 'Digital Logic'
                    ? 'Logic'
                    : grp === 'Code & Control'
                    ? 'Control'
                    : grp}
                </button>
              ))}
            </div>
          </div>

          <div className="p-2 overflow-y-auto space-y-1.5 flex-1">
            {filteredLibrary.map((comp) => (
              <button
                key={comp.type}
                onClick={() => handleAddComponent(comp)}
                className="w-full text-left p-2 rounded-lg border border-slate-200 hover:border-[#66A9DC] hover:bg-[#0070C5]/[0.04] transition-colors flex items-start gap-2.5"
              >
                <ComponentLibraryIcon type={comp.type} group={comp.group} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[11.5px] text-slate-900 truncate">{comp.label}</span>
                    <span className="text-[9.5px] font-mono text-[#0070C5] shrink-0">+ Place</span>
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5 leading-snug">{comp.description}</div>
                  {comp.kconfigHint && (
                    <div className="text-[9px] font-mono text-slate-400 mt-1 truncate">{comp.kconfigHint}</div>
                  )}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* MCU Info Drawer */}
      {activeDrawer === 'mcu' && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute left-[60px] top-[56px] w-[248px] bg-white border border-[#E2E8F0] rounded-xl shadow-lg overflow-hidden z-30"
        >
          <div className="px-3 py-2 border-b border-[#E2E8F0] flex items-center justify-between bg-[#F8FAFC]">
            <span className="text-[12px] font-semibold text-[#0F172A]">{TARGET_BOARD_NAME}</span>
            <button onClick={() => setActiveDrawer(null)} className="text-slate-400 hover:text-slate-700">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="p-2.5 space-y-2 text-[11px]">
            <div className="grid grid-cols-2 gap-1.5 font-mono text-[10.5px] tabular-nums">
              <div className="p-1.5 rounded bg-slate-50 border border-slate-200">
                <div className="text-slate-400">Core</div>
                <div className="text-slate-800 font-medium">M4F 64MHz</div>
              </div>
              <div className="p-1.5 rounded bg-slate-50 border border-slate-200">
                <div className="text-slate-400">Flash</div>
                <div className="text-slate-800 font-medium">1024 KB</div>
              </div>
              <div className="p-1.5 rounded bg-slate-50 border border-slate-200">
                <div className="text-slate-400">SRAM</div>
                <div className="text-slate-800 font-medium">256 KB</div>
              </div>
              <div className="p-1.5 rounded bg-slate-50 border border-slate-200">
                <div className="text-slate-400">SAADC Pins</div>
                <div className="text-slate-800 font-medium">0.02/29/31</div>
              </div>
            </div>
            <div className="text-[10.5px] text-slate-500 pt-1 leading-relaxed">
              Shared base addrs: <span className="font-mono">i2c0/spi0</span> (0x40003000) and <span className="font-mono">i2c1/spi1</span> (0x40004000).
            </div>
          </div>
        </div>
      )}

      {/* Grid & Routing Constraints Drawer */}
      {activeDrawer === 'constraints' && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute left-[60px] top-[56px] w-[236px] bg-white border border-[#E2E8F0] rounded-xl shadow-lg overflow-hidden z-30"
        >
          <div className="px-3 py-2 border-b border-[#E2E8F0] flex items-center justify-between bg-[#F8FAFC]">
            <span className="text-[12px] font-semibold text-[#0F172A]">Canvas Routing</span>
            <button onClick={() => setActiveDrawer(null)} className="text-slate-400 hover:text-slate-700">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="p-3 space-y-2.5 text-[11.5px]">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-slate-700">Show 16px dot grid</span>
              <input type="checkbox" checked={showGrid} onChange={onToggleGrid} className="rounded border-slate-300 text-sky-600" />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-slate-700">Snap blocks to grid</span>
              <input type="checkbox" checked={snapToGrid} onChange={onToggleSnap} className="rounded border-slate-300 text-sky-600" />
            </label>
            <div className="pt-2 border-t border-slate-100 text-[10.5px] text-slate-500">
              Orthogonal Manhattan routing with live overlap checking and crossing jump markers.
            </div>
          </div>
        </div>
      )}

      {/* Bottom-Left Floating Zoom + Minimap */}
      <div
        className="absolute bottom-3 left-3.5 flex items-end gap-2.5 z-30"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="w-[38px] bg-white border border-[#E2E8F0] rounded-lg shadow-[0_1px_4px_rgba(15,23,42,0.06)] flex flex-col items-center py-1">
          <button
            onClick={() => onChangeCanvas({ ...canvasState, viewport: { ...viewport, zoom: Math.min(3, Number((viewport.zoom + 0.15).toFixed(2))) } }, true)}
            title="Zoom In (Mouse Wheel Up)"
            className="w-[28px] h-[26px] rounded hover:bg-slate-100 flex items-center justify-center text-slate-600"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
          <button
            onClick={() => onChangeCanvas({ ...canvasState, viewport: { ...viewport, zoom: Math.max(0.35, Number((viewport.zoom - 0.15).toFixed(2))) } }, true)}
            title="Zoom Out (Mouse Wheel Down)"
            className="w-[28px] h-[26px] rounded hover:bg-slate-100 flex items-center justify-center text-slate-600"
          >
            <Minus className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
          <button
            onClick={() => onChangeCanvas({ ...canvasState, viewport: { x: 0, y: 0, zoom: 1 } }, true)}
            title="Reset Zoom to 100%"
            className="w-[32px] h-[24px] rounded hover:bg-slate-100 text-[10px] font-mono text-slate-700 tabular-nums"
          >
            {Math.round(viewport.zoom * 100)}%
          </button>
        </div>

        <div
          className="relative w-[132px] h-[82px] bg-white border border-[#E2E8F0] rounded-lg shadow-[0_1px_4px_rgba(15,23,42,0.06)] overflow-hidden p-1 cursor-pointer"
          title="Click minimap to jump viewport"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const el = containerRef.current;
            if (!el) return;
            const relX = (e.clientX - rect.left) / rect.width;
            const relY = (e.clientY - rect.top) / rect.height;
            const targetWorldX = bounds.minX + relX * bounds.width;
            const targetWorldY = bounds.minY + relY * bounds.height;
            const nextX = Math.round(el.clientWidth / 2 - targetWorldX * viewport.zoom);
            const nextY = Math.round(el.clientHeight / 2 - targetWorldY * viewport.zoom);
            onChangeCanvas({ ...canvasState, viewport: { ...viewport, x: nextX, y: nextY } }, true);
          }}
        >
          <svg width="100%" height="100%" viewBox={`${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}`} preserveAspectRatio="xMidYMid meet">
            {edges.map((ed) => {
              const pts = routedPaths.get(ed.id);
              if (!pts) return null;
              return (
                <path
                  key={`m_${ed.id}`}
                  d={pointsToSvgPath(pts)}
                  fill="none"
                  stroke={SIGNAL_COLORS[ed.signalType]}
                  strokeWidth="6"
                  strokeOpacity="0.6"
                />
              );
            })}
            {nodes.map((n) => {
              const fill =
                n.category === 'comms' ? '#93C5FD' : n.category === 'logic' ? '#86EFAC' : n.category === 'analog' ? '#FCD34D' : n.category === 'wireless' ? '#A5B4FC' : '#CBD5E1';
              return <rect key={`m_${n.id}`} x={n.x} y={n.y} width={n.width} height={n.height} fill={fill} stroke="#475569" strokeWidth="5" rx="4" />;
            })}
            <rect
              x={-viewport.x / viewport.zoom}
              y={-viewport.y / viewport.zoom}
              width={(containerRef.current?.clientWidth ?? 1000) / viewport.zoom}
              height={(containerRef.current?.clientHeight ?? 580) / viewport.zoom}
              fill="rgba(2, 132, 199, 0.06)"
              stroke="#0284C7"
              strokeWidth="8"
              rx="8"
            />
          </svg>
          <button
            onClick={() => {
              const el = containerRef.current;
              if (!el) return;
              const rect = el.getBoundingClientRect();
              const zoom = Math.max(0.55, Math.min(1.15, Number(Math.min((rect.width - 80) / bounds.width, (rect.height - 100) / bounds.height).toFixed(2))));
              onChangeCanvas({ ...canvasState, viewport: { x: 16, y: 12, zoom } }, false);
            }}
            title="Fit schematic to view"
            className="absolute bottom-1 right-1 w-4 h-4 rounded bg-white/90 hover:bg-slate-100 flex items-center justify-center text-slate-500"
          >
            <Maximize2 className="w-2.5 h-2.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
