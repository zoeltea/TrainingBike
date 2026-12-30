import type { Route } from '../../types/cycling';

export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Analytic 2-bone Inverse Kinematics solver in the cyclist's sagittal plane (Z-forward, Y-up).
 * Solves exact knee joint coordinate (forward, up) given hip position, foot/pedal position,
 * thigh length, and shin length. Knee bends forward (+x in sagittal 2D coordinates).
 */
export function solveCyclistLegIK2D(
  hip: Vec2,
  foot: Vec2,
  thighLen: number,
  shinLen: number,
): { knee: Vec2; footClamped: Vec2 } {
  const dx = foot.x - hip.x;
  const dy = foot.y - hip.y;
  const rawDist = Math.hypot(dx, dy);

  const minReach = Math.abs(thighLen - shinLen) + 0.01;
  const maxReach = thighLen + shinLen - 0.005;
  const dist = Math.max(minReach, Math.min(maxReach, rawDist));

  const scale = rawDist > 1e-6 ? dist / rawDist : 1;
  const fx = hip.x + dx * scale;
  const fy = hip.y + dy * scale;

  // Law of cosines for angle at hip
  const cosAngle =
    (thighLen * thighLen + dist * dist - shinLen * shinLen) / (2 * thighLen * dist);
  const clampedCos = Math.max(-1, Math.min(1, cosAngle));
  const hipAngle = Math.acos(clampedCos);

  const baseAngle = Math.atan2(fy - hip.y, fx - hip.x);
  // Cyclist knee bends forward (+x direction): pick solution with larger x (more forward)
  const k1: Vec2 = {
    x: hip.x + thighLen * Math.cos(baseAngle + hipAngle),
    y: hip.y + thighLen * Math.sin(baseAngle + hipAngle),
  };
  const k2: Vec2 = {
    x: hip.x + thighLen * Math.cos(baseAngle - hipAngle),
    y: hip.y + thighLen * Math.sin(baseAngle - hipAngle),
  };

  return {
    knee: k1.x >= k2.x ? k1 : k2,
    footClamped: { x: fx, y: fy },
  };
}

/**
 * Determine whether cyclist should ride out-of-the-saddle (standing climb/sprint).
 */
export function shouldRideOutOfSaddle(
  gradePct: number,
  powerW: number,
  ftp: number,
  cadenceRpm: number,
): boolean {
  if (cadenceRpm < 35) return false;
  const steepClimb = gradePct >= 7.0 && cadenceRpm <= 86 && powerW >= ftp * 0.65;
  const hardSprint = powerW >= ftp * 1.18 && cadenceRpm >= 65;
  return steepClimb || hardSprint;
}

export interface Road3DPoint {
  distanceM: number;
  elevationM: number;
  gradePct: number;
  pos: Vec3;
}

/**
 * Convert a Route (real GPS coordinates or synthetic profile) into local 3D world meters:
 * X = East (m), Y = Elevation relative to start (m), Z = -North (m).
 * Gently scales/exaggerates elevation slightly (1.25x) so climbs feel visually unmistakable in 3D.
 */
export function buildRoad3DPoints(route: Route, elevationExaggeration = 1.25): Road3DPoint[] {
  const pts = route.points;
  if (pts.length === 0) return [];

  const hasGps = pts.every((p) => p.lat !== undefined && p.lon !== undefined);
  const baseEle = pts[0].elevationM;

  if (hasGps) {
    const lat0 = pts[0].lat!;
    const lon0 = pts[0].lon!;
    const cosLat = Math.cos((lat0 * Math.PI) / 180);

    return pts.map((p) => ({
      distanceM: p.distanceM,
      elevationM: p.elevationM,
      gradePct: p.gradePct,
      pos: {
        x: Number(((p.lon! - lon0) * 111320 * cosLat).toFixed(2)),
        y: Number(((p.elevationM - baseEle) * elevationExaggeration).toFixed(2)),
        z: Number((-(p.lat! - lat0) * 111320).toFixed(2)),
      },
    }));
  }

  // Synthetic non-GPS routes: create scenic sweeping curves along -Z
  const out: Road3DPoint[] = [];
  let x = 0;
  let z = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (i > 0) {
      const ds = Math.max(1, p.distanceM - pts[i - 1].distanceM);
      const heading = Math.sin(p.distanceM * 0.0014) * 0.55 + Math.cos(p.distanceM * 0.0005) * 0.25;
      x += Math.sin(heading) * ds;
      z -= Math.cos(heading) * ds;
    }
    out.push({
      distanceM: p.distanceM,
      elevationM: p.elevationM,
      gradePct: p.gradePct,
      pos: {
        x: Number(x.toFixed(2)),
        y: Number(((p.elevationM - baseEle) * elevationExaggeration).toFixed(2)),
        z: Number(z.toFixed(2)),
      },
    });
  }
  return out;
}

export interface RoadFrame3D {
  position: Vec3;
  tangent: Vec3;
  right: Vec3;
  up: Vec3;
  gradePct: number;
  elevationM: number;
}

function normalize3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

/**
 * Sample an up-stabilized 3D road frame (position, forward tangent, horizontal right, road up)
 * at any distance along the route. Never suffers from Frenet twist glitches!
 */
