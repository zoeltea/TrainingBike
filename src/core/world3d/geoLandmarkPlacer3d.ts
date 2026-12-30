import type { Route } from '../../types/cycling';
import type { Road3DVisual } from './routeTo3dSpline';
import type { SceneryAssetSpec } from './sceneryCatalog';
import { BANDUNG_WORLD_ORIGIN, isGpsInBandungRaya } from './worldOrigin';

export interface GeoLandmarkPlacement {
  spec: SceneryAssetSpec;
  x: number;
  y: number;
  z: number;
  /** Three.js Y-axis rotation in radians matching OSM compass heading_deg (+Z model front) */
  yaw: number;
  /** Always 1.0 (strict 1:1 metric scale matching the ~8m road width) */
  scale: number;
  /** Horizontal exclusion radius so random roadside buildings never overlap the landmark grounds */
  exclusionRadiusM: number;
  nearestRoadDistM: number;
}

/**
 * Convert OSM compass heading_deg (0 = North/-Z, 90 = East/+X, 180 = South/+Z, 270 = West/-X)
 * to Three.js rotation.y for an asia-3d-assets GLB whose front faces +Z.
 *
 * Rotating +Z by theta around +Y yields (sin(theta), 0, cos(theta)).
 * Matching (sin(heading), 0, -cos(heading)) gives theta = PI - headingRad.
 */
export function headingDegToThreeYaw(headingDeg: number): number {
  const rad = (headingDeg * Math.PI) / 180;
  let yaw = Math.PI - rad;
  // Normalize cleanly into (-PI, PI]
  yaw = ((((yaw + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
  if (Math.abs(yaw + Math.PI) < 1e-9) return Math.PI;
  return yaw;
}

/**
 * Project real-world Indonesian OSM landmarks (e.g. Gedung Sate, Monas, GBK, Borobudur, Lawang Sewu)
 * into the active route's local 3D world meters using the EXACT same projection as buildRoad3DPoints().
 */
export function computeGeoLandmarkPlacements(
  route: Route,
  road: Road3DVisual,
  landmarks: SceneryAssetSpec[],
): GeoLandmarkPlacement[] {
  const pts = route.points;
  if (pts.length < 2 || road.roadPoints.length === 0) return [];

  const hasGps = pts.every((p) => p.lat !== undefined && p.lon !== undefined);
  if (!hasGps) return [];

  const useCanonicalBandung = isGpsInBandungRaya(pts[0].lat!, pts[0].lon!);
  const lat0 = useCanonicalBandung ? BANDUNG_WORLD_ORIGIN.lat : pts[0].lat!;
  const lon0 = useCanonicalBandung ? BANDUNG_WORLD_ORIGIN.lon : pts[0].lon!;
  const cosLat0 = useCanonicalBandung
    ? BANDUNG_WORLD_ORIGIN.cosLat
    : Math.cos((lat0 * Math.PI) / 180);

  const out: GeoLandmarkPlacement[] = [];

  for (const lm of landmarks) {
    if (lm.kind !== 'landmark' || lm.lat === undefined || lm.lon === undefined) continue;

    // Exact 1:1 local metric coordinates matching kinematics.ts buildRoad3DPoints()
    let x = (lm.lon - lon0) * 111320 * cosLat0;
    let z = -(lm.lat - lat0) * 111320;
    const triggerR = lm.triggerRadiusM ?? 900;

    // Find closest road point in XZ plane
    let bestDistSq = Infinity;
    let bestIdx = -1;
    for (let i = 0; i < road.roadPoints.length; i++) {
      const rp = road.roadPoints[i].pos;
      const dx = x - rp.x;
      const dz = z - rp.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }

    if (bestIdx < 0) continue;
    const bestDist = Math.sqrt(bestDistSq);
    if (bestDist > triggerR) continue;

    const nearestRp = road.roadPoints[bestIdx];
    const yaw = headingDegToThreeYaw(lm.headingDeg ?? 0);

    // Compute exact rectangular footprint half-extent along the vector from road to landmark
    // so large 1:1 buildings (e.g., Gedung Sate 115.6m x 87.6m) stay cleanly clear of the ~8m asphalt!
    const roadHalfW = 3.85;
    const sidewalkSetback = 5.5;
    let dx = x - nearestRp.pos.x;
    let dz = z - nearestRp.pos.z;
    const len = Math.hypot(dx, dz);

    if (lm.id !== 'ampera_bridge') {
      const dirX = len > 0.5 ? dx / len : 1;
      const dirZ = len > 0.5 ? dz / len : 0;

      // Local landmark axes in world XZ: local +X = (cos(yaw), -sin(yaw)), local +Z = (sin(yaw), cos(yaw))
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const halfW = lm.sizeM.w * 0.5;
      const halfD = lm.sizeM.d * 0.5;
      const projHalfExtent =
        Math.abs(dirX * cosY - dirZ * sinY) * halfW + Math.abs(dirX * sinY + dirZ * cosY) * halfD;

      const minSafeCenterDist = projHalfExtent + roadHalfW + sidewalkSetback;
      if (bestDist < minSafeCenterDist) {
        const push = minSafeCenterDist - bestDist;
        x += dirX * push;
        z += dirZ * push;
      }

      // Secondary guard against another road segment passing close to the shifted center
      const quickClear = Math.min(halfW, halfD) + roadHalfW + 2.5;
      if (!road.isClearOfRoad(x, z, quickClear)) {
        x += dirX * 12;
        z += dirZ * 12;
      }
    }

    // Ground firmly using nearest road elevation (plinth extends 3.5m below y = 0!)
    const y = nearestRp.pos.y - 0.35;

    out.push({
      spec: lm,
      x,
      y,
      z,
      yaw,
      scale: 1.0,
      exclusionRadiusM: lm.footprintRadiusM + 14,
      nearestRoadDistM: Math.round(bestDist),
    });
  }

  return out;
}
