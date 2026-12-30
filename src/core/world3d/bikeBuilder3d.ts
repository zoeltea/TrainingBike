import * as T from 'three';
import { equipment } from '../garage/catalog';
import type { textureLease } from './bikeTextures3d';

type Point = [number, number, number];
const tau = Math.PI * 2;

function mesh(parent: T.Object3D, geometry: T.BufferGeometry, material: T.Material, position: Point = [0, 0, 0]) {
  const part = new T.Mesh(geometry, material);
  part.position.set(...position);
  part.castShadow = true;
  part.receiveShadow = true;
  parent.add(part);
  return part;
}

function tube(
  parent: T.Object3D,
  material: T.Material,
  radius: number,
  radialSegs: number,
  scaleX: number,
  ...points: Point[]
) {
  const path = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)));
  const geo = new T.TubeGeometry(path, points.length === 2 ? 2 : 18, radius, radialSegs, false);
  if (scaleX !== 1) geo.scale(scaleX, 1, 1);
  return mesh(parent, geo, material);
}

/**
 * Extruded circular ring or toothed gear cog aligned in the YZ plane (normal along X).
 * Local +Z extrusion runs toward -X (drivetrain outer direction) starting from pos[0].
 */
function gearRing(
  parent: T.Object3D,
  mat: T.Material,
  pos: Point,
  outer: number,
  inner: number,
  teeth = 0,
  depth = 0.0032,
  toothDepth = 0.0032,
) {
  const shape = new T.Shape();
  const count = teeth ? teeth * 4 : 48;
  for (let i = 0; i < count; i++) {
    const angle = (tau * i) / count;
    const r = outer - (teeth && i % 4 < 2 ? toothDepth : 0);
    const x = r * Math.cos(angle);
    const y = r * Math.sin(angle);
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  if (inner > 0.001) {
    const hole = new T.Path();
    hole.absarc(0, 0, inner, 0, tau, true);
    shape.holes.push(hole);
  }
  const part = mesh(parent, new T.ExtrudeGeometry(shape, { depth, bevelEnabled: false }), mat, pos);
  part.rotation.y = -Math.PI / 2;
  return part;
}

/**
 * Sculpted 3D aerodynamic carbon rim via LatheGeometry (24–28mm real rim width!)
 * or full lenticular carbon TT rear disc wheel!
 */
function createSculptedRimGeometry(
  outerR: number,
  innerR: number,
  halfWidth: number,
  isDisc: boolean,
  isSawtooth: boolean,
  radialSegs: number,
): T.BufferGeometry {
  if (isDisc) {
    // Lenticular full carbon TT rear disc wheel (tapered from 26mm hub bulge to 22mm rim edge)
    const profile: T.Vector2[] = [
      new T.Vector2(0.022, -halfWidth * 1.12),
      new T.Vector2(outerR * 0.55, -halfWidth * 1.06),
      new T.Vector2(outerR - 0.012, -halfWidth * 0.92),
      new T.Vector2(outerR, -halfWidth * 0.78),
      new T.Vector2(outerR, halfWidth * 0.78),
      new T.Vector2(outerR - 0.012, halfWidth * 0.92),
      new T.Vector2(outerR * 0.55, halfWidth * 1.06),
      new T.Vector2(0.022, halfWidth * 1.12),
    ];
    const geo = new T.LatheGeometry(profile, radialSegs);
    geo.rotateZ(Math.PI / 2);
    geo.computeVertexNormals();
    return geo;
  }

  // Deep-section or low-profile rounded aero U-shaped carbon rim
  const midR = innerR + (outerR - innerR) * 0.52;
  const profile: T.Vector2[] = [
    new T.Vector2(innerR, 0),
    new T.Vector2(innerR + 0.005, -halfWidth * 0.62),
    new T.Vector2(midR, -halfWidth),
    new T.Vector2(outerR, -halfWidth * 0.88),
    new T.Vector2(outerR, halfWidth * 0.88),
    new T.Vector2(midR, halfWidth),
    new T.Vector2(innerR + 0.005, halfWidth * 0.62),
    new T.Vector2(innerR, 0),
  ];
  const geo = new T.LatheGeometry(profile, radialSegs);
  if (isSawtooth) {
    // Zipp 454 NSW signature sinusoidal Sawtooth inner rim profile (12 waves)
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const pz = pos.getZ(i);
      const rad = Math.hypot(px, pz);
      if (rad < innerR + 0.012 && rad > 0.01) {
        const theta = Math.atan2(pz, px);
        const wave = Math.sin(theta * 12) * 0.0075;
        const scale = (rad + wave) / rad;
        pos.setX(i, px * scale);
        pos.setZ(i, pz * scale);
      }
    }
    pos.needsUpdate = true;
  }
  geo.rotateZ(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Curved arc strip sitting flush on the carbon rim sidewall for crisp rotating brand decals!
 */
function createCurvedRimDecalGeometry(midR: number, bandHeight: number, arcSpanRad: number): T.PlaneGeometry {
  const arcLen = midR * arcSpanRad;
  const geo = new T.PlaneGeometry(arcLen, bandHeight, 16, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const r = midR + y;
    const theta = x / midR;
    pos.setXYZ(i, r * Math.sin(theta), r * Math.cos(theta), 0);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

export interface BuiltBike3D {
  frontWheel: T.Group;
  rearWheel: T.Group;
  crank: T.Group;
  wheelRadiusM: number;
  forkLowers?: T.Group;
  animate?: (crankAngle: number, forkCompressM?: number) => void;
  dispose?: () => void;
}

export function buildBike(
  parent: T.Group,
  kit: ReturnType<typeof equipment>,
  textures: ReturnType<typeof textureLease>,
  frame: T.MeshPhysicalMaterial,
  accent: T.Material,
  lite: boolean,
): BuiltBike3D {
  const { bike, wheel } = kit;
  const mtb = bike.type === 'mtb_xc';
  const tt = bike.type === 'tt_triathlon';
  const gravel = bike.type === 'gravel';
  const aero = bike.type === 'road_aero';
  const onda = bike.id === 'pinarello-dogma-f';
  const segs = lite ? 8 : 16;

  // Authentic wheel radius per bike discipline (tire always touches y=0 cleanly!)
  const wheelRadiusM = mtb ? 0.365 : gravel ? 0.352 : 0.34;
  const axleY = wheelRadiusM;

  // Calibrated metallic PBR materials for high-detail mechanical contrast (RD, cassette, rotor, crank)
  const titaniumSilver = new T.MeshStandardMaterial({
    color: 0xd8e0e8,
    metalness: 0.86,
    roughness: 0.22,
  });
  const gunmetal = new T.MeshStandardMaterial({
    color: 0x3b4554,
    metalness: 0.72,
    roughness: 0.28,
  });
  const carbonRimMat = new T.MeshPhysicalMaterial({
    color: 0x1d222b,
    roughnessMap: textures.weave,
    roughness: 0.34,
    metalness: 0.26,
    clearcoat: 0.56,
    clearcoatRoughness: 0.24,
  });
  const tireMat = new T.MeshStandardMaterial({ color: 0x171a1f, roughness: 0.9, metalness: 0.02 });
  const tanwallMat = new T.MeshStandardMaterial({ color: 0xb07c4e, roughness: 0.82, metalness: 0.02 });
  const kashimaGold = new T.MeshStandardMaterial({
    color: 0xe2a846,
    metalness: 0.78,
    roughness: 0.22,
  });
  const anodizedAccent = new T.MeshStandardMaterial({
    color: 0xf05423,
    metalness: 0.75,
    roughness: 0.24,
  });
  const blackMat = new T.MeshStandardMaterial({ color: 0x181b20, roughness: 0.65, metalness: 0.2 });

  const box = (pos: Point, size: Point, mat: T.Material, target: T.Object3D = parent) =>
    mesh(target, new T.BoxGeometry(...size), mat, pos);

  const bb: Point = [0, 0.305, -0.05];
  const seat: Point = [0, mtb ? 0.7 : bike.id === 'giant-tcr-sl' ? 0.75 : 0.805, -0.22];
  const head: Point = [0, 0.685, 0.415];
  const top: Point = [0, 0.845, 0.375];
  const radius = tt ? 0.044 : aero ? 0.034 : bike.type === 'road_climbing' ? 0.021 : 0.028;
  const aeroScaleX = tt ? 0.58 : aero ? 0.68 : 0.82;

  frame.roughnessMap = textures.weave;
  frame.clearcoat = 0.84;
  frame.clearcoatRoughness = 0.16;

  // Sculpted main carbon triangle with flattened aero tube cross-sections
  tube(parent, frame, radius, segs, aeroScaleX, bb, head);
  tube(parent, frame, radius * 0.68, segs, aeroScaleX, seat, [0, seat[1] + (0.845 - seat[1]) * 0.56, 0.06], top);
  tube(parent, frame, bike.id === 'specialized-tarmac-sl8' ? 0.023 : radius * 0.92, segs, 0.85, head, top);

  // Trek Madone IsoFlow seat-tube cutout vs sculpted aero/classic seat-tube
  const split = bike.id === 'trek-madone-g8';
  tube(
    parent,
    frame,
    radius * 0.78,
    segs,
    aeroScaleX,
    bb,
    [0, 0.55, aero || tt ? -0.095 : -0.13],
    split ? [0, 0.68, -0.16] : seat,
  );
  if (split) {
    for (const side of [-1, 1]) {
      tube(parent, frame, 0.013, segs, 0.85, [0, 0.68, -0.16], [side * 0.042, 0.74, -0.19], seat);
    }
  }

  // Smooth BB shell junction cylinder so main tubes join cleanly without raw tube ends
  const bbShell = mesh(parent, new T.CylinderGeometry(radius * 0.96, radius * 0.96, 0.072, segs), frame, bb);
  bbShell.rotation.z = Math.PI / 2;

  const isLightFrame = frame.color.getHSL({ h: 0, s: 0, l: 0 }).l > 0.62;
  const logoMat = new T.MeshBasicMaterial({
    map: textures.decal(bike.logo, isLightFrame),
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const rimLogoMat = new T.MeshBasicMaterial({
    map: textures.decal(wheel.logo, false),
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });

  // Optional MTB suspension fork lower-leg group for subtle standing-climb bob
  const forkLowers = mtb ? new T.Group() : undefined;
  if (forkLowers) parent.add(forkLowers);

  for (const side of [-1, 1]) {
    const axle: Point = [side * 0.064, axleY, -0.52];
    // Chainstays & dropped aero / Pinarello Onda curved seatstays
    tube(parent, frame, 0.013, segs, 0.82, axle, [side * 0.048, 0.315, -0.31], [side * 0.026, 0.305, -0.05]);
    tube(
      parent,
      frame,
      0.0095,
      segs,
      0.85,
      axle,
      [side * 0.054, 0.505, onda ? -0.295 : -0.35],
      [0, mtb ? 0.66 : 0.695, mtb ? -0.2 : -0.17],
    );

    // Front Fork: MTB suspension fork (black lowers + Kashima gold stanchions + arch) vs Aero/Onda carbon fork
    if (mtb && forkLowers) {
      // Upper Kashima gold stanchions fixed to headtube crown
      tube(parent, kashimaGold, 0.017, segs, 1, [side * 0.044, 0.535, 0.462], [side * 0.022, 0.685, 0.415]);
      // Lower fork slider legs
      tube(
        forkLowers,
        blackMat,
        0.023,
        segs,
        1,
        [side * 0.052, axleY, 0.54],
        [side * 0.044, 0.545, 0.46],
      );
    } else {
      tube(
        parent,
        frame,
        aero ? 0.019 : 0.014,
        segs,
        0.65,
        [side * 0.052, axleY, 0.54],
        [side * 0.048, 0.47, onda ? 0.452 : 0.478],
        [side * 0.036, 0.59, onda ? 0.476 : 0.441],
        [side * 0.02, 0.685, 0.415],
      );
    }

    // Crisp Downtube Brand Decal flush on tube surface (un-stretched 4:1 aspect ratio!)
    if (!lite) {
      const sideOffset = radius * aeroScaleX + 0.0018;
      const decalH = Math.min(0.052, radius * 1.45);
      const decalW = decalH * 4.4;
      const label = mesh(parent, new T.PlaneGeometry(decalW, decalH), logoMat, [
        side * sideOffset,
        0.495,
        0.182,
      ]);
      label.castShadow = false;
      label.receiveShadow = false;
      label.rotation.set(-Math.atan2(0.38, 0.465), (side * Math.PI) / 2, 0, 'XYZ');

      // Titanium/Carbon Saddle Rails cleanly connecting seatpost to saddle underside
      tube(
        parent,
        titaniumSilver,
        0.0038,
        8,
        1,
        [side * 0.02, 0.938, -0.335],
        [side * 0.02, 0.908, -0.26],
        [side * 0.02, 0.938, -0.175],
      );
    }

    // Cervélo S5 signature V-stem aero fork struts
    if (bike.id === 'cervelo-s5') {
      tube(parent, frame, 0.014, segs, 0.72, top, [side * 0.084, 0.895, 0.475]);
    }
  }

  // MTB fork crown + lower arch bridge
  if (mtb && forkLowers) {
    tube(parent, blackMat, 0.018, 10, 1, [-0.048, 0.675, 0.42], [0.048, 0.675, 0.42]);
    tube(forkLowers, blackMat, 0.012, 10, 1, [-0.048, 0.555, 0.465], [0, 0.578, 0.495], [0.048, 0.555, 0.465]);
  }

  // Gravel Adventure Packs (top-tube bag + sculpted frame bag)
  if (gravel) {
    box([0, 0.846, -0.086], [0.064, 0.082, 0.205], blackMat);
    box([0, 0.706, -0.042], [0.064, 0.128, 0.192], accent);
  }

  // TT Aero Basebar + Dual Extensions + Elbow Pads OR MTB Wide Flatbar + Grips
  if (tt || mtb) {
    const width = mtb ? 0.35 : 0.2;
    tube(parent, blackMat, 0.015, segs, 1, [-width, 0.895, 0.475], [width, 0.895, 0.475]);
    if (mtb) {
      // Textured lock-on rubber grips + brake levers on flatbar ends
      for (const side of [-1, 1]) {
        tube(parent, accent, 0.0185, 10, 1, [side * 0.24, 0.895, 0.475], [side * 0.355, 0.895, 0.475]);
        box([side * 0.22, 0.885, 0.51], [0.055, 0.012, 0.016], titaniumSilver);
      }
    }
    if (tt) {
      // Aero Bento Nutrition Box behind stem
      box([0, 0.864, 0.18], [0.056, 0.072, 0.192], accent);
      for (const side of [-1, 1]) {
        // Basebar aero brake horns (used when standing out of saddle!)
        tube(parent, blackMat, 0.013, 10, 1, [side * 0.2, 0.895, 0.475], [side * 0.2, 0.902, 0.555]);
        // Dual Aerobar Ski-Bend Extensions
        tube(
          parent,
          blackMat,
          0.0135,
          12,
          1,
          [side * 0.083, 0.895, 0.475],
          [side * 0.072, 0.922, 0.638],
          [side * 0.064, 0.966, 0.704],
        );
        // Sculpted Armrest Elbow Pads
        box([side * 0.105, 0.916, 0.455], [0.082, 0.024, 0.098], gunmetal);
      }
      if (bike.id === 'canyon-speedmax-cfr') {
        box([0, 0.86, 0.49], [0.078, 0.135, 0.105], frame);
      }
    }
  }

  // Out-Front Aero Bike Computer (Garmin / Wahoo style with subtle lit screen)
  if (!lite) {
    tube(parent, blackMat, 0.006, 8, 1, [0, 0.898, 0.475], [0, 0.912, 0.535]);
    box([0, 0.916, 0.542], [0.054, 0.019, 0.084], blackMat);
    const screen = box([0, 0.927, 0.542], [0.044, 0.003, 0.068], new T.MeshBasicMaterial({ color: 0x7dd3fc }));
    screen.castShadow = false;
  }

  // --- HIGH-DETAIL SCULPTED 3D WHEELS & ROTATING RIM BRAND DECALS ---
  function buildWheel(rear: boolean) {
    const group = new T.Group();
    group.position.set(0, axleY, rear ? -0.52 : 0.54);
    parent.add(group);

    const profileDepthM = mtb
      ? 0.028
      : Math.max(0.024, (parseInt(wheel.profile.split('/')[rear ? 1 : 0] ?? wheel.profile, 10) || 40) / 1000);
    const isDisc = rear && wheel.disc;
    const tireRadius = mtb ? 0.031 : gravel ? 0.023 : 0.0165;
    const rimOuterR = wheelRadiusM - tireRadius * 1.45;
    const rimInnerR = Math.max(0.16, rimOuterR - profileDepthM);
    const rimHalfW = mtb ? 0.018 : gravel ? 0.015 : 0.0135;

    // Smooth round tire (16 tubular segments in high LOD so zero octagonal chunkiness!)
    const tire = mesh(
      group,
      new T.TorusGeometry(wheelRadiusM - tireRadius, tireRadius, lite ? 8 : 16, lite ? 32 : 72),
      tireMat,
    );
    tire.rotation.y = Math.PI / 2;
    tire.scale.set(1, 1, mtb ? 0.95 : gravel ? 0.88 : 0.8);

    // Gravel classic Tanwall sidewalls
    if (gravel && !lite) {
      const tan = mesh(
        group,
        new T.TorusGeometry(wheelRadiusM - tireRadius * 1.25, tireRadius * 0.62, 10, 64),
        tanwallMat,
      );
      tan.rotation.y = Math.PI / 2;
      tan.scale.set(1, 1, 0.94);
    }

    // True 3D Sculpted Carbon Aero Rim or Full Lenticular Rear Disc!
    const rimGeo = createSculptedRimGeometry(
      rimOuterR,
      rimInnerR,
      rimHalfW,
      isDisc,
      wheel.id === 'zipp-454-nsw',
      lite ? 28 : 64,
    );
    mesh(group, rimGeo, carbonRimMat);

    // Spokes (bladed carbon for Lightweight Meilenstein, slender stainless for standard)
    if (!isDisc) {
      const spokes = lite ? 6 : 16;
      const spokeR = wheel.id === 'lightweight-meilenstein' ? 0.0032 : 0.0016;
      const spokeGeo = new T.CylinderGeometry(spokeR, spokeR, (rimInnerR + 0.004) * 2, 5);
      for (let i = 0; i < spokes; i++) {
        const sp = new T.Mesh(spokeGeo, wheel.id === 'lightweight-meilenstein' ? gunmetal : titaniumSilver);
        sp.rotation.x = (i * Math.PI) / spokes;
        group.add(sp);
      }
    }

    // Machined Alloy Hub & Flanges
    const hub = mesh(group, new T.CylinderGeometry(0.021, 0.021, 0.116, 14), titaniumSilver);
    hub.rotation.z = Math.PI / 2;
    for (const fx of [-0.033, 0.033]) {
      const flange = mesh(group, new T.CylinderGeometry(0.034, 0.034, 0.007, 16), titaniumSilver, [fx, 0, 0]);
      flange.rotation.z = Math.PI / 2;
    }

    if (!lite) {
      // Crisp Rotating Wheelset Brand Decals seated flush on the true 3D rim sidewall!
      const decalSideX = isDisc ? rimHalfW * 1.07 : rimHalfW + 0.0012;
      const midR = isDisc ? rimOuterR * 0.68 : rimInnerR + (rimOuterR - rimInnerR) * 0.52;
      const bandH = isDisc ? 0.044 : Math.max(0.017, Math.min(0.038, profileDepthM * 0.64));
      const decalGeo = createCurvedRimDecalGeometry(midR, bandH, isDisc ? 0.85 : 0.72);
      const count = isDisc ? 2 : 3;
      for (const side of [-1, 1]) {
        for (let i = 0; i < count; i++) {
          const angle = (i * tau) / count;
          const label = mesh(group, decalGeo, rimLogoMat, [side * decalSideX, 0, 0]);
          label.castShadow = false;
          label.receiveShadow = false;
          label.rotation.set(angle, (side * Math.PI) / 2, 0);
        }
      }

      // MTB knobby tread blocks
      if (mtb) {
        const knobGeo = new T.BoxGeometry(0.048, 0.009, 0.013);
        for (let i = 0; i < 48; i++) {
          const a = (i * tau) / 48;
          const k = new T.Mesh(knobGeo, tireMat);
          k.position.set(0, (wheelRadiusM - 0.003) * Math.cos(a), (wheelRadiusM - 0.003) * Math.sin(a));
          k.rotation.x = a;
          group.add(k);
        }
      }

      // Ventilated Centerlock Ice-Tech Disc Rotor on rider's LEFT (+X)
      const rotorR = mtb ? 0.092 : 0.08;
      gearRing(group, titaniumSilver, [0.043, 0, 0], rotorR, rotorR - 0.014, 0, 0.0024);
      gearRing(group, blackMat, [0.044, 0, 0], rotorR - 0.015, 0.022, 0, 0.003);
      for (let i = 0; i < 6; i++) {
        const a = (i * tau) / 6;
        tube(
          group,
          gunmetal,
          0.0045,
          6,
          1,
          [0.043, 0, 0],
          [0.043, (rotorR - 0.008) * Math.cos(a), (rotorR - 0.008) * Math.sin(a)],
        );
      }

      // Disc Brake Caliper mounted to frame/fork on rider's LEFT (+X)
      box([0.045, axleY + 0.056, rear ? -0.46 : 0.484], [0.032, 0.046, 0.048], gunmetal);

      // 12-Speed Sculpted Cassette mounted DIRECTLY ON rearWheel so it SPINS with the rear wheel!
      if (rear) {
        const maxTeeth = mtb ? 50 : gravel ? 44 : 30;
        const cogs = 7;
        for (let i = 0; i < cogs; i++) {
          const cogTeeth = Math.round(maxTeeth - ((maxTeeth - 11) * i) / (cogs - 1));
          const cogR = cogTeeth * 0.002;
          const cogMat = i < 2 ? gunmetal : titaniumSilver;
          gearRing(group, cogMat, [-0.025 - i * 0.0048, 0, 0], cogR, Math.max(0.014, cogR - 0.016), cogTeeth, 0.0026, 0.0028);
        }
      }
    }

    return group;
  }

  const rearWheel = buildWheel(true);
  const frontWheel = buildWheel(false);

  // --- SCULPTED 4-ARM CRANKSET, HOLLOW CHAINRINGS & PEDALS ---
  const crank = new T.Group();
  crank.position.set(...bb);
  parent.add(crank);

  const outerTeeth = mtb ? 34 : 52;
  const ringR = outerTeeth * 0.002;
  const chainX = -0.056;

  // Outer toothed chainring
  gearRing(crank, gunmetal, [chainX, 0, 0], ringR, ringR - 0.015, lite ? 0 : outerTeeth, 0.0032, 0.003);
  // Sculpted aero Hollowtech crank arms
  for (const side of [-1, 1]) {
    tube(
      crank,
      gunmetal,
      0.0135,
      segs,
      0.58,
      [side * 0.064, 0, 0],
      [side * 0.072, 0.006, -side * 0.076],
      [side * 0.076, 0, -side * 0.172],
    );
  }

  if (lite) {
    return { frontWheel, rearWheel, crank, wheelRadiusM, forkLowers };
  }

  // Inner 36T chainring + Braze-on Front Derailleur (FD) for Road / Aero / Climb / TT / Gravel
  if (!mtb) {
    gearRing(crank, titaniumSilver, [chainX + 0.008, 0, 0], 0.072, 0.056, 36, 0.0026, 0.0026);
    // Front Derailleur actuator body + chrome chain guide cage right above chainring
    box([-0.032, 0.448, -0.098], [0.044, 0.044, 0.036], gunmetal);
    box([-0.058, 0.415, -0.09], [0.014, 0.022, 0.11], titaniumSilver);
  }

  // Asymmetric 4-Arm Pro Spider + Silver Chainring Bolts
  for (const a of [0.22, 1.62, 3.36, 4.76]) {
    const y = (ringR - 0.008) * Math.cos(a);
    const z = (ringR - 0.008) * Math.sin(a);
    tube(crank, gunmetal, 0.0105, 10, 0.65, [chainX - 0.004, 0, 0], [chainX - 0.007, y * 0.55, z * 0.48], [chainX - 0.003, y, z]);
    gearRing(crank, titaniumSilver, [chainX - 0.007, y, z], 0.0055, 0.002, 0, 0.0025);
  }

  // --- MULTI-PART HIGH-DETAIL REAR DERAILLEUR (RD) — ZERO FLOATING PARTS! ---
  // Mounted solidly to right rear dropout (-0.064, axleY, -0.52) with metallic dual-tone finish
  // & spinning 12T upper guide + 16T lower oversized OSPW tension pulleys!
  const upperPulleyPos: Point = [chainX, axleY - 0.082, -0.532];
  const lowerPulleyPos: Point = [chainX, axleY - 0.154, -0.468];
  const pKnucklePos: Point = [-0.073, axleY - 0.064, -0.548];

  // 1. Machined silver derailleur hanger & B-knuckle pivot bolt (flush with dropout!)
  tube(parent, titaniumSilver, 0.008, 10, 0.6, [-0.064, axleY, -0.52], [-0.068, axleY - 0.024, -0.53]);
  const bBolt = mesh(parent, new T.CylinderGeometry(0.01, 0.01, 0.012, 12), titaniumSilver, [-0.068, axleY, -0.52]);
  bBolt.rotation.z = Math.PI / 2;

  // 2. Sculpted Dual-Tone Parallelogram Linkage Body (gunmetal body + crisp silver chrome face plate)
  tube(parent, gunmetal, 0.013, 12, 0.72, [-0.068, axleY - 0.022, -0.53], [-0.075, axleY - 0.044, -0.558], pKnucklePos);
  tube(parent, titaniumSilver, 0.0055, 10, 0.7, [-0.075, axleY - 0.026, -0.532], [-0.081, axleY - 0.046, -0.558], [-0.079, axleY - 0.062, -0.548]);

  // 3. Clutch / P-Knuckle cylindrical housing seamlessly linking parallelogram to pulley cage
  const clutch = mesh(parent, new T.CylinderGeometry(0.015, 0.015, 0.018, 14), gunmetal, pKnucklePos);
  clutch.rotation.z = Math.PI / 2;
  const clutchCap = mesh(parent, new T.CylinderGeometry(0.009, 0.009, 0.004, 12), titaniumSilver, [-0.082, pKnucklePos[1], pKnucklePos[2]]);
  clutchCap.rotation.z = Math.PI / 2;

  // 4. Dual-Side Sculpted Pulley Cage Plates straddling the upper & lower pulleys (x = -0.066 outer, -0.047 inner)
  const cageOuterX = chainX - 0.01;
  const cageInnerX = chainX + 0.009;
  for (const cx of [cageOuterX, cageInnerX]) {
    tube(
      parent,
      gunmetal,
      0.0075,
      10,
      0.42,
      [cx, upperPulleyPos[1] + 0.012, upperPulleyPos[2] - 0.006],
      [cx, (upperPulleyPos[1] + lowerPulleyPos[1]) * 0.5 - 0.004, (upperPulleyPos[2] + lowerPulleyPos[2]) * 0.5 - 0.012],
      [cx, lowerPulleyPos[1] - 0.006, lowerPulleyPos[2] + 0.004],
    );
  }
  // Silver highlight strip on outer cage arm so RD silhouette pops clearly in every camera angle
  tube(
    parent,
    titaniumSilver,
    0.0032,
    8,
    0.5,
    [cageOuterX - 0.003, upperPulleyPos[1] + 0.004, upperPulleyPos[2] - 0.004],
    [cageOuterX - 0.003, lowerPulleyPos[1] + 0.002, lowerPulleyPos[2]],
  );

  // 5. Spinning 12T Upper Guide & 16T Lower Oversized OSPW Pulleys with flush anodized bearing caps!
  function buildPulley(pos: Point, pulleyTeeth: number, capMat: T.Material) {
    const rot = new T.Group();
    rot.position.set(...pos);
    parent.add(rot);
    const pr = pulleyTeeth * 0.0019;
    // Toothed wheel centered at x=0 inside rot (x = chainX in world)
    gearRing(rot, titaniumSilver, [0.0015, 0, 0], pr, pr - 0.0065, pulleyTeeth, 0.003, 0.0028);
    // 5 cut-out pulley spokes
    for (let i = 0; i < 5; i++) {
      const a = (i * tau) / 5;
      tube(rot, gunmetal, 0.0024, 6, 1, [0, 0, 0], [0, (pr - 0.004) * Math.cos(a), (pr - 0.004) * Math.sin(a)]);
    }
    // Center bearing bolt seated FLUSH on the outer cage plate (zero floating!)
    const bolt = mesh(rot, new T.CylinderGeometry(0.0062, 0.0062, 0.022, 12), capMat, [0, 0, 0]);
    bolt.rotation.z = Math.PI / 2;
    return rot;
  }

  const guidePulley = buildPulley(upperPulleyPos, 12, kashimaGold);
  const tensionPulley = buildPulley(lowerPulleyPos, 16, anodizedAccent);

  // 6. Accurate S-Curve Animated Roller Chain (never clips through cassette or pulleys!)
  const activeCogR = mtb ? 0.048 : gravel ? 0.044 : 0.038;
  const upperR = 12 * 0.0019;
  const lowerR = 16 * 0.0019;
  const chainPts: Array<[number, number]> = [
    [bb[1] + ringR, bb[2]], // top of chainring
    [axleY + activeCogR, -0.52], // top of active cassette cog
    [axleY + activeCogR * 0.65, -0.52 - activeCogR * 0.78], // rear top wrap
    [axleY - activeCogR * 0.45, -0.52 - activeCogR * 0.85], // rear bottom exit
    [upperPulleyPos[1] + upperR * 0.75, upperPulleyPos[2] + upperR * 0.75], // enter front of guide pulley
    [upperPulleyPos[1] - upperR * 0.75, upperPulleyPos[2] + upperR * 0.55], // wrap guide pulley
    [lowerPulleyPos[1] + lowerR * 0.65, lowerPulleyPos[2] - lowerR * 0.78], // enter rear of tension pulley (S-curve!)
    [lowerPulleyPos[1] - lowerR * 0.92, lowerPulleyPos[2] - lowerR * 0.15], // bottom of tension pulley
    [bb[1] - ringR, bb[2]], // bottom of chainring
    [bb[1] - ringR * 0.7, bb[2] + ringR * 0.72], // front lower wrap
    [bb[1], bb[2] + ringR], // front nose of chainring
    [bb[1] + ringR * 0.7, bb[2] + ringR * 0.72], // front upper wrap
  ];

  const chainPath = new T.CatmullRomCurve3(
    chainPts.map(([y, z]) => new T.Vector3(chainX, y, z)),
    true,
  );
  const chainTex = textures.chain().clone();
  chainTex.wrapS = T.RepeatWrapping;
  chainTex.wrapT = T.RepeatWrapping;
  chainTex.repeat.set(Math.round(chainPath.getLength() / 0.0127), 1);
  chainTex.needsUpdate = true;

  mesh(
    parent,
    new T.TubeGeometry(chainPath, 192, 0.0038, 7, true),
    new T.MeshStandardMaterial({ map: chainTex, metalness: 0.72, roughness: 0.3 }),
  );

  // Clipless SPD-SL Pedals staying horizontal beneath cycling shoes
  const pedals = [-1, 1].map((side) => {
    const p = mesh(crank, new T.BoxGeometry(0.056, 0.012, 0.068), gunmetal, [side * 0.098, 0, -side * 0.172]);
    return p;
  });

  return {
    frontWheel,
    rearWheel,
    crank,
    wheelRadiusM,
    forkLowers,
    animate: (angle: number, forkCompressM = 0) => {
      guidePulley.rotation.x = (-angle * outerTeeth) / 12;
      tensionPulley.rotation.x = (angle * outerTeeth) / 16;
      chainTex.offset.x = ((angle * outerTeeth) / tau) % 1;
      for (const pedal of pedals) pedal.rotation.x = -angle;
      if (forkLowers) {
        forkLowers.position.y = forkCompressM;
      }
    },
    dispose: () => {
      chainTex.dispose();
    },
  };
}
