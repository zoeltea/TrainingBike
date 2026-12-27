import type { ActivityRecord, Route, TelemetryPoint } from '../../types/cycling';
import { getRouteStateAtDistance } from '../physics';

export interface ActivityGpsStatus {
  hasGps: boolean;
  hasMovement: boolean;
  gpsPointCount: number;
  latSpanDeg: number;
  lonSpanDeg: number;
  totalDistanceM: number;
}

/**
 * Inspect whether an ActivityRecord already contains a valid, non-static GPS track
 * that platforms like Strava will render as a map.
 */
export function inspectActivityGps(activity: ActivityRecord): ActivityGpsStatus {
  let gpsPointCount = 0;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;

  for (const p of activity.points) {
    if (
      typeof p.lat === 'number' &&
      typeof p.lon === 'number' &&
      Number.isFinite(p.lat) &&
      Number.isFinite(p.lon) &&
      Math.abs(p.lat) <= 90 &&
      Math.abs(p.lon) <= 180 &&
      !(p.lat === 0 && p.lon === 0)
    ) {
      gpsPointCount++;
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lon < minLon) minLon = p.lon;
      if (p.lon > maxLon) maxLon = p.lon;
    }
  }

  const latSpanDeg = gpsPointCount >= 2 ? maxLat - minLat : 0;
  const lonSpanDeg = gpsPointCount >= 2 ? maxLon - minLon : 0;
  // ~0.00005 deg is ~5.5 meters of real map displacement
  const hasMovement = gpsPointCount >= 2 && (latSpanDeg > 0.00005 || lonSpanDeg > 0.00005);

  return {
    hasGps: gpsPointCount >= 2,
    hasMovement,
    gpsPointCount,
    latSpanDeg,
    lonSpanDeg,
    totalDistanceM: activity.summary.distanceM,
  };
}

/**
 * Check if a Route carries real geographic GPS coordinates.
 */
export function routeHasGps(route: Route): boolean {
  return (
    route.points.length >= 2 &&
    route.points.some(
      (p) =>
        typeof p.lat === 'number' &&
        typeof p.lon === 'number' &&
        Number.isFinite(p.lat) &&
        Number.isFinite(p.lon),
    )
  );
}

/**
 * Find the best GPS-enabled route matching an activity (by routeId, routeName, or title),
 * falling back to RS Hasan Sadikin → Lembang or the first GPS route available.
 */
export function findBestGpsRouteForActivity(
  activity: ActivityRecord,
  routes: Route[],
): Route | undefined {
  const gpsRoutes = routes.filter(routeHasGps);
  if (gpsRoutes.length === 0) return undefined;

  if (activity.routeId) {
    const byId = gpsRoutes.find((r) => r.id === activity.routeId);
    if (byId) return byId;
  }

  const needle = `${activity.routeName ?? ''} ${activity.title}`.toLowerCase();
  if (needle.trim()) {
    const byName = gpsRoutes.find((r) => {
      const rn = r.name.toLowerCase();
      return needle.includes(rn) || rn.includes((activity.routeName ?? '').toLowerCase() || '___');
    });
    if (byName) return byName;

    // Keyword hints for Bandung routes
    if (needle.includes('tangkuban')) {
      const m = gpsRoutes.find((r) => r.id === 'preset-bandung-tangkuban');
      if (m) return m;
    }
    if (needle.includes('cartil') || needle.includes('caringin')) {
      const m = gpsRoutes.find((r) => r.id === 'preset-bandung-cartil');
      if (m) return m;
    }
    if (needle.includes('ciwidey') || needle.includes('soreang')) {
      const m = gpsRoutes.find((r) => r.id === 'preset-bandung-ciwidey');
      if (m) return m;
    }
    if (needle.includes('kbp') || needle.includes('cimahi')) {
      const m = gpsRoutes.find((r) => r.id === 'preset-bandung-kbp-gasibu');
      if (m) return m;
    }
    if (needle.includes('jatinangor') || needle.includes('ujungberung')) {
      const m = gpsRoutes.find((r) => r.id === 'preset-bandung-jatinangor');
      if (m) return m;
    }
    if (needle.includes('hasan sadikin') || needle.includes('lembang') || needle.includes('rshs')) {
      const m = gpsRoutes.find((r) => r.id === 'preset-rshs-lembang');
      if (m) return m;
    }
  }

  return gpsRoutes.find((r) => r.id === 'preset-rshs-lembang') ?? gpsRoutes[0];
}

