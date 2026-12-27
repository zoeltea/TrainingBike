import * as THREE from 'three';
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
  dispose: () => void;
}

function createAsphaltTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;

  // Realistic weathered slate-grey mountain road asphalt
  ctx.fillStyle = '#3b414c';
  ctx.fillRect(0, 0, 512, 1024);

  // Subtle tire wear lanes (slightly darker polished tracks)
  const drawTrack = (cx: number, w: number, alpha: number) => {
    const g = ctx.createLinearGradient(cx - w, 0, cx + w, 0);
    g.addColorStop(0, 'rgba(20,24,30,0)');
    g.addColorStop(0.5, `rgba(20,24,30,${alpha})`);
    g.addColorStop(1, 'rgba(20,24,30,0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - w, 0, w * 2, 1024);
  };
  drawTrack(118, 46, 0.24);
  drawTrack(182, 42, 0.2);
  drawTrack(330, 42, 0.22);
  drawTrack(394, 46, 0.24);

  // Fine deterministic aggregate grain & road texture
  for (let i = 0; i < 16000; i++) {
    const x = (i * 97 + ((i >> 5) * 29)) % 512;
    const y = (i * 223 + ((i >> 4) * 53)) % 1024;
    const v = 46 + (i % 34);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Subtle longitudinal tarmac tar cracks for realism
  ctx.strokeStyle = 'rgba(24,28,34,0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(254, 0);
  ctx.lineTo(256, 1024);
  ctx.stroke();

  // Slightly weathered shoulder edge gravel strips
  ctx.fillStyle = 'rgba(130, 122, 106, 0.28)';
  ctx.fillRect(0, 0, 18, 1024);
  ctx.fillRect(494, 0, 18, 1024);

  // Clean crisp white road edge lines
  ctx.fillStyle = '#e5e7eb';
  ctx.fillRect(22, 0, 9, 1024);
  ctx.fillRect(481, 0, 9, 1024);

  // Clean dashed center divider line (matching Bandung/Lembang mountain roads & mockup!)
  ctx.fillStyle = 'rgba(241, 245, 249, 0.88)';
  for (let y = 40; y < 1024; y += 256) {
    ctx.fillRect(251, y, 10, 118);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createChevronGeometry(): THREE.BufferGeometry {
  // Sleek glowing directional chevron pointing along +Z local forward!
  const shape = new THREE.Shape();
  shape.moveTo(0, 1.05);
  shape.lineTo(0.92, -0.25);
  shape.lineTo(0.58, -0.48);
  shape.lineTo(0, 0.34);
  shape.lineTo(-0.58, -0.48);
  shape.lineTo(-0.92, -0.25);
  shape.closePath();

  const geo = new THREE.ShapeGeometry(shape);
  // Rotate +PI/2 around X: (x, y, 0) -> (x, 0, +y) so tip (0, +1.05, 0) points strictly along +Z forward!
  geo.rotateX(Math.PI / 2);
  return geo;
}

/** Deterministic smooth mountain terrain height perturbation */
function terrainWave(x: number, z: number): number {
  return (
    Math.sin(x * 0.022 + z * 0.017) * 5.2 +
    Math.cos(x * 0.048 - z * 0.039) * 2.4 +
    Math.sin(x * 0.11 + z * 0.09) * 0.9
  );
}

/**
 * Build the 3D asphalt road ribbon, wide terraced mountain hillside embankments,
 * highway steel guardrails, roadside delineator posts, subtle luminous gradient curbs,
 * and dynamic forward-pointing gradient chevron indicators.
 */
export function buildRoad3DVisual(route: Route): Road3DVisual {
  const group = new THREE.Group();
  const roadPoints = buildRoad3DPoints(route, 1.25);
  const totalDistanceM =
    roadPoints.length > 0 ? roadPoints[roadPoints.length - 1].distanceM : Math.max(100, route.totalDistanceM);
  const loopable = route.loopable;

  const sampleFrame = (distM: number) => sampleRoadFrameAtDistance(roadPoints, distM, loopable);

  const stepM = Math.max(7, Math.min(12, totalDistanceM / 780));
  const sampleCount = Math.max(2, Math.ceil(totalDistanceM / stepM) + 1);
  const roadHalfW = 3.8;

  // 1. Asphalt Road Ribbon
  const roadPositions: number[] = [];
  const roadNormals: number[] = [];
  const roadUvs: number[] = [];
  const roadIndices: number[] = [];

  // 2. Wide Continuous Sculpted Mountain Terrain Skirt (12 columns per cross-section: 6 left, 6 right)
  const bankPositions: number[] = [];
  const bankColors: number[] = [];
  const bankIndices: number[] = [];

  // 3. Subtle Luminous Gradient Edge Curbs (left & right)
  const stripPositions: number[] = [];
  const stripColors: number[] = [];
  const stripIndices: number[] = [];

  // 4. Metallic Highway Guardrail Ribbon along left (valley) side on scenic climbs
  const railPositions: number[] = [];
  const railIndices: number[] = [];
  const railPostTransforms: THREE.Matrix4[] = [];
  const bollardTransforms: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  const tmpColor = new THREE.Color();

  // Left (valley/terraced) and Right (rock-cut hillside/tea-terrace) cross-section profile
  // Each station: [offsetFromRoadEdgeM, baseDyM, colorRole]
  // colorRole: 0=dirt/rock, 1=vergeGrass, 2=sunlitTerrace, 3=deepValleyGreen, 4=farHazeSlope
  const leftStations: Array<[number, number, number]> = [
    [110, -28, 4],
    [56, -15, 3],
    [26, -7.2, 2],
    [10.5, -2.5, 2],
    [2.8, -0.35, 1],
    [0.0, -0.05, 1],
  ];
  const rightStations: Array<[number, number, number]> = [
    [0.0, -0.05, 1],
    [2.4, 0.35, 0],
    [8.2, 4.4, 0], // Warm Bandung-Lembang rocky/earth hillside cut!
    [22, 8.8, 2], // Sunlit terraced green slope / tea-plantation ridge
    [52, 16.5, 3],
    [110, 26, 4],
  ];
  const colsPerRow = leftStations.length + rightStations.length; // 12 vertices per row

  const pickStationColor = (role: number, eleM: number, waveVal: number, side: number) => {
    if (role === 0) {
      // Warm earthy terracotta/ochre hillside cut (like mockup right slope!)
      return waveVal > 0 ? 0x8a6d49 : 0x735b3d;
    }
    if (role === 1) {
      return 0x4d7438; // lush roadside grass verge
    }
    if (role === 2) {
      // Sunlit terraced tea-plantation & grass stripes
      const terraceBand = Math.sin(waveVal * 1.9 + side) > 0;
      return eleM > 1020
        ? terraceBand
          ? 0x4b7d39
          : 0x3b6931
        : terraceBand
          ? 0x5c8c3d
          : 0x467634;
    }
    if (role === 3) {
      return eleM > 1020 ? 0x2f5a32 : 0x396936;
    }
    return 0x2e5438; // distant hillside blending into atmospheric mist
  };

  for (let i = 0; i < sampleCount; i++) {
    const dist = Math.min(totalDistanceM, i * stepM);
    const f = sampleFrame(dist);

    // Asphalt vertices
    const lx = f.position.x - f.right.x * roadHalfW;
    const ly = f.position.y - f.right.y * roadHalfW;
    const lz = f.position.z - f.right.z * roadHalfW;
    const rx = f.position.x + f.right.x * roadHalfW;
    const ry = f.position.y + f.right.y * roadHalfW;
    const rz = f.position.z + f.right.z * roadHalfW;

    roadPositions.push(lx, ly, lz, rx, ry, rz);
    roadNormals.push(f.up.x, f.up.y, f.up.z, f.up.x, f.up.y, f.up.z);
    const vCoord = dist / 16;
    roadUvs.push(0, vCoord, 1, vCoord);

    // Left terrain skirt (6 vertices from outer left to road left edge)
    for (const [extraOff, baseDy, role] of leftStations) {
      const totalOff = roadHalfW + extraOff;
      const px = f.position.x - f.right.x * totalOff;
      const pz = f.position.z - f.right.z * totalOff;
      const w = terrainWave(px, pz);
      const waveAmp = Math.min(1, extraOff / 24);
      const py = f.position.y + baseDy + w * waveAmp;
      bankPositions.push(px, py, pz);
      tmpColor.setHex(pickStationColor(role, f.elevationM, w, -1));
      bankColors.push(tmpColor.r, tmpColor.g, tmpColor.b);
    }

    // Right terrain skirt (6 vertices from road right edge to outer right hillside)
    for (const [extraOff, baseDy, role] of rightStations) {
      const totalOff = roadHalfW + extraOff;
      const px = f.position.x + f.right.x * totalOff;
      const pz = f.position.z + f.right.z * totalOff;
      const w = terrainWave(px, pz);
      const waveAmp = Math.min(1, extraOff / 20);
      // Keep lower urban Bandung flatter, and elevate scenic Setiabudi/Lembang hills
      const hillFactor = f.elevationM > 820 ? 1.0 : 0.45;
      const py = f.position.y + baseDy * hillFactor + w * waveAmp;
      bankPositions.push(px, py, pz);
      tmpColor.setHex(pickStationColor(role, f.elevationM, w, 1));
      bankColors.push(tmpColor.r, tmpColor.g, tmpColor.b);
    }

    // Sleek luminous gradient guide strips along outer road curbs
    tmpColor.setHex(interpolateGradientHex(f.gradePct));
    const stripIn = roadHalfW - 0.02;
    const stripOut = roadHalfW + 0.18;
    const sy = f.position.y + 0.035;
    stripPositions.push(
      f.position.x - f.right.x * stripOut, sy, f.position.z - f.right.z * stripOut,
      f.position.x - f.right.x * stripIn, sy, f.position.z - f.right.z * stripIn,
      f.position.x + f.right.x * stripIn, sy, f.position.z + f.right.z * stripIn,
      f.position.x + f.right.x * stripOut, sy, f.position.z + f.right.z * stripOut,
    );
    for (let k = 0; k < 4; k++) {
      stripColors.push(tmpColor.r, tmpColor.g, tmpColor.b);
    }

    // Highway W-beam steel guardrail on left valley shoulder (offset = roadHalfW + 0.65m)
    const railOff = roadHalfW + 0.68;
    const grx = f.position.x - f.right.x * railOff;
    const grz = f.position.z - f.right.z * railOff;
    railPositions.push(
      grx, f.position.y + 0.48, grz,
      grx, f.position.y + 0.80, grz,
    );
    if (i % 1 === 0) {
      dummy.position.set(grx, f.position.y + 0.40, grz);
      dummy.rotation.set(0, Math.atan2(f.tangent.x, f.tangent.z), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      railPostTransforms.push(dummy.matrix.clone());
    }

    // White/yellow roadside reflector bollards on right shoulder every ~25m
    if (i % 3 === 0) {
      const bOff = roadHalfW + 0.9;
      dummy.position.set(
        f.position.x + f.right.x * bOff,
        f.position.y + 0.42,
        f.position.z + f.right.z * bOff,
      );
      dummy.rotation.set(0, Math.atan2(f.tangent.x, f.tangent.z), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bollardTransforms.push(dummy.matrix.clone());
    }

    if (i < sampleCount - 1) {
      const r0 = i * 2;
      roadIndices.push(r0, r0 + 1, r0 + 2, r0 + 1, r0 + 3, r0 + 2);

      // Terrain strips across left (0..4) and right (6..10)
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

      // Gradient strips
      const s0 = i * 4;
      const s1 = (i + 1) * 4;
      stripIndices.push(s0, s0 + 1, s1, s0 + 1, s1 + 1, s1);
      stripIndices.push(s0 + 2, s0 + 3, s1 + 2, s0 + 3, s1 + 3, s1 + 2);

      // Guardrail ribbon
      const g0 = i * 2;
      const g1 = (i + 1) * 2;
      railIndices.push(g0, g0 + 1, g1, g0 + 1, g1 + 1, g1);
    }
  }

  const asphaltTex = createAsphaltTexture();
  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPositions, 3));
  roadGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roadNormals, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUvs, 2));
  roadGeo.setIndex(roadIndices);

  const roadMat = new THREE.MeshStandardMaterial({
    map: asphaltTex,
    roughness: 0.85,
    metalness: 0.05,
  });
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  const bankGeo = new THREE.BufferGeometry();
  bankGeo.setAttribute('position', new THREE.Float32BufferAttribute(bankPositions, 3));
  bankGeo.setAttribute('color', new THREE.Float32BufferAttribute(bankColors, 3));
  bankGeo.setIndex(bankIndices);
  bankGeo.computeVertexNormals();
  const bankMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const bankMesh = new THREE.Mesh(bankGeo, bankMat);
  bankMesh.receiveShadow = true;
  group.add(bankMesh);

  const stripGeo = new THREE.BufferGeometry();
  stripGeo.setAttribute('position', new THREE.Float32BufferAttribute(stripPositions, 3));
  stripGeo.setAttribute('color', new THREE.Float32BufferAttribute(stripColors, 3));
  stripGeo.setIndex(stripIndices);
  const stripMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.56,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  group.add(new THREE.Mesh(stripGeo, stripMat));

  // Guardrail Beam + Galvanized Posts
  const railGeo = new THREE.BufferGeometry();
  railGeo.setAttribute('position', new THREE.Float32BufferAttribute(railPositions, 3));
  railGeo.setIndex(railIndices);
  railGeo.computeVertexNormals();
  const railMat = new THREE.MeshStandardMaterial({
    color: 0xa4adb8,
    roughness: 0.36,
    metalness: 0.72,
    side: THREE.DoubleSide,
  });
  const railMesh = new THREE.Mesh(railGeo, railMat);
  railMesh.castShadow = true;
  group.add(railMesh);

  const postGeo = new THREE.BoxGeometry(0.11, 0.86, 0.11);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x64707d, roughness: 0.45, metalness: 0.65 });
  if (railPostTransforms.length > 0) {
    const postInst = new THREE.InstancedMesh(postGeo, postMat, railPostTransforms.length);
    railPostTransforms.forEach((m, idx) => postInst.setMatrixAt(idx, m));
    postInst.instanceMatrix.needsUpdate = true;
    postInst.frustumCulled = false;
    group.add(postInst);
  }

  // Roadside Delineator Bollards (white body + warm amber reflector cap)
  const bollardGeo = new THREE.BoxGeometry(0.14, 0.84, 0.09);
  const bollardMat = new THREE.MeshStandardMaterial({ color: 0xefede8, roughness: 0.55 });
  const reflectorGeo = new THREE.BoxGeometry(0.15, 0.22, 0.10);
  const reflectorMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0x78350f,
    emissiveIntensity: 0.28,
    roughness: 0.32,
  });
  if (bollardTransforms.length > 0) {
    const bInst = new THREE.InstancedMesh(bollardGeo, bollardMat, bollardTransforms.length);
    const rInst = new THREE.InstancedMesh(reflectorGeo, reflectorMat, bollardTransforms.length);
    const offsetM = new THREE.Matrix4().makeTranslation(0, 0.22, 0);
    bollardTransforms.forEach((m, idx) => {
      bInst.setMatrixAt(idx, m);
      rInst.setMatrixAt(idx, m.clone().multiply(offsetM));
    });
    bInst.instanceMatrix.needsUpdate = true;
    rInst.instanceMatrix.needsUpdate = true;
    bInst.frustumCulled = false;
    rInst.frustumCulled = false;
    group.add(bInst, rInst);
  }

  // 5. Smoothly Fading Forward Gradient Chevrons (zero pop at wrap boundary)
  const chevronGeo = createChevronGeometry();
  const chevronMeshes: THREE.Mesh[] = [];
  const chevronMats: THREE.MeshBasicMaterial[] = [];

  for (let i = 0; i < 6; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.5,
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

  const smoothstep = (edge0: number, edge1: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };

  const updateChevrons = (riderDistanceM: number, timeSec: number) => {
    const spacingM = 8.0;
    const totalSpanM = chevronMeshes.length * spacingM;
    const flowOffset = (timeSec * 2.8) % spacingM;

    for (let i = 0; i < chevronMeshes.length; i++) {
      const aheadM = 2.6 + i * spacingM + flowOffset;
      const sampleD = riderDistanceM + aheadM;
      const mesh = chevronMeshes[i];

      if (!loopable && sampleD > totalDistanceM) {
        mesh.visible = false;
        continue;
      }

      mesh.visible = true;
      const f = sampleFrame(sampleD);
      mesh.position.set(
        f.position.x + f.right.x * 1.32 + f.up.x * 0.045,
        f.position.y + f.right.y * 1.32 + f.up.y * 0.045,
        f.position.z + f.right.z * 1.32 + f.up.z * 0.045,
      );

      const basis = computeRightHandedForwardBasis(f);
      vX.set(basis.xAxis.x, basis.xAxis.y, basis.xAxis.z);
      vY.set(basis.yAxis.x, basis.yAxis.y, basis.yAxis.z);
      vZ.set(basis.zAxis.x, basis.zAxis.y, basis.zAxis.z);
      mBasis.makeBasis(vX, vY, vZ);
      mesh.quaternion.setFromRotationMatrix(mBasis);

      const colorHex = interpolateGradientHex(f.gradePct);
      const mat = chevronMats[i];
      mat.color.setHex(colorHex);

      // Continuous fade-in near rider and fade-out at far horizon so modulo wrap is completely invisible
      const fadeIn = smoothstep(2.6, 8.8, aheadM);
      const fadeOut = 1 - smoothstep(totalSpanM - 10, totalSpanM + 2.6, aheadM);
      mat.opacity = fadeIn * fadeOut * 0.56;
    }
  };

  const dispose = () => {
    asphaltTex.dispose();
    roadGeo.dispose();
    roadMat.dispose();
    bankGeo.dispose();
    bankMat.dispose();
    stripGeo.dispose();
    stripMat.dispose();
    railGeo.dispose();
    railMat.dispose();
    postGeo.dispose();
    postMat.dispose();
    bollardGeo.dispose();
    bollardMat.dispose();
    reflectorGeo.dispose();
    reflectorMat.dispose();
    chevronGeo.dispose();
    chevronMats.forEach((m) => m.dispose());
  };

  return {
    group,
    roadPoints,
    totalDistanceM,
    loopable,
    updateChevrons,
    sampleFrame,
    dispose,
  };
}
