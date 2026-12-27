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
  radius: number,
  material: THREE.Material,
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(to, from);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(radius, radius, len, 10);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(from).add(to).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  mesh.castShadow = true;
  return mesh;
}

function positionLimb(
  mesh: THREE.Mesh,
  start: THREE.Vector3,
  end: THREE.Vector3,
): void {
  const dir = new THREE.Vector3().subVectors(end, start);
  const len = Math.max(0.01, dir.length());
  mesh.position.copy(start).add(end).multiplyScalar(0.5);
  mesh.scale.set(1, len, 1);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.divideScalar(len));
}

function createWheel(tireMat: THREE.Material, rimMat: THREE.Material, spokeMat: THREE.Material): THREE.Group {
  const wheel = new THREE.Group();
  const tire = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.026, 10, 28), tireMat);
  tire.rotation.y = Math.PI / 2;
  tire.castShadow = true;
  wheel.add(tire);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.305, 0.014, 8, 24), rimMat);
  rim.rotation.y = Math.PI / 2;
  wheel.add(rim);

  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.09, 10), rimMat);
  hub.rotation.z = Math.PI / 2;
  wheel.add(hub);

  // 6 spokes so wheel spin is unmistakably visible
  const spokeGeo = new THREE.CylinderGeometry(0.004, 0.004, 0.60, 5);
  for (let i = 0; i < 6; i++) {
    const spoke = new THREE.Mesh(spokeGeo, spokeMat);
    spoke.rotation.x = (i * Math.PI) / 6;
    wheel.add(spoke);
  }
  return wheel;
}

/**
 * Procedural 3D Road Bike + Articulated Cyclist Rig facing +Z local forward, +Y up.
 * Features accurate 2-bone IK legs synced to RPM, spinning wheels synced to km/h,
 * automatic out-of-saddle climbing sway, power zone ground halo, and night headlight.
 */
