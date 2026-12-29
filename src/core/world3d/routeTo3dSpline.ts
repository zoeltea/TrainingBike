import * as THREE from 'three';
import { addTeaGarden } from './teaGarden';
import type { Route } from '../../types/cycling';
import {
  buildRoad3DPoints,
  computeRightHandedForwardBasis,
  sampleRoadFrameAtDistance,
  type Road3DPoint,
  type RoadFrame3D,
} from './kinematics';
import { interpolateGradientHex } from './gradientTheme';

export interface Road3DVisual {
  group: THREE.Group;
  roadPoints: Road3DPoint[];
  totalDistanceM: number;
  loopable: boolean;
  updateChevrons: (riderDistanceM: number, timeSec: number) => void;
  sampleFrame: (distanceM: number) => RoadFrame3D;
  /** Non-wrapping finite endpoint sampler for building 3D geometry & roadside props without loop-seam foldback */
  sampleGeometryFrame: (distanceM: number) => RoadFrame3D;
  /** Spatial clearance check so trees/villas/bushes never overlap an adjacent hairpin or crossing road segment */
  isClearOfRoad: (x: number, z: number, minClearanceM: number) => boolean;
  /** Curvature-clamped lateral bank extent (extra offset beyond road edge) at distanceM */
  getSideCapAt: (distanceM: number, side: -1 | 1) => number;
  dispose: () => void;
}

interface RoadSpatialCellItem {
  x: number;
  z: number;
  dist: number;
}

/**
 * Pure helper computing smooth curvature-safe and self-overlap-safe lateral terrain extents
 * for both left (-right) and right (+right) hillside ribbons.
 * Prevents inner-turn foldover (giant overhead green ceilings) on tight hairpins, switchbacks,
 * and out-and-back / parallel road segments.
 */
export function computeRoadBankSideCaps(
  samples: Array<{ dist: number; frame: RoadFrame3D }>,
  roadHalfW: number,
  maxOffM: number,
): {
  leftCaps: number[];
  rightCaps: number[];
  isClearOfRoad: (x: number, z: number, minClearanceM: number) => boolean;
} {
  const n = samples.length;
  const leftRaw = new Array<number>(n).fill(maxOffM);
  const rightRaw = new Array<number>(n).fill(maxOffM);

  // Build lightweight 2D XZ spatial hash grid (24m cells) for O(1) overlap & prop clearance checks
  const cellSize = 24;
  const grid = new Map<string, RoadSpatialCellItem[]>();
  const cellKey = (cx: number, cz: number) => `${cx},${cz}`;

  for (let i = 0; i < n; i++) {
    const p = samples[i].frame.position;
    const cx = Math.floor(p.x / cellSize);
    const cz = Math.floor(p.z / cellSize);
    const key = cellKey(cx, cz);
    let list = grid.get(key);
    if (!list) {
      list = [];
      grid.set(key, list);
    }
    list.push({ x: p.x, z: p.z, dist: samples[i].dist });
  }

  const probeDists = [10, 24, 46, 76, 112];

  for (let i = 0; i < n; i++) {
    const { dist, frame: f } = samples[i];
    const rx = f.right.x;
    const rz = f.right.z;
    const tx = f.tangent.x;
    const tz = f.tangent.z;

    // 1. Horizontal signed curvature across both tight 1-step and smoothed 2-step windows:
    //    > 0 means turning RIGHT (center of curvature on +right); < 0 means turning LEFT (-right).
    let maxRightKappa = 0;
    let maxLeftKappa = 0;
    for (const halfWin of [1, 2]) {
      const iPrev = Math.max(0, i - halfWin);
      const iNext = Math.min(n - 1, i + halfWin);
      if (iNext <= iPrev) continue;
      const ds = Math.max(2, samples[iNext].dist - samples[iPrev].dist);
      const tp = samples[iPrev].frame.tangent;
      const tn = samples[iNext].frame.tangent;
      const lp = Math.hypot(tp.x, tp.z) || 1;
      const ln = Math.hypot(tn.x, tn.z) || 1;
      const dtx = tn.x / ln - tp.x / lp;
      const dtz = tn.z / ln - tp.z / lp;
      const signedKappa = (dtx * rx + dtz * rz) / ds;
      if (signedKappa > maxRightKappa) maxRightKappa = signedKappa;
      if (-signedKappa > maxLeftKappa) maxLeftKappa = -signedKappa;
    }

    // Never allow hillside offset to cross the center of curvature (stay <= 65% of turn radius R = 1/kappa)
    let capR = maxRightKappa > 1e-4 ? Math.max(0.5, 0.65 / maxRightKappa - roadHalfW) : maxOffM;
    let capL = maxLeftKappa > 1e-4 ? Math.max(0.5, 0.65 / maxLeftKappa - roadHalfW) : maxOffM;
    capR = Math.min(maxOffM, capR);
    capL = Math.min(maxOffM, capL);

    // 2. Non-local road proximity check along both lateral rays (prevents switchback/parallel road burial)
    for (const side of [-1, 1] as const) {
      let cap = side === 1 ? capR : capL;
      for (const probe of probeDists) {
        if (probe > cap + roadHalfW + 12) break;
        const px = f.position.x + rx * side * probe;
        const pz = f.position.z + rz * side * probe;
        const cx = Math.floor(px / cellSize);
        const cz = Math.floor(pz / cellSize);
        for (let dx = -1; dx <= 1; dx++) {
          for (let dz = -1; dz <= 1; dz++) {
            const bucket = grid.get(cellKey(cx + dx, cz + dz));
            if (!bucket) continue;
            for (let b = 0; b < bucket.length; b++) {
              const other = bucket[b];
              if (Math.abs(other.dist - dist) < 75) continue;
              const vx = other.x - f.position.x;
              const vz = other.z - f.position.z;
              const along = vx * tx + vz * tz;
              if (Math.abs(along) > 40) continue;
              const lat = (vx * rx + vz * rz) * side;
              if (lat > 0) {
                // Meet halfway between adjacent road segments with generous safety clearance
                const safeOff = Math.max(0.4, lat * 0.44 - roadHalfW);
                if (safeOff < cap) cap = safeOff;
              }
            }
          }
        }
      }
      if (side === 1) capR = cap;
      else capL = cap;
    }

    rightRaw[i] = capR;
    leftRaw[i] = capL;
  }

  // Smooth caps without ever exceeding the local safe ceiling (tapers cleanly into & out of corners)
  const smoothCaps = (raw: number[]): number[] => {
    let cur = raw.slice();
    for (let pass = 0; pass < 3; pass++) {
      const next = new Array<number>(n);
      for (let i = 0; i < n; i++) {
        const a = cur[Math.max(0, i - 1)];
        const b = cur[i];
        const c = cur[Math.min(n - 1, i + 1)];
        next[i] = Math.min(raw[i], a * 0.25 + b * 0.5 + c * 0.25);
      }
      cur = next;
    }
    return cur;
  };

  const leftCaps = smoothCaps(leftRaw);
  const rightCaps = smoothCaps(rightRaw);

  const isClearOfRoad = (x: number, z: number, minClearanceM: number): boolean => {
    const minSq = minClearanceM * minClearanceM;
    const cx = Math.floor(x / cellSize);
    const cz = Math.floor(z / cellSize);
    const span = Math.max(1, Math.ceil(minClearanceM / cellSize));
    for (let dx = -span; dx <= span; dx++) {
      for (let dz = -span; dz <= span; dz++) {
        const bucket = grid.get(cellKey(cx + dx, cz + dz));
        if (!bucket) continue;
        for (let b = 0; b < bucket.length; b++) {
          const ddx = bucket[b].x - x;
          const ddz = bucket[b].z - z;
          if (ddx * ddx + ddz * ddz < minSq) return false;
        }
      }
    }
    return true;
  };

  return { leftCaps, rightCaps, isClearOfRoad };
}

