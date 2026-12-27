import type { Route, RouteLandmark, RoutePoint } from '../../types/cycling';
import { buildRouteMetrics, getRouteStateAtDistance } from '../physics';
import {
  BANDUNG_OPEN_EDGES,
  BANDUNG_OPEN_NODES,
  type OpenMapEdge,
  type OpenMapNode,
} from './bandungNetworkData';
import { fetchRealWorldRoute } from './onlineBuilder';

export interface JunctionChoice {
  edgeId: string;
  toNodeId: string;
  toNodeName: string;
  roadName: string;
  distanceM: number;
  avgGradePct: number;
  turnDirection: 'left' | 'straight' | 'right';
}

export interface FreeRideSessionMeta {
  currentEndNodeId: string | null;
  prevNodeId: string | null;
  activeSegmentName: string;
}

const nodeById = new Map<string, OpenMapNode>(BANDUNG_OPEN_NODES.map((n) => [n.id, n]));

function computeBearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const y = Math.sin(toRad(lon2 - lon1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lon2 - lon1));
  return (Math.atan2(y, x) * (180 / Math.PI) + 360) % 360;
}

/**
 * Return directed points for an edge (reversing points & inverting grades when travelling toId -> fromId).
 */
export function getDirectedEdgePoints(edge: OpenMapEdge, reverse: boolean): RoutePoint[] {
  if (!reverse) {
    return edge.points.map((p) => ({ ...p }));
  }
  const total = edge.distanceM;
  const reversed: RoutePoint[] = [];
  for (let i = edge.points.length - 1; i >= 0; i--) {
    const p = edge.points[i];
    reversed.push({
      distanceM: Math.max(0, Math.round(total - p.distanceM)),
      elevationM: p.elevationM,
      gradePct: Number((-p.gradePct).toFixed(1)),
      lat: p.lat,
      lon: p.lon,
    });
  }
  return reversed;
}

function getNeighborEdges(nodeId: string): Array<{
  edge: OpenMapEdge;
  reverse: boolean;
  toNodeId: string;
}> {
  const out: Array<{ edge: OpenMapEdge; reverse: boolean; toNodeId: string }> = [];
  for (const edge of BANDUNG_OPEN_EDGES) {
    if (edge.fromId === nodeId) {
      out.push({ edge, reverse: false, toNodeId: edge.toId });
    } else if (edge.toId === nodeId) {
      out.push({ edge, reverse: true, toNodeId: edge.fromId });
    }
  }
  return out;
}

function avgEdgeGrade(points: RoutePoint[]): number {
  if (points.length < 2) return 0;
  const dEle = points[points.length - 1].elevationM - points[0].elevationM;
  const dDist = Math.max(1, points[points.length - 1].distanceM - points[0].distanceM);
  return Number(((dEle / dDist) * 100).toFixed(1));
}

/**
 * List available outgoing turns from a Bandung North offline junction node,
 * labeled 'left', 'straight', or 'right' relative to incoming heading.
 */
