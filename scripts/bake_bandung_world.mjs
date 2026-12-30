#!/usr/bin/env node
/**
 * Canonical Bandung Raya Open-World Baker (`scripts/bake_bandung_world.mjs`)
 *
 * Runs ONCE at build/deploy time to transform:
 *   - 159 OSM roads (326.6 km) & 130 nodes from src/core/routes/bandungNetworkData.ts
 *   - 1.93M-point SRTM DEM elevation grid from public/dem/bandung_raya_dem.tbdem
 *   - 47 Indonesian 3D GLB assets from src/core/world3d/sceneryCatalog.ts
 * into versioned, gzip-compressed 1 km x 1 km Spatial World Chunks stored in:
 *   - server/data/worlds/bandung_v1/  (authoritative Go server delivery with ETag & gzip)
 *   - public/world/bandung_v1/        (offline fallback & local dev bundle)
 *
 * Result: Every browser — regardless of start hub, direction, or U-Turn — renders the
 * 100% IDENTICAL terrain, buildings, utility poles, landmarks, trees, and bushes at every GPS coordinate!
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

// Must match src/core/world3d/worldOrigin.ts verbatim!
const ORIGIN = {
  lat: -6.902481,
  lon: 107.61881,
  baseEleM: 700.0,
  eleScale: 1.25,
  cosLat: Math.cos((-6.902481 * Math.PI) / 180),
};
const CHUNK_SIZE_M = 1000;
const TERRAIN_GRID_N = 41; // 41x41 vertices per 1km chunk -> smooth 25.0m spacing & seamless shared borders

function gpsToWorld(lat, lon, eleM) {
  return {
    x: (lon - ORIGIN.lon) * 111320 * ORIGIN.cosLat,
    y: (eleM - ORIGIN.baseEleM) * ORIGIN.eleScale,
    z: -(lat - ORIGIN.lat) * 111320,
  };
}

function worldToGps(x, z) {
  return {
    lat: ORIGIN.lat - z / 111320,
    lon: ORIGIN.lon + x / (111320 * ORIGIN.cosLat),
  };
}

// ---------------------------------------------------------------------------
// 1. Load Bandung OSM Network directly from bandungNetworkData.ts
// ---------------------------------------------------------------------------
function extractExportedJsonArray(tsSource, exportName) {
  const marker = `export const ${exportName}`;
  const startIdx = tsSource.indexOf(marker);
  if (startIdx === -1) throw new Error(`Cannot find ${marker}`);
  const eqIdx = tsSource.indexOf('=', startIdx);
  const openIdx = tsSource.indexOf('[', eqIdx);
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = openIdx; i < tsSource.length; i++) {
    const ch = tsSource[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
    } else {
      if (ch === '"') inStr = true;
      else if (ch === '[') depth++;
      else if (ch === ']') {
        depth--;
        if (depth === 0) {
          return JSON.parse(tsSource.slice(openIdx, i + 1));
        }
      }
    }
  }
  throw new Error(`Unterminated array for ${exportName}`);
}

const netTs = fs.readFileSync(path.join(ROOT, 'src/core/routes/bandungNetworkData.ts'), 'utf8');
const HUB_NODES = extractExportedJsonArray(netTs, 'BANDUNG_OPEN_NODES');
const JUNCTION_NODES = extractExportedJsonArray(netTs, 'BANDUNG_JUNCTION_NODES');
const OPEN_EDGES = extractExportedJsonArray(netTs, 'BANDUNG_OPEN_EDGES');

console.log(`[Bake] Loaded OSM network: ${HUB_NODES.length} hubs, ${JUNCTION_NODES.length} junctions, ${OPEN_EDGES.length} edges`);

// ---------------------------------------------------------------------------
// 2. Load Local SRTM DEM Grid (public/dem/bandung_raya_dem.tbdem)
// ---------------------------------------------------------------------------
function loadDemGrid() {
  const raw = fs.readFileSync(path.join(ROOT, 'public/dem/bandung_raya_dem.tbdem'));
  const bytes = raw[0] === 0x1f && raw[1] === 0x8b ? zlib.gunzipSync(raw) : raw;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== 'TBDM') throw new Error(`Invalid DEM magic: ${magic}`);
  const scale = Math.max(1, view.getUint16(6, true));
  const width = view.getUint32(8, true);
  const height = view.getUint32(12, true);
  const minLat = view.getFloat32(16, true);
  const maxLat = view.getFloat32(20, true);
  const minLon = view.getFloat32(24, true);
  const maxLon = view.getFloat32(28, true);
  const data = new Int16Array(width * height);
  let off = 32;
  for (let r = 0; r < height; r++) {
    let acc = 0;
    const rowBase = r * width;
    for (let c = 0; c < width; c++) {
      acc += view.getInt16(off, true);
      off += 2;
      data[rowBase + c] = acc;
    }
  }
  return { scale, width, height, minLat, maxLat, minLon, maxLon, data };
}

const DEM = loadDemGrid();

function sampleDemEleM(lat, lon) {
  const clampedLat = Math.max(DEM.minLat, Math.min(DEM.maxLat, lat));
  const clampedLon = Math.max(DEM.minLon, Math.min(DEM.maxLon, lon));
  const rf = ((clampedLat - DEM.minLat) / (DEM.maxLat - DEM.minLat)) * (DEM.height - 1);
  const cf = ((clampedLon - DEM.minLon) / (DEM.maxLon - DEM.minLon)) * (DEM.width - 1);
  const r0 = Math.max(0, Math.min(DEM.height - 2, Math.floor(rf)));
  const c0 = Math.max(0, Math.min(DEM.width - 2, Math.floor(cf)));
  const fr = Math.max(0, Math.min(1, rf - r0));
  const fc = Math.max(0, Math.min(1, cf - c0));
  const w = DEM.width;
  const inv = 1 / DEM.scale;
  const v00 = DEM.data[r0 * w + c0] * inv;
  const v10 = DEM.data[r0 * w + c0 + 1] * inv;
  const v01 = DEM.data[(r0 + 1) * w + c0] * inv;
  const v11 = DEM.data[(r0 + 1) * w + c0 + 1] * inv;
  const top = v00 + (v10 - v00) * fc;
  const bot = v01 + (v11 - v01) * fc;
  return top + (bot - top) * fr;
}

console.log(`[Bake] Loaded SRTM DEM: ${DEM.width}x${DEM.height} (Gedung Sate=${sampleDemEleM(ORIGIN.lat, ORIGIN.lon).toFixed(1)}m)`);

// ---------------------------------------------------------------------------
// 3. Curated Scenery Specs (matching src/core/world3d/sceneryCatalog.ts)
// ---------------------------------------------------------------------------
const SCENERY_SPECS = [
  // Core buildings (lod = 1 -> visible in medium & high)
  { id: 'warung', kind: 'building', lod: 1, w: 4.3, d: 4.15, r: 2.99, zones: ['urban', 'suburban', 'highland'], weight: 1.6 },
  { id: 'shophouse', kind: 'building', lod: 1, w: 4.5, d: 12.6, r: 6.69, zones: ['urban'], weight: 1.6 },
  { id: 'minimarket', kind: 'building', lod: 1, w: 12.88, d: 10.2, r: 8.21, zones: ['urban', 'suburban'], weight: 1.2 },
  { id: 'coffee_shop_corner', kind: 'building', lod: 1, w: 9.2, d: 10.0, r: 6.79, zones: ['urban', 'suburban'], weight: 1.1 },
  { id: 'coffee_shop_glass', kind: 'building', lod: 1, w: 11.2, d: 11.0, r: 7.85, zones: ['urban', 'suburban'], weight: 1.0 },
  { id: 'colonial_house', kind: 'building', lod: 1, w: 16.0, d: 14.9, r: 10.93, zones: ['urban'], weight: 1.1 },
  { id: 'cluster_house', kind: 'building', lod: 1, w: 7.88, d: 13.9, r: 7.99, zones: ['suburban'], weight: 1.4 },
  { id: 'kampung_house', kind: 'building', lod: 1, w: 9.55, d: 10.3, r: 7.02, zones: ['suburban', 'highland'], weight: 1.5 },
  { id: 'paddy_hut', kind: 'building', lod: 1, w: 3.04, d: 2.8, r: 2.07, zones: ['highland'], weight: 1.4 },
  { id: 'joglo', kind: 'building', lod: 1, w: 11.45, d: 12.4, r: 8.44, zones: ['suburban', 'highland'], weight: 0.9 },
  { id: 'small_mosque', kind: 'building', lod: 1, w: 11.65, d: 11.3, r: 8.11, zones: ['suburban', 'highland'], weight: 0.6 },
  { id: 'fuel_station', kind: 'building', lod: 1, w: 22.0, d: 15.0, r: 13.31, zones: ['urban', 'suburban'], weight: 0.4 },
  // Extra buildings (lod = 2 -> high quality)
  { id: 'colonial_corner_building', kind: 'building', lod: 2, w: 28.09, d: 19.62, r: 17.13, zones: ['urban'], weight: 0.8 },
  { id: 'colonial_long_block', kind: 'building', lod: 2, w: 37.64, d: 15.2, r: 20.3, zones: ['urban'], weight: 0.7 },
  { id: 'old_trading_house', kind: 'building', lod: 2, w: 26.35, d: 13.83, r: 14.88, zones: ['urban'], weight: 0.7 },
  { id: 'coffee_kiosk', kind: 'building', lod: 2, w: 4.1, d: 3.65, r: 2.75, zones: ['suburban', 'highland'], weight: 1.0 },
  { id: 'guard_post', kind: 'building', lod: 2, w: 3.75, d: 3.37, r: 2.52, zones: ['urban', 'suburban'], weight: 0.8 },
  { id: 'closed_kiosk', kind: 'building', lod: 2, w: 5.26, d: 3.5, r: 3.16, zones: ['urban', 'suburban'], weight: 0.9 },
  { id: 'bubble_tea_stand', kind: 'building', lod: 2, w: 2.52, d: 1.97, r: 1.6, zones: ['urban', 'suburban'], weight: 0.8 },
  { id: 'market_stall', kind: 'building', lod: 2, w: 3.3, d: 2.8, r: 2.16, zones: ['suburban', 'highland'], weight: 0.8 },
  { id: 'pecel_lele_tent', kind: 'building', lod: 2, w: 7.17, d: 4.35, r: 4.2, zones: ['urban', 'suburban'], weight: 0.8 },
  { id: 'bakso_stall_carved', kind: 'building', lod: 2, w: 2.39, d: 1.09, r: 1.31, zones: ['urban', 'suburban'], weight: 0.7 },
  { id: 'tower_glass', kind: 'building', lod: 2, w: 37.0, d: 31.9, r: 24.43, zones: ['urban_backdrop'], weight: 1.0 },
  { id: 'tower_fins', kind: 'building', lod: 2, w: 32.0, d: 32.9, r: 22.95, zones: ['urban_backdrop'], weight: 1.0 },
  { id: 'tower_ribbon', kind: 'building', lod: 2, w: 35.0, d: 25.9, r: 21.77, zones: ['urban_backdrop'], weight: 1.0 },
  { id: 'apartment_block', kind: 'building', lod: 2, w: 24.0, d: 16.2, r: 14.48, zones: ['urban_backdrop'], weight: 0.8 },
  // Tropical nature GLBs
  { id: 'coconut_palm', kind: 'nature', lod: 1, w: 7.83, d: 7.31, r: 5.35, zones: ['urban', 'suburban'], weight: 1.0 },
  { id: 'banana_plant', kind: 'nature', lod: 2, w: 4.71, d: 4.28, r: 3.19, zones: ['suburban', 'highland'], weight: 1.0 },
  { id: 'bamboo_clump', kind: 'nature', lod: 2, w: 6.81, d: 5.44, r: 4.36, zones: ['highland'], weight: 0.8 },
  // Street props & vehicles
  { id: 'utility_pole', kind: 'street', lod: 1, w: 30.0, d: 3.11, r: 1.8, zones: ['urban', 'suburban'], weight: 1.0 },
  { id: 'traffic_light', kind: 'street', lod: 2, w: 5.74, d: 0.79, r: 2.9, zones: ['urban'], weight: 0.7 },
  { id: 'pecel_lele_banner', kind: 'street', lod: 2, w: 5.03, d: 0.07, r: 2.51, zones: ['urban', 'suburban'], weight: 0.8 },
  { id: 'angkot', kind: 'vehicle', lod: 1, w: 1.77, d: 3.93, r: 2.15, zones: ['urban', 'suburban'], weight: 0.8 },
  { id: 'bakso_cart', kind: 'vehicle', lod: 2, w: 2.05, d: 0.97, r: 1.13, zones: ['urban', 'suburban'], weight: 0.7 },
  // Geo Landmark 1:1
  { id: 'gedung_sate', kind: 'landmark', lod: 1, w: 115.6, d: 86.8, r: 72.28, lat: -6.902491, lon: 107.618775, headingDeg: 358.8 },
];

const ASSET_TABLE = SCENERY_SPECS.map((s) => s.id);
const ASSET_INDEX = new Map(ASSET_TABLE.map((id, i) => [id, i]));

function hashString01(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h >>> 0) / 4294967296;
}

function hermite1D(p0, p1, t0, t1, u) {
  const u2 = u * u;
  const u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * t0 + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * t1;
}

function smoothstep01(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / Math.max(1e-5, e1 - e0)));
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------
// 4. Densify ALL 159 OSM Edges with Arc-Length Cubic Hermite (<= 8m spacing)
//    and build Global 2D Road Spatial Hash
// ---------------------------------------------------------------------------
const ROAD_CELL_M = 20;
const roadGrid = new Map();
const rKey = (cx, cz) => `${cx},${cz}`;

function pushRoadSample(s) {
  const cx = Math.floor(s.x / ROAD_CELL_M);
  const cz = Math.floor(s.z / ROAD_CELL_M);
  const k = rKey(cx, cz);
  let list = roadGrid.get(k);
  if (!list) {
    list = [];
    roadGrid.set(k, list);
  }
  list.push(s);
}

const bakedEdges = [];
const roadChunkKeys = new Set();

for (const edge of OPEN_EDGES) {
  const rawPts = edge.points.filter((p) => p.lat !== undefined && p.lon !== undefined);
  if (rawPts.length < 2) continue;

  const pts3 = rawPts.map((p) => ({
    ...gpsToWorld(p.lat, p.lon, p.elevationM),
    eleM: p.elevationM,
    dist: p.distanceM,
  }));

  const dense = [];
  for (let i = 0; i < pts3.length - 1; i++) {
    const pm1 = pts3[Math.max(0, i - 1)];
    const p0 = pts3[i];
    const p1 = pts3[i + 1];
    const p2 = pts3[Math.min(pts3.length - 1, i + 2)];
    const h = Math.max(0.01, Math.hypot(p1.x - p0.x, p1.z - p0.z));
    const hPrev = Math.hypot(p0.x - pm1.x, p0.z - pm1.z);
    const hNext = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    const vCur = { x: (p1.x - p0.x) / h, y: (p1.y - p0.y) / h, z: (p1.z - p0.z) / h };
    const vPrev = hPrev > 0.01 ? { x: (p0.x - pm1.x) / hPrev, y: (p0.y - pm1.y) / hPrev, z: (p0.z - pm1.z) / hPrev } : vCur;
    const vNext = hNext > 0.01 ? { x: (p2.x - p1.x) / hNext, y: (p2.y - p1.y) / hNext, z: (p2.z - p1.z) / hNext } : vCur;
    const blend = (a, b) => {
      const la = Math.hypot(a.x, a.z);
      const lb = Math.hypot(b.x, b.z);
      if (la < 1e-4 || lb < 1e-4) return vCur;
      if ((a.x * b.x + a.z * b.z) / (la * lb) < -0.5) return vCur;
      return { x: 0.5 * (a.x + b.x), y: 0.5 * (a.y + b.y), z: 0.5 * (a.z + b.z) };
    };
    const m0 = blend(vPrev, vCur);
    const m1 = blend(vCur, vNext);
    const steps = Math.max(1, Math.min(12, Math.ceil(h / 8)));
    for (let s = 0; s < steps; s++) {
      const u = s / steps;
      const x = hermite1D(p0.x, p1.x, m0.x * h, m1.x * h, u);
      const y = hermite1D(p0.y, p1.y, m0.y * h, m1.y * h, u);
      const z = hermite1D(p0.z, p1.z, m0.z * h, m1.z * h, u);
      dense.push({
        x,
        y,
        z,
        eleM: ORIGIN.baseEleM + y / ORIGIN.eleScale,
        dist: p0.dist + (p1.dist - p0.dist) * u,
      });
    }
  }
  dense.push(pts3[pts3.length - 1]);

  // Compute tangents & right vectors and index every point
  const samples = [];
  for (let i = 0; i < dense.length; i++) {
    const a = dense[Math.max(0, i - 1)];
    const b = dense[Math.min(dense.length - 1, i + 1)];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    const tx = dx / len;
    const tz = dz / len;
    const rx = -tz;
    const rz = tx;
    const item = {
      x: dense[i].x,
      y: dense[i].y,
      z: dense[i].z,
      eleM: dense[i].eleM,
      dist: dense[i].dist,
      tx,
      tz,
      rx,
      rz,
      edgeId: edge.id,
    };
    samples.push(item);
    pushRoadSample(item);

    const gx = Math.floor(item.x / CHUNK_SIZE_M);
    const gz = Math.floor(item.z / CHUNK_SIZE_M);
    roadChunkKeys.add(`${gx}_${gz}`);
  }
  bakedEdges.push({ edge, samples });
}

// Expand active chunks by 1-ring border (so rolling hills extend cleanly around road edges)
const activeChunkSet = new Set();
for (const key of roadChunkKeys) {
  const [gx, gz] = key.split('_').map(Number);
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      activeChunkSet.add(`${gx + dx}_${gz + dz}`);
    }
  }
}

console.log(`[Bake] Road chunks: ${roadChunkKeys.size} direct, ${activeChunkSet.size} total with 1-km surrounding terrain ring`);

function nearestRoad(x, z, maxR) {
  const cx = Math.floor(x / ROAD_CELL_M);
  const cz = Math.floor(z / ROAD_CELL_M);
  const span = Math.ceil(maxR / ROAD_CELL_M);
  let bestSq = maxR * maxR;
  let best = null;
  for (let dx = -span; dx <= span; dx++) {
    for (let dz = -span; dz <= span; dz++) {
      const list = roadGrid.get(rKey(cx + dx, cz + dz));
      if (!list) continue;
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        const vx = s.x - x;
        const vz = s.z - z;
        const dSq = vx * vx + vz * vz;
        if (dSq < bestSq) {
          bestSq = dSq;
          best = s;
        }
      }
    }
  }
  return best ? { ...best, distM: Math.sqrt(bestSq) } : null;
}

function isClearOfAllRoads(x, z, minClearanceM) {
  return nearestRoad(x, z, minClearanceM) === null;
}

function nearestAndMinRoad(x, z, maxR, minFloorR) {
  const cx = Math.floor(x / ROAD_CELL_M);
  const cz = Math.floor(z / ROAD_CELL_M);
  const span = Math.ceil(maxR / ROAD_CELL_M);
  let bestSq = maxR * maxR;
  let best = null;
  const floorSq = minFloorR * minFloorR;
  let minYInFloor = Infinity;
  for (let dx = -span; dx <= span; dx++) {
    for (let dz = -span; dz <= span; dz++) {
      const list = roadGrid.get(rKey(cx + dx, cz + dz));
      if (!list) continue;
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        const vx = s.x - x;
        const vz = s.z - z;
        const dSq = vx * vx + vz * vz;
        if (dSq < bestSq) {
          bestSq = dSq;
          best = s;
        }
        if (dSq <= floorSq && s.y < minYInFloor) {
          minYInFloor = s.y;
        }
      }
    }
  }
  if (!best) return null;
  return {
    ...best,
    distM: Math.sqrt(bestSq),
    minRoadY: Number.isFinite(minYInFloor) ? minYInFloor : best.y,
  };
}

/**
 * Pure world-space road-carved SRTM terrain elevation Y (3D meters above baseEleM * eleScale).
 * Convexity-guaranteed: every grid vertex within 26m (> 25m grid spacing!) of ANY road
 * is capped at `minRoadY - 0.42m`, making it mathematically impossible for any terrain
 * triangle to poke above any straight, curved, or concave switchback road!
 */
