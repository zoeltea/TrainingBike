import { buildBike } from './bikeBuilder3d';
import { textureLease } from './bikeTextures3d';
import { characterDetails } from './characterBuilder3d';
import { avatarOf, equipment, resolveGlbAssetSpec, type RiderProfileAppearance } from '../garage/catalog';
import { getCachedModularBundle, loadModularBundle } from './glbAssetLoader';
import { buildModularGlbRig, type ModularGlbRigHandle } from './glbCyclistRig3d';
import * as THREE from 'three';
import { shouldRideOutOfSaddle, solveCyclistLegIK2D } from './kinematics';

export interface CyclistRig3D {
  root: THREE.Group;
  /** Resolves once the target 3D model (Blender GLB) is mounted and ready to display */
  ready: Promise<void>;
  /** Synchronous readiness check (true immediately when cached in memory!) */
  isReady: () => boolean;
  update: (params: {
    dtSec: number;
    cadenceRpm: number;
    speedKmh: number;
    powerW: number;
    ftp: number;
    gradePct: number;
    zoneColorHex: number;
    bank?: number;
    standing?: boolean;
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

export function createCyclistRig3D(
  initialJerseyHex = '#f05423',
  initialBikeHex = '#1b1d22',
  appearance: RiderProfileAppearance = {},
  lite = false,
  preferGlb = true,
  castShadow = true,
): CyclistRig3D {
  const avatar = avatarOf(appearance.avatar);
  const kit = equipment(appearance.bikeSetup ?? { frameColor: initialBikeHex, useFactoryPaint: false });
  const glbSpec = preferGlb ? resolveGlbAssetSpec(kit) : null;

  const root = new THREE.Group();

  // Clean Soft Ground Contact Shadow (shared by both Blender Modular GLB & Procedural rigs!)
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

  // FAST PATH: If modular Blender GLB bundle is already cached in memory, build synchronously (< 2ms)
  // with zero wasted procedural geometry allocations (instant switching in Garage & Peloton!)
  const cachedGlbBundle = glbSpec?.useGlb ? getCachedModularBundle(glbSpec) : null;
  if (cachedGlbBundle) {
    const glbRig = buildModularGlbRig(
      cachedGlbBundle,
      kit,
      avatar,
      initialJerseyHex,
      initialBikeHex,
      castShadow,
    );
    root.add(glbRig.group);
    return {
      root,
      ready: Promise.resolve(),
      isReady: () => true,
      update: (params) => glbRig.update(params),
      setColors: (jerseyHex, bikeHex) => glbRig.setColors(jerseyHex, bikeHex),
      dispose: () => {
        glbRig.dispose();
        contactShadow.geometry.dispose();
        shadowMat.dispose();
        contactShadowTex.dispose();
      },
    };
  }

  // ZERO-BLINK ASYNC GLB PATH: When GLB is still cold-decoding for ~150-350ms on very first boot,
  // NEVER flash the old procedural mannequin as a placeholder! Hold cleanly hidden until GLB mounts,
  // and only fall back to procedural if loading genuinely fails (e.g. headless test / missing file).
  if (glbSpec?.useGlb && typeof window !== 'undefined' && typeof document !== 'undefined') {
    contactShadow.visible = false;
    let activeGlb: ModularGlbRigHandle | null = null;
    let fallbackProc: CyclistRig3D | null = null;
    let disposed = false;
    let readyFlag = false;
    let currentJerseyHex = initialJerseyHex;
    let currentBikeHex = initialBikeHex;
    let lastUpdateParams: Parameters<CyclistRig3D['update']>[0] | null = null;

    const ready = loadModularBundle(glbSpec)
      .then((bundle) => {
        if (disposed) return;
        const glbRig = buildModularGlbRig(
          bundle,
          kit,
          avatar,
          currentJerseyHex,
          currentBikeHex,
          castShadow,
        );
        activeGlb = glbRig;
        if (lastUpdateParams) {
          glbRig.update({ ...lastUpdateParams, dtSec: 0 });
        }
        contactShadow.visible = true;
        root.add(glbRig.group);
        readyFlag = true;
      })
      .catch(() => {
        if (disposed) return;
        // Genuine load failure fallback (never runs during normal operation)
        fallbackProc = createCyclistRig3D(
          currentJerseyHex,
          currentBikeHex,
          appearance,
          lite,
          false,
          castShadow,
        );
        if (lastUpdateParams) {
          fallbackProc.update({ ...lastUpdateParams, dtSec: 0 });
        }
        contactShadow.visible = false;
        root.add(fallbackProc.root);
        readyFlag = true;
      });

    return {
      root,
      ready,
      isReady: () => readyFlag,
      update: (params) => {
        lastUpdateParams = params;
        if (activeGlb) activeGlb.update(params);
        else fallbackProc?.update(params);
      },
      setColors: (jerseyHex, bikeHex) => {
        currentJerseyHex = jerseyHex;
        currentBikeHex = bikeHex;
        activeGlb?.setColors(jerseyHex, bikeHex);
        fallbackProc?.setColors(jerseyHex, bikeHex);
      },
      dispose: () => {
        disposed = true;
        activeGlb?.dispose();
        activeGlb = null;
        fallbackProc?.dispose();
        fallbackProc = null;
        contactShadow.geometry.dispose();
        shadowMat.dispose();
        contactShadowTex.dispose();
      },
    };
  }

  // PROCEDURAL FALLBACK PATH (Only used when preferGlb = false or in non-browser headless tests)
  const textures = textureLease();
  const tt = kit.bike.type === 'tt_triathlon',
    mtb = kit.bike.type === 'mtb_xc';
  const long = avatar.coverage === 'long_tights';
  let lean = 0,
    time = 0;

  const swayGroup = new THREE.Group();
  root.add(swayGroup);

  const initialAccent = new THREE.Color(initialJerseyHex || '#f05423');
  const initialSleeve = initialAccent.clone().lerp(new THREE.Color('#ffffff'), 0.12);

  // Calibrated Studio PBR Materials
  const carbonFrameMat = new THREE.MeshPhysicalMaterial({
    color: kit.setup.frameColor,
    roughness: 0.28,
    metalness: 0.35,
    clearcoat: 0.72,
    clearcoatRoughness: 0.22,
  });
  const frameAccentMat = new THREE.MeshPhysicalMaterial({
    color: kit.setup.accentColor,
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
  const jerseyTex = textures.jersey(avatar.pattern, initialJerseyHex);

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

  // Key pro road bike geometry nodes (+Z forward, +Y up, +X rider LEFT, -X rider RIGHT)
  const bbPos = new THREE.Vector3(0, 0.305, -0.05);
  const seatCluster = new THREE.Vector3(0, mtb ? 0.7 : kit.bike.id === 'giant-tcr-sl' ? 0.75 : 0.805, -0.22);
  const saddlePos = new THREE.Vector3(0, 0.945, -0.26);
  const headTop = new THREE.Vector3(0, 0.845, 0.375);

  const barCenter = new THREE.Vector3(0, 0.895, 0.475);

  const parts = buildBike(swayGroup, kit, textures, carbonFrameMat, frameAccentMat, lite);
  const { rearWheel, frontWheel, crank: crankGroup } = parts;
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
  const hoodLeft = new THREE.Vector3(0.2, 0.925, 0.575);
  const hoodRight = new THREE.Vector3(-0.2, 0.925, 0.575);
  if (tt || mtb) {
    hoodLeft.set(tt ? 0.064 : 0.33, tt ? 0.966 : 0.895, tt ? 0.704 : 0.475);
    hoodRight.copy(hoodLeft);
    hoodRight.x *= -1;
  } else {
    swayGroup.add(makeTube(barTopLeft, barTopRight, 0.014, barTapeMat));

    const flare = kit.bike.type === 'gravel' ? 0.048 : 0;
    for (const side of [1, -1]) {
      const dropCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.195, 0.895, 0.475),
        new THREE.Vector3(side * (0.2 + flare * 0.2), 0.895, 0.565),
        new THREE.Vector3(side * (0.2 + flare * 0.65), 0.82, 0.59),
        new THREE.Vector3(side * (0.2 + flare), 0.76, 0.515),
        new THREE.Vector3(side * (0.2 + flare), 0.76, 0.445),
      ]);
      const dropMesh = new THREE.Mesh(new THREE.TubeGeometry(dropCurve, 16, 0.0135, 8, false), barTapeMat);
      dropMesh.castShadow = true;
      swayGroup.add(dropMesh);

      const hoodHorn = new THREE.Mesh(new THREE.CapsuleGeometry(0.017, 0.058, 6, 10), darkMetalMat);
      hoodHorn.position.set(side * 0.2, 0.945, 0.585);
      hoodHorn.rotation.x = 0.26;
      swayGroup.add(hoodHorn);

      // Brake lever blade hanging cleanly in front of drop curve
      const brakeLever = new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.088, 0.012), darkMetalMat);
      brakeLever.position.set(side * 0.2, 0.865, 0.612);
      brakeLever.rotation.x = 0.14;
      swayGroup.add(brakeLever);
    }
  }
  const crankLen = 0.172;
  // Subtle Rear Aero Tail Light
  const tailLight = new THREE.Mesh(new THREE.CapsuleGeometry(0.009, 0.036, 4, 8), tailLightMat);
  tailLight.position.set(0, 0.865, -0.252);
  swayGroup.add(tailLight);

