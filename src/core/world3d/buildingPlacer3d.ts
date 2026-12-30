import type { GraphicsQuality, Route } from '../../types/cycling';
import type { Road3DVisual } from './routeTo3dSpline';
import {
  classifyRouteElevationZone,
  type SceneryAssetSpec,
  type SceneryZone,
} from './sceneryCatalog';
import type { GeoLandmarkPlacement } from './geoLandmarkPlacer3d';

export interface SceneryInstancePlacement {
  spec: SceneryAssetSpec;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Strict 1:1 real metric scale (1.0) matching the ~8m wide road */
  scale: number;
  distanceM: number;
}

/**
 * Exact piecewise-linear terrain elevation matching routeTo3dSpline.ts left/right stations
 * so buildings, props, and trees sit firmly grounded on terraced slopes.
 */
export function sampleRoadsideSlopeOffsetY(
  side: number,
  offsetFromCenter: number,
  elevationM: number,
): number {
  const roadHalfW = 3.85;
  const extra = Math.max(0, offsetFromCenter - roadHalfW);

  const interp = (pts: Array<[number, number]>, x: number) => {
    if (x <= pts[0][0]) return pts[0][1];
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[i + 1];
      if (x <= x1) {
        const t = (x - x0) / Math.max(0.001, x1 - x0);
        return y0 + (y1 - y0) * t;
      }
    }
    return pts[pts.length - 1][1];
  };

  if (side === -1) {
    return interp(
      [
        [0.0, -0.04],
        [3.2, -0.45],
        [14, -3.6],
        [34, -9.5],
        [70, -19],
        [130, -34],
      ],
      extra,
    );
  }

  const hillFactor = elevationM > 800 ? 1.0 : 0.62;
  return (
    interp(
      [
        [0.0, -0.04],
        [2.6, 0.12],
        [9.5, 4.9],
        [26, 10.6],
        [60, 19.5],
        [130, 32],
      ],
      extra,
    ) * hillFactor
  );
}

interface PlacedFootprint {
  x: number;
  z: number;
  r: number;
}

