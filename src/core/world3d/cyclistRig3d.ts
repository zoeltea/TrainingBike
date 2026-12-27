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
  scaleX = 1,
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(to, from);
  const len = Math.max(0.001, dir.length());
  const geo = new THREE.CylinderGeometry(radiusTop, radiusBottom, len, 14);
  if (scaleX !== 1) geo.scale(scaleX, 1, 1);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(from).add(to).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(_upY, dir.normalize());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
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
 * Create a unit-length (Y from -0.5 to +0.5) sculpted anatomical limb profile via LatheGeometry.
 * Eliminates robotic stick-figure cylinders in favor of realistic muscle contour!
 */
function createSculptedLimbGeometry(profile: Array<[number, number]>, segments = 14): THREE.LatheGeometry {
  const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(0.003, r), y));
  const geo = new THREE.LatheGeometry(pts, segments);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Geometric pro-peloton cycling jersey texture inspired by the mockup:
 * Deep navy-slate lower torso, bold diagonal chevron color-block mid-panel,
 * vibrant upper shoulder yoke, technical breathable mesh weave, and 3 tailored rear pockets.
 */
function createJerseyTexture(primaryHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const accent = new THREE.Color(primaryHex || '#f05423');
  const deepNavy = new THREE.Color('#182534');
  const midTone = accent.clone().lerp(deepNavy, 0.44);
  const brightTop = accent.clone().lerp(new THREE.Color('#ffffff'), 0.22);

  // Base deep navy-charcoal body
  ctx.fillStyle = `#${deepNavy.getHexString()}`;
  ctx.fillRect(0, 0, 512, 512);

  // Upper vibrant shoulder & upper-back panel
  ctx.fillStyle = `#${brightTop.getHexString()}`;
  ctx.fillRect(0, 0, 512, 162);

  // Sculpted athletic diagonal chevron color-block across back & chest (matches mockup cut!)
  ctx.fillStyle = `#${accent.getHexString()}`;
  ctx.beginPath();
  ctx.moveTo(0, 128);
  ctx.lineTo(256, 206);
  ctx.lineTo(512, 128);
  ctx.lineTo(512, 232);
  ctx.lineTo(256, 306);
  ctx.lineTo(0, 232);
  ctx.closePath();
  ctx.fill();

  // Secondary muted slate-accent transition chevron underneath
  ctx.fillStyle = `#${midTone.getHexString()}`;
  ctx.beginPath();
  ctx.moveTo(0, 224);
  ctx.lineTo(256, 298);
  ctx.lineTo(512, 224);
  ctx.lineTo(512, 286);
  ctx.lineTo(256, 354);
  ctx.lineTo(0, 286);
  ctx.closePath();
  ctx.fill();

  // Subtle geometric side accent stripes
  ctx.fillStyle = 'rgba(244,244,242,0.16)';
  ctx.fillRect(0, 118, 512, 5);

  // Fine athletic technical knit micro-texture
  ctx.fillStyle = 'rgba(255,255,255,0.03)';
  for (let y = 0; y < 512; y += 5) {
    ctx.fillRect(0, y, 512, 1);
  }

  // Tailored 3 rear cycling pockets with clean seam lines & subtle reflective badge
  ctx.fillStyle = '#141e2b';
  ctx.fillRect(166, 356, 180, 112);
  ctx.strokeStyle = 'rgba(244,244,242,0.22)';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(166, 356, 180, 112);
  ctx.beginPath();
  ctx.moveTo(226, 356);
  ctx.lineTo(226, 468);
  ctx.moveTo(286, 356);
  ctx.lineTo(286, 468);
  ctx.stroke();

  // Crisp collar trim & pocket gripper hem
  ctx.fillStyle = '#111822';
  ctx.fillRect(0, 0, 512, 18);
  ctx.fillRect(0, 488, 512, 24);
  ctx.fillStyle = `#${brightTop.getHexString()}`;
  ctx.fillRect(246, 444, 20, 7);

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
  const grad = ctx.createRadialGradient(128, 128, 14, 128, 128, 118);
  grad.addColorStop(0, 'rgba(10, 12, 16, 0.62)');
  grad.addColorStop(0.55, 'rgba(10, 12, 16, 0.25)');
  grad.addColorStop(1, 'rgba(10, 12, 16, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(canvas);
}

function createAeroWheel(
  tireMat: THREE.Material,
  carbonRimMat: THREE.Material,
  metalMat: THREE.Material,
  spokeMat: THREE.Material,
  rotorMat: THREE.Material,
  includeCassette: boolean,
): THREE.Group {
  const wheel = new THREE.Group();

  // 700x28c racing clincher tire (perfect 64-segment circle; local Z is lateral width before Y rotation)
  const tire = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.022, 18, 64), tireMat);
  tire.rotation.y = Math.PI / 2;
  tire.scale.set(1, 1, 0.74);
  tire.castShadow = true;
  wheel.add(tire);

  // Single perfectly circular 50mm deep-section aero carbon rim (CCW profile -> outward normals)
  const rimProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.272, 0.0),
    new THREE.Vector2(0.282, -0.0085),
    new THREE.Vector2(0.304, -0.0135),
    new THREE.Vector2(0.324, -0.0122),
    new THREE.Vector2(0.324, 0.0122),
    new THREE.Vector2(0.304, 0.0135),
    new THREE.Vector2(0.282, 0.0085),
    new THREE.Vector2(0.272, 0.0),
  ];
  const rimGeo = new THREE.LatheGeometry(rimProfile, 64);
  const rim = new THREE.Mesh(rimGeo, carbonRimMat);
  rim.rotation.z = Math.PI / 2;
  rim.castShadow = true;
  wheel.add(rim);

  // Precision machined aluminum hub & axle end-caps
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.023, 0.115, 16), metalMat);
  hub.rotation.z = Math.PI / 2;
  wheel.add(hub);

  const hubFlangeL = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.008, 18), metalMat);
  hubFlangeL.rotation.z = Math.PI / 2;
  hubFlangeL.position.x = 0.034;
  const hubFlangeR = hubFlangeL.clone();
  hubFlangeR.position.x = -0.034;
  wheel.add(hubFlangeL, hubFlangeR);

  // Centerlock disc brake rotor on rider's LEFT (+X side) — perfectly circular (scale local Z for thickness)
  const rotorOuter = new THREE.Mesh(new THREE.TorusGeometry(0.076, 0.01, 8, 32), rotorMat);
  rotorOuter.rotation.y = Math.PI / 2;
  rotorOuter.scale.set(1, 1, 0.22);
  rotorOuter.position.x = 0.044;
  const rotorSpider = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.005, 16), metalMat);
  rotorSpider.rotation.z = Math.PI / 2;
  rotorSpider.position.x = 0.044;
  wheel.add(rotorOuter, rotorSpider);

  // Multi-cog 12-speed rear cassette on rider's RIGHT (-X drivetrain side)
  if (includeCassette) {
    const cogs = [
      { r: 0.074, x: -0.033 },
      { r: 0.062, x: -0.039 },
      { r: 0.05, x: -0.045 },
      { r: 0.039, x: -0.051 },
    ];
    for (const cog of cogs) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(cog.r, cog.r, 0.0045, 24), rotorMat);
      m.rotation.z = Math.PI / 2;
      m.position.x = cog.x;
      wheel.add(m);
    }
  }

  // 16 slender bladed aero spokes terminating cleanly inside the inner rim wall (r = 0.272m)
  const spokeGeo = new THREE.CylinderGeometry(0.002, 0.002, 0.556, 4);
  for (let i = 0; i < 16; i++) {
    const spoke = new THREE.Mesh(spokeGeo, spokeMat);
    spoke.rotation.x = (i * Math.PI) / 16;
    wheel.add(spoke);
  }
  return wheel;
}

