import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { equipment, RiderAvatarConfig } from '../garage/catalog';
import { textureLease } from './bikeTextures3d';
import {
  getCyclistPedalClip,
  getSplitBikeClips,
  type LoadedModularBundle,
} from './glbAssetLoader';
import { shouldRideOutOfSaddle } from './kinematics';

// Reusable zero-GC scratch math for non-accumulating procedural bone overlays & 2-Bone Standing IK
const _axisX = new THREE.Vector3(1, 0, 0);
const _axisY = new THREE.Vector3(0, 1, 0);
const _pitchQuat = new THREE.Quaternion();
const _yawQuat = new THREE.Quaternion();

const _ikPA = new THREE.Vector3();
const _ikPB = new THREE.Vector3();
const _ikPC = new THREE.Vector3();
const _ikToT = new THREE.Vector3();
const _ikDirT = new THREE.Vector3();
const _ikBendDir = new THREE.Vector3();
const _ikDesB = new THREE.Vector3();
const _ikCurDir = new THREE.Vector3();
const _ikDesDir = new THREE.Vector3();
const _ikDeltaW = new THREE.Quaternion();
const _ikWorldQ = new THREE.Quaternion();
const _ikParentQ = new THREE.Quaternion();

const _swayWorldQ = new THREE.Quaternion();
const _standPelLocal = new THREE.Vector3();
const _standFootLLocal = new THREE.Vector3();
const _standFootRLocal = new THREE.Vector3();
const _standTargetFootL = new THREE.Vector3();
const _standTargetFootR = new THREE.Vector3();
const _standTargetHandL = new THREE.Vector3();
const _standTargetHandR = new THREE.Vector3();
const _standQuatFootL = new THREE.Quaternion();
const _standQuatFootR = new THREE.Quaternion();
const _standQuatHandL = new THREE.Quaternion();
const _standQuatHandR = new THREE.Quaternion();
const _standPoleW = new THREE.Vector3();
const _standAxisW = new THREE.Vector3();
const _standUprightQ = new THREE.Quaternion();
const _standPelWorldQ = new THREE.Quaternion();
const _standPelParentQ = new THREE.Quaternion();
const _footAnkleQ = new THREE.Quaternion();
const _cleatOffW = new THREE.Vector3();
const _saddleShiftMat = new THREE.Matrix4().makeTranslation(0, -0.025, 0.008);

const _poleKneeLLocal = new THREE.Vector3(0.08, 0.1, 1).normalize();
const _poleKneeRLocal = new THREE.Vector3(-0.08, 0.1, 1).normalize();
const _poleElbowLLocal = new THREE.Vector3(0.4, -0.75, -0.5).normalize();
const _poleElbowRLocal = new THREE.Vector3(-0.4, -0.75, -0.5).normalize();

/**
 * Analytic world-space rotation-delta 2-Bone IK solver (zero-GC).
 * Locks foot to pedal or hand to brake hood with sub-millimeter precision while preserving
 * the Blender animation's natural bone roll/twist without gimbal lock.
 */
function solveTwoBoneIK(
  upper: THREE.Bone,
  lower: THREE.Bone,
  end: THREE.Bone,
  targetW: THREE.Vector3,
  poleDirW: THREE.Vector3,
  targetEndQuatW: THREE.Quaternion,
): void {
  if (!upper.parent || !lower.parent || !end.parent) return;

  _ikPA.setFromMatrixPosition(upper.matrixWorld);
  _ikPB.setFromMatrixPosition(lower.matrixWorld);
  _ikPC.setFromMatrixPosition(end.matrixWorld);

  const l1 = _ikPA.distanceTo(_ikPB);
  const l2 = _ikPB.distanceTo(_ikPC);
  if (l1 < 1e-4 || l2 < 1e-4) return;

  _ikToT.subVectors(targetW, _ikPA);
  const rawD = _ikToT.length();
  const minD = Math.abs(l1 - l2) + 0.005;
  const maxD = (l1 + l2) * 0.996;
  const d = Math.max(minD, Math.min(maxD, rawD));
  _ikDirT.copy(_ikToT).divideScalar(Math.max(1e-6, rawD));

  _ikBendDir.copy(poleDirW).addScaledVector(_ikDirT, -poleDirW.dot(_ikDirT));
  if (_ikBendDir.lengthSq() < 1e-6) _ikBendDir.set(0, 0, 1);
  _ikBendDir.normalize();

  const cosAlpha = Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)));
  const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));
  _ikDesB
    .copy(_ikPA)
    .addScaledVector(_ikDirT, l1 * cosAlpha)
    .addScaledVector(_ikBendDir, l1 * sinAlpha);

  // 1. Swing upper bone (thigh / upper arm) toward desired knee / elbow
  _ikCurDir.subVectors(_ikPB, _ikPA).normalize();
  _ikDesDir.subVectors(_ikDesB, _ikPA).normalize();
  _ikDeltaW.setFromUnitVectors(_ikCurDir, _ikDesDir);
  upper.getWorldQuaternion(_ikWorldQ);
  upper.parent.getWorldQuaternion(_ikParentQ);
  upper.quaternion.copy(_ikParentQ).invert().multiply(_ikDeltaW).multiply(_ikWorldQ);
  upper.updateMatrixWorld(true);

  // 2. Swing lower bone (shin / forearm) so end effector lands directly on target
  _ikPB.setFromMatrixPosition(lower.matrixWorld);
  _ikPC.setFromMatrixPosition(end.matrixWorld);
  _ikCurDir.subVectors(_ikPC, _ikPB).normalize();
  _ikDesDir.subVectors(targetW, _ikPB).normalize();
  _ikDeltaW.setFromUnitVectors(_ikCurDir, _ikDesDir);
  lower.getWorldQuaternion(_ikWorldQ);
  lower.parent.getWorldQuaternion(_ikParentQ);
  lower.quaternion.copy(_ikParentQ).invert().multiply(_ikDeltaW).multiply(_ikWorldQ);
  lower.updateMatrixWorld(true);

  // 3. Preserve end-effector world orientation (shoe flush on pedal, hand gripping hood)
  end.parent.getWorldQuaternion(_ikParentQ);
  end.quaternion.copy(_ikParentQ).invert().multiply(targetEndQuatW);
  end.updateMatrixWorld(true);
}

