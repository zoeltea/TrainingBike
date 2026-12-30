import { db } from '../../db/database';
import { getApiBaseUrl } from '../online/config';
import type { WorldOriginSpec } from './worldOrigin';

export interface WorldCustomPropOverride {
  id: string;
  worldId: string;
  chunkKey: string;
  assetId: string;
  lat: number;
  lon: number;
  eleM: number;
  yawDeg: number;
  scale: number;
  lod: number;
  label?: string;
}

export interface WorldChunkIndexMeta {
  /** Short content hash */
  h: string;
  /** Gzipped bytes */
  b: number;
  /** Prop count */
  p: number;
  /** Flora count */
  f: number;
  /** 1 if chunk directly contains road geometry, 0 if surrounding terrain ring */
  r: number;
}

export interface CanonicalWorldManifest {
  worldId: string;
  version: string;
  origin: WorldOriginSpec;
  chunkSizeM: number;
  terrainGridN: number;
  assets: string[];
  chunks: Record<string, WorldChunkIndexMeta>;
  liveOverrides?: WorldCustomPropOverride[];
}

/**
 * Compact 1 km x 1 km baked world chunk payload:
 * - h: `n * n` terrain heights in tenths of a 3D meter (`y = val / 10`)
 * - p: `[assetIdx, x10, y10, z10, yaw100, scale100, lod]`
 * - f: `[typeIdx(0=pine,1=broad,2=bush), x10, y10, z10, scale100, rot100, colIdx, lod]`
 */
export interface CanonicalWorldChunk {
  gx: number;
  gz: number;
  n: number;
  h: number[];
  p: Array<[number, number, number, number, number, number, number]>;
  f: Array<[number, number, number, number, number, number, number, number]>;
}

const LOCAL_WORLD_BASE = './world/bandung_v1';

let memoryManifest: CanonicalWorldManifest | null = null;
let manifestLoadPromise: Promise<CanonicalWorldManifest> | null = null;
let preferServerWorld = false;
const memoryChunks = new Map<string, CanonicalWorldChunk>();
const inflightChunks = new Map<string, Promise<CanonicalWorldChunk | null>>();

export function getCachedBandungManifest(): CanonicalWorldManifest | null {
  return memoryManifest;
}

