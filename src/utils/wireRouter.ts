import type { CanvasState, SchematicEdge, SchematicNode, SchematicPort, Waypoint } from '../types/schematic';

export interface PortPoint {
  x: number;
  y: number;
  side: SchematicPort['side'];
}

export const GRID_SIZE = 16;

export function snapToGrid16(val: number): number {
  return Math.round(val / GRID_SIZE) * GRID_SIZE;
}

export function getPortPosition(node: SchematicNode, portId: string): PortPoint | null {
  const port = node.ports.find((p) => p.id === portId);
  if (!port) return null;
  if (port.side === 'left') return { x: node.x, y: node.y + port.offsetY, side: 'left' };
  if (port.side === 'right') return { x: node.x + node.width, y: node.y + port.offsetY, side: 'right' };
  if (port.side === 'top') return { x: node.x + (port.offsetX ?? node.width / 2), y: node.y, side: 'top' };
  return { x: node.x + (port.offsetX ?? node.width / 2), y: node.y + node.height, side: 'bottom' };
}

function simplifyOrthogonal(pts: Waypoint[]): Waypoint[] {
  const clean: Waypoint[] = [];
  for (const p of pts) {
    if (clean.length > 0 && clean[clean.length - 1].x === p.x && clean[clean.length - 1].y === p.y) continue;
    clean.push(p);
  }
  const simplified: Waypoint[] = [];
  for (let i = 0; i < clean.length; i++) {
    const prev = simplified[simplified.length - 1];
    const curr = clean[i];
    const next = clean[i + 1];
    if (prev && next && ((prev.x === curr.x && curr.x === next.x) || (prev.y === curr.y && curr.y === next.y))) {
      continue;
    }
    simplified.push(curr);
  }
  return simplified;
}

function stepOut(pt: PortPoint, dist = GRID_SIZE): Waypoint {
  if (pt.side === 'right') return { x: pt.x + dist, y: pt.y };
  if (pt.side === 'left') return { x: pt.x - dist, y: pt.y };
  if (pt.side === 'top') return { x: pt.x, y: pt.y - dist };
  return { x: pt.x, y: pt.y + dist };
}

function pointStrictlyInsideRect(x: number, y: number, r: { x1: number; y1: number; x2: number; y2: number }): boolean {
  return x > r.x1 && x < r.x2 && y > r.y1 && y < r.y2;
}

function segmentIntersectsRect(
  a: Waypoint,
  b: Waypoint,
  r: { x1: number; y1: number; x2: number; y2: number }
): boolean {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  if (a.y === b.y) {
    return a.y > r.y1 && a.y < r.y2 && maxX > r.x1 && minX < r.x2;
  }
  if (a.x === b.x) {
    return a.x > r.x1 && a.x < r.x2 && maxY > r.y1 && minY < r.y2;
  }
  return false;
}

function segKeyH(y: number, x1: number, x2: number): string {
  return `H:${y}:${Math.min(x1, x2)}`;
}
function segKeyV(x: number, y1: number, y2: number): string {
  return `V:${x}:${Math.min(y1, y2)}`;
}

interface GridAStarOptions {
  nodes?: SchematicNode[];
  sourceId?: string;
  targetId?: string;
  occupiedEdges?: Map<string, Set<string>>; // unit segment key -> set of netKeys
  netKey?: string;
}

/**
 * Deterministic 16px-grid orthogonal A* router that routes wires strictly AROUND
 * all component blocks (never behind or across a block), avoids parallel net overlaps,
 * and minimizes corners.
 */