/**
 * High-detail procedural sunlit mountain road asphalt (albedo + bump + roughness maps).
 * Matches the weathered slate-grey Lembang highland tarmac with organic micro-cracks,
 * subtle tire-wear sheen, crisp white edge stripes, and dashed center line.
 */
function createAsphaltTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const w = 1024;
  const h = 1024;

  // 1. Albedo Canvas
  const cColor = document.createElement('canvas');
  cColor.width = w;
  cColor.height = h;
  const ctx = cColor.getContext('2d')!;

  // Warm sunlit weathered mountain tarmac base
  ctx.fillStyle = '#5c626c';
  ctx.fillRect(0, 0, w, h);

  // Subtle tonal asphalt patches for lived-in realism
  for (let i = 0; i < 42; i++) {
    const px = ((i * 173 + 41) % w);
    const py = ((i * 263 + 89) % h);
    const rx = 50 + (i % 5) * 28;
    const ry = 80 + (i % 7) * 34;
    const shade = i % 2 === 0 ? 'rgba(42,47,54,0.16)' : 'rgba(130,136,144,0.12)';
    const g = ctx.createRadialGradient(px, py, 6, px, py, Math.max(rx, ry));
    g.addColorStop(0, shade);
    g.addColorStop(1, 'rgba(92,98,108,0)');
    ctx.fillStyle = g;
    ctx.fillRect(px - rx, py - ry, rx * 2, ry * 2);
  }

  // Polished darker tire-wear tracks in both lanes
  const drawTrack = (cx: number, trackW: number, alpha: number) => {
    const g = ctx.createLinearGradient(cx - trackW, 0, cx + trackW, 0);
    g.addColorStop(0, 'rgba(32,36,42,0)');
    g.addColorStop(0.5, `rgba(32,36,42,${alpha})`);
    g.addColorStop(1, 'rgba(32,36,42,0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - trackW, 0, trackW * 2, h);
  };
  drawTrack(220, 72, 0.22);
  drawTrack(365, 68, 0.18);
  drawTrack(655, 68, 0.19);
  drawTrack(800, 72, 0.22);

  // Fine mineral aggregate stone grain
  for (let i = 0; i < 42000; i++) {
    const x = (i * 197 + ((i >> 6) * 53)) % w;
    const y = (i * 389 + ((i >> 5) * 97)) % h;
    const v = 70 + (i % 46);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Natural meandering tar repair seams & fine asphalt cracks (seamless vertical wrap)
  ctx.strokeStyle = 'rgba(34,38,44,0.42)';
  ctx.lineWidth = 2.2;
  const crackSeeds = [190, 508, 725, 845];
  for (let c = 0; c < crackSeeds.length; c++) {
    ctx.beginPath();
    let cx = crackSeeds[c];
    ctx.moveTo(cx, 0);
    for (let y = 0; y <= h; y += 32) {
      const sway = Math.sin((y / h) * Math.PI * 4 + c * 1.9) * 14 + Math.cos((y / h) * Math.PI * 8 + c) * 5;
      ctx.lineTo(cx + sway, y);
    }
    ctx.stroke();
  }

  // Dusty sunlit gravel/earth verge feathering at outer edges
  const leftDust = ctx.createLinearGradient(0, 0, 54, 0);
  leftDust.addColorStop(0, 'rgba(138,124,98,0.68)');
  leftDust.addColorStop(0.65, 'rgba(126,115,94,0.22)');
  leftDust.addColorStop(1, 'rgba(126,115,94,0)');
  ctx.fillStyle = leftDust;
  ctx.fillRect(0, 0, 54, h);

  const rightDust = ctx.createLinearGradient(w - 54, 0, w, 0);
  rightDust.addColorStop(0, 'rgba(126,115,94,0)');
  rightDust.addColorStop(0.35, 'rgba(126,115,94,0.22)');
  rightDust.addColorStop(1, 'rgba(138,124,98,0.68)');
  ctx.fillStyle = rightDust;
  ctx.fillRect(w - 54, 0, 54, h);

  // Crisp slightly weathered white outer edge lines
  ctx.fillStyle = 'rgba(241, 243, 246, 0.90)';
  ctx.fillRect(46, 0, 16, h);
  ctx.fillRect(w - 62, 0, 16, h);

  // Crisp dashed white center divider line (exact highway cadence)
  ctx.fillStyle = 'rgba(244, 246, 248, 0.92)';
  for (let y = 44; y < h; y += 256) {
    ctx.fillRect(w / 2 - 9, y, 18, 126);
  }

  // Subtle asphalt wear specks over painted lines so they feel truly painted on stone
  ctx.fillStyle = 'rgba(92,98,108,0.32)';
  for (let i = 0; i < 650; i++) {
    const lx = i % 3 === 0 ? 46 + (i % 16) : i % 3 === 1 ? w - 62 + (i % 16) : w / 2 - 9 + (i % 18);
    const ly = (i * 167) % h;
    ctx.fillRect(lx, ly, 3, 2);
  }

  const map = new THREE.CanvasTexture(cColor);
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = maxAnisotropy;
  map.colorSpace = THREE.SRGBColorSpace;

  // 2. Bump Map (Linear DataTexture via Canvas — crisp mineral micro-relief)
  const cBump = document.createElement('canvas');
  cBump.width = 512;
  cBump.height = 512;
  const bCtx = cBump.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 28000; i++) {
    const x = (i * 131 + ((i >> 5) * 41)) % 512;
    const y = (i * 257 + ((i >> 4) * 67)) % 512;
    const v = 90 + (i % 86);
    bCtx.fillStyle = `rgb(${v},${v},${v})`;
    bCtx.fillRect(x, y, 2, 2);
  }
  const bumpMap = new THREE.CanvasTexture(cBump);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = maxAnisotropy;

  // 3. Roughness Map (Linear — tire lanes slightly glossier under sunlit morning graze!)
  const cRough = document.createElement('canvas');
  cRough.width = 512;
  cRough.height = 512;
  const rCtx = cRough.getContext('2d')!;
  rCtx.fillStyle = '#d4d4d4'; // ~0.83 base roughness
  rCtx.fillRect(0, 0, 512, 512);

  const drawSmoothLane = (cx: number, rw: number) => {
    const g = rCtx.createLinearGradient(cx - rw, 0, cx + rw, 0);
    g.addColorStop(0, 'rgba(130,130,130,0)');
    g.addColorStop(0.5, 'rgba(140,140,140,0.68)'); // ~0.62 polished tire sheen
    g.addColorStop(1, 'rgba(130,130,130,0)');
    rCtx.fillStyle = g;
    rCtx.fillRect(cx - rw, 0, rw * 2, 512);
  };
  drawSmoothLane(110, 38);
  drawSmoothLane(182, 34);
  drawSmoothLane(328, 34);
  drawSmoothLane(400, 38);

  const roughnessMap = new THREE.CanvasTexture(cRough);
  roughnessMap.wrapS = THREE.ClampToEdgeWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = maxAnisotropy;

  return { map, bumpMap, roughnessMap };
}

