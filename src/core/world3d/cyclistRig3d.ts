import * as THREE from 'three';
import { shouldRideOutOfSaddle, solveCyclistLegIK2D } from './kinematics';

export interface CyclistRig3D {
  root: THREE.Group;
  update: (params: {
    dtSec: number;
    cadenceRpm: number;
    speedKmh: number;
    powerW: number;
    ftp: number;
    gradePct: number;
    zoneColorHex: number;
    isNight: boolean;
  }) => void;
  setColors: (jerseyHex: string, bikeHex: string) => void;
  dispose: () => void;
}

// Reusable scratch vectors (zero per-frame GC allocations)
const _limbDir = new THREE.Vector3();
const _upY = new THREE.Vector3(0, 1, 0);

function makeTube(
  from: THREE.Vector3,
  to: THREE.Vector3,
  radiusTop: number,
  material: THREE.Material,
  radiusBottom = radiusTop,
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(to, from);
  const len = Math.max(0.001, dir.length());
  const geo = new THREE.CylinderGeometry(radiusTop, radiusBottom, len, 14);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(from).add(to).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(_upY, dir.normalize());
  mesh.castShadow = true;
  return mesh;
}

function positionLimb(mesh: THREE.Mesh, start: THREE.Vector3, end: THREE.Vector3): void {
  _limbDir.subVectors(end, start);
  const len = Math.max(0.01, _limbDir.length());
  mesh.position.copy(start).add(end).multiplyScalar(0.5);
  mesh.scale.set(1, len, 1);
  mesh.quaternion.setFromUnitVectors(_upY, _limbDir.divideScalar(len));
}

/**
 * Tailored atelier cycling jersey texture (classic pro-peloton chest band, crisp piping,
 * matte technical knit weave & tailored 3-pocket back) instead of generic neon stripes.
 */
function createJerseyTexture(primaryHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const base = new THREE.Color(primaryHex || '#f05423');
  const deepCarbon = new THREE.Color('#14161a');
  const warmSlate = base.clone().lerp(deepCarbon, 0.72);

  // Matte deep carbon body
  ctx.fillStyle = `#${deepCarbon.getHexString()}`;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle woven fabric micro-texture
  ctx.fillStyle = 'rgba(255,255,255,0.025)';
  for (let y = 0; y < 512; y += 6) {
    ctx.fillRect(0, y, 512, 1);
  }

  // Upper shoulder yoke in muted tone
  ctx.fillStyle = `#${warmSlate.getHexString()}`;
  ctx.fillRect(0, 0, 512, 128);

  // Iconic clean pro-peloton horizontal chest band (Rapha/PAS inspired)
  ctx.fillStyle = `#${base.getHexString()}`;
  ctx.fillRect(0, 148, 512, 92);

  // Crisp chalk-white architectural hairline stripes flanking the band
  ctx.fillStyle = '#f4f4f2';
  ctx.fillRect(0, 134, 512, 10);
  ctx.fillRect(0, 244, 512, 6);

  // Tailored 3 rear jersey pockets with subtle matte seam stitching
  ctx.fillStyle = '#1b1e24';
  ctx.fillRect(178, 354, 156, 106);
  ctx.strokeStyle = 'rgba(244,244,242,0.22)';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(178, 354, 156, 106);
  ctx.beginPath();
  ctx.moveTo(230, 354);
  ctx.lineTo(230, 460);
  ctx.moveTo(282, 354);
  ctx.lineTo(282, 460);
  ctx.stroke();

  // Minimalist reflective atelier stripe on center pocket
  ctx.fillStyle = '#f4f4f2';
  ctx.fillRect(247, 438, 18, 6);
  ctx.fillStyle = `#${base.getHexString()}`;
  ctx.fillRect(247, 446, 18, 4);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 120);
  grad.addColorStop(0, 'rgba(8, 10, 14, 0.78)');
  grad.addColorStop(0.52, 'rgba(8, 10, 14, 0.36)');
  grad.addColorStop(1, 'rgba(8, 10, 14, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(canvas);
}

