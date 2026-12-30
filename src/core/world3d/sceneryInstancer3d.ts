import * as THREE from 'three';
import type { GraphicsQuality, Route, WorldTimeOfDay } from '../../types/cycling';
import type { Road3DVisual } from './routeTo3dSpline';
import { SCENERY_ASSETS } from './sceneryCatalog';
import {
  getCachedSceneryTemplate,
  loadSceneryTemplate,
  type SceneryAssetTemplate,
} from './sceneryAssetLoader';
import { computeGeoLandmarkPlacements } from './geoLandmarkPlacer3d';
import { computeRoadsideSceneryPlacements, type SceneryInstancePlacement } from './buildingPlacer3d';

export interface IndonesianScenery3D {
  group: THREE.Group;
  /** Resolves once all core buildings & landmarks for this route are mounted */
  ready: Promise<void>;
  /** True immediately if all core templates were already cached synchronously */
  isReady: () => boolean;
  applyTimeOfDay: (timeOfDay: WorldTimeOfDay) => void;
  dispose: () => void;
}

const NIGHT_WINDOW_COLOR = new THREE.Color(0xffd28a);
const SUNSET_WINDOW_COLOR = new THREE.Color(0xffb56b);
const BLACK_COLOR = new THREE.Color(0x000000);

/**
 * Mounts curated PandhuWibowo/asia-3d-assets Indonesian buildings, geo-pinned landmarks
 * (Gedung Sate, Monas, GBK, Borobudur, Lawang Sewu, etc.), tropical flora, street props,
 * and parked roadside vehicles using GPU-friendly InstancedMeshes (1 InstancedMesh per material slot!).
 *
 * Synchronous fast-path: any template already cached from app-startup preload mounts immediately on frame 0
 * with ZERO blink and ZERO primitive fallback box flash!
 */
