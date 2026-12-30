import * as THREE from 'three';
import type { GraphicsQuality, Route, WorldTimeOfDay } from '../../types/cycling';
import type { Road3DVisual } from './routeTo3dSpline';
import { mountIndonesianScenery3D } from './sceneryInstancer3d';
import { createCanonicalBandungWorldStreamer } from './worldChunkStreamer3d';

export interface Environment3D {
  group: THREE.Group;
  isCanonicalBandung: boolean;
  ready: Promise<void>;
  isReady: () => boolean;
  applyTimeOfDay: (scene: THREE.Scene, timeOfDay: WorldTimeOfDay, quality: GraphicsQuality) => void;
  setQuality: (quality: GraphicsQuality) => void;
  updateCenter: (x: number, y: number, z: number) => void;
  dispose: () => void;
}

/**
 * High-resolution procedural Bandung–Lembang highland sky dome (1024x512)
 * with warm golden-cream morning horizon glow, atmospheric scattering, and soft sunlit clouds.
 */
function createSkyDomeTexture(timeOfDay: WorldTimeOfDay): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  if (timeOfDay === 'sunset') {
    grad.addColorStop(0.0, '#1a1b44');
    grad.addColorStop(0.24, '#4c225a');
    grad.addColorStop(0.42, '#be505a');
    grad.addColorStop(0.51, '#f59e56');
    grad.addColorStop(0.58, '#fde0b6');
    grad.addColorStop(0.68, '#8a5964');
    grad.addColorStop(1.0, '#292030');
  } else if (timeOfDay === 'night') {
    grad.addColorStop(0.0, '#020617');
    grad.addColorStop(0.32, '#0a1328');
    grad.addColorStop(0.5, '#132340');
    grad.addColorStop(0.62, '#0b1526');
    grad.addColorStop(1.0, '#050914');
  } else {
    // Golden-mist Bandung–Lembang highland morning sky (matches mockup_3d_cyclist.jpg)
    grad.addColorStop(0.0, '#4f8ec4');
    grad.addColorStop(0.2, '#7db4da');
    grad.addColorStop(0.36, '#b7d6e8');
    grad.addColorStop(0.47, '#e4ece8');
    grad.addColorStop(0.535, '#f8efd8');
    grad.addColorStop(0.60, '#e3e9e4');
    grad.addColorStop(0.75, '#7c9a88');
    grad.addColorStop(1.0, '#36583d');
  }

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 512);

  if (timeOfDay === 'night') {
    ctx.fillStyle = 'rgba(226, 232, 240, 0.88)';
    for (let i = 0; i < 240; i++) {
      const sx = (i * 397 + 31) % 1024;
      const sy = (i * 151 + 19) % 230;
      const r = i % 7 === 0 ? 1.8 : i % 3 === 0 ? 1.2 : 0.8;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Broad warm golden horizon bloom band
    const bandY = timeOfDay === 'sunset' ? 268 : 264;
    const bandGrad = ctx.createLinearGradient(0, bandY - 52, 0, bandY + 46);
    if (timeOfDay === 'sunset') {
      bandGrad.addColorStop(0, 'rgba(255, 196, 128, 0)');
      bandGrad.addColorStop(0.5, 'rgba(255, 206, 138, 0.34)');
      bandGrad.addColorStop(1, 'rgba(255, 196, 128, 0)');
    } else {
      bandGrad.addColorStop(0, 'rgba(255, 246, 218, 0)');
      bandGrad.addColorStop(0.52, 'rgba(255, 247, 222, 0.42)');
      bandGrad.addColorStop(1, 'rgba(244, 248, 240, 0)');
    }
    ctx.fillStyle = bandGrad;
    ctx.fillRect(0, bandY - 52, 1024, 98);

    // Luminous morning sun disc & atmospheric scattering corona
    const sunX = timeOfDay === 'sunset' ? 512 : 382;
    const sunY = timeOfDay === 'sunset' ? 248 : 226;
    const sunGlow = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 220);
    if (timeOfDay === 'sunset') {
      sunGlow.addColorStop(0, 'rgba(255, 250, 228, 0.98)');
      sunGlow.addColorStop(0.18, 'rgba(255, 208, 134, 0.68)');
      sunGlow.addColorStop(0.52, 'rgba(248, 152, 94, 0.22)');
      sunGlow.addColorStop(1, 'rgba(248, 152, 94, 0)');
    } else {
      sunGlow.addColorStop(0, 'rgba(255, 253, 242, 0.96)');
      sunGlow.addColorStop(0.2, 'rgba(255, 246, 216, 0.56)');
      sunGlow.addColorStop(0.55, 'rgba(255, 244, 212, 0.18)');
      sunGlow.addColorStop(1, 'rgba(255, 244, 212, 0)');
    }
    ctx.fillStyle = sunGlow;
    ctx.fillRect(sunX - 220, sunY - 220, 440, 440);

    // Layered soft highland morning clouds (lit cream undersides + crisp white crowns)
    for (let i = 0; i < 28; i++) {
      const cx = (i * 139 + 44) % 1024;
      const cy = 92 + ((i * 53) % 128);
      const cw = 64 + ((i * 37) % 112);
      const ch = 10 + (i % 5) * 4.5;

      // Soft warm sunlit under-glow
      ctx.fillStyle =
        timeOfDay === 'sunset' ? 'rgba(255, 200, 162, 0.16)' : 'rgba(255, 252, 240, 0.18)';
      ctx.beginPath();
      ctx.ellipse(cx, cy + ch * 0.28, cw * 1.04, ch * 0.85, 0, 0, Math.PI * 2);
      ctx.fill();

      // Main wispy cloud body
      ctx.fillStyle =
        timeOfDay === 'sunset' ? 'rgba(255, 222, 198, 0.18)' : 'rgba(255, 255, 255, 0.26)';
      ctx.beginPath();
      ctx.ellipse(cx - cw * 0.18, cy, cw * 0.72, ch, 0, 0, Math.PI * 2);
      ctx.ellipse(cx + cw * 0.22, cy + ch * 0.08, cw * 0.62, ch * 0.82, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Create a continuous 360° sculpted volcanic mountain ridge silhouette
 * with vertical vertex-color mist shading so bases dissolve naturally into valley fog
 * while sunlit peaks stand out against the golden morning horizon.
 */
function createMountainRidgeGeometry(
  radius: number,
  baseY: number,
  minHeight: number,
  maxHeight: number,
  seedOffset: number,
  volcanicSpireBias = 0,
): THREE.BufferGeometry {
  const segs = 180;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const x = Math.cos(a) * radius;
    const z = Math.sin(a) * radius;

    // Multi-octave organic Bandung / Tangkuban Perahu / Burangrang volcanic skyline
    const ridgeNoise =
      0.38 * Math.sin(a * 3 + seedOffset) +
      0.26 * Math.sin(a * 7 + seedOffset * 1.7) +
      0.18 * Math.cos(a * 11 - seedOffset * 0.85) +
      0.11 * Math.sin(a * 19 + seedOffset * 2.1) +
      0.07 * Math.cos(a * 31 - seedOffset * 1.3);

    // Optional iconic twin volcanic cones (like Lembang's misty background peaks)
    const volcanoPeak =
      volcanicSpireBias > 0
        ? volcanicSpireBias *
          (Math.exp(-Math.pow(Math.sin((a - 0.65) * 0.5) * 3.8, 2)) +
            0.78 * Math.exp(-Math.pow(Math.sin((a - 2.45) * 0.5) * 4.2, 2)) +
            0.85 * Math.exp(-Math.pow(Math.sin((a - 4.35) * 0.5) * 3.5, 2)))
        : 0;

    const norm = Math.max(0, Math.min(1, ridgeNoise * 0.5 + 0.5));
    const h = minHeight + Math.pow(norm, 1.32) * (maxHeight - minHeight) + volcanoPeak;

    // 3 vertical stations per column: misty base -> mid-slope -> crisp crest
    positions.push(x, baseY, z);
    positions.push(x, baseY + h * 0.44, z);
    positions.push(x, baseY + h, z);

    // Vertex brightness gradient (material color multiplies these cleanly for all times of day!)
    // Bright misty valley skirt at bottom -> rich shadowed ridge body -> sunlit atmospheric crest
    const sunRim = 0.04 * Math.sin(a * 5 + seedOffset);
    colors.push(1.18, 1.18, 1.14); // base softly lifted toward golden morning haze
    colors.push(0.95 + sunRim, 0.96 + sunRim, 0.98); // mid-mountain body
    colors.push(0.84 + sunRim, 0.87 + sunRim, 0.92); // upper ridge silhouette

    if (i < segs) {
      const idx = i * 3;
      const next = (i + 1) * 3;
      // Lower band
      indices.push(idx, next, idx + 1, idx + 1, next, next + 1);
      // Upper band
      indices.push(idx + 1, next + 1, idx + 2, idx + 2, next + 1, next + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createLandmarkSignTexture(name: string, distanceKm: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#121417';
  ctx.fillRect(0, 0, 512, 160);
  ctx.strokeStyle = 'rgba(244,244,242,0.22)';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 504, 152);

  // Crisp Signal Vermilion architectural top rule
  ctx.fillStyle = '#f05423';
  ctx.fillRect(4, 4, 504, 10);

  ctx.fillStyle = '#8c919a';
  ctx.font = '600 20px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`SECTOR  ·  ${distanceKm}`, 256, 48);

  ctx.fillStyle = '#f4f4f2';
  ctx.font = '700 36px system-ui, sans-serif';
  ctx.fillText(name.slice(0, 26), 256, 114);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Exact piecewise-linear terrain elevation matching routeTo3dSpline.ts left/right stations
 * so conifers, broadleaf trees, and roadside shrubs sit firmly rooted on the terraced slopes.
 */
function sampleSlopeOffsetY(side: number, offsetFromCenter: number, elevationM: number): number {
  const roadHalfW = 3.85;
  const extra = Math.max(0, offsetFromCenter - roadHalfW);

  const interp = (pts: Array<[number, number]>, x: number) => {
    if (x <= pts[0][0]) return pts[0][1];
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[i + 1];
      if (x <= x1) {
        const t = (x - x0) / Math.max(0.001, x1 - x0);
        return y0 + (y1 - y0) * t;
      }
    }
    return pts[pts.length - 1][1];
  };

  if (side === -1) {
    return interp(
      [
        [0.0, -0.04],
        [3.2, -0.45],
        [14, -3.6],
        [34, -9.5],
        [70, -19],
        [130, -34],
      ],
      extra,
    );
  }

  const hillFactor = elevationM > 800 ? 1.0 : 0.62;
  return (
    interp(
      [
        [0.0, -0.04],
        [2.6, 0.12],
        [9.5, 4.9],
        [26, 10.6],
        [60, 19.5],
        [130, 32],
      ],
      extra,
    ) * hillFactor
  );
}

/**
 * Build a painterly sunlit Bandung–Lembang 3D highland world matching mockup_3d_cyclist.jpg:
 * - High-res golden-mist atmospheric Sky Dome (morning / sunset / night)
 * - 3 concentric mist-faded sculpted volcanic mountain ranges
 * - Tall slender 5-tier Lembang conifers with sunlit crown shading
 * - Multi-cluster organic broadleaf highland trees + roadside bushes hugging cliff & guardrail
 * - Warm golden raking morning sun with crisp soft PCF shadows across the asphalt
 */
export function buildEnvironment3D(
  route: Route,
  road: Road3DVisual,
  quality: GraphicsQuality,
): Environment3D {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  // 1. Calibrated Golden-Morning 3-Point Outdoor Lighting + Tight Cyclist Shadow Frustum
  const hemiLight = new THREE.HemisphereLight(0xe8f5ff, 0x4a6f39, 1.18);
  group.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff0ce, 2.32);
  sunLight.castShadow = quality !== 'low';
  const shadowRes = quality === 'high' ? 2048 : 1024;
  sunLight.shadow.mapSize.set(shadowRes, shadowRes);
  sunLight.shadow.camera.near = 6;
  sunLight.shadow.camera.far = 145;
  sunLight.shadow.bias = -0.00035;
  sunLight.shadow.normalBias = 0.024;
  sunLight.shadow.radius = 3;
  const d = 22;
  sunLight.shadow.camera.left = -d;
  sunLight.shadow.camera.right = d;
  sunLight.shadow.camera.top = d;
  sunLight.shadow.camera.bottom = -d;
  group.add(sunLight);
  group.add(sunLight.target);

  // Subtle cool atmospheric back-right fill light to sculpt dark carbon & jersey edges
  const rimLight = new THREE.DirectionalLight(0xd4e9fa, 0.56);
  group.add(rimLight);
  group.add(rimLight.target);

  // 2. Procedural Sky Dome (follows rider so horizon never clips)
  const skyGeo = new THREE.SphereGeometry(1240, 36, 24);
  let skyTex = createSkyDomeTexture('morning');
  const skyMat = new THREE.MeshBasicMaterial({
    map: skyTex,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  group.add(skyMesh);
  disposables.push(skyGeo, skyMat);

  // 3. Distant Base Valley Floor (deep below terraced terrain skirt)
  const groundGeo = new THREE.PlaneGeometry(3800, 3800);
  groundGeo.rotateX(-Math.PI / 2);
  const groundMat = new THREE.MeshLambertMaterial({ color: 0x3b633c });
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.position.y = -36;
  group.add(groundMesh);
  disposables.push(groundGeo, groundMat);

  // 4. Three Concentric Layered Atmospheric Volcanic Mountain Ranges (mist-graded!)
  const mountainGroup = new THREE.Group();

  const nearRidgeGeo = createMountainRidgeGeometry(390, -48, 34, 112, 0.7, 0);
  const nearRidgeMat = new THREE.MeshBasicMaterial({
    color: 0x5c7f6f,
    vertexColors: true,
    side: THREE.DoubleSide,
    fog: true,
  });
  const nearRidge = new THREE.Mesh(nearRidgeGeo, nearRidgeMat);

  const midRidgeGeo = createMountainRidgeGeometry(650, -54, 68, 185, 2.1, 42);
  const midRidgeMat = new THREE.MeshBasicMaterial({
    color: 0x85a2ab,
    vertexColors: true,
    side: THREE.DoubleSide,
    fog: true,
  });
  const midRidge = new THREE.Mesh(midRidgeGeo, midRidgeMat);

  const farRidgeGeo = createMountainRidgeGeometry(960, -62, 110, 275, 3.8, 95);
  const farRidgeMat = new THREE.MeshBasicMaterial({
    color: 0xaabec8,
    vertexColors: true,
    side: THREE.DoubleSide,
    fog: true,
  });
  const farRidge = new THREE.Mesh(farRidgeGeo, farRidgeMat);

  mountainGroup.add(nearRidge, midRidge, farRidge);
  group.add(mountainGroup);
  disposables.push(
    nearRidgeGeo,
    nearRidgeMat,
    midRidgeGeo,
    midRidgeMat,
    farRidgeGeo,
    farRidgeMat,
  );

  // 5. Canonical Bandung Open-World Chunk Streamer (Server-Backed Single Source of Truth!)
  //    When riding inside Bandung Raya, ALL terrain, buildings, utility poles, landmarks, trees
  //    & bushes stream from pre-baked 1km x 1km canonical chunks so EVERY browser sees the EXACT
  //    same world regardless of start hub, route distance, or U-Turn direction!
  if (road.isCanonicalBandung) {
    const startFrame = road.sampleGeometryFrame(0);
    const chunkStreamer = createCanonicalBandungWorldStreamer(
      quality,
      startFrame.position.x,
      startFrame.position.z,
    );
    group.add(chunkStreamer.group);

    let currentSkyTime: WorldTimeOfDay = 'morning';
    const applyTimeOfDay = (scene: THREE.Scene, timeOfDay: WorldTimeOfDay, q: GraphicsQuality) => {
      if (timeOfDay !== currentSkyTime) {
        const nextTex = createSkyDomeTexture(timeOfDay);
        skyMat.map = nextTex;
        skyMat.needsUpdate = true;
        skyTex.dispose();
        skyTex = nextTex;
        currentSkyTime = timeOfDay;
      }

      const fogDensity = q === 'low' ? 0.0022 : q === 'medium' ? 0.00145 : 0.0011;
      if (timeOfDay === 'sunset') {
        scene.background = new THREE.Color(0x3a2342);
        scene.fog = new THREE.FogExp2(0xa66368, fogDensity);
        hemiLight.color.setHex(0xffbe88);
        hemiLight.groundColor.setHex(0x2d2334);
        hemiLight.intensity = 1.04;
        sunLight.color.setHex(0xff944a);
        sunLight.intensity = 2.38;
        rimLight.color.setHex(0x8fa4d4);
        rimLight.intensity = 0.54;
        nearRidgeMat.color.setHex(0x52374f);
        midRidgeMat.color.setHex(0x74475d);
        farRidgeMat.color.setHex(0x9b5f6c);
        groundMat.color.setHex(0x283626);
      } else if (timeOfDay === 'night') {
        scene.background = new THREE.Color(0x090b0f);
        scene.fog = new THREE.FogExp2(0x101520, fogDensity * 1.45);
        hemiLight.color.setHex(0x7c98b8);
        hemiLight.groundColor.setHex(0x0c0f15);
        hemiLight.intensity = 0.54;
        sunLight.color.setHex(0xb8cbe0);
        sunLight.intensity = 0.88;
        rimLight.color.setHex(0x4b6380);
        rimLight.intensity = 0.36;
        nearRidgeMat.color.setHex(0x131924);
        midRidgeMat.color.setHex(0x182130);
        farRidgeMat.color.setHex(0x1f2a3d);
        groundMat.color.setHex(0x0c1310);
      } else {
        scene.background = new THREE.Color(0xc4dce8);
        scene.fog = new THREE.FogExp2(0xdde8e6, fogDensity);
        hemiLight.color.setHex(0xeaf6ff);
        hemiLight.groundColor.setHex(0x4a6f39);
        hemiLight.intensity = 1.22;
        sunLight.color.setHex(0xfff0ce);
        sunLight.intensity = 2.32;
        rimLight.color.setHex(0xd4e9fa);
        rimLight.intensity = 0.56;
        nearRidgeMat.color.setHex(0x5b7d6e);
        midRidgeMat.color.setHex(0x86a3ac);
        farRidgeMat.color.setHex(0xb0c4ce);
        groundMat.color.setHex(0x3b633c);
      }

      chunkStreamer.applyTimeOfDay(timeOfDay);
    };

    const updateCenter = (x: number, y: number, z: number) => {
      skyMesh.position.set(x, y, z);
      groundMesh.position.set(x, y - 95, z);
      mountainGroup.position.set(x, y - 28, z);
      sunLight.position.set(x - 38, y + 32, z + 26);
      sunLight.target.position.set(x, y, z);
      sunLight.target.updateMatrixWorld();
      rimLight.position.set(x + 28, y + 22, z - 24);
      rimLight.target.position.set(x, y, z);
      rimLight.target.updateMatrixWorld();
      chunkStreamer.updateCenter(x, z);
    };

    return {
      group,
      isCanonicalBandung: true,
      ready: chunkStreamer.ready,
      isReady: chunkStreamer.isReady,
      applyTimeOfDay,
      setQuality: (nextQ) => chunkStreamer.setQuality(nextQ),
      updateCenter,
      dispose: () => {
        chunkStreamer.dispose();
        skyTex.dispose();
        disposables.forEach((d) => d.dispose());
      },
    };
  }

  // 5 (Fallback for non-Bandung / synthetic routes): Procedural Roadside Biome Props via InstancedMesh
  const densityStep = quality === 'high' ? 12 : quality === 'medium' ? 18 : 30;
  const pineTrunkMatrices: THREE.Matrix4[] = [];
  const pineTiers: THREE.Matrix4[][] = [[], [], [], [], []];
  const pineColors: THREE.Color[] = [];

  const broadTrunkMatrices: THREE.Matrix4[] = [];
  const broadCanopyMainMatrices: THREE.Matrix4[] = [];
  const broadCanopySubMatrices: THREE.Matrix4[] = [];
  const broadColors: THREE.Color[] = [];

  const bushMatrices: THREE.Matrix4[] = [];
  const bushColors: THREE.Color[] = [];

  const buildingWallMatrices: THREE.Matrix4[] = [];
  const buildingRoofMatrices: THREE.Matrix4[] = [];
  const buildingColors: THREE.Color[] = [];

  const dummy = new THREE.Object3D();
  const hash = (n: number) => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
  };

  // Rich Lembang cypress/pine + sunlit highland foliage palettes matching the mockup
  const pinePalette = [0x2a5c32, 0x346a37, 0x24512c, 0x3f753a, 0x2c6134];
  const broadPalette = [0x4f8437, 0x60973e, 0x427431, 0x70a244, 0x568d3a];
  const bushPalette = [0x528836, 0x679c3f, 0x457830, 0x76a846, 0x5c913b];
  const wallPalette = [0xe2d8c8, 0xd4dbe3, 0xebe3d5, 0xc3cdd6];

  const maxD = Math.min(road.totalDistanceM, 30000);
  for (let dist = 10; dist < maxD; dist += densityStep) {
    const f = road.sampleGeometryFrame(dist);
    const seed = dist * 0.173;

    for (const side of [-1, 1] as const) {
      const sideCapExtra = road.getSideCapAt(dist, side);
      const maxPropOffset = 3.85 + sideCapExtra;
      const r1 = hash(seed + side * 7.1);
      const r2 = hash(seed + side * 19.3);
      const r3 = hash(seed + side * 43.7);

      // 5a. Sunlit foreground roadside bushes hugging cliff base (right) & outside guardrail (left)
      if (r3 < 0.86) {
        const bOff = side === 1 ? 5.15 + r1 * 1.15 : 5.45 + r1 * 2.8;
        const bx = f.position.x + f.right.x * side * bOff;
        const bz = f.position.z + f.right.z * side * bOff;
        if (bOff <= maxPropOffset && road.isClearOfRoad(bx, bz, 4.7)) {
          const bScale = 0.62 + r2 * 0.78;
          dummy.position.set(
            bx,
            f.position.y + sampleSlopeOffsetY(side, bOff, f.elevationM) + bScale * 0.34,
            bz,
          );
          dummy.rotation.set(0, r1 * Math.PI * 2, 0);
          dummy.scale.set(bScale * 1.32, bScale * 0.78, bScale * 1.18);
          dummy.updateMatrix();
          bushMatrices.push(dummy.matrix.clone());
          bushColors.push(new THREE.Color(bushPalette[Math.floor(r2 * bushPalette.length)]));
        }
      }

      // Secondary lush tea/cliff-lip scrub right along the top edge of the right rock cut!
      if (side === 1 && r2 < 0.68) {
        const lipOff = 12.8 + r1 * 2.4;
        const lx = f.position.x + f.right.x * lipOff;
        const lz = f.position.z + f.right.z * lipOff;
        if (lipOff <= maxPropOffset && road.isClearOfRoad(lx, lz, 5.2)) {
          const lipScale = 0.72 + r3 * 0.65;
          dummy.position.set(
            lx,
            f.position.y + sampleSlopeOffsetY(1, lipOff, f.elevationM) + lipScale * 0.28,
            lz,
          );
          dummy.rotation.set(0, r3 * Math.PI * 2, 0);
          dummy.scale.set(lipScale * 1.35, lipScale * 0.72, lipScale * 1.2);
          dummy.updateMatrix();
          bushMatrices.push(dummy.matrix.clone());
          bushColors.push(new THREE.Color(bushPalette[Math.floor(r1 * bushPalette.length)]));
        }
      }

      // 5b. Scattered warm pitched-roof hillside villas at lower Bandung (< 820m), set well back
      if (f.elevationM < 820 && r1 < 0.2) {
        const offset = side === 1 ? 18 + r2 * 14 : 15 + r2 * 14;
        if (offset > maxPropOffset - 4) continue;
        const bw = 5.4 + r1 * 4.2;
        const bh = 3.8 + r2 * 3.8;
        const bd = 4.8 + r3 * 4.2;
        const bx = f.position.x + f.right.x * side * offset;
        const by = f.position.y + sampleSlopeOffsetY(side, offset, f.elevationM);
        const bz = f.position.z + f.right.z * side * offset;
        if (!road.isClearOfRoad(bx, bz, 9.2)) continue;
        const yaw = Math.atan2(f.tangent.x, f.tangent.z);

        dummy.position.set(bx, by + bh * 0.44, bz);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(bw, bh, bd);
        dummy.updateMatrix();
        buildingWallMatrices.push(dummy.matrix.clone());
        buildingColors.push(new THREE.Color(wallPalette[Math.floor(r3 * wallPalette.length)]));

        dummy.position.set(bx, by + bh * 0.9 + 1.1, bz);
        dummy.rotation.set(0, yaw + Math.PI / 4, 0);
        dummy.scale.set(bw * 0.82, 2.25, bd * 0.82);
        dummy.updateMatrix();
        buildingRoofMatrices.push(dummy.matrix.clone());
        continue;
      }

      // 5c. Tall Slender 5-Tier Conifers & Multi-Cluster Broadleaf Highland Trees
      // Right side stays cleanly above the rock-cut cliff face (offset >= 14.2m)!
      const treeCount = 2;
      for (let t = 0; t < treeCount; t++) {
        const rt = hash(seed + side * 61 + t * 17.3);
        const rt2 = hash(seed + side * 89 + t * 23.1);
        const rt3 = hash(seed + side * 131 + t * 31.7);

        const offset =
          side === 1
            ? 14.2 + t * 13.5 + rt * 10.5 // perched atop & behind the ochre cliff on tea terraces
            : 8.4 + t * 13.0 + rt * 11.5; // rising up from the left valley below the guardrail

        if (offset > maxPropOffset - 2) continue;
        const px = f.position.x + f.right.x * side * offset;
        const py = f.position.y + sampleSlopeOffsetY(side, offset, f.elevationM) - 0.55;
        const pz = f.position.z + f.right.z * side * offset;
        if (!road.isClearOfRoad(px, pz, 6.4)) continue;

        // Mostly iconic slender conifers (like the mockup), accented with broadleaf valley trees
        const isPine = f.elevationM > 880 ? rt2 > 0.24 : rt2 > 0.42;
        if (isPine) {
          const s = (f.elevationM > 980 ? 1.05 : 0.92) + rt * 0.88;
          const col = new THREE.Color(pinePalette[Math.floor(rt2 * pinePalette.length)]);

          // Bark trunk
          dummy.position.set(px, py + 1.65 * s, pz);
          dummy.rotation.set(0, rt * Math.PI * 2, 0);
          dummy.scale.set(s * 0.92, s * 1.12, s * 0.92);
          dummy.updateMatrix();
          pineTrunkMatrices.push(dummy.matrix.clone());

          // 5 slender stepped conifer tiers (iconic tall Lembang pine silhouette)
          const tierSpecs: Array<[number, number, number]> = [
            [3.15, 1.18, 0.98],
            [4.55, 1.0, 0.96],
            [5.9, 0.82, 0.94],
            [7.15, 0.62, 0.92],
            [8.25, 0.42, 0.88],
          ];
          for (let k = 0; k < 5; k++) {
            const [yH, rScale, hScale] = tierSpecs[k];
            dummy.position.set(px, py + yH * s, pz);
            dummy.rotation.set(0, rt * Math.PI * 2 + k * 0.68, 0);
            dummy.scale.set(s * rScale, s * hScale, s * rScale);
            dummy.updateMatrix();
            pineTiers[k].push(dummy.matrix.clone());
          }
          pineColors.push(col);
        } else {
          // Multi-cluster organic broadleaf highland tree
          const s = 0.88 + rt * 0.72;
          const rotY = rt * Math.PI * 2;
          dummy.position.set(px, py + 1.7 * s, pz);
          dummy.rotation.set(0, rotY, 0);
          dummy.scale.set(s * 0.85, s * 1.15, s * 0.85);
          dummy.updateMatrix();
          broadTrunkMatrices.push(dummy.matrix.clone());

          // Main crown lobe
          dummy.position.set(px, py + 4.15 * s, pz);
          dummy.rotation.set(0, rotY, 0);
          dummy.scale.set(s * 1.55, s * 1.28, s * 1.48);
          dummy.updateMatrix();
          broadCanopyMainMatrices.push(dummy.matrix.clone());

          // Secondary offset sunlit crown lobe for organic silhouette
          const offAng = rt3 * Math.PI * 2;
          dummy.position.set(
            px + Math.cos(offAng) * 0.85 * s,
            py + (4.75 + rt2 * 0.45) * s,
            pz + Math.sin(offAng) * 0.85 * s,
          );
          dummy.rotation.set(0.15, rotY + 1.2, 0.12);
          dummy.scale.set(s * 1.12, s * 1.02, s * 1.08);
          dummy.updateMatrix();
          broadCanopySubMatrices.push(dummy.matrix.clone());

          broadColors.push(new THREE.Color(broadPalette[Math.floor(rt * broadPalette.length)]));
        }
      }
    }
  }

  // Build InstancedMeshes with vertical sunlit crown shading & frustum safety
  if (pineTrunkMatrices.length > 0) {
    const trunkGeo = new THREE.CylinderGeometry(0.15, 0.28, 3.2, 6);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4028, roughness: 0.92 });
    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, pineTrunkMatrices.length);
    pineTrunkMatrices.forEach((m, i) => trunkInst.setMatrixAt(i, m));
    trunkInst.instanceMatrix.needsUpdate = true;
    trunkInst.frustumCulled = false;
    group.add(trunkInst);
    disposables.push(trunkGeo, trunkMat);

    // Slender, crisp-edged 7-sided cone for painterly stepped conifer foliage
    const tierGeo = new THREE.ConeGeometry(1.52, 2.35, 7);
    const tierMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.86,
      metalness: 0.0,
      flatShading: true,
    });
    disposables.push(tierGeo, tierMat);

    // Bottom foliage slightly shaded, top crown brightened by morning sun!
    const tierLightMultipliers = [0.84, 0.93, 1.02, 1.1, 1.18];
    const tmpTint = new THREE.Color();

    for (let k = 0; k < 5; k++) {
      const tierList = pineTiers[k];
      const mult = tierLightMultipliers[k];
      const inst = new THREE.InstancedMesh(tierGeo, tierMat, tierList.length);
      tierList.forEach((m, i) => {
        inst.setMatrixAt(i, m);
        tmpTint.copy(pineColors[i]).multiplyScalar(mult);
        inst.setColorAt(i, tmpTint);
      });
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.frustumCulled = false;
      if (quality === 'high' && k <= 2) inst.castShadow = true;
      group.add(inst);
    }
  }

  if (broadCanopyMainMatrices.length > 0) {
    const btGeo = new THREE.CylinderGeometry(0.16, 0.27, 3.3, 6);
    const btMat = new THREE.MeshStandardMaterial({ color: 0x62462d, roughness: 0.92 });
    const btInst = new THREE.InstancedMesh(btGeo, btMat, broadTrunkMatrices.length);
    broadTrunkMatrices.forEach((m, i) => btInst.setMatrixAt(i, m));
    btInst.instanceMatrix.needsUpdate = true;
    btInst.frustumCulled = false;

    const bcGeo = new THREE.IcosahedronGeometry(1.42, 1);
    const bcMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.85,
      metalness: 0.0,
      flatShading: true,
    });

    const bcMainInst = new THREE.InstancedMesh(bcGeo, bcMat, broadCanopyMainMatrices.length);
    const bcSubInst = new THREE.InstancedMesh(bcGeo, bcMat, broadCanopySubMatrices.length);
    const subTint = new THREE.Color();

    broadCanopyMainMatrices.forEach((m, i) => {
      bcMainInst.setMatrixAt(i, m);
      bcMainInst.setColorAt(i, broadColors[i]);
    });
    broadCanopySubMatrices.forEach((m, i) => {
      bcSubInst.setMatrixAt(i, m);
      subTint.copy(broadColors[i]).multiplyScalar(1.12);
      bcSubInst.setColorAt(i, subTint);
    });

    bcMainInst.instanceMatrix.needsUpdate = true;
    if (bcMainInst.instanceColor) bcMainInst.instanceColor.needsUpdate = true;
    bcMainInst.frustumCulled = false;

    bcSubInst.instanceMatrix.needsUpdate = true;
    if (bcSubInst.instanceColor) bcSubInst.instanceColor.needsUpdate = true;
    bcSubInst.frustumCulled = false;

    if (quality === 'high') bcMainInst.castShadow = true;

    group.add(btInst, bcMainInst, bcSubInst);
    disposables.push(btGeo, btMat, bcGeo, bcMat);
  }

  if (bushMatrices.length > 0) {
    const bushGeo = new THREE.DodecahedronGeometry(0.84, 1);
    const bushMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.0,
      flatShading: true,
    });
    const bushInst = new THREE.InstancedMesh(bushGeo, bushMat, bushMatrices.length);
    bushMatrices.forEach((m, i) => {
      bushInst.setMatrixAt(i, m);
      bushInst.setColorAt(i, bushColors[i]);
    });
    bushInst.instanceMatrix.needsUpdate = true;
    if (bushInst.instanceColor) bushInst.instanceColor.needsUpdate = true;
    bushInst.frustumCulled = false;
    group.add(bushInst);
    disposables.push(bushGeo, bushMat);
  }

  const fallbackBuildingGroup = new THREE.Group();
  // Keep primitive fallback boxes hidden on medium/high so old boxy houses NEVER blink before GLB loads!
  fallbackBuildingGroup.visible = quality === 'low';
  if (buildingWallMatrices.length > 0) {
    const wallGeo = new THREE.BoxGeometry(1, 1, 1);
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86 });
    const wallInst = new THREE.InstancedMesh(wallGeo, wallMat, buildingWallMatrices.length);
    buildingWallMatrices.forEach((m, i) => {
      wallInst.setMatrixAt(i, m);
      wallInst.setColorAt(i, buildingColors[i]);
    });
    wallInst.instanceMatrix.needsUpdate = true;
    if (wallInst.instanceColor) wallInst.instanceColor.needsUpdate = true;
    wallInst.frustumCulled = false;

    const roofGeo = new THREE.ConeGeometry(1, 1, 4);
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x9c4a32, roughness: 0.82 });
    const roofInst = new THREE.InstancedMesh(roofGeo, roofMat, buildingRoofMatrices.length);
    buildingRoofMatrices.forEach((m, i) => roofInst.setMatrixAt(i, m));
    roofInst.instanceMatrix.needsUpdate = true;
    roofInst.frustumCulled = false;

    fallbackBuildingGroup.add(wallInst, roofInst);
    group.add(fallbackBuildingGroup);
    disposables.push(wallGeo, wallMat, roofGeo, roofMat);
  }

  // 5d. Real 1:1 Indonesian GLB Buildings, Geo-Pinned Landmarks (Gedung Sate, Monas, etc.),
  //     Tropical Flora & Roadside Props via InstancedMesh (sync on frame 0 when preloaded — ZERO blink!)
  const indonesianScenery = mountIndonesianScenery3D(
    route,
    road,
    quality,
    () => {
      fallbackBuildingGroup.visible = false;
    },
    () => {
      // Only reveal procedural fallback boxes if GLB scenery genuinely failed to load
      fallbackBuildingGroup.visible = true;
    },
  );
  group.add(indonesianScenery.group);

  // 6. 3D Roadside Landmark Checkpoint Signs
  if (route.landmarks && route.landmarks.length > 0) {
    const postGeo = new THREE.CylinderGeometry(0.09, 0.09, 4.2, 8);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x262a31, metalness: 0.65, roughness: 0.35 });
    const boardGeo = new THREE.PlaneGeometry(4.8, 1.5);
    disposables.push(postGeo, postMat, boardGeo);

    for (const lm of route.landmarks) {
      const f = road.sampleGeometryFrame(lm.distanceM);
      const sx = f.position.x + f.right.x * 5.6;
      const sz = f.position.z + f.right.z * 5.6;
      if (!road.isClearOfRoad(sx, sz, 4.4)) continue;
      const signGroup = new THREE.Group();
      signGroup.position.set(sx, f.position.y, sz);
      signGroup.rotation.y = Math.atan2(-f.tangent.x, -f.tangent.z);

      const post = new THREE.Mesh(postGeo, postMat);
      post.position.y = 2.1;
      signGroup.add(post);

      const tex = createLandmarkSignTexture(lm.name, `${(lm.distanceM / 1000).toFixed(1)} km`);
      const boardMat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
      disposables.push(tex, boardMat);

      const board = new THREE.Mesh(boardGeo, boardMat);
      board.position.set(0, 4.0, 0);
      signGroup.add(board);
      group.add(signGroup);
    }
  }

  let currentSkyTime: WorldTimeOfDay = 'morning';

  const applyTimeOfDay = (scene: THREE.Scene, timeOfDay: WorldTimeOfDay, q: GraphicsQuality) => {
    if (timeOfDay !== currentSkyTime) {
      const nextTex = createSkyDomeTexture(timeOfDay);
      skyMat.map = nextTex;
      skyMat.needsUpdate = true;
      skyTex.dispose();
      skyTex = nextTex;
      currentSkyTime = timeOfDay;
    }

    const fogDensity = q === 'low' ? 0.0025 : q === 'medium' ? 0.00175 : 0.00135;

    if (timeOfDay === 'sunset') {
      scene.background = new THREE.Color(0x3a2342);
      scene.fog = new THREE.FogExp2(0xa66368, fogDensity);
      hemiLight.color.setHex(0xffbe88);
      hemiLight.groundColor.setHex(0x2d2334);
      hemiLight.intensity = 1.04;
      sunLight.color.setHex(0xff944a);
      sunLight.intensity = 2.38;
      rimLight.color.setHex(0x8fa4d4);
      rimLight.intensity = 0.54;
      nearRidgeMat.color.setHex(0x52374f);
      midRidgeMat.color.setHex(0x74475d);
      farRidgeMat.color.setHex(0x9b5f6c);
      groundMat.color.setHex(0x283626);
    } else if (timeOfDay === 'night') {
      scene.background = new THREE.Color(0x090b0f);
      scene.fog = new THREE.FogExp2(0x101520, fogDensity * 1.45);
      hemiLight.color.setHex(0x7c98b8);
      hemiLight.groundColor.setHex(0x0c0f15);
      hemiLight.intensity = 0.54;
      sunLight.color.setHex(0xb8cbe0);
      sunLight.intensity = 0.88;
      rimLight.color.setHex(0x4b6380);
      rimLight.intensity = 0.36;
      nearRidgeMat.color.setHex(0x131924);
      midRidgeMat.color.setHex(0x182130);
      farRidgeMat.color.setHex(0x1f2a3d);
      groundMat.color.setHex(0x0c1310);
    } else {
      // Sunlit golden-mist Bandung–Lembang morning (matched to mockup_3d_cyclist.jpg!)
      scene.background = new THREE.Color(0xc4dce8);
      scene.fog = new THREE.FogExp2(0xdde8e6, fogDensity);
      hemiLight.color.setHex(0xeaf6ff);
      hemiLight.groundColor.setHex(0x4a6f39);
      hemiLight.intensity = 1.2;
      sunLight.color.setHex(0xfff0ce);
      sunLight.intensity = 2.32;
      rimLight.color.setHex(0xd4e9fa);
      rimLight.intensity = 0.56;
      nearRidgeMat.color.setHex(0x5b7d6e);
      midRidgeMat.color.setHex(0x86a3ac);
      farRidgeMat.color.setHex(0xb0c4ce);
      groundMat.color.setHex(0x3b633c);
    }

    indonesianScenery.applyTimeOfDay(timeOfDay);
  };

  const updateCenter = (x: number, y: number, z: number) => {
    skyMesh.position.set(x, y, z);
    groundMesh.position.set(x, y - 36, z);
    mountainGroup.position.set(x, y - 18, z);
    // Warm golden morning sun raking from forward-left so ochre cliffs glow & crisp bike shadows sweep across asphalt
    sunLight.position.set(x - 38, y + 32, z + 26);
    sunLight.target.position.set(x, y, z);
    sunLight.target.updateMatrixWorld();
    rimLight.position.set(x + 28, y + 22, z - 24);
    rimLight.target.position.set(x, y, z);
    rimLight.target.updateMatrixWorld();
  };

  const dispose = () => {
    indonesianScenery.dispose();
    skyTex.dispose();
    disposables.forEach((d) => d.dispose());
  };

  return {
    group,
    isCanonicalBandung: false,
    ready: indonesianScenery.ready,
    isReady: indonesianScenery.isReady,
    applyTimeOfDay,
    setQuality: () => {},
    updateCenter,
    dispose,
  };
}