/**
 * Procedural Lembang Tea-Plantation Terrace texture with sunlit green contour hedges
 * and shaded furrow lines (gives the signature stepped terraced hillside look).
 */
function createTeaTerraceTexture(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Rich highland tea-green base
  ctx.fillStyle = '#4e7c36';
  ctx.fillRect(0, 0, size, size);

  // Horizontal contour tea-plantation rows (aligned along road direction = V axis -> strips along U!)
  const rowCount = 8;
  const rowW = size / rowCount;
  for (let r = 0; r < rowCount; r++) {
    const x0 = r * rowW;
    const g = ctx.createLinearGradient(x0, 0, x0 + rowW, 0);
    g.addColorStop(0.0, '#2c5025'); // shaded terrace furrow
    g.addColorStop(0.18, '#3f6b2d');
    g.addColorStop(0.45, '#64983f'); // sunlit bright leaf crown
    g.addColorStop(0.75, '#76aa48'); // warm sunlit rim
    g.addColorStop(0.92, '#477231');
    g.addColorStop(1.0, '#2b4d24');
    ctx.fillStyle = g;
    ctx.fillRect(x0, 0, rowW + 1, size);
  }

  // Organic leafy canopy dapple across the tea hedges
  for (let i = 0; i < 9000; i++) {
    const x = (i * 157 + ((i >> 5) * 37)) % size;
    const y = (i * 293 + ((i >> 4) * 61)) % size;
    const bright = i % 3 === 0;
    ctx.fillStyle = bright ? 'rgba(164, 206, 98, 0.22)' : 'rgba(28, 56, 22, 0.22)';
    ctx.fillRect(x, y, 4, 4);
  }

  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = maxAnisotropy;
  map.colorSpace = THREE.SRGBColorSpace;

  // Matching terraced height bump map
  const bCan = document.createElement('canvas');
  bCan.width = 256;
  bCan.height = 256;
  const bCtx = bCan.getContext('2d')!;
  const bRowW = 256 / rowCount;
  for (let r = 0; r < rowCount; r++) {
    const x0 = r * bRowW;
    const g = bCtx.createLinearGradient(x0, 0, x0 + bRowW, 0);
    g.addColorStop(0.0, '#2a2a2a');
    g.addColorStop(0.35, '#bdbdbd');
    g.addColorStop(0.75, '#e8e8e8');
    g.addColorStop(1.0, '#2a2a2a');
    bCtx.fillStyle = g;
    bCtx.fillRect(x0, 0, bRowW + 1, 256);
  }
  const bumpMap = new THREE.CanvasTexture(bCan);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;

  return { map, bumpMap };
}

