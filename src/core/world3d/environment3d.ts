import * as THREE from 'three';
import type { GraphicsQuality, Route, WorldTimeOfDay } from '../../types/cycling';
import type { Road3DVisual } from './routeTo3dSpline';

export interface Environment3D {
  group: THREE.Group;
  applyTimeOfDay: (scene: THREE.Scene, timeOfDay: WorldTimeOfDay, quality: GraphicsQuality) => void;
  updateCenter: (x: number, y: number, z: number) => void;
  dispose: () => void;
}

function createLandmarkSignTexture(name: string, distanceKm: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;

  // Sleek dark road-sign board
  ctx.fillStyle = '#0b1222';
  ctx.fillRect(0, 0, 512, 160);
  ctx.strokeStyle = '#22d3ee';
  ctx.lineWidth = 8;
  ctx.strokeRect(6, 6, 500, 148);

  // Top cyan bar
  ctx.fillStyle = '#0891b2';
  ctx.fillRect(10, 10, 492, 40);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`CHECKPOINT • ${distanceKm}`, 256, 38);

  // Landmark title
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 34px system-ui, sans-serif';
  ctx.fillText(name.slice(0, 26), 256, 110);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Build the procedural 3D environment around the road:
 * - Elevation-aware biomes (Bandung urban < 850m, Setiabudi hills 850-1050m, Lembang pines > 1050m)
 * - InstancedMesh trees, streetlamps, buildings (1 draw call each for smooth 60 FPS)
 * - Horizon volcanic mountain peaks + vast ground plane
 * - 3D Roadside Landmark billboards at every RouteLandmark
 */