export function sampleRoadFrameAtDistance(
  roadPoints: Road3DPoint[],
  distanceM: number,
  loopable: boolean,
): RoadFrame3D {
  if (roadPoints.length === 0) {
    return {
      position: { x: 0, y: 0, z: 0 },
      tangent: { x: 0, y: 0, z: -1 },
      right: { x: 1, y: 0, z: 0 },
      up: { x: 0, y: 1, z: 0 },
      gradePct: 0,
      elevationM: 0,
    };
  }
  if (roadPoints.length === 1) {
    return {
      position: { ...roadPoints[0].pos },
      tangent: { x: 0, y: 0, z: -1 },
      right: { x: 1, y: 0, z: 0 },
      up: { x: 0, y: 1, z: 0 },
      gradePct: roadPoints[0].gradePct,
      elevationM: roadPoints[0].elevationM,
    };
  }

  const totalDist = roadPoints[roadPoints.length - 1].distanceM;
  const safeD =
    totalDist > 0
      ? loopable
        ? ((distanceM % totalDist) + totalDist) % totalDist
        : Math.max(0, Math.min(totalDist, distanceM))
      : 0;

  let lo = 0;
  let hi = roadPoints.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (roadPoints[mid].distanceM <= safeD) lo = mid;
    else hi = mid;
  }

  const p0 = roadPoints[lo];
  const p1 = roadPoints[lo + 1];
  const span = Math.max(0.001, p1.distanceM - p0.distanceM);
  const t = (safeD - p0.distanceM) / span;

  // Catmull-Rom smooth position interpolation across [pm1, p0, p1, p2]
  const pm1 = roadPoints[Math.max(0, lo - 1)];
  const p2 = roadPoints[Math.min(roadPoints.length - 1, lo + 2)];

  const catmull = (v0: number, v1: number, v2: number, v3: number, u: number) => {
    const u2 = u * u;
    const u3 = u2 * u;
    return (
      0.5 *
      (2 * v1 +
        (-v0 + v2) * u +
        (2 * v0 - 5 * v1 + 4 * v2 - v3) * u2 +
        (-v0 + 3 * v1 - 3 * v2 + v3) * u3)
    );
  };

  const catmullDeriv = (v0: number, v1: number, v2: number, v3: number, u: number) => {
    const u2 = u * u;
    return (
      0.5 *
      ((-v0 + v2) +
        2 * (2 * v0 - 5 * v1 + 4 * v2 - v3) * u +
        3 * (-v0 + 3 * v1 - 3 * v2 + v3) * u2)
    );
  };

  const pos: Vec3 = {
    x: catmull(pm1.pos.x, p0.pos.x, p1.pos.x, p2.pos.x, t),
    y: catmull(pm1.pos.y, p0.pos.y, p1.pos.y, p2.pos.y, t),
    z: catmull(pm1.pos.z, p0.pos.z, p1.pos.z, p2.pos.z, t),
  };

  // Analytic C1-continuous forward tangent along Catmull-Rom spline (eliminates waypoint kinks)
  const rawTx = catmullDeriv(pm1.pos.x, p0.pos.x, p1.pos.x, p2.pos.x, t);
  const rawTy = catmullDeriv(pm1.pos.y, p0.pos.y, p1.pos.y, p2.pos.y, t);
  const rawTz = catmullDeriv(pm1.pos.z, p0.pos.z, p1.pos.z, p2.pos.z, t);
  const rawLen = Math.hypot(rawTx, rawTy, rawTz);

  const tangent =
    rawLen > 1e-4
      ? { x: rawTx / rawLen, y: rawTy / rawLen, z: rawTz / rawLen }
      : normalize3({
          x: p1.pos.x - p0.pos.x,
          y: p1.pos.y - p0.pos.y,
          z: p1.pos.z - p0.pos.z,
        });

  const worldUp: Vec3 = { x: 0, y: 1, z: 0 };
  const right = normalize3(cross3(tangent, worldUp));
  const up = normalize3(cross3(right, tangent));

  return {
    position: pos,
    tangent,
    right,
    up,
    gradePct: Number((p0.gradePct + (p1.gradePct - p0.gradePct) * t).toFixed(1)),
    elevationM: Number((p0.elevationM + (p1.elevationM - p0.elevationM) * t).toFixed(1)),
  };
}

export interface RightHandedBasis3D {
  /** Local +X axis mapped to world LEFT (-frame.right), ensuring det === +1 */
  xAxis: Vec3;
  /** Local +Y axis mapped to world UP (+frame.up) */
  yAxis: Vec3;
  /** Local +Z axis mapped to world FORWARD (+frame.tangent) */
  zAxis: Vec3;
  /** Exact 3x3 determinant (must be +1.0 for pure rotation without reflection) */
  determinant: number;
}

/**
 * Construct a strictly right-handed (det = +1) orthonormal rotation basis
 * that aligns local +Z with road forward (+tangent) and local +Y with road normal (+up).
 * Using local +X = -right (rider's left) guarantees xAxis × yAxis = +zAxis so
 * Three.js Quaternion.setFromRotationMatrix never flips 180° backwards!
 */
export function computeRightHandedForwardBasis(frame: RoadFrame3D): RightHandedBasis3D {
  const xAxis: Vec3 = {
    x: -frame.right.x,
    y: -frame.right.y,
    z: -frame.right.z,
  };
  const yAxis: Vec3 = { ...frame.up };
  const zAxis: Vec3 = { ...frame.tangent };

  // det([xAxis, yAxis, zAxis]) = (xAxis × yAxis) · zAxis
  const cx = cross3(xAxis, yAxis);
  const determinant = cx.x * zAxis.x + cx.y * zAxis.y + cx.z * zAxis.z;

  return { xAxis, yAxis, zAxis, determinant };
}
export function bankAngle(before:{x:number;z:number},after:{x:number;z:number},speedKmh:number){
 const curvature=Math.atan2(before.z*after.x-before.x*after.z,before.x*after.x+before.z*after.z)/10
 const limit=16*Math.PI/180
 return Math.max(-limit,Math.min(limit,-Math.atan((speedKmh/3.6)**2*curvature/9.80665)))
}