function routeOrthogonalAStar(
  start: PortPoint,
  end: PortPoint,
  opts: GridAStarOptions
): Waypoint[] | null {
  const nodes = opts.nodes ?? [];
  if (nodes.length === 0) return null;

  const sStub = stepOut(start, GRID_SIZE);
  const eStub = stepOut(end, GRID_SIZE);

  // Build hard obstacle boxes (strictly interior of every node, plus a soft 1-grid halo around nodes)
  const hardRects = nodes.map((n) => ({
    id: n.id,
    x1: n.x,
    y1: n.y,
    x2: n.x + n.width,
    y2: n.y + n.height,
  }));

  // Compute compact search bounding box covering both endpoints and all nearby nodes + margin
  let minX = Math.min(start.x, end.x, sStub.x, eStub.x);
  let maxX = Math.max(start.x, end.x, sStub.x, eStub.x);
  let minY = Math.min(start.y, end.y, sStub.y, eStub.y);
  let maxY = Math.max(start.y, end.y, sStub.y, eStub.y);
  for (const r of hardRects) {
    minX = Math.min(minX, r.x1);
    maxX = Math.max(maxX, r.x2);
    minY = Math.min(minY, r.y1);
    maxY = Math.max(maxY, r.y2);
  }
  const margin = GRID_SIZE * 4;
  minX = snapToGrid16(minX - margin);
  maxX = snapToGrid16(maxX + margin);
  minY = snapToGrid16(minY - margin);
  maxY = snapToGrid16(maxY + margin);

  const sx = snapToGrid16(sStub.x);
  const sy = snapToGrid16(sStub.y);
  const tx = snapToGrid16(eStub.x);
  const ty = snapToGrid16(eStub.y);

  // If the stub itself lands inside another node (user placed blocks flush), abort to fallback
  for (const r of hardRects) {
    if (pointStrictlyInsideRect(sx, sy, r) || pointStrictlyInsideRect(tx, ty, r)) {
      return null;
    }
  }

  // Edge blocking check (treats interior AND block perimeter except port entry as blocked so wires never hug edges)
  const isBlockedEdge = (x1: number, y1: number, x2: number, y2: number): boolean => {
    const midX = (x1 + x2) / 2;
    const midY = (y1 + y2) / 2;
    for (const r of hardRects) {
      if (midX > r.x1 && midX < r.x2 && midY > r.y1 && midY < r.y2) return true;
      // Avoid running flush along block border (causes visual clutter / overlap)
      if (y1 === y2 && (y1 === r.y1 || y1 === r.y2) && midX > r.x1 && midX < r.x2) return true;
      if (x1 === x2 && (x1 === r.x1 || x1 === r.x2) && midY > r.y1 && midY < r.y2) return true;
    }
    return false;
  };

  // Soft penalty when running on a segment already used by a different net (prevents parallel overlap!)
  const overlapPenalty = (x1: number, y1: number, x2: number, y2: number): number => {
    if (!opts.occupiedEdges || !opts.netKey) return 0;
    const key = y1 === y2 ? segKeyH(y1, x1, x2) : segKeyV(x1, y1, y2);
    const owners = opts.occupiedEdges.get(key);
    if (!owners) return 0;
    if (owners.has(opts.netKey)) return -1; // slight preference for sharing same-net trunk
    return 400; // very strong penalty for colliding parallel different-net wires
  };

  // Direction index: 0=right, 1=left, 2=down, 3=up
  const dx = [GRID_SIZE, -GRID_SIZE, 0, 0];
  const dy = [0, 0, GRID_SIZE, -GRID_SIZE];

  const initDir =
    start.side === 'right' ? 0 : start.side === 'left' ? 1 : start.side === 'bottom' ? 2 : 3;

  // Min-heap (simple binary heap for speed)
  interface HeapItem {
    key: number;
    x: number;
    y: number;
    dir: number;
    g: number;
    f: number;
  }
  const strideX = Math.floor((maxX - minX) / GRID_SIZE) + 1;
  const strideY = Math.floor((maxY - minY) / GRID_SIZE) + 1;
  if (strideX * strideY > 12_000) return null; // safety cap on huge sparse canvases

  const encode = (x: number, y: number, dir: number): number => {
    const ix = Math.floor((x - minX) / GRID_SIZE);
    const iy = Math.floor((y - minY) / GRID_SIZE);
    return (iy * strideX + ix) * 4 + dir;
  };

  const gScore = new Map<number, number>();
  const parent = new Map<number, { prevKey: number; x: number; y: number }>();
  const heap: HeapItem[] = [];

  const push = (item: HeapItem) => {
    heap.push(item);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p].f <= heap[i].f) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = (): HeapItem => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && heap[l].f < heap[m].f) m = l;
        if (r < heap.length && heap[r].f < heap[m].f) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };

  const h = (x: number, y: number) => (Math.abs(tx - x) + Math.abs(ty - y)) / GRID_SIZE;
  const startKey = encode(sx, sy, initDir);
  gScore.set(startKey, 0);
  push({ key: startKey, x: sx, y: sy, dir: initDir, g: 0, f: h(sx, sy) });

  let bestEndKey: number | null = null;
  let expansions = 0;
  const maxExpansions = 25000;

  while (heap.length > 0 && expansions++ < maxExpansions) {
    const cur = pop();
    const recorded = gScore.get(cur.key);
    if (recorded !== undefined && cur.g > recorded) continue;

    if (cur.x === tx && cur.y === ty) {
      bestEndKey = cur.key;
      break;
    }

    for (let d = 0; d < 4; d++) {
      // Disallow immediate 180-degree reversal
      if ((cur.dir === 0 && d === 1) || (cur.dir === 1 && d === 0) || (cur.dir === 2 && d === 3) || (cur.dir === 3 && d === 2)) {
        continue;
      }
      const nx = cur.x + dx[d];
      const ny = cur.y + dy[d];
      if (nx < minX || nx > maxX || ny < minY || ny > maxY) continue;
      if (isBlockedEdge(cur.x, cur.y, nx, ny)) continue;

      const bendCost = d === cur.dir ? 0 : 12;
      // Slight soft penalty for passing right at a node corner so wires prefer generous channels
      let stepCost = 10 + bendCost + overlapPenalty(cur.x, cur.y, nx, ny);
      if (stepCost < 1) stepCost = 1;

      const ng = cur.g + stepCost;
      const nKey = encode(nx, ny, d);
      if (ng < (gScore.get(nKey) ?? Infinity)) {
        gScore.set(nKey, ng);
        parent.set(nKey, { prevKey: cur.key, x: cur.x, y: cur.y });
        push({ key: nKey, x: nx, y: ny, dir: d, g: ng, f: ng + h(nx, ny) * 10 });
      }
    }
  }

  if (bestEndKey === null) return null;

  const path: Waypoint[] = [{ x: end.x, y: end.y }, { x: tx, y: ty }];
  let trace = bestEndKey;
  while (parent.has(trace)) {
    const p = parent.get(trace)!;
    path.push({ x: p.x, y: p.y });
    trace = p.prevKey;
  }
  path.push({ x: start.x, y: start.y });
  path.reverse();

  return simplifyOrthogonal(path);
}

