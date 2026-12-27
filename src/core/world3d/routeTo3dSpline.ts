import * as THREE from 'three';
import type { Route } from '../../types/cycling';
import {
  buildRoad3DPoints,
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
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  // Base dark asphalt
  ctx.fillStyle = '#262b36';
  ctx.fillRect(0, 0, 256, 512);

  // Subtle deterministic asphalt grain
  for (let i = 0; i < 3800; i++) {
    const x = (i * 73) % 256;
    const y = (i * 197 + ((i >> 4) * 31)) % 512;
    const shade = 30 + (i % 24);
    ctx.fillStyle = `rgb(${shade},${shade + 4},${shade + 10})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Outer crisp white edge lines
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(10, 0, 6, 512);
  ctx.fillRect(240, 0, 6, 512);

  // Center dashed yellow line
  ctx.fillStyle = '#facc15';
  for (let y = 24; y < 512; y += 128) {
    ctx.fillRect(124, y, 8, 68);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createChevronGeometry(): THREE.BufferGeometry {
  // Forward-pointing 3D flat chevron shape pointing along +Z (oriented via frame matrix)
  const shape = new THREE.Shape();
  shape.moveTo(0, 1.35);
  shape.lineTo(1.25, -0.35);
  shape.lineTo(0.82, -0.65);
  shape.lineTo(0, 0.45);
  shape.lineTo(-0.82, -0.65);
  shape.lineTo(-1.25, -0.35);
  shape.closePath();

  const geo = new THREE.ShapeGeometry(shape);
  // Rotate from XY plane onto XZ road plane (+Y becomes +Z forward)
  geo.rotateX(-Math.PI / 2);
  return geo;
}

/**
 * Build the 3D asphalt road ribbon, hillside embankments, vertex-colored gradient guide rails,
 * and dynamic forward gradient chevron indicators from a Route.
 */
export function buildRoad3DVisual(route: Route): Road3DVisual {
  const group = new THREE.Group();
  const roadPoints = buildRoad3DPoints(route, 1.25);
  const totalDistanceM =
    roadPoints.length > 0 ? roadPoints[roadPoints.length - 1].distanceM : Math.max(100, route.totalDistanceM);
  const loopable = route.loopable;

  const sampleFrame = (distM: number) => sampleRoadFrameAtDistance(roadPoints, distM, loopable);

  const stepM = Math.max(8, Math.min(14, totalDistanceM / 650));
  const sampleCount = Math.max(2, Math.ceil(totalDistanceM / stepM) + 1);
  const roadHalfW = 3.6;
  const shoulderW = 9.5;

  // 1. Asphalt Road Ribbon Geometry
  const roadPositions: number[] = [];
  const roadNormals: number[] = [];
  const roadUvs: number[] = [];
  const roadIndices: number[] = [];

  // 2. Roadside Grass Embankment Geometry
  const bankPositions: number[] = [];
  const bankColors: number[] = [];
  const bankIndices: number[] = [];

  // 3. Gradient-Colored Edge Guide Strips (left & right luminous curbs)
  const stripPositions: number[] = [];
  const stripColors: number[] = [];
  const stripIndices: number[] = [];

  const tmpColor = new THREE.Color();

  for (let i = 0; i < sampleCount; i++) {
    const dist = Math.min(totalDistanceM, i * stepM);
    const f = sampleFrame(dist);

    // Asphalt left & right vertices
    const lx = f.position.x - f.right.x * roadHalfW;
    const ly = f.position.y - f.right.y * roadHalfW;
    const lz = f.position.z - f.right.z * roadHalfW;
    const rx = f.position.x + f.right.x * roadHalfW;
    const ry = f.position.y + f.right.y * roadHalfW;
    const rz = f.position.z + f.right.z * roadHalfW;

    roadPositions.push(lx, ly, lz, rx, ry, rz);
    roadNormals.push(f.up.x, f.up.y, f.up.z, f.up.x, f.up.y, f.up.z);
    const vCoord = dist / 14;
    roadUvs.push(0, vCoord, 1, vCoord);

    // Embankment skirt (outer left -> inner left -> inner right -> outer right)
    const bankColorHex = f.elevationM > 1050 ? 0x1e462a : f.elevationM > 850 ? 0x245632 : 0x2d613b;
    tmpColor.setHex(bankColorHex);
    const olx = f.position.x - f.right.x * (roadHalfW + shoulderW);
    const oly = f.position.y - 2.6;
    const olz = f.position.z - f.right.z * (roadHalfW + shoulderW);
    const orx = f.position.x + f.right.x * (roadHalfW + shoulderW);
    const ory = f.position.y - 2.6;
    const orz = f.position.z + f.right.z * (roadHalfW + shoulderW);

    bankPositions.push(
      olx, oly, olz,
      lx, ly - 0.08, lz,
      rx, ry - 0.08, rz,
      orx, ory, orz,
    );
    for (let k = 0; k < 4; k++) {
      bankColors.push(tmpColor.r, tmpColor.g, tmpColor.b);
    }

    // Gradient-colored edge strips (just outside road white lines)
    tmpColor.setHex(interpolateGradientHex(f.gradePct));
    const stripOffsetInner = roadHalfW - 0.04;
    const stripOffsetOuter = roadHalfW + 0.34;
    const slInX = f.position.x - f.right.x * stripOffsetInner;
    const slOutX = f.position.x - f.right.x * stripOffsetOuter;
    const srInX = f.position.x + f.right.x * stripOffsetInner;
    const srOutX = f.position.x + f.right.x * stripOffsetOuter;

    const slInZ = f.position.z - f.right.z * stripOffsetInner;
    const slOutZ = f.position.z - f.right.z * stripOffsetOuter;
    const srInZ = f.position.z + f.right.z * stripOffsetInner;
    const srOutZ = f.position.z + f.right.z * stripOffsetOuter;

    const sy = f.position.y + 0.04;
    stripPositions.push(
      slOutX, sy, slOutZ,
      slInX, sy, slInZ,
      srInX, sy, srInZ,
      srOutX, sy, srOutZ,
    );
    for (let k = 0; k < 4; k++) {
      stripColors.push(tmpColor.r, tmpColor.g, tmpColor.b);
    }

    if (i < sampleCount - 1) {
      const r0 = i * 2;
      roadIndices.push(r0, r0 + 1, r0 + 2, r0 + 1, r0 + 3, r0 + 2);

      const b0 = i * 4;
      const b1 = (i + 1) * 4;
      // Left bank
      bankIndices.push(b0, b0 + 1, b1, b0 + 1, b1 + 1, b1);
      // Right bank
      bankIndices.push(b0 + 2, b0 + 3, b1 + 2, b0 + 3, b1 + 3, b1 + 2);

      // Left & right gradient strips
      stripIndices.push(b0, b0 + 1, b1, b0 + 1, b1 + 1, b1);
      stripIndices.push(b0 + 2, b0 + 3, b1 + 2, b0 + 3, b1 + 3, b1 + 2);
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
    roughness: 0.88,
    metalness: 0.04,
  });
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  const bankGeo = new THREE.BufferGeometry();
  bankGeo.setAttribute('position', new THREE.Float32BufferAttribute(bankPositions, 3));
  bankGeo.setAttribute('color', new THREE.Float32BufferAttribute(bankColors, 3));
  bankGeo.setIndex(bankIndices);
  bankGeo.computeVertexNormals();
  const bankMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const bankMesh = new THREE.Mesh(bankGeo, bankMat);
  bankMesh.receiveShadow = true;
  group.add(bankMesh);

  const stripGeo = new THREE.BufferGeometry();
  stripGeo.setAttribute('position', new THREE.Float32BufferAttribute(stripPositions, 3));
  stripGeo.setAttribute('color', new THREE.Float32BufferAttribute(stripColors, 3));
  stripGeo.setIndex(stripIndices);
  const stripMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const stripMesh = new THREE.Mesh(stripGeo, stripMat);
  group.add(stripMesh);

  // 4. Dynamic Road Chevrons Pool (14 glowing directional arrows ahead of cyclist colored by live grade)
  const chevronGeo = createChevronGeometry();
  const chevronMeshes: THREE.Mesh[] = [];
  const chevronMats: THREE.MeshBasicMaterial[] = [];

  for (let i = 0; i < 14; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(chevronGeo, mat);
    group.add(mesh);
    chevronMeshes.push(mesh);
    chevronMats.push(mat);
  }

  const mBasis = new THREE.Matrix4();
  const vRight = new THREE.Vector3();
  const vUp = new THREE.Vector3();
  const vFwd = new THREE.Vector3();

  const updateChevrons = (riderDistanceM: number, timeSec: number) => {
    const spacingM = 5.5;
    // Scroll chevron phase forward gently so rider feels visual direction
    const flowOffset = (timeSec * 4.5) % spacingM;

    for (let i = 0; i < chevronMeshes.length; i++) {
      const aheadM = 4.5 + i * spacingM + flowOffset;
      const sampleD = riderDistanceM + aheadM;
      const mesh = chevronMeshes[i];

      if (!loopable && sampleD > totalDistanceM) {
        mesh.visible = false;
        continue;
      }

      mesh.visible = true;
      const f = sampleFrame(sampleD);
      // Slight right-lane alignment matching cyclist lane (+1.35m right of center)
      mesh.position.set(
        f.position.x + f.right.x * 1.35 + f.up.x * 0.06,
        f.position.y + f.right.y * 1.35 + f.up.y * 0.06,
        f.position.z + f.right.z * 1.35 + f.up.z * 0.06,
      );

      vRight.set(f.right.x, f.right.y, f.right.z);
      vUp.set(f.up.x, f.up.y, f.up.z);
      vFwd.set(f.tangent.x, f.tangent.y, f.tangent.z);
      mBasis.makeBasis(vRight, vUp, vFwd);
      mesh.quaternion.setFromRotationMatrix(mBasis);

      // Color dynamically by the road gradient at that exact spot ahead!
      const colorHex = interpolateGradientHex(f.gradePct);
      const mat = chevronMats[i];
      mat.color.setHex(colorHex);
      const fade = Math.max(0.12, 1 - i / chevronMeshes.length);
      const wave = 0.75 + 0.25 * Math.sin(timeSec * 5 - i * 0.65);
      mat.opacity = fade * wave * 0.85;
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
