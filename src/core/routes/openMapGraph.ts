import type { Route, RouteLandmark, RoutePoint } from '../../types/cycling';
import { buildRouteMetrics, getRouteStateAtDistance } from '../physics';
import {
  BANDUNG_JUNCTION_NODES,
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
  /** True when this branch matches the currently planned Free Ride continuation */
  isPlanned?: boolean;
}

export interface RouteGraphNodeMarker {
  nodeId: string;
  prevNodeId: string | null;
  nextNodeId: string | null;
  distanceM: number;
  incomingHeadingDeg: number;
  nodeName: string;
  isJunction: boolean;
}

export interface UpcomingFreeRideJunction {
  nodeId: string;
  nodeName: string;
  prevNodeId: string | null;
  distanceM: number;
  remainingM: number;
  isEndpoint: boolean;
  plannedToNodeId: string | null;
  choices: JunctionChoice[];
}

export interface FreeRideSessionMeta {
  currentEndNodeId: string | null;
  prevNodeId: string | null;
  activeSegmentName: string;
  /** Ordered Bandung OSM graph nodes along this Free Ride path (for live turns at every Simpang 3/4) */
  pathNodes?: RouteGraphNodeMarker[];
}

const ALL_BANDUNG_GRAPH_NODES: OpenMapNode[] = [
  ...BANDUNG_OPEN_NODES,
  ...BANDUNG_JUNCTION_NODES,
];
const nodeById = new Map<string, OpenMapNode>(ALL_BANDUNG_GRAPH_NODES.map((n) => [n.id, n]));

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

function inferBackwardsNeighborId(fromNodeId: string, points: RoutePoint[]): string | null {
  const fromNode = nodeById.get(fromNodeId);
  if (!fromNode || points.length < 2) return null;

  let pLast: RoutePoint | null = null;
  let pPrev: RoutePoint | null = null;
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i];
    if (p.lat === undefined || p.lon === undefined) continue;
    if (!pLast) {
      pLast = p;
    } else if (Math.abs(p.lat - pLast.lat!) > 1e-6 || Math.abs(p.lon - pLast.lon!) > 1e-6) {
      pPrev = p;
      break;
    }
  }
  if (!pLast || !pPrev) return null;

  const reverseHeading = (computeBearingDeg(pPrev.lat!, pPrev.lon!, pLast.lat!, pLast.lon!) + 180) % 360;
  let bestId: string | null = null;
  let bestDiff = 35;

  for (const nb of getNeighborEdges(fromNodeId)) {
    const toNode = nodeById.get(nb.toNodeId);
    if (!toNode) continue;
    const pts = getDirectedEdgePoints(nb.edge, nb.reverse);
    const outBearing =
      pts.length >= 2 && pts[0].lat !== undefined && pts[1].lat !== undefined
        ? computeBearingDeg(pts[0].lat, pts[0].lon!, pts[1].lat, pts[1].lon!)
        : computeBearingDeg(fromNode.lat, fromNode.lon, toNode.lat, toNode.lon);
    const diff = Math.abs(((outBearing - reverseHeading + 540) % 360) - 180);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestId = nb.toNodeId;
    }
  }
  return bestId;
}

/**
 * List available outgoing turns from a Bandung Raya offline graph node,
 * labeled 'left', 'straight', or 'right' relative to incoming heading.
 * If the current node is a degree-2 pass-through hub/corridor on a real OSM road,
 * looks ahead along that corridor to the upcoming real OSM intersection so riders
 * see the next actual branching choices immediately.
 */