/**
 * Pure geometric fallback when no obstacles are provided or manual waypoints are supplied.
 */
export function buildOrthogonalPoints(
  start: PortPoint,
  end: PortPoint,
  waypoints?: Waypoint[],
  nodes?: SchematicNode[],
  occupiedEdges?: Map<string, Set<string>>,
  netKey?: string
): Waypoint[] {
  // Explicit user-supplied waypoints take precedence
  if (waypoints && waypoints.length > 0) {
    const pts: Waypoint[] = [{ x: start.x, y: start.y }];
    let prev: Waypoint = { x: start.x, y: start.y };
    for (const rawWp of waypoints) {
      const wp: Waypoint = { x: snapToGrid16(rawWp.x), y: snapToGrid16(rawWp.y) };
      if (prev.x === wp.x && prev.y === wp.y) continue;
      if (prev.x !== wp.x && prev.y !== wp.y) {
        pts.push({ x: wp.x, y: prev.y });
      }
      pts.push({ x: wp.x, y: wp.y });
      prev = wp;
    }
    if (prev.x !== end.x && prev.y !== end.y) {
      pts.push({ x: prev.x, y: end.y });
    }
    pts.push({ x: end.x, y: end.y });
    return simplifyOrthogonal(pts);
  }

  // Fast direct horizontal/vertical straight wire when completely unobstructed
  if (nodes && nodes.length > 0) {
    const canGoStraightH =
      start.y === end.y &&
      ((start.side === 'right' && end.side === 'left' && end.x > start.x) ||
        (start.side === 'left' && end.side === 'right' && start.x > end.x));
    if (canGoStraightH) {
      const hit = nodes.some((n) =>
        segmentIntersectsRect(start, end, { x1: n.x, y1: n.y, x2: n.x + n.width, y2: n.y + n.height })
      );
      if (!hit) return [{ x: start.x, y: start.y }, { x: end.x, y: end.y }];
    }

    const canGoStraightV =
      start.x === end.x &&
      ((start.side === 'bottom' && end.side === 'top' && end.y > start.y) ||
        (start.side === 'top' && end.side === 'bottom' && start.y > end.y));
    if (canGoStraightV) {
      const hit = nodes.some((n) =>
        segmentIntersectsRect(start, end, { x1: n.x, y1: n.y, x2: n.x + n.width, y2: n.y + n.height })
      );
      if (!hit) return [{ x: start.x, y: start.y }, { x: end.x, y: end.y }];
    }

    // Use obstacle-avoiding A* router
    const routed = routeOrthogonalAStar(start, end, { nodes, occupiedEdges, netKey });
    if (routed) return routed;
  }

  // Fallback simple 16px-grid Manhattan route
  const pts: Waypoint[] = [{ x: start.x, y: start.y }];
  const sStub = stepOut(start, GRID_SIZE);
  const eStub = stepOut(end, GRID_SIZE);

  if (start.y === end.y && start.side !== end.side) {
    pts.push({ x: end.x, y: end.y });
    return simplifyOrthogonal(pts);
  }
  if (start.x === end.x && (start.side === 'top' || start.side === 'bottom')) {
    pts.push({ x: end.x, y: end.y });
    return simplifyOrthogonal(pts);
  }

  pts.push(sStub);
  if (start.side === 'right' && end.side === 'left' && eStub.x >= sStub.x) {
    const midX = snapToGrid16((sStub.x + eStub.x) / 2);
    pts.push({ x: midX, y: sStub.y }, { x: midX, y: eStub.y });
  } else if (start.side === 'left' && end.side === 'right' && sStub.x >= eStub.x) {
    const midX = snapToGrid16((sStub.x + eStub.x) / 2);
    pts.push({ x: midX, y: sStub.y }, { x: midX, y: eStub.y });
  } else {
    const midY = snapToGrid16((sStub.y + eStub.y) / 2);
    pts.push({ x: sStub.x, y: midY }, { x: eStub.x, y: midY });
  }
  pts.push(eStub, { x: end.x, y: end.y });
  return simplifyOrthogonal(pts);
}