export function createCyclistRig3D(initialJerseyHex = '#06b6d4', initialBikeHex = '#e2e8f0'): CyclistRig3D {
  const root = new THREE.Group();
  const swayGroup = new THREE.Group();
  root.add(swayGroup);

  // Materials
  const frameMat = new THREE.MeshStandardMaterial({ color: initialBikeHex, roughness: 0.3, metalness: 0.65 });
  const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.7 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.9 });
  const spokeMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.4, metalness: 0.8 });
  const jerseyMat = new THREE.MeshStandardMaterial({ color: initialJerseyHex, roughness: 0.55 });
  const shortsMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.7 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xd9a07e, roughness: 0.65 });
  const helmetMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.25, metalness: 0.2 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0x22d3ee, roughness: 0.4 });
  const haloMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.35,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  // Key bike geometry nodes (local coordinates: +Z forward, +Y up, +X right)
  const rearAxle = new THREE.Vector3(0, 0.34, -0.52);
  const frontAxle = new THREE.Vector3(0, 0.34, 0.54);
  const bbPos = new THREE.Vector3(0, 0.31, -0.05);
  const seatCluster = new THREE.Vector3(0, 0.82, -0.22);
  const saddlePos = new THREE.Vector3(0, 0.95, -0.26);
  const headTop = new THREE.Vector3(0, 0.85, 0.37);
  const headBottom = new THREE.Vector3(0, 0.69, 0.41);
  const barCenter = new THREE.Vector3(0, 0.90, 0.45);

  // Wheels
  const rearWheel = createWheel(tireMat, darkMetalMat, spokeMat);
  rearWheel.position.copy(rearAxle);
  swayGroup.add(rearWheel);

  const frontWheel = createWheel(tireMat, darkMetalMat, spokeMat);
  frontWheel.position.copy(frontAxle);
  swayGroup.add(frontWheel);

  // Road Bike Frame Tubes
  swayGroup.add(makeTube(bbPos, seatCluster, 0.022, frameMat)); // seat tube
  swayGroup.add(makeTube(bbPos, headBottom, 0.025, frameMat)); // down tube
  swayGroup.add(makeTube(seatCluster, headTop, 0.020, frameMat)); // top tube
  swayGroup.add(makeTube(headBottom, headTop, 0.022, frameMat)); // head tube
  swayGroup.add(makeTube(rearAxle, bbPos, 0.015, frameMat)); // chainstay
  swayGroup.add(makeTube(rearAxle, seatCluster, 0.013, frameMat)); // seatstay
  swayGroup.add(makeTube(frontAxle, headBottom, 0.018, frameMat)); // fork
  swayGroup.add(makeTube(seatCluster, saddlePos, 0.015, darkMetalMat)); // seatpost
  swayGroup.add(makeTube(headTop, barCenter, 0.016, darkMetalMat)); // stem

  // Saddle
  const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.04, 0.26), darkMetalMat);
  saddle.position.copy(saddlePos);
  swayGroup.add(saddle);

  // Drop Handlebar
  const barLeft = new THREE.Vector3(-0.21, 0.90, 0.46);
  const barRight = new THREE.Vector3(0.21, 0.90, 0.46);
  const hoodLeft = new THREE.Vector3(-0.21, 0.92, 0.56);
  const hoodRight = new THREE.Vector3(0.21, 0.92, 0.56);
  swayGroup.add(makeTube(barLeft, barRight, 0.014, darkMetalMat));
  swayGroup.add(makeTube(barLeft, hoodLeft, 0.015, darkMetalMat));
  swayGroup.add(makeTube(barRight, hoodRight, 0.015, darkMetalMat));

  // Crankset + Pedals
  const crankGroup = new THREE.Group();
  crankGroup.position.copy(bbPos);
  swayGroup.add(crankGroup);

  const chainring = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.015, 20), darkMetalMat);
  chainring.rotation.z = Math.PI / 2;
  chainring.position.x = 0.045;
  crankGroup.add(chainring);

  const crankLen = 0.172;
  const rightCrankMesh = makeTube(
    new THREE.Vector3(0.075, 0, 0),
    new THREE.Vector3(0.075, 0, crankLen),
    0.012,
    darkMetalMat,
  );
  const leftCrankMesh = makeTube(
    new THREE.Vector3(-0.075, 0, 0),
    new THREE.Vector3(-0.075, 0, -crankLen),
    0.012,
    darkMetalMat,
  );
  crankGroup.add(rightCrankMesh, leftCrankMesh);

  // Tail Light (bright red beacon visible from chase cam)
  const tailLight = new THREE.Mesh(
    new THREE.BoxGeometry(0.035, 0.07, 0.025),
    new THREE.MeshBasicMaterial({ color: 0xff2a4b }),
  );
  tailLight.position.set(0, 0.87, -0.27);
  swayGroup.add(tailLight);

  // Power Zone Ground Halo Ring
  const halo = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.68, 32), haloMat);
  halo.rotation.x = -Math.PI / 2;
  halo.position.set(0, 0.03, 0);
  root.add(halo);

  // Night Headlight (SpotLight + visible beam cone)
  const headLight = new THREE.SpotLight(0xe0f2fe, 0, 42, Math.PI / 5, 0.55, 1.2);
  headLight.position.set(0, 0.90, 0.52);
  headLight.target.position.set(0, 0.0, 14);
  swayGroup.add(headLight);
  swayGroup.add(headLight.target);

  // --- ARTICULATED CYCLIST BODY ---
  const riderGroup = new THREE.Group();
  swayGroup.add(riderGroup);

  const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.14, 0.21), shortsMat);
  pelvis.castShadow = true;
  riderGroup.add(pelvis);

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.48, 0.21), jerseyMat);
  torso.castShadow = true;
  riderGroup.add(torso);

  // Accent stripe on cyclist back (changes color slightly or crisp white stripe for visual polish)
  const backStripe = new THREE.Mesh(
    new THREE.BoxGeometry(0.09, 0.44, 0.02),
    new THREE.MeshBasicMaterial({ color: 0xffffff }),
  );
  backStripe.position.set(0, 0, -0.105);
  torso.add(backStripe);

  // Head + Aero Helmet + Sunglasses
  const headGroup = new THREE.Group();
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.09, 10), skinMat);
  neck.position.set(0, -0.04, 0);
  headGroup.add(neck);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 14, 12), skinMat);
  head.position.set(0, 0.06, 0);
  head.castShadow = true;
  headGroup.add(head);

  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.122, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), helmetMat);
  helmet.position.set(0, 0.075, -0.01);
  helmet.scale.set(0.95, 0.92, 1.22);
  helmet.castShadow = true;
  headGroup.add(helmet);

  const visor = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, 0.045, 0.06),
    new THREE.MeshStandardMaterial({ color: 0x0ea5e9, metalness: 0.85, roughness: 0.15 }),
  );
  visor.position.set(0, 0.06, 0.09);
  headGroup.add(visor);
  riderGroup.add(headGroup);

  // Unit-length limb cylinders scaled dynamically each frame by IK
  const unitCyl = new THREE.CylinderGeometry(0.055, 0.044, 1, 10);
  const unitCalfCyl = new THREE.CylinderGeometry(0.043, 0.032, 1, 10);
  const unitArmCyl = new THREE.CylinderGeometry(0.038, 0.030, 1, 10);

  const leftThigh = new THREE.Mesh(unitCyl, shortsMat);
  const rightThigh = new THREE.Mesh(unitCyl, shortsMat);
  const leftShin = new THREE.Mesh(unitCalfCyl, skinMat);
  const rightShin = new THREE.Mesh(unitCalfCyl, skinMat);
  const leftArm = new THREE.Mesh(unitArmCyl, jerseyMat);
  const rightArm = new THREE.Mesh(unitArmCyl, jerseyMat);
  const leftShoe = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.19), shoeMat);
  const rightShoe = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.19), shoeMat);

  [leftThigh, rightThigh, leftShin, rightShin, leftArm, rightArm, leftShoe, rightShoe].forEach((m) => {
    m.castShadow = true;
    riderGroup.add(m);
  });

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
  const vFootL = new THREE.Vector3();
  const vFootR = new THREE.Vector3();
  const vShoulderL = new THREE.Vector3();
  const vShoulderR = new THREE.Vector3();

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

    // 1. Advance crank & wheel angles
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

    // Bike & rider subtle standing climb sway synchronized with pedal stroke
    const swayRad = standingBlend * Math.sin(crankAngle) * 0.10;
    swayGroup.rotation.z = swayRad;

    // Pelvis position (rises +0.16m & moves forward +0.15m when standing out of saddle)
    const hipY = 1.01 + standingBlend * 0.16 + Math.abs(Math.sin(crankAngle)) * standingBlend * 0.025;
    const hipZ = -0.24 + standingBlend * 0.15;
    pelvis.position.set(0, hipY, hipZ);

    // Torso leans forward toward handlebars (more aero seated, slightly taller standing)
    const torsoLean = 0.88 - standingBlend * 0.18;
    const torsoCenterY = hipY + Math.cos(torsoLean) * 0.27;
    const torsoCenterZ = hipZ + Math.sin(torsoLean) * 0.27;
    torso.position.set(0, torsoCenterY, torsoCenterZ);
    torso.rotation.x = torsoLean;

    // Head looks ahead down the road
    const shoulderY = hipY + Math.cos(torsoLean) * 0.49;
    const shoulderZ = hipZ + Math.sin(torsoLean) * 0.49;
    headGroup.position.set(0, shoulderY + 0.05, shoulderZ + 0.06);
    headGroup.rotation.x = 0.12;

    // Arms connect shoulders to brake hoods
    vShoulderL.set(-0.16, shoulderY, shoulderZ);
    vShoulderR.set(0.16, shoulderY, shoulderZ);
    positionLimb(leftArm, vShoulderL, hoodLeft);
    positionLimb(rightArm, vShoulderR, hoodRight);

    // 3. Exact 2-bone IK for left & right legs!
    // Right pedal rotates around bbPos with angle crankAngle; Left pedal is +PI opposite
    const rightPedalZ = bbPos.z + Math.cos(crankAngle) * crankLen;
    const rightPedalY = bbPos.y - Math.sin(crankAngle) * crankLen;
    const leftPedalZ = bbPos.z + Math.cos(crankAngle + Math.PI) * crankLen;
    const leftPedalY = bbPos.y - Math.sin(crankAngle + Math.PI) * crankLen;

    const ikR = solveCyclistLegIK2D(
      { x: hipZ, y: hipY - 0.02 },
      { x: rightPedalZ, y: rightPedalY + 0.04 },
      thighLen,
      shinLen,
    );
    const ikL = solveCyclistLegIK2D(
      { x: hipZ, y: hipY - 0.02 },
      { x: leftPedalZ, y: leftPedalY + 0.04 },
      thighLen,
      shinLen,
    );

    vHipR.set(0.10, hipY - 0.02, hipZ);
    vKneeR.set(0.105, ikR.knee.y, ikR.knee.x);
    vFootR.set(0.10, ikR.footClamped.y, ikR.footClamped.x);
    positionLimb(rightThigh, vHipR, vKneeR);
    positionLimb(rightShin, vKneeR, vFootR);
    rightShoe.position.set(0.10, rightPedalY + 0.025, rightPedalZ + 0.03);

    vHipL.set(-0.10, hipY - 0.02, hipZ);
    vKneeL.set(-0.105, ikL.knee.y, ikL.knee.x);
    vFootL.set(-0.10, ikL.footClamped.y, ikL.footClamped.x);
    positionLimb(leftThigh, vHipL, vKneeL);
    positionLimb(leftShin, vKneeL, vFootL);
    leftShoe.position.set(-0.10, leftPedalY + 0.025, leftPedalZ + 0.03);

    // 4. Power zone ground halo & night headlight
    haloMat.color.setHex(zoneColorHex);
    haloMat.opacity = powerW > 20 ? 0.28 + Math.min(0.42, (powerW / Math.max(100, ftp)) * 0.25) : 0.14;
    headLight.intensity = isNight ? 18 : 0;
  };

  const setColors = (jerseyHex: string, bikeHex: string) => {
    jerseyMat.color.set(jerseyHex || '#06b6d4');
    frameMat.color.set(bikeHex || '#e2e8f0');
  };

  const dispose = () => {
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });
    [
      frameMat,
      darkMetalMat,
      tireMat,
      spokeMat,
      jerseyMat,
      shortsMat,
      skinMat,
      helmetMat,
      shoeMat,
      haloMat,
    ].forEach((m) => m.dispose());
  };

  return { root, update, setColors, dispose };
}