export function getOutgoingJunctionChoices(
  nodeId: string,
  prevNodeId: string | null,
  incomingHeadingDeg = 0,
): JunctionChoice[] {
  const neighbors = getNeighborEdges(nodeId);
  const filtered =
    neighbors.length > 1 && prevNodeId
      ? neighbors.filter((n) => n.toNodeId !== prevNodeId)
      : neighbors;

  const fromNode = nodeById.get(nodeId);
  const choices: Array<JunctionChoice & { relAngle: number }> = [];

  for (const nb of filtered) {
    const toNode = nodeById.get(nb.toNodeId);
    if (!toNode || !fromNode) continue;
    const pts = getDirectedEdgePoints(nb.edge, nb.reverse);
    const outBearing =
      pts.length >= 2 && pts[0].lat !== undefined && pts[1].lat !== undefined
        ? computeBearingDeg(pts[0].lat, pts[0].lon!, pts[1].lat, pts[1].lon!)
        : computeBearingDeg(fromNode.lat, fromNode.lon, toNode.lat, toNode.lon);

    // Relative turn angle in [-180, +180]
    let rel = ((outBearing - incomingHeadingDeg + 540) % 360) - 180;
    let turnDirection: 'left' | 'straight' | 'right' = 'straight';
    if (rel < -28) turnDirection = 'left';
    else if (rel > 28) turnDirection = 'right';

    choices.push({
      edgeId: nb.edge.id,
      toNodeId: nb.toNodeId,
      toNodeName: toNode.name,
      roadName: nb.edge.name,
      distanceM: nb.edge.distanceM,
      avgGradePct: avgEdgeGrade(pts),
      turnDirection,
      relAngle: rel,
    });
  }

  // Sort left -> straight -> right
  choices.sort((a, b) => a.relAngle - b.relAngle);
  return choices.map(({ relAngle: _r, ...rest }) => rest);
}

/**
 * Dijkstra shortest path between two offline North Bandung graph nodes.
 */
function findShortestOfflinePath(startNodeId: string, endNodeId: string): Array<{
  edge: OpenMapEdge;
  reverse: boolean;
  fromNodeId: string;
  toNodeId: string;
}> {
  if (startNodeId === endNodeId) return [];

  const dist = new Map<string, number>();
  const prev = new Map<
    string,
    { fromNodeId: string; edge: OpenMapEdge; reverse: boolean }
  >();
  const unvisited = new Set<string>(BANDUNG_OPEN_NODES.map((n) => n.id));
  dist.set(startNodeId, 0);

  while (unvisited.size > 0) {
    let bestId: string | null = null;
    let bestD = Infinity;
    for (const id of unvisited) {
      const d = dist.get(id) ?? Infinity;
      if (d < bestD) {
        bestD = d;
        bestId = id;
      }
    }
    if (!bestId || bestId === endNodeId || bestD === Infinity) break;
    unvisited.delete(bestId);

    for (const nb of getNeighborEdges(bestId)) {
      if (!unvisited.has(nb.toNodeId)) continue;
      const alt = bestD + nb.edge.distanceM;
      if (alt < (dist.get(nb.toNodeId) ?? Infinity)) {
        dist.set(nb.toNodeId, alt);
        prev.set(nb.toNodeId, { fromNodeId: bestId, edge: nb.edge, reverse: nb.reverse });
      }
    }
  }

  const steps: Array<{ edge: OpenMapEdge; reverse: boolean; fromNodeId: string; toNodeId: string }> = [];
  let cursor = endNodeId;
  while (cursor !== startNodeId) {
    const step = prev.get(cursor);
    if (!step) return [];
    steps.unshift({
      edge: step.edge,
      reverse: step.reverse,
      fromNodeId: step.fromNodeId,
      toNodeId: cursor,
    });
    cursor = step.fromNodeId;
  }
  return steps;
}

/**
 * Build a Free Ride Open Map route starting at an offline Bandung North hub node.
 * If destinationNodeId is provided, routes along the connected network; otherwise picks the first outgoing road.
 */