function recordOccupied(occupied: Map<string, Set<string>>, pts: Waypoint[], netKey: string): void {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (a.y === b.y) {
      const y = a.y;
      const xStart = Math.min(a.x, b.x);
      const xEnd = Math.max(a.x, b.x);
      for (let x = xStart; x < xEnd; x += GRID_SIZE) {
        const k = segKeyH(y, x, x + GRID_SIZE);
        let s = occupied.get(k);
        if (!s) {
          s = new Set();
          occupied.set(k, s);
        }
        s.add(netKey);
      }
    } else if (a.x === b.x) {
      const x = a.x;
      const yStart = Math.min(a.y, b.y);
      const yEnd = Math.max(a.y, b.y);
      for (let y = yStart; y < yEnd; y += GRID_SIZE) {
        const k = segKeyV(x, y, y + GRID_SIZE);
        let s = occupied.get(k);
        if (!s) {
          s = new Set();
          occupied.set(k, s);
        }
        s.add(netKey);
      }
    }
  }
}

/**
 * Routes all edges in a schematic sequentially with full block-obstacle avoidance
 * and inter-net parallel overlap avoidance.
 */
export function routeAllEdges(edges: SchematicEdge[], nodes: SchematicNode[]): Map<string, Waypoint[]> {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const occupied = new Map<string, Set<string>>();
  const result = new Map<string, Waypoint[]>();

  // Route shorter edges first for cleaner global channels
  const sorted = [...edges].sort((a, b) => {
    const sa = nodeMap.get(a.source);
    const ta = nodeMap.get(a.target);
    const sb = nodeMap.get(b.source);
    const tb = nodeMap.get(b.target);
    const da = sa && ta ? Math.abs(sa.x - ta.x) + Math.abs(sa.y - ta.y) : 0;
    const db = sb && tb ? Math.abs(sb.x - tb.x) + Math.abs(sb.y - tb.y) : 0;
    return da - db;
  });

  // First pass: register manual waypoint edges so auto-routed edges avoid them
  for (const edge of sorted) {
    if (!edge.waypoints || edge.waypoints.length === 0) continue;
    const sNode = nodeMap.get(edge.source);
    const tNode = nodeMap.get(edge.target);
    if (!sNode || !tNode) continue;
    const start = getPortPosition(sNode, edge.sourcePort);
    const end = getPortPosition(tNode, edge.targetPort);
    if (!start || !end) continue;
    const pts = buildOrthogonalPoints(start, end, edge.waypoints);
    result.set(edge.id, pts);
    recordOccupied(occupied, pts, `${edge.source}:${edge.sourcePort}`);
  }

  const obstacleNodes: SchematicNode[] = nodes.filter((n) => n.category !== 'frame');
  // Add compact header-tab obstacles for WHILE/frame nodes so wires never cross loop tab labels
  for (const frame of nodes) {
    if (frame.category !== 'frame') continue;
    obstacleNodes.push({
      ...frame,
      id: `${frame.id}__tab`,
      width: Math.min(frame.width, 224),
      height: 28,
      ports: [],
    });
  }

  // Second pass: obstacle-avoiding A* routing for auto-routed edges
  for (const edge of sorted) {
    if (result.has(edge.id)) continue;
    const sNode = nodeMap.get(edge.source);
    const tNode = nodeMap.get(edge.target);
    if (!sNode || !tNode) continue;
    const start = getPortPosition(sNode, edge.sourcePort);
    const end = getPortPosition(tNode, edge.targetPort);
    if (!start || !end) continue;
    const netKey = `${edge.source}:${edge.sourcePort}`;
    const pts = buildOrthogonalPoints(start, end, undefined, obstacleNodes, occupied, netKey);
    result.set(edge.id, pts);
    recordOccupied(occupied, pts, netKey);
  }

  return result;
}