export function getOutgoingJunctionChoices(
  nodeId: string,
  prevNodeId: string | null,
  incomingHeadingDeg = 0,
): JunctionChoice[] {
  const getForwardNeighbors = (id: string, excludeId: string | null) => {
    const all = getNeighborEdges(id);
    return all.length > 1 && excludeId ? all.filter((n) => n.toNodeId !== excludeId) : all;
  };

  let cursorId = nodeId;
  let arrivedFromId = prevNodeId;
  let effectiveHeadingDeg = incomingHeadingDeg;
  let prefixDistM = 0;
  let prefixEleDelta = 0;
  const visited = new Set<string>([nodeId]);

  let forward = getForwardNeighbors(cursorId, arrivedFromId);

  // Advance across degree-2 pass-through nodes up to the next real intersection (deg >= 3),
  // stopping before a dead-end spur so the spur destination remains selectable.
  while (forward.length === 1) {
    const only = forward[0];
    if (visited.has(only.toNodeId)) break;
    const nextForward = getForwardNeighbors(only.toNodeId, cursorId);
    if (nextForward.length === 0) break;

    const pts = getDirectedEdgePoints(only.edge, only.reverse);
    prefixDistM += only.edge.distanceM;
    if (pts.length >= 2) {
      prefixEleDelta += pts[pts.length - 1].elevationM - pts[0].elevationM;
      const pA = pts[pts.length - 2];
      const pB = pts[pts.length - 1];
      if (
        pA.lat !== undefined &&
        pA.lon !== undefined &&
        pB.lat !== undefined &&
        pB.lon !== undefined
      ) {
        effectiveHeadingDeg = computeBearingDeg(pA.lat, pA.lon, pB.lat, pB.lon);
      }
    }
    arrivedFromId = cursorId;
    cursorId = only.toNodeId;
    visited.add(cursorId);
    forward = nextForward;
  }

  const fromNode = nodeById.get(cursorId);
  const choices: Array<JunctionChoice & { relAngle: number }> = [];

  for (const nb of forward) {
    const toNode = nodeById.get(nb.toNodeId);
    if (!toNode || !fromNode) continue;
    const pts = getDirectedEdgePoints(nb.edge, nb.reverse);
    const outBearing =
      pts.length >= 2 && pts[0].lat !== undefined && pts[1].lat !== undefined
        ? computeBearingDeg(pts[0].lat, pts[0].lon!, pts[1].lat, pts[1].lon!)
        : computeBearingDeg(fromNode.lat, fromNode.lon, toNode.lat, toNode.lon);

    // Relative turn angle in [-180, +180]
    const rel = ((outBearing - effectiveHeadingDeg + 540) % 360) - 180;
    let turnDirection: 'left' | 'straight' | 'right' = 'straight';
    if (rel < -28) turnDirection = 'left';
    else if (rel > 28) turnDirection = 'right';

    const totalDistM = prefixDistM + nb.edge.distanceM;
    const branchEleDelta =
      pts.length >= 2 ? pts[pts.length - 1].elevationM - pts[0].elevationM : 0;
    const combinedGradePct =
      prefixDistM === 0
        ? avgEdgeGrade(pts)
        : Number((((prefixEleDelta + branchEleDelta) / Math.max(1, totalDistM)) * 100).toFixed(1));

    choices.push({
      edgeId: nb.edge.id,
      toNodeId: nb.toNodeId,
      toNodeName: toNode.name,
      roadName: nb.edge.name,
      distanceM: totalDistM,
      avgGradePct: combinedGradePct,
      turnDirection,
      relAngle: rel,
    });
  }

  // Sort left -> straight -> right
  choices.sort((a, b) => a.relAngle - b.relAngle);
  return choices.map(({ relAngle: _r, ...rest }) => rest);
}

/**
 * Dijkstra shortest path between two offline Bandung Raya graph nodes.
 */
function findShortestOfflinePath(
  startNodeId: string,
  endNodeId: string,
  forbiddenFirstNodeId?: string | null,
): Array<{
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
  const unvisited = new Set<string>(ALL_BANDUNG_GRAPH_NODES.map((n) => n.id));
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
      if (bestId === startNodeId && forbiddenFirstNodeId && nb.toNodeId === forbiddenFirstNodeId) {
        continue;
      }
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

function computeSegmentArrivalHeading(pts: RoutePoint[], fallback: number): number {
  for (let i = pts.length - 1; i >= 1; i--) {
    const a = pts[i - 1];
    const b = pts[i];
    if (
      a.lat !== undefined &&
      a.lon !== undefined &&
      b.lat !== undefined &&
      b.lon !== undefined &&
      (Math.abs(b.lat - a.lat) > 1e-6 || Math.abs(b.lon - a.lon) > 1e-6)
    ) {
      return computeBearingDeg(a.lat, a.lon, b.lat, b.lon);
    }
  }
  return fallback;
}

function computeSegmentDepartureHeading(pts: RoutePoint[], fallback: number): number {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (
      a.lat !== undefined &&
      a.lon !== undefined &&
      b.lat !== undefined &&
      b.lon !== undefined &&
      (Math.abs(b.lat - a.lat) > 1e-6 || Math.abs(b.lon - a.lon) > 1e-6)
    ) {
      return computeBearingDeg(a.lat, a.lon, b.lat, b.lon);
    }
  }
  return fallback;
}