function getClipRange(clip: THREE.AnimationClip | null): { start: number; span: number } {
  if (!clip || clip.tracks.length === 0) return { start: 0, span: 1.2 };
  let minT = Infinity;
  let maxT = -Infinity;
  for (const track of clip.tracks) {
    if (track.times.length > 0) {
      if (track.times[0] < minT) minT = track.times[0];
      const last = track.times[track.times.length - 1];
      if (last > maxT) maxT = last;
    }
  }
  if (!Number.isFinite(minT) || !Number.isFinite(maxT) || maxT <= minT) {
    return { start: 0, span: clip.duration || 1.2 };
  }
  return { start: minT, span: maxT - minT };
}

export interface ModularGlbRigHandle {
  group: THREE.Group;
  update: (params: {
    dtSec: number;
    cadenceRpm: number;
    speedKmh: number;
    powerW: number;
    ftp: number;
    gradePct: number;
    bank?: number;
    standing?: boolean;
    isNight: boolean;
  }) => void;
  setColors: (jerseyHex: string, bikeHex: string) => void;
  dispose: () => void;
}

/**
 * Re-binds every SkinnedMesh from a modular frameset or wheelset GLB onto the Master Bike_Rig skeleton
 * from shared_bike_mechanicals.glb so all framesets & wheelsets spin and deform in 100% lockstep.
 */
function graftModularPartOntoMasterBike(
  sourceScene: THREE.Object3D,
  masterBikeRigGroup: THREE.Object3D,
  masterBonesByName: Map<string, THREE.Bone>,
  clonedMaterials: THREE.Material[],
  castShadow: boolean,
): void {
  const cloned = SkeletonUtils.clone(sourceScene);
  const meshesToGraft: THREE.Mesh[] = [];

  cloned.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      meshesToGraft.push(obj as THREE.Mesh);
    }
  });

  for (const m of meshesToGraft) {
    // Clone materials so each rider/preview can paint independently without mutating the cached GLB
    if (Array.isArray(m.material)) {
      m.material = m.material.map((mat) => {
        const c = mat.clone();
        clonedMaterials.push(c);
        return c;
      });
    } else if (m.material) {
      const c = m.material.clone();
      clonedMaterials.push(c);
      m.material = c;
    }

    m.castShadow = castShadow;
    m.receiveShadow = true;
    m.frustumCulled = false;

    if ((m as THREE.SkinnedMesh).isSkinnedMesh) {
      const sm = m as THREE.SkinnedMesh;
      const oldSkel = sm.skeleton;
      const mappedBones = oldSkel.bones.map(
        (b) => masterBonesByName.get(b.name) ?? b,
      );
      const inverses = oldSkel.boneInverses.map((inv) => inv.clone());
      masterBikeRigGroup.add(sm);
      const nextBindMatrix = sm.bindMatrix.clone();
      // Match calibrated seatpost height (-2.5 cm down along seat tube) with Bike_Saddle_Seatpost
      if (sm.name.includes('Seatpost')) {
        nextBindMatrix.premultiply(_saddleShiftMat);
      }
      sm.bind(new THREE.Skeleton(mappedBones, inverses), nextBindMatrix);
    } else {
      masterBikeRigGroup.add(m);
    }
  }
}

/**
 * Attach custom head accessories (Sport Hijab, Dynamic Ponytail, Bun, Beard, MTB Visor, TT Teardrop)
 * to the GLB Head bone using exact rest-pose worldToLocal calibration against Cyclist_Head_Neck bounds!
 */
function attachHeadAccessories(
  charRoot: THREE.Object3D,
  headBone: THREE.Bone | null,
  avatar: RiderAvatarConfig,
  extraGeos: THREE.BufferGeometry[],
  extraMats: THREE.Material[],
  castShadow: boolean,
): (crankAngle: number, speedKmh: number) => void {
  if (!headBone) return () => {};

  charRoot.updateMatrixWorld(true);
  const toHeadLocal = (wx: number, wy: number, wz: number) =>
    headBone.worldToLocal(new THREE.Vector3(wx, wy, wz));

  // Calibrate local orientation axes of Head bone relative to world rest pose
  const originW = new THREE.Vector3();
  headBone.getWorldPosition(originW);
  const upLocal = toHeadLocal(originW.x, originW.y + 1, originW.z).normalize();
  const fwdLocal = toHeadLocal(originW.x, originW.y, originW.z + 1).normalize();
  const rightLocal = new THREE.Vector3().crossVectors(upLocal, fwdLocal).normalize();
  const alignMat = new THREE.Matrix4().makeBasis(rightLocal, upLocal, fwdLocal);
  const alignQuat = new THREE.Quaternion().setFromRotationMatrix(alignMat);

  // Anchor group positioned at head center (world rest: x=0, y=1.655, z=0.01) oriented with world +Y up, +Z fwd!
  const anchor = new THREE.Group();
  anchor.position.copy(toHeadLocal(0, 1.655, 0.01));
  anchor.quaternion.copy(alignQuat);
  headBone.add(anchor);

  const hairMat = new THREE.MeshStandardMaterial({
    color: avatar.hairColor,
    roughness: 0.82,
    metalness: 0.02,
  });
  const shellMat = new THREE.MeshPhysicalMaterial({
    color: avatar.helmetColor,
    roughness: 0.22,
    metalness: 0.14,
    clearcoat: 0.85,
    clearcoatRoughness: 0.14,
  });
  extraMats.push(hairMat, shellMat);

  const addOval = (
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    mat: THREE.Material,
  ) => {
    const geo = new THREE.SphereGeometry(1, 16, 12);
    extraGeos.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.castShadow = castShadow;
    parent.add(m);
    return m;
  };

  const tailPivot = new THREE.Group();
  const tailTip = new THREE.Group();

  if (avatar.hair === 'sport_hijab') {
    // Aerodynamic sport hijab cap + contoured neck drape seamlessly tucked under helmet & collar
    addOval(anchor, 0, 0.005, -0.018, 0.094, 0.104, 0.104, hairMat);
    for (const side of [-1, 1]) {
      addOval(anchor, side * 0.072, -0.012, 0.012, 0.026, 0.072, 0.052, hairMat);
    }
    const drapeGeo = new THREE.CylinderGeometry(0.068, 0.094, 0.14, 18);
    extraGeos.push(drapeGeo);
    const drape = new THREE.Mesh(drapeGeo, hairMat);
    drape.position.set(0, -0.105, -0.018);
    drape.castShadow = castShadow;
    anchor.add(drape);
    addOval(anchor, 0, -0.068, 0.026, 0.072, 0.036, 0.056, hairMat);
  } else {
    if (avatar.beard !== 'none') {
      addOval(
        anchor,
        0,
        -0.062,
        0.048,
        0.064,
        avatar.beard === 'beard' ? 0.046 : 0.026,
        0.052,
        hairMat,
      );
    }
    if (avatar.hair === 'bun') {
      addOval(anchor, 0, -0.012, -0.118, 0.046, 0.046, 0.044, hairMat);
    }
    if (avatar.hair === 'ponytail') {
      tailPivot.position.set(0, -0.015, -0.112);
      anchor.add(tailPivot);
      const upper = addOval(tailPivot, 0, -0.048, -0.042, 0.031, 0.076, 0.03, hairMat);
      upper.rotation.x = 0.62;
      tailTip.position.set(0, -0.095, -0.08);
      tailPivot.add(tailTip);
      const lower = addOval(tailTip, 0, -0.042, -0.026, 0.021, 0.062, 0.021, hairMat);
      lower.rotation.x = 0.52;
    }
  }

  if (avatar.helmet === 'mtb_visor') {
    const peak = addOval(anchor, 0, 0.092, 0.118, 0.108, 0.011, 0.078, shellMat);
    peak.rotation.x = 0.16;
  }

  if (avatar.helmet === 'tt_teardrop') {
    const ttTail = addOval(anchor, 0, 0.084, -0.135, 0.088, 0.058, 0.155, shellMat);
    ttTail.rotation.x = -0.08;
  }

  return (crankAngle: number, speedKmh: number) => {
    const windLift = Math.min(0.65, speedKmh / 62);
    tailPivot.rotation.x = 0.09 * Math.sin(crankAngle * 2) + windLift;
    tailPivot.rotation.z = 0.14 * Math.cos(crankAngle);
    tailTip.rotation.x = 0.12 * Math.sin(crankAngle * 2 - 0.7) + windLift * 0.35;
    tailTip.rotation.z = 0.12 * Math.cos(crankAngle - 0.6);
  };
}