/**
 * Project GPS coordinates from a Route onto every TelemetryPoint using each point's cumulative distanceM.
 * If the recorded distanceM is 0 for every point (e.g., stationary ERG session without speed),
 * synthesizes realistic distance progression from power/speed so the virtual GPS track still moves cleanly.
 */
export function enrichActivityWithRouteGps(activity: ActivityRecord, route: Route): ActivityRecord {
  if (!routeHasGps(route) || activity.points.length === 0) {
    return activity;
  }

  const maxRecordedDist = activity.points.reduce((mx, p) => Math.max(mx, p.distanceM || 0), 0);
  const synthesizeDist = maxRecordedDist < 10;
  let synthDistM = 0;

  const enrichedPoints: TelemetryPoint[] = activity.points.map((p, idx) => {
    let distM = p.distanceM;
    if (synthesizeDist) {
      const speedMs = p.speedKmh > 0.5 ? p.speedKmh / 3.6 : p.powerW > 10 ? 7.5 : 5.0;
      const dt = idx === 0 ? 0 : Math.max(1, Math.round((p.timestamp - activity.points[idx - 1].timestamp) / 1000));
      synthDistM += speedMs * dt;
      distM = Number(synthDistM.toFixed(1));
    }

    // Wrap cleanly along route if activity distance exceeds a non-loopable route's total length
    const effectiveDistM =
      route.totalDistanceM > 0 && distM > route.totalDistanceM
        ? distM % route.totalDistanceM
        : distM;

    const rs = getRouteStateAtDistance(route, effectiveDistM);
    const hasExistingElev = Number.isFinite(p.elevationM) && p.elevationM !== 0;

    return {
      ...p,
      distanceM: distM,
      lat: rs.lat,
      lon: rs.lon,
      elevationM: hasExistingElev ? p.elevationM : rs.elevationM,
      gradePct: Number.isFinite(p.gradePct) && p.gradePct !== 0 ? p.gradePct : rs.gradePct,
    };
  });

  const finalDistanceM = synthesizeDist ? Math.round(synthDistM) : activity.summary.distanceM;

  return {
    ...activity,
    routeId: activity.routeId ?? route.id,
    routeName: activity.routeName ?? route.name,
    summary: {
      ...activity.summary,
      distanceM: finalDistanceM,
    },
    points: enrichedPoints,
  };
}

/**
 * Convert an ActivityRecord's GPS points into a lightweight Route object so RouteMapView
 * can render an exact preview of the uploaded GPS map track.
 */
export function buildPreviewRouteFromActivity(activity: ActivityRecord): Route | null {
  const gpsPts = activity.points.filter(
    (p) => typeof p.lat === 'number' && typeof p.lon === 'number' && Number.isFinite(p.lat) && Number.isFinite(p.lon),
  );
  if (gpsPts.length < 2) return null;

  // Downsample to max ~250 points for smooth instant rendering in History preview
  const step = Math.max(1, Math.floor(gpsPts.length / 250));
  const sampled: Route['points'] = [];
  for (let i = 0; i < gpsPts.length; i += step) {
    const p = gpsPts[i];
    sampled.push({
      distanceM: p.distanceM,
      elevationM: p.elevationM,
      gradePct: p.gradePct,
      lat: p.lat,
      lon: p.lon,
    });
  }
  const last = gpsPts[gpsPts.length - 1];
  if (sampled[sampled.length - 1]?.distanceM !== last.distanceM) {
    sampled.push({
      distanceM: last.distanceM,
      elevationM: last.elevationM,
      gradePct: last.gradePct,
      lat: last.lat,
      lon: last.lon,
    });
  }

  return {
    id: `preview-${activity.id}`,
    name: activity.routeName || activity.title,
    description: 'Pratinjau jejak GPS yang akan tampil di Strava / Intervals.icu',
    isPreset: false,
    loopable: false,
    totalDistanceM: Math.max(1, activity.summary.distanceM),
    elevationGainM: activity.summary.elevationGainM,
    maxGradePct: Math.max(...sampled.map((p) => p.gradePct), 0),
    avgGradePct: 0,
    points: sampled,
    createdAt: activity.startedAt,
  };
}
