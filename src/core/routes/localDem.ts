import type { RoutePoint } from '../../types/cycling';

export interface LocalDemGrid {
  version: number;
  scale: number;
  width: number;
  height: number;
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
  /** Quantized elevation values (divide by `scale` to get meters) */
  data: Int16Array;
}

const DEM_URL = './dem/bandung_raya_dem.tbdem';

let cachedGridPromise: Promise<LocalDemGrid> | null = null;

async function gunzipIfNeeded(raw: Uint8Array): Promise<Uint8Array> {
  // Check gzip magic bytes (0x1F 0x8B)
  const isGzip = raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b;
  if (!isGzip) return raw;

  if (typeof DecompressionStream !== 'undefined') {
    const copy = new Uint8Array(raw);
    const stream = new Blob([copy.buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
    const decompressed = await new Response(stream).arrayBuffer();
    return new Uint8Array(decompressed);
  }

  // Node.js fallback (Vitest / SSR)
  const { gunzipSync } = await import('node:zlib');
  const buf = gunzipSync(raw);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

/**
 * Decode a `TBDM` v1 binary buffer (32-byte header + row-wise delta-encoded Int16 grid).
 */
export function parseLocalDemBuffer(bytes: Uint8Array): LocalDemGrid {
  if (bytes.byteLength < 32) {
    throw new Error('File DEM lokal tidak valid (terlalu kecil).');
  }
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== 'TBDM') {
    throw new Error(`Header DEM lokal tidak dikenal: "${magic}".`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint16(4, true);
  const scale = Math.max(1, view.getUint16(6, true));
  const width = view.getUint32(8, true);
  const height = view.getUint32(12, true);
  const minLat = view.getFloat32(16, true);
  const maxLat = view.getFloat32(20, true);
  const minLon = view.getFloat32(24, true);
  const maxLon = view.getFloat32(28, true);

  const totalCells = width * height;
  if (bytes.byteLength < 32 + totalCells * 2) {
    throw new Error('File DEM lokal terpotong / korup.');
  }

  const data = new Int16Array(totalCells);
  let byteOffset = 32;
  for (let r = 0; r < height; r++) {
    const rowBase = r * width;
    let acc = 0;
    for (let c = 0; c < width; c++) {
      const delta = view.getInt16(byteOffset, true);
      byteOffset += 2;
      acc += delta;
      data[rowBase + c] = acc;
    }
  }

  return {
    version,
    scale,
    width,
    height,
    minLat,
    maxLat,
    minLon,
    maxLon,
    data,
  };
}

async function fetchRawDemBytes(): Promise<Uint8Array> {
  // Browser / Electron renderer runtime
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    const res = await fetch(DEM_URL);
    if (!res.ok) {
      throw new Error(`Gagal memuat data elevasi DEM lokal (${DEM_URL}, HTTP ${res.status}).`);
    }
    return new Uint8Array(await res.arrayBuffer());
  }

  // Node.js / Vitest test runtime: load directly from workspace public/dem/
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const diskPath = path.resolve(process.cwd(), 'public', 'dem', 'bandung_raya_dem.tbdem');
  const buf = await fs.readFile(diskPath);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

/**
 * Load and cache the offline Bandung Raya local SRTM DEM grid (~50m spacing, 1.93M elevation points).
 */
export function loadLocalDemGrid(): Promise<LocalDemGrid> {
  if (!cachedGridPromise) {
    cachedGridPromise = (async () => {
      const raw = await fetchRawDemBytes();
      const plain = await gunzipIfNeeded(raw);
      return parseLocalDemBuffer(plain);
    })().catch((err) => {
      cachedGridPromise = null;
      throw err;
    });
  }
  return cachedGridPromise;
}

export function isPointInsideLocalDem(grid: LocalDemGrid, lat: number, lon: number): boolean {
  return (
    lat >= grid.minLat &&
    lat <= grid.maxLat &&
    lon >= grid.minLon &&
    lon <= grid.maxLon
  );
}

/**
 * Bilinearly interpolate terrain elevation (meters) from the local SRTM DEM grid.
 * Returns null if `(lat, lon)` lies outside the local DEM bounds.
 */
export function sampleLocalElevationM(
  grid: LocalDemGrid,
  lat: number,
  lon: number,
): number | null {
  if (!isPointInsideLocalDem(grid, lat, lon)) return null;

  const rf = ((lat - grid.minLat) / (grid.maxLat - grid.minLat)) * (grid.height - 1);
  const cf = ((lon - grid.minLon) / (grid.maxLon - grid.minLon)) * (grid.width - 1);

  const r0 = Math.max(0, Math.min(grid.height - 2, Math.floor(rf)));
  const c0 = Math.max(0, Math.min(grid.width - 2, Math.floor(cf)));
  const fr = Math.max(0, Math.min(1, rf - r0));
  const fc = Math.max(0, Math.min(1, cf - c0));

  const w = grid.width;
  const invScale = 1 / grid.scale;
  const v00 = grid.data[r0 * w + c0] * invScale;
  const v10 = grid.data[r0 * w + c0 + 1] * invScale;
  const v01 = grid.data[(r0 + 1) * w + c0] * invScale;
  const v11 = grid.data[(r0 + 1) * w + c0 + 1] * invScale;

  const top = v00 * (1 - fc) + v10 * fc;
  const bot = v01 * (1 - fc) + v11 * fc;
  return top * (1 - fr) + bot * fr;
}

/**
 * Distance-aware Gaussian smoothing (includes endpoints!) so 50m DEM quantization noise is
 * smoothly filtered without stair-stepping or artificial spikes at route start/finish.
 */
export function smoothElevationsByDistance(
  distancesM: number[],
  rawElevationsM: number[],
  sigmaM = 55,
): number[] {
  const n = rawElevationsM.length;
  if (n < 3) return [...rawElevationsM];

  const radiusM = sigmaM * 2.5;
  const invTwoSigmaSq = 1 / (2 * sigmaM * sigmaM);
  const out = new Array<number>(n);

  for (let i = 0; i < n; i++) {
    const di = distancesM[i];
    let num = 0;
    let den = 0;

    // Walk backward within radiusM
    for (let j = i; j >= 0; j--) {
      const dd = di - distancesM[j];
      if (dd > radiusM) break;
      const w = Math.exp(-(dd * dd) * invTwoSigmaSq);
      num += rawElevationsM[j] * w;
      den += w;
    }
    // Walk forward within radiusM
    for (let j = i + 1; j < n; j++) {
      const dd = distancesM[j] - di;
      if (dd > radiusM) break;
      const w = Math.exp(-(dd * dd) * invTwoSigmaSq);
      num += rawElevationsM[j] * w;
      den += w;
    }

    out[i] = den > 0 ? num / den : rawElevationsM[i];
  }

  return out;
}

/**
 * Compute smooth elevation & realistic gradient profile (`RoutePoint[]`) for a sequence of
 * sampled `{ lat, lon, distanceM }` points using 100% LOCAL SRTM DEM data (zero Open-Meteo calls!).
 */
export async function computeRoutePointsWithLocalDem(
  sampled: Array<{ lon: number; lat: number; distanceM: number }>,
): Promise<RoutePoint[]> {
  if (sampled.length === 0) return [];
  const grid = await loadLocalDemGrid();

  let coveredCount = 0;
  const rawElevations: Array<number | null> = sampled.map((p) => {
    const ele = sampleLocalElevationM(grid, p.lat, p.lon);
    if (ele !== null) coveredCount++;
    return ele;
  });

  if (coveredCount === 0) {
    throw new Error(
      `Koordinat rute berada di luar cakupan data elevasi DEM lokal Bandung Raya ` +
        `(lat ${grid.minLat.toFixed(2)}..${grid.maxLat.toFixed(2)}, lon ${grid.minLon.toFixed(2)}..${grid.maxLon.toFixed(2)}).`,
    );
  }

  // If a route briefly touches the edge of the DEM bounding box, clamp edge points to nearest valid sample
  const filledElevations: number[] = new Array(sampled.length);
  let lastValid = rawElevations.find((v) => v !== null) ?? 720;
  for (let i = 0; i < sampled.length; i++) {
    if (rawElevations[i] !== null) {
      lastValid = rawElevations[i]!;
    }
    filledElevations[i] = lastValid;
  }

  const distances = sampled.map((p) => p.distanceM);
  const smoothed = smoothElevationsByDistance(distances, filledElevations, 55);

  const points: RoutePoint[] = sampled.map((p, i) => {
    let grade = 0;
    if (i > 0) {
      const dD = Math.max(1, p.distanceM - sampled[i - 1].distanceM);
      const dE = smoothed[i] - smoothed[i - 1];
      // Realistic road cycling slope clamp [-20%, +25%] (handles steep climbs like Bukit Moko / Punclut)
      grade = Math.max(-20, Math.min(25, (dE / dD) * 100));
    }
    return {
      distanceM: p.distanceM,
      elevationM: Number(smoothed[i].toFixed(1)),
      gradePct: Number(grade.toFixed(1)),
      lat: Number(p.lat.toFixed(6)),
      lon: Number(p.lon.toFixed(6)),
    };
  });

  if (points.length > 1) {
    points[0].gradePct = points[1].gradePct;
  }

  return points;
}
