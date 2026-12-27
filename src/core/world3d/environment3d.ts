import * as THREE from 'three';
import type { GraphicsQuality, Route, WorldTimeOfDay } from '../../types/cycling';
import type { Road3DVisual } from './routeTo3dSpline';

export interface Environment3D {
  group: THREE.Group;
  applyTimeOfDay: (scene: THREE.Scene, timeOfDay: WorldTimeOfDay, quality: GraphicsQuality) => void;
  updateCenter: (x: number, y: number, z: number) => void;
  dispose: () => void;
}

function createSkyDomeTexture(timeOfDay: WorldTimeOfDay): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  if (timeOfDay === 'sunset') {
    grad.addColorStop(0.0, '#1e1b4b');
    grad.addColorStop(0.28, '#4c1d59');
    grad.addColorStop(0.45, '#be4b5a');
    grad.addColorStop(0.54, '#f59e56');
    grad.addColorStop(0.62, '#fed7aa');
    grad.addColorStop(1.0, '#2c2233');
  } else if (timeOfDay === 'night') {
    grad.addColorStop(0.0, '#020617');
    grad.addColorStop(0.35, '#0b1429');
    grad.addColorStop(0.52, '#13223d');
    grad.addColorStop(0.64, '#0c1628');
    grad.addColorStop(1.0, '#050914');
  } else {
    // Crisp golden-mist Bandung/Lembang highland morning sky (matches mockup!)
    grad.addColorStop(0.0, '#5a9fd4');
    grad.addColorStop(0.25, '#8ec2e6');
    grad.addColorStop(0.44, '#cde3f0');
    grad.addColorStop(0.53, '#f3ebd8');
    grad.addColorStop(0.60, '#e2e8e4');
    grad.addColorStop(1.0, '#3a5f42');
  }

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // Soft sun halo or starry night sky
  if (timeOfDay === 'night') {
    ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
    for (let i = 0; i < 160; i++) {
      const sx = (i * 197 + 31) % 512;
      const sy = (i * 83 + 17) % 118;
      const r = i % 5 === 0 ? 1.5 : 0.9;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Soft golden sun glow near horizon
    const sunX = timeOfDay === 'sunset' ? 256 : 196;
    const sunY = timeOfDay === 'sunset' ? 124 : 112;
    const sunGlow = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, 96);
    if (timeOfDay === 'sunset') {
      sunGlow.addColorStop(0, 'rgba(255, 244, 214, 0.95)');
      sunGlow.addColorStop(0.25, 'rgba(253, 186, 116, 0.55)');
      sunGlow.addColorStop(1, 'rgba(253, 186, 116, 0)');
    } else {
      sunGlow.addColorStop(0, 'rgba(255, 252, 238, 0.92)');
      sunGlow.addColorStop(0.3, 'rgba(255, 245, 214, 0.42)');
      sunGlow.addColorStop(1, 'rgba(255, 245, 214, 0)');
    }
    ctx.fillStyle = sunGlow;
    ctx.fillRect(sunX - 96, sunY - 96, 192, 192);

    // Gentle wispy highland morning clouds
    ctx.fillStyle =
      timeOfDay === 'sunset' ? 'rgba(255, 210, 180, 0.14)' : 'rgba(255, 255, 255, 0.22)';
    for (let i = 0; i < 18; i++) {
      const cx = (i * 73 + 22) % 512;
      const cy = 48 + ((i * 29) % 58);
      const cw = 36 + ((i * 19) % 52);
      const ch = 6 + (i % 5) * 2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, cw, ch, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Create a continuous 360° sculpted volcanic mountain ridge silhouette
 * (smooth organic mountain horizon instead of low-poly pyramid cones).
 */
function createMountainRidgeGeometry(
  radius: number,
  baseY: number,
  minHeight: number,
  maxHeight: number,
  seedOffset: number,
): THREE.BufferGeometry {
  const segs = 144;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const x = Math.cos(a) * radius;
    const z = Math.sin(a) * radius;

    // Multi-octave organic mountain profile (Bandung / Tangkuban Perahu / Burangrang silhouette)
    const ridgeNoise =
      0.42 * Math.sin(a * 3 + seedOffset) +
      0.28 * Math.sin(a * 7 + seedOffset * 1.7) +
      0.18 * Math.cos(a * 13 - seedOffset * 0.8) +
      0.12 * Math.sin(a * 23 + seedOffset * 2.3);
    const norm = Math.max(0, Math.min(1, ridgeNoise * 0.5 + 0.5));
    const h = minHeight + Math.pow(norm, 1.35) * (maxHeight - minHeight);

    positions.push(x, baseY, z); // bottom skirt vertex
    positions.push(x, baseY + h, z); // mountain crest vertex

    if (i < segs) {
      const idx = i * 2;
      indices.push(idx, idx + 2, idx + 1, idx + 1, idx + 2, idx + 3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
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
 * Build a rich procedural Bandung–Lembang 3D world:
 * - Procedural atmospheric Sky Dome (morning golden mist, sunset, starry night)
 * - 2 concentric sculpted volcanic mountain horizon rings
 * - Multi-tiered lush stylized Pine Trees (3 foliage tiers + per-instance green shades!)
 * - Rounded broadleaf tropical trees + roadside bushes & rocks
 * - Warm pitched-roof hillside villas / buildings at lower elevation (< 850m)
 * - Crisp tight-frustum directional sun shadows around the cyclist
 */
export function buildEnvironment3D(
  route: Route,
  road: Road3DVisual,
  quality: GraphicsQuality,
): Environment3D {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  // 1. Calibrated 3-Point Outdoor Lighting + Tight Shadow Frustum around Cyclist
  const hemiLight = new THREE.HemisphereLight(0xdff2ff, 0x3b5c34, 1.12);
  group.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff4db, 2.05);
  sunLight.castShadow = quality !== 'low';
  const shadowRes = quality === 'high' ? 2048 : 1024;
  sunLight.shadow.mapSize.set(shadowRes, shadowRes);
  sunLight.shadow.camera.near = 5;
  sunLight.shadow.camera.far = 140;
  sunLight.shadow.bias = -0.0004;
  sunLight.shadow.normalBias = 0.025;
  const d = 24;
  sunLight.shadow.camera.left = -d;
  sunLight.shadow.camera.right = d;
  sunLight.shadow.camera.top = d;
  sunLight.shadow.camera.bottom = -d;
  group.add(sunLight);
  group.add(sunLight.target);

  // Subtle cool rear-side rim light to separate carbon bike & rider silhouette from sunlit terrain
  const rimLight = new THREE.DirectionalLight(0xc8dcf0, 0.55);
  group.add(rimLight);
  group.add(rimLight.target);

  // 2. Procedural Sky Dome (follows rider so horizon never clips)
  const skyGeo = new THREE.SphereGeometry(1180, 32, 20);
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

  // 3. Distant Base Valley Floor (far below terraced terrain skirt)
  const groundGeo = new THREE.PlaneGeometry(3600, 3600);
  groundGeo.rotateX(-Math.PI / 2);
  const groundMat = new THREE.MeshLambertMaterial({ color: 0x345938 });
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.position.y = -34;
  group.add(groundMesh);
  disposables.push(groundGeo, groundMat);

  // 4. Two Concentric Layered Volcanic Mountain Ranges (mid-haze hills + distant misty peaks)
  const mountainGroup = new THREE.Group();
  const nearRidgeGeo = createMountainRidgeGeometry(460, -45, 38, 125, 0.7);
  const nearRidgeMat = new THREE.MeshBasicMaterial({
    color: 0x5c8577,
    side: THREE.DoubleSide,
    fog: true,
  });
  const nearRidge = new THREE.Mesh(nearRidgeGeo, nearRidgeMat);

  const farRidgeGeo = createMountainRidgeGeometry(840, -55, 95, 255, 2.9);
  const farRidgeMat = new THREE.MeshBasicMaterial({
    color: 0x8fb0bc,
    side: THREE.DoubleSide,
    fog: true,
  });
  const farRidge = new THREE.Mesh(farRidgeGeo, farRidgeMat);

  mountainGroup.add(nearRidge, farRidge);
  group.add(mountainGroup);
  disposables.push(nearRidgeGeo, nearRidgeMat, farRidgeGeo, farRidgeMat);

  // 5. Lush Procedural Roadside Biome Props via InstancedMesh
  const densityStep = quality === 'high' ? 14 : quality === 'medium' ? 20 : 32;
  const pineTrunkMatrices: THREE.Matrix4[] = [];
  const pineTier1Matrices: THREE.Matrix4[] = [];
  const pineTier2Matrices: THREE.Matrix4[] = [];
  const pineTier3Matrices: THREE.Matrix4[] = [];
  const pineColors: THREE.Color[] = [];

  const broadTrunkMatrices: THREE.Matrix4[] = [];
  const broadCanopyMatrices: THREE.Matrix4[] = [];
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

  const pinePalette = [0x265933, 0x2f6838, 0x224e2d, 0x38703b, 0x1e4a2b];
  const broadPalette = [0x4c8237, 0x5d943c, 0x3d7231, 0x6b9e42];
  const bushPalette = [0x497d34, 0x5c913b, 0x3b6b2f, 0x679942];
  const wallPalette = [0xdcd3c4, 0xcbd5e1, 0xe7dfd1, 0xb8c4cf];

  const maxD = Math.min(road.totalDistanceM, 30000);
  for (let dist = 12; dist < maxD; dist += densityStep) {
    const f = road.sampleFrame(dist);
    const seed = dist * 0.17;

    for (const side of [-1, 1]) {
      const r1 = hash(seed + side * 7.1);
      const r2 = hash(seed + side * 19.3);
      const r3 = hash(seed + side * 43.7);

      // Estimate approximate vertical terrain offset so trees sit firmly on the slope!
      const approxSlopeY = (offsetFromCenter: number) => {
        const edgeDist = Math.max(0, offsetFromCenter - 3.8);
        if (side === -1) {
          // Left valley slopes down smoothly
          return -edgeDist * 0.24;
        }
        // Right hillside rises gently (steeper at higher elevation)
        const hillFactor = f.elevationM > 820 ? 1.0 : 0.45;
        return Math.min(edgeDist * 0.38, 12) * hillFactor;
      };

      // Roadside bushes hugging both shoulders & embankments
      if (r3 < 0.78) {
        const bOff = 5.4 + r1 * 4.5;
        const bScale = 0.65 + r2 * 0.95;
        dummy.position.set(
          f.position.x + f.right.x * side * bOff,
          f.position.y + approxSlopeY(bOff) + bScale * 0.35,
          f.position.z + f.right.z * side * bOff,
        );
        dummy.rotation.set(0, r1 * Math.PI * 2, 0);
        dummy.scale.set(bScale * 1.25, bScale * 0.8, bScale * 1.15);
        dummy.updateMatrix();
        bushMatrices.push(dummy.matrix.clone());
        bushColors.push(new THREE.Color(bushPalette[Math.floor(r2 * bushPalette.length)]));
      }

      // Scattered warm hillside villas at lower Bandung (< 840m) set neatly back
      if (f.elevationM < 840 && r1 < 0.24) {
        const offset = 15 + r2 * 12;
        const bw = 5.5 + r1 * 4.5;
        const bh = 3.8 + r2 * 4.2;
        const bd = 5.0 + r3 * 4.5;
        const bx = f.position.x + f.right.x * side * offset;
        const by = f.position.y + approxSlopeY(offset);
        const bz = f.position.z + f.right.z * side * offset;
        const yaw = Math.atan2(f.tangent.x, f.tangent.z);

        dummy.position.set(bx, by + bh * 0.45, bz);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(bw, bh, bd);
        dummy.updateMatrix();
        buildingWallMatrices.push(dummy.matrix.clone());
        buildingColors.push(new THREE.Color(wallPalette[Math.floor(r3 * wallPalette.length)]));

        // Pitched terracotta roof
        dummy.position.set(bx, by + bh * 0.92 + 1.15, bz);
        dummy.rotation.set(0, yaw + Math.PI / 4, 0);
        dummy.scale.set(bw * 0.82, 2.3, bd * 0.82);
        dummy.updateMatrix();
        buildingRoofMatrices.push(dummy.matrix.clone());
        continue;
      }

      // Multi-tiered Pine Trees + Tropical Valley Trees
      const count = f.elevationM > 960 ? 2 : 2;
      for (let t = 0; t < count; t++) {
        const rt = hash(seed + side * 61 + t * 17.3);
        const rt2 = hash(seed + side * 89 + t * 23.1);
        const offset = 8.2 + t * 12.5 + rt * 11;
        const px = f.position.x + f.right.x * side * offset;
        const py = f.position.y + approxSlopeY(offset) - 0.5;
        const pz = f.position.z + f.right.z * side * offset;

        // Higher elevation -> mostly tall stylized conifers (Lembang pines); lower/valley -> mix with rounded broadleaf trees!
        const isPine = f.elevationM > 920 ? rt2 > 0.22 : rt2 > 0.48;
        if (isPine) {
          const s = (f.elevationM > 1000 ? 1.05 : 0.88) + rt * 0.85;
          const col = new THREE.Color(pinePalette[Math.floor(rt2 * pinePalette.length)]);

          // Bark trunk
          dummy.position.set(px, py + 1.45 * s, pz);
          dummy.rotation.set(0, rt * Math.PI * 2, 0);
          dummy.scale.set(s, s, s);
          dummy.updateMatrix();
          pineTrunkMatrices.push(dummy.matrix.clone());

          // Bottom wide foliage tier
          dummy.position.set(px, py + 3.4 * s, pz);
          dummy.scale.set(s * 1.15, s * 1.05, s * 1.15);
          dummy.updateMatrix();
          pineTier1Matrices.push(dummy.matrix.clone());

          // Middle foliage tier
          dummy.position.set(px, py + 5.2 * s, pz);
          dummy.scale.set(s * 0.88, s * 1.0, s * 0.88);
          dummy.updateMatrix();
          pineTier2Matrices.push(dummy.matrix.clone());

          // Top crown foliage tier
          dummy.position.set(px, py + 6.9 * s, pz);
          dummy.scale.set(s * 0.56, s * 0.92, s * 0.56);
          dummy.updateMatrix();
          pineTier3Matrices.push(dummy.matrix.clone());

          pineColors.push(col);
        } else {
          // Lush rounded broadleaf highland tree
          const s = 0.85 + rt * 0.7;
          dummy.position.set(px, py + 1.6 * s, pz);
          dummy.rotation.set(0, rt * Math.PI * 2, 0);
          dummy.scale.set(s * 0.85, s * 1.1, s * 0.85);
          dummy.updateMatrix();
          broadTrunkMatrices.push(dummy.matrix.clone());

          dummy.position.set(px, py + 3.9 * s, pz);
          dummy.scale.set(s * 1.65, s * 1.35, s * 1.55);
          dummy.updateMatrix();
          broadCanopyMatrices.push(dummy.matrix.clone());
          broadColors.push(new THREE.Color(broadPalette[Math.floor(rt * broadPalette.length)]));
        }
      }
    }
  }

  // Build InstancedMeshes with per-instance color variety & frustum safety
  if (pineTrunkMatrices.length > 0) {
    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.30, 3.0, 6);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4028, roughness: 0.92 });
    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, pineTrunkMatrices.length);
    pineTrunkMatrices.forEach((m, i) => trunkInst.setMatrixAt(i, m));
    trunkInst.instanceMatrix.needsUpdate = true;
    trunkInst.frustumCulled = false;
    group.add(trunkInst);
    disposables.push(trunkGeo, trunkMat);

    const tierGeo = new THREE.ConeGeometry(2.1, 3.1, 8);
    const tierMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0.0 });
    disposables.push(tierGeo, tierMat);

    for (const tierList of [pineTier1Matrices, pineTier2Matrices, pineTier3Matrices]) {
      const inst = new THREE.InstancedMesh(tierGeo, tierMat, tierList.length);
      tierList.forEach((m, i) => {
        inst.setMatrixAt(i, m);
        inst.setColorAt(i, pineColors[i]);
      });
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.frustumCulled = false;
      if (quality === 'high') inst.castShadow = true;
      group.add(inst);
    }
  }

  if (broadCanopyMatrices.length > 0) {
    const btGeo = new THREE.CylinderGeometry(0.18, 0.28, 3.2, 6);
    const btMat = new THREE.MeshStandardMaterial({ color: 0x62462d, roughness: 0.92 });
    const btInst = new THREE.InstancedMesh(btGeo, btMat, broadTrunkMatrices.length);
    broadTrunkMatrices.forEach((m, i) => btInst.setMatrixAt(i, m));
    btInst.instanceMatrix.needsUpdate = true;
    btInst.frustumCulled = false;

    const bcGeo = new THREE.IcosahedronGeometry(1.45, 1);
    const bcMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0.0 });
    const bcInst = new THREE.InstancedMesh(bcGeo, bcMat, broadCanopyMatrices.length);
    broadCanopyMatrices.forEach((m, i) => {
      bcInst.setMatrixAt(i, m);
      bcInst.setColorAt(i, broadColors[i]);
    });
    bcInst.instanceMatrix.needsUpdate = true;
    if (bcInst.instanceColor) bcInst.instanceColor.needsUpdate = true;
    bcInst.frustumCulled = false;
    if (quality === 'high') bcInst.castShadow = true;

    group.add(btInst, bcInst);
    disposables.push(btGeo, btMat, bcGeo, bcMat);
  }

  if (bushMatrices.length > 0) {
    const bushGeo = new THREE.DodecahedronGeometry(0.85, 1);
    const bushMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0.0 });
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

    group.add(wallInst, roofInst);
    disposables.push(wallGeo, wallMat, roofGeo, roofMat);
  }

  // 6. 3D Roadside Landmark Checkpoint Signs
  if (route.landmarks && route.landmarks.length > 0) {
    const postGeo = new THREE.CylinderGeometry(0.09, 0.09, 4.2, 8);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x262a31, metalness: 0.65, roughness: 0.35 });
    const boardGeo = new THREE.PlaneGeometry(4.8, 1.5);
    disposables.push(postGeo, postMat, boardGeo);

    for (const lm of route.landmarks) {
      const f = road.sampleFrame(lm.distanceM);
      const signGroup = new THREE.Group();
      signGroup.position.set(
        f.position.x + f.right.x * 5.4,
        f.position.y,
        f.position.z + f.right.z * 5.4,
      );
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

    const fogDensity = q === 'low' ? 0.0028 : q === 'medium' ? 0.0019 : 0.00145;

    if (timeOfDay === 'sunset') {
      scene.background = new THREE.Color(0x3a2342);
      scene.fog = new THREE.FogExp2(0x9a5c63, fogDensity);
      hemiLight.color.setHex(0xffbe88);
      hemiLight.groundColor.setHex(0x2c2233);
      hemiLight.intensity = 1.0;
      sunLight.color.setHex(0xff9248);
      sunLight.intensity = 2.25;
      rimLight.color.setHex(0x8fa4d4);
      rimLight.intensity = 0.52;
      nearRidgeMat.color.setHex(0x52374f);
      farRidgeMat.color.setHex(0x8c5666);
      groundMat.color.setHex(0x283626);
    } else if (timeOfDay === 'night') {
      scene.background = new THREE.Color(0x090b0f);
      scene.fog = new THREE.FogExp2(0x10141c, fogDensity * 1.4);
      hemiLight.color.setHex(0x7c98b8);
      hemiLight.groundColor.setHex(0x0c0f15);
      hemiLight.intensity = 0.52;
      sunLight.color.setHex(0xb8cbe0);
      sunLight.intensity = 0.85;
      rimLight.color.setHex(0x4b6380);
      rimLight.intensity = 0.35;
      nearRidgeMat.color.setHex(0x131924);
      farRidgeMat.color.setHex(0x1b2434);
      groundMat.color.setHex(0x0c1310);
    } else {
      // Golden sunlit misty highland morning
      scene.background = new THREE.Color(0xbcd7e6);
      scene.fog = new THREE.FogExp2(0xd5e4e6, fogDensity);
      hemiLight.color.setHex(0xebf6ff);
      hemiLight.groundColor.setHex(0x466b3a);
      hemiLight.intensity = 1.22;
      sunLight.color.setHex(0xfff1d6);
      sunLight.intensity = 2.15;
      rimLight.color.setHex(0xd4e8fa);
      rimLight.intensity = 0.58;
      nearRidgeMat.color.setHex(0x5d8274);
      farRidgeMat.color.setHex(0x9cb8c2);
      groundMat.color.setHex(0x3a613c);
    }
  };

  const updateCenter = (x: number, y: number, z: number) => {
    skyMesh.position.set(x, y, z);
    groundMesh.position.set(x, y - 34, z);
    mountainGroup.position.set(x, y - 16, z);
    sunLight.position.set(x - 28, y + 48, z - 22);
    sunLight.target.position.set(x, y, z);
    sunLight.target.updateMatrixWorld();
    rimLight.position.set(x + 26, y + 20, z + 24);
    rimLight.target.position.set(x, y, z);
    rimLight.target.updateMatrixWorld();
  };

  const dispose = () => {
    skyTex.dispose();
    disposables.forEach((d) => d.dispose());
  };

  return { group, applyTimeOfDay, updateCenter, dispose };
}
