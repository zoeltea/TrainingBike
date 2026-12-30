import * as THREE from 'three';
import type { Route } from '../../types/cycling';
import {
  BANDUNG_JUNCTION_NODES,
  BANDUNG_OPEN_EDGES,
  BANDUNG_OPEN_NODES,
  type BandungRegion,
} from '../routes/bandungNetworkData';
import type { RoadFrame3D } from './kinematics';
import { BANDUNG_WORLD_ORIGIN, gpsToWorld3D, isGpsInBandungRaya } from './worldOrigin';

export interface BandungOpenWorld3D {
  group: THREE.Group;
  edgeCount: number;
  junctionApronCount: number;
  /** Returns false if (x, z) falls within minClearanceM of ANY Bandung OSM road centerline */
  isClearOfNetworkRoads: (x: number, z: number, minClearanceM: number) => boolean;
  /**
   * Returns [0..1] scale factor for left/right roadside barriers (guardrail, cliff, inner bank):
   * 0 = fully open intersection mouth where a side/connecting road meets the active route,
   * 1 = normal continuous hillside & guardrail.
   */
  getSideOpeningFactor: (
    x: number,
    z: number,
    rightX: number,
    rightZ: number,
    tangentX: number,
    tangentZ: number,
    side: -1 | 1,
    distM: number,
    totalDistanceM: number,
  ) => number;
  /**
   * Smoothly depresses any active-route hillside/bank vertex (px, py, pz) that passes over
   * or right beside a branching Bandung network road so hills NEVER bury or wall off side streets!
   */
  carveTerrainAroundNetworkRoads: (px: number, pz: number, py: number) => number;
  /** Returns nearest non-active Bandung network road elevation Y within radiusM, or null if clear */
  getNearestNetworkRoadY: (px: number, pz: number, radiusM: number) => number | null;
  dispose: () => void;
}

interface ActiveCellSample {
  x: number;
  z: number;
  tx: number;
  tz: number;
  dist: number;
}

interface NetworkSegItem {
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
  edgeId: string;
}

export function isRouteInBandungRaya(route: Route): boolean {
  const first = route.points.find((p) => p.lat !== undefined && p.lon !== undefined);
  if (!first || first.lat === undefined || first.lon === undefined) return false;
  return isGpsInBandungRaya(first.lat, first.lon);
}

function hermite1D(p0: number, p1: number, t0: number, t1: number, u: number): number {
  const u2 = u * u;
  const u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * t0 + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * t1;
}

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Build the ENTIRE 326.6 km Bandung Raya OpenStreetMap road network in the exact
 * same 3D metric coordinate space as the active route so:
 * - Looking behind Start (e.g. RSHS -> Jalan Pasteur/Cihampelas) shows the real continuing road.
 * - Looking ahead past Finish (e.g. Alun-Alun Lembang -> Cikole/Maribaya) shows the real continuing road.
 * - Every real OSM Simpang 3 & Simpang 4 displays its physical branching roads & paved junction apron.
 * - Zero Z-fighting along the active route via geometric overlap exclusion + polygonOffset.
 * - Partitioned by Bandung region (5 draw calls total) for automatic Three.js frustum culling.
 */
