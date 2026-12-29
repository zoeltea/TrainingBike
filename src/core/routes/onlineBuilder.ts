import type { OpenMapNode } from './bandungNetworkData';
import type { Route, RouteLandmark, SavedLocation } from '../../types/cycling';
import { buildRouteMetrics } from '../physics';
import { computeRoutePointsWithLocalDem } from './localDem';
import { buildSavedLocationFromSearch } from './locationClassifier';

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

interface ResolvedPlace {
  lat: number;
  lon: number;
  label: string;
  displayName?: string;
  geocodedQuery?: string;
}

async function geocodePlace(
  query: string | OpenMapNode | SavedLocation,
  signal?: AbortSignal,
): Promise<ResolvedPlace> {
  if (typeof query !== 'string') {
    return { lat: query.lat, lon: query.lon, label: query.name };
  }
  const direct = parseCoordinateOrGoogleMapsLink(query);
  if (direct) {
    return {
      lat: direct.lat,
      lon: direct.lon,
      label: `${direct.lat.toFixed(4)}, ${direct.lon.toFixed(4)}`,
      displayName: `${direct.lat.toFixed(4)}, ${direct.lon.toFixed(4)}`,
      geocodedQuery: query,
    };
  }

  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    signal,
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
    displayName: hits[0].display_name,
    geocodedQuery: query,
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

function isSurapatiMokoLeg(aLabel: string, bLabel: string): boolean {
  const pair = [aLabel.toLowerCase(), bLabel.toLowerCase()];
  return (
    pair.some((s) => s.includes('surapati core')) &&
    pair.some((s) => s.includes('bukit moko'))
  );
}

/**
 * Build the OSRM semicolon-separated coordinate list for 2..N stops,
 * inserting the Jalan Padasuka waypoint between any consecutive Surapati Core <-> Bukit Moko leg when requested.
 */
export function buildMultiStopOsrmCoords(
  places: Array<{ lat: number; lon: number; label: string }>,
  viaPadasuka = false,
): string {
  const parts: string[] = [];
  for (let i = 0; i < places.length; i++) {
    const p = places[i];
    parts.push(`${p.lon},${p.lat}`);
    if (viaPadasuka && i < places.length - 1 && isSurapatiMokoLeg(p.label, places[i + 1].label)) {
      // Stay on Jalan Padasuka outside the entrance to Saung Angklung Udjo.
      parts.push('107.654332,-6.898844');
    }
  }
  return parts.join(';');
}

/**
 * Fetch a real-world multi-stop road route (A -> B -> C -> ... -> N) + 100% LOCAL SRTM DEM elevation profile
 * from place names, coordinates, Google Maps links, or saved Bandung Raya nodes.
 */
export async function fetchRealWorldMultiStopRoute(
  stopsInput: Array<string | OpenMapNode | SavedLocation>,
  customName?: string,
  viaPadasuka = false,
  signal?: AbortSignal,
  onLocationGeocoded?: (saved: SavedLocation) => void,
): Promise<Route> {
  if (stopsInput.length < 2) {
    throw new Error('Minimal dibutuhkan 2 titik (Titik Awal dan Tujuan).');
  }

  const resolved: ResolvedPlace[] = [];
  for (const stop of stopsInput) {
    const place = await geocodePlace(stop, signal);
    resolved.push(place);
    if (onLocationGeocoded && place.geocodedQuery) {
      onLocationGeocoded(
        buildSavedLocationFromSearch({
          query: place.geocodedQuery,
          label: place.label,
          displayName: place.displayName,
          lat: place.lat,
          lon: place.lon,
        }),
      );
    }
  }

  const coordList = buildMultiStopOsrmCoords(resolved, viaPadasuka);
  const osrmUrl =
    `https://router.project-osrm.org/route/v1/driving/` +
    `${coordList}` +
    `?overview=full&geometries=geojson&steps=true`;

  const routeRes = await fetch(osrmUrl, { signal });
  if (!routeRes.ok) {
    throw new Error(`Layanan routing gagal (HTTP ${routeRes.status}).`);
  }
  const routeJson = (await routeRes.json()) as {
    routes?: Array<{
      distance?: number;
      geometry: { coordinates: [number, number][] };
      legs?: Array<{ distance?: number; steps: Array<{ name: string; distance: number }> }>;
    }>;
  };

  const osrmRoute = routeJson.routes?.[0];
  const coords = osrmRoute?.geometry?.coordinates;
  if (!coords || coords.length < 2) {
    throw new Error('Tidak ditemukan jalur jalan raya yang menghubungkan seluruh titik tersebut.');
  }

  // Downsample smoothly (min 15m spacing, up to ~280 points for multi-stop routes)
  let rawTotalM = 0;
  for (let i = 1; i < coords.length; i++) {
    rawTotalM += haversineMeters(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
  }
  const spacingM = Math.max(15, Math.round(rawTotalM / 280));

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

  // Compute real terrain elevations 100% locally from bundled SRTM DEM grid (no Open-Meteo API calls!)
  const points = await computeRoutePointsWithLocalDem(sampled);
  const finalTotalDistM = points[points.length - 1]?.distanceM ?? 0;

  const legs = osrmRoute?.legs ?? [];
  const roadSegments: NonNullable<Route['roadSegments']> = [];
  for (const leg of legs) {
    for (const step of leg.steps) {
      if (step.distance <= 0) continue;
      const name = step.name.trim() || 'Jalan tanpa nama';
      const previous = roadSegments[roadSegments.length - 1];
      if (previous?.name === name) {
        previous.distanceM += step.distance;
      } else {
        roadSegments.push({ name, distanceM: step.distance });
      }
    }
  }

  // Map every stop (Start -> Tujuan 1 -> Tujuan 2 -> ... -> Finish) onto cumulative distance
  const totalOsrmDist = legs.reduce((acc, l) => acc + (l.distance ?? 0), 0);
  const distScale = totalOsrmDist > 0 ? finalTotalDistM / totalOsrmDist : 1;
  const landmarks: RouteLandmark[] = [];

  let legCursor = 0;
  let cumOsrmM = 0;
  for (let i = 0; i < resolved.length; i++) {
    const p = resolved[i];
    const roleTag =
      i === 0 ? 'Start' : i === resolved.length - 1 ? 'Finish' : `Tujuan ${i}`;
    if (i > 0) {
      const prev = resolved[i - 1];
      const extraViaLegs = viaPadasuka && isSurapatiMokoLeg(prev.label, p.label) ? 2 : 1;
      for (let k = 0; k < extraViaLegs && legCursor < legs.length; k++) {
        cumOsrmM += legs[legCursor]?.distance ?? 0;
        legCursor++;
      }
    }
    const distM =
      i === 0
        ? 0
        : i === resolved.length - 1
          ? finalTotalDistM
          : Math.min(finalTotalDistM, Math.round(cumOsrmM * distScale));
    landmarks.push({
      name: `${p.label} (${roleTag})`,
      distanceM: distM,
      lat: Number(p.lat.toFixed(6)),
      lon: Number(p.lon.toFixed(6)),
    });
  }

  const shortNames = resolved.map((p) => p.label.split(' / ')[0].split(' (')[0].trim());
  const defaultTitle = shortNames.join(' → ');
  const usedPadasuka =
    viaPadasuka &&
    resolved.some((p, idx) => idx < resolved.length - 1 && isSurapatiMokoLeg(p.label, resolved[idx + 1].label));

  return buildRouteMetrics({
    id: `map-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: customName?.trim() || defaultTitle,
    description: `Rute jalan raya nyata ${shortNames.join(' → ')}${usedPadasuka ? ' (via Padasuka)' : ''} (elevasi dihitung 100% dari DEM SRTM lokal).`,
    isPreset: false,
    loopable: false,
    points,
    landmarks,
    roadSegments,
    createdAt: Date.now(),
  });
}

/**
 * Fetch a real-world 2-point road route + local SRTM DEM elevation profile.
 */
export async function fetchRealWorldRoute(
  originInput: string | OpenMapNode | SavedLocation,
  destinationInput: string | OpenMapNode | SavedLocation,
  customName?: string,
  viaPadasuka = false,
  signal?: AbortSignal,
  onLocationGeocoded?: (saved: SavedLocation) => void,
): Promise<Route> {
  return fetchRealWorldMultiStopRoute(
    [originInput, destinationInput],
    customName,
    viaPadasuka,
    signal,
    onLocationGeocoded,
  );
}