/**
 * Pick the straightest continuing edge from `nodeId` (excluding `prevNodeId`) so Free Ride
 * routes can extend naturally without sudden U-turns unless at a true dead-end spur.
 */
function pickStraightestForwardNeighbor(
  nodeId: string,
  prevNodeId: string | null,
  incomingHeadingDeg: number,
): { edge: OpenMapEdge; reverse: boolean; toNodeId: string } | null {
  const all = getNeighborEdges(nodeId);
  const forward = prevNodeId ? all.filter((n) => n.toNodeId !== prevNodeId) : all;
  if (forward.length === 0) return null;
  let best = forward[0];
  let bestAbsRel = Infinity;
  for (const nb of forward) {
    const pts = getDirectedEdgePoints(nb.edge, nb.reverse);
    const dep = computeSegmentDepartureHeading(pts, incomingHeadingDeg);
    const absRel = Math.abs(((dep - incomingHeadingDeg + 540) % 360) - 180);
    if (absRel < bestAbsRel) {
      bestAbsRel = absRel;
      best = nb;
    }
  }
  return best;
}

/**
 * Build a Free Ride Open Map route starting at an offline Bandung Raya hub node.
 * Records every intermediate OSM Simpang 3 / Simpang 4 in `meta.pathNodes` so the rider
 * can freely turn onto ANY branching road along the entire Bandung map, not just at the end.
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
      // Extend 2 extra natural forward segments for open exploration without hitting an immediate endpoint
      let curId = firstNb.toNodeId;
      let prevId = startNode.id;
      let hdg = computeSegmentArrivalHeading(
        getDirectedEdgePoints(firstNb.edge, firstNb.reverse),
        0,
      );
      let totalM = firstNb.edge.distanceM;
      for (let hop = 0; hop < 3 && totalM < 3500; hop++) {
        const nextNb = pickStraightestForwardNeighbor(curId, prevId, hdg);
        if (!nextNb || nextNb.toNodeId === startNode.id) break;
        steps.push({
          edge: nextNb.edge,
          reverse: nextNb.reverse,
          fromNodeId: curId,
          toNodeId: nextNb.toNodeId,
        });
        totalM += nextNb.edge.distanceM;
        hdg = computeSegmentArrivalHeading(getDirectedEdgePoints(nextNb.edge, nextNb.reverse), hdg);
        prevId = curId;
        curId = nextNb.toNodeId;
      }
    }
  }

  const points: RoutePoint[] = [];
  const landmarks: RouteLandmark[] = [
    { name: startNode.name, distanceM: 0, lat: startNode.lat, lon: startNode.lon },
  ];
  const firstStepPts = steps[0] ? getDirectedEdgePoints(steps[0].edge, steps[0].reverse) : [];
  const startHeadingDeg = computeSegmentDepartureHeading(firstStepPts, 0);
  const pathNodes: RouteGraphNodeMarker[] = [
    {
      nodeId: startNode.id,
      prevNodeId: null,
      nextNodeId: steps[0]?.toNodeId ?? null,
      distanceM: 0,
      incomingHeadingDeg: startHeadingDeg,
      nodeName: startNode.name,
      isJunction: Boolean(startNode.isJunction),
    },
  ];

  let offsetM = 0;
  let lastHeadingDeg = startHeadingDeg;
  for (let sIdx = 0; sIdx < steps.length; sIdx++) {
    const step = steps[sIdx];
    const segPts = getDirectedEdgePoints(step.edge, step.reverse);
    for (let i = 0; i < segPts.length; i++) {
      if (points.length > 0 && i === 0) continue;
      points.push({
        ...segPts[i],
        distanceM: Math.round(offsetM + segPts[i].distanceM),
      });
    }
    offsetM += step.edge.distanceM;
    lastHeadingDeg = computeSegmentArrivalHeading(segPts, lastHeadingDeg);
    const endNode = nodeById.get(step.toNodeId);
    const isFinalStep = sIdx === steps.length - 1;
    const nextStep = !isFinalStep ? steps[sIdx + 1] : null;
    if (endNode) {
      pathNodes.push({
        nodeId: endNode.id,
        prevNodeId: step.fromNodeId,
        nextNodeId: nextStep?.toNodeId ?? null,
        distanceM: Math.round(offsetM),
        incomingHeadingDeg: lastHeadingDeg,
        nodeName: endNode.name,
        isJunction: Boolean(endNode.isJunction),
      });
      if (!endNode.isJunction || isFinalStep) {
        landmarks.push({
          name: endNode.name,
          distanceM: Math.round(offsetM),
          lat: endNode.lat,
          lon: endNode.lon,
        });
      }
    }
  }

  const lastStep = steps[steps.length - 1];
  const endName = lastStep ? (nodeById.get(lastStep.toNodeId)?.name ?? 'Open Map') : startNode.name;

  const route = buildRouteMetrics({
    id: `freeride-${Date.now()}`,
    name: `Free Ride: ${startNode.name} → ${endName}`,
    description:
      'Mode Free Ride Open Map (seluruh jaringan jalan Bandung terbuka — bebas belok di setiap simpang 3/4, U-Turn, atau klik tujuan baru).',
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
      pathNodes,
    },
  };
}

/**
 * Find the next live decision point (Start direction switch, intermediate Simpang 3/4,
 * or active endpoint) ahead of `currentDistanceM` along a Free Ride route.
 */