  // Night Headlight
  const headLight = new THREE.SpotLight(0xfff4e0, 0, 56, Math.PI / 4.6, 0.55, 1.2);
  headLight.position.set(0, 0.9, 0.54);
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
    [0.168, 0.1], // broad chest / upper back
    [0.162, 0.2], // trapezius / shoulder yoke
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
  hairBack.visible = avatar.hair !== 'bald';
  hairBack.scale.y = avatar.hair === 'buzz' ? 0.74 : 1;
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
    new THREE.SphereGeometry(0.121, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.5),
    helmetShellMat,
  );
  helmetShell.position.set(0, 0.086, -0.012);
  helmetShell.scale.set(0.97, 0.89, 1.28);
  helmetShell.castShadow = true;
  headGroup.add(helmetShell);

  // Dark aero vent slots carved across helmet crown
  if (avatar.helmet === 'urban_shell') helmetShell.scale.set(1.02, 1.04, 1.06);
  if (avatar.helmet === 'aero_vented' || avatar.helmet === 'mtb_visor')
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
  visor.visible = avatar.glasses !== 'none';
  visor.scale.y = avatar.helmet === 'tt_teardrop' ? 2 : avatar.glasses === 'classic_dark' ? 0.66 : 1;
  visorMat.color.set(
    avatar.glasses === 'sport_clear' ? '#c3edff' : avatar.glasses === 'classic_dark' ? '#15171e' : '#458ac4',
  );
  visorMat.transparent = avatar.glasses === 'sport_clear';
  visorMat.opacity = visorMat.transparent ? 0.38 : 1;
  skinMat.color.set(avatar.skin);
  shoeMat.color.set(avatar.shoeColor);
  helmetShellMat.color.set(avatar.helmetColor);
  if (!lite)
    for (const mat of [jerseyMat, shortsMat, sleeveMat]) {
      mat.bumpMap = textures.weave;
      mat.bumpScale = 0.0006;
    }
  const moveHair = characterDetails(avatar, headGroup, hairMat, helmetShellMat, torsoGroup, pelvisGroup, {
    left: earL,
    right: earR,
  });
  headGroup.add(visor);
  riderGroup.add(headGroup);

  // Sculpted Anatomical Limbs (LatheGeometry with quad/calf/bicep contours!)
  const thighGeo = createSculptedLimbGeometry(
    [
      [0.047, -0.5], // above knee
      [0.056, -0.32], // lower quad
      [0.068, -0.05], // muscular mid-quad / hamstring
      [0.072, 0.26], // upper thigh
      [0.066, 0.5], // hip socket
    ],
    14,
  );
  const shinGeo = createSculptedLimbGeometry(
    [
      [0.033, -0.5], // slim ankle top
      [0.038, -0.18], // lower calf taper
      [0.052, 0.14], // sculpted gastrocnemius calf muscle
      [0.048, 0.38], // below knee
      [0.045, 0.5], // knee joint
    ],
    14,
  );
  const sockGeo = createSculptedLimbGeometry(
    [
      [0.032, -0.5],
      [0.033, 0.0],
      [0.038, 0.5],
    ],
    12,
  );
  const upperArmGeo = createSculptedLimbGeometry(
    [
      [0.034, -0.5], // elbow
      [0.042, -0.1], // mid bicep/tricep
      [0.048, 0.25], // upper arm
      [0.045, 0.5], // deltoid cap
    ],
    12,
  );
  const forearmGeo = createSculptedLimbGeometry(
    [
      [0.025, -0.5], // wrist
      [0.03, -0.05], // mid forearm
      [0.038, 0.32], // brachioradialis bulge
      [0.034, 0.5], // elbow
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
  const leftKnee = new THREE.Mesh(jointSphereGeo, long ? shortsMat : skinMat);
  const rightKnee = new THREE.Mesh(jointSphereGeo, long ? shortsMat : skinMat);
  const leftShin = new THREE.Mesh(shinGeo, long ? shortsMat : skinMat);
  const rightShin = new THREE.Mesh(shinGeo, long ? shortsMat : skinMat);
  const leftSock = new THREE.Mesh(sockGeo, sockMat);
  const rightSock = new THREE.Mesh(sockGeo, sockMat);

  const leftUpperArm = new THREE.Mesh(upperArmGeo, sleeveMat);
  const rightUpperArm = new THREE.Mesh(upperArmGeo, sleeveMat);
  const leftElbowJoint = new THREE.Mesh(elbowSphereGeo, long ? sleeveMat : skinMat);
  const rightElbowJoint = new THREE.Mesh(elbowSphereGeo, long ? sleeveMat : skinMat);
  const leftForearm = new THREE.Mesh(forearmGeo, long ? sleeveMat : skinMat);
  const rightForearm = new THREE.Mesh(forearmGeo, long ? sleeveMat : skinMat);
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
  const vHandL = new THREE.Vector3();
  const vHandR = new THREE.Vector3();

  if (!castShadow) {
    swayGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.castShadow = false;
    });
  }

  const update = (params: {
    dtSec: number;
    cadenceRpm: number;
    speedKmh: number;
    powerW: number;
    ftp: number;
    gradePct: number;
    zoneColorHex: number;
    bank?: number;
    standing?: boolean;
    isNight: boolean;
  }) => {
    const { dtSec, cadenceRpm, speedKmh, powerW, ftp, gradePct, isNight } = params;

    // 1. Advance crank & wheel angles smoothly using true bike wheel radius
    const rpm = Math.max(0, cadenceRpm);
    crankAngle = (crankAngle + (rpm / 60) * Math.PI * 2 * dtSec) % (Math.PI * 2);
    const speedMs = Math.max(0, speedKmh / 3.6);
    wheelAngle = (wheelAngle + (speedMs / parts.wheelRadiusM) * dtSec) % (Math.PI * 2);

    // 2. Smooth exponential transition between seated & standing climb
    // TT bike raises standing threshold to 9.5% so rider stays tucked in aerobars on rolling terrain
    const wantStanding =
      params.standing ||
      (tt
        ? gradePct >= 9.5 && rpm >= 35 && powerW >= ftp * 0.75
        : shouldRideOutOfSaddle(gradePct, powerW, ftp, rpm))
        ? 1
        : 0;
    standingBlend += (wantStanding - standingBlend) * (1 - Math.exp(-4.2 * dtSec));

    const forkBobM = mtb ? Math.abs(Math.sin(crankAngle)) * standingBlend * 0.009 : 0;
    parts.animate?.(crankAngle, forkBobM);
    moveHair(crankAngle, speedKmh);
    time += dtSec;
    lean += ((params.bank ?? 0) - lean) * (1 - Math.exp(-5 * dtSec));
    crankGroup.rotation.x = crankAngle;
    rearWheel.rotation.x = wheelAngle;
    frontWheel.rotation.x = wheelAngle;

    // Subtle realistic seated micro-rock + fuller out-of-saddle climbing rock
    const cadenceRock = rpm > 10 ? Math.sin(crankAngle) * (0.012 + standingBlend * 0.075) : 0;
    smoothSway += (cadenceRock - smoothSway) * (1 - Math.exp(-12 * dtSec));
    swayGroup.rotation.z = smoothSway + lean;

    // Pelvis position
    const hipY = 1.005 + standingBlend * 0.165 + Math.abs(Math.sin(crankAngle)) * standingBlend * 0.022;
    const hipZ = -0.245 + standingBlend * 0.145;
    pelvisGroup.position.set(0, hipY, hipZ);

    // Torso leans forward aerodynamically toward brake hoods
    const effort = Math.min(2, powerW / Math.max(1, ftp));
    const breath = 0.012 * Math.sin(time * (2 + effort)) * effort;
    const torsoLean =
      (tt
        ? 1.23
        : mtb
          ? 0.62
          : kit.bike.type === 'gravel'
            ? 0.74
            : kit.bike.type === 'road_aero'
              ? 1
              : 0.87) -
      standingBlend * 0.16 +
      breath;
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
    headGroup.rotation.x = 0.15 + breath;
    headGroup.rotation.y = -lean * 0.7;

    // 2-Bone Bent Arms gripping brake hoods, MTB flatbar, or TT aerobar extensions (+ basebar when standing!)
    if (tt) {
      vHandL.set(
        THREE.MathUtils.lerp(0.064, 0.2, standingBlend),
        THREE.MathUtils.lerp(0.966, 0.905, standingBlend),
        THREE.MathUtils.lerp(0.704, 0.545, standingBlend),
      );
      vHandR.set(-vHandL.x, vHandL.y, vHandL.z);
    } else {
      vHandL.copy(hoodLeft);
      vHandR.copy(hoodRight);
    }

    vShoulderL.set(0.172, shoulderY, shoulderZ);
    vShoulderR.set(-0.172, shoulderY, shoulderZ);
    vElbowL.set(
      (vShoulderL.x + vHandL.x) * 0.5 + (mtb ? 0.075 : 0.04),
      (vShoulderL.y + vHandL.y) * 0.5 - 0.095 + standingBlend * 0.026,
      (vShoulderL.z + vHandL.z) * 0.5 - 0.025,
    );
    vElbowR.set(
      (vShoulderR.x + vHandR.x) * 0.5 - (mtb ? 0.075 : 0.04),
      (vShoulderR.y + vHandR.y) * 0.5 - 0.095 + standingBlend * 0.026,
      (vShoulderR.z + vHandR.z) * 0.5 - 0.025,
    );

    if (tt) {
      // Smoothly blend elbows from TT armrest pads (seated) to athletic bend (standing on basebar)
      vElbowL.set(
        THREE.MathUtils.lerp(0.105, vElbowL.x, standingBlend),
        THREE.MathUtils.lerp(0.94, vElbowL.y, standingBlend),
        THREE.MathUtils.lerp(0.455, vElbowL.z, standingBlend),
      );
      vElbowR.set(-vElbowL.x, vElbowL.y, vElbowL.z);
    }
    positionLimb(leftUpperArm, vShoulderL, vElbowL);
    positionLimb(leftForearm, vElbowL, vHandL);
    leftElbowJoint.position.copy(vElbowL);
    leftHand.position.copy(vHandL);

    positionLimb(rightUpperArm, vShoulderR, vElbowR);
    positionLimb(rightForearm, vElbowR, vHandR);
    rightElbowJoint.position.copy(vElbowR);
    rightHand.position.copy(vHandR);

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

    const sockStart = avatar.socks === 'low' ? 0.86 : avatar.socks === 'mid' ? 0.65 : 0.46;
    // Rider RIGHT leg (-X)
    vHipR.set(-0.098, hipY - 0.02, hipZ);
    vKneeR.set(-0.104, ikR.knee.y, ikR.knee.x);
    vAnkleR.set(-0.094, ikR.footClamped.y, ikR.footClamped.x);
    vSockMidR.lerpVectors(vKneeR, vAnkleR, sockStart);
    positionLimb(rightThigh, vHipR, vKneeR);
    rightGripper.position.lerpVectors(vHipR, vKneeR, 0.88);
    rightGripper.quaternion.copy(rightThigh.quaternion);
    rightKnee.position.copy(vKneeR);
    positionLimb(rightShin, vKneeR, vSockMidR);
    positionLimb(rightSock, vSockMidR, vAnkleR);
    rightShoe.position.set(-0.094, rightPedalY + 0.028, rightPedalZ + 0.032);
    // Natural cycling ankling articulation (subtle heel drop near TDC, toe-dip through bottom stroke)
    rightShoe.rotation.x = -0.05 + Math.sin(crankAngle + 0.45) * 0.17;

    // Rider LEFT leg (+X)
    vHipL.set(0.098, hipY - 0.02, hipZ);
    vKneeL.set(0.104, ikL.knee.y, ikL.knee.x);
    vAnkleL.set(0.094, ikL.footClamped.y, ikL.footClamped.x);
    vSockMidL.lerpVectors(vKneeL, vAnkleL, sockStart);
    positionLimb(leftThigh, vHipL, vKneeL);
    leftGripper.position.lerpVectors(vHipL, vKneeL, 0.88);
    leftGripper.quaternion.copy(leftThigh.quaternion);
    leftKnee.position.copy(vKneeL);
    positionLimb(leftShin, vKneeL, vSockMidL);
    positionLimb(leftSock, vSockMidL, vAnkleL);
    leftShoe.position.set(0.094, leftPedalY + 0.028, leftPedalZ + 0.032);
    leftShoe.rotation.x = -0.05 + Math.sin(crankAngle + Math.PI + 0.45) * 0.17;

    // 4. Night Headlight
    headLight.intensity = isNight ? 24 : 0;
  };

  const setColors = (jerseyHex: string, bikeHex: string) => {
    const col = new THREE.Color(jerseyHex || '#f05423');
    jerseyMat.map = textures.jersey(avatar.pattern, jerseyHex);
    sleeveMat.color.copy(col).lerp(new THREE.Color('#ffffff'), 0.12);
    carbonFrameMat.color.set(appearance.bikeSetup ? kit.setup.frameColor : bikeHex);
  };

  const dispose = () => {
    const materials = new Set<THREE.Material>();
    swayGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) materials.add(mat);
      }
    });
    materials.forEach((m) => m.dispose());
    parts.dispose?.();
    textures.dispose();
    contactShadow.geometry.dispose();
    shadowMat.dispose();
    contactShadowTex.dispose();
    headLight.dispose();
  };
  return { root, ready: Promise.resolve(), isReady: () => true, update, setColors, dispose };
}