function sampleBakedGroundY(wx, wz) {
  const { lat, lon } = worldToGps(wx, wz);
  const demY = (sampleDemEleM(lat, lon) - ORIGIN.baseEleM) * ORIGIN.eleScale;
  const nr = nearestAndMinRoad(wx, wz, 56, 26.5);
  if (!nr) return demY;
  const safeCap = nr.minRoadY - 0.42;
  const localFloor = nr.y - 0.32;
  if (nr.distM <= 12.0) return Math.min(localFloor, safeCap);
  if (nr.distM <= 26.0) {
    const tDown = smoothstep01(12.0, 26.0, nr.distM);
    const valleyBlend = localFloor + (demY - localFloor) * tDown;
    return Math.min(safeCap, valleyBlend);
  }
  const blend = smoothstep01(26.0, 56.0, nr.distM);
  return Math.min(localFloor, safeCap) + (demY - Math.min(localFloor, safeCap)) * blend;
}

// ---------------------------------------------------------------------------
// 5. Global Anti-Overlap Placement Grid + Deterministic Canonical Placements
// ---------------------------------------------------------------------------
const OCC_CELL = 24;
const occupied = new Map();
const oKey = (cx, cz) => `${cx},${cz}`;

function isFootprintFree(x, z, radius, pad = 2.2) {
  const cx = Math.floor(x / OCC_CELL);
  const cz = Math.floor(z / OCC_CELL);
  const span = Math.max(1, Math.ceil((radius + 26) / OCC_CELL));
  for (let dx = -span; dx <= span; dx++) {
    for (let dz = -span; dz <= span; dz++) {
      const list = occupied.get(oKey(cx + dx, cz + dz));
      if (!list) continue;
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        const minD = radius + o.r + pad;
        const vx = x - o.x;
        const vz = z - o.z;
        if (vx * vx + vz * vz < minD * minD) return false;
      }
    }
  }
  return true;
}