export function getUpcomingFreeRideJunction(
  meta: FreeRideSessionMeta | null,
  currentDistanceM: number,
  fallbackHeadingDeg = 0,
): UpcomingFreeRideJunction | null {
  if (!meta) return null;

  if (meta.pathNodes && meta.pathNodes.length > 0) {
    for (let i = 0; i < meta.pathNodes.length; i++) {
      const marker = meta.pathNodes[i];
      if (marker.distanceM < currentDistanceM - 15) continue;

      // At Start (0m), allow switching initial direction (including turning onto the road behind Start!)
      // while rider is still within the first 25m
      if (i === 0 && marker.distanceM <= 1) {
        if (currentDistanceM <= 25) {
          const allNbs = getNeighborEdges(marker.nodeId);
          if (allNbs.length >= 2) {
            const choices = getOutgoingJunctionChoices(
              marker.nodeId,
              null,
              marker.incomingHeadingDeg,
            ).map((c) => ({
              ...c,
              isPlanned: c.toNodeId === marker.nextNodeId,
            }));
            if (choices.length >= 2) {
              return {
                nodeId: marker.nodeId,
                nodeName: `Start: ${marker.nodeName}`,
                prevNodeId: null,
                distanceM: 0,
                remainingM: 0,
                isEndpoint: false,
                plannedToNodeId: marker.nextNodeId,
                choices,
              };
            }
          }
        }
        continue;
      }

      const isEndpoint = marker.nextNodeId === null;
      const forwardNbs = getNeighborEdges(marker.nodeId).filter(
        (n) => !marker.prevNodeId || n.toNodeId !== marker.prevNodeId,
      );

      // Present EVERY real Simpang 3/4 (forwardNbs >= 2) AND the final endpoint
      if (!isEndpoint && forwardNbs.length < 2) continue;

      const rawChoices = getOutgoingJunctionChoices(
        marker.nodeId,
        marker.prevNodeId,
        marker.incomingHeadingDeg,
      );
      if (rawChoices.length === 0) continue;

      const choices = rawChoices.map((c) => ({
        ...c,
        isPlanned: marker.nextNodeId !== null && c.toNodeId === marker.nextNodeId,
      }));

      return {
        nodeId: marker.nodeId,
        nodeName: marker.nodeName,
        prevNodeId: marker.prevNodeId,
        distanceM: marker.distanceM,
        remainingM: Math.max(0, Math.round(marker.distanceM - currentDistanceM)),
        isEndpoint,
        plannedToNodeId: marker.nextNodeId,
        choices,
      };
    }
  }

  // Fallback for legacy metadata without pathNodes
  if (!meta.currentEndNodeId) return null;
  const choices = getOutgoingJunctionChoices(
    meta.currentEndNodeId,
    meta.prevNodeId,
    fallbackHeadingDeg,
  );
  if (choices.length === 0) return null;
  const endNode = nodeById.get(meta.currentEndNodeId);
  return {
    nodeId: meta.currentEndNodeId,
    nodeName: endNode?.name ?? meta.activeSegmentName,
    prevNodeId: meta.prevNodeId,
    distanceM: Math.max(0, Math.round(currentDistanceM)),
    remainingM: 0,
    isEndpoint: true,
    plannedToNodeId: null,
    choices,
  };
}