export function mountIndonesianScenery3D(
  route: Route,
  road: Road3DVisual,
  quality: GraphicsQuality,
  onReady?: () => void,
  onAllFailed?: () => void,
): IndonesianScenery3D {
  const group = new THREE.Group();
  group.name = 'Indonesian_Asia3D_Scenery';

  let disposed = false;
  let activeTimeOfDay: WorldTimeOfDay = 'morning';
  const glassMaterials = new Set<THREE.MeshStandardMaterial>();
  const instancedMeshes: THREE.InstancedMesh[] = [];
  const standaloneMeshes: THREE.Mesh[] = [];

  const updateGlassGlow = (timeOfDay: WorldTimeOfDay) => {
    activeTimeOfDay = timeOfDay;
    for (const mat of glassMaterials) {
      if (timeOfDay === 'night') {
        mat.emissive.copy(NIGHT_WINDOW_COLOR);
        mat.emissiveIntensity = 0.62;
      } else if (timeOfDay === 'sunset') {
        mat.emissive.copy(SUNSET_WINDOW_COLOR);
        mat.emissiveIntensity = 0.18;
      } else {
        mat.emissive.copy(BLACK_COLOR);
        mat.emissiveIntensity = 0.0;
      }
      mat.needsUpdate = true;
    }
  };

  if (quality === 'low' || typeof window === 'undefined') {
    return {
      group,
      ready: Promise.resolve(),
      isReady: () => true,
      applyTimeOfDay: updateGlassGlow,
      dispose: () => {
        disposed = true;
      },
    };
  }

  // 1. Compute exact 1:1 GPS landmarks first (so random buildings stay clear of landmark plazas!)
  const landmarkSpecs = SCENERY_ASSETS.filter((a) => a.kind === 'landmark');
  const landmarkPlacements = computeGeoLandmarkPlacements(route, road, landmarkSpecs);

  // 2. Compute deterministic roadside buildings, skyline towers, tropical flora, street props & parked vehicles
  const roadsidePlacements = computeRoadsideSceneryPlacements(
    route,
    road,
    quality,
    SCENERY_ASSETS,
    landmarkPlacements,
  );

  // Group roadside placements by asset ID for batch InstancedMesh creation
  const byAssetId = new Map<string, SceneryInstancePlacement[]>();
  for (const p of roadsidePlacements) {
    let list = byAssetId.get(p.spec.id);
    if (!list) {
      list = [];
      byAssetId.set(p.spec.id, list);
    }
    list.push(p);
  }

  const dummy = new THREE.Object3D();
  let readyNotified = false;
  let mountedBuildingsCount = 0;

  const notifyReadyOnce = () => {
    if (!readyNotified && !disposed) {
      readyNotified = true;
      onReady?.();
    }
  };

  const registerTemplateGlass = (tpl: SceneryAssetTemplate) => {
    for (const sm of tpl.subMeshes) {
      if (sm.isGlassWindow && sm.material instanceof THREE.MeshStandardMaterial) {
        glassMaterials.add(sm.material);
      }
    }
    updateGlassGlow(activeTimeOfDay);
  };

  const attachLandmarkTemplate = (
    lp: (typeof landmarkPlacements)[number],
    tpl: SceneryAssetTemplate,
  ) => {
    if (disposed) return;
    registerTemplateGlass(tpl);
    const lmGroup = new THREE.Group();
    lmGroup.name = `Landmark_${lp.spec.id}`;
    lmGroup.position.set(lp.x, lp.y, lp.z);
    lmGroup.rotation.set(0, lp.yaw, 0);
    lmGroup.scale.setScalar(lp.scale);

    for (const sm of tpl.subMeshes) {
      const mesh = new THREE.Mesh(sm.geometry, sm.material);
      mesh.receiveShadow = true;
      mesh.castShadow = quality === 'high';
      lmGroup.add(mesh);
      standaloneMeshes.push(mesh);
    }
    group.add(lmGroup);
    mountedBuildingsCount++;
  };

  const attachInstancedTemplate = (
    assetId: string,
    list: SceneryInstancePlacement[],
    tpl: SceneryAssetTemplate,
  ) => {
    if (disposed) return;
    registerTemplateGlass(tpl);
    for (let sIdx = 0; sIdx < tpl.subMeshes.length; sIdx++) {
      const sm = tpl.subMeshes[sIdx];
      const inst = new THREE.InstancedMesh(sm.geometry, sm.material, list.length);
      inst.name = `SceneryInst_${assetId}_${sIdx}`;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.setScalar(p.scale);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.frustumCulled = false;
      inst.receiveShadow = true;
      inst.castShadow = false;
      group.add(inst);
      instancedMeshes.push(inst);
    }
    if (list[0].spec.kind === 'building') {
      mountedBuildingsCount++;
      notifyReadyOnce();
    }
  };

  const pendingCoreLoads: Promise<void>[] = [];

  // 3. Mount geo-pinned real-world landmarks (sync if cached, async otherwise)
  for (const lp of landmarkPlacements) {
    const cached = getCachedSceneryTemplate(lp.spec.file);
    if (cached) {
      attachLandmarkTemplate(lp, cached);
    } else {
      const p = loadSceneryTemplate(lp.spec.id, lp.spec.file)
        .then((tpl) => attachLandmarkTemplate(lp, tpl))
        .catch(() => undefined);
      if (lp.spec.tier === 'core') pendingCoreLoads.push(p);
    }
  }

  // 4. Mount all instanced roadside buildings & props (sync if cached — ZERO blink on frame 0!)
  const sortedEntries = Array.from(byAssetId.entries()).sort((a, b) => {
    const ta = a[1][0].spec.tier === 'core' ? 0 : 1;
    const tb = b[1][0].spec.tier === 'core' ? 0 : 1;
    return ta - tb;
  });

  for (const [assetId, list] of sortedEntries) {
    const spec = list[0].spec;
    const cached = getCachedSceneryTemplate(spec.file);
    if (cached) {
      attachInstancedTemplate(assetId, list, cached);
    } else {
      const p = loadSceneryTemplate(assetId, spec.file)
        .then((tpl) => attachInstancedTemplate(assetId, list, tpl))
        .catch(() => undefined);
      if (spec.tier === 'core' || spec.id === 'utility_pole') {
        pendingCoreLoads.push(p);
      }
    }
  }

  let isReadyFlag = pendingCoreLoads.length === 0;
  const ready = isReadyFlag
    ? Promise.resolve()
    : Promise.all(pendingCoreLoads).then(() => {
        isReadyFlag = true;
        if (!disposed && mountedBuildingsCount === 0 && byAssetId.size > 0) {
          onAllFailed?.();
        }
      });

  const dispose = () => {
    disposed = true;
    for (const inst of instancedMeshes) {
      inst.dispose();
    }
    instancedMeshes.length = 0;
    standaloneMeshes.length = 0;
    glassMaterials.clear();
    group.clear();
  };

  return {
    group,
    ready,
    isReady: () => isReadyFlag,
    applyTimeOfDay: updateGlassGlow,
    dispose,
  };
}