function createAeroWheel(
  tireMat: THREE.Material,
  tanwallMat: THREE.Material,
  carbonRimMat: THREE.Material,
  metalMat: THREE.Material,
  spokeMat: THREE.Material,
  includeCassette: boolean,
): THREE.Group {
  const wheel = new THREE.Group();

  // Road tire (700x28c)
  const tire = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.023, 14, 40), tireMat);
  tire.rotation.y = Math.PI / 2;
  tire.castShadow = true;
  wheel.add(tire);

  // Classic pro tanwall / gumwall tire casing stripe
  const tanwall = new THREE.Mesh(new THREE.TorusGeometry(0.326, 0.015, 10, 36), tanwallMat);
  tanwall.rotation.y = Math.PI / 2;
  tanwall.scale.set(1.12, 1, 1);
  wheel.add(tanwall);

  // Deep-section 48mm aero carbon rim
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.298, 0.023, 10, 36), carbonRimMat);
  rim.rotation.y = Math.PI / 2;
  rim.scale.set(0.66, 1, 1);
  rim.castShadow = true;
  wheel.add(rim);

  // Hub
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.11, 14), metalMat);
  hub.rotation.z = Math.PI / 2;
  wheel.add(hub);

  // Disc brake rotor on rider's LEFT (+X side)
  const rotor = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 0.005, 20), spokeMat);
  rotor.rotation.z = Math.PI / 2;
  rotor.position.x = 0.042;
  wheel.add(rotor);

  // Rear 12-speed cassette on rider's RIGHT (-X drivetrain side)
  if (includeCassette) {
    const c1 = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.012, 18), spokeMat);
    c1.rotation.z = Math.PI / 2;
    c1.position.x = -0.036;
    const c2 = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.018, 16), spokeMat);
    c2.rotation.z = Math.PI / 2;
    c2.position.x = -0.048;
    wheel.add(c1, c2);
  }

  // 12 crisp bladed aero spokes
  const spokeGeo = new THREE.CylinderGeometry(0.0025, 0.0025, 0.55, 4);
  for (let i = 0; i < 12; i++) {
    const spoke = new THREE.Mesh(spokeGeo, spokeMat);
    spoke.rotation.x = (i * Math.PI) / 12;
    wheel.add(spoke);
  }
  return wheel;
}

/**
 * Procedural 3D Carbon Road Bike + Sculpted Articulated Cyclist Rig.
 * Right-handed local coordinates:
 *   +Z = forward along road tangent
 *   +Y = road up
 *   +X = rider's LEFT (-frame.right), so drivetrain sits realistically on rider's RIGHT (-X).
 */