/**
 * Seamlessly extend an active Free Ride route at a junction without resetting rider distance!
 * Supports both direct 1-hop junction neighbors and multi-hop forward corridors resolved
 * by `getOutgoingJunctionChoices`.
 */
export function appendJunctionToFreeRideRoute(
  currentRoute: Route,
  fromNodeId: string,
  toNodeId: string,
  prevNodeId?: string | null,
  prevPathNodes?: RouteGraphNodeMarker[],
): { route: Route; meta: FreeRideSessionMeta } {
  const direct = getNeighborEdges(fromNodeId).find((n) => n.toNodeId === toNodeId);
  let steps: Array<{ edge: OpenMapEdge; reverse: boolean; fromNodeId: string; toNodeId: string }> = [];

  if (direct) {
    steps = [{ edge: direct.edge, reverse: direct.reverse, fromNodeId, toNodeId }];
  } else {
    const avoidFirst = prevNodeId ?? inferBackwardsNeighborId(fromNodeId, currentRoute.points);
    steps = findShortestOfflinePath(fromNodeId, toNodeId, avoidFirst);
    if (steps.length === 0 && avoidFirst) {
      steps = findShortestOfflinePath(fromNodeId, toNodeId);
    }
  }

  if (steps.length === 0) {
    return {
      route: currentRoute,
      meta: {
        currentEndNodeId: fromNodeId,
        prevNodeId: prevNodeId ?? null,
        activeSegmentName: currentRoute.name,
        pathNodes: prevPathNodes,
      },
    };
  }

  let offsetM = currentRoute.totalDistanceM;
  const newPoints: RoutePoint[] = [...currentRoute.points];
  const landmarks: RouteLandmark[] = [...(currentRoute.landmarks ?? [])];
  const pathNodes: RouteGraphNodeMarker[] = prevPathNodes ? prevPathNodes.map((m) => ({ ...m })) : [];
  if (pathNodes.length > 0 && pathNodes[pathNodes.length - 1].nodeId === fromNodeId) {
    pathNodes[pathNodes.length - 1].nextNodeId = steps[0].toNodeId;
  }

  let lastHdg =
    pathNodes.length > 0
      ? pathNodes[pathNodes.length - 1].incomingHeadingDeg
      : computeSegmentArrivalHeading(currentRoute.points, 0);

  for (let sIdx = 0; sIdx < steps.length; sIdx++) {
    const step = steps[sIdx];
    const segPts = getDirectedEdgePoints(step.edge, step.reverse);
    for (let i = 1; i < segPts.length; i++) {
      newPoints.push({
        ...segPts[i],
        distanceM: Math.round(offsetM + segPts[i].distanceM),
      });
    }
    offsetM += step.edge.distanceM;
    lastHdg = computeSegmentArrivalHeading(segPts, lastHdg);
    const endNode = nodeById.get(step.toNodeId);
    const isFinalStep = sIdx === steps.length - 1;
    const nextStep = !isFinalStep ? steps[sIdx + 1] : null;
    if (endNode) {
      pathNodes.push({
        nodeId: endNode.id,
        prevNodeId: step.fromNodeId,
        nextNodeId: nextStep?.toNodeId ?? null,
        distanceM: Math.round(offsetM),
        incomingHeadingDeg: lastHdg,
        nodeName: endNode.name,
        isJunction: Boolean(endNode.isJunction),
      });
      if (!endNode.isJunction || isFinalStep) {
        landmarks.push({
          name: endNode.name,
          distanceM: Math.round(offsetM),
          lat: endNode.lat,
          lon: endNode.lon,
        });
      }
    }
  }

  const lastStep = steps[steps.length - 1];
  const toNode = nodeById.get(lastStep.toNodeId);

  const route = buildRouteMetrics({
    ...currentRoute,
    name: `Free Ride → ${toNode?.name ?? lastStep.edge.name}`,
    points: newPoints,
    landmarks,
  });

  return {
    route,
    meta: {
      currentEndNodeId: lastStep.toNodeId,
      prevNodeId: lastStep.fromNodeId,
      activeSegmentName: lastStep.edge.name,
      pathNodes,
    },
  };
}