export function buildEnvironment3D(
  route: Route,
  road: Road3DVisual,
  quality: GraphicsQuality,
): Environment3D {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  // 1. Lights (updated dynamically by applyTimeOfDay)
  const hemiLight = new THREE.HemisphereLight(0xbfe7ff, 0x26442f, 0.95);
  group.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff7e6, 1.75);
  sunLight.castShadow = quality !== 'low';
  sunLight.shadow.mapSize.set(quality === 'high' ? 2048 : 1024, quality === 'high' ? 2048 : 1024);
  sunLight.shadow.camera.near = 5;
  sunLight.shadow.camera.far = 160;
  const d = 45;
  sunLight.shadow.camera.left = -d;
  sunLight.shadow.camera.right = d;
  sunLight.shadow.camera.top = d;
  sunLight.shadow.camera.bottom = -d;
  group.add(sunLight);
  group.add(sunLight.target);

  // 2. Vast Base Ground Plane that follows rider horizontally
  const groundGeo = new THREE.PlaneGeometry(3600, 3600);
  groundGeo.rotateX(-Math.PI / 2);
  const groundMat = new THREE.MeshLambertMaterial({ color: 0x1a3824 });
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.position.y = -18;
  group.add(groundMesh);
  disposables.push(groundGeo, groundMat);

  // 3. Distant Stylized Mountain Ring (North Bandung / Tangkuban Perahu horizon)
  const mountainGroup = new THREE.Group();
  const peakGeo = new THREE.ConeGeometry(1, 1, 6);
  const peakMat = new THREE.MeshLambertMaterial({ color: 0x1e3a4c });
  disposables.push(peakGeo, peakMat);

  for (let i = 0; i < 18; i++) {
    const angle = (i / 18) * Math.PI * 2;
    const dist = 560 + (i % 3) * 140;
    const h = 140 + ((i * 53) % 130);
    const r = 160 + ((i * 37) % 120);
    const peak = new THREE.Mesh(peakGeo, peakMat);
    peak.position.set(Math.cos(angle) * dist, h * 0.35 - 20, Math.sin(angle) * dist);
    peak.scale.set(r, h, r);
    mountainGroup.add(peak);
  }
  group.add(mountainGroup);

  // 4. Roadside Procedural Biome Objects via InstancedMesh
  const densityStep = quality === 'high' ? 18 : quality === 'medium' ? 26 : 40;
  const pineTransforms: THREE.Matrix4[] = [];
  const trunkTransforms: THREE.Matrix4[] = [];
  const buildingTransforms: THREE.Matrix4[] = [];
  const lampTransforms: THREE.Matrix4[] = [];

  const dummy = new THREE.Object3D();

  // Deterministic pseudo-random helper
  const hash = (n: number) => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
  };

  const maxD = Math.min(road.totalDistanceM, 30000);
  for (let dist = 15; dist < maxD; dist += densityStep) {
    const f = road.sampleFrame(dist);
    const seed = dist * 0.13;

    for (const side of [-1, 1]) {
      const r1 = hash(seed + side * 7.1);
      const r2 = hash(seed + side * 19.3);

      // Urban buildings at lower Bandung elevation (< 860m)
      if (f.elevationM < 860 && r1 < 0.42) {
        const offset = 11 + r2 * 9;
        const bw = 5 + r1 * 5;
        const bh = 4.5 + r2 * 8;
        const bd = 5 + hash(seed + side * 31) * 5;
        dummy.position.set(
          f.position.x + f.right.x * side * offset,
          f.position.y + bh / 2 - 1.4,
          f.position.z + f.right.z * side * offset,
        );
        dummy.rotation.set(0, Math.atan2(f.tangent.x, f.tangent.z), 0);
        dummy.scale.set(bw, bh, bd);
        dummy.updateMatrix();
        buildingTransforms.push(dummy.matrix.clone());
      } else {
        // Pine / Tropical trees along hillside & Lembang forest
        const treeCount = f.elevationM > 1020 ? 2 : 1;
        for (let t = 0; t < treeCount; t++) {
          const rt = hash(seed + side * 41 + t * 13);
          const offset = 6.5 + t * 7.5 + rt * 10;
          const scaleH = (f.elevationM > 1020 ? 1.15 : 0.9) + rt * 0.75;
          const px = f.position.x + f.right.x * side * offset;
          const py = f.position.y - 0.8;
          const pz = f.position.z + f.right.z * side * offset;

          dummy.position.set(px, py + 1.4 * scaleH, pz);
          dummy.rotation.set(0, rt * Math.PI * 2, 0);
          dummy.scale.set(scaleH, scaleH, scaleH);
          dummy.updateMatrix();
          trunkTransforms.push(dummy.matrix.clone());

          dummy.position.set(px, py + 4.4 * scaleH, pz);
          dummy.scale.set(scaleH * 1.1, scaleH * 1.35, scaleH * 1.1);
          dummy.updateMatrix();
          pineTransforms.push(dummy.matrix.clone());
        }
      }
    }

    // Streetlamps every ~70m on right side
    if (Math.floor(dist / densityStep) % 3 === 0) {
      dummy.position.set(
        f.position.x + f.right.x * 4.5,
        f.position.y + 3.0,
        f.position.z + f.right.z * 4.5,
      );
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      lampTransforms.push(dummy.matrix.clone());
    }
  }

  // Create InstancedMeshes
  if (trunkTransforms.length > 0) {
    const trunkGeo = new THREE.CylinderGeometry(0.22, 0.34, 2.8, 6);
    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x5c3d28 });
    const inst = new THREE.InstancedMesh(trunkGeo, trunkMat, trunkTransforms.length);
    trunkTransforms.forEach((m, idx) => inst.setMatrixAt(idx, m));
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
    disposables.push(trunkGeo, trunkMat);
  }

  if (pineTransforms.length > 0) {
    const foliageGeo = new THREE.ConeGeometry(2.0, 5.2, 7);
    const foliageMat = new THREE.MeshLambertMaterial({ color: 0x1b5e36 });
    const inst = new THREE.InstancedMesh(foliageGeo, foliageMat, pineTransforms.length);
    pineTransforms.forEach((m, idx) => inst.setMatrixAt(idx, m));
    inst.instanceMatrix.needsUpdate = true;
    if (quality === 'high') inst.castShadow = true;
    group.add(inst);
    disposables.push(foliageGeo, foliageMat);
  }

  if (buildingTransforms.length > 0) {
    const bGeo = new THREE.BoxGeometry(1, 1, 1);
    const bMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.85 });
    const inst = new THREE.InstancedMesh(bGeo, bMat, buildingTransforms.length);
    buildingTransforms.forEach((m, idx) => inst.setMatrixAt(idx, m));
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
    disposables.push(bGeo, bMat);
  }

  if (lampTransforms.length > 0) {
    const lGeo = new THREE.CylinderGeometry(0.08, 0.11, 6.2, 6);
    const lMat = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.6, roughness: 0.4 });
    const inst = new THREE.InstancedMesh(lGeo, lMat, lampTransforms.length);
    lampTransforms.forEach((m, idx) => inst.setMatrixAt(idx, m));
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
    disposables.push(lGeo, lMat);
  }

  // 5. 3D Roadside Landmark Signs (RSHS, PVJ, Rumah Mode, UPI, Ledeng, Farm House, Lembang, etc.)
  if (route.landmarks && route.landmarks.length > 0) {
    const postGeo = new THREE.CylinderGeometry(0.11, 0.11, 4.4, 8);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, metalness: 0.5, roughness: 0.3 });
    const boardGeo = new THREE.PlaneGeometry(5.2, 1.65);
    disposables.push(postGeo, postMat, boardGeo);

    for (const lm of route.landmarks) {
      const f = road.sampleFrame(lm.distanceM);
      const signGroup = new THREE.Group();
      // Place cleanly on the right shoulder facing oncoming cyclist
      signGroup.position.set(
        f.position.x + f.right.x * 5.2,
        f.position.y,
        f.position.z + f.right.z * 5.2,
      );
      signGroup.rotation.y = Math.atan2(-f.tangent.x, -f.tangent.z);

      const post = new THREE.Mesh(postGeo, postMat);
      post.position.y = 2.2;
      signGroup.add(post);

      const tex = createLandmarkSignTexture(lm.name, `${(lm.distanceM / 1000).toFixed(1)} km`);
      const boardMat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
      disposables.push(tex, boardMat);

      const board = new THREE.Mesh(boardGeo, boardMat);
      board.position.set(0, 4.2, 0);
      signGroup.add(board);
      group.add(signGroup);
    }
  }

  const applyTimeOfDay = (scene: THREE.Scene, timeOfDay: WorldTimeOfDay, q: GraphicsQuality) => {
    const fogDensity = q === 'low' ? 0.0042 : q === 'medium' ? 0.0026 : 0.0019;

    if (timeOfDay === 'sunset') {
      const sky = new THREE.Color(0x2d1e3e);
      scene.background = sky;
      scene.fog = new THREE.FogExp2(0x3a2548, fogDensity);
      hemiLight.color.setHex(0xffb074);
      hemiLight.groundColor.setHex(0x241d2e);
      hemiLight.intensity = 0.9;
      sunLight.color.setHex(0xff8c42);
      sunLight.intensity = 2.0;
      peakMat.color.setHex(0x2e2340);
      groundMat.color.setHex(0x1e2c22);
    } else if (timeOfDay === 'night') {
      const sky = new THREE.Color(0x060b16);
      scene.background = sky;
      scene.fog = new THREE.FogExp2(0x070d1c, fogDensity * 1.15);
      hemiLight.color.setHex(0x38bdf8);
      hemiLight.groundColor.setHex(0x0a1020);
      hemiLight.intensity = 0.55;
      sunLight.color.setHex(0x93c5fd);
      sunLight.intensity = 0.75;
      peakMat.color.setHex(0x0d172a);
      groundMat.color.setHex(0x0b1614);
    } else {
      // Crisp Bandung morning sunlight
      const sky = new THREE.Color(0x7cc4f5);
      scene.background = sky;
      scene.fog = new THREE.FogExp2(0x9bd2f7, fogDensity * 0.85);
      hemiLight.color.setHex(0xd8f0ff);
      hemiLight.groundColor.setHex(0x284b31);
      hemiLight.intensity = 1.05;
      sunLight.color.setHex(0xfff6e0);
      sunLight.intensity = 1.85;
      peakMat.color.setHex(0x31586b);
      groundMat.color.setHex(0x20472b);
    }
  };

  const updateCenter = (x: number, y: number, z: number) => {
    groundMesh.position.set(x, y - 16, z);
    mountainGroup.position.set(x, y - 35, z);
    sunLight.position.set(x + 35, y + 60, z + 25);
    sunLight.target.position.set(x, y, z);
    sunLight.target.updateMatrixWorld();
  };

  const dispose = () => {
    disposables.forEach((d) => d.dispose());
  };

  return { group, applyTimeOfDay, updateCenter, dispose };
}