export function createOfflineFreeRideRoute(
  startNodeId: string,
  destinationNodeId?: string,
): { route: Route; meta: FreeRideSessionMeta } {
  const startNode = nodeById.get(startNodeId) ?? BANDUNG_OPEN_NODES[0];
  let steps =
    destinationNodeId && destinationNodeId !== startNode.id
      ? findShortestOfflinePath(startNode.id, destinationNodeId)
      : [];

  if (steps.length === 0) {
    const firstNb = getNeighborEdges(startNode.id)[0];
    if (firstNb) {
      steps = [
        {
          edge: firstNb.edge,
          reverse: firstNb.reverse,
          fromNodeId: startNode.id,
          toNodeId: firstNb.toNodeId,
        },
      ];
    }
  }

  const points: RoutePoint[] = [];
  const landmarks: RouteLandmark[] = [
    { name: startNode.name, distanceM: 0, lat: startNode.lat, lon: startNode.lon },
  ];

  let offsetM = 0;
  for (const step of steps) {
    const segPts = getDirectedEdgePoints(step.edge, step.reverse);
    for (let i = 0; i < segPts.length; i++) {
      if (points.length > 0 && i === 0) continue;
      points.push({
        ...segPts[i],
        distanceM: Math.round(offsetM + segPts[i].distanceM),
      });
    }
    offsetM += step.edge.distanceM;
    const endNode = nodeById.get(step.toNodeId);
    if (endNode) {
      landmarks.push({
        name: endNode.name,
        distanceM: Math.round(offsetM),
        lat: endNode.lat,
        lon: endNode.lon,
      });
    }
  }

  const lastStep = steps[steps.length - 1];
  const endName = lastStep ? (nodeById.get(lastStep.toNodeId)?.name ?? 'Open Map') : startNode.name;

  const route = buildRouteMetrics({
    id: `freeride-${Date.now()}`,
    name: `Free Ride: ${startNode.name} → ${endName}`,
    description: 'Mode Free Ride Open Map (bebas pilih persimpangan, putar balik U-Turn, atau klik tujuan baru di peta).',
    isPreset: false,
    loopable: false,
    points,
    landmarks,
    createdAt: Date.now(),
  });

  return {
    route,
    meta: {
      currentEndNodeId: lastStep?.toNodeId ?? startNode.id,
      prevNodeId: lastStep?.fromNodeId ?? null,
      activeSegmentName: lastStep?.edge.name ?? startNode.name,
    },
  };
}

/**
 * Seamlessly extend an active Free Ride route at a junction without resetting rider distance!
 */
export function appendJunctionToFreeRideRoute(
  currentRoute: Route,
  fromNodeId: string,
  toNodeId: string,
): { route: Route; meta: FreeRideSessionMeta } {
  const nb = getNeighborEdges(fromNodeId).find((n) => n.toNodeId === toNodeId);
  if (!nb) {
    return {
      route: currentRoute,
      meta: { currentEndNodeId: fromNodeId, prevNodeId: null, activeSegmentName: currentRoute.name },
    };
  }

  const baseDist = currentRoute.totalDistanceM;
  const segPts = getDirectedEdgePoints(nb.edge, nb.reverse);
  const newPoints: RoutePoint[] = [...currentRoute.points];

  for (let i = 1; i < segPts.length; i++) {
    newPoints.push({
      ...segPts[i],
      distanceM: Math.round(baseDist + segPts[i].distanceM),
    });
  }

  const toNode = nodeById.get(toNodeId);
  const landmarks: RouteLandmark[] = [...(currentRoute.landmarks ?? [])];
  if (toNode) {
    landmarks.push({
      name: toNode.name,
      distanceM: Math.round(baseDist + nb.edge.distanceM),
      lat: toNode.lat,
      lon: toNode.lon,
    });
  }

  const route = buildRouteMetrics({
    ...currentRoute,
    name: `Free Ride → ${toNode?.name ?? nb.edge.name}`,
    points: newPoints,
    landmarks,
  });

  return {
    route,
    meta: {
      currentEndNodeId: toNodeId,
      prevNodeId: fromNodeId,
      activeSegmentName: nb.edge.name,
    },
  };
}

/**
 * U-Turn (180° reverse) at the cyclist's exact current distance:
 * Keeps already-ridden history points up to currentDistanceM, then appends the exact road back in reverse!
 */