/**
 * Upgraded Procedural 3D Pro Carbon Aero Road Bike + Sculpted Anatomical Cyclist Rig.
 * Right-handed local coordinates:
 *   +Z = forward along road tangent
 *   +Y = road up
 *   +X = rider's LEFT (-frame.right), so drivetrain sits realistically on rider's RIGHT (-X).
 */
export function createCyclistRig3D(
  initialJerseyHex = '#f05423',
  initialBikeHex = '#1b1d22',
): CyclistRig3D {
  const root = new THREE.Group();
  const swayGroup = new THREE.Group();
  root.add(swayGroup);

  const initialAccent = new THREE.Color(initialJerseyHex || '#f05423');
  const initialSleeve = initialAccent.clone().lerp(new THREE.Color('#ffffff'), 0.12);

  // Calibrated Studio PBR Materials
  const carbonFrameMat = new THREE.MeshPhysicalMaterial({
    color: initialBikeHex === '#e2e8f0' ? '#1c2026' : initialBikeHex,
    roughness: 0.28,
    metalness: 0.35,
    clearcoat: 0.72,
    clearcoatRoughness: 0.22,
  });
  const frameAccentMat = new THREE.MeshPhysicalMaterial({
    color: initialAccent,
    roughness: 0.24,
    metalness: 0.25,
    clearcoat: 0.78,
    clearcoatRoughness: 0.16,
  });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x181b20,
    roughness: 0.36,
    metalness: 0.74,
  });
  const barTapeMat = new THREE.MeshStandardMaterial({
    color: 0x16181c,
    roughness: 0.9,
    metalness: 0.04,
  });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x17191d, roughness: 0.9, metalness: 0.02 });
  const carbonRimMat = new THREE.MeshPhysicalMaterial({
    color: 0x1d2128,
    roughness: 0.34,
    metalness: 0.28,
    clearcoat: 0.48,
    clearcoatRoughness: 0.28,
  });
  const spokeMat = new THREE.MeshStandardMaterial({
    color: 0x9aa4b2,
    roughness: 0.28,
    metalness: 0.88,
  });
  const rotorMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.22,
    metalness: 0.92,
  });

  let jerseyTex = createJerseyTexture(initialJerseyHex);
  const jerseyMat = new THREE.MeshStandardMaterial({
    map: jerseyTex,
    roughness: 0.78,
    metalness: 0.02,
  });
  const sleeveMat = new THREE.MeshStandardMaterial({
    color: initialSleeve,
    roughness: 0.76,
    metalness: 0.02,
  });
  const shortsMat = new THREE.MeshStandardMaterial({
    color: 0x182230,
    roughness: 0.82,
    metalness: 0.02,
  });
  const gripperMat = new THREE.MeshStandardMaterial({
    color: 0x101722,
    roughness: 0.72,
    metalness: 0.04,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xd39874,
    roughness: 0.62,
    metalness: 0.0,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: 0x1d1815,
    roughness: 0.88,
    metalness: 0.02,
  });
  const helmetShellMat = new THREE.MeshPhysicalMaterial({
    color: initialAccent,
    roughness: 0.22,
    metalness: 0.14,
    clearcoat: 0.88,
    clearcoatRoughness: 0.14,
  });
  const helmetCoreMat = new THREE.MeshStandardMaterial({ color: 0x15181e, roughness: 0.62 });
  const sockMat = new THREE.MeshStandardMaterial({ color: 0xf4f4f2, roughness: 0.8 });
  const shoeMat = new THREE.MeshPhysicalMaterial({
    color: 0xf5f5f3,
    roughness: 0.3,
    metalness: 0.06,
    clearcoat: 0.45,
    clearcoatRoughness: 0.24,
  });
  const gloveMat = new THREE.MeshStandardMaterial({ color: 0x182230, roughness: 0.8 });
  const bottleMat = new THREE.MeshStandardMaterial({ color: 0x262c36, roughness: 0.42, metalness: 0.08 });
  const visorMat = new THREE.MeshPhysicalMaterial({
    color: 0x182638,
    metalness: 0.86,
    roughness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    side: THREE.DoubleSide,
  });
  const tailLightMat = new THREE.MeshBasicMaterial({ color: 0xf05423 });

  // Clean Soft Ground Contact Shadow (no arcade glow ring — lets real sun shadow shine!)
  const contactShadowTex = createContactShadowTexture();
  const shadowMat = new THREE.MeshBasicMaterial({
    map: contactShadowTex,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const contactShadow = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 1.98), shadowMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.set(0, 0.014, 0.02);
  root.add(contactShadow);

  // Key pro road bike geometry nodes (+Z forward, +Y up, +X rider LEFT, -X rider RIGHT)
  const rearAxle = new THREE.Vector3(0, 0.34, -0.52);
  const frontAxle = new THREE.Vector3(0, 0.34, 0.54);
  const bbPos = new THREE.Vector3(0, 0.305, -0.05);
  const seatCluster = new THREE.Vector3(0, 0.805, -0.22);
  const saddlePos = new THREE.Vector3(0, 0.945, -0.26);
  const headTop = new THREE.Vector3(0, 0.845, 0.375);
  const headBottom = new THREE.Vector3(0, 0.685, 0.415);
  const barCenter = new THREE.Vector3(0, 0.895, 0.475);

  // Deep-Section 50mm Aero Wheels
  const rearWheel = createAeroWheel(tireMat, carbonRimMat, darkMetalMat, spokeMat, rotorMat, true);
  rearWheel.position.copy(rearAxle);
  swayGroup.add(rearWheel);

  const frontWheel = createAeroWheel(tireMat, carbonRimMat, darkMetalMat, spokeMat, rotorMat, false);
  frontWheel.position.copy(frontAxle);
  swayGroup.add(frontWheel);

  // Sculpted Aero Carbon Frame (laterally flattened aero tubes for crisp profile!)
  swayGroup.add(makeTube(bbPos, seatCluster, 0.022, carbonFrameMat, 0.027, 0.78));
  swayGroup.add(makeTube(bbPos, headBottom, 0.028, carbonFrameMat, 0.032, 0.76));
  swayGroup.add(makeTube(seatCluster, headTop, 0.019, carbonFrameMat, 0.022, 0.85));
  swayGroup.add(makeTube(headBottom, headTop, 0.024, carbonFrameMat, 0.026, 0.88));

  // Crisp accent color strips along seat tube & inner fork (matching mockup's pro carbon paint!)
  swayGroup.add(
    makeTube(
      new THREE.Vector3(0, 0.45, -0.10),
      new THREE.Vector3(0, 0.66, -0.172),
      0.024,
      frameAccentMat,
      0.025,
      0.82,
    ),
  );

  // Twin rear chainstays & dropped aero seatstays
  const rearLeft = new THREE.Vector3(0.062, 0.34, -0.52);
  const rearRight = new THREE.Vector3(-0.062, 0.34, -0.52);
  const bbLeft = new THREE.Vector3(0.038, 0.305, -0.05);
  const bbRight = new THREE.Vector3(-0.038, 0.305, -0.05);
  const stayJoin = new THREE.Vector3(0, 0.70, -0.185);
  swayGroup.add(makeTube(rearLeft, bbLeft, 0.012, carbonFrameMat, 0.017));
  swayGroup.add(makeTube(rearRight, bbRight, 0.012, carbonFrameMat, 0.017));
  swayGroup.add(makeTube(rearLeft, stayJoin, 0.0085, carbonFrameMat, 0.011));
  swayGroup.add(makeTube(rearRight, stayJoin, 0.0085, carbonFrameMat, 0.011));

  // Subtle accent trim on upper seatstays
  swayGroup.add(
    makeTube(
      new THREE.Vector3(0.034, 0.50, -0.37),
      new THREE.Vector3(0.012, 0.63, -0.25),
      0.0095,
      frameAccentMat,
    ),
  );
  swayGroup.add(
    makeTube(
      new THREE.Vector3(-0.034, 0.50, -0.37),
      new THREE.Vector3(-0.012, 0.63, -0.25),
      0.0095,
      frameAccentMat,
    ),
  );

  // Chain & Rear Derailleur Cage (rider RIGHT = -X)
  swayGroup.add(
    makeTube(
      new THREE.Vector3(-0.048, 0.395, -0.05),
      new THREE.Vector3(-0.044, 0.388, -0.52),
      0.0038,
      spokeMat,
    ),
  );
  swayGroup.add(
    makeTube(
      new THREE.Vector3(-0.048, 0.222, -0.05),
      new THREE.Vector3(-0.046, 0.272, -0.515),
      0.0038,
      spokeMat,
    ),
  );
  const rearDerailleur = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.075, 0.034), darkMetalMat);
  rearDerailleur.position.set(-0.055, 0.285, -0.515);
  swayGroup.add(rearDerailleur);

  // Front & Rear Disc Calipers (rider LEFT = +X)
  const rearCaliper = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.042, 0.054), darkMetalMat);
  rearCaliper.position.set(0.048, 0.39, -0.455);
  const frontCaliper = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.044, 0.052), darkMetalMat);
  frontCaliper.position.set(0.046, 0.395, 0.485);
  swayGroup.add(rearCaliper, frontCaliper);

  // Twin front aero fork blades
  const forkLeft = new THREE.Vector3(0.052, 0.34, 0.54);
  const forkRight = new THREE.Vector3(-0.052, 0.34, 0.54);
  const crownLeft = new THREE.Vector3(0.024, 0.68, 0.415);
  const crownRight = new THREE.Vector3(-0.024, 0.68, 0.415);
  swayGroup.add(makeTube(forkLeft, crownLeft, 0.011, carbonFrameMat, 0.018, 0.72));
  swayGroup.add(makeTube(forkRight, crownRight, 0.011, carbonFrameMat, 0.018, 0.72));

  // Aero D-shaped seatpost & integrated cockpit stem
  swayGroup.add(makeTube(seatCluster, saddlePos, 0.015, darkMetalMat, 0.016, 0.72));
  swayGroup.add(makeTube(headTop, barCenter, 0.017, darkMetalMat, 0.018, 0.9));

  // Bidon water bottle & cage on downtube
  const downBottle = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.033, 0.185, 14), bottleMat);
  downBottle.position.set(0, 0.495, 0.145);
  downBottle.rotation.x = 0.74;
  const bottleCap = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.032, 0.032, 12), frameAccentMat);
  bottleCap.position.set(0, 0.57, 0.215);
  bottleCap.rotation.x = 0.74;
  swayGroup.add(downBottle, bottleCap);

  // Sculpted Pro Carbon Racing Saddle
  const saddle = new THREE.Mesh(new THREE.CapsuleGeometry(0.044, 0.175, 6, 12), darkMetalMat);
  saddle.rotation.x = Math.PI / 2;
  saddle.scale.set(1.32, 1, 0.38);
  saddle.position.copy(saddlePos);
  swayGroup.add(saddle);

  // Compact Drop Handlebars + Bar Tape + STI Brake Hoods & Levers
  const barTopLeft = new THREE.Vector3(0.195, 0.895, 0.475);
  const barTopRight = new THREE.Vector3(-0.195, 0.895, 0.475);
  const hoodLeft = new THREE.Vector3(0.20, 0.925, 0.575);
  const hoodRight = new THREE.Vector3(-0.20, 0.925, 0.575);
  swayGroup.add(makeTube(barTopLeft, barTopRight, 0.014, barTapeMat));

  for (const side of [1, -1]) {
    const dropCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.195, 0.895, 0.475),
      new THREE.Vector3(side * 0.20, 0.895, 0.565),
      new THREE.Vector3(side * 0.20, 0.82, 0.59),
      new THREE.Vector3(side * 0.20, 0.76, 0.515),
      new THREE.Vector3(side * 0.20, 0.76, 0.445),
    ]);
    const dropMesh = new THREE.Mesh(
      new THREE.TubeGeometry(dropCurve, 16, 0.0135, 8, false),
      barTapeMat,
    );
    dropMesh.castShadow = true;
    swayGroup.add(dropMesh);

    const hoodHorn = new THREE.Mesh(new THREE.CapsuleGeometry(0.017, 0.058, 6, 10), darkMetalMat);
    hoodHorn.position.set(side * 0.20, 0.945, 0.585);
    hoodHorn.rotation.x = 0.26;
    swayGroup.add(hoodHorn);

    // Brake lever blade hanging cleanly in front of drop curve
    const brakeLever = new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.088, 0.012), darkMetalMat);
    brakeLever.position.set(side * 0.20, 0.865, 0.612);
    brakeLever.rotation.x = 0.14;
    swayGroup.add(brakeLever);
  }

  // Crankset + 52/36T Spider Chainrings + Pedals
  const crankGroup = new THREE.Group();
  crankGroup.position.copy(bbPos);
  swayGroup.add(crankGroup);

  const chainring = new THREE.Mesh(new THREE.CylinderGeometry(0.106, 0.106, 0.01, 28), darkMetalMat);
  chainring.rotation.z = Math.PI / 2;
  chainring.position.x = -0.048;
  crankGroup.add(chainring);

  const innerRing = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.072, 0.013, 22), rotorMat);
  innerRing.rotation.z = Math.PI / 2;
  innerRing.position.x = -0.042;
  crankGroup.add(innerRing);

  const crankLen = 0.172;
  const rightCrankMesh = makeTube(
    new THREE.Vector3(-0.078, 0, 0),
    new THREE.Vector3(-0.078, 0, crankLen),
    0.012,
    darkMetalMat,
    0.015,
    0.65,
  );
  const leftCrankMesh = makeTube(
    new THREE.Vector3(0.078, 0, 0),
    new THREE.Vector3(0.078, 0, -crankLen),
    0.012,
    darkMetalMat,
    0.015,
    0.65,
  );
  crankGroup.add(rightCrankMesh, leftCrankMesh);

  // Subtle Rear Aero Tail Light
  const tailLight = new THREE.Mesh(new THREE.CapsuleGeometry(0.009, 0.036, 4, 8), tailLightMat);
  tailLight.position.set(0, 0.865, -0.252);
  swayGroup.add(tailLight);

  // Night Headlight
  const headLight = new THREE.SpotLight(0xfff4e0, 0, 56, Math.PI / 4.6, 0.55, 1.2);
  headLight.position.set(0, 0.90, 0.54);
  headLight.target.position.set(0, 0.0, 18);
  swayGroup.add(headLight);
  swayGroup.add(headLight.target);

  // --- SCULPTED ANATOMICAL CYCLIST BODY ---
  const riderGroup = new THREE.Group();
  swayGroup.add(riderGroup);

  // Sculpted Hips & Glutes (realistic cycling bib-short silhouette from rear 3/4 view)
  const pelvisGroup = new THREE.Group();
  const pelvisCore = new THREE.Mesh(new THREE.CapsuleGeometry(0.114, 0.105, 10, 18), shortsMat);
  pelvisCore.rotation.z = Math.PI / 2;
  pelvisCore.scale.set(1.0, 1.08, 0.92);
  pelvisCore.castShadow = true;
  pelvisGroup.add(pelvisCore);

  // Left & Right sculpted glute contour spheres
  const gluteGeo = new THREE.SphereGeometry(0.098, 14, 12);
  const gluteL = new THREE.Mesh(gluteGeo, shortsMat);
  gluteL.position.set(0.068, -0.01, -0.048);
  gluteL.scale.set(0.95, 1.05, 0.92);
  gluteL.castShadow = true;
  const gluteR = gluteL.clone();
  gluteR.position.x = -0.068;
  pelvisGroup.add(gluteL, gluteR);
  riderGroup.add(pelvisGroup);

  // Sculpted Athletic V-Tapered Torso (LatheGeometry with natural waist-to-lats taper!)
  const torsoGroup = new THREE.Group();
  const torsoProfile: Array<[number, number]> = [
    [0.118, -0.24], // hip hem
    [0.126, -0.15], // slim athletic waist
    [0.144, -0.03], // mid ribcage / lats
    [0.168, 0.10],  // broad chest / upper back
    [0.162, 0.20],  // trapezius / shoulder yoke
    [0.095, 0.245], // collar base
  ];
  const torsoGeo = createSculptedLimbGeometry(torsoProfile, 22);
  const torsoCore = new THREE.Mesh(torsoGeo, jerseyMat);
  torsoCore.scale.set(1.12, 1.0, 0.74);
  torsoCore.castShadow = true;
  torsoCore.receiveShadow = true;
  torsoGroup.add(torsoCore);

  // Rounded Shoulder Deltoids + Upper Back Yoke
  const shoulderBar = new THREE.Mesh(new THREE.CapsuleGeometry(0.084, 0.23, 10, 16), sleeveMat);
  shoulderBar.rotation.z = Math.PI / 2;
  shoulderBar.position.set(0, 0.188, 0.008);
  shoulderBar.scale.set(1.0, 0.96, 0.86);
  shoulderBar.castShadow = true;
  torsoGroup.add(shoulderBar);

  // Subtle Jersey Collar
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.08, 0.042, 16), shortsMat);
  collar.position.set(0, 0.245, 0.01);
  torsoGroup.add(collar);

  riderGroup.add(torsoGroup);

  // Head + Cropped Hair + Multi-Vent Sculpted Pro Aero Helmet + Mirrored Shades
  const headGroup = new THREE.Group();
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.056, 0.105, 14), skinMat);
  neck.position.set(0, -0.032, -0.012);
  neck.castShadow = true;
  headGroup.add(neck);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.098, 18, 16), skinMat);
  head.position.set(0, 0.062, 0.012);
  head.scale.set(0.92, 1.06, 1.02);
  head.castShadow = true;
  headGroup.add(head);

  // Subtle ears (clearly visible from 3/4 rear chase camera!)
  const earGeo = new THREE.SphereGeometry(0.022, 8, 8);
  const earL = new THREE.Mesh(earGeo, skinMat);
  earL.position.set(0.088, 0.058, 0.005);
  earL.scale.set(0.45, 1.15, 0.85);
  const earR = earL.clone();
  earR.position.x = -0.088;
  headGroup.add(earL, earR);

  // Short dark hair back covering nape below helmet rim
  const hairBack = new THREE.Mesh(
    new THREE.SphereGeometry(0.101, 16, 12, 0, Math.PI * 2, Math.PI * 0.25, Math.PI * 0.42),
    hairMat,
  );
  hairBack.position.set(0, 0.066, -0.006);
  hairBack.scale.set(0.94, 1.0, 1.02);
  headGroup.add(hairBack);

  // Dark inner EPS helmet liner & occipital retention cradle
  const helmetCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.114, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.56),
    helmetCoreMat,
  );
  helmetCore.position.set(0, 0.076, -0.008);
  helmetCore.scale.set(0.99, 0.93, 1.24);
  headGroup.add(helmetCore);

  const retentionDial = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.016, 10), helmetCoreMat);
  retentionDial.rotation.x = Math.PI / 2;
  retentionDial.position.set(0, 0.048, -0.105);
  headGroup.add(retentionDial);

  // Outer Glossy Sculpted Aero Helmet Shell + 3 Raised Aero Vent Ribs (like mockup!)
  const helmetShell = new THREE.Mesh(
    new THREE.SphereGeometry(0.121, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.50),
    helmetShellMat,
  );
  helmetShell.position.set(0, 0.086, -0.012);
  helmetShell.scale.set(0.97, 0.89, 1.28);
  helmetShell.castShadow = true;
  headGroup.add(helmetShell);

  // Dark aero vent slots carved across helmet crown
  for (const vx of [-0.044, 0, 0.044]) {
    const ventSlot = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.022, 0.215), helmetCoreMat);
    ventSlot.position.set(vx, 0.168 - Math.abs(vx) * 0.35, -0.012);
    ventSlot.rotation.x = -0.06;
    headGroup.add(ventSlot);
  }

  // Wraparound Mirrored Cycling Sunglasses
  const visor = new THREE.Mesh(
    new THREE.CylinderGeometry(0.104, 0.104, 0.044, 18, 1, true, -0.88, 1.76),
    visorMat,
  );
  visor.position.set(0, 0.068, 0.018);
  headGroup.add(visor);
  riderGroup.add(headGroup);

  // Sculpted Anatomical Limbs (LatheGeometry with quad/calf/bicep contours!)
  const thighGeo = createSculptedLimbGeometry(
    [
      [0.047, -0.50], // above knee
      [0.056, -0.32], // lower quad
      [0.068, -0.05], // muscular mid-quad / hamstring
      [0.072, 0.26],  // upper thigh
      [0.066, 0.50],  // hip socket
    ],
    14,
  );
  const shinGeo = createSculptedLimbGeometry(
    [
      [0.033, -0.50], // slim ankle top
      [0.038, -0.18], // lower calf taper
      [0.052, 0.14],  // sculpted gastrocnemius calf muscle
      [0.048, 0.38],  // below knee
      [0.045, 0.50],  // knee joint
    ],
    14,
  );
  const sockGeo = createSculptedLimbGeometry(
    [
      [0.032, -0.50],
      [0.033, 0.0],
      [0.038, 0.50],
    ],
    12,
  );
  const upperArmGeo = createSculptedLimbGeometry(
    [
      [0.034, -0.50], // elbow
      [0.042, -0.10], // mid bicep/tricep
      [0.048, 0.25],  // upper arm
      [0.045, 0.50],  // deltoid cap
    ],
    12,
  );
  const forearmGeo = createSculptedLimbGeometry(
    [
      [0.025, -0.50], // wrist
      [0.030, -0.05], // mid forearm
      [0.038, 0.32],  // brachioradialis bulge
      [0.034, 0.50],  // elbow
    ],
    12,
  );

  const jointSphereGeo = new THREE.SphereGeometry(0.046, 12, 10);
  const gripperGeo = new THREE.TorusGeometry(0.052, 0.008, 8, 16);
  const elbowSphereGeo = new THREE.SphereGeometry(0.033, 10, 10);
  const handSphereGeo = new THREE.SphereGeometry(0.033, 10, 10);

  const leftThigh = new THREE.Mesh(thighGeo, shortsMat);
  const rightThigh = new THREE.Mesh(thighGeo, shortsMat);
  const leftGripper = new THREE.Mesh(gripperGeo, gripperMat);
  const rightGripper = new THREE.Mesh(gripperGeo, gripperMat);
  leftGripper.rotation.x = Math.PI / 2;
  rightGripper.rotation.x = Math.PI / 2;
  const leftKnee = new THREE.Mesh(jointSphereGeo, skinMat);
  const rightKnee = new THREE.Mesh(jointSphereGeo, skinMat);
  const leftShin = new THREE.Mesh(shinGeo, skinMat);
  const rightShin = new THREE.Mesh(shinGeo, skinMat);
  const leftSock = new THREE.Mesh(sockGeo, sockMat);
  const rightSock = new THREE.Mesh(sockGeo, sockMat);

  const leftUpperArm = new THREE.Mesh(upperArmGeo, sleeveMat);
  const rightUpperArm = new THREE.Mesh(upperArmGeo, sleeveMat);
  const leftElbowJoint = new THREE.Mesh(elbowSphereGeo, skinMat);
  const rightElbowJoint = new THREE.Mesh(elbowSphereGeo, skinMat);
  const leftForearm = new THREE.Mesh(forearmGeo, skinMat);
  const rightForearm = new THREE.Mesh(forearmGeo, skinMat);
  const leftHand = new THREE.Mesh(handSphereGeo, gloveMat);
  const rightHand = new THREE.Mesh(handSphereGeo, gloveMat);

  const makeShoe = () => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 0.13, 8, 12), shoeMat);
    body.rotation.x = Math.PI / 2;
    body.scale.set(1.04, 0.82, 1.0);
    body.castShadow = true;
    const heelCup = new THREE.Mesh(new THREE.SphereGeometry(0.036, 10, 10), shoeMat);
    heelCup.position.set(0, 0.005, -0.068);
    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.016, 0.195), darkMetalMat);
    sole.position.set(0, -0.025, 0.005);
    const boaDial = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.008, 8), darkMetalMat);
    boaDial.rotation.z = Math.PI / 2;
    boaDial.position.set(0.036, 0.01, 0.01);
    g.add(body, heelCup, sole, boaDial);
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
    m.receiveShadow = true;
    riderGroup.add(m);
  });
  riderGroup.add(leftGripper, rightGripper, leftShoe, rightShoe);

  // Animation runtime state
  let crankAngle = 0;
  let wheelAngle = 0;
  let standingBlend = 0;
  let smoothSway = 0;

  const thighLen = 0.435;
  const shinLen = 0.425;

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
    const { dtSec, cadenceRpm, speedKmh, powerW, ftp, gradePct, isNight } = params;

    // 1. Advance crank & wheel angles smoothly
    const rpm = Math.max(0, cadenceRpm);
    crankAngle = (crankAngle + (rpm / 60) * Math.PI * 2 * dtSec) % (Math.PI * 2);
    const speedMs = Math.max(0, speedKmh / 3.6);
    wheelAngle = (wheelAngle + (speedMs / 0.34) * dtSec) % (Math.PI * 2);

    crankGroup.rotation.x = crankAngle;
    rearWheel.rotation.x = wheelAngle;
    frontWheel.rotation.x = wheelAngle;

    // 2. Smooth exponential transition between seated & standing climb
    const wantStanding = shouldRideOutOfSaddle(gradePct, powerW, ftp, rpm) ? 1 : 0;
    standingBlend += (wantStanding - standingBlend) * (1 - Math.exp(-4.2 * dtSec));

    // Subtle realistic seated micro-rock + fuller out-of-saddle climbing rock
    const cadenceRock = rpm > 10 ? Math.sin(crankAngle) * (0.012 + standingBlend * 0.075) : 0;
    smoothSway += (cadenceRock - smoothSway) * (1 - Math.exp(-12 * dtSec));
    swayGroup.rotation.z = smoothSway;

    // Pelvis position
    const hipY = 1.005 + standingBlend * 0.165 + Math.abs(Math.sin(crankAngle)) * standingBlend * 0.022;
    const hipZ = -0.245 + standingBlend * 0.145;
    pelvisGroup.position.set(0, hipY, hipZ);

    // Torso leans forward aerodynamically toward brake hoods
    const torsoLean = 0.87 - standingBlend * 0.16;
    const torsoCenterY = hipY + Math.cos(torsoLean) * 0.27;
    const torsoCenterZ = hipZ + Math.sin(torsoLean) * 0.27;
    torsoGroup.position.set(0, torsoCenterY, torsoCenterZ);
    torsoGroup.rotation.x = torsoLean;
    // Slight natural shoulder counter-roll with pedaling
    torsoGroup.rotation.z = -smoothSway * 0.35;

    // Head looks smoothly forward down the mountain road
    const shoulderY = hipY + Math.cos(torsoLean) * 0.47;
    const shoulderZ = hipZ + Math.sin(torsoLean) * 0.47;
    headGroup.position.set(0, shoulderY + 0.056, shoulderZ + 0.068);
    headGroup.rotation.x = 0.15;

    // 2-Bone Bent Arms gripping brake hoods
    vShoulderL.set(0.172, shoulderY, shoulderZ);
    vShoulderR.set(-0.172, shoulderY, shoulderZ);
    vElbowL.set(
      (vShoulderL.x + hoodLeft.x) * 0.5 + 0.04,
      (vShoulderL.y + hoodLeft.y) * 0.5 - 0.095,
      (vShoulderL.z + hoodLeft.z) * 0.5 - 0.025,
    );
    vElbowR.set(
      (vShoulderR.x + hoodRight.x) * 0.5 - 0.04,
      (vShoulderR.y + hoodRight.y) * 0.5 - 0.095,
      (vShoulderR.z + hoodRight.z) * 0.5 - 0.025,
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
    vHipR.set(-0.098, hipY - 0.02, hipZ);
    vKneeR.set(-0.104, ikR.knee.y, ikR.knee.x);
    vAnkleR.set(-0.094, ikR.footClamped.y, ikR.footClamped.x);
    vSockMidR.lerpVectors(vKneeR, vAnkleR, 0.60);
    positionLimb(rightThigh, vHipR, vKneeR);
    rightGripper.position.lerpVectors(vHipR, vKneeR, 0.88);
    rightGripper.quaternion.copy(rightThigh.quaternion);
    rightKnee.position.copy(vKneeR);
    positionLimb(rightShin, vKneeR, vSockMidR);
    positionLimb(rightSock, vSockMidR, vAnkleR);
    rightShoe.position.set(-0.094, rightPedalY + 0.028, rightPedalZ + 0.032);
    rightShoe.rotation.x = Math.sin(crankAngle) * 0.14;

    // Rider LEFT leg (+X)
    vHipL.set(0.098, hipY - 0.02, hipZ);
    vKneeL.set(0.104, ikL.knee.y, ikL.knee.x);
    vAnkleL.set(0.094, ikL.footClamped.y, ikL.footClamped.x);
    vSockMidL.lerpVectors(vKneeL, vAnkleL, 0.60);
    positionLimb(leftThigh, vHipL, vKneeL);
    leftGripper.position.lerpVectors(vHipL, vKneeL, 0.88);
    leftGripper.quaternion.copy(leftThigh.quaternion);
    leftKnee.position.copy(vKneeL);
    positionLimb(leftShin, vKneeL, vSockMidL);
    positionLimb(leftSock, vSockMidL, vAnkleL);
    leftShoe.position.set(0.094, leftPedalY + 0.028, leftPedalZ + 0.032);
    leftShoe.rotation.x = Math.sin(crankAngle + Math.PI) * 0.14;

    // 4. Night Headlight
    headLight.intensity = isNight ? 24 : 0;
  };

  const setColors = (jerseyHex: string, bikeHex: string) => {
    const col = new THREE.Color(jerseyHex || '#f05423');
    const nextTex = createJerseyTexture(jerseyHex || '#f05423');
    jerseyMat.map = nextTex;
    jerseyMat.needsUpdate = true;
    jerseyTex.dispose();
    jerseyTex = nextTex;

    sleeveMat.color.copy(col).lerp(new THREE.Color('#ffffff'), 0.12);
    helmetShellMat.color.copy(col);
    frameAccentMat.color.copy(col);
    carbonFrameMat.color.set(bikeHex === '#e2e8f0' ? '#1c2026' : bikeHex || '#1c2026');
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
      barTapeMat,
      tireMat,
      carbonRimMat,
      spokeMat,
      rotorMat,
      jerseyMat,
      sleeveMat,
      shortsMat,
      gripperMat,
      skinMat,
      hairMat,
      helmetShellMat,
      helmetCoreMat,
      sockMat,
      shoeMat,
      gloveMat,
      bottleMat,
      visorMat,
      tailLightMat,
      shadowMat,
    ].forEach((m) => m.dispose());
  };

  return { root, update, setColors, dispose };
}
