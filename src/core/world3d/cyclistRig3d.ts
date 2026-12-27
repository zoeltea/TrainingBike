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

function makeTube(
  from: THREE.Vector3,
  to: THREE.Vector3,
  radiusTop: number,
  material: THREE.Material,
  radiusBottom = radiusTop,
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(to, from);
  const len = Math.max(0.001, dir.length());
  const geo = new THREE.CylinderGeometry(radiusTop, radiusBottom, len, 12);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(from).add(to).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  mesh.castShadow = true;
  return mesh;
}

function positionLimb(mesh: THREE.Mesh, start: THREE.Vector3, end: THREE.Vector3): void {
  const dir = new THREE.Vector3().subVectors(end, start);
  const len = Math.max(0.01, dir.length());
  mesh.position.copy(start).add(end).multiplyScalar(0.5);
  mesh.scale.set(1, len, 1);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.divideScalar(len));
}

function createJerseyTexture(primaryHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const base = new THREE.Color(primaryHex || '#06b6d4');
  const lighter = base.clone().lerp(new THREE.Color('#e0f7ff'), 0.35);
  const darker = base.clone().lerp(new THREE.Color('#0b162a'), 0.68);
  const deepNavy = new THREE.Color('#0f1f38');

  // Top chest/shoulders lighter cyan-tinted tone
  ctx.fillStyle = `#${lighter.getHexString()}`;
  ctx.fillRect(0, 0, 512, 165);

  // Mid primary jersey band with dynamic diagonal athletic cut
  ctx.fillStyle = `#${base.getHexString()}`;
  ctx.beginPath();
  ctx.moveTo(0, 115);
  ctx.lineTo(512, 170);
  ctx.lineTo(512, 340);
  ctx.lineTo(0, 290);
  ctx.closePath();
  ctx.fill();

  // Lower athletic navy panel
  ctx.fillStyle = `#${deepNavy.getHexString()}`;
  ctx.beginPath();
  ctx.moveTo(0, 275);
  ctx.lineTo(512, 325);
  ctx.lineTo(512, 512);
  ctx.lineTo(0, 512);
  ctx.closePath();
  ctx.fill();

  // Sharp contrasting racing accent diagonal stripe
  ctx.fillStyle = `#${darker.getHexString()}`;
  ctx.beginPath();
  ctx.moveTo(0, 225);
  ctx.lineTo(512, 270);
  ctx.lineTo(512, 315);
  ctx.lineTo(0, 270);
  ctx.closePath();
  ctx.fill();

  // Crisp bright highlight chevron strip
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.beginPath();
  ctx.moveTo(0, 112);
  ctx.lineTo(512, 167);
  ctx.lineTo(512, 176);
  ctx.lineTo(0, 121);
  ctx.closePath();
  ctx.fill();

  // Rear 3 jersey pocket seams (visible cleanly from rear chase camera)
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 3;
  ctx.strokeRect(188, 365, 136, 95);
  ctx.beginPath();
  ctx.moveTo(234, 365);
  ctx.lineTo(234, 460);
  ctx.moveTo(278, 365);
  ctx.lineTo(278, 460);
  ctx.stroke();

  // Subtle reflective tab on center rear pocket
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(248, 444, 16, 12);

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
  const grad = ctx.createRadialGradient(128, 128, 14, 128, 128, 120);
  grad.addColorStop(0, 'rgba(6, 10, 18, 0.72)');
  grad.addColorStop(0.55, 'rgba(6, 10, 18, 0.34)');
  grad.addColorStop(1, 'rgba(6, 10, 18, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  return tex;
}

function createAeroWheel(
  tireMat: THREE.Material,
  carbonRimMat: THREE.Material,
  metalMat: THREE.Material,
  spokeMat: THREE.Material,
  includeCassette: boolean,
): THREE.Group {
  const wheel = new THREE.Group();

  // Road tire (700x28c)
  const tire = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.023, 14, 36), tireMat);
  tire.rotation.y = Math.PI / 2;
  tire.castShadow = true;
  wheel.add(tire);

  // Deep-section 48mm aero carbon rim
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.302, 0.022, 10, 32), carbonRimMat);
  rim.rotation.y = Math.PI / 2;
  rim.scale.set(0.68, 1, 1);
  rim.castShadow = true;
  wheel.add(rim);

  // Hub
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.11, 12), metalMat);
  hub.rotation.z = Math.PI / 2;
  wheel.add(hub);

  // Disc brake rotor on rider's LEFT (+X side)
  const rotor = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 0.005, 18), spokeMat);
  rotor.rotation.z = Math.PI / 2;
  rotor.position.x = 0.042;
  wheel.add(rotor);

  // Rear 12-speed cassette on rider's RIGHT (-X drivetrain side)
  if (includeCassette) {
    const c1 = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.012, 16), spokeMat);
    c1.rotation.z = Math.PI / 2;
    c1.position.x = -0.036;
    const c2 = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.018, 14), spokeMat);
    c2.rotation.z = Math.PI / 2;
    c2.position.x = -0.048;
    wheel.add(c1, c2);
  }

  // 10 crisp bladed spokes for realistic motion blur / spin visibility
  const spokeGeo = new THREE.CylinderGeometry(0.0028, 0.0028, 0.56, 4);
  for (let i = 0; i < 10; i++) {
    const spoke = new THREE.Mesh(spokeGeo, spokeMat);
    spoke.rotation.x = (i * Math.PI) / 10;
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
  initialJerseyHex = '#06b6d4',
  initialBikeHex = '#1e293b',
): CyclistRig3D {
  const root = new THREE.Group();
  const swayGroup = new THREE.Group();
  root.add(swayGroup);

  // Materials
  const carbonFrameMat = new THREE.MeshStandardMaterial({
    color: initialBikeHex === '#e2e8f0' ? '#1e293b' : initialBikeHex,
    roughness: 0.28,
    metalness: 0.58,
  });
  const frameAccentMat = new THREE.MeshStandardMaterial({
    color: initialJerseyHex || '#06b6d4',
    roughness: 0.3,
    metalness: 0.45,
  });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x111827,
    roughness: 0.4,
    metalness: 0.72,
  });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x161922, roughness: 0.92 });
  const carbonRimMat = new THREE.MeshStandardMaterial({
    color: 0x1e2430,
    roughness: 0.35,
    metalness: 0.45,
  });
  const spokeMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.35,
    metalness: 0.82,
  });

  let jerseyTex = createJerseyTexture(initialJerseyHex);
  const jerseyMat = new THREE.MeshStandardMaterial({
    map: jerseyTex,
    roughness: 0.58,
    metalness: 0.04,
  });
  const sleeveMat = new THREE.MeshStandardMaterial({
    color: initialJerseyHex || '#06b6d4',
    roughness: 0.56,
  });
  const shortsMat = new THREE.MeshStandardMaterial({ color: 0x132036, roughness: 0.68 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xd49a76, roughness: 0.62 });
  const helmetShellMat = new THREE.MeshStandardMaterial({
    color: initialJerseyHex || '#0ea5e9',
    roughness: 0.22,
    metalness: 0.25,
  });
  const helmetCoreMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5 });
  const sockMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.65 });
  const shoeMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9,
    roughness: 0.32,
    metalness: 0.12,
  });
  const gloveMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.7 });
  const bottleMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.4 });

  // Soft Ground Contact Shadow + Subtle Zone Ring
  const contactShadowTex = createContactShadowTexture();
  const shadowMat = new THREE.MeshBasicMaterial({
    map: contactShadowTex,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });
  const contactShadow = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 2.05), shadowMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.set(0, 0.015, 0.02);
  root.add(contactShadow);

  const haloMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.22,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const halo = new THREE.Mesh(new THREE.RingGeometry(0.56, 0.62, 40), haloMat);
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

  // Aero Wheels
  const rearWheel = createAeroWheel(tireMat, carbonRimMat, darkMetalMat, spokeMat, true);
  rearWheel.position.copy(rearAxle);
  swayGroup.add(rearWheel);

  const frontWheel = createAeroWheel(tireMat, carbonRimMat, darkMetalMat, spokeMat, false);
  frontWheel.position.copy(frontAxle);
  swayGroup.add(frontWheel);

  // Sculpted Aero Carbon Frame
  swayGroup.add(makeTube(bbPos, seatCluster, 0.022, carbonFrameMat, 0.026)); // seat tube
  swayGroup.add(makeTube(bbPos, headBottom, 0.026, carbonFrameMat, 0.030)); // aero down tube
  swayGroup.add(makeTube(seatCluster, headTop, 0.019, carbonFrameMat, 0.021)); // top tube
  swayGroup.add(makeTube(headBottom, headTop, 0.023, carbonFrameMat, 0.025)); // head tube

  // Cyan aero accent band on seat tube & inner fork (matches mockup!)
  swayGroup.add(
    makeTube(
      new THREE.Vector3(0, 0.44, -0.095),
      new THREE.Vector3(0, 0.64, -0.16),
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

  // Twin curved front aero fork blades
  const forkLeft = new THREE.Vector3(0.052, 0.34, 0.54);
  const forkRight = new THREE.Vector3(-0.052, 0.34, 0.54);
  const crownLeft = new THREE.Vector3(0.024, 0.68, 0.415);
  const crownRight = new THREE.Vector3(-0.024, 0.68, 0.415);
  swayGroup.add(makeTube(forkLeft, crownLeft, 0.011, carbonFrameMat, 0.017));
  swayGroup.add(makeTube(forkRight, crownRight, 0.011, carbonFrameMat, 0.017));

  // Aero seatpost & stem
  swayGroup.add(makeTube(seatCluster, saddlePos, 0.015, darkMetalMat));
  swayGroup.add(makeTube(headTop, barCenter, 0.017, darkMetalMat));

  // Twin Water Bottles inside frame triangle
  const downBottle = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.19, 10), bottleMat);
  downBottle.position.set(0, 0.50, 0.14);
  downBottle.rotation.x = 0.74;
  swayGroup.add(downBottle);

  // Sculpted Racing Saddle
  const saddle = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.17, 6, 10), darkMetalMat);
  saddle.rotation.x = Math.PI / 2;
  saddle.scale.set(1.35, 1, 0.42);
  saddle.position.copy(saddlePos);
  swayGroup.add(saddle);

  // Curved Drop Handlebars (left +X, right -X) using smooth CatmullRomCurve3 tubes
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

    // Brake hood horn
    const hoodHorn = new THREE.Mesh(new THREE.CapsuleGeometry(0.017, 0.055, 5, 8), darkMetalMat);
    hoodHorn.position.set(side * 0.205, 0.945, 0.58);
    hoodHorn.rotation.x = 0.28;
    swayGroup.add(hoodHorn);
  }

  // Crankset + Pedals (chainring realistically on rider's RIGHT = -X!)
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
  // Right crank on -X, Left crank on +X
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

  // Rear LED Tail Light (crisp glowing red strip under saddle)
  const tailLight = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.013, 0.048, 4, 8),
    new THREE.MeshBasicMaterial({ color: 0xff2a4b }),
  );
  tailLight.position.set(0, 0.875, -0.255);
  swayGroup.add(tailLight);

  // Night Headlight (SpotLight pointing forward along +Z)
  const headLight = new THREE.SpotLight(0xe0f2fe, 0, 48, Math.PI / 4.8, 0.55, 1.2);
  headLight.position.set(0, 0.90, 0.54);
  headLight.target.position.set(0, 0.0, 16);
  swayGroup.add(headLight);
  swayGroup.add(headLight.target);

  // --- SCULPTED ARTICULATED CYCLIST BODY ---
  const riderGroup = new THREE.Group();
  swayGroup.add(riderGroup);

  // Sculpted bib-shorts pelvis (rounded capsule, no boxy edges!)
  const pelvis = new THREE.Mesh(new THREE.CapsuleGeometry(0.115, 0.11, 8, 16), shortsMat);
  pelvis.rotation.z = Math.PI / 2;
  pelvis.scale.set(1.0, 1.08, 0.92);
  pelvis.castShadow = true;
  riderGroup.add(pelvis);

  // Sculpted athletic jersey torso (broad upper back tapering toward waist)
  const torsoGroup = new THREE.Group();
  const torsoCore = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.125, 0.44, 18), jerseyMat);
  torsoCore.scale.set(1.08, 1.0, 0.72);
  torsoCore.castShadow = true;
  torsoGroup.add(torsoCore);

  // Rounded upper-back & chest shoulder cap
  const shoulderBar = new THREE.Mesh(new THREE.CapsuleGeometry(0.088, 0.22, 8, 14), sleeveMat);
  shoulderBar.rotation.z = Math.PI / 2;
  shoulderBar.position.set(0, 0.19, 0.01);
  shoulderBar.scale.set(1.0, 1.0, 0.88);
  shoulderBar.castShadow = true;
  torsoGroup.add(shoulderBar);

  // Lower lumbar curve connecting torso to shorts smoothly
  const lumbar = new THREE.Mesh(new THREE.SphereGeometry(0.13, 14, 12), shortsMat);
  lumbar.position.set(0, -0.21, -0.01);
  lumbar.scale.set(1.05, 0.75, 0.85);
  torsoGroup.add(lumbar);

  riderGroup.add(torsoGroup);

  // Head + Vented Pro Aero Helmet + Sunglasses
  const headGroup = new THREE.Group();
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.056, 0.10, 12), skinMat);
  neck.position.set(0, -0.03, -0.01);
  headGroup.add(neck);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.102, 16, 14), skinMat);
  head.position.set(0, 0.06, 0.01);
  head.scale.set(0.94, 1.04, 1.02);
  head.castShadow = true;
  headGroup.add(head);

  // Dark inner EPS helmet core
  const helmetCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.114, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58),
    helmetCoreMat,
  );
  helmetCore.position.set(0, 0.075, -0.01);
  helmetCore.scale.set(0.98, 0.94, 1.24);
  headGroup.add(helmetCore);

  // Glossy cyan aero outer shell with sculpted ridges
  const helmetShell = new THREE.Mesh(
    new THREE.SphereGeometry(0.121, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.52),
    helmetShellMat,
  );
  helmetShell.position.set(0, 0.084, -0.014);
  helmetShell.scale.set(0.96, 0.90, 1.28);
  helmetShell.castShadow = true;
  headGroup.add(helmetShell);

  // Dark central aero vent stripe
  const ventStripe = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.05, 0.24), helmetCoreMat);
  ventStripe.position.set(0, 0.165, -0.015);
  headGroup.add(ventStripe);

  // Wraparound sports shades (on +Z face side)
  const visor = new THREE.Mesh(
    new THREE.CylinderGeometry(0.106, 0.106, 0.046, 16, 1, true, -0.85, 1.7),
    new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      metalness: 0.9,
      roughness: 0.12,
      side: THREE.DoubleSide,
    }),
  );
  visor.position.set(0, 0.068, 0.018);
  headGroup.add(visor);
  riderGroup.add(headGroup);

  // Sculpted Unit Limbs (Thighs with shorts, Knees, Calves, White Socks, Sleek Shoes, Bent 2-bone Arms)
  const unitThighGeo = new THREE.CylinderGeometry(0.064, 0.050, 1, 14);
  const unitSkinLowerGeo = new THREE.CylinderGeometry(0.048, 0.036, 1, 14);
  const unitSockGeo = new THREE.CylinderGeometry(0.037, 0.033, 1, 12);
  const unitUpperArmGeo = new THREE.CylinderGeometry(0.044, 0.036, 1, 12);
  const unitForearmGeo = new THREE.CylinderGeometry(0.034, 0.026, 1, 12);
  const jointSphereGeo = new THREE.SphereGeometry(0.046, 10, 10);
  const elbowSphereGeo = new THREE.SphereGeometry(0.034, 10, 10);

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
  const leftHand = new THREE.Mesh(new THREE.SphereGeometry(0.034, 10, 10), gloveMat);
  const rightHand = new THREE.Mesh(new THREE.SphereGeometry(0.034, 10, 10), gloveMat);

  // Sleek aerodynamic white road shoes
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

    // 1. Advance crank & wheel angles (rotating forward toward +Z = positive X rotation)
    const rpm = Math.max(0, cadenceRpm);
    crankAngle = (crankAngle + (rpm / 60) * Math.PI * 2 * dtSec) % (Math.PI * 2);
    const speedMs = Math.max(0, speedKmh / 3.6);
    wheelAngle = (wheelAngle + (speedMs / 0.34) * dtSec) % (Math.PI * 2);

    crankGroup.rotation.x = crankAngle;
    rearWheel.rotation.x = wheelAngle;
    frontWheel.rotation.x = wheelAngle;

    // 2. Smooth seated <-> out-of-saddle posture transition
    const wantStanding = shouldRideOutOfSaddle(gradePct, powerW, ftp, rpm) ? 1 : 0;
    standingBlend += (wantStanding - standingBlend) * Math.min(1, dtSec * 3.5);

    // Subtle natural bike sway when standing out of the saddle
    const swayRad = standingBlend * Math.sin(crankAngle) * 0.095;
    swayGroup.rotation.z = swayRad;

    // Pelvis position
    const hipY = 1.005 + standingBlend * 0.165 + Math.abs(Math.sin(crankAngle)) * standingBlend * 0.025;
    const hipZ = -0.245 + standingBlend * 0.15;
    pelvis.position.set(0, hipY, hipZ);

    // Torso leans forward naturally toward hoods
    const torsoLean = 0.86 - standingBlend * 0.16;
    const torsoCenterY = hipY + Math.cos(torsoLean) * 0.27;
    const torsoCenterZ = hipZ + Math.sin(torsoLean) * 0.27;
    torsoGroup.position.set(0, torsoCenterY, torsoCenterZ);
    torsoGroup.rotation.x = torsoLean;

    // Head looks up & forward down the road
    const shoulderY = hipY + Math.cos(torsoLean) * 0.47;
    const shoulderZ = hipZ + Math.sin(torsoLean) * 0.47;
    headGroup.position.set(0, shoulderY + 0.055, shoulderZ + 0.065);
    headGroup.rotation.x = 0.14;

    // 2-Bone Bent Arms (Left = +X, Right = -X)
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

    // 3. Exact 2-bone IK for Right (-X) & Left (+X) legs!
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

    // 4. Subtle power zone ground halo & night headlight
    haloMat.color.setHex(zoneColorHex);
    haloMat.opacity = powerW > 25 ? 0.18 + Math.min(0.28, (powerW / Math.max(100, ftp)) * 0.18) : 0.08;
    headLight.intensity = isNight ? 20 : 0;
  };

  const setColors = (jerseyHex: string, bikeHex: string) => {
    const nextTex = createJerseyTexture(jerseyHex || '#06b6d4');
    jerseyMat.map = nextTex;
    jerseyMat.needsUpdate = true;
    jerseyTex.dispose();
    jerseyTex = nextTex;

    sleeveMat.color.set(jerseyHex || '#06b6d4');
    helmetShellMat.color.set(jerseyHex || '#06b6d4');
    frameAccentMat.color.set(jerseyHex || '#06b6d4');
    carbonFrameMat.color.set(bikeHex === '#e2e8f0' ? '#1e293b' : bikeHex || '#1e293b');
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
      carbonRimMat,
      spokeMat,
      jerseyMat,
      sleeveMat,
      shortsMat,
      skinMat,
      helmetShellMat,
      helmetCoreMat,
      sockMat,
      shoeMat,
      gloveMat,
      bottleMat,
      shadowMat,
      haloMat,
    ].forEach((m) => m.dispose());
  };

  return { root, update, setColors, dispose };
}