export function getCachedBandungChunk(chunkKey: string): CanonicalWorldChunk | null {
  return memoryChunks.get(chunkKey) ?? null;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  headers?: Record<string, string>,
  timeoutMs = 3500,
): Promise<{ status: number; data: T | null; etag?: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    const etag = res.headers.get('ETag') ?? undefined;
    if (res.status === 304) {
      return { status: 304, data: null, etag };
    }
    if (!res.ok) {
      return { status: res.status, data: null, etag };
    }
    const data = (await res.json()) as T;
    return { status: res.status, data, etag };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Load the Canonical Bandung Raya World Manifest:
 * - Online: validates ETag against Go server (`GET /api/v1/world/bandung/manifest`) & persists in IndexedDB
 * - Offline / Server unavailable: seamlessly serves cached IndexedDB manifest or bundled `./world/bandung_v1/manifest.json`
 * - Node / Vitest: reads straight from `public/world/bandung_v1/manifest.json`
 */
export async function loadBandungWorldManifest(forceRefresh = false): Promise<CanonicalWorldManifest> {
  if (memoryManifest && !forceRefresh) return memoryManifest;
  if (manifestLoadPromise && !forceRefresh) return manifestLoadPromise;

  manifestLoadPromise = (async () => {
    // Node.js / Vitest fast path
    if (typeof window === 'undefined') {
      const fs = await import('node:fs/promises');
      const path = await import('node:path');
      const raw = await fs.readFile(
        path.resolve(process.cwd(), 'public', 'world', 'bandung_v1', 'manifest.json'),
        'utf8',
      );
      memoryManifest = JSON.parse(raw) as CanonicalWorldManifest;
      return memoryManifest;
    }

    // 1. Check IndexedDB cache first (for instant ETag validation & offline fallback)
    let cachedRec = null;
    try {
      cachedRec = (await db.worldManifests.get('bandung-raya')) ?? null;
    } catch {
      cachedRec = null;
    }

    // 2. Try authoritative Go server when browser is online
    if (typeof navigator === 'undefined' || navigator.onLine) {
      try {
        const apiUrl = `${getApiBaseUrl()}/api/v1/world/bandung/manifest`;
        const headers: Record<string, string> = {};
        if (cachedRec?.etag) headers['If-None-Match'] = cachedRec.etag;
        const resp = await fetchJsonWithTimeout<CanonicalWorldManifest>(apiUrl, headers, 3200);
        if (resp.status === 304 && cachedRec) {
          preferServerWorld = true;
          memoryManifest = JSON.parse(cachedRec.manifestJson) as CanonicalWorldManifest;
          return memoryManifest;
        }
        if (resp.status === 200 && resp.data) {
          preferServerWorld = true;
          memoryManifest = resp.data;
          try {
            await db.worldManifests.put({
              worldId: 'bandung-raya',
              version: resp.data.version,
              etag: resp.etag,
              manifestJson: JSON.stringify(resp.data),
              savedAt: Date.now(),
            });
          } catch {
            // Ignore storage quota errors
          }
          return memoryManifest;
        }
      } catch {
        // Fall through cleanly to IndexedDB / local offline bundle
      }
    }

    // 3. Fallback to cached IndexedDB manifest
    if (cachedRec) {
      memoryManifest = JSON.parse(cachedRec.manifestJson) as CanonicalWorldManifest;
      return memoryManifest;
    }

    // 4. Fallback to local bundled static manifest (`public/world/bandung_v1/manifest.json`)
    const localResp = await fetchJsonWithTimeout<CanonicalWorldManifest>(
      `${LOCAL_WORLD_BASE}/manifest.json`,
      undefined,
      4000,
    );
    if (localResp.status === 200 && localResp.data) {
      memoryManifest = localResp.data;
      return memoryManifest;
    }
    throw new Error('Gagal memuat Canonical Bandung World Manifest.');
  })().finally(() => {
    manifestLoadPromise = null;
  });

  return manifestLoadPromise;
}

/**
 * Load a single 1 km x 1 km baked Bandung Raya chunk with 3-tier cache:
 * Memory Map -> IndexedDB (`worldChunks`) -> Server API (gzipped) -> Local offline bundle.
 */
export async function loadBandungWorldChunk(
  chunkKey: string,
  manifest?: CanonicalWorldManifest | null,
): Promise<CanonicalWorldChunk | null> {
  const existing = memoryChunks.get(chunkKey);
  if (existing) return existing;

  const activeManifest = manifest ?? memoryManifest ?? (await loadBandungWorldManifest().catch(() => null));
  if (!activeManifest || !activeManifest.chunks[chunkKey]) {
    return null;
  }

  const inflight = inflightChunks.get(chunkKey);
  if (inflight) return inflight;

  const promise = (async (): Promise<CanonicalWorldChunk | null> => {
    // Node.js / Vitest fast path
    if (typeof window === 'undefined') {
      try {
        const fs = await import('node:fs/promises');
        const path = await import('node:path');
        const raw = await fs.readFile(
          path.resolve(process.cwd(), 'public', 'world', 'bandung_v1', 'chunks', `${chunkKey}.json`),
          'utf8',
        );
        const parsed = JSON.parse(raw) as CanonicalWorldChunk;
        memoryChunks.set(chunkKey, parsed);
        return parsed;
      } catch {
        return null;
      }
    }

    const cacheKey = `${activeManifest.version}:${chunkKey}`;
    try {
      const rec = await db.worldChunks.get(cacheKey);
      if (rec) {
        const parsed = JSON.parse(rec.payloadJson) as CanonicalWorldChunk;
        memoryChunks.set(chunkKey, parsed);
        return parsed;
      }
    } catch {
      // Ignore IndexedDB read errors
    }

    let chunk: CanonicalWorldChunk | null = null;
    if (preferServerWorld && (typeof navigator === 'undefined' || navigator.onLine)) {
      try {
        const resp = await fetchJsonWithTimeout<CanonicalWorldChunk>(
          `${getApiBaseUrl()}/api/v1/world/bandung/chunks/${chunkKey}`,
          undefined,
          3500,
        );
        if (resp.status === 200 && resp.data) {
          chunk = resp.data;
        }
      } catch {
        // Fallback below
      }
    }

    if (!chunk) {
      try {
        const localResp = await fetchJsonWithTimeout<CanonicalWorldChunk>(
          `${LOCAL_WORLD_BASE}/chunks/${chunkKey}.json`,
          undefined,
          4000,
        );
        if (localResp.status === 200 && localResp.data) {
          chunk = localResp.data;
        }
      } catch {
        return null;
      }
    }

    if (chunk) {
      memoryChunks.set(chunkKey, chunk);
      try {
        await db.worldChunks.put({
          key: cacheKey,
          worldVersion: activeManifest.version,
          chunkKey,
          payloadJson: JSON.stringify(chunk),
          savedAt: Date.now(),
        });
      } catch {
        // Ignore quota errors
      }
    }
    return chunk;
  })().finally(() => {
    inflightChunks.delete(chunkKey);
  });

  inflightChunks.set(chunkKey, promise);
  return promise;
}
