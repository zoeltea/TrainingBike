import { db } from '../../db/database';
import type { Route } from '../../types/cycling';

export interface TbMapPack {
  format: 'trainingbike-map-pack';
  version: 1;
  exportedAt: number;
  routes: Route[];
}

const memoryTileUrlCache = new Map<string, string>();

export function makeTileCacheKey(layer: 'roadmap' | 'hybrid', z: number, x: number, y: number): string {
  return `${layer}/${z}/${x}/${y}`;
}

export function getGoogleTileUrl(layer: 'roadmap' | 'hybrid', z: number, x: number, y: number): string {
  const lyrs = layer === 'hybrid' ? 'y' : 'm';
  return `https://mt1.google.com/vt/lyrs=${lyrs}&x=${x}&y=${y}&z=${z}&hl=id`;
}

function latLonToTileCoord(lat: number, lon: number, zoom: number): { x: number; y: number } {
  const n = Math.pow(2, zoom);
  const x = Math.floor(((lon + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return { x, y };
}

/**
 * Look up a map tile from IndexedDB offline cache (returns blob URL if cached).
 */
export async function getCachedTileUrl(
  layer: 'roadmap' | 'hybrid',
  z: number,
  x: number,
  y: number,
): Promise<string | null> {
  const key = makeTileCacheKey(layer, z, x, y);
  const inMem = memoryTileUrlCache.get(key);
  if (inMem) return inMem;

  const rec = await db.mapTiles.get(key);
  if (!rec) return null;

  const url = URL.createObjectURL(rec.blob);
  memoryTileUrlCache.set(key, url);
  return url;
}

/**
 * Download and store map tiles along a GPS route corridor into IndexedDB
 * so the route's road/satellite map works 100% offline later!
 */
export async function cacheRouteMapTiles(
  route: Route,
  layer: 'roadmap' | 'hybrid' = 'roadmap',
  zoomLevels: number[] = [13, 14, 15],
  onProgress?: (done: number, total: number) => void,
): Promise<{ cached: number; failed: number }> {
  const gpsPts = route.points.filter((p) => p.lat !== undefined && p.lon !== undefined);
  if (gpsPts.length === 0) return { cached: 0, failed: 0 };

  const uniqueTiles = new Map<string, { z: number; x: number; y: number }>();

  for (const z of zoomLevels) {
    for (const p of gpsPts) {
      const center = latLonToTileCoord(p.lat!, p.lon!, z);
      // Include 1-tile padding around the road corridor at z <= 14
      const pad = z <= 14 ? 1 : 0;
      for (let dx = -pad; dx <= pad; dx++) {
        for (let dy = -pad; dy <= pad; dy++) {
          const x = center.x + dx;
          const y = center.y + dy;
          const key = makeTileCacheKey(layer, z, x, y);
          if (!uniqueTiles.has(key)) {
            uniqueTiles.set(key, { z, x, y });
          }
        }
      }
    }
  }

  const list = Array.from(uniqueTiles.entries());
  let cached = 0;
  let failed = 0;
  let done = 0;

  for (const [key, t] of list) {
    const existing = await db.mapTiles.get(key);
    if (existing) {
      cached++;
      done++;
      onProgress?.(done, list.length);
      continue;
    }

    try {
      const res = await fetch(getGoogleTileUrl(layer, t.z, t.x, t.y));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      await db.mapTiles.put({
        key,
        layer,
        z: t.z,
        x: t.x,
        y: t.y,
        blob,
        savedAt: Date.now(),
      });
      cached++;
    } catch {
      failed++;
    }
    done++;
    onProgress?.(done, list.length);
  }

  return { cached, failed };
}

export async function getOfflineTileCacheStats(): Promise<{ tileCount: number; approxMb: number }> {
  const all = await db.mapTiles.toArray();
  const totalBytes = all.reduce((sum, item) => sum + (item.blob?.size ?? 0), 0);
  return {
    tileCount: all.length,
    approxMb: Number((totalBytes / (1024 * 1024)).toFixed(2)),
  };
}

/**
 * Export one or more routes into a portable offline .tbmap JSON package
 * (shareable between Windows Desktop and Android without internet).
 */
export function exportRoutesToTbMap(routes: Route[]): string {
  const pack: TbMapPack = {
    format: 'trainingbike-map-pack',
    version: 1,
    exportedAt: Date.now(),
    routes: routes.map((r) => ({ ...r, isPreset: false })),
  };
  return JSON.stringify(pack, null, 2);
}

/**
 * Parse and validate an imported .tbmap file into offline Route records.
 */
export function parseTbMapFile(rawText: string): Route[] {
  const parsed = JSON.parse(rawText) as Partial<TbMapPack>;
  if (parsed.format !== 'trainingbike-map-pack' || !Array.isArray(parsed.routes)) {
    throw new Error('Format file .tbmap tidak valid.');
  }
  const now = Date.now();
  const valid = parsed.routes
    .filter((r) => r && typeof r.name === 'string' && Array.isArray(r.points) && r.points.length >= 2)
    .map((r, idx) => ({
      ...r,
      id: `tbmap-${now}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
      isPreset: false,
      createdAt: r.createdAt || now,
    }));

  if (valid.length === 0) {
    throw new Error('Tidak ditemukan rute valid di dalam file .tbmap.');
  }
  return valid;
}