/**
 * Seamlessly switch direction at Start (0m), splice onto a branching road at ANY upcoming
 * intermediate Simpang 3 / Simpang 4, OR extend at the active Free Ride endpoint!
 * Preserves `currentRoute.id` and ridden geometry so there is ZERO teleport or camera hitch.
 */
export function rerouteAtFreeRideJunction(
  currentRoute: Route,
  meta: FreeRideSessionMeta,
  junctionNodeId: string,
  junctionDistanceM: number,
  chosenToNodeId: string,
  currentRiderDistanceM = 0,
): { route: Route; meta: FreeRideSessionMeta } {
  // Case A: Switching initial direction right at Start (0m) before rolling out
  if (junctionDistanceM <= 1 && currentRiderDistanceM <= 25) {
    const startNode = nodeById.get(junctionNodeId);
    const direct = getNeighborEdges(junctionNodeId).find((n) => n.toNodeId === chosenToNodeId);
    if (startNode && direct) {
      const steps: Array<{ edge: OpenMapEdge; reverse: boolean; fromNodeId: string; toNodeId: string }> = [
        { edge: direct.edge, reverse: direct.reverse, fromNodeId: junctionNodeId, toNodeId: chosenToNodeId },
      ];
      let curId = chosenToNodeId;
      let prevId = junctionNodeId;
      let hdg = computeSegmentArrivalHeading(getDirectedEdgePoints(direct.edge, direct.reverse), 0);
      let totalM = direct.edge.distanceM;
      for (let hop = 0; hop < 3 && totalM < 3500; hop++) {
        const nextNb = pickStraightestForwardNeighbor(curId, prevId, hdg);
        if (!nextNb || nextNb.toNodeId === junctionNodeId) break;
        steps.push({
          edge: nextNb.edge,
          reverse: nextNb.reverse,
          fromNodeId: curId,
          toNodeId: nextNb.toNodeId,
        });
        totalM += nextNb.edge.distanceM;
        hdg = computeSegmentArrivalHeading(getDirectedEdgePoints(nextNb.edge, nextNb.reverse), hdg);
        prevId = curId;
        curId = nextNb.toNodeId;
      }

      const points: RoutePoint[] = [];
      const landmarks: RouteLandmark[] = [
        { name: startNode.name, distanceM: 0, lat: startNode.lat, lon: startNode.lon },
      ];
      const startHdg = computeSegmentDepartureHeading(
        getDirectedEdgePoints(steps[0].edge, steps[0].reverse),
        0,
      );
      const pathNodes: RouteGraphNodeMarker[] = [
        {
          nodeId: startNode.id,
          prevNodeId: null,
          nextNodeId: steps[0].toNodeId,
          distanceM: 0,
          incomingHeadingDeg: startHdg,
          nodeName: startNode.name,
          isJunction: Boolean(startNode.isJunction),
        },
      ];
      let offsetM = 0;
      let lastHdg = startHdg;
      for (let sIdx = 0; sIdx < steps.length; sIdx++) {
        const step = steps[sIdx];
        const segPts = getDirectedEdgePoints(step.edge, step.reverse);
        for (let i = 0; i < segPts.length; i++) {
          if (points.length > 0 && i === 0) continue;
          points.push({ ...segPts[i], distanceM: Math.round(offsetM + segPts[i].distanceM) });
        }
        offsetM += step.edge.distanceM;
        lastHdg = computeSegmentArrivalHeading(segPts, lastHdg);
        const endNode = nodeById.get(step.toNodeId);
        const isFinal = sIdx === steps.length - 1;
        if (endNode) {
          pathNodes.push({
            nodeId: endNode.id,
            prevNodeId: step.fromNodeId,
            nextNodeId: !isFinal ? steps[sIdx + 1].toNodeId : null,
            distanceM: Math.round(offsetM),
            incomingHeadingDeg: lastHdg,
            nodeName: endNode.name,
            isJunction: Boolean(endNode.isJunction),
          });
          if (!endNode.isJunction || isFinal) {
            landmarks.push({
              name: endNode.name,
              distanceM: Math.round(offsetM),
              lat: endNode.lat,
              lon: endNode.lon,
            });
          }
        }
      }
      const lastStep = steps[steps.length - 1];
      const chosenNode = nodeById.get(chosenToNodeId);
      const route = buildRouteMetrics({
        ...currentRoute,
        name: `Free Ride: ${startNode.name} → ${chosenNode?.name ?? lastStep.edge.name}`,
        points,
        landmarks,
      });
      return {
        route,
        meta: {
          currentEndNodeId: lastStep.toNodeId,
          prevNodeId: lastStep.fromNodeId,
          activeSegmentName: steps[0].edge.name,
          pathNodes,
        },
      };
    }
  }

  // Case B: Approaching the endpoint -> normal extension preserving pathNodes
  if (junctionDistanceM >= currentRoute.totalDistanceM - 15) {
    return appendJunctionToFreeRideRoute(
      currentRoute,
      junctionNodeId,
      chosenToNodeId,
      meta.prevNodeId,
      meta.pathNodes,
    );
  }

  // Case C: Splicing onto a new branch at an upcoming intermediate Simpang 3 / Simpang 4
  const pathNodes = meta.pathNodes ?? [];
  const markerIdx = pathNodes.findIndex(
    (m) => m.nodeId === junctionNodeId && Math.abs(m.distanceM - junctionDistanceM) <= 30,
  );
  if (markerIdx === -1) {
    return appendJunctionToFreeRideRoute(
      currentRoute,
      junctionNodeId,
      chosenToNodeId,
      meta.prevNodeId,
      meta.pathNodes,
    );
  }

  const marker = pathNodes[markerIdx];
  if (marker.nextNodeId === chosenToNodeId) {
    return { route: currentRoute, meta };
  }

  // Keep exact prefix geometry up to junctionDistanceM (zero discontinuity for the moving rider!)
  const prefixPoints = currentRoute.points
    .filter((p) => p.distanceM <= marker.distanceM + 2)
    .map((p) => ({ ...p }));
  if (prefixPoints.length === 0) {
    return { route: currentRoute, meta };
  }
  const actualJunctionDist = prefixPoints[prefixPoints.length - 1].distanceM;
  const prefixLandmarks = (currentRoute.landmarks ?? []).filter(
    (l) => l.distanceM <= actualJunctionDist + 2,
  );
  const prefixPathNodes = pathNodes.slice(0, markerIdx + 1).map((m) => ({ ...m }));
  prefixPathNodes[prefixPathNodes.length - 1].distanceM = actualJunctionDist;

  const trimmedRoute = buildRouteMetrics({
    ...currentRoute,
    points: prefixPoints,
    landmarks: prefixLandmarks,
  });

  // Append the chosen branch + 1 smooth lookahead segment so road continues cleanly past the turn
  let res = appendJunctionToFreeRideRoute(
    trimmedRoute,
    junctionNodeId,
    chosenToNodeId,
    marker.prevNodeId,
    prefixPathNodes,
  );
  if (res.meta.currentEndNodeId && res.route.totalDistanceM - actualJunctionDist < 1200) {
    const endHdg =
      res.meta.pathNodes?.[res.meta.pathNodes.length - 1]?.incomingHeadingDeg ??
      marker.incomingHeadingDeg;
    const extraNb = pickStraightestForwardNeighbor(
      res.meta.currentEndNodeId,
      res.meta.prevNodeId,
      endHdg,
    );
    if (extraNb && extraNb.toNodeId !== junctionNodeId) {
      res = appendJunctionToFreeRideRoute(
        res.route,
        res.meta.currentEndNodeId,
        extraNb.toNodeId,
        res.meta.prevNodeId,
        res.meta.pathNodes,
      );
    }
  }
  return res;
}