export function performUTurnOnRoute(currentRoute: Route, currentDistanceM: number): Route {
  const pts = currentRoute.points;
  if (pts.length < 2) return currentRoute;

  const state = getRouteStateAtDistance(currentRoute, currentDistanceM);
  const clampDist = Math.max(0, Math.min(currentRoute.totalDistanceM, currentDistanceM));

  // Keep points strictly before currentDistanceM + exact turnaround point
  const prefix = pts.filter((p) => p.distanceM < clampDist).map((p) => ({ ...p }));
  const turnPoint: RoutePoint = {
    distanceM: Math.round(clampDist),
    elevationM: state.elevationM,
    gradePct: Number((-state.gradePct).toFixed(1)),
    lat: state.lat,
    lon: state.lon,
  };
  prefix.push(turnPoint);

  // Append return path going backwards to the start of the route
  let cursorDist = clampDist;
  for (let i = prefix.length - 2; i >= 0; i--) {
    const prevPt = prefix[i + 1];
    const targetPt = prefix[i];
    const segLen = Math.max(1, prevPt.distanceM - targetPt.distanceM);
    cursorDist += segLen;
    prefix.push({
      distanceM: Math.round(cursorDist),
      elevationM: targetPt.elevationM,
      gradePct: Number((-targetPt.gradePct).toFixed(1)),
      lat: targetPt.lat,
      lon: targetPt.lon,
    });
  }

  const landmarks: RouteLandmark[] = [
    ...(currentRoute.landmarks ?? []).filter((l) => l.distanceM <= clampDist),
    { name: 'U-Turn (Putar Balik)', distanceM: Math.round(clampDist), lat: state.lat, lon: state.lon },
  ];

  return buildRouteMetrics({
    ...currentRoute,
    name: `${currentRoute.name.replace(' (U-Turn)', '')} (U-Turn)`,
    loopable: false,
    points: prefix,
    landmarks,
  });
}

/**
 * Online Open Map Click-to-Reroute: connect rider's current GPS position to ANY clicked lat/lon on the map
 * seamlessly ahead of currentDistanceM without interrupting the active ride!
 */
export async function spliceOnlineDestinationOntoRoute(
  currentRoute: Route,
  currentDistanceM: number,
  destLat: number,
  destLon: number,
  destLabel?: string,
): Promise<Route> {
  const state = getRouteStateAtDistance(currentRoute, currentDistanceM);
  const originLat = state.lat ?? currentRoute.points[0]?.lat ?? -6.89865;
  const originLon = state.lon ?? currentRoute.points[0]?.lon ?? 107.59915;

  const leg = await fetchRealWorldRoute(
    `${originLat.toFixed(6)}, ${originLon.toFixed(6)}`,
    `${destLat.toFixed(6)}, ${destLon.toFixed(6)}`,
    destLabel || `Tujuan (${destLat.toFixed(3)}, ${destLon.toFixed(3)})`,
  );

  const clampDist = Math.max(0, Math.min(currentRoute.totalDistanceM, currentDistanceM));
  const prefix = currentRoute.points.filter((p) => p.distanceM <= clampDist).map((p) => ({ ...p }));

  for (let i = 0; i < leg.points.length; i++) {
    if (prefix.length > 0 && i === 0) continue;
    prefix.push({
      ...leg.points[i],
      distanceM: Math.round(clampDist + leg.points[i].distanceM),
    });
  }

  const landmarks: RouteLandmark[] = [
    ...(currentRoute.landmarks ?? []).filter((l) => l.distanceM <= clampDist),
    {
      name: destLabel || `Pin Tujuan (${destLat.toFixed(3)}, ${destLon.toFixed(3)})`,
      distanceM: Math.round(clampDist + leg.totalDistanceM),
      lat: destLat,
      lon: destLon,
    },
  ];

  return buildRouteMetrics({
    ...currentRoute,
    id: currentRoute.id.startsWith('freeride-') ? currentRoute.id : `freeride-${Date.now()}`,
    name: `Free Ride → ${destLabel || 'Open Map Pin'}`,
    loopable: false,
    points: prefix,
    landmarks,
  });
}