export function pointsToSvgPath(pts: Waypoint[]): string {
  return pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
}

export interface Segment {
  edgeId: string;
  netKey: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  horizontal: boolean;
}

export function extractSegments(canvasState: CanvasState, preRouted?: Map<string, Waypoint[]>): Segment[] {
  const routes = preRouted ?? routeAllEdges(canvasState.edges, canvasState.nodes);
  const segs: Segment[] = [];
  for (const edge of canvasState.edges) {
    const pts = routes.get(edge.id);
    if (!pts) continue;
    const netKey = `${edge.source}:${edge.sourcePort}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const horizontal = a.y === b.y;
      if (horizontal && a.x === b.x) continue;
      segs.push({
        edgeId: edge.id,
        netKey,
        x1: Math.min(a.x, b.x),
        y1: Math.min(a.y, b.y),
        x2: Math.max(a.x, b.x),
        y2: Math.max(a.y, b.y),
        horizontal,
      });
    }
  }
  return segs;
}

export interface WireOverlap {
  edgeA: string;
  edgeB: string;
  orientation: 'horizontal' | 'vertical';
  coord: number;
  overlapStart: number;
  overlapEnd: number;
}

/**
 * Detects collinear overlapping wire segments belonging to DIFFERENT nets.
 * Perpendicular crossings are intentionally allowed (schematic standard).
 */
export function detectParallelWireOverlaps(canvasState: CanvasState): WireOverlap[] {
  const segs = extractSegments(canvasState);
  const overlaps: WireOverlap[] = [];

  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const a = segs[i];
      const b = segs[j];
      if (a.netKey === b.netKey) continue;
      if (a.horizontal !== b.horizontal) continue;

      if (a.horizontal) {
        if (Math.abs(a.y1 - b.y1) <= 2) {
          const start = Math.max(a.x1, b.x1);
          const end = Math.min(a.x2, b.x2);
          if (end - start > 2) {
            overlaps.push({
              edgeA: a.edgeId,
              edgeB: b.edgeId,
              orientation: 'horizontal',
              coord: a.y1,
              overlapStart: start,
              overlapEnd: end,
            });
          }
        }
      } else {
        if (Math.abs(a.x1 - b.x1) <= 2) {
          const start = Math.max(a.y1, b.y1);
          const end = Math.min(a.y2, b.y2);
          if (end - start > 2) {
            overlaps.push({
              edgeA: a.edgeId,
              edgeB: b.edgeId,
              orientation: 'vertical',
              coord: a.x1,
              overlapStart: start,
              overlapEnd: end,
            });
          }
        }
      }
    }
  }
  return overlaps;
}

export interface WireCrossing {
  x: number;
  y: number;
  hEdgeId: string;
  vEdgeId: string;
  hSignalType: SchematicEdge['signalType'];
  vSignalType: SchematicEdge['signalType'];
}

/**
 * Computes perpendicular crossing points with horizontal/vertical net metadata
 * so the schematic renderer can draw authentic EDA jump-bridge arcs.
 */
export function detectWireCrossings(
  edges: SchematicEdge[],
  nodes: SchematicNode[],
  preRouted?: Map<string, Waypoint[]>
): WireCrossing[] {
  const segs = extractSegments({ viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges }, preRouted);
  const edgeMap = new Map(edges.map((e) => [e.id, e]));
  const crossings: WireCrossing[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const a = segs[i];
      const b = segs[j];
      if (a.netKey === b.netKey) continue;
      if (a.horizontal === b.horizontal) continue;
      const h = a.horizontal ? a : b;
      const v = a.horizontal ? b : a;
      if (v.x1 > h.x1 + 5 && v.x1 < h.x2 - 5 && h.y1 > v.y1 + 5 && h.y1 < v.y2 - 5) {
        const key = `${v.x1},${h.y1}`;
        if (!seen.has(key)) {
          seen.add(key);
          const hEdge = edgeMap.get(h.edgeId);
          const vEdge = edgeMap.get(v.edgeId);
          crossings.push({
            x: v.x1,
            y: h.y1,
            hEdgeId: h.edgeId,
            vEdgeId: v.edgeId,
            hSignalType: hEdge?.signalType ?? 'digital',
            vSignalType: vEdge?.signalType ?? 'digital',
          });
        }
      }
    }
  }
  return crossings;
}