/**
 * Auto-extend an active Free Ride route before reaching its current endpoint so the rider
 * can cruise endlessly across the entire 326.6 km Bandung Raya network (or smoothly Auto U-Turn
 * when reaching a true mountain dead-end like Kawah Ratu Tangkuban Perahu).
 */
export function autoContinueFreeRideRoute(
  currentRoute: Route,
  meta: FreeRideSessionMeta,
  currentDistanceM: number,
): { route: Route; meta: FreeRideSessionMeta; action: 'none' | 'extended' | 'uturn' } {
  const remainingM = currentRoute.totalDistanceM - currentDistanceM;
  if (remainingM > 180) {
    return { route: currentRoute, meta, action: 'none' };
  }

  if (meta.currentEndNodeId) {
    const endHdg =
      meta.pathNodes?.[meta.pathNodes.length - 1]?.incomingHeadingDeg ??
      computeSegmentArrivalHeading(currentRoute.points, 0);
    const nextNb = pickStraightestForwardNeighbor(meta.currentEndNodeId, meta.prevNodeId, endHdg);
    if (nextNb) {
      const extended = appendJunctionToFreeRideRoute(
        currentRoute,
        meta.currentEndNodeId,
        nextNb.toNodeId,
        meta.prevNodeId,
        meta.pathNodes,
      );
      return { ...extended, action: 'extended' };
    }
  }

  // True dead-end spur (e.g. Kawah Ratu) — auto U-Turn smoothly when reaching the summit
  if (remainingM <= 25 && currentDistanceM >= 25) {
    const reversed = performUTurnOnRoute(currentRoute, currentDistanceM, meta);
    return {
      route: reversed,
      meta: reversed._uturnMeta ?? {
        currentEndNodeId: null,
        prevNodeId: null,
        activeSegmentName: 'U-Turn Return',
      },
      action: 'uturn',
    };
  }

  return { route: currentRoute, meta, action: 'none' };
}

