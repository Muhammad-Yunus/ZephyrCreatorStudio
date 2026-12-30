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

export function buildOrthogonalPoints(
  start: PortPoint,
  end: PortPoint,
  waypoints?: Waypoint[]
): Waypoint[] {
  const pts: Waypoint[] = [{ x: start.x, y: start.y }];

  if (waypoints && waypoints.length > 0) {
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
  } else {
    // Auto-route cleanly with exact 16px grid-locked stubs & bends
    const stub = GRID_SIZE;
    const sStubX = start.side === 'right' ? start.x + stub : start.side === 'left' ? start.x - stub : start.x;
    const sStubY = start.side === 'bottom' ? start.y + stub : start.side === 'top' ? start.y - stub : start.y;
    const eStubX = end.side === 'right' ? end.x + stub : end.side === 'left' ? end.x - stub : end.x;
    const eStubY = end.side === 'bottom' ? end.y + stub : end.side === 'top' ? end.y - stub : end.y;

    if (start.y === end.y && start.side !== end.side) {
      pts.push({ x: end.x, y: end.y });
      return pts;
    }

    if (start.x === end.x && (start.side === 'top' || start.side === 'bottom')) {
      pts.push({ x: end.x, y: end.y });
      return pts;
    }

    pts.push({ x: sStubX, y: sStubY });
    if (start.side === 'right' && end.side === 'left' && eStubX >= sStubX) {
      const midX = snapToGrid16((sStubX + eStubX) / 2);
      pts.push({ x: midX, y: sStubY });
      pts.push({ x: midX, y: eStubY });
    } else if (start.side === 'left' && end.side === 'right' && sStubX >= eStubX) {
      const midX = snapToGrid16((sStubX + eStubX) / 2);
      pts.push({ x: midX, y: sStubY });
      pts.push({ x: midX, y: eStubY });
    } else {
      const midY = snapToGrid16((sStubY + eStubY) / 2);
      pts.push({ x: sStubX, y: midY });
      pts.push({ x: eStubX, y: midY });
    }
    pts.push({ x: eStubX, y: eStubY });
  }

  const last = pts[pts.length - 1];
  if (last.x !== end.x || last.y !== end.y) {
    pts.push({ x: end.x, y: end.y });
  }

  // Deduplicate consecutive identical points & collinear triples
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

export function extractSegments(canvasState: CanvasState): Segment[] {
  const segs: Segment[] = [];
  for (const edge of canvasState.edges) {
    const sNode = canvasState.nodes.find((n) => n.id === edge.source);
    const tNode = canvasState.nodes.find((n) => n.id === edge.target);
    if (!sNode || !tNode) continue;
    const start = getPortPosition(sNode, edge.sourcePort);
    const end = getPortPosition(tNode, edge.targetPort);
    if (!start || !end) continue;

    const pts = buildOrthogonalPoints(start, end, edge.waypoints);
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
      // Same net is allowed to share trunk segments from a junction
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
export function detectWireCrossings(edges: SchematicEdge[], nodes: SchematicNode[]): WireCrossing[] {
  const segs = extractSegments({ viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges });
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