function registerFootprint(x, z, r) {
  const cx = Math.floor(x / OCC_CELL);
  const cz = Math.floor(z / OCC_CELL);
  const k = oKey(cx, cz);
  let list = occupied.get(k);
  if (!list) {
    list = [];
    occupied.set(k, list);
  }
  list.push({ x, z, r });
}

const chunkProps = new Map(); // chunkKey -> Array<[assetIdx, x10, y10, z10, yaw100, scale100, lod]>
const chunkFlora = new Map(); // chunkKey -> Array<[typeIdx, x10, y10, z10, scale100, rot100, colIdx, lod]>

function addPropToChunk(assetId, x, y, z, yaw, scale, lod) {
  const gx = Math.floor(x / CHUNK_SIZE_M);
  const gz = Math.floor(z / CHUNK_SIZE_M);
  const key = `${gx}_${gz}`;
  if (!activeChunkSet.has(key)) return;
  let arr = chunkProps.get(key);
  if (!arr) {
    arr = [];
    chunkProps.set(key, arr);
  }
  arr.push([
    ASSET_INDEX.get(assetId),
    Math.round(x * 10),
    Math.round(y * 10),
    Math.round(z * 10),
    Math.round(yaw * 100),
    Math.round(scale * 100),
    lod,
  ]);
}