/**
 * U-Turn (180° reverse) at the cyclist's exact current distance:
 * - If right near Start (< 25m) on a Bandung OSM Free Ride route that has a connected road
 *   behind the start node (e.g. RSHS -> Jalan Pasteur/Wiranatakusumah), turns directly onto that road!
 * - Otherwise keeps already-ridden history points up to currentDistanceM and appends the exact road back in reverse.
 */
export function performUTurnOnRoute(
  currentRoute: Route,
  currentDistanceM: number,
  meta?: FreeRideSessionMeta | null,
): Route & { _uturnMeta?: FreeRideSessionMeta } {
  const pts = currentRoute.points;
  if (pts.length < 2) return currentRoute;

  // Smart Start-Line U-Turn onto the connected Bandung OSM road behind the start node
  if (currentDistanceM < 25 && meta?.pathNodes && meta.pathNodes.length > 0) {
    const startMarker = meta.pathNodes[0];
    const backNb = getNeighborEdges(startMarker.nodeId).find(
      (n) => n.toNodeId !== startMarker.nextNodeId,
    );
    if (backNb) {
      const switched = rerouteAtFreeRideJunction(
        currentRoute,
        meta,
        startMarker.nodeId,
        0,
        backNb.toNodeId,
        currentDistanceM,
      );
      return Object.assign(switched.route, { _uturnMeta: switched.meta });
    }
  }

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

  // Rebuild reversed pathNodes so Free Ride junctions remain live on the return journey!
  let returnMeta: FreeRideSessionMeta | undefined;
  if (meta?.pathNodes && meta.pathNodes.length >= 2) {
    const passed = meta.pathNodes.filter((m) => m.distanceM < clampDist - 5);
    if (passed.length > 0) {
      const reversedNodes: RouteGraphNodeMarker[] = [];
      for (let i = passed.length - 1; i >= 0; i--) {
        const orig = passed[i];
        const mirroredDist = Math.round(clampDist + (clampDist - orig.distanceM));
        const prevRev = i < passed.length - 1 ? passed[i + 1].nodeId : meta.pathNodes[passed.length]?.nodeId ?? null;
        const nextRev = i > 0 ? passed[i - 1].nodeId : null;
        reversedNodes.push({
          nodeId: orig.nodeId,
          prevNodeId: prevRev,
          nextNodeId: nextRev,
          distanceM: mirroredDist,
          incomingHeadingDeg: (orig.incomingHeadingDeg + 180) % 360,
          nodeName: orig.nodeName,
          isJunction: orig.isJunction,
        });
      }
      const finalNode = reversedNodes[reversedNodes.length - 1];
      returnMeta = {
        currentEndNodeId: finalNode.nodeId,
        prevNodeId: finalNode.prevNodeId,
        activeSegmentName: `U-Turn → ${finalNode.nodeName}`,
        pathNodes: reversedNodes,
      };
    }
  }

  const built = buildRouteMetrics({
    ...currentRoute,
    name: `${currentRoute.name.replace(' (U-Turn)', '')} (U-Turn)`,
    loopable: false,
    points: prefix,
    landmarks,
  });
  return returnMeta ? Object.assign(built, { _uturnMeta: returnMeta }) : built;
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