export function buildBandungOpenWorldNetwork3D(
  route: Route,
  activeGeoSamples: Array<{ dist: number; frame: RoadFrame3D }>,
  asphaltTextures: {
    map: THREE.CanvasTexture;
    bumpMap: THREE.CanvasTexture;
    roughnessMap: THREE.CanvasTexture;
  },
  elevationExaggeration = 1.25,
): BandungOpenWorld3D | null {
  if (!isRouteInBandungRaya(route)) return null;
  const anchor = route.points[0];
  if (!anchor || anchor.lat === undefined || anchor.lon === undefined) return null;

  const project3D = (lat: number, lon: number, eleM: number) =>
    gpsToWorld3D(lat, lon, eleM, {
      ...BANDUNG_WORLD_ORIGIN,
      eleScale: elevationExaggeration,
    });

  // 1. Spatial hash of the active route centerline for fast overlap deduplication
  const activeCellSize = 20;
  const activeGrid = new Map<string, ActiveCellSample[]>();
  const keyOf = (cx: number, cz: number) => `${cx},${cz}`;

  for (let i = 0; i < activeGeoSamples.length; i++) {
    const { dist, frame } = activeGeoSamples[i];
    const tLen = Math.hypot(frame.tangent.x, frame.tangent.z) || 1;
    const item: ActiveCellSample = {
      x: frame.position.x,
      z: frame.position.z,
      tx: frame.tangent.x / tLen,
      tz: frame.tangent.z / tLen,
      dist,
    };
    const cx = Math.floor(item.x / activeCellSize);
    const cz = Math.floor(item.z / activeCellSize);
    const k = keyOf(cx, cz);
    let list = activeGrid.get(k);
    if (!list) {
      list = [];
      activeGrid.set(k, list);
    }
    list.push(item);
  }

  const totalActiveDist =
    activeGeoSamples.length > 0 ? activeGeoSamples[activeGeoSamples.length - 1].dist : 0;

  /**
   * True when a network road segment overlaps and runs parallel to the active route ribbon
   * (meaning the primary high-detail roadMesh already renders this exact stretch).
   * Explicitly preserves any connecting road immediately behind Start (dist === 0)
   * or ahead of Finish (dist === totalActiveDist) so zero gap ever opens at endpoints.
   */
  const isCoveredByActiveRoad = (x: number, z: number, tx: number, tz: number): boolean => {
    const cx = Math.floor(x / activeCellSize);
    const cz = Math.floor(z / activeCellSize);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const bucket = activeGrid.get(keyOf(cx + dx, cz + dz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const s = bucket[i];
          const vx = x - s.x;
          const vz = z - s.z;
          if (vx * vx + vz * vz < 22) {
            const along = vx * s.tx + vz * s.tz;
            if (s.dist <= 0.1 && along < -0.4) continue;
            if (s.dist >= totalActiveDist - 0.1 && along > 0.4) continue;
            const align = Math.abs(s.tx * tx + s.tz * tz);
            if (align > 0.88) return true;
          }
        }
      }
    }
    return false;
  };

  /** Pure radial distance check (ignoring angle) so side-road verges NEVER overlap active asphalt */
  const isNearActiveRoad = (x: number, z: number, radiusM: number): boolean => {
    const rSq = radiusM * radiusM;
    const cx = Math.floor(x / activeCellSize);
    const cz = Math.floor(z / activeCellSize);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const bucket = activeGrid.get(keyOf(cx + dx, cz + dz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const s = bucket[i];
          const vx = x - s.x;
          const vz = z - s.z;
          if (vx * vx + vz * vz < rSq) return true;
        }
      }
    }
    return false;
  };

  // Node lookup & degree count (for intersection aprons & region bucketing)
  const allNodes = [...BANDUNG_OPEN_NODES, ...BANDUNG_JUNCTION_NODES];
  const nodeById = new Map(allNodes.map((n) => [n.id, n]));
  const nodeDegree = new Map<string, number>();
  const nodeElevations = new Map<string, number>();

  for (const edge of BANDUNG_OPEN_EDGES) {
    nodeDegree.set(edge.fromId, (nodeDegree.get(edge.fromId) ?? 0) + 1);
    nodeDegree.set(edge.toId, (nodeDegree.get(edge.toId) ?? 0) + 1);
    if (edge.points.length > 0) {
      if (!nodeElevations.has(edge.fromId)) {
        nodeElevations.set(edge.fromId, edge.points[0].elevationM);
      }
      if (!nodeElevations.has(edge.toId)) {
        nodeElevations.set(edge.toId, edge.points[edge.points.length - 1].elevationM);
      }
    }
  }

  // Spatial hash of all Simpang 3 / Simpang 4 intersection centers so road verges stop cleanly outside junctions
  const juncGrid = new Map<string, Array<{ x: number; z: number }>>();
  for (const node of allNodes) {
    if ((nodeDegree.get(node.id) ?? 0) < 3) continue;
    const ele = nodeElevations.get(node.id);
    if (ele === undefined) continue;
    const p = project3D(node.lat, node.lon, ele);
    const k = keyOf(Math.floor(p.x / 24), Math.floor(p.z / 24));
    let list = juncGrid.get(k);
    if (!list) {
      list = [];
      juncGrid.set(k, list);
    }
    list.push({ x: p.x, z: p.z });
  }
  const isNearJunctionCenter = (x: number, z: number, radiusM: number): boolean => {
    const rSq = radiusM * radiusM;
    const cx = Math.floor(x / 24);
    const cz = Math.floor(z / 24);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const bucket = juncGrid.get(keyOf(cx + dx, cz + dz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const vx = x - bucket[i].x;
          const vz = z - bucket[i].z;
          if (vx * vx + vz * vz < rSq) return true;
        }
      }
    }
    return false;
  };

  // 2. Spatial hash for ALL non-active network road segments (used for prop clearance & junction openings!)
  const netCellSize = 24;
  const netGrid = new Map<string, NetworkSegItem[]>();
  const pushNetCell = (item: NetworkSegItem) => {
    const cx = Math.floor(item.x / netCellSize);
    const cz = Math.floor(item.z / netCellSize);
    const k = keyOf(cx, cz);
    let list = netGrid.get(k);
    if (!list) {
      list = [];
      netGrid.set(k, list);
    }
    list.push(item);
  };

  // 3. Per-region geometry accumulators (5 Bandung regions -> 5 frustum-culled asphalt + 5 verge meshes)
  interface RegionBuffers {
    roadPos: number[];
    roadNorm: number[];
    roadUv: number[];
    roadIdx: number[];
    vergePos: number[];
    vergeCol: number[];
    vergeIdx: number[];
  }
  const regions: BandungRegion[] = ['utara', 'pusat', 'timur', 'selatan', 'barat'];
  const regionBufs = new Map<BandungRegion, RegionBuffers>(
    regions.map((r) => [
      r,
      {
        roadPos: [],
        roadNorm: [],
        roadUv: [],
        roadIdx: [],
        vergePos: [],
        vergeCol: [],
        vergeIdx: [],
      },
    ]),
  );

  const roadHalfW = 3.85;
  const vergeOuterW = 7.4;
  const roadYOffset = -0.014;
  const vergeYOuter = -0.52;
  const innerGrassCol = new THREE.Color(0x527a38);
  const outerGrassCol = new THREE.Color(0x456b32);

  // Build ultra-smooth Arc-Length Hermite ribbons (<= 9m curve resolution!) for ALL 159 Bandung OSM roads
  for (const edge of BANDUNG_OPEN_EDGES) {
    const rawPts = edge.points.filter((p) => p.lat !== undefined && p.lon !== undefined);
    if (rawPts.length < 2) continue;

    const fromRegion = nodeById.get(edge.fromId)?.region ?? 'pusat';
    const buf = regionBufs.get(fromRegion)!;

    const pts3 = rawPts.map((p) => ({
      ...project3D(p.lat!, p.lon!, p.elevationM),
      dist: p.distanceM,
    }));

    // Densify curve with Arc-Length Cubic Hermite (<= 9m step -> silky-smooth bends & climbs on EVERY road!)
    const dense: Array<{ x: number; y: number; z: number; dist: number }> = [];
    for (let i = 0; i < pts3.length - 1; i++) {
      const pm1 = pts3[Math.max(0, i - 1)];
      const p0 = pts3[i];
      const p1 = pts3[i + 1];
      const p2 = pts3[Math.min(pts3.length - 1, i + 2)];
      const h = Math.max(0.01, Math.hypot(p1.x - p0.x, p1.z - p0.z));
      const hPrev = Math.hypot(p0.x - pm1.x, p0.z - pm1.z);
      const hNext = Math.hypot(p2.x - p1.x, p2.z - p1.z);

      const vCur = { x: (p1.x - p0.x) / h, y: (p1.y - p0.y) / h, z: (p1.z - p0.z) / h };
      const vPrev =
        hPrev > 0.01
          ? { x: (p0.x - pm1.x) / hPrev, y: (p0.y - pm1.y) / hPrev, z: (p0.z - pm1.z) / hPrev }
          : vCur;
      const vNext =
        hNext > 0.01
          ? { x: (p2.x - p1.x) / hNext, y: (p2.y - p1.y) / hNext, z: (p2.z - p1.z) / hNext }
          : vCur;

      const blend = (a: typeof vCur, b: typeof vCur) => {
        const la = Math.hypot(a.x, a.z);
        const lb = Math.hypot(b.x, b.z);
        if (la < 1e-4 || lb < 1e-4) return vCur;
        if ((a.x * b.x + a.z * b.z) / (la * lb) < -0.5) return vCur;
        return { x: 0.5 * (a.x + b.x), y: 0.5 * (a.y + b.y), z: 0.5 * (a.z + b.z) };
      };
      const m0 = blend(vPrev, vCur);
      const m1 = blend(vCur, vNext);

      const steps = Math.max(1, Math.min(14, Math.ceil(h / 9)));
      for (let s = 0; s < steps; s++) {
        const u = s / steps;
        dense.push({
          x: hermite1D(p0.x, p1.x, m0.x * h, m1.x * h, u),
          y: hermite1D(p0.y, p1.y, m0.y * h, m1.y * h, u),
          z: hermite1D(p0.z, p1.z, m0.z * h, m1.z * h, u),
          dist: p0.dist + (p1.dist - p0.dist) * u,
        });
      }
    }
    dense.push(pts3[pts3.length - 1]);

    // Compute per-station horizontal right vector, 3D slope tangent & smooth surface normal
    const n = dense.length;
    const tangents: Array<{
      tx: number;
      tz: number;
      rx: number;
      rz: number;
      nx: number;
      ny: number;
      nz: number;
    }> = new Array(n);
    for (let i = 0; i < n; i++) {
      const a = dense[Math.max(0, i - 1)];
      const b = dense[Math.min(n - 1, i + 1)];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      const len2 = Math.hypot(dx, dz) || 1;
      const tx = dx / len2;
      const tz = dz / len2;
      const rx = -tz;
      const rz = tx;
      // Smooth road normal = normalize(right x 3D-tangent)
      const len3 = Math.hypot(dx, dy, dz) || 1;
      const t3x = dx / len3;
      const t3y = dy / len3;
      const t3z = dz / len3;
      const nx = -rz * t3y;
      const ny = rz * t3x - rx * t3z;
      const nz = rx * t3y;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      tangents[i] = { tx, tz, rx, rz, nx: nx / nLen, ny: ny / nLen, nz: nz / nLen };
    }

    // Emit only quads NOT already covered by the primary active roadMesh
    for (let i = 0; i < n - 1; i++) {
      const a = dense[i];
      const b = dense[i + 1];
      const segDx = b.x - a.x;
      const segDz = b.z - a.z;
      const segLen = Math.hypot(segDx, segDz);
      if (segLen < 0.2) continue;
      const stx = segDx / segLen;
      const stz = segDz / segLen;
      const mx = (a.x + b.x) * 0.5;
      const my = (a.y + b.y) * 0.5;
      const mz = (a.z + b.z) * 0.5;

      if (isCoveredByActiveRoad(mx, mz, stx, stz)) {
        continue;
      }

      // Register endpoints + midpoint (<= 5m spacing) in non-active network spatial hash
      pushNetCell({ x: a.x, y: a.y, z: a.z, tx: stx, tz: stz, edgeId: edge.id });
      pushNetCell({ x: mx, y: my, z: mz, tx: stx, tz: stz, edgeId: edge.id });
      if (i === n - 2) {
        pushNetCell({ x: b.x, y: b.y, z: b.z, tx: stx, tz: stz, edgeId: edge.id });
      }

      const ta = tangents[i];
      const tb = tangents[i + 1];
      const v0 = buf.roadPos.length / 3;
      const uvA = a.dist / 15.5;
      const uvB = b.dist / 15.5;

      // Smooth slope-normal asphalt quad (4 vertices)
      buf.roadPos.push(
        a.x - ta.rx * roadHalfW, a.y + roadYOffset, a.z - ta.rz * roadHalfW,
        a.x + ta.rx * roadHalfW, a.y + roadYOffset, a.z + ta.rz * roadHalfW,
        b.x - tb.rx * roadHalfW, b.y + roadYOffset, b.z - tb.rz * roadHalfW,
        b.x + tb.rx * roadHalfW, b.y + roadYOffset, b.z + tb.rz * roadHalfW,
      );
      buf.roadNorm.push(
        ta.nx, ta.ny, ta.nz,
        ta.nx, ta.ny, ta.nz,
        tb.nx, tb.ny, tb.nz,
        tb.nx, tb.ny, tb.nz,
      );
      buf.roadUv.push(0, uvA, 1, uvA, 0, uvB, 1, uvB);
      buf.roadIdx.push(v0, v0 + 1, v0 + 2, v0 + 1, v0 + 3, v0 + 2);

      // Gentle grassy roadbed shoulders — STRICTLY skipped whenever ANY corner/edge touches
      // the active road corridor or any Simpang 3/4 junction so grass strips NEVER cross asphalt!
      const nearJunction =
        isNearJunctionCenter(mx, mz, 16.0) ||
        isNearJunctionCenter(a.x, a.z, 13.0) ||
        isNearJunctionCenter(b.x, b.z, 13.0);
      const lOutAx = a.x - ta.rx * vergeOuterW;
      const lOutAz = a.z - ta.rz * vergeOuterW;
      const lOutBx = b.x - tb.rx * vergeOuterW;
      const lOutBz = b.z - tb.rz * vergeOuterW;
      const lMidX = mx - ta.rx * (roadHalfW + 3.2);
      const lMidZ = mz - ta.rz * (roadHalfW + 3.2);

      const rOutAx = a.x + ta.rx * vergeOuterW;
      const rOutAz = a.z + ta.rz * vergeOuterW;
      const rOutBx = b.x + tb.rx * vergeOuterW;
      const rOutBz = b.z + tb.rz * vergeOuterW;
      const rMidX = mx + ta.rx * (roadHalfW + 3.2);
      const rMidZ = mz + ta.rz * (roadHalfW + 3.2);

      const skipLeftVerge =
        nearJunction ||
        isNearActiveRoad(mx, mz, 12.5) ||
        isNearActiveRoad(lMidX, lMidZ, 9.0) ||
        isNearActiveRoad(lOutAx, lOutAz, 6.8) ||
        isNearActiveRoad(lOutBx, lOutBz, 6.8);
      const skipRightVerge =
        nearJunction ||
        isNearActiveRoad(mx, mz, 12.5) ||
        isNearActiveRoad(rMidX, rMidZ, 9.0) ||
        isNearActiveRoad(rOutAx, rOutAz, 6.8) ||
        isNearActiveRoad(rOutBx, rOutBz, 6.8);

      if (!skipLeftVerge) {
        const lv = buf.vergePos.length / 3;
        buf.vergePos.push(
          a.x - ta.rx * vergeOuterW, a.y + vergeYOuter, a.z - ta.rz * vergeOuterW,
          a.x - ta.rx * (roadHalfW - 0.1), a.y + roadYOffset - 0.04, a.z - ta.rz * (roadHalfW - 0.1),
          b.x - tb.rx * vergeOuterW, b.y + vergeYOuter, b.z - tb.rz * vergeOuterW,
          b.x - tb.rx * (roadHalfW - 0.1), b.y + roadYOffset - 0.04, b.z - tb.rz * (roadHalfW - 0.1),
        );
        buf.vergeCol.push(
          outerGrassCol.r, outerGrassCol.g, outerGrassCol.b,
          innerGrassCol.r, innerGrassCol.g, innerGrassCol.b,
          outerGrassCol.r, outerGrassCol.g, outerGrassCol.b,
          innerGrassCol.r, innerGrassCol.g, innerGrassCol.b,
        );
        buf.vergeIdx.push(lv, lv + 1, lv + 2, lv + 1, lv + 3, lv + 2);
      }

      if (!skipRightVerge) {
        const rv = buf.vergePos.length / 3;
        buf.vergePos.push(
          a.x + ta.rx * (roadHalfW - 0.1), a.y + roadYOffset - 0.04, a.z + ta.rz * (roadHalfW - 0.1),
          a.x + ta.rx * vergeOuterW, a.y + vergeYOuter, a.z + ta.rz * vergeOuterW,
          b.x + tb.rx * (roadHalfW - 0.1), b.y + roadYOffset - 0.04, b.z + tb.rz * (roadHalfW - 0.1),
          b.x + tb.rx * vergeOuterW, b.y + vergeYOuter, b.z + tb.rz * vergeOuterW,
        );
        buf.vergeCol.push(
          innerGrassCol.r, innerGrassCol.g, innerGrassCol.b,
          outerGrassCol.r, outerGrassCol.g, outerGrassCol.b,
          innerGrassCol.r, innerGrassCol.g, innerGrassCol.b,
          outerGrassCol.r, outerGrassCol.g, outerGrassCol.b,
        );
        buf.vergeIdx.push(rv, rv + 1, rv + 2, rv + 1, rv + 3, rv + 2);
      }
    }
  }

  const group = new THREE.Group();
  group.name = 'BandungOpenWorldNetwork3D';
  const disposables: Array<{ dispose: () => void }> = [];

  // Shared weathered mountain asphalt material for all open-world network roads
  const netRoadMat = new THREE.MeshStandardMaterial({
    map: asphaltTextures.map,
    bumpMap: asphaltTextures.bumpMap,
    bumpScale: 0.03,
    roughnessMap: asphaltTextures.roughnessMap,
    roughness: 0.92,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  });
  const vergeMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    polygonOffset: true,
    polygonOffsetFactor: 3,
    polygonOffsetUnits: 3,
  });
  disposables.push(netRoadMat, vergeMat);

  for (const reg of regions) {
    const buf = regionBufs.get(reg)!;
    if (buf.roadPos.length > 0) {
      const rGeo = new THREE.BufferGeometry();
      rGeo.setAttribute('position', new THREE.Float32BufferAttribute(buf.roadPos, 3));
      rGeo.setAttribute('normal', new THREE.Float32BufferAttribute(buf.roadNorm, 3));
      rGeo.setAttribute('uv', new THREE.Float32BufferAttribute(buf.roadUv, 2));
      rGeo.setIndex(buf.roadIdx);
      rGeo.computeBoundingSphere();
      const rMesh = new THREE.Mesh(rGeo, netRoadMat);
      rMesh.receiveShadow = true;
      rMesh.name = `BandungRoads_${reg}`;
      group.add(rMesh);
      disposables.push(rGeo);
    }

    if (buf.vergePos.length > 0) {
      const vGeo = new THREE.BufferGeometry();
      vGeo.setAttribute('position', new THREE.Float32BufferAttribute(buf.vergePos, 3));
      vGeo.setAttribute('color', new THREE.Float32BufferAttribute(buf.vergeCol, 3));
      vGeo.setIndex(buf.vergeIdx);
      vGeo.computeVertexNormals();
      vGeo.computeBoundingSphere();
      const vMesh = new THREE.Mesh(vGeo, vergeMat);
      vMesh.receiveShadow = true;
      vMesh.name = `BandungRoadVerge_${reg}`;
      group.add(vMesh);
      disposables.push(vGeo);
    }
  }

  // 4. Paved Circular Intersection Aprons at every real OSM Simpang 3 / Simpang 4
  const apronMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  for (const node of allNodes) {
    const deg = nodeDegree.get(node.id) ?? 0;
    if (deg < 3) continue;
    const ele = nodeElevations.get(node.id);
    if (ele === undefined) continue;
    const p = project3D(node.lat, node.lon, ele);
    const radiusScale = deg >= 4 ? 1.2 : 1.0;
    dummy.position.set(p.x, p.y - 0.012, p.z);
    dummy.rotation.set(-Math.PI / 2, 0, 0);
    dummy.scale.set(radiusScale, radiusScale, 1);
    dummy.updateMatrix();
    apronMatrices.push(dummy.matrix.clone());
  }

  if (apronMatrices.length > 0) {
    const apronGeo = new THREE.CircleGeometry(5.3, 28);
    const apronMat = new THREE.MeshStandardMaterial({
      color: 0x5c626c,
      roughness: 0.9,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const apronInst = new THREE.InstancedMesh(apronGeo, apronMat, apronMatrices.length);
    apronMatrices.forEach((m, i) => apronInst.setMatrixAt(i, m));
    apronInst.instanceMatrix.needsUpdate = true;
    apronInst.receiveShadow = true;
    apronInst.frustumCulled = false;
    apronInst.name = 'BandungJunctionAprons';
    group.add(apronInst);
    disposables.push(apronGeo, apronMat);
  }

  // 5. Spatial clearance & junction opening queries
  const isClearOfNetworkRoads = (x: number, z: number, minClearanceM: number): boolean => {
    const minSq = minClearanceM * minClearanceM;
    const cx = Math.floor(x / netCellSize);
    const cz = Math.floor(z / netCellSize);
    const span = Math.max(1, Math.ceil((minClearanceM + 10) / netCellSize));
    for (let dx = -span; dx <= span; dx++) {
      for (let dz = -span; dz <= span; dz++) {
        const bucket = netGrid.get(keyOf(cx + dx, cz + dz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const item = bucket[i];
          const ddx = item.x - x;
          const ddz = item.z - z;
          if (ddx * ddx + ddz * ddz < minSq) return false;
        }
      }
    }
    return true;
  };

  const getSideOpeningFactor = (
    x: number,
    z: number,
    rightX: number,
    rightZ: number,
    tangentX: number,
    tangentZ: number,
    side: -1 | 1,
    _distM: number,
    _totalDistanceM: number,
  ): number => {
    // Open roadside barriers (guardrail / rock cliff / steep bank) cleanly whenever
    // a branching Bandung OSM road enters from `side` at an intersection angle.
    const cx = Math.floor(x / netCellSize);
    const cz = Math.floor(z / netCellSize);
    let minFactor = 1.0;

    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const bucket = netGrid.get(keyOf(cx + dx, cz + dz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const item = bucket[i];
          const vx = item.x - x;
          const vz = item.z - z;
          const along = vx * tangentX + vz * tangentZ;
          if (Math.abs(along) > 22) continue;

          const lat = (vx * rightX + vz * rightZ) * side;
          const align = Math.abs(item.tx * tangentX + item.tz * tangentZ);
          // True intersecting side street (lat on this side & angled away, or very close side spur)
          if (lat >= 0.2 && lat <= 24 && (align < 0.88 || lat < 11)) {
            const d = Math.hypot(along, Math.max(0, lat - 4.5));
            if (d < 21) {
              const f = smoothstep01(8.5, 20.5, d);
              if (f < minFactor) minFactor = f;
            }
          }
        }
      }
    }

    return minFactor;
  };

  const getNearestNetworkRoadY = (px: number, pz: number, radiusM: number): number | null => {
    const cx = Math.floor(px / netCellSize);
    const cz = Math.floor(pz / netCellSize);
    const span = Math.max(1, Math.ceil(radiusM / netCellSize));
    let nearestDistSq = radiusM * radiusM;
    let nearestY: number | null = null;

    for (let dx = -span; dx <= span; dx++) {
      for (let dz = -span; dz <= span; dz++) {
        const bucket = netGrid.get(keyOf(cx + dx, cz + dz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const item = bucket[i];
          const vx = item.x - px;
          const vz = item.z - pz;
          const dSq = vx * vx + vz * vz;
          if (dSq < nearestDistSq) {
            nearestDistSq = dSq;
            nearestY = item.y;
          }
        }
      }
    }
    return nearestY;
  };

  const carveTerrainAroundNetworkRoads = (px: number, pz: number, py: number): number => {
    const cx = Math.floor(px / netCellSize);
    const cz = Math.floor(pz / netCellSize);
    const maxR = 26;
    const span = Math.ceil(maxR / netCellSize);
    let nearestDistSq = maxR * maxR;
    let nearestY = 0;
    let found = false;

    for (let dx = -span; dx <= span; dx++) {
      for (let dz = -span; dz <= span; dz++) {
        const bucket = netGrid.get(keyOf(cx + dx, cz + dz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const item = bucket[i];
          const vx = item.x - px;
          const vz = item.z - pz;
          const dSq = vx * vx + vz * vz;
          if (dSq < nearestDistSq) {
            nearestDistSq = dSq;
            nearestY = item.y;
            found = true;
          }
        }
      }
    }

    if (!found) return py;
    const d = Math.sqrt(nearestDistSq);
    const safeCeiling = nearestY - 0.32;
    if (py <= safeCeiling) return py;
    const blend = smoothstep01(10.5, maxR, d);
    return safeCeiling + (py - safeCeiling) * blend;
  };

  return {
    group,
    edgeCount: BANDUNG_OPEN_EDGES.length,
    junctionApronCount: apronMatrices.length,
    isClearOfNetworkRoads,
    getSideOpeningFactor,
    carveTerrainAroundNetworkRoads,
    getNearestNetworkRoadY,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