/**
 * Builds a complete high-detail Blender Modular GLB Cyclist + Bike rig with:
 * - Shared Bike_Rig skeleton re-bound to any selected Frameset & Wheelset GLB
 * - Independent Crank/Pedal/Leg RPM sync vs Wheel Road Speed sync (true coasting!)
 * - Full Garage color, decal, jersey pattern, long-tights & head-accessory customization
 * - Smooth Cornering Bank Angle, Standing Climb sway & clean zero-leak disposal!
 */
export function buildModularGlbRig(
  bundle: LoadedModularBundle,
  kit: ReturnType<typeof equipment>,
  avatar: RiderAvatarConfig,
  initialJerseyHex: string,
  initialBikeHex: string,
  castShadow = true,
): ModularGlbRigHandle {
  const group = new THREE.Group();
  const swayGroup = new THREE.Group();
  group.add(swayGroup);

  const textures = textureLease();
  const clonedMaterials: THREE.Material[] = [];
  const extraGeos: THREE.BufferGeometry[] = [];
  const extraMats: THREE.Material[] = [];
  const ownedTextures: THREE.Texture[] = [];

  // Helper to get a flipY=false clone of a procedural canvas texture for glTF UV compatibility!
  const makeGltfCanvasTex = (src: THREE.CanvasTexture): THREE.CanvasTexture => {
    const t = src.clone();
    t.flipY = false;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    t.needsUpdate = true;
    ownedTextures.push(t);
    return t;
  };

  // 1. Clone Master Bike (shared_bike_mechanicals.glb)
  const bikeRoot = SkeletonUtils.clone(bundle.mechanicalsGltf.scene);
  swayGroup.add(bikeRoot);

  const masterBonesByName = new Map<string, THREE.Bone>();
  let masterBikeRigGroup: THREE.Object3D = bikeRoot;

  bikeRoot.traverse((obj) => {
    if (obj.name === 'Bike_Rig') {
      masterBikeRigGroup = obj;
    }
    if ((obj as THREE.Bone).isBone) {
      masterBonesByName.set(obj.name, obj as THREE.Bone);
    }
    if ((obj as THREE.Mesh).isMesh) {
      const m = obj as THREE.Mesh;
      if (Array.isArray(m.material)) {
        m.material = m.material.map((mat) => {
          const c = mat.clone();
          clonedMaterials.push(c);
          return c;
        });
      } else if (m.material) {
        const c = m.material.clone();
        clonedMaterials.push(c);
        m.material = c;
      }
      m.castShadow = castShadow;
      m.receiveShadow = true;
      m.frustumCulled = false;

      // Calibrate saddle height (-2.5 cm down along seat tube) for realistic pro road bike fit
      if ((m as THREE.SkinnedMesh).isSkinnedMesh && m.name.includes('Saddle')) {
        (m as THREE.SkinnedMesh).bindMatrix.premultiply(_saddleShiftMat);
      }
    }
  });

  const pedalLBone = masterBonesByName.get('Pedal.L') ?? masterBonesByName.get('PedalL') ?? null;
  const pedalRBone = masterBonesByName.get('Pedal.R') ?? masterBonesByName.get('PedalR') ?? null;

  // 2. Graft chosen Frameset & Wheelset SkinnedMeshes onto the Master Bike_Rig skeleton!
  graftModularPartOntoMasterBike(
    bundle.framesetGltf.scene,
    masterBikeRigGroup,
    masterBonesByName,
    clonedMaterials,
    castShadow,
  );
  graftModularPartOntoMasterBike(
    bundle.wheelsetGltf.scene,
    masterBikeRigGroup,
    masterBonesByName,
    clonedMaterials,
    castShadow,
  );

  // Optional TT Aerobar extensions + elbow pads attached cleanly when TT bike is chosen
  const isTT = kit.bike.type === 'tt_triathlon';
  if (isTT) {
    const aeroBarMat = new THREE.MeshStandardMaterial({
      color: 0x16191f,
      roughness: 0.34,
      metalness: 0.55,
    });
    const padMat = new THREE.MeshStandardMaterial({ color: 0x2e3642, roughness: 0.72 });
    extraMats.push(aeroBarMat, padMat);
    for (const side of [-1, 1]) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.08, 0.905, 0.49),
        new THREE.Vector3(side * 0.072, 0.928, 0.65),
        new THREE.Vector3(side * 0.064, 0.972, 0.73),
      ]);
      const extGeo = new THREE.TubeGeometry(curve, 14, 0.012, 10, false);
      const padGeo = new THREE.BoxGeometry(0.076, 0.022, 0.095);
      extraGeos.push(extGeo, padGeo);
      const extMesh = new THREE.Mesh(extGeo, aeroBarMat);
      extMesh.castShadow = castShadow;
      const padMesh = new THREE.Mesh(padGeo, padMat);
      padMesh.position.set(side * 0.095, 0.922, 0.485);
      padMesh.castShadow = castShadow;
      swayGroup.add(extMesh, padMesh);
    }
  }

  // 3. Apply Bike Paint, Brand Frame Decal & Brand Rim Decal
  const frameColor = new THREE.Color(kit.setup.frameColor || initialBikeHex || '#1c2026');
  const isLightFrame = frameColor.getHSL({ h: 0, s: 0, l: 0 }).l > 0.58;
  const framePrimaryMats: THREE.MeshStandardMaterial[] = [];
  const frameDecalMats: THREE.MeshStandardMaterial[] = [];

  const applyFrameDecal = (mat: THREE.MeshStandardMaterial, lightFrame: boolean) => {
    if (bundle.frameDecalTex) {
      mat.map = bundle.frameDecalTex;
      mat.color.setHex(lightFrame ? 0x11151d : 0xf4f7fb);
    } else {
      mat.map = makeGltfCanvasTex(textures.decal(kit.bike.logo, lightFrame));
      mat.color.setHex(0xffffff);
    }
    mat.transparent = true;
    mat.alphaTest = 0.02;
    mat.needsUpdate = true;
  };

  const applyRimDecal = (mat: THREE.MeshStandardMaterial) => {
    if (bundle.rimDecalTex) {
      mat.map = bundle.rimDecalTex;
      mat.color.setHex(0xf1f5f9);
    } else {
      mat.map = makeGltfCanvasTex(textures.decal(kit.wheel.logo, false));
      mat.color.setHex(0xffffff);
    }
    mat.transparent = true;
    mat.alphaTest = 0.02;
    mat.needsUpdate = true;
  };

  const isGravel = kit.bike.type === 'gravel';
  const isMtb = kit.bike.type === 'mtb_xc';

  for (const mat of clonedMaterials) {
    const std = mat as THREE.MeshStandardMaterial;
    if (!std.isMeshStandardMaterial) continue;
    if (std.name === 'Mat_Bike_Frame_Primary') {
      std.color.copy(frameColor);
      if ((std as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) {
        (std as THREE.MeshPhysicalMaterial).clearcoat = isGravel || isMtb ? 0.28 : 0.85;
        (std as THREE.MeshPhysicalMaterial).clearcoatRoughness = isGravel || isMtb ? 0.42 : 0.16;
      }
      framePrimaryMats.push(std);
    } else if (std.name === 'Mat_Decal_Frame_Brand') {
      applyFrameDecal(std, isLightFrame);
      frameDecalMats.push(std);
    } else if (std.name === 'Mat_Decal_Rim_Brand') {
      applyRimDecal(std);
    } else if (std.name === 'Mat_Bike_Bottle') {
      std.color.set(kit.setup.accentColor || '#262c36');
    } else if (std.name === 'Mat_Bike_Tire_Sidewall') {
      if (isGravel) {
        std.color.set('#9e6e3f'); // Classic gravel tanwall gum sidewall
        std.roughness = 0.86;
      } else if (isMtb) {
        std.color.set('#1a1d22');
        std.roughness = 0.94;
      }
    } else if (std.name === 'Mat_Bike_Tire_Tread' && (isGravel || isMtb)) {
      std.roughness = 0.95;
    }
  }

  // 4. Clone & Customize Cyclist Character (cyclist_character.glb)
  const charRoot = SkeletonUtils.clone(bundle.characterGltf.scene);
  swayGroup.add(charRoot);

  const charBones = new Map<string, THREE.Bone>();
  const getCharBone = (dotted: string, sanitized: string): THREE.Bone | null =>
    charBones.get(dotted) ?? charBones.get(sanitized) ?? null;

  let headBone: THREE.Bone | null = null;
  let spineUpperBone: THREE.Bone | null = null;
  let pelvisBone: THREE.Bone | null = null;
  const jerseyTorsoMats: THREE.MeshStandardMaterial[] = [];
  const jerseySleeveMats: THREE.MeshStandardMaterial[] = [];
  const jerseyCuffMats: THREE.MeshStandardMaterial[] = [];
  let bibMainMat: THREE.MeshStandardMaterial | null = null;
  let sleeveMatRef: THREE.MeshStandardMaterial | null = null;
  const armsSkinMeshes: THREE.Mesh[] = [];
  const legsSkinMeshes: THREE.Mesh[] = [];

  charRoot.traverse((obj) => {
    if ((obj as THREE.Bone).isBone) {
      const b = obj as THREE.Bone;
      charBones.set(b.name, b);
      if (b.name === 'Head') headBone = b;
      else if (b.name === 'Spine_Upper') spineUpperBone = b;
      else if (b.name === 'Pelvis') pelvisBone = b;
    }
    if ((obj as THREE.Mesh).isMesh) {
      const m = obj as THREE.Mesh;
      if (Array.isArray(m.material)) {
        m.material = m.material.map((mat) => {
          const c = mat.clone();
          clonedMaterials.push(c);
          return c;
        });
      } else if (m.material) {
        const c = m.material.clone();
        clonedMaterials.push(c);
        m.material = c;
      }
      m.castShadow = castShadow;
      m.receiveShadow = true;
      m.frustumCulled = false;

      if (m.name === 'Cyclist_Sunglasses') {
        m.visible = avatar.glasses !== 'none';
      } else if (m.name === 'Cyclist_Hair') {
        m.visible = avatar.hair !== 'bald' && avatar.hair !== 'sport_hijab';
      } else if (m.name === 'Cyclist_Arms_Skin') {
        armsSkinMeshes.push(m);
      } else if (m.name === 'Cyclist_Legs_Skin') {
        legsSkinMeshes.push(m);
      }

      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) {
        const std = mat as THREE.MeshStandardMaterial;
        if (!std?.isMeshStandardMaterial) continue;
        if (std.name === 'Mat_Jersey_Torso') {
          jerseyTorsoMats.push(std);
        } else if (std.name === 'Mat_Jersey_Sleeves') {
          jerseySleeveMats.push(std);
          sleeveMatRef = std;
        } else if (std.name === 'Mat_Jersey_Cuff') {
          jerseyCuffMats.push(std);
        } else if (std.name === 'Mat_BibShorts_Main') {
          bibMainMat = std;
        } else if (std.name === 'Mat_Helmet_Shell') {
          std.color.set(avatar.helmetColor);
        } else if (std.name === 'Mat_Hair') {
          std.color.set(avatar.hairColor);
        } else if (std.name === 'Mat_Skin') {
          std.color.set(avatar.skin);
        } else if (std.name === 'Mat_Face_Textured') {
          // Gently tint 1K PBR face texture toward chosen skin tone while preserving realism
          std.color.set(0xffffff).lerp(new THREE.Color(avatar.skin), 0.35);
        } else if (std.name === 'Mat_Shoe_Upper') {
          std.color.set(avatar.shoeColor);
        } else if (std.name === 'Mat_Sunglasses_Lens') {
          std.color.set(
            avatar.glasses === 'sport_clear'
              ? '#c3edff'
              : avatar.glasses === 'classic_dark'
                ? '#15171e'
                : '#38bdf8',
          );
          std.transparent = avatar.glasses === 'sport_clear';
          std.opacity = std.transparent ? 0.38 : 1.0;
        }
      }
    }
  });

  // Apply Jersey pattern + color across torso, sleeves & cuffs
  const applyJerseyColor = (hex: string) => {
    const col = new THREE.Color(hex || '#f05423');
    const jTex = makeGltfCanvasTex(textures.jersey(avatar.pattern, hex || '#f05423'));
    for (const m of jerseyTorsoMats) {
      m.map = jTex;
      m.color.setHex(0xffffff);
      m.needsUpdate = true;
    }
    const sleeveCol = col.clone().lerp(new THREE.Color('#ffffff'), 0.14);
    for (const m of jerseySleeveMats) {
      m.map = null;
      m.color.copy(sleeveCol);
      m.needsUpdate = true;
    }
    for (const m of jerseyCuffMats) {
      m.color.copy(col);
      m.needsUpdate = true;
    }
  };
  applyJerseyColor(initialJerseyHex);

  // Full coverage (Long Sleeve + Full Tights) for Sport Hijab or user preference!
  if (avatar.coverage === 'long_tights') {
    if (sleeveMatRef) {
      for (const m of armsSkinMeshes) m.material = sleeveMatRef;
    }
    if (bibMainMat) {
      for (const m of legsSkinMeshes) m.material = bibMainMat;
    }
  }

  // Attach head accessories (Sport Hijab, Ponytail, Bun, Beard, MTB Visor, TT Teardrop) to Head bone
  const moveHeadAccessories = attachHeadAccessories(charRoot, headBone, avatar, extraGeos, extraMats, castShadow);

  const thighLBone = getCharBone('Thigh.L', 'ThighL');
  const shinLBone = getCharBone('Shin.L', 'ShinL');
  const footLBone = getCharBone('Foot.L', 'FootL');
  const thighRBone = getCharBone('Thigh.R', 'ThighR');
  const shinRBone = getCharBone('Shin.R', 'ShinR');
  const footRBone = getCharBone('Foot.R', 'FootR');
  const upperArmLBone = getCharBone('UpperArm.L', 'UpperArmL');
  const forearmLBone = getCharBone('Forearm.L', 'ForearmL');
  const handLBone = getCharBone('Hand.L', 'HandL');
  const upperArmRBone = getCharBone('UpperArm.R', 'UpperArmR');
  const forearmRBone = getCharBone('Forearm.R', 'ForearmR');
  const handRBone = getCharBone('Hand.R', 'HandR');

  // Calibrate exact forefoot/cleat offset & level-shoe quaternion in REST pose BEFORE running animations!
  // In rest pose, Cyclist_Shoes_Mesh sits flat on Y = 0.011m (heel Z = -0.056m, ball/cleat Z = +0.128m, toe Z = +0.232m).
  charRoot.updateMatrixWorld(true);
  const restFootLQuat = new THREE.Quaternion();
  const restFootRQuat = new THREE.Quaternion();
  const cleatLocalL = new THREE.Vector3();
  const cleatLocalR = new THREE.Vector3();
  const hasCleatCalibration = Boolean(footLBone && footRBone && pedalLBone && pedalRBone);
  if (footLBone && footRBone) {
    const restPosL = new THREE.Vector3().setFromMatrixPosition(footLBone.matrixWorld);
    const restPosR = new THREE.Vector3().setFromMatrixPosition(footRBone.matrixWorld);
    footLBone.getWorldQuaternion(restFootLQuat);
    footRBone.getWorldQuaternion(restFootRQuat);
    cleatLocalL
      .set(restPosL.x, 0.011, 0.128)
      .sub(restPosL)
      .applyQuaternion(restFootLQuat.clone().invert());
    cleatLocalR
      .set(restPosR.x, 0.011, 0.128)
      .sub(restPosR)
      .applyQuaternion(restFootRQuat.clone().invert());
  }

  // Subtle body silhouette scaling ratios (applied after initial mixer pose)
  const bodyScaleX: Record<RiderAvatarConfig['body'], number> = {
    male_lean: 0.94,
    male_athletic: 1.0,
    male_power: 1.1,
    female_lean: 0.87,
    female_athletic: 0.93,
  };
  const bx = bodyScaleX[avatar.body];
  const femalePelvis = avatar.body.startsWith('female');

  // 5. Night Headlight
  const headLight = new THREE.SpotLight(0xfff4e0, 0, 56, Math.PI / 4.6, 0.55, 1.2);
  headLight.position.set(0, 0.92, 0.56);
  headLight.target.position.set(0, 0, 18);
  swayGroup.add(headLight, headLight.target);

  // 6. Setup Split AnimationMixers (Crank + Cyclist Legs synced to RPM; Wheels synced to Speed!)
  const { crankClip, wheelClip } = getSplitBikeClips(bundle.mechanicalsGltf);
  const cyclistClip = getCyclistPedalClip(bundle.characterGltf);

  const bikeCrankMixer = new THREE.AnimationMixer(bikeRoot);
  const bikeWheelMixer = new THREE.AnimationMixer(bikeRoot);
  const charMixer = new THREE.AnimationMixer(charRoot);

  const crankAction = crankClip ? bikeCrankMixer.clipAction(crankClip) : null;
  const wheelAction = wheelClip ? bikeWheelMixer.clipAction(wheelClip) : null;
  const charAction = cyclistClip ? charMixer.clipAction(cyclistClip) : null;

  if (crankAction) {
    crankAction.setLoop(THREE.LoopRepeat, Infinity);
    crankAction.play();
  }
  if (wheelAction) {
    wheelAction.setLoop(THREE.LoopRepeat, Infinity);
    wheelAction.play();
  }
  if (charAction) {
    charAction.setLoop(THREE.LoopRepeat, Infinity);
    charAction.play();
  }

  const crankRange = getClipRange(crankClip);
  const wheelRange = getClipRange(wheelClip);
  const charRange = getClipRange(cyclistClip);

  // Evaluate initial seated frame immediately so rider sits cleanly on saddle even at 0 RPM!
  bikeCrankMixer.setTime(crankRange.start);
  bikeWheelMixer.setTime(wheelRange.start);
  charMixer.setTime(charRange.start);

  const canSolveBikeFitIk = Boolean(
    pelvisBone &&
      thighLBone &&
      shinLBone &&
      footLBone &&
      thighRBone &&
      shinRBone &&
      footRBone,
  );

  // Capture exact animated rest transforms for constant-track bones so procedural overlays
  // & continuous bike-fit IK (cleat-on-pedal + flush-on-saddle + standing climb) NEVER drift across frames!
  const baseSpineUpperQuat = spineUpperBone ? (spineUpperBone as THREE.Bone).quaternion.clone() : null;
  const baseHeadQuat = headBone ? (headBone as THREE.Bone).quaternion.clone() : null;
  const basePelvisPos = pelvisBone ? (pelvisBone as THREE.Bone).position.clone() : null;
  const basePelvisQuat = pelvisBone ? (pelvisBone as THREE.Bone).quaternion.clone() : null;
  const armBones = [upperArmLBone, forearmLBone, handLBone, upperArmRBone, forearmRBone, handRBone];
  const baseArmQuats = armBones.map((b) => (b ? b.quaternion.clone() : null));
  const legBones = [thighLBone, shinLBone, footLBone, thighRBone, shinRBone, footRBone];
  const preIkLegQuats = legBones.map((b) => (b ? b.quaternion.clone() : null));

  // Measure actual leg segment reach once at seated init (thigh + shin) for exact hip lift clamping
  charRoot.updateMatrixWorld(true);
  let maxLegReachM = 0.848;
  let hipLocalOffsetY = 0.009;
  let hipLocalOffsetZ = 0.017;
  let hipHalfWidthX = 0.096;
  if (pelvisBone && thighLBone && shinLBone && footLBone) {
    const pPel = new THREE.Vector3().setFromMatrixPosition((pelvisBone as THREE.Bone).matrixWorld);
    const pHip = new THREE.Vector3().setFromMatrixPosition(thighLBone.matrixWorld);
    const pKnee = new THREE.Vector3().setFromMatrixPosition(shinLBone.matrixWorld);
    const pFoot = new THREE.Vector3().setFromMatrixPosition(footLBone.matrixWorld);
    const segSum = pHip.distanceTo(pKnee) + pKnee.distanceTo(pFoot);
    if (segSum > 0.4) maxLegReachM = segSum * 0.991;
    hipLocalOffsetY = pHip.y - pPel.y;
    hipLocalOffsetZ = pHip.z - pPel.z;
    hipHalfWidthX = Math.abs(pHip.x - pPel.x) || 0.096;
  }

  if (spineUpperBone) {
    (spineUpperBone as THREE.Bone).scale.set(bx, 1, 1);
  }
  if (pelvisBone && femalePelvis) {
    (pelvisBone as THREE.Bone).scale.set(1.04, 1, 1);
  }

  let crankAngle = 0;
  let wheelAngle = 0;
  let standingBlend = 0;
  let smoothSway = 0;
  let lean = 0;
  let elapsed = 0;
  let ikAppliedLastFrame = false;

  const update = (params: {
    dtSec: number;
    cadenceRpm: number;
    speedKmh: number;
    powerW: number;
    ftp: number;
    gradePct: number;
    bank?: number;
    standing?: boolean;
    isNight: boolean;
  }) => {
    const { dtSec, cadenceRpm, speedKmh, powerW, ftp, gradePct, isNight } = params;
    elapsed += dtSec;

    // 0. Restore Pelvis, Arm & pre-IK Leg poses before mixer evaluation so constant tracks never drift
    if (ikAppliedLastFrame) {
      if (pelvisBone && basePelvisPos && basePelvisQuat) {
        (pelvisBone as THREE.Bone).position.copy(basePelvisPos);
        (pelvisBone as THREE.Bone).quaternion.copy(basePelvisQuat);
      }
      for (let i = 0; i < armBones.length; i++) {
        const b = armBones[i];
        const q = baseArmQuats[i];
        if (b && q) b.quaternion.copy(q);
      }
      for (let i = 0; i < legBones.length; i++) {
        const b = legBones[i];
        const q = preIkLegQuats[i];
        if (b && q) b.quaternion.copy(q);
      }
      ikAppliedLastFrame = false;
    }

    // 1. Advance Crank/Legs phase strictly from Cadence RPM (stops naturally when coasting!)
    const rpm = Math.max(0, cadenceRpm);
    crankAngle = (crankAngle + (rpm / 60) * Math.PI * 2 * dtSec) % (Math.PI * 2);

    // 2. Advance Wheel rotation strictly from road speedKmh (wheels keep spinning during coasting!)
    const speedMs = Math.max(0, speedKmh / 3.6);
    wheelAngle = (wheelAngle + (speedMs / 0.34) * dtSec) % (Math.PI * 2);

    const crankFrac = crankAngle / (Math.PI * 2);
    const wheelFrac = wheelAngle / (Math.PI * 2);

    if (crankAction) bikeCrankMixer.setTime(crankRange.start + crankFrac * crankRange.span);
    if (wheelAction) bikeWheelMixer.setTime(wheelRange.start + wheelFrac * wheelRange.span);
    if (charAction) charMixer.setTime(charRange.start + crankFrac * charRange.span);

    // 3. Smooth Standing Climb + Cornering Bank Angle + Organic Breathing & Head Motion
    const wantStanding =
      params.standing ||
      (isTT
        ? gradePct >= 9.5 && rpm >= 35 && powerW >= ftp * 0.75
        : shouldRideOutOfSaddle(gradePct, powerW, ftp, rpm))
        ? 1
        : 0;
    standingBlend += (wantStanding - standingBlend) * (1 - Math.exp(-4.2 * dtSec));

    const cadenceRock = rpm > 10 ? Math.sin(crankAngle) * (0.012 + standingBlend * 0.068) : 0;
    smoothSway += (cadenceRock - smoothSway) * (1 - Math.exp(-12 * dtSec));
    lean += ((params.bank ?? 0) - lean) * (1 - Math.exp(-5.0 * dtSec));

    swayGroup.rotation.z = smoothSway + lean;

    // Non-accumulating subtle breathing, TT tuck & natural look-into-corner head tracking
    const ttTuckRad = isTT ? 0.16 * (1 - standingBlend) : 0;
    const uprightPitchRad = 0.14 * standingBlend;
    if (spineUpperBone && baseSpineUpperQuat) {
      const sp = spineUpperBone as THREE.Bone;
      const effort = Math.min(2, powerW / Math.max(1, ftp));
      const breath = 0.014 * Math.sin(elapsed * (2.2 + effort)) * effort;
      _pitchQuat.setFromAxisAngle(_axisX, breath + ttTuckRad);
      sp.quaternion.copy(baseSpineUpperQuat).multiply(_pitchQuat);
      if (sp.scale.x !== bx) sp.scale.set(bx, 1, 1);
    }
    if (headBone && baseHeadQuat) {
      const hd = headBone as THREE.Bone;
      // Gentle forward gaze lift (-0.09 rad) + TT/standing pitch compensation + clamped corner look-ahead (±12.6°)
      const headPitch = -0.09 - ttTuckRad + uprightPitchRad;
      const headYaw = THREE.MathUtils.clamp(-lean * 0.45, -0.22, 0.22);
      _yawQuat.setFromAxisAngle(_axisY, headYaw);
      _pitchQuat.setFromAxisAngle(_axisX, headPitch);
      hd.quaternion.copy(baseHeadQuat).multiply(_yawQuat).multiply(_pitchQuat);
    }

    // 4. Continuous Pro Bike-Fit IK (BOTH Seated & Standing!):
    //    - Positions Pelvis cleanly ON TOP of the calibrated 0.932m saddle (+0.048m up, +0.018m fwd) when seated
    //      and lifts smoothly up & forward over the bottom bracket when standing out of the saddle!
    //    - Locks the BALL OF THE FOOT / FOREFOOT CLEAT (not the heel!) strictly onto Pedal.L & Pedal.R at all 360°!
    //    - Keeps both hands cleanly locked onto the handlebar brake hoods!
    if (canSolveBikeFitIk && pelvisBone && pelvisBone.parent) {
      for (let i = 0; i < legBones.length; i++) {
        const b = legBones[i];
        const q = preIkLegQuats[i];
        if (b && q) q.copy(b.quaternion);
      }
      swayGroup.updateWorldMatrix(true, true);
      swayGroup.getWorldQuaternion(_swayWorldQ);

      // Capture exact handlebar hood targets from seated animation before raising Pelvis
      const solveArms = Boolean(
        upperArmLBone && forearmLBone && handLBone && upperArmRBone && forearmRBone && handRBone,
      );
      if (solveArms) {
        _standTargetHandL.setFromMatrixPosition(handLBone!.matrixWorld);
        handLBone!.getWorldQuaternion(_standQuatHandL);
        _standTargetHandR.setFromMatrixPosition(handRBone!.matrixWorld);
        handRBone!.getWorldQuaternion(_standQuatHandR);
      }

      // Compute exact ankle targets so the FOREFOOT CLEAT (ball of foot) rests flush on top of Pedal.L & Pedal.R
      if (hasCleatCalibration && pedalLBone && pedalRBone) {
        _standAxisW.copy(_axisX).applyQuaternion(_swayWorldQ).normalize();

        // Realistic clipless cycling ankling (slight +6°..+10° toe-dip — forefoot presses cleanly into pedal!)
        const pitchL = 0.11 + 0.06 * Math.sin(crankAngle + Math.PI + 0.35);
        const pitchR = 0.11 + 0.06 * Math.sin(crankAngle + 0.35);

        // World orientation of Foot.L / Foot.R = swayWorldQ * anklePitch * restFootQuat
        _footAnkleQ.setFromAxisAngle(_axisX, pitchL);
        _standQuatFootL.copy(_swayWorldQ).multiply(_footAnkleQ).multiply(restFootLQuat);
        _cleatOffW.copy(cleatLocalL).applyQuaternion(_standQuatFootL);
        _standTargetFootL.setFromMatrixPosition(pedalLBone.matrixWorld);
        _standTargetFootL.addScaledVector(
          _standPoleW.set(0, 0.010, 0).applyQuaternion(_swayWorldQ),
          1,
        );
        _standTargetFootL.sub(_cleatOffW);

        _footAnkleQ.setFromAxisAngle(_axisX, pitchR);
        _standQuatFootR.copy(_swayWorldQ).multiply(_footAnkleQ).multiply(restFootRQuat);
        _cleatOffW.copy(cleatLocalR).applyQuaternion(_standQuatFootR);
        _standTargetFootR.setFromMatrixPosition(pedalRBone.matrixWorld);
        _standTargetFootR.addScaledVector(
          _standPoleW.set(0, 0.010, 0).applyQuaternion(_swayWorldQ),
          1,
        );
        _standTargetFootR.sub(_cleatOffW);
      } else {
        _standTargetFootL.setFromMatrixPosition(footLBone!.matrixWorld);
        footLBone!.getWorldQuaternion(_standQuatFootL);
        _standTargetFootR.setFromMatrixPosition(footRBone!.matrixWorld);
        footRBone!.getWorldQuaternion(_standQuatFootR);
      }

      // Compute calibrated Pelvis position in bike-local (swayGroup) coordinates:
      // Seated baseline (+0.048m Y, +0.018m Z) lifts bibshorts flush onto saddle top (0.932m);
      // Standing climb adds forward shift over BB (+0.135m Z) & vertical lift off saddle (+0.045m Y + cadence bob)
      _standPelLocal.setFromMatrixPosition((pelvisBone as THREE.Bone).matrixWorld);
      swayGroup.worldToLocal(_standPelLocal);
      _standFootLLocal.copy(_standTargetFootL);
      swayGroup.worldToLocal(_standFootLLocal);
      _standFootRLocal.copy(_standTargetFootR);
      swayGroup.worldToLocal(_standFootRLocal);

      _standPelLocal.x += -smoothSway * 0.12 * standingBlend;
      _standPelLocal.y +=
        0.048 +
        standingBlend * 0.044 +
        Math.abs(Math.sin(crankAngle)) * standingBlend * 0.014;
      _standPelLocal.z += 0.018 + standingBlend * 0.135;

      // Dynamically clamp vertical hip height so neither leg ever hyperextends off the bottom pedal cleat!
      const dxL = _standPelLocal.x + hipHalfWidthX - _standFootLLocal.x;
      const dzL = _standPelLocal.z + hipLocalOffsetZ - _standFootLLocal.z;
      const maxHipYL =
        _standFootLLocal.y +
        Math.sqrt(Math.max(0.01, maxLegReachM * maxLegReachM - (dxL * dxL + dzL * dzL))) -
        hipLocalOffsetY;

      const dxR = _standPelLocal.x - hipHalfWidthX - _standFootRLocal.x;
      const dzR = _standPelLocal.z + hipLocalOffsetZ - _standFootRLocal.z;
      const maxHipYR =
        _standFootRLocal.y +
        Math.sqrt(Math.max(0.01, maxLegReachM * maxLegReachM - (dxR * dxR + dzR * dzR))) -
        hipLocalOffsetY;

      const clampedHipY = Math.min(maxHipYL, maxHipYR);
      if (_standPelLocal.y > clampedHipY) _standPelLocal.y = clampedHipY;

      // Apply calibrated Pelvis position + upright standing torso pitch
      swayGroup.localToWorld(_standPelLocal);
      (pelvisBone as THREE.Bone).position.copy(pelvisBone.parent.worldToLocal(_standPelLocal));

      if (uprightPitchRad > 0.001) {
        _standAxisW.copy(_axisX).applyQuaternion(_swayWorldQ).normalize();
        _standUprightQ.setFromAxisAngle(_standAxisW, -uprightPitchRad);
        (pelvisBone as THREE.Bone).getWorldQuaternion(_standPelWorldQ);
        pelvisBone.parent.getWorldQuaternion(_standPelParentQ);
        (pelvisBone as THREE.Bone).quaternion
          .copy(_standPelParentQ)
          .invert()
          .multiply(_standUprightQ)
          .multiply(_standPelWorldQ);
      }

      swayGroup.updateWorldMatrix(true, true);

      // Lock both feet (forefoot cleats!) onto Pedal.L & Pedal.R
      _standPoleW.copy(_poleKneeLLocal).applyQuaternion(_swayWorldQ);
      solveTwoBoneIK(thighLBone!, shinLBone!, footLBone!, _standTargetFootL, _standPoleW, _standQuatFootL);
      _standPoleW.copy(_poleKneeRLocal).applyQuaternion(_swayWorldQ);
      solveTwoBoneIK(thighRBone!, shinRBone!, footRBone!, _standTargetFootR, _standPoleW, _standQuatFootR);

      // Lock both hands onto exact handlebar hood targets
      if (solveArms) {
        _standPoleW.copy(_poleElbowLLocal).applyQuaternion(_swayWorldQ);
        solveTwoBoneIK(
          upperArmLBone!,
          forearmLBone!,
          handLBone!,
          _standTargetHandL,
          _standPoleW,
          _standQuatHandL,
        );
        _standPoleW.copy(_poleElbowRLocal).applyQuaternion(_swayWorldQ);
        solveTwoBoneIK(
          upperArmRBone!,
          forearmRBone!,
          handRBone!,
          _standTargetHandR,
          _standPoleW,
          _standQuatHandR,
        );
      }

      ikAppliedLastFrame = true;
    }

    moveHeadAccessories(crankAngle, speedKmh);
    headLight.intensity = isNight ? 24 : 0;
  };

  // Run one initial pose evaluation so even static thumbnails/idle renders start with cleat-on-pedal & flush-on-saddle!
  update({
    dtSec: 0,
    cadenceRpm: 0,
    speedKmh: 0,
    powerW: 0,
    ftp: 220,
    gradePct: 0,
    isNight: false,
  });

  const setColors = (jerseyHex: string, bikeHex: string) => {
    applyJerseyColor(jerseyHex);
    const nextCol = new THREE.Color(kit.setup.useFactoryPaint ? kit.setup.frameColor : bikeHex || kit.setup.frameColor);
    const light = nextCol.getHSL({ h: 0, s: 0, l: 0 }).l > 0.58;
    for (const m of framePrimaryMats) {
      m.color.copy(nextCol);
    }
    for (const m of frameDecalMats) {
      applyFrameDecal(m, light);
    }
  };

  const dispose = () => {
    bikeCrankMixer.stopAllAction();
    bikeWheelMixer.stopAllAction();
    charMixer.stopAllAction();
    // Dispose ONLY per-instance cloned materials, extra attachment geometries, and owned textures
    // (NEVER dispose cached GLB template BufferGeometries or shared cached GLB textures!)
    for (const m of clonedMaterials) m.dispose();
    for (const g of extraGeos) g.dispose();
    for (const m of extraMats) m.dispose();
    for (const t of ownedTextures) t.dispose();
    textures.dispose();
    headLight.dispose();
  };

  return { group, update, setColors, dispose };
}