/**
 * Indonesian mountain road delineator post texture (clean white post with black & yellow band).
 */
function createDelineatorTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#f2f0ea';
  ctx.fillRect(0, 0, 128, 256);

  // Upper black warning collar
  ctx.fillStyle = '#1b1d22';
  ctx.fillRect(0, 26, 128, 66);

  // High-visibility amber/yellow reflective rectangle inside black band
  ctx.fillStyle = '#facc15';
  ctx.fillRect(24, 40, 80, 38);

  // Subtle base dirt weathering
  const dirt = ctx.createLinearGradient(0, 200, 0, 256);
  dirt.addColorStop(0, 'rgba(96,82,62,0)');
  dirt.addColorStop(1, 'rgba(96,82,62,0.45)');
  ctx.fillStyle = dirt;
  ctx.fillRect(0, 200, 128, 56);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Glowing holographic road navigation chevron texture (matching mockup's crisp luminous arrow).
 */
function createHolographicChevronTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, size, size);

  const traceChevron = () => {
    ctx.beginPath();
    ctx.moveTo(128, 30); // tip pointing toward +V (forward)
    ctx.lineTo(222, 168);
    ctx.lineTo(184, 198);
    ctx.lineTo(128, 114);
    ctx.lineTo(72, 198);
    ctx.lineTo(34, 168);
    ctx.closePath();
  };

  // Outer soft luminous halo
  ctx.save();
  ctx.shadowColor = '#7dd3fc';
  ctx.shadowBlur = 22;
  traceChevron();
  ctx.fillStyle = 'rgba(186, 230, 253, 0.36)';
  ctx.fill();
  ctx.lineWidth = 9;
  ctx.strokeStyle = 'rgba(224, 242, 254, 0.95)';
  ctx.stroke();
  ctx.restore();

  // Crisp inner bright rim
  traceChevron();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Deterministic smooth mountain terrain height perturbation */
function terrainWave(x: number, z: number): number {
  return (
    Math.sin(x * 0.02 + z * 0.016) * 4.8 +
    Math.cos(x * 0.045 - z * 0.036) * 2.2 +
    Math.sin(x * 0.1 + z * 0.085) * 0.85
  );
}

/** Sharp craggy noise for the stylized faceted right-side rock cliff */
function rockFacetNoise(dist: number, rowIdx: number): number {
  const s1 = Math.sin(dist * 0.27 + rowIdx * 2.1);
  const s2 = Math.cos(dist * 0.61 - rowIdx * 3.7) * 0.55;
  const s3 = Math.sin(dist * 1.13 + rowIdx * 1.3) * 0.28;
  return (s1 + s2 + s3) * 0.58;
}

/**
 * Build the upgraded Bandung–Lembang highland 3D road world:
 * - Sunlit weathered mountain asphalt (albedo + bump + roughness maps)
 * - 3D sculpted corrugated W-beam metallic highway guardrail + steel posts
 * - Stylized faceted sandstone/ochre rock-cut cliff embankment on right shoulder
 * - Lush terraced Lembang tea-plantation hills descending into left valley & crowning right slope
 * - Indonesian white-black-yellow roadside delineator posts
 * - Glowing holographic navigation chevrons smoothly fading ahead of the cyclist
 */
