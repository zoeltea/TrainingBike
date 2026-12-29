import type { Route, RoutePoint } from '../types/cycling';

const AIR_DENSITY_SEA_LEVEL = 1.225; // kg/m^3
const GRAVITY = 9.80665; // m/s^2
const DRIVETRAIN_EFFICIENCY = 0.975;

export interface PhysicsParams {
  powerW: number;
  gradePct: number; // e.g., 5.0 for 5% incline, -3.0 for -3% decline
  riderWeightKg: number;
  bikeWeightKg: number;
  cda: number; // m^2 (typically 0.30 - 0.36)
  crr: number; // rolling resistance (typically 0.004)
  headwindMs?: number; // m/s, positive = headwind, negative = tailwind
  draftFactor?: number; // 0.0 (breaking wind at front) .. 0.45 (deep peloton)
}

/**
 * Compute required wheel power (W) to sustain speed v (m/s) on a given grade.
 * P = (0.5 * rho * CdA * (1 - draftFactor) * (v + v_wind)^2 + m*g*(Crr*cos(theta) + sin(theta))) * v
 */
export function computePowerForSpeed(speedMs: number, params: Omit<PhysicsParams, 'powerW'>): number {
  const totalMass = Math.max(30, params.riderWeightKg + params.bikeWeightKg);
  const gradeRatio = params.gradePct / 100;
  const theta = Math.atan(gradeRatio);
  const headwind = params.headwindMs ?? 0;
  const draft = Math.max(0, Math.min(0.45, params.draftFactor ?? 0));
  const cdaEff = params.cda * (1 - draft);

  const vRel = speedMs + headwind;
  const fAero = 0.5 * AIR_DENSITY_SEA_LEVEL * cdaEff * vRel * Math.abs(vRel);
  const fRolling = totalMass * GRAVITY * params.crr * Math.cos(theta);
  const fGravity = totalMass * GRAVITY * Math.sin(theta);

  return (fAero + fRolling + fGravity) * speedMs;
}

/**
 * Solve steady-state cycling speed (m/s) given rider pedaling power (W) and road gradient.
 * Uses binary search on a strictly monotonic interval [0, 35 m/s] for guaranteed numerical stability
 * across steep climbs and steep descents.
 */
export function solveSpeedMs(params: PhysicsParams): number {
  const wheelPower = Math.max(0, params.powerW) * DRIVETRAIN_EFFICIENCY;

  // If zero power on flat or uphill, bike stops
  if (wheelPower <= 0.1 && params.gradePct >= -0.2) {
    return 0;
  }

  let low = 0;
  let high = 35; // 126 km/h cap

  for (let iter = 0; iter < 36; iter++) {
    const mid = (low + high) / 2;
    const neededPower = computePowerForSpeed(mid, params);
    if (neededPower < wheelPower) {
      low = mid;
    } else {
      high = mid;
    }
  }

  return (low + high) / 2;
}

/**
 * Smooth virtual speed step using simple inertial filtering so speed accelerates/decelerates naturally.
 */
export function stepVirtualSpeedKmh(
  currentSpeedKmh: number,
  params: PhysicsParams,
  dtSec: number,
): number {
  const targetKmh = solveSpeedMs(params) * 3.6;
  // Inertia time constant ~2.5s (slightly faster acceleration at low speed)
  const alpha = Math.min(1, dtSec / 2.2);
  const next = currentSpeedKmh + (targetKmh - currentSpeedKmh) * alpha;
  return next < 0.3 && targetKmh < 0.3 ? 0 : Number(next.toFixed(1));
}

export interface RouteState {
  distanceM: number;
  lapDistanceM: number;
  lapNumber: number;
  elevationM: number;
  gradePct: number;
  progressPct: number;
  upcomingGradePct: number;
  lat?: number;
  lon?: number;
  headingDeg?: number;
  nextLandmark?: { name: string; remainingM: number };
  currentLandmark?: string;
}

export function getRouteStateAtDistance(route: Route, totalDistanceM: number): RouteState {
  if (route.points.length === 0 || route.totalDistanceM <= 0) {
    return {
      distanceM: totalDistanceM,
      lapDistanceM: totalDistanceM,
      lapNumber: 1,
      elevationM: 0,
      gradePct: 0,
      progressPct: 0,
      upcomingGradePct: 0,
    };
  }

  const safeDist = Math.max(0, totalDistanceM);
  const lapNumber = route.loopable ? Math.floor(safeDist / route.totalDistanceM) + 1 : 1;
  const lapDistanceM = route.loopable
    ? safeDist % route.totalDistanceM
    : Math.min(safeDist, route.totalDistanceM);

  const sample = sampleRoutePoint(route.points, lapDistanceM);
  const lookaheadDist = route.loopable
    ? (lapDistanceM + 150) % route.totalDistanceM
    : Math.min(lapDistanceM + 150, route.totalDistanceM);
  const ahead = sampleRoutePoint(route.points, lookaheadDist);

  let nextLandmark: { name: string; remainingM: number } | undefined;
  let currentLandmark: string | undefined;
  if (route.landmarks && route.landmarks.length > 0) {
    for (const lm of route.landmarks) {
      if (lm.distanceM <= lapDistanceM + 40) {
        currentLandmark = lm.name;
      }
      if (lm.distanceM > lapDistanceM + 20 && !nextLandmark) {
        nextLandmark = {
          name: lm.name,
          remainingM: Math.max(0, Math.round(lm.distanceM - lapDistanceM)),
        };
      }
    }
  }

  return {
    distanceM: safeDist,
    lapDistanceM,
    lapNumber,
    elevationM: sample.elevationM,
    gradePct: sample.gradePct,
    progressPct: Math.min(100, (lapDistanceM / route.totalDistanceM) * 100),
    upcomingGradePct: ahead.gradePct,
    lat: sample.lat,
    lon: sample.lon,
    headingDeg: sample.headingDeg,
    nextLandmark,
    currentLandmark,
  };
}

function computeBearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const y = Math.sin(toRad(lon2 - lon1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lon2 - lon1));
  return (Math.atan2(y, x) * (180 / Math.PI) + 360) % 360;
}

/**
 * Exact deterministic compass heading (0..360 deg, 0=North, 90=East) for non-GPS synthetic routes.
 * Matches buildRoad3DPoints() in kinematics.ts AND server/internal/peloton/manager.go bit-for-bit
 * so player and online RoboPacer bots always experience the EXACT same headwind/tailwind!
 */
export function computeSyntheticRouteHeadingDeg(distanceM: number): number {
  const rad = Math.sin(distanceM * 0.0014) * 0.55 + Math.cos(distanceM * 0.0005) * 0.25;
  return Number((((((rad * 180) / Math.PI) % 360) + 360) % 360).toFixed(2));
}

function sampleRoutePoint(
  points: RoutePoint[],
  distanceM: number,
): { elevationM: number; gradePct: number; lat?: number; lon?: number; headingDeg?: number } {
  if (points.length === 1) {
    return {
      elevationM: points[0].elevationM,
      gradePct: points[0].gradePct,
      lat: points[0].lat,
      lon: points[0].lon,
      headingDeg: computeSyntheticRouteHeadingDeg(distanceM),
    };
  }
  if (distanceM <= points[0].distanceM) {
    const p0 = points[0];
    const p1 = points[1];
    return {
      elevationM: p0.elevationM,
      gradePct: p0.gradePct,
      lat: p0.lat,
      lon: p0.lon,
      headingDeg:
        p0.lat !== undefined && p0.lon !== undefined && p1.lat !== undefined && p1.lon !== undefined
          ? computeBearingDeg(p0.lat, p0.lon, p1.lat, p1.lon)
          : computeSyntheticRouteHeadingDeg(distanceM),
    };
  }
  const last = points[points.length - 1];
  if (distanceM >= last.distanceM) {
    const prev = points[points.length - 2];
    return {
      elevationM: last.elevationM,
      gradePct: last.gradePct,
      lat: last.lat,
      lon: last.lon,
      headingDeg:
        prev.lat !== undefined && prev.lon !== undefined && last.lat !== undefined && last.lon !== undefined
          ? computeBearingDeg(prev.lat, prev.lon, last.lat, last.lon)
          : computeSyntheticRouteHeadingDeg(distanceM),
    };
  }

  // Binary search for segment [lo, lo + 1]
  let lo = 0;
  let hi = points.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].distanceM <= distanceM) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const p0 = points[lo];
  const p1 = points[lo + 1];
  const span = Math.max(0.001, p1.distanceM - p0.distanceM);
  const t = (distanceM - p0.distanceM) / span;
  const elevationM = p0.elevationM + (p1.elevationM - p0.elevationM) * t;
  const gradePct = p0.gradePct + (p1.gradePct - p0.gradePct) * t;

  let lat: number | undefined;
  let lon: number | undefined;
  let headingDeg: number | undefined;
  if (p0.lat !== undefined && p0.lon !== undefined && p1.lat !== undefined && p1.lon !== undefined) {
    lat = p0.lat + (p1.lat - p0.lat) * t;
    lon = p0.lon + (p1.lon - p0.lon) * t;
    headingDeg = computeBearingDeg(p0.lat, p0.lon, p1.lat, p1.lon);
  } else {
    headingDeg = computeSyntheticRouteHeadingDeg(distanceM);
  }

  return {
    elevationM: Number(elevationM.toFixed(1)),
    gradePct: Number(gradePct.toFixed(1)),
    lat,
    lon,
    headingDeg,
  };
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Parse a GPX XML string into a normalized Route object with smoothed gradients.
 * Works in both Browser (DOMParser) and Node/Vitest (regex fallback).
 */