function addFloraToChunk(typeIdx, x, y, z, scale, rotY, colIdx, lod) {
  const gx = Math.floor(x / CHUNK_SIZE_M);
  const gz = Math.floor(z / CHUNK_SIZE_M);
  const key = `${gx}_${gz}`;
  if (!activeChunkSet.has(key)) return;
  let arr = chunkFlora.get(key);
  if (!arr) {
    arr = [];
    chunkFlora.set(key, arr);
  }
  arr.push([
    typeIdx, // 0=pine, 1=broadleaf, 2=bush
    Math.round(x * 10),
    Math.round(y * 10),
    Math.round(z * 10),
    Math.round(scale * 100),
    Math.round(rotY * 100),
    colIdx,
    lod,
  ]);
}

function classifyZone(eleM) {
  if (eleM < 755) return 'urban';
  if (eleM < 915) return 'suburban';
  return 'highland';
}

function pickWeighted(list, r) {
  if (list.length === 0) return null;
  let total = 0;
  for (const s of list) total += s.weight ?? 1;
  let acc = r * total;
  for (const s of list) {
    acc -= s.weight ?? 1;
    if (acc <= 0) return s;
  }
  return list[list.length - 1];
}

// Group specs by zone + kind
const byZone = {
  building: { urban: [], suburban: [], highland: [], urban_backdrop: [] },
  nature: { urban: [], suburban: [], highland: [] },
  street: { urban: [], suburban: [], highland: [] },
  vehicle: { urban: [], suburban: [], highland: [] },
};
for (const s of SCENERY_SPECS) {
  if (!s.zones || s.id === 'utility_pole' || s.kind === 'landmark') continue;
  for (const z of s.zones) {
    if (byZone[s.kind]?.[z]) byZone[s.kind][z].push(s);
  }
}