export function buildRoad3DVisual(route: Route, maxAnisotropy = 8): Road3DVisual {
  const group = new THREE.Group();
  const roadPoints = buildRoad3DPoints(route, 1.25);
  const totalDistanceM =
    roadPoints.length > 0 ? roadPoints[roadPoints.length - 1].distanceM : Math.max(100, route.totalDistanceM);
  const loopable = route.loopable;

  const sampleFrame = (distM: number) => sampleRoadFrameAtDistance(roadPoints, distM, loopable);
  // CRITICAL: Static road/hillside geometry MUST sample the finite open [0, totalDistanceM] spline
  // with loopable=false! Otherwise on loopable routes the final ring (dist === totalDistanceM)
  // wraps back to dist=0 via modulo and stretches a giant 20km green terrain ribbon across the sky!
  const sampleGeometryFrame = (distM: number) =>
    sampleRoadFrameAtDistance(roadPoints, Math.max(0, Math.min(totalDistanceM, distM)), false);

  const stepM = Math.max(5.5, Math.min(9.5, totalDistanceM / 920));
  const sampleCount = Math.max(2, Math.ceil(totalDistanceM / stepM) + 1);
  const roadHalfW = 3.85;

  const geoSamples: Array<{ dist: number; frame: RoadFrame3D }> = new Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const dist = Math.min(totalDistanceM, i * stepM);
    geoSamples[i] = { dist, frame: sampleGeometryFrame(dist) };
  }
  const { leftCaps, rightCaps, isClearOfRoad } = computeRoadBankSideCaps(geoSamples, roadHalfW, 130);

  // 1. Asphalt Road Ribbon
  const roadPositions: number[] = [];
  const roadNormals: number[] = [];
  const roadUvs: number[] = [];
  const roadIndices: number[] = [];

  // 2. Terraced Tea-Plantation Hillside Skirt (left valley + upper right hills)
  const bankPositions: number[] = [];
  const bankColors: number[] = [];
  const bankUvs: number[] = [];
  const bankIndices: number[] = [];

  // 3. Dedicated Stylized Faceted Sandstone/Ochre Rock-Cut Cliff (right embankment)
  const cliffPositions: number[] = [];
  const cliffColors: number[] = [];
  const cliffIndices: number[] = [];

  // 4. Sculpted 3D Corrugated W-Beam Metallic Guardrail (6 profile vertices per step!)
  const railPositions: number[] = [];
  const railIndices: number[] = [];
  const railPostTransforms: THREE.Matrix4[] = [];
  const bollardTransforms: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  const tmpColor = new THREE.Color();

  // Left valley terraced slope stations: [extraOffFromRoadEdgeM, baseDyM, colorRole]
  const leftStations: Array<[number, number, number]> = [
    [130, -34, 4],
    [70, -19, 3],
    [34, -9.5, 2],
    [14, -3.6, 2],
    [3.2, -0.45, 1],
    [0.0, -0.04, 1],
  ];
  // Right hillside stations (rising behind & seamlessly continuing above the rock cliff)
  const rightStations: Array<[number, number, number]> = [
    [0.0, -0.04, 1],
    [2.6, 0.12, 1], // grass verge in front of rock cliff
    [9.5, 4.9, 2], // lush tea-terrace crown right atop the rock cut!
    [26, 10.6, 2],
    [60, 19.5, 3],
    [130, 32, 4],
  ];
  const colsPerRow = leftStations.length + rightStations.length;

  // Rock-cut cliff cross-section stations along right side: [extraOffM, heightM, shadeIdx]
  const cliffProfile: Array<[number, number, number]> = [
    [2.1, -0.15, 0], // base embedded into grass verge
    [3.4, 1.35, 1],
    [5.1, 2.85, 2],
    [7.2, 4.35, 1],
    [9.4, 5.15, 3], // grassy lip tucking under upper tea-terrace slope
  ];
  const cliffCols = cliffProfile.length;
  const cliffPalette = [0x6e5335, 0x8f6e47, 0xa88456, 0x567835];

  // 3D W-Beam Guardrail cross-section: [lateralShiftFromRailCenterM, heightAboveRoadM]
  // Creates a realistic corrugated double-ribbed steel highway rail!
  const wBeamProfile: Array<[number, number]> = [
    [-0.08, 0.84], // top back lip
    [0.07, 0.81], // upper front rib crest
    [-0.02, 0.69], // center concave valley
    [0.08, 0.57], // lower front rib crest
    [-0.08, 0.52], // bottom back flange
  ];
  const railCols = wBeamProfile.length;

  const pickTerraceTint = (role: number, eleM: number) => {
    if (role === 1) return 0xb4ca96; // sunlit roadside verge grass
    if (role === 2) return eleM > 980 ? 0xd0e2a8 : 0xdce8b2; // bright sunlit Lembang tea terraces
    if (role === 3) return 0x9ab892; // mid lush slope
    return 0x7ea294; // distant mist-tinted valley slope
  };

  for (let i = 0; i < sampleCount; i++) {
    const { dist, frame: f } = geoSamples[i];
    const leftCap = leftCaps[i];
    const rightCap = rightCaps[i];
    const hillFactor = f.elevationM > 800 ? 1.0 : 0.62;

    // 1. Asphalt Road vertices
    const lx = f.position.x - f.right.x * roadHalfW;
    const ly = f.position.y - f.right.y * roadHalfW;
    const lz = f.position.z - f.right.z * roadHalfW;
    const rx = f.position.x + f.right.x * roadHalfW;
    const ry = f.position.y + f.right.y * roadHalfW;
    const rz = f.position.z + f.right.z * roadHalfW;

    roadPositions.push(lx, ly, lz, rx, ry, rz);
    roadNormals.push(f.up.x, f.up.y, f.up.z, f.up.x, f.up.y, f.up.z);
    const vCoord = dist / 15.5;
    roadUvs.push(0, vCoord, 1, vCoord);

    // 2. Left & Right Terraced Tea-Plantation Hills (curvature & overlap clamped!)
    for (const [extraOff, baseDy, role] of leftStations) {
      const effOff = Math.min(extraOff, leftCap);
      const scaleRatio = extraOff > 0.001 ? effOff / extraOff : 1;
      const totalOff = roadHalfW + effOff;
      const px = f.position.x - f.right.x * totalOff;
      const pz = f.position.z - f.right.z * totalOff;
      const w = terrainWave(px, pz);
      const waveAmp = Math.min(1, effOff / 26) * scaleRatio;
      const py = f.position.y + baseDy * scaleRatio + w * waveAmp;
      bankPositions.push(px, py, pz);
      tmpColor.setHex(pickTerraceTint(role, f.elevationM));
      bankColors.push(tmpColor.r, tmpColor.g, tmpColor.b);
      bankUvs.push(-effOff / 18, dist / 34);
    }

    for (const [extraOff, baseDy, role] of rightStations) {
      const effOff = Math.min(extraOff, rightCap);
      const scaleRatio = extraOff > 0.001 ? effOff / extraOff : 1;
      const totalOff = roadHalfW + effOff;
      const px = f.position.x + f.right.x * totalOff;
      const pz = f.position.z + f.right.z * totalOff;
      const w = terrainWave(px, pz);
      const waveAmp = Math.min(1, effOff / 24) * scaleRatio;
      const py = f.position.y + baseDy * hillFactor * scaleRatio + w * waveAmp;
      bankPositions.push(px, py, pz);
      tmpColor.setHex(pickTerraceTint(role, f.elevationM));
      bankColors.push(tmpColor.r, tmpColor.g, tmpColor.b);
      bankUvs.push(effOff / 18, dist / 34);
    }

    // 3. Faceted Sandstone/Ochre Rock-Cut Cliff along Right Shoulder (tapers cleanly on tight hairpins)
    const cliffScale = Math.min(1, rightCap / 9.6);
    for (let c = 0; c < cliffCols; c++) {
      const [baseOff, baseH, shadeIdx] = cliffProfile[c];
      const crag = c === 0 || c === cliffCols - 1 ? 0 : rockFacetNoise(dist, c) * cliffScale;
      const off = roadHalfW + Math.min(baseOff * cliffScale + crag * 0.85, Math.max(0.4, rightCap));
      const h = (baseH * hillFactor + Math.abs(crag) * 0.42) * cliffScale;
      const cx = f.position.x + f.right.x * off;
      const cz = f.position.z + f.right.z * off;
      const cy = f.position.y + h;
      cliffPositions.push(cx, cy, cz);

      const baseHex = cliffPalette[shadeIdx];
      tmpColor.setHex(baseHex);
      // Subtle per-facet sunlit ochre variation
      const brightDelta = crag * 0.08;
      cliffColors.push(
        Math.min(1, Math.max(0, tmpColor.r + brightDelta)),
        Math.min(1, Math.max(0, tmpColor.g + brightDelta * 0.85)),
        Math.min(1, Math.max(0, tmpColor.b + brightDelta * 0.6)),
      );
    }

    // 4. Sculpted 3D Corrugated W-Beam Guardrail on Left Valley Shoulder
    const railOff = roadHalfW + 0.62;
    const grBaseX = f.position.x - f.right.x * railOff;
    const grBaseZ = f.position.z - f.right.z * railOff;
    for (const [latShift, yOff] of wBeamProfile) {
      // +latShift pushes beam face toward road (+f.right)
      railPositions.push(
        grBaseX + f.right.x * latShift,
        f.position.y + yOff,
        grBaseZ + f.right.z * latShift,
      );
    }

    // Galvanized Steel Guardrail Support Posts
    dummy.position.set(
      grBaseX - f.right.x * 0.12,
      f.position.y + 0.42,
      grBaseZ - f.right.z * 0.12,
    );
    dummy.rotation.set(0, Math.atan2(f.tangent.x, f.tangent.z), 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    railPostTransforms.push(dummy.matrix.clone());

    // Indonesian White/Black/Yellow Delineator Bollards on Right Shoulder every ~22m
    if (i % 3 === 1) {
      const bOff = roadHalfW + 1.05;
      dummy.position.set(
        f.position.x + f.right.x * bOff,
        f.position.y + 0.46,
        f.position.z + f.right.z * bOff,
      );
      dummy.rotation.set(0, Math.atan2(f.tangent.x, f.tangent.z), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bollardTransforms.push(dummy.matrix.clone());
    }

    if (i < sampleCount - 1) {
      // Road triangles
      const r0 = i * 2;
      roadIndices.push(r0, r0 + 1, r0 + 2, r0 + 1, r0 + 3, r0 + 2);

      // Terrain strips
      const row0 = i * colsPerRow;
      const row1 = (i + 1) * colsPerRow;
      for (let c = 0; c < leftStations.length - 1; c++) {
        bankIndices.push(row0 + c, row0 + c + 1, row1 + c, row0 + c + 1, row1 + c + 1, row1 + c);
      }
      const rStart = leftStations.length;
      for (let c = 0; c < rightStations.length - 1; c++) {
        const a = row0 + rStart + c;
        const b = row1 + rStart + c;
        bankIndices.push(a, a + 1, b, a + 1, b + 1, b);
      }

      // Faceted Cliff triangles
      const c0 = i * cliffCols;
      const c1 = (i + 1) * cliffCols;
      for (let c = 0; c < cliffCols - 1; c++) {
        cliffIndices.push(c0 + c, c0 + c + 1, c1 + c, c0 + c + 1, c1 + c + 1, c1 + c);
      }

      // 3D W-Beam Guardrail triangles
      const g0 = i * railCols;
      const g1 = (i + 1) * railCols;
      for (let c = 0; c < railCols - 1; c++) {
        railIndices.push(g0 + c, g0 + c + 1, g1 + c, g0 + c + 1, g1 + c + 1, g1 + c);
      }
    }
  }

  // Asphalt Road Mesh (PBR with Bump & Roughness Maps)
  const asphalt = createAsphaltTextures(maxAnisotropy);
  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPositions, 3));
  roadGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roadNormals, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUvs, 2));
  roadGeo.setIndex(roadIndices);

  const roadMat = new THREE.MeshStandardMaterial({
    map: asphalt.map,
    bumpMap: asphalt.bumpMap,
    bumpScale: 0.035,
    roughnessMap: asphalt.roughnessMap,
    roughness: 0.92,
    metalness: 0.06,
  });
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  // Terraced Tea-Plantation Hillside Mesh
  const teaTex = createTeaTerraceTexture(maxAnisotropy);
  const bankGeo = new THREE.BufferGeometry();
  bankGeo.setAttribute('position', new THREE.Float32BufferAttribute(bankPositions, 3));
  bankGeo.setAttribute('color', new THREE.Float32BufferAttribute(bankColors, 3));
  bankGeo.setAttribute('uv', new THREE.Float32BufferAttribute(bankUvs, 2));
  bankGeo.setIndex(bankIndices);
  bankGeo.computeVertexNormals();
  const bankMat = new THREE.MeshStandardMaterial({
    map: teaTex.map,
    bumpMap: teaTex.bumpMap,
    bumpScale: 0.25,
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
    side: THREE.FrontSide,
  });
  const bankMesh = new THREE.Mesh(bankGeo, bankMat);
  bankMesh.receiveShadow = true;
  group.add(bankMesh);

  // Stylized Faceted Rock-Cut Cliff Mesh (flatShading: true for painterly geological planes!)
  const cliffGeo = new THREE.BufferGeometry();
  cliffGeo.setAttribute('position', new THREE.Float32BufferAttribute(cliffPositions, 3));
  cliffGeo.setAttribute('color', new THREE.Float32BufferAttribute(cliffColors, 3));
  cliffGeo.setIndex(cliffIndices);
  cliffGeo.computeVertexNormals();
  const cliffMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.94,
    metalness: 0.02,
    side: THREE.FrontSide,
  });
  const cliffMesh = new THREE.Mesh(cliffGeo, cliffMat);
  cliffMesh.receiveShadow = true;
  cliffMesh.castShadow = true;
  group.add(cliffMesh);

  // 3D Corrugated Metallic W-Beam Guardrail + Steel I-Beam Posts
  const railGeo = new THREE.BufferGeometry();
  railGeo.setAttribute('position', new THREE.Float32BufferAttribute(railPositions, 3));
  railGeo.setIndex(railIndices);
  railGeo.computeVertexNormals();
  const railMat = new THREE.MeshStandardMaterial({
    color: 0xb7c0cb,
    roughness: 0.34,
    metalness: 0.72,
    side: THREE.DoubleSide,
  });
  const railMesh = new THREE.Mesh(railGeo, railMat);
  railMesh.castShadow = true;
  railMesh.receiveShadow = true;
  group.add(railMesh);

  const postGeo = new THREE.BoxGeometry(0.11, 0.92, 0.13);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x6f7a87, roughness: 0.44, metalness: 0.64 });
  if (railPostTransforms.length > 0) {
    const postInst = new THREE.InstancedMesh(postGeo, postMat, railPostTransforms.length);
    railPostTransforms.forEach((m, idx) => postInst.setMatrixAt(idx, m));
    postInst.instanceMatrix.needsUpdate = true;
    postInst.frustumCulled = false;
    postInst.castShadow = true;
    group.add(postInst);
  }

  // Authentic Indonesian Roadside Delineator Posts (white + black/yellow stripe)
  const delineatorTex = createDelineatorTexture();
  const bollardGeo = new THREE.BoxGeometry(0.15, 0.96, 0.09);
  const bollardMat = new THREE.MeshStandardMaterial({
    map: delineatorTex,
    roughness: 0.48,
    metalness: 0.08,
  });
  if (bollardTransforms.length > 0) {
    const bInst = new THREE.InstancedMesh(bollardGeo, bollardMat, bollardTransforms.length);
    bollardTransforms.forEach((m, idx) => bInst.setMatrixAt(idx, m));
    bInst.instanceMatrix.needsUpdate = true;
    bInst.frustumCulled = false;
    bInst.castShadow = true;
    group.add(bInst);
  }

  // 5. Holographic Glowing Navigation Chevrons (matching mockup's crisp floating arrow ahead of bike!)
  const chevronTex = createHolographicChevronTexture();
  const chevronGeo = new THREE.PlaneGeometry(1.55, 1.55);
  // Rotate so plane lies flat on road and texture top (-Y canvas -> +V) points along +Z forward
  chevronGeo.rotateX(-Math.PI / 2);
  chevronGeo.rotateY(Math.PI);

  const chevronMeshes: THREE.Mesh[] = [];
  const chevronMats: THREE.MeshBasicMaterial[] = [];

  for (let i = 0; i < 4; i++) {
    const mat = new THREE.MeshBasicMaterial({
      map: chevronTex,
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(chevronGeo, mat);
    group.add(mesh);
    chevronMeshes.push(mesh);
    chevronMats.push(mat);
  }

  const mBasis = new THREE.Matrix4();
  const vX = new THREE.Vector3();
  const vY = new THREE.Vector3();
  const vZ = new THREE.Vector3();
  const cyanTint = new THREE.Color(0x67e8f9);
  const gradTint = new THREE.Color();

  const smoothstep = (edge0: number, edge1: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };

  const updateChevrons = (riderDistanceM: number, timeSec: number) => {
    const spacingM = 11.5;
    const totalSpanM = chevronMeshes.length * spacingM;
    const flowOffset = (timeSec * 3.0) % spacingM;

    for (let i = 0; i < chevronMeshes.length; i++) {
      const aheadM = 2.4 + i * spacingM + flowOffset;
      const sampleD = riderDistanceM + aheadM;
      const mesh = chevronMeshes[i];

      if (!loopable && sampleD > totalDistanceM) {
        mesh.visible = false;
        continue;
      }

      mesh.visible = true;
      const f = sampleFrame(sampleD);
      // Positioned slightly right-of-center ahead of cyclist (matching mockup framing)
      mesh.position.set(
        f.position.x + f.right.x * 0.85 + f.up.x * 0.045,
        f.position.y + f.right.y * 0.85 + f.up.y * 0.045,
        f.position.z + f.right.z * 0.85 + f.up.z * 0.045,
      );

      const basis = computeRightHandedForwardBasis(f);
      vX.set(basis.xAxis.x, basis.xAxis.y, basis.xAxis.z);
      vY.set(basis.yAxis.x, basis.yAxis.y, basis.yAxis.z);
      vZ.set(basis.zAxis.x, basis.zAxis.y, basis.zAxis.z);
      mBasis.makeBasis(vX, vY, vZ);
      mesh.quaternion.setFromRotationMatrix(mBasis);

      // Luminous cyan glow on flat/moderate roads, blending warmly toward amber/coral on steep climbs > 6%
      const mat = chevronMats[i];
      if (f.gradePct > 6.5) {
        gradTint.setHex(interpolateGradientHex(f.gradePct));
        mat.color.copy(cyanTint).lerp(gradTint, Math.min(0.75, (f.gradePct - 6.5) / 6));
      } else {
        mat.color.copy(cyanTint);
      }

      const fadeIn = smoothstep(2.4, 6.2, aheadM);
      const fadeOut = 1 - smoothstep(totalSpanM - 12, totalSpanM + 2.4, aheadM);
      mat.opacity = fadeIn * fadeOut * 0.88;
    }
  };

  const disposeGarden = addTeaGarden({ group, totalDistanceM }, bankGeo, stepM, colsPerRow, leftStations.length);
  const dispose = () => {
    disposeGarden();
    asphalt.map.dispose();
    asphalt.bumpMap.dispose();
    asphalt.roughnessMap.dispose();
    teaTex.map.dispose();
    teaTex.bumpMap.dispose();
    delineatorTex.dispose();
    chevronTex.dispose();
    roadGeo.dispose();
    roadMat.dispose();
    bankGeo.dispose();
    bankMat.dispose();
    cliffGeo.dispose();
    cliffMat.dispose();
    railGeo.dispose();
    railMat.dispose();
    postGeo.dispose();
    postMat.dispose();
    bollardGeo.dispose();
    bollardMat.dispose();
    chevronGeo.dispose();
    chevronMats.forEach((m) => m.dispose());
  };

  const getSideCapAt = (distanceM: number, side: -1 | 1): number => {
    const idx = Math.max(0, Math.min(sampleCount - 1, Math.round(distanceM / stepM)));
    return side === 1 ? rightCaps[idx] : leftCaps[idx];
  };

  return {
    group,
    roadPoints,
    totalDistanceM,
    loopable,
    updateChevrons,
    sampleFrame,
    sampleGeometryFrame,
    isClearOfRoad,
    getSideCapAt,
    dispose,
  };
}