export function createCyclistRig3D(
  initialJerseyHex = '#f05423',
  initialBikeHex = '#181a1f',
): CyclistRig3D {
  const root = new THREE.Group();
  const swayGroup = new THREE.Group();
  root.add(swayGroup);

  // Calibrated PBR Materials (clearcoat carbon, brushed alloy, matte lycra, tanwall rubber)
  const carbonFrameMat = new THREE.MeshPhysicalMaterial({
    color: initialBikeHex === '#e2e8f0' ? '#1b1d22' : initialBikeHex,
    roughness: 0.24,
    metalness: 0.45,
    clearcoat: 0.85,
    clearcoatRoughness: 0.16,
  });
  const frameAccentMat = new THREE.MeshPhysicalMaterial({
    color: initialJerseyHex || '#f05423',
    roughness: 0.22,
    metalness: 0.3,
    clearcoat: 0.75,
    clearcoatRoughness: 0.18,
  });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x16181d,
    roughness: 0.34,
    metalness: 0.78,
  });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.9, metalness: 0.02 });
  const tanwallMat = new THREE.MeshStandardMaterial({ color: 0x9c7b52, roughness: 0.84, metalness: 0.02 });
  const carbonRimMat = new THREE.MeshPhysicalMaterial({
    color: 0x1a1d24,
    roughness: 0.3,
    metalness: 0.35,
    clearcoat: 0.55,
    clearcoatRoughness: 0.24,
  });
  const spokeMat = new THREE.MeshStandardMaterial({
    color: 0xb8c0cc,
    roughness: 0.25,
    metalness: 0.9,
  });

  let jerseyTex = createJerseyTexture(initialJerseyHex);
  const jerseyMat = new THREE.MeshStandardMaterial({
    map: jerseyTex,
    roughness: 0.76,
    metalness: 0.02,
  });
  const sleeveMat = new THREE.MeshStandardMaterial({
    color: 0x17191e,
    roughness: 0.76,
    metalness: 0.02,
  });
  const shortsMat = new THREE.MeshStandardMaterial({ color: 0x121418, roughness: 0.8, metalness: 0.02 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xd09572, roughness: 0.64, metalness: 0.0 });
  const helmetShellMat = new THREE.MeshPhysicalMaterial({
    color: 0xf4f4f2,
    roughness: 0.18,
    metalness: 0.08,
    clearcoat: 0.9,
    clearcoatRoughness: 0.12,
  });
  const helmetAccentMat = new THREE.MeshPhysicalMaterial({
    color: initialJerseyHex || '#f05423',
    roughness: 0.22,
    metalness: 0.15,
    clearcoat: 0.7,
    clearcoatRoughness: 0.16,
  });
  const helmetCoreMat = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.6 });
  const sockMat = new THREE.MeshStandardMaterial({ color: 0xf4f4f2, roughness: 0.78 });
  const shoeMat = new THREE.MeshPhysicalMaterial({
    color: 0xf4f4f2,
    roughness: 0.28,
    metalness: 0.08,
    clearcoat: 0.45,
    clearcoatRoughness: 0.22,
  });
  const gloveMat = new THREE.MeshStandardMaterial({ color: 0x16181d, roughness: 0.78 });
  const bottleMat = new THREE.MeshStandardMaterial({ color: 0xdcdad4, roughness: 0.45, metalness: 0.04 });
  const visorMat = new THREE.MeshPhysicalMaterial({
    color: 0x1d232e,
    metalness: 0.88,
    roughness: 0.1,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    side: THREE.DoubleSide,
  });
  const tailLightMat = new THREE.MeshBasicMaterial({ color: 0xf05423 });

  // Soft Ground Contact Shadow + Subtle Precision Zone Indicator Ring
  const contactShadowTex = createContactShadowTexture();
  const shadowMat = new THREE.MeshBasicMaterial({
    map: contactShadowTex,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const contactShadow = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 2.08), shadowMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.set(0, 0.015, 0.02);
  root.add(contactShadow);

  const haloMat = new THREE.MeshBasicMaterial({
    color: 0xf05423,
    transparent: true,
    opacity: 0.14,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const halo = new THREE.Mesh(new THREE.RingGeometry(0.58, 0.615, 48), haloMat);
  halo.rotation.x = -Math.PI / 2;
  halo.position.set(0, 0.02, 0.02);
  root.add(halo);

  // Key bike geometry nodes (+Z forward, +Y up, +X rider LEFT, -X rider RIGHT)
  const rearAxle = new THREE.Vector3(0, 0.34, -0.52);
  const frontAxle = new THREE.Vector3(0, 0.34, 0.54);
  const bbPos = new THREE.Vector3(0, 0.305, -0.05);
  const seatCluster = new THREE.Vector3(0, 0.81, -0.22);
  const saddlePos = new THREE.Vector3(0, 0.945, -0.26);
  const headTop = new THREE.Vector3(0, 0.845, 0.375);
  const headBottom = new THREE.Vector3(0, 0.685, 0.415);
  const barCenter = new THREE.Vector3(0, 0.895, 0.465);

  // Aero Wheels with Tanwall Casings
  const rearWheel = createAeroWheel(tireMat, tanwallMat, carbonRimMat, darkMetalMat, spokeMat, true);
  rearWheel.position.copy(rearAxle);
  swayGroup.add(rearWheel);

  const frontWheel = createAeroWheel(tireMat, tanwallMat, carbonRimMat, darkMetalMat, spokeMat, false);
  frontWheel.position.copy(frontAxle);
  swayGroup.add(frontWheel);

  // Sculpted Aero Carbon Frame
  swayGroup.add(makeTube(bbPos, seatCluster, 0.022, carbonFrameMat, 0.026));
  swayGroup.add(makeTube(bbPos, headBottom, 0.026, carbonFrameMat, 0.030));
  swayGroup.add(makeTube(seatCluster, headTop, 0.019, carbonFrameMat, 0.021));
  swayGroup.add(makeTube(headBottom, headTop, 0.023, carbonFrameMat, 0.025));

  // Crisp painted accent band on seat tube
  swayGroup.add(
    makeTube(
      new THREE.Vector3(0, 0.46, -0.102),
      new THREE.Vector3(0, 0.62, -0.155),
      0.024,
      frameAccentMat,
    ),
  );

  // Twin rear chainstays & dropped aero seatstays
  const rearLeft = new THREE.Vector3(0.062, 0.34, -0.52);
  const rearRight = new THREE.Vector3(-0.062, 0.34, -0.52);
  const bbLeft = new THREE.Vector3(0.038, 0.305, -0.05);
  const bbRight = new THREE.Vector3(-0.038, 0.305, -0.05);
  const stayJoin = new THREE.Vector3(0, 0.72, -0.19);
  swayGroup.add(makeTube(rearLeft, bbLeft, 0.012, carbonFrameMat, 0.016));
  swayGroup.add(makeTube(rearRight, bbRight, 0.012, carbonFrameMat, 0.016));
  swayGroup.add(makeTube(rearLeft, stayJoin, 0.009, carbonFrameMat, 0.011));
  swayGroup.add(makeTube(rearRight, stayJoin, 0.009, carbonFrameMat, 0.011));

  // Twin front aero fork blades
  const forkLeft = new THREE.Vector3(0.052, 0.34, 0.54);
  const forkRight = new THREE.Vector3(-0.052, 0.34, 0.54);
  const crownLeft = new THREE.Vector3(0.024, 0.68, 0.415);
  const crownRight = new THREE.Vector3(-0.024, 0.68, 0.415);
  swayGroup.add(makeTube(forkLeft, crownLeft, 0.011, carbonFrameMat, 0.017));
  swayGroup.add(makeTube(forkRight, crownRight, 0.011, carbonFrameMat, 0.017));

  // Aero seatpost & stem
  swayGroup.add(makeTube(seatCluster, saddlePos, 0.015, darkMetalMat));
  swayGroup.add(makeTube(headTop, barCenter, 0.017, darkMetalMat));

  // Bidon water bottle
  const downBottle = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.19, 12), bottleMat);
  downBottle.position.set(0, 0.50, 0.14);
  downBottle.rotation.x = 0.74;
  swayGroup.add(downBottle);

  // Sculpted Racing Saddle
  const saddle = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.17, 6, 10), darkMetalMat);
  saddle.rotation.x = Math.PI / 2;
  saddle.scale.set(1.35, 1, 0.42);
  saddle.position.copy(saddlePos);
  swayGroup.add(saddle);

  // Curved Drop Handlebars
  const barTopLeft = new THREE.Vector3(0.20, 0.895, 0.465);
  const barTopRight = new THREE.Vector3(-0.20, 0.895, 0.465);
  const hoodLeft = new THREE.Vector3(0.205, 0.925, 0.57);
  const hoodRight = new THREE.Vector3(-0.205, 0.925, 0.57);
  swayGroup.add(makeTube(barTopLeft, barTopRight, 0.014, darkMetalMat));

  for (const side of [1, -1]) {
    const dropCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.20, 0.895, 0.465),
      new THREE.Vector3(side * 0.205, 0.895, 0.56),
      new THREE.Vector3(side * 0.205, 0.82, 0.585),
      new THREE.Vector3(side * 0.205, 0.76, 0.51),
      new THREE.Vector3(side * 0.205, 0.76, 0.44),
    ]);
    const dropMesh = new THREE.Mesh(
      new THREE.TubeGeometry(dropCurve, 14, 0.013, 8, false),
      darkMetalMat,
    );
    dropMesh.castShadow = true;
    swayGroup.add(dropMesh);

    const hoodHorn = new THREE.Mesh(new THREE.CapsuleGeometry(0.017, 0.055, 5, 8), darkMetalMat);
    hoodHorn.position.set(side * 0.205, 0.945, 0.58);
    hoodHorn.rotation.x = 0.28;
    swayGroup.add(hoodHorn);
  }

  // Crankset + Pedals
  const crankGroup = new THREE.Group();
  crankGroup.position.copy(bbPos);
  swayGroup.add(crankGroup);

  const chainring = new THREE.Mesh(new THREE.CylinderGeometry(0.108, 0.108, 0.012, 24), darkMetalMat);
  chainring.rotation.z = Math.PI / 2;
  chainring.position.x = -0.048;
  crankGroup.add(chainring);

  const innerRing = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.072, 0.015, 20), spokeMat);
  innerRing.rotation.z = Math.PI / 2;
  innerRing.position.x = -0.042;
  crankGroup.add(innerRing);

  const crankLen = 0.172;
  const rightCrankMesh = makeTube(
    new THREE.Vector3(-0.078, 0, 0),
    new THREE.Vector3(-0.078, 0, crankLen),
    0.012,
    darkMetalMat,
  );
  const leftCrankMesh = makeTube(
    new THREE.Vector3(0.078, 0, 0),
    new THREE.Vector3(0.078, 0, -crankLen),
    0.012,
    darkMetalMat,
  );
  crankGroup.add(rightCrankMesh, leftCrankMesh);

  // Rear LED Tail Light
  const tailLight = new THREE.Mesh(new THREE.CapsuleGeometry(0.012, 0.044, 4, 8), tailLightMat);
  tailLight.position.set(0, 0.875, -0.255);
  swayGroup.add(tailLight);

  // Night Headlight
  const headLight = new THREE.SpotLight(0xfff4e0, 0, 52, Math.PI / 4.8, 0.55, 1.2);
  headLight.position.set(0, 0.90, 0.54);
  headLight.target.position.set(0, 0.0, 16);
  swayGroup.add(headLight);
  swayGroup.add(headLight.target);

  // --- SCULPTED ARTICULATED CYCLIST BODY ---
  const riderGroup = new THREE.Group();
  swayGroup.add(riderGroup);

  const pelvis = new THREE.Mesh(new THREE.CapsuleGeometry(0.115, 0.11, 8, 16), shortsMat);
  pelvis.rotation.z = Math.PI / 2;
  pelvis.scale.set(1.0, 1.08, 0.92);
  pelvis.castShadow = true;
  riderGroup.add(pelvis);

  const torsoGroup = new THREE.Group();
  const torsoCore = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.125, 0.44, 20), jerseyMat);
  torsoCore.scale.set(1.08, 1.0, 0.72);
  torsoCore.castShadow = true;
  torsoGroup.add(torsoCore);

  const shoulderBar = new THREE.Mesh(new THREE.CapsuleGeometry(0.088, 0.22, 8, 14), sleeveMat);
  shoulderBar.rotation.z = Math.PI / 2;
  shoulderBar.position.set(0, 0.19, 0.01);
  shoulderBar.scale.set(1.0, 1.0, 0.88);
  shoulderBar.castShadow = true;
  torsoGroup.add(shoulderBar);

  const lumbar = new THREE.Mesh(new THREE.SphereGeometry(0.13, 14, 12), shortsMat);
  lumbar.position.set(0, -0.21, -0.01);
  lumbar.scale.set(1.05, 0.75, 0.85);
  torsoGroup.add(lumbar);

  riderGroup.add(torsoGroup);

  // Head + Vented Pro Aero Helmet + Wraparound Sunglasses
  const headGroup = new THREE.Group();
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.056, 0.10, 12), skinMat);
  neck.position.set(0, -0.03, -0.01);
  headGroup.add(neck);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.102, 16, 14), skinMat);
  head.position.set(0, 0.06, 0.01);
  head.scale.set(0.94, 1.04, 1.02);
  head.castShadow = true;
  headGroup.add(head);

  const helmetCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.114, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58),
    helmetCoreMat,
  );
  helmetCore.position.set(0, 0.075, -0.01);
  helmetCore.scale.set(0.98, 0.94, 1.24);
  headGroup.add(helmetCore);

  const helmetShell = new THREE.Mesh(
    new THREE.SphereGeometry(0.121, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.52),
    helmetShellMat,
  );
  helmetShell.position.set(0, 0.084, -0.014);
  helmetShell.scale.set(0.96, 0.90, 1.28);
  helmetShell.castShadow = true;
  headGroup.add(helmetShell);

  const ventStripe = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.044, 0.24), helmetAccentMat);
  ventStripe.position.set(0, 0.168, -0.015);
  headGroup.add(ventStripe);

  const visor = new THREE.Mesh(
    new THREE.CylinderGeometry(0.106, 0.106, 0.046, 16, 1, true, -0.85, 1.7),
    visorMat,
  );
  visor.position.set(0, 0.068, 0.018);
  headGroup.add(visor);
  riderGroup.add(headGroup);

  // Sculpted Unit Limbs
  const unitThighGeo = new THREE.CylinderGeometry(0.064, 0.050, 1, 14);
  const unitSkinLowerGeo = new THREE.CylinderGeometry(0.048, 0.036, 1, 14);
  const unitSockGeo = new THREE.CylinderGeometry(0.037, 0.033, 1, 12);
  const unitUpperArmGeo = new THREE.CylinderGeometry(0.044, 0.036, 1, 12);
  const unitForearmGeo = new THREE.CylinderGeometry(0.034, 0.026, 1, 12);
  const jointSphereGeo = new THREE.SphereGeometry(0.046, 10, 10);
  const elbowSphereGeo = new THREE.SphereGeometry(0.034, 10, 10);
  const handSphereGeo = new THREE.SphereGeometry(0.034, 10, 10);

  const leftThigh = new THREE.Mesh(unitThighGeo, shortsMat);
  const rightThigh = new THREE.Mesh(unitThighGeo, shortsMat);
  const leftKnee = new THREE.Mesh(jointSphereGeo, skinMat);
  const rightKnee = new THREE.Mesh(jointSphereGeo, skinMat);
  const leftShin = new THREE.Mesh(unitSkinLowerGeo, skinMat);
  const rightShin = new THREE.Mesh(unitSkinLowerGeo, skinMat);
  const leftSock = new THREE.Mesh(unitSockGeo, sockMat);
  const rightSock = new THREE.Mesh(unitSockGeo, sockMat);

  const leftUpperArm = new THREE.Mesh(unitUpperArmGeo, sleeveMat);
  const rightUpperArm = new THREE.Mesh(unitUpperArmGeo, sleeveMat);
  const leftElbowJoint = new THREE.Mesh(elbowSphereGeo, skinMat);
  const rightElbowJoint = new THREE.Mesh(elbowSphereGeo, skinMat);
  const leftForearm = new THREE.Mesh(unitForearmGeo, skinMat);
  const rightForearm = new THREE.Mesh(unitForearmGeo, skinMat);
  const leftHand = new THREE.Mesh(handSphereGeo, gloveMat);
  const rightHand = new THREE.Mesh(handSphereGeo, gloveMat);

  const makeShoe = () => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.125, 6, 10), shoeMat);
    body.rotation.x = Math.PI / 2;
    body.scale.set(1.05, 0.85, 1.0);
    body.castShadow = true;
    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.018, 0.185), darkMetalMat);
    sole.position.set(0, -0.025, 0);
    g.add(body, sole);
    return g;
  };
  const leftShoe = makeShoe();
  const rightShoe = makeShoe();

  [
    leftThigh,
    rightThigh,
    leftKnee,
    rightKnee,
    leftShin,
    rightShin,
    leftSock,
    rightSock,
    leftUpperArm,
    rightUpperArm,
    leftElbowJoint,
    rightElbowJoint,
    leftForearm,
    rightForearm,
    leftHand,
    rightHand,
  ].forEach((m) => {
    m.castShadow = true;
    riderGroup.add(m);
  });
  riderGroup.add(leftShoe, rightShoe);

  // Animation runtime state
  let crankAngle = 0;
  let wheelAngle = 0;
  let standingBlend = 0;
  let smoothSway = 0;

  const thighLen = 0.43;
  const shinLen = 0.42;

  const vHipL = new THREE.Vector3();
  const vHipR = new THREE.Vector3();
  const vKneeL = new THREE.Vector3();
  const vKneeR = new THREE.Vector3();
  const vAnkleL = new THREE.Vector3();
  const vAnkleR = new THREE.Vector3();
  const vSockMidL = new THREE.Vector3();
  const vSockMidR = new THREE.Vector3();
  const vShoulderL = new THREE.Vector3();
  const vShoulderR = new THREE.Vector3();
  const vElbowL = new THREE.Vector3();
  const vElbowR = new THREE.Vector3();

  const update = (params: {
    dtSec: number;
    cadenceRpm: number;
    speedKmh: number;
    powerW: number;
    ftp: number;
    gradePct: number;
    zoneColorHex: number;
    isNight: boolean;
  }) => {
    const { dtSec, cadenceRpm, speedKmh, powerW, ftp, gradePct, zoneColorHex, isNight } = params;

    // 1. Advance crank & wheel angles smoothly
    const rpm = Math.max(0, cadenceRpm);
    crankAngle = (crankAngle + (rpm / 60) * Math.PI * 2 * dtSec) % (Math.PI * 2);
    const speedMs = Math.max(0, speedKmh / 3.6);
    wheelAngle = (wheelAngle + (speedMs / 0.34) * dtSec) % (Math.PI * 2);

    crankGroup.rotation.x = crankAngle;
    rearWheel.rotation.x = wheelAngle;
    frontWheel.rotation.x = wheelAngle;

    // 2. Frame-rate-independent exponential transition between seated & standing climb
    const wantStanding = shouldRideOutOfSaddle(gradePct, powerW, ftp, rpm) ? 1 : 0;
    standingBlend += (wantStanding - standingBlend) * (1 - Math.exp(-4.2 * dtSec));

    const targetSway = standingBlend * Math.sin(crankAngle) * 0.088;
    smoothSway += (targetSway - smoothSway) * (1 - Math.exp(-14 * dtSec));
    swayGroup.rotation.z = smoothSway;

    // Pelvis position
    const hipY = 1.005 + standingBlend * 0.165 + Math.abs(Math.sin(crankAngle)) * standingBlend * 0.022;
    const hipZ = -0.245 + standingBlend * 0.15;
    pelvis.position.set(0, hipY, hipZ);

    // Torso leans forward naturally toward hoods
    const torsoLean = 0.86 - standingBlend * 0.16;
    const torsoCenterY = hipY + Math.cos(torsoLean) * 0.27;
    const torsoCenterZ = hipZ + Math.sin(torsoLean) * 0.27;
    torsoGroup.position.set(0, torsoCenterY, torsoCenterZ);
    torsoGroup.rotation.x = torsoLean;

    // Head looks smoothly down the road
    const shoulderY = hipY + Math.cos(torsoLean) * 0.47;
    const shoulderZ = hipZ + Math.sin(torsoLean) * 0.47;
    headGroup.position.set(0, shoulderY + 0.055, shoulderZ + 0.065);
    headGroup.rotation.x = 0.14;

    // 2-Bone Bent Arms
    vShoulderL.set(0.175, shoulderY, shoulderZ);
    vShoulderR.set(-0.175, shoulderY, shoulderZ);
    vElbowL.set(
      (vShoulderL.x + hoodLeft.x) * 0.5 + 0.045,
      (vShoulderL.y + hoodLeft.y) * 0.5 - 0.10,
      (vShoulderL.z + hoodLeft.z) * 0.5 - 0.03,
    );
    vElbowR.set(
      (vShoulderR.x + hoodRight.x) * 0.5 - 0.045,
      (vShoulderR.y + hoodRight.y) * 0.5 - 0.10,
      (vShoulderR.z + hoodRight.z) * 0.5 - 0.03,
    );

    positionLimb(leftUpperArm, vShoulderL, vElbowL);
    positionLimb(leftForearm, vElbowL, hoodLeft);
    leftElbowJoint.position.copy(vElbowL);
    leftHand.position.copy(hoodLeft);

    positionLimb(rightUpperArm, vShoulderR, vElbowR);
    positionLimb(rightForearm, vElbowR, hoodRight);
    rightElbowJoint.position.copy(vElbowR);
    rightHand.position.copy(hoodRight);

    // 3. Exact 2-bone IK for Right (-X) & Left (+X) legs
    const rightPedalZ = bbPos.z + Math.cos(crankAngle) * crankLen;
    const rightPedalY = bbPos.y - Math.sin(crankAngle) * crankLen;
    const leftPedalZ = bbPos.z + Math.cos(crankAngle + Math.PI) * crankLen;
    const leftPedalY = bbPos.y - Math.sin(crankAngle + Math.PI) * crankLen;

    const ikR = solveCyclistLegIK2D(
      { x: hipZ, y: hipY - 0.02 },
      { x: rightPedalZ, y: rightPedalY + 0.045 },
      thighLen,
      shinLen,
    );
    const ikL = solveCyclistLegIK2D(
      { x: hipZ, y: hipY - 0.02 },
      { x: leftPedalZ, y: leftPedalY + 0.045 },
      thighLen,
      shinLen,
    );

    // Rider RIGHT leg (-X)
    vHipR.set(-0.102, hipY - 0.02, hipZ);
    vKneeR.set(-0.108, ikR.knee.y, ikR.knee.x);
    vAnkleR.set(-0.098, ikR.footClamped.y, ikR.footClamped.x);
    vSockMidR.lerpVectors(vKneeR, vAnkleR, 0.64);
    positionLimb(rightThigh, vHipR, vKneeR);
    rightKnee.position.copy(vKneeR);
    positionLimb(rightShin, vKneeR, vSockMidR);
    positionLimb(rightSock, vSockMidR, vAnkleR);
    rightShoe.position.set(-0.098, rightPedalY + 0.028, rightPedalZ + 0.032);
    rightShoe.rotation.x = Math.sin(crankAngle) * 0.14;

    // Rider LEFT leg (+X)
    vHipL.set(0.102, hipY - 0.02, hipZ);
    vKneeL.set(0.108, ikL.knee.y, ikL.knee.x);
    vAnkleL.set(0.098, ikL.footClamped.y, ikL.footClamped.x);
    vSockMidL.lerpVectors(vKneeL, vAnkleL, 0.64);
    positionLimb(leftThigh, vHipL, vKneeL);
    leftKnee.position.copy(vKneeL);
    positionLimb(leftShin, vKneeL, vSockMidL);
    positionLimb(leftSock, vSockMidL, vAnkleL);
    leftShoe.position.set(0.098, leftPedalY + 0.028, leftPedalZ + 0.032);
    leftShoe.rotation.x = Math.sin(crankAngle + Math.PI) * 0.14;

    // 4. Restrained zone ring & night headlight
    haloMat.color.setHex(zoneColorHex);
    haloMat.opacity = powerW > 25 ? 0.14 + Math.min(0.22, (powerW / Math.max(100, ftp)) * 0.14) : 0.06;
    headLight.intensity = isNight ? 22 : 0;
  };

  const setColors = (jerseyHex: string, bikeHex: string) => {
    const nextTex = createJerseyTexture(jerseyHex || '#f05423');
    jerseyMat.map = nextTex;
    jerseyMat.needsUpdate = true;
    jerseyTex.dispose();
    jerseyTex = nextTex;

    helmetAccentMat.color.set(jerseyHex || '#f05423');
    frameAccentMat.color.set(jerseyHex || '#f05423');
    carbonFrameMat.color.set(bikeHex === '#e2e8f0' ? '#1b1d22' : bikeHex || '#1b1d22');
  };

  const dispose = () => {
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });
    jerseyTex.dispose();
    contactShadowTex.dispose();
    [
      carbonFrameMat,
      frameAccentMat,
      darkMetalMat,
      tireMat,
      tanwallMat,
      carbonRimMat,
      spokeMat,
      jerseyMat,
      sleeveMat,
      shortsMat,
      skinMat,
      helmetShellMat,
      helmetAccentMat,
      helmetCoreMat,
      sockMat,
      shoeMat,
      gloveMat,
      bottleMat,
      visorMat,
      tailLightMat,
      shadowMat,
      haloMat,
    ].forEach((m) => m.dispose());
  };

  return { root, update, setColors, dispose };
}