// 5a. Pass 1: Geo-Pinned Real-World Landmark (Gedung Sate 1:1)
{
  const gs = SCENERY_SPECS.find((s) => s.id === 'gedung_sate');
  const ele = sampleDemEleM(gs.lat, gs.lon);
  const pos = gpsToWorld(gs.lat, gs.lon, ele);
  const rad = (gs.headingDeg * Math.PI) / 180;
  let yaw = Math.PI - rad;
  yaw = ((((yaw + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
  const nr = nearestRoad(pos.x, pos.z, 250);
  const gy = nr ? nr.y - 0.35 : sampleBakedGroundY(pos.x, pos.z) - 0.35;
  addPropToChunk('gedung_sate', pos.x, gy, pos.z, yaw, 1.0, 1);
  registerFootprint(pos.x, pos.z, gs.r + 14);
}

// Sort edges deterministically by canonical id so baking is 100% reproducible
bakedEdges.sort((a, b) => a.edge.id.localeCompare(b.edge.id));

function sampleEdgeAtDist(samples, targetDist) {
  let lo = 0;
  let hi = samples.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].dist <= targetDist) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[Math.min(samples.length - 1, lo + 1)];
  const span = Math.max(0.001, b.dist - a.dist);
  const t = Math.max(0, Math.min(1, (targetDist - a.dist) / span));
  const tx = a.tx + (b.tx - a.tx) * t;
  const tz = a.tz + (b.tz - a.tz) * t;
  const len = Math.hypot(tx, tz) || 1;
  const ntx = tx / len;
  const ntz = tz / len;
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    eleM: a.eleM + (b.eleM - a.eleM) * t,
    tx: ntx,
    tz: ntz,
    rx: -ntz,
    rz: ntx,
  };
}

const roadHalfW = 3.85;
let totalPoles = 0;
let totalBuildings = 0;
let totalTrees = 0;

// 5b. Pass 2: Consistent 30m Utility Pole Corridor along EVERY urban/suburban OSM edge
for (const { edge, samples } of bakedEdges) {
  const totalDist = samples[samples.length - 1].dist;
  if (totalDist < 70) continue;
  const poleSide = -1;
  const poleOffsetM = roadHalfW + 2.2;
  let lastX = NaN;
  let lastZ = NaN;

  for (let d = 30; d < totalDist - 25; d += 30) {
    const fMid = sampleEdgeAtDist(samples, d);
    const zone = classifyZone(fMid.eleM);
    if (zone !== 'urban' && zone !== 'suburban') continue;

    const fPrev = sampleEdgeAtDist(samples, d - 15);
    const fNext = sampleEdgeAtDist(samples, d + 15);
    if (fPrev.tx * fNext.tx + fPrev.tz * fNext.tz < 0.985) continue;
    if (Math.abs(fNext.y - fPrev.y) > 2.0) continue;

    const pxPrev = fPrev.x + fPrev.rx * poleSide * poleOffsetM;
    const pzPrev = fPrev.z + fPrev.rz * poleSide * poleOffsetM;
    const pxMid = fMid.x + fMid.rx * poleSide * poleOffsetM;
    const pzMid = fMid.z + fMid.rz * poleSide * poleOffsetM;
    const pxNext = fNext.x + fNext.rx * poleSide * poleOffsetM;
    const pzNext = fNext.z + fNext.rz * poleSide * poleOffsetM;

    const chordX = pxNext - pxPrev;
    const chordZ = pzNext - pzPrev;
    const chordLen = Math.hypot(chordX, chordZ);
    if (chordLen < 28.4 || chordLen > 31.6) continue;
    if (Number.isFinite(lastX) && Math.hypot(pxMid - lastX, pzMid - lastZ) < 28.2) continue;

    if (
      !isClearOfAllRoads(pxMid, pzMid, roadHalfW + 1.2) ||
      !isClearOfAllRoads(pxPrev + chordX * 0.15, pzPrev + chordZ * 0.15, roadHalfW + 1.0) ||
      !isClearOfAllRoads(pxNext - chordX * 0.15, pzNext - chordZ * 0.15, roadHalfW + 1.0)
    ) {
      continue;
    }
    if (!isFootprintFree(pxMid, pzMid, 1.8, 1.0)) continue;

    const dirX = chordX / chordLen;
    const dirZ = chordZ / chordLen;
    let inX = -dirZ;
    let inZ = dirX;
    if (inX * fMid.rx + inZ * fMid.rz < 0) {
      inX = -inX;
      inZ = -inZ;
    }
    const poleYaw = Math.atan2(inX, inZ);
    const py = sampleBakedGroundY(pxMid, pzMid) - 0.1;
    addPropToChunk('utility_pole', pxMid, py, pzMid, poleYaw, 1.0, 1);
    registerFootprint(pxMid, pzMid, 1.8);
    lastX = pxMid;
    lastZ = pzMid;
    totalPoles++;
  }
}

// 5c. Pass 3: Canonical Buildings, Tropical Trees, Street Props & Parked Vehicles along EVERY OSM edge
for (const { edge, samples } of bakedEdges) {
  const totalDist = samples[samples.length - 1].dist;
  if (totalDist < 36) continue;

  for (let d = 22; d < totalDist - 18; d += 22) {
    const f = sampleEdgeAtDist(samples, d);
    const zone = classifyZone(f.eleM);

    for (const side of [-1, 1]) {
      const r1 = hashString01(`${edge.id}:${d}:${side}:1`);
      const r2 = hashString01(`${edge.id}:${d}:${side}:2`);
      const r3 = hashString01(`${edge.id}:${d}:${side}:3`);
      const r4 = hashString01(`${edge.id}:${d}:${side}:4`);

      // Primary roadside building (density calibrated by biome)
      const buildChance = zone === 'urban' ? 0.84 : zone === 'suburban' ? 0.62 : 0.34;
      if (r1 < buildChance) {
        const spec = pickWeighted(byZone.building[zone], r2);
        if (spec) {
          const halfD = spec.d * 0.5;
          const setback = zone === 'urban' ? 2.8 + r3 * 2.4 : 4.2 + r3 * 5.2;
          const off = roadHalfW + setback + halfD;
          const bx = f.x + f.rx * side * off;
          const bz = f.z + f.rz * side * off;
          const roadClear = Math.max(roadHalfW + halfD + 1.2, spec.r * 0.72 + roadHalfW + 0.8);
          if (isClearOfAllRoads(bx, bz, roadClear) && isFootprintFree(bx, bz, spec.r, 2.2)) {
            // Face building front (+Z) toward road centerline (-side * f.right)
            const inX = -side * f.rx;
            const inZ = -side * f.rz;
            const yaw = Math.atan2(inX, inZ);
            const gy = sampleBakedGroundY(bx, bz) - 0.15;
            addPropToChunk(spec.id, bx, gy, bz, yaw, 1.0, spec.lod);
            registerFootprint(bx, bz, spec.r);
            totalBuildings++;
          }
        }
      }

      // Urban skyline towers set deep behind primary buildings (lod = 2)
      if (zone === 'urban' && r4 < 0.22 && d % 66 < 22) {
        const tower = pickWeighted(byZone.building.urban_backdrop, r3);
        if (tower) {
          const off = roadHalfW + 38 + r2 * 26 + tower.d * 0.5;
          const bx = f.x + f.rx * side * off;
          const bz = f.z + f.rz * side * off;
          if (isClearOfAllRoads(bx, bz, tower.r + roadHalfW + 4) && isFootprintFree(bx, bz, tower.r, 6.0)) {
            const yaw = Math.atan2(-side * f.rx, -side * f.rz);
            const gy = sampleBakedGroundY(bx, bz) - 0.4;
            addPropToChunk(tower.id, bx, gy, bz, yaw, 1.0, 2);
            registerFootprint(bx, bz, tower.r);
            totalBuildings++;
          }
        }
      }

      // Tropical GLB nature (coconut palm, banana, bamboo)
      if (r3 < (zone === 'highland' ? 0.34 : 0.24)) {
        const nat = pickWeighted(byZone.nature[zone], r4);
        if (nat) {
          const off = roadHalfW + 4.5 + r2 * 10.5;
          const nx = f.x + f.rx * side * off;
          const nz = f.z + f.rz * side * off;
          if (isClearOfAllRoads(nx, nz, roadHalfW + 2.8) && isFootprintFree(nx, nz, nat.r * 0.7, 1.2)) {
            const gy = sampleBakedGroundY(nx, nz) - 0.15;
            addPropToChunk(nat.id, nx, gy, nz, r1 * Math.PI * 2, 1.0, nat.lod);
            registerFootprint(nx, nz, nat.r * 0.65);
          }
        }
      }

      // Parked Indonesian roadside vehicle (angkot / bakso cart) cleanly outside asphalt
      if (zone !== 'highland' && r4 > 0.89) {
        const veh = pickWeighted(byZone.vehicle[zone], r2);
        if (veh) {
          const off = roadHalfW + 1.85;
          const vx = f.x + f.rx * side * off;
          const vz = f.z + f.rz * side * off;
          if (isClearOfAllRoads(vx, vz, roadHalfW + 0.9) && isFootprintFree(vx, vz, veh.r, 1.0)) {
            const yaw = Math.atan2(f.tx * side, f.tz * side);
            const gy = sampleBakedGroundY(vx, vz);
            addPropToChunk(veh.id, vx, gy, vz, yaw, 1.0, veh.lod);
            registerFootprint(vx, vz, veh.r);
          }
        }
      }

      // Roadside bushes & highland conifers / broadleaf trees (procedural instanced flora!)
      const bChance = zone === 'highland' ? 0.82 : 0.52;
      if (r2 < bChance) {
        const bOff = roadHalfW + 2.1 + r3 * 3.4;
        const fx = f.x + f.rx * side * bOff;
        const fz = f.z + f.rz * side * bOff;
        if (isClearOfAllRoads(fx, fz, roadHalfW + 1.1) && isFootprintFree(fx, fz, 1.1, 0.4)) {
          const bScale = 0.65 + r4 * 0.72;
          const gy = sampleBakedGroundY(fx, fz) + bScale * 0.3;
          addFloraToChunk(2, fx, gy, fz, bScale, r1 * Math.PI * 2, Math.floor(r3 * 5), 1);
        }
      }

      const treeSlots = zone === 'highland' ? 3 : 2;
      for (let t = 0; t < treeSlots; t++) {
        const rt1 = hashString01(`${edge.id}:${d}:${side}:t${t}:1`);
        const rt2 = hashString01(`${edge.id}:${d}:${side}:t${t}:2`);
        const rt3 = hashString01(`${edge.id}:${d}:${side}:t${t}:3`);
        const tOff = roadHalfW + 6.8 + t * 14.5 + rt1 * 10.5;
        const tx = f.x + f.rx * side * tOff;
        const tz = f.z + f.rz * side * tOff;
        if (!isClearOfAllRoads(tx, tz, roadHalfW + 3.2)) continue;
        if (!isFootprintFree(tx, tz, 2.2, 0.8)) continue;
        const isPine = f.eleM > 860 ? rt2 > 0.24 : rt2 > 0.46;
        const tScale = isPine ? (f.eleM > 980 ? 1.05 : 0.92) + rt1 * 0.85 : 0.88 + rt1 * 0.72;
        const gy = sampleBakedGroundY(tx, tz) - 0.35;
        const lod = t < 2 ? 1 : 2;
        addFloraToChunk(isPine ? 0 : 1, tx, gy, tz, tScale, rt3 * Math.PI * 2, Math.floor(rt2 * 5), lod);
        totalTrees++;
      }
    }
  }
}

console.log(`[Bake] Canonical placements: ${totalPoles} poles, ${totalBuildings} buildings, ${totalTrees} trees`);

// ---------------------------------------------------------------------------
// 6. Bake 33x33 Road-Carved SRTM Heightfield per Active Chunk & Write Outputs
// ---------------------------------------------------------------------------
const serverDir = path.join(ROOT, 'server', 'data', 'worlds', 'bandung_v1');
const publicDir = path.join(ROOT, 'public', 'world', 'bandung_v1');
fs.mkdirSync(path.join(serverDir, 'chunks'), { recursive: true });
fs.mkdirSync(path.join(publicDir, 'chunks'), { recursive: true });

// Clean stale chunk files from previous runs (only inside our generated chunks folder)
for (const dir of [path.join(serverDir, 'chunks'), path.join(publicDir, 'chunks')]) {
  for (const f of fs.readdirSync(dir)) {
    fs.unlinkSync(path.join(dir, f));
  }
}

const manifestChunks = {};
let totalRawBytes = 0;
let totalGzBytes = 0;
const versionHash = crypto.createHash('sha256');

const sortedChunkKeys = Array.from(activeChunkSet).sort();
for (const key of sortedChunkKeys) {
  const [gx, gz] = key.split('_').map(Number);
  const heights = new Array(TERRAIN_GRID_N * TERRAIN_GRID_N);
  const x0 = gx * CHUNK_SIZE_M;
  const z0 = gz * CHUNK_SIZE_M;
  const cellStep = CHUNK_SIZE_M / (TERRAIN_GRID_N - 1);

  for (let iz = 0; iz < TERRAIN_GRID_N; iz++) {
    const wz = z0 + iz * cellStep;
    const rowBase = iz * TERRAIN_GRID_N;
    for (let ix = 0; ix < TERRAIN_GRID_N; ix++) {
      const wx = x0 + ix * cellStep;
      // Quantize to 0.1m (tenths of a 3D meter) for compact JSON & seamless shared edges
      heights[rowBase + ix] = Math.round(sampleBakedGroundY(wx, wz) * 10);
    }
  }

  const props = chunkProps.get(key) ?? [];
  const flora = chunkFlora.get(key) ?? [];
  const payloadObj = {
    gx,
    gz,
    n: TERRAIN_GRID_N,
    h: heights,
    p: props,
    f: flora,
  };
  const jsonStr = JSON.stringify(payloadObj);
  const rawBuf = Buffer.from(jsonStr, 'utf8');
  const gzBuf = zlib.gzipSync(rawBuf, { level: 9 });
  const hash = crypto.createHash('sha1').update(rawBuf).digest('hex').slice(0, 10);
  versionHash.update(key).update(hash);

  fs.writeFileSync(path.join(serverDir, 'chunks', `${key}.json.gz`), gzBuf);
  fs.writeFileSync(path.join(publicDir, 'chunks', `${key}.json`), rawBuf);

  totalRawBytes += rawBuf.length;
  totalGzBytes += gzBuf.length;

  manifestChunks[key] = {
    h: hash,
    b: gzBuf.length,
    p: props.length,
    f: flora.length,
    r: roadChunkKeys.has(key) ? 1 : 0,
  };
}

const worldVersion = `bandung-v1-${versionHash.digest('hex').slice(0, 10)}`;
const manifestObj = {
  worldId: 'bandung-raya',
  version: worldVersion,
  origin: ORIGIN,
  chunkSizeM: CHUNK_SIZE_M,
  terrainGridN: TERRAIN_GRID_N,
  assets: ASSET_TABLE,
  chunks: manifestChunks,
};

const manifestStr = JSON.stringify(manifestObj);
fs.writeFileSync(path.join(serverDir, 'manifest.json'), manifestStr);
fs.writeFileSync(path.join(publicDir, 'manifest.json'), manifestStr);

console.log(
  `[Bake] SUCCESS! version=${worldVersion} | ${sortedChunkKeys.length} chunks | raw=${(totalRawBytes / 1024 / 1024).toFixed(2)} MB | gzip=${(totalGzBytes / 1024 / 1024).toFixed(2)} MB`,
);

// ---------------------------------------------------------------------------
// 7. Bake Server-Synchronized World Patrol Corridors (Real OSM Loops for Go Server)
// ---------------------------------------------------------------------------
const allGraphNodes = [...HUB_NODES, ...JUNCTION_NODES];
const graphAdj = new Map();
for (const e of OPEN_EDGES) {
  if (!graphAdj.has(e.fromId)) graphAdj.set(e.fromId, []);
  if (!graphAdj.has(e.toId)) graphAdj.set(e.toId, []);
  graphAdj.get(e.fromId).push({ edge: e, reverse: false, to: e.toId });
  graphAdj.get(e.toId).push({ edge: e, reverse: true, to: e.fromId });
}

function shortestPathEdges(startId, endId) {
  if (startId === endId) return [];
  const dist = new Map([[startId, 0]]);
  const prev = new Map();
  const unv = new Set(allGraphNodes.map((n) => n.id));
  while (unv.size > 0) {
    let best = null;
    let bd = Infinity;
    for (const id of unv) {
      const d = dist.get(id) ?? Infinity;
      if (d < bd) {
        bd = d;
        best = id;
      }
    }
    if (!best || best === endId || bd === Infinity) break;
    unv.delete(best);
    for (const nb of graphAdj.get(best) ?? []) {
      if (!unv.has(nb.to)) continue;
      const alt = bd + nb.edge.distanceM;
      if (alt < (dist.get(nb.to) ?? Infinity)) {
        dist.set(nb.to, alt);
        prev.set(nb.to, { from: best, edge: nb.edge, reverse: nb.reverse });
      }
    }
  }
  const steps = [];
  let cur = endId;
  while (cur !== startId) {
    const s = prev.get(cur);
    if (!s) return [];
    steps.unshift(s);
    cur = s.from;
  }
  return steps;
}

function downsamplePoints(pts, minStepM = 35) {
  if (pts.length <= 2) return pts;
  const out = [pts[0]];
  let lastD = pts[0].d;
  for (let i = 1; i < pts.length - 1; i++) {
    if (pts[i].d - lastD >= minStepM) {
      out.push(pts[i]);
      lastD = pts[i].d;
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function buildClosedPatrolPolyline(waypoints, coveredEdgeIds) {
  const pts = [];
  let accDist = 0;
  for (let w = 0; w < waypoints.length; w++) {
    const a = waypoints[w];
    const b = waypoints[(w + 1) % waypoints.length];
    const steps = shortestPathEdges(a, b);
    for (const st of steps) {
      if (coveredEdgeIds) coveredEdgeIds.add(st.edge.id);
      const raw = st.reverse ? [...st.edge.points].reverse() : st.edge.points;
      const edgeLen = st.edge.distanceM;
      for (let i = 0; i < raw.length; i++) {
        if (pts.length > 0 && i === 0) continue;
        const p = raw[i];
        const segD = st.reverse ? Math.max(0, edgeLen - p.distanceM) : p.distanceM;
        pts.push({
          d: Number((accDist + segD).toFixed(1)),
          lat: Number(p.lat.toFixed(6)),
          lon: Number(p.lon.toFixed(6)),
          ele: Number(p.elevationM.toFixed(1)),
        });
      }
      accDist += edgeLen;
    }
  }
  return { totalDistanceM: Math.round(accDist), points: downsamplePoints(pts, 35) };
}

function buildOutAndBackEdgeCorridor(edge) {
  const raw = edge.points;
  const edgeLen = edge.distanceM;
  if (!raw || raw.length < 2 || edgeLen < 120) return null;
  const pts = [];
  for (let i = 0; i < raw.length; i++) {
    const p = raw[i];
    pts.push({
      d: Number(p.distanceM.toFixed(1)),
      lat: Number(p.lat.toFixed(6)),
      lon: Number(p.lon.toFixed(6)),
      ele: Number(p.elevationM.toFixed(1)),
    });
  }
  for (let i = raw.length - 2; i >= 0; i--) {
    const p = raw[i];
    const revD = edgeLen + Math.max(0, edgeLen - p.distanceM);
    pts.push({
      d: Number(revD.toFixed(1)),
      lat: Number(p.lat.toFixed(6)),
      lon: Number(p.lon.toFixed(6)),
      ele: Number(p.elevationM.toFixed(1)),
    });
  }
  return {
    id: `patrol-edge-${edge.id}`,
    name: edge.name || edge.id,
    totalDistanceM: Math.round(edgeLen * 2),
    points: downsamplePoints(pts, 35),
  };
}

const PATROL_SPECS = [
  { id: 'patrol-rshs-lembang', name: 'RSHS – Setiabudi – Lembang', waypoints: ['rshs', 'lembang'] },
  { id: 'patrol-kota-bec-dago', name: 'Alun-Alun – BEC – Gedung Sate – Dago', waypoints: ['alun_alun', 'gasibu', 'dago_bawah', 'ciumbuleuit', 'setiabudi', 'rshs'] },
  { id: 'patrol-pasteur-cimahi', name: 'RSHS – Pasteur – Cimahi', waypoints: ['rshs', 'pasteur', 'cimahi'] },
  { id: 'patrol-lembang-cisarua', name: 'Lembang – Parongpong – Cisarua – Ledeng', waypoints: ['lembang', 'parongpong', 'cisarua', 'ledeng'] },
  { id: 'patrol-timur-selatan', name: 'Gasibu – Cicaheum – Buah Batu – Alun-Alun', waypoints: ['gasibu', 'cicaheum', 'buah_batu', 'alun_alun'] },
];

const coveredEdgeIds = new Set();
const patrolCorridors = PATROL_SPECS.map((spec) => ({
  id: spec.id,
  name: spec.name,
  ...buildClosedPatrolPolyline(spec.waypoints, coveredEdgeIds),
})).filter((c) => c.points.length >= 4);

// Also cover EVERY remaining OSM road across Bandung Raya so WORLD_BOT_COUNT=1500
// populates all 326.6 km (Lembang, Dago, Cimahi, KBP, Jatinangor, Ciwidey, Pangalengan, etc.)!
for (const edge of OPEN_EDGES) {
  if (coveredEdgeIds.has(edge.id)) continue;
  const cor = buildOutAndBackEdgeCorridor(edge);
  if (cor && cor.points.length >= 4) {
    patrolCorridors.push(cor);
  }
}

const patrolJson = JSON.stringify({ version: worldVersion, corridors: patrolCorridors });
fs.writeFileSync(path.join(serverDir, 'patrol_corridors.json'), patrolJson);
fs.writeFileSync(path.join(publicDir, 'patrol_corridors.json'), patrolJson);
const totalPatrolKm = patrolCorridors.reduce((s, c) => s + c.totalDistanceM, 0) / 1000;
console.log(
  `[Bake] Baked ${patrolCorridors.length} all-Bandung patrol corridors (${totalPatrolKm.toFixed(1)} km loop dist, ${(Buffer.byteLength(patrolJson) / 1024).toFixed(1)} KB)`,
);