function hash01(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function pickWeighted(candidates: SceneryAssetSpec[], r: number): SceneryAssetSpec | null {
  if (candidates.length === 0) return null;
  let total = 0;
  for (let i = 0; i < candidates.length; i++) {
    total += candidates[i].weight ?? 1.0;
  }
  let acc = r * total;
  for (let i = 0; i < candidates.length; i++) {
    acc -= candidates[i].weight ?? 1.0;
    if (acc <= 0) return candidates[i];
  }
  return candidates[candidates.length - 1];
}

/**
 * Pure deterministic roadside building, tropical flora, street prop & parked vehicle placer.
 * - Keeps strict 1:1 metric scale (an 8m road next to a 32m building is naturally 1:4!)
 * - Faces building fronts (+Z) squarely toward the road centerline
 * - Enforces spatial anti-overlap, road clearance (safe on tight hairpins), and landmark plaza exclusions
 */
export function computeRoadsideSceneryPlacements(
  route: Route,
  road: Road3DVisual,
  quality: GraphicsQuality,
  allSpecs: SceneryAssetSpec[],
  landmarkExclusions: GeoLandmarkPlacement[] = [],
): SceneryInstancePlacement[] {
  if (quality === 'low') return [];

  const minEleM =
    route.points.length > 0 ? Math.min(...route.points.map((p) => p.elevationM)) : 0;

  // Medium uses core + selected lightweight extras; High unlocks every building, skyline tower & prop!
  const activeSpecs =
    quality === 'high'
      ? allSpecs
      : allSpecs.filter(
          (s) =>
            s.tier === 'core' ||
            s.id === 'small_mosque' ||
            s.id === 'fuel_station' ||
            s.id === 'coconut_palm' ||
            s.id === 'utility_pole' ||
            s.id === 'angkot',
        );

  const byZoneBuilding: Record<SceneryZone, SceneryAssetSpec[]> = {
    urban: [],
    suburban: [],
    highland: [],
    urban_backdrop: [],
  };
  const byZoneNature: Record<SceneryZone, SceneryAssetSpec[]> = {
    urban: [],
    suburban: [],
    highland: [],
    urban_backdrop: [],
  };
  const byZoneStreet: Record<SceneryZone, SceneryAssetSpec[]> = {
    urban: [],
    suburban: [],
    highland: [],
    urban_backdrop: [],
  };
  const byZoneVehicle: Record<SceneryZone, SceneryAssetSpec[]> = {
    urban: [],
    suburban: [],
    highland: [],
    urban_backdrop: [],
  };
  let pedestrianBridgeSpec: SceneryAssetSpec | null = null;
  let utilityPoleSpec: SceneryAssetSpec | null = null;

  for (const s of activeSpecs) {
    if (s.id === 'pedestrian_bridge') {
      pedestrianBridgeSpec = s;
      continue;
    }
    if (s.id === 'utility_pole') {
      // Utility poles have an exact 30m cable span (-15m..+15m along local X) and MUST be placed
      // on a continuous 30m corridor along one consistent roadside edge — never randomly scattered!
      utilityPoleSpec = s;
      continue;
    }
    const zones = s.zones ?? [];
    for (const z of zones) {
      if (s.kind === 'building') byZoneBuilding[z].push(s);
      else if (s.kind === 'nature') byZoneNature[z].push(s);
      else if (s.kind === 'street') byZoneStreet[z].push(s);
      else if (s.kind === 'vehicle') byZoneVehicle[z].push(s);
    }
  }

  // 2D spatial hash grid (24m cells) to guarantee ZERO building-to-building overlap!
  const cellSize = 24;
  const occupied = new Map<string, PlacedFootprint[]>();
  const keyOf = (cx: number, cz: number) => `${cx},${cz}`;

  const isAreaFree = (x: number, z: number, radius: number, padding = 2.4): boolean => {
    for (let i = 0; i < landmarkExclusions.length; i++) {
      const lm = landmarkExclusions[i];
      const d = Math.hypot(x - lm.x, z - lm.z);
      if (d < lm.exclusionRadiusM + radius) return false;
    }
    const span = Math.max(1, Math.ceil((radius + 26) / cellSize));
    const cx = Math.floor(x / cellSize);
    const cz = Math.floor(z / cellSize);
    for (let dx = -span; dx <= span; dx++) {
      for (let dz = -span; dz <= span; dz++) {
        const list = occupied.get(keyOf(cx + dx, cz + dz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const other = list[i];
          const minD = radius + other.r + padding;
          const ddx = x - other.x;
          const ddz = z - other.z;
          if (ddx * ddx + ddz * ddz < minD * minD) return false;
        }
      }
    }
    return true;
  };

  const registerFootprint = (x: number, z: number, r: number) => {
    const cx = Math.floor(x / cellSize);
    const cz = Math.floor(z / cellSize);
    const k = keyOf(cx, cz);
    let list = occupied.get(k);
    if (!list) {
      list = [];
      occupied.set(k, list);
    }
    list.push({ x, z, r });
  };

  const placements: SceneryInstancePlacement[] = [];
  const maxD = Math.min(road.totalDistanceM, 30000);
  const roadHalfW = 3.85;
  const stepM = quality === 'high' ? 18 : 24;

  // Dedicated Pass A: Consistent, Continuous 30.0m Utility Pole Line on left shoulder (side = -1)
  // utility_pole.glb has pole at Z = -0.78m, streetlamp arm at Z = +1.49m (+Z faces road),
  // and cables spanning exactly X = -15.0m .. +15.0m parallel to the road!
  if (utilityPoleSpec) {
    const poleSide = -1 as const;
    const poleOffsetM = roadHalfW + 2.15; // concrete pole sits 2.93m behind left asphalt edge, lamp overhangs verge
    const poleSpanM = 30;
    const halfSpanM = poleSpanM * 0.5;
    let lastPoleX = NaN;
    let lastPoleZ = NaN;

    for (let dist = poleSpanM; dist < maxD - halfSpanM - 10; dist += poleSpanM) {
      const fMid = road.sampleGeometryFrame(dist);
      const zone = classifyRouteElevationZone(fMid.elevationM, route, minEleM);
      if (zone !== 'urban' && zone !== 'suburban') continue;

      const fPrev = road.sampleGeometryFrame(dist - halfSpanM);
      const fNext = road.sampleGeometryFrame(dist + halfSpanM);

      // Require smooth alignment (~<=10 deg over 30m) and gentle grade so 30m cables connect pole-to-pole cleanly
      const tangDot = fPrev.tangent.x * fNext.tangent.x + fPrev.tangent.z * fNext.tangent.z;
      if (tangDot < 0.985) continue;

      const dySpan = Math.abs(fNext.position.y - fPrev.position.y);
      if (dySpan > 1.8) continue; // skip >6% steep hillside sections where horizontal 30m cables would stair-step

      const maxLateralM = roadHalfW + road.getSideCapAt(dist, poleSide);
      if (poleOffsetM + 1.2 > maxLateralM) continue;

      const pxPrev = fPrev.position.x + fPrev.right.x * poleSide * poleOffsetM;
      const pzPrev = fPrev.position.z + fPrev.right.z * poleSide * poleOffsetM;
      const pxMid = fMid.position.x + fMid.right.x * poleSide * poleOffsetM;
      const pzMid = fMid.position.z + fMid.right.z * poleSide * poleOffsetM;
      const pxNext = fNext.position.x + fNext.right.x * poleSide * poleOffsetM;
      const pzNext = fNext.position.z + fNext.right.z * poleSide * poleOffsetM;

      // Exact chord length check + minimum pole-to-pole spacing (prevents inner-curve cable overlap!)
      const chordX = pxNext - pxPrev;
      const chordZ = pzNext - pzPrev;
      const chordLen = Math.hypot(chordX, chordZ);
      if (chordLen < 28.4 || chordLen > 31.6) continue;
      if (Number.isFinite(lastPoleX) && Math.hypot(pxMid - lastPoleX, pzMid - lastPoleZ) < 28.2) {
        continue;
      }

      const clearRoad =
        road.isClearOfRoad(pxMid, pzMid, roadHalfW + 1.1) &&
        road.isClearOfRoad(pxPrev + chordX * 0.15, pzPrev + chordZ * 0.15, roadHalfW + 1.0) &&
        road.isClearOfRoad(pxNext - chordX * 0.15, pzNext - chordZ * 0.15, roadHalfW + 1.0);
      if (!clearRoad || !isAreaFree(pxMid, pzMid, 1.8, 1.0)) continue;

      // Align local +X strictly along the 30m chord (P_prev -> P_next) so +Z streetlamp faces the road!
      // For Three.js rotation.y = yaw: local +X = (cos(yaw), -sin(yaw)), local +Z = (sin(yaw), cos(yaw)).
      // Matching local +Z toward road centerline (-poleSide * fMid.right = +fMid.right):
      const dirX = chordX / chordLen;
      const dirZ = chordZ / chordLen;
      // Right-hand normal pointing inward from left shoulder (-1) toward road center is (-dirZ, dirX)
      let inX = -dirZ;
      let inZ = dirX;
      if (inX * fMid.right.x + inZ * fMid.right.z < 0) {
        inX = -inX;
        inZ = -inZ;
      }
      const poleYaw = Math.atan2(inX, inZ);
      const py = fMid.position.y + sampleRoadsideSlopeOffsetY(poleSide, poleOffsetM, fMid.elevationM) - 0.12;

      placements.push({
        spec: utilityPoleSpec,
        x: pxMid,
        y: py,
        z: pzMid,
        yaw: poleYaw,
        scale: 1.0,
        distanceM: dist,
      });
      registerFootprint(pxMid, pzMid, 1.8);
      lastPoleX = pxMid;
      lastPoleZ = pzMid;
    }
  }

  for (let dist = 24; dist < maxD - 18; dist += stepM) {
    const f = road.sampleGeometryFrame(dist);
    const zone = classifyRouteElevationZone(f.elevationM, route, minEleM);
    const seed = dist * 0.237;

    // 0. Occasional pedestrian bridge spanning cleanly over straight urban road segments
    if (
      pedestrianBridgeSpec &&
      quality === 'high' &&
      zone === 'urban' &&
      dist > 280 &&
      dist % 900 < stepM
    ) {
      const fPrev = road.sampleGeometryFrame(Math.max(0, dist - 20));
      const fNext = road.sampleGeometryFrame(Math.min(maxD, dist + 20));
      const dot = fPrev.tangent.x * fNext.tangent.x + fPrev.tangent.z * fNext.tangent.z;
      if (dot > 0.985 && isAreaFree(f.position.x, f.position.z, 10, 2.0)) {
        // Bridge length spans across the road (along f.right)
        const yaw = Math.atan2(f.tangent.x, f.tangent.z);
        placements.push({
          spec: pedestrianBridgeSpec,
          x: f.position.x,
          y: f.position.y - 0.1,
          z: f.position.z,
          yaw,
          scale: 1.0,
          distanceM: dist,
        });
        registerFootprint(f.position.x, f.position.z, 9);
      }
    }

    for (const side of [-1, 1] as const) {
      const sideCapExtra = road.getSideCapAt(dist, side);
      const maxLateralM = roadHalfW + sideCapExtra;
      const r1 = hash01(seed + side * 11.3);
      const r2 = hash01(seed + side * 29.7);
      const r3 = hash01(seed + side * 53.1);
      const r4 = hash01(seed + side * 83.9);

      // Building front (+Z) faces squarely toward the road centerline (-side * f.right)
      const faceX = -side * f.right.x;
      const faceZ = -side * f.right.z;
      const facingRoadYaw = Math.atan2(faceX, faceZ);

      // 1. Primary Roadside Buildings (1:1 real metric scale!)
      const bProb =
        zone === 'urban'
          ? quality === 'high'
            ? 0.62
            : 0.48
          : zone === 'suburban'
            ? quality === 'high'
              ? 0.42
              : 0.32
            : 0.18;

      if (r1 < bProb) {
        const spec = pickWeighted(byZoneBuilding[zone], r2);
        if (spec) {
          // Setback from road centerline = roadHalfW + sidewalk/verge + half building depth
          const halfDepth = spec.sizeM.d * 0.5;
          const verge =
            side === 1
              ? zone === 'highland'
                ? 11.5 + r3 * 6.5 // right side: stay cleanly above rock-cut cliff edge!
                : 4.2 + r3 * 5.2
              : zone === 'urban'
                ? 3.8 + r3 * 4.5
                : 5.0 + r3 * 6.5;

          const offset = roadHalfW + verge + halfDepth;
          if (offset + halfDepth * 0.6 <= maxLateralM) {
            const bx = f.position.x + f.right.x * side * offset;
            const bz = f.position.z + f.right.z * side * offset;
            const roadClearR = Math.max(halfDepth, spec.sizeM.w * 0.42) + roadHalfW + 1.8;

            if (road.isClearOfRoad(bx, bz, roadClearR) && isAreaFree(bx, bz, spec.footprintRadiusM)) {
              const by = f.position.y + sampleRoadsideSlopeOffsetY(side, offset, f.elevationM) - 0.28;
              const jitter = (r4 - 0.5) * 0.08;
              placements.push({
                spec,
                x: bx,
                y: by,
                z: bz,
                yaw: facingRoadYaw + jitter,
                scale: 1.0,
                distanceM: dist,
              });
              registerFootprint(bx, bz, spec.footprintRadiusM);
            }
          }
        }
      }

      // 2. Urban Skyline Backdrop Towers (high quality, set well back 38..62m behind foreground shops)
      if (quality === 'high' && zone === 'urban' && r3 < 0.26 && byZoneBuilding.urban_backdrop.length > 0) {
        const tSpec = pickWeighted(byZoneBuilding.urban_backdrop, r4);
        if (tSpec) {
          const tOff = 38 + r2 * 24 + tSpec.sizeM.d * 0.5;
          if (tOff <= maxLateralM + 12) {
            const tx = f.position.x + f.right.x * side * tOff;
            const tz = f.position.z + f.right.z * side * tOff;
            if (
              road.isClearOfRoad(tx, tz, tSpec.footprintRadiusM + 6.5) &&
              isAreaFree(tx, tz, tSpec.footprintRadiusM, 6.0)
            ) {
              const ty = f.position.y + sampleRoadsideSlopeOffsetY(side, tOff, f.elevationM) - 0.4;
              placements.push({
                spec: tSpec,
                x: tx,
                y: ty,
                z: tz,
                yaw: facingRoadYaw,
                scale: 1.0,
                distanceM: dist,
              });
              registerFootprint(tx, tz, tSpec.footprintRadiusM);
            }
          }
        }
      }

      // 3. Roadside Street Props (traffic lights with off-center pole safely on left shoulder, banners)
      const streetList = byZoneStreet[zone];
      if (streetList.length > 0 && r2 > 0.78) {
        const sSpec = pickWeighted(streetList, r3);
        if (sSpec) {
          const isTrafficLight = sSpec.id === 'traffic_light';
          // traffic_light.glb has its vertical concrete pole at local X = -2.53m and cantilever arm extending +X,
          // with lamps facing +Z. Placing ONLY on side = -1 facing oncoming cyclists (-f.tangent) keeps the pole
          // safely on the outer left verge while the cantilever signal arm hangs cleanly over the road!
          if (isTrafficLight && side !== -1) {
            // Skip right side to prevent off-center pole from landing inside the right cycling lane
          } else {
            const sOff = isTrafficLight ? roadHalfW - 0.95 : roadHalfW + 2.0 + r4 * 1.1;
            const poleCenterOff = isTrafficLight ? sOff + 2.53 : sOff;
            if (poleCenterOff <= maxLateralM) {
              const sx = f.position.x + f.right.x * side * sOff;
              const sz = f.position.z + f.right.z * side * sOff;
              const poleX = f.position.x + f.right.x * side * poleCenterOff;
              const poleZ = f.position.z + f.right.z * side * poleCenterOff;
              if (road.isClearOfRoad(poleX, poleZ, roadHalfW + 1.0) && isAreaFree(poleX, poleZ, 2.0, 1.4)) {
                const sy =
                  f.position.y + sampleRoadsideSlopeOffsetY(side, poleCenterOff, f.elevationM) - 0.1;
                const propYaw = isTrafficLight
                  ? Math.atan2(-f.tangent.x, -f.tangent.z)
                  : facingRoadYaw;
                placements.push({
                  spec: sSpec,
                  x: sx,
                  y: sy,
                  z: sz,
                  yaw: propYaw,
                  scale: 1.0,
                  distanceM: dist,
                });
                registerFootprint(poleX, poleZ, 2.0);
              }
            }
          }
        }
      }

      // 4. Parked Roadside Iconic Vehicles (angkot, bakso cart — safely off the cycling lane!)
      const vehList = byZoneVehicle[zone];
      if (vehList.length > 0 && r4 > 0.87) {
        const vSpec = pickWeighted(vehList, r1);
        if (vSpec) {
          const vOff = roadHalfW + 2.8 + r2 * 2.4;
          if (vOff <= maxLateralM) {
            const vx = f.position.x + f.right.x * side * vOff;
            const vz = f.position.z + f.right.z * side * vOff;
            if (
              road.isClearOfRoad(vx, vz, roadHalfW + vSpec.sizeM.w * 0.5 + 1.2) &&
              isAreaFree(vx, vz, vSpec.footprintRadiusM, 1.8)
            ) {
              const vy = f.position.y + sampleRoadsideSlopeOffsetY(side, vOff, f.elevationM) - 0.08;
              // Parked parallel to the road!
              const parallelYaw = Math.atan2(f.tangent.x, f.tangent.z) + (side === -1 ? Math.PI : 0);
              placements.push({
                spec: vSpec,
                x: vx,
                y: vy,
                z: vz,
                yaw: parallelYaw,
                scale: 1.0,
                distanceM: dist,
              });
              registerFootprint(vx, vz, vSpec.footprintRadiusM);
            }
          }
        }
      }

      // 5. Accent Tropical Flora (coconut palms, banana plants, bamboo clumps)
      const natList = byZoneNature[zone];
      if (natList.length > 0 && r3 > 0.62) {
        const nSpec = pickWeighted(natList, r4);
        if (nSpec) {
          const nOff = side === 1 ? 13.5 + r1 * 12 : 8.0 + r1 * 13;
          if (nOff <= maxLateralM) {
            const nx = f.position.x + f.right.x * side * nOff;
            const nz = f.position.z + f.right.z * side * nOff;
            if (road.isClearOfRoad(nx, nz, 6.0) && isAreaFree(nx, nz, 3.0, 1.5)) {
              const ny = f.position.y + sampleRoadsideSlopeOffsetY(side, nOff, f.elevationM) - 0.35;
              placements.push({
                spec: nSpec,
                x: nx,
                y: ny,
                z: nz,
                yaw: r2 * Math.PI * 2,
                scale: 1.0,
                distanceM: dist,
              });
              registerFootprint(nx, nz, 2.8);
            }
          }
        }
      }
    }
  }

  return placements;
}
