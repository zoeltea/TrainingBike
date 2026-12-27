import type { Route, RouteLandmark, RoutePoint } from '../../types/cycling';
import { buildRouteMetrics } from '../physics';

interface NominatimHit {
  lat: string;
  lon: string;
  display_name: string;
}

function parseCoordinateOrGoogleMapsLink(input: string): { lat: number; lon: number; label?: string } | null {
  const trimmed = input.trim();
  // Match Google Maps URL @lat,lon or ?q=lat,lon or !3dlat!4dlon
  const atMatch = trimmed.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (atMatch) {
    return { lat: Number(atMatch[1]), lon: Number(atMatch[2]) };
  }
  const bangMatch = trimmed.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (bangMatch) {
    return { lat: Number(bangMatch[1]), lon: Number(bangMatch[2]) };
  }
  // Match plain "lat, lon"
  const plainMatch = trimmed.match(/^(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)$/);
  if (plainMatch) {
    return { lat: Number(plainMatch[1]), lon: Number(plainMatch[2]) };
  }
  return null;
}

async function geocodePlace(query: string): Promise<{ lat: number; lon: number; label: string }> {
  const direct = parseCoordinateOrGoogleMapsLink(query);
  if (direct) {
    return { lat: direct.lat, lon: direct.lon, label: `${direct.lat.toFixed(4)}, ${direct.lon.toFixed(4)}` };
  }

  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Gagal mencari lokasi "${query}" (HTTP ${res.status}). Pastikan koneksi internet aktif saat membuat rute baru.`);
  }
  const hits = (await res.json()) as NominatimHit[];
  if (!hits || hits.length === 0) {
    throw new Error(`Lokasi "${query}" tidak ditemukan. Coba tulis lebih lengkap (contoh: "Rumah Sakit Hasan Sadikin Bandung") atau tempel koordinat/link Google Maps.`);
  }
  return {
    lat: Number(hits[0].lat),
    lon: Number(hits[0].lon),
    label: hits[0].display_name.split(',')[0].trim(),
  };
}

function haversineMeters(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const R = 6371000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Fetch a real-world road route + real DEM elevation profile from place names,
 * coordinates, or Google Maps links, then return an offline-ready Route for IndexedDB.
 */
export async function fetchRealWorldRoute(
  originInput: string,
  destinationInput: string,
  customName?: string,
): Promise<Route> {
  const start = await geocodePlace(originInput);
  const end = await geocodePlace(destinationInput);

  const osrmUrl =
    `https://router.project-osrm.org/route/v1/driving/` +
    `${start.lon},${start.lat};${end.lon},${end.lat}` +
    `?overview=full&geometries=geojson&steps=false`;

  const routeRes = await fetch(osrmUrl);
  if (!routeRes.ok) {
    throw new Error(`Layanan routing gagal (HTTP ${routeRes.status}).`);
  }
  const routeJson = (await routeRes.json()) as {
    routes?: Array<{ geometry: { coordinates: [number, number][] } }>;
  };

  const coords = routeJson.routes?.[0]?.geometry?.coordinates;
  if (!coords || coords.length < 2) {
    throw new Error('Tidak ditemukan jalur jalan raya antara dua titik tersebut.');
  }

  // Downsample to ~75m spacing (max ~250 points for long routes)
  let rawTotalM = 0;
  for (let i = 1; i < coords.length; i++) {
    rawTotalM += haversineMeters(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
  }
  const spacingM = Math.max(75, Math.round(rawTotalM / 220));

  const sampled: Array<{ lon: number; lat: number; distanceM: number }> = [
    { lon: coords[0][0], lat: coords[0][1], distanceM: 0 },
  ];
  let cumM = 0;
  let lastKeptM = 0;
  for (let i = 1; i < coords.length; i++) {
    cumM += haversineMeters(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
    if (cumM - lastKeptM >= spacingM || i === coords.length - 1) {
      sampled.push({ lon: coords[i][0], lat: coords[i][1], distanceM: Math.round(cumM) });
      lastKeptM = cumM;
    }
  }

  // Fetch real terrain elevations from Open-Meteo Copernicus DEM in batches of 90
  const elevations: number[] = [];
  for (let i = 0; i < sampled.length; i += 90) {
    const batch = sampled.slice(i, i + 90);
    const lats = batch.map((p) => p.lat.toFixed(6)).join(',');
    const lons = batch.map((p) => p.lon.toFixed(6)).join(',');
    const eleRes = await fetch(
      `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`,
    );
    if (!eleRes.ok) {
      throw new Error(`Gagal mengambil data elevasi (HTTP ${eleRes.status}).`);
    }
    const eleJson = (await eleRes.json()) as { elevation?: number[] };
    if (!eleJson.elevation) {
      throw new Error('Data elevasi tidak tersedia untuk wilayah tersebut.');
    }
    elevations.push(...eleJson.elevation);
  }

  // 3-pass Gaussian smoothing to remove 90m DEM quantization spikes
  let ele = [...elevations];
  for (let pass = 0; pass < 3; pass++) {
    const next = [...ele];
    for (let i = 1; i < ele.length - 1; i++) {
      const e2m = ele[Math.max(0, i - 2)];
      const e1m = ele[i - 1];
      const e0 = ele[i];
      const e1p = ele[i + 1];
      const e2p = ele[Math.min(ele.length - 1, i + 2)];
      next[i] = (e2m + 4 * e1m + 6 * e0 + 4 * e1p + e2p) / 16;
    }
    ele = next;
  }

  const points: RoutePoint[] = sampled.map((p, i) => {
    let grade = 0;
    if (i > 0) {
      const dD = Math.max(1, p.distanceM - sampled[i - 1].distanceM);
      const dE = ele[i] - ele[i - 1];
      grade = Math.max(-12, Math.min(18, (dE / dD) * 100));
    }
    return {
      distanceM: p.distanceM,
      elevationM: Number(ele[i].toFixed(1)),
      gradePct: Number(grade.toFixed(1)),
      lat: Number(p.lat.toFixed(6)),
      lon: Number(p.lon.toFixed(6)),
    };
  });
  if (points.length > 1) {
    points[0].gradePct = points[1].gradePct;
  }

  const landmarks: RouteLandmark[] = [
    { name: `${start.label} (Start)`, distanceM: 0, lat: points[0].lat, lon: points[0].lon },
    {
      name: `${end.label} (Finish)`,
      distanceM: points[points.length - 1].distanceM,
      lat: points[points.length - 1].lat,
      lon: points[points.length - 1].lon,
    },
  ];

  return buildRouteMetrics({
    id: `map-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: customName?.trim() || `${start.label} → ${end.label}`,
    description: `Rute jalan raya nyata dari ${start.label} ke ${end.label} (tersimpan offline dengan koordinat GPS & profil tanjakan asli).`,
    isPreset: false,
    loopable: false,
    points,
    landmarks,
    createdAt: Date.now(),
  });
}
