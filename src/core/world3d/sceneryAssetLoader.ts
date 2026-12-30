import * as THREE from 'three';
import { getSharedGltfLoader } from './glbAssetLoader';
import { SCENERY_ASSETS } from './sceneryCatalog';

export interface ScenerySubMeshTemplate {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  isGlassWindow: boolean;
}

export interface SceneryAssetTemplate {
  id: string;
  file: string;
  subMeshes: ScenerySubMeshTemplate[];
}

const templatePromiseCache = new Map<string, Promise<SceneryAssetTemplate>>();
const templateResolvedCache = new Map<string, SceneryAssetTemplate>();

function isBrowserEnv(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

function isGlassMaterialName(name: string): boolean {
  const n = name.toLowerCase();
  return n.includes('glass') || n.includes('window') || n.includes('kaca');
}

function clonePreparedMaterial(mat: THREE.Material): {
  material: THREE.Material;
  isGlassWindow: boolean;
} {
  const isGlass = isGlassMaterialName(mat.name || '');
  const cloned = mat.clone();
  if (cloned instanceof THREE.MeshStandardMaterial) {
    cloned.envMapIntensity = isGlass ? 0.9 : 0.55;
    cloned.fog = true;
    // Keep crisp opaque sorting except genuine translucent materials
    if (!cloned.transparent && cloned.alphaTest === 0) {
      cloned.depthWrite = true;
    }
    cloned.needsUpdate = true;
  }
  return { material: cloned, isGlassWindow: isGlass };
}

function extractTemplateFromScene(
  id: string,
  file: string,
  root: THREE.Object3D,
): SceneryAssetTemplate {
  root.updateMatrixWorld(true);
  const invRoot = root.matrixWorld.clone().invert();
  const subMeshes: ScenerySubMeshTemplate[] = [];

  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || !node.geometry) return;
    const relMatrix = invRoot.clone().multiply(node.matrixWorld);
    const mats = Array.isArray(node.material) ? node.material : [node.material];

    if (mats.length <= 1) {
      const geo = node.geometry.clone();
      geo.applyMatrix4(relMatrix);
      geo.computeBoundingSphere();
      const { material, isGlassWindow } = clonePreparedMaterial(mats[0]);
      subMeshes.push({ geometry: geo, material, isGlassWindow });
      return;
    }

    // Split multi-material mesh groups cleanly so each InstancedMesh uses a single material slot
    const srcGeo = node.geometry;
    const groups = srcGeo.groups;
    const srcIndex = srcGeo.index;
    if (!groups || groups.length === 0 || !srcIndex) {
      const geo = srcGeo.clone();
      geo.applyMatrix4(relMatrix);
      geo.computeBoundingSphere();
      const { material, isGlassWindow } = clonePreparedMaterial(mats[0]);
      subMeshes.push({ geometry: geo, material, isGlassWindow });
      return;
    }

    // Group indices by materialIndex
    const byMat = new Map<number, number[]>();
    const idxArr = srcIndex.array;
    for (const g of groups) {
      const mIdx = g.materialIndex ?? 0;
      let bucket = byMat.get(mIdx);
      if (!bucket) {
        bucket = [];
        byMat.set(mIdx, bucket);
      }
      const end = Math.min(idxArr.length, g.start + g.count);
      for (let i = g.start; i < end; i++) {
        bucket.push(idxArr[i]);
      }
    }

    for (const [mIdx, indices] of byMat.entries()) {
      if (indices.length === 0) continue;
      const mat = mats[mIdx] ?? mats[0];
      const geo = srcGeo.clone();
      geo.clearGroups();
      geo.setIndex(indices);
      geo.applyMatrix4(relMatrix);
      geo.computeBoundingSphere();
      const { material, isGlassWindow } = clonePreparedMaterial(mat);
      subMeshes.push({ geometry: geo, material, isGlassWindow });
    }
  });

  return { id, file, subMeshes };
}

export function getCachedSceneryTemplate(file: string): SceneryAssetTemplate | null {
  return templateResolvedCache.get(file) ?? null;
}

export function loadSceneryTemplate(id: string, file: string): Promise<SceneryAssetTemplate> {
  if (!isBrowserEnv()) {
    return Promise.reject(new Error('Scenery GLB loading requires browser environment'));
  }
  const existing = templatePromiseCache.get(file);
  if (existing) return existing;

  const promise = new Promise<SceneryAssetTemplate>((resolve, reject) => {
    getSharedGltfLoader().load(
      `./models/scenery/${file}`,
      (gltf) => {
        const tpl = extractTemplateFromScene(id, file, gltf.scene);
        templateResolvedCache.set(file, tpl);
        resolve(tpl);
      },
      undefined,
      (err) => {
        templatePromiseCache.delete(file);
        reject(err);
      },
    );
  });

  templatePromiseCache.set(file, promise);
  return promise;
}

let coreSceneryPreloadPromise: Promise<void> | null = null;

/**
 * Pre-warms Tier-1 core Indonesian buildings + essential roadside props at app startup
 * so entering 3D World mounts real GLB buildings synchronously on frame 0 (zero primitive-box blink!).
 */
export function preloadCoreSceneryAssets(): Promise<void> {
  if (!isBrowserEnv()) return Promise.resolve();
  if (coreSceneryPreloadPromise) return coreSceneryPreloadPromise;

  const essentialExtras = new Set([
    'small_mosque',
    'fuel_station',
    'coconut_palm',
    'utility_pole',
    'angkot',
  ]);
  const toPreload = SCENERY_ASSETS.filter(
    (a) => a.tier === 'core' || essentialExtras.has(a.id),
  );

  coreSceneryPreloadPromise = Promise.allSettled(
    toPreload.map((a) => loadSceneryTemplate(a.id, a.file)),
  ).then(() => undefined);

  return coreSceneryPreloadPromise;
}