export function parseGpxToRoute(gpxXml: string, fallbackName = 'Imported GPX Route'): Route {
  const nameMatch = gpxXml.match(/<name[^>]*>([\s\S]*?)<\/name>/i);
  const rawName = nameMatch ? nameMatch[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim() : fallbackName;

  const rawPoints: Array<{ lat: number; lon: number; ele: number }> = [];
  const trkptRegex = /<trkpt\s+[^>]*lat=["']([^"']+)["'][^>]*lon=["']([^"']+)["'][^>]*>([\s\S]*?)<\/trkpt>/gi;
  const trkptAltRegex = /<trkpt\s+[^>]*lon=["']([^"']+)["'][^>]*lat=["']([^"']+)["'][^>]*>([\s\S]*?)<\/trkpt>/gi;

  let match: RegExpExecArray | null;
  while ((match = trkptRegex.exec(gpxXml)) !== null) {
    const lat = Number(match[1]);
    const lon = Number(match[2]);
    const eleMatch = match[3].match(/<ele[^>]*>([^<]+)<\/ele>/i);
    const ele = eleMatch ? Number(eleMatch[1]) : 0;
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      rawPoints.push({ lat, lon, ele: Number.isFinite(ele) ? ele : 0 });
    }
  }

  if (rawPoints.length === 0) {
    while ((match = trkptAltRegex.exec(gpxXml)) !== null) {
      const lon = Number(match[1]);
      const lat = Number(match[2]);
      const eleMatch = match[3].match(/<ele[^>]*>([^<]+)<\/ele>/i);
      const ele = eleMatch ? Number(eleMatch[1]) : 0;
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        rawPoints.push({ lat, lon, ele: Number.isFinite(ele) ? ele : 0 });
      }
    }
  }

  if (rawPoints.length < 2) {
    throw new Error('File GPX tidak valid atau memiliki kurang dari 2 trackpoint (<trkpt>).');
  }

  // Downsample to ~30m minimum spacing so gradients aren't noisy GPS spikes
  const points: RoutePoint[] = [];
  let cumulativeM = 0;
  let lastKept = rawPoints[0];

  points.push({
    distanceM: 0,
    elevationM: Number(lastKept.ele.toFixed(1)),
    gradePct: 0,
    lat: lastKept.lat,
    lon: lastKept.lon,
  });

  for (let i = 1; i < rawPoints.length; i++) {
    const cur = rawPoints[i];
    const segM = haversineMeters(lastKept.lat, lastKept.lon, cur.lat, cur.lon);
    const isLast = i === rawPoints.length - 1;
    if (segM < 25 && !isLast) continue;
    if (segM < 1) continue;

    cumulativeM += segM;
    const dEle = cur.ele - lastKept.ele;
    // Clamp unrealistic GPS elevation spikes to [-18%, +22%]
    const rawGrade = Math.max(-18, Math.min(22, (dEle / segM) * 100));

    points.push({
      distanceM: Math.round(cumulativeM),
      elevationM: Number(cur.ele.toFixed(1)),
      gradePct: Number(rawGrade.toFixed(1)),
      lat: cur.lat,
      lon: cur.lon,
    });
    lastKept = cur;
  }

  // Smooth grades with 3-point moving average for natural trainer feel
  for (let i = 1; i < points.length - 1; i++) {
    const smoothed = (points[i - 1].gradePct + points[i].gradePct * 2 + points[i + 1].gradePct) / 4;
    points[i].gradePct = Number(smoothed.toFixed(1));
  }
  if (points.length > 1) {
    points[0].gradePct = points[1].gradePct;
  }

  return buildRouteMetrics({
    id: `gpx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: rawName || fallbackName,
    description: `Imported GPX route (${(cumulativeM / 1000).toFixed(1)} km)`,
    isPreset: false,
    loopable: false,
    points,
    createdAt: Date.now(),
  });
}

export function buildRouteMetrics(
  base: Omit<Route, 'totalDistanceM' | 'elevationGainM' | 'maxGradePct' | 'avgGradePct'>,
): Route {
  let elevationGainM = 0;
  let maxGradePct = 0;
  let uphillWeightedSum = 0;
  let uphillDist = 0;

  for (let i = 1; i < base.points.length; i++) {
    const prev = base.points[i - 1];
    const cur = base.points[i];
    const dEle = cur.elevationM - prev.elevationM;
    const dDist = Math.max(0, cur.distanceM - prev.distanceM);
    if (dEle > 0) {
      elevationGainM += dEle;
      uphillWeightedSum += cur.gradePct * dDist;
      uphillDist += dDist;
    }
    if (cur.gradePct > maxGradePct) {
      maxGradePct = cur.gradePct;
    }
  }

  const totalDistanceM = base.points.length > 0 ? base.points[base.points.length - 1].distanceM : 0;
  const avgGradePct = uphillDist > 0 ? Number((uphillWeightedSum / uphillDist).toFixed(1)) : 0;

  return {
    ...base,
    totalDistanceM: Math.round(totalDistanceM),
    elevationGainM: Math.round(elevationGainM),
    maxGradePct: Number(maxGradePct.toFixed(1)),
    avgGradePct,
  };
}
