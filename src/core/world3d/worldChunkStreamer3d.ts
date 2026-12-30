import * as THREE from 'three';
import type { GraphicsQuality, WorldTimeOfDay } from '../../types/cycling';
import { SCENERY_ASSETS, type SceneryAssetSpec } from './sceneryCatalog';
import {
  getCachedSceneryTemplate,
  loadSceneryTemplate,
  type SceneryAssetTemplate,
} from './sceneryAssetLoader';
import {
  getCachedBandungChunk,
  getCachedBandungManifest,
  loadBandungWorldChunk,
  loadBandungWorldManifest,
  type CanonicalWorldChunk,
  type CanonicalWorldManifest,
} from './worldManifestLoader';
import {
  BANDUNG_CHUNK_SIZE_M,
  BANDUNG_WORLD_ORIGIN,
  gpsToWorld3D,
  worldXZToChunkCoords,
} from './worldOrigin';

export interface CanonicalWorldStreamer3D {
  group: THREE.Group;
  ready: Promise<void>;
  isReady: () => boolean;
  updateCenter: (x: number, z: number) => void;
  applyTimeOfDay: (timeOfDay: WorldTimeOfDay) => void;
  setQuality: (quality: GraphicsQuality) => void;
  dispose: () => void;
}

const SPEC_BY_ID = new Map<string, SceneryAssetSpec>(SCENERY_ASSETS.map((s) => [s.id, s]));
const NIGHT_WINDOW_COLOR = new THREE.Color(0xffd28a);
const SUNSET_WINDOW_COLOR = new THREE.Color(0xffb56b);
const BLACK_COLOR = new THREE.Color(0x000000);

const PINE_PALETTE = [0x2a5c32, 0x346a37, 0x24512c, 0x3f753a, 0x2c6134];
const BROAD_PALETTE = [0x4f8437, 0x60973e, 0x427431, 0x70a244, 0x568d3a];
const BUSH_PALETTE = [0x528836, 0x679c3f, 0x457830, 0x76a846, 0x5c913b];

/**
 * Pure headless builder for a seamless 33x33 road-carved SRTM DEM terrain mesh
 * spanning 1 km x 1 km in canonical Bandung world space.
 * Exported for both runtime rendering and automated 3D raycast tests!
 */
export function buildChunkTerrainGeometry(
  chunk: CanonicalWorldChunk,
  chunkSizeM = BANDUNG_CHUNK_SIZE_M,
): THREE.BufferGeometry {
  const n = chunk.n;
  const x0 = chunk.gx * chunkSizeM;
  const z0 = chunk.gz * chunkSizeM;
  const cell = chunkSizeM / (n - 1);

  const vertCount = n * n;
  const positions = new Float32Array(vertCount * 3);
  const colors = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  const tmpCol = new THREE.Color();
  const baseEle = BANDUNG_WORLD_ORIGIN.baseEleM;
  const eleScale = BANDUNG_WORLD_ORIGIN.eleScale;

  for (let iz = 0; iz < n; iz++) {
    const wz = z0 + iz * cell;
    for (let ix = 0; ix < n; ix++) {
      const wx = x0 + ix * cell;
      const idx = iz * n + ix;
      const wy = (chunk.h[idx] ?? 0) * 0.1;
      positions[idx * 3] = wx;
      positions[idx * 3 + 1] = wy;
      positions[idx * 3 + 2] = wz;

      // Seamless world-space UV tiling across chunk boundaries!
      uvs[idx * 2] = wx / 42;
      uvs[idx * 2 + 1] = wz / 42;

      const realEleM = baseEle + wy / eleScale;
      // Subtle organic highland coloration by real Bandung elevation
      if (realEleM < 755) {
        tmpCol.setHex(0xb8ce92); // warm sunlit Bandung basin meadow
      } else if (realEleM < 920) {
        tmpCol.setHex(0xc6db9c); // suburban terraced foothills
      } else if (realEleM < 1350) {
        tmpCol.setHex(0xa8c986); // Lembang highland tea plantations
      } else {
        tmpCol.setHex(0x88ae78); // volcanic upper slopes (Cikole / Tangkuban Perahu)
      }
      colors[idx * 3] = tmpCol.r;
      colors[idx * 3 + 1] = tmpCol.g;
      colors[idx * 3 + 2] = tmpCol.b;
    }
  }

  for (let iz = 0; iz < n - 1; iz++) {
    for (let ix = 0; ix < n - 1; ix++) {
      const a = iz * n + ix;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      // Counter-clockwise from +Y looking down (front-facing UP)
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function createTerrainSurfaceTexture(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#538039';
  ctx.fillRect(0, 0, size, size);

  const rowCount = 8;
  const rowW = size / rowCount;
  for (let r = 0; r < rowCount; r++) {
    const x0 = r * rowW;
    const g = ctx.createLinearGradient(x0, 0, x0 + rowW, 0);
    g.addColorStop(0.0, '#345c2a');
    g.addColorStop(0.25, '#4b7834');
    g.addColorStop(0.58, '#6ca144');
    g.addColorStop(0.85, '#598a3b');
    g.addColorStop(1.0, '#345c2a');
    ctx.fillStyle = g;
    ctx.fillRect(x0, 0, rowW + 1, size);
  }

  for (let i = 0; i < 8000; i++) {
    const x = (i * 157 + ((i >> 5) * 37)) % size;
    const y = (i * 293 + ((i >> 4) * 61)) % size;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(170,210,104,0.20)' : 'rgba(28,56,22,0.18)';
    ctx.fillRect(x, y, 4, 4);
  }

  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = maxAnisotropy;
  map.colorSpace = THREE.SRGBColorSpace;

  const bCan = document.createElement('canvas');
  bCan.width = 256;
  bCan.height = 256;
  const bCtx = bCan.getContext('2d')!;
  const bRowW = 256 / rowCount;
  for (let r = 0; r < rowCount; r++) {
    const x0 = r * bRowW;
    const g = bCtx.createLinearGradient(x0, 0, x0 + bRowW, 0);
    g.addColorStop(0.0, '#363636');
    g.addColorStop(0.5, '#dcdcdc');
    g.addColorStop(1.0, '#363636');
    bCtx.fillStyle = g;
    bCtx.fillRect(x0, 0, bRowW + 1, 256);
  }
  const bumpMap = new THREE.CanvasTexture(bCan);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  return { map, bumpMap };
}

interface MountedChunkRecord {
  key: string;
  gx: number;
  gz: number;
  group: THREE.Group;
  detailMounted: boolean;
  detailGroup: THREE.Group | null;
  terrainGeo: THREE.BufferGeometry;
  instancedMeshes: THREE.InstancedMesh[];
  disposables: Array<{ dispose: () => void }>;
  chunkData: CanonicalWorldChunk;
}

/**
 * Industry-standard Spatial Chunk Streamer for Bandung Raya Open-World:
 * - Terrain chunks (5x5 = 5km x 5km around rider): real road-carved SRTM DEM hills & valleys
 * - Detail chunks (3x3 = 3km x 3km around rider): server-canonical GLB buildings, Gedung Sate,
 *   30m utility poles, live-ops PostgreSQL custom props, conifers, broadleaf trees & bushes
 * - Shared GPU geometries & materials -> smooth 60 FPS with zero rebuild hitch on turns or U-Turns!
 */
export function createCanonicalBandungWorldStreamer(
  initialQuality: GraphicsQuality,
  initialX: number,
  initialZ: number,
  maxAnisotropy = 8,
): CanonicalWorldStreamer3D {
  const group = new THREE.Group();
  group.name = 'CanonicalBandungWorldStreamer';

  let disposed = false;
  let quality: GraphicsQuality = initialQuality;
  let activeTimeOfDay: WorldTimeOfDay = 'morning';
  let manifest: CanonicalWorldManifest | null = getCachedBandungManifest();
  let lastCenterKey = '';
  let lastX = initialX;
  let lastZ = initialZ;
  let readyResolved = false;

  const mounted = new Map<string, MountedChunkRecord>();
  const loadingKeys = new Set<string>();
  const glassMaterials = new Set<THREE.MeshStandardMaterial>();
  const sharedDisposables: Array<{ dispose: () => void }> = [];

  // Shared terrain PBR material
  const terrainTex = createTerrainSurfaceTexture(maxAnisotropy);
  const terrainMat = new THREE.MeshStandardMaterial({
    map: terrainTex.map,
    bumpMap: terrainTex.bumpMap,
    bumpScale: 0.22,
    vertexColors: true,
    roughness: 0.93,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: 3,
    polygonOffsetUnits: 3,
  });
  sharedDisposables.push(terrainTex.map, terrainTex.bumpMap, terrainMat);

  // Shared procedural highland flora geometries & materials (reused across ALL mounted chunks!)
  const pineTrunkGeo = new THREE.CylinderGeometry(0.15, 0.28, 3.2, 6);
  const pineTrunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4028, roughness: 0.92 });
  const pineTierGeo = new THREE.ConeGeometry(1.52, 2.35, 7);
  const pineTierMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.86,
    metalness: 0.0,
    flatShading: true,
  });
  const broadTrunkGeo = new THREE.CylinderGeometry(0.16, 0.27, 3.3, 6);
  const broadTrunkMat = new THREE.MeshStandardMaterial({ color: 0x62462d, roughness: 0.92 });
  const broadCanopyGeo = new THREE.IcosahedronGeometry(1.42, 1);
  const broadCanopyMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.85,
    metalness: 0.0,
    flatShading: true,
  });
  const bushGeo = new THREE.DodecahedronGeometry(0.84, 1);
  const bushMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.0,
    flatShading: true,
  });
  sharedDisposables.push(
    pineTrunkGeo,
    pineTrunkMat,
    pineTierGeo,
    pineTierMat,
    broadTrunkGeo,
    broadTrunkMat,
    broadCanopyGeo,
    broadCanopyMat,
    bushGeo,
    bushMat,
  );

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

  const registerGlass = (tpl: SceneryAssetTemplate) => {
    for (const sm of tpl.subMeshes) {
      if (sm.isGlassWindow && sm.material instanceof THREE.MeshStandardMaterial) {
        glassMaterials.add(sm.material);
      }
    }
    updateGlassGlow(activeTimeOfDay);
  };

  const mountChunkDetails = (rec: MountedChunkRecord) => {
    if (rec.detailMounted || quality === 'low' || !manifest) return;
    rec.detailMounted = true;
    const detailGroup = new THREE.Group();
    detailGroup.name = `ChunkDetail_${rec.key}`;
    rec.detailGroup = detailGroup;
    rec.group.add(detailGroup);

    const maxLod = quality === 'high' ? 2 : 1;
    const dummy = new THREE.Object3D();
    const tmpColor = new THREE.Color();

    // 1. Procedural Canonical Highland Flora (pine, broadleaf, bush)
    const pineEntries: Array<{ x: number; y: number; z: number; s: number; rot: number; col: number }> = [];
    const broadEntries: Array<{ x: number; y: number; z: number; s: number; rot: number; col: number }> = [];
    const bushEntries: Array<{ x: number; y: number; z: number; s: number; rot: number; col: number }> = [];

    for (let i = 0; i < rec.chunkData.f.length; i++) {
      const [tIdx, x10, y10, z10, s100, r100, colIdx, lod] = rec.chunkData.f[i];
      if (lod > maxLod) continue;
      const item = {
        x: x10 * 0.1,
        y: y10 * 0.1,
        z: z10 * 0.1,
        s: s100 * 0.01,
        rot: r100 * 0.01,
        col: colIdx,
      };
      if (tIdx === 0) pineEntries.push(item);
      else if (tIdx === 1) broadEntries.push(item);
      else bushEntries.push(item);
    }

    if (pineEntries.length > 0) {
      const trunkInst = new THREE.InstancedMesh(pineTrunkGeo, pineTrunkMat, pineEntries.length);
      const tierSpecs: Array<[number, number, number, number]> = [
        [3.15, 1.18, 0.98, 0.84],
        [4.55, 1.0, 0.96, 0.93],
        [5.9, 0.82, 0.94, 1.02],
        [7.15, 0.62, 0.92, 1.1],
        [8.25, 0.42, 0.88, 1.18],
      ];
      const tierInsts = tierSpecs.map(() => new THREE.InstancedMesh(pineTierGeo, pineTierMat, pineEntries.length));

      for (let i = 0; i < pineEntries.length; i++) {
        const p = pineEntries[i];
        dummy.position.set(p.x, p.y + 1.65 * p.s, p.z);
        dummy.rotation.set(0, p.rot, 0);
        dummy.scale.set(p.s * 0.92, p.s * 1.12, p.s * 0.92);
        dummy.updateMatrix();
        trunkInst.setMatrixAt(i, dummy.matrix);

        const baseHex = PINE_PALETTE[p.col % PINE_PALETTE.length];
        for (let k = 0; k < tierSpecs.length; k++) {
          const [yH, rS, hS, mult] = tierSpecs[k];
          dummy.position.set(p.x, p.y + yH * p.s, p.z);
          dummy.rotation.set(0, p.rot + k * 0.68, 0);
          dummy.scale.set(p.s * rS, p.s * hS, p.s * rS);
          dummy.updateMatrix();
          tierInsts[k].setMatrixAt(i, dummy.matrix);
          tmpColor.setHex(baseHex).multiplyScalar(mult);
          tierInsts[k].setColorAt(i, tmpColor);
        }
      }
      trunkInst.instanceMatrix.needsUpdate = true;
      trunkInst.frustumCulled = false;
      detailGroup.add(trunkInst);
      rec.instancedMeshes.push(trunkInst);
      for (const ti of tierInsts) {
        ti.instanceMatrix.needsUpdate = true;
        if (ti.instanceColor) ti.instanceColor.needsUpdate = true;
        ti.frustumCulled = false;
        detailGroup.add(ti);
        rec.instancedMeshes.push(ti);
      }
    }

    if (broadEntries.length > 0) {
      const btInst = new THREE.InstancedMesh(broadTrunkGeo, broadTrunkMat, broadEntries.length);
      const bcMain = new THREE.InstancedMesh(broadCanopyGeo, broadCanopyMat, broadEntries.length);
      const bcSub = new THREE.InstancedMesh(broadCanopyGeo, broadCanopyMat, broadEntries.length);
      for (let i = 0; i < broadEntries.length; i++) {
        const b = broadEntries[i];
        dummy.position.set(b.x, b.y + 1.7 * b.s, b.z);
        dummy.rotation.set(0, b.rot, 0);
        dummy.scale.set(b.s * 0.85, b.s * 1.15, b.s * 0.85);
        dummy.updateMatrix();
        btInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(b.x, b.y + 4.15 * b.s, b.z);
        dummy.rotation.set(0, b.rot, 0);
        dummy.scale.set(b.s * 1.55, b.s * 1.28, b.s * 1.48);
        dummy.updateMatrix();
        bcMain.setMatrixAt(i, dummy.matrix);
        tmpColor.setHex(BROAD_PALETTE[b.col % BROAD_PALETTE.length]);
        bcMain.setColorAt(i, tmpColor);

        dummy.position.set(
          b.x + Math.cos(b.rot) * 0.85 * b.s,
          b.y + 4.9 * b.s,
          b.z + Math.sin(b.rot) * 0.85 * b.s,
        );
        dummy.rotation.set(0.15, b.rot + 1.2, 0.12);
        dummy.scale.set(b.s * 1.12, b.s * 1.02, b.s * 1.08);
        dummy.updateMatrix();
        bcSub.setMatrixAt(i, dummy.matrix);
        tmpColor.multiplyScalar(1.12);
        bcSub.setColorAt(i, tmpColor);
      }
      for (const inst of [btInst, bcMain, bcSub]) {
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        inst.frustumCulled = false;
        detailGroup.add(inst);
        rec.instancedMeshes.push(inst);
      }
    }

    if (bushEntries.length > 0) {
      const bInst = new THREE.InstancedMesh(bushGeo, bushMat, bushEntries.length);
      for (let i = 0; i < bushEntries.length; i++) {
        const b = bushEntries[i];
        dummy.position.set(b.x, b.y, b.z);
        dummy.rotation.set(0, b.rot, 0);
        dummy.scale.set(b.s * 1.32, b.s * 0.78, b.s * 1.18);
        dummy.updateMatrix();
        bInst.setMatrixAt(i, dummy.matrix);
        tmpColor.setHex(BUSH_PALETTE[b.col % BUSH_PALETTE.length]);
        bInst.setColorAt(i, tmpColor);
      }
      bInst.instanceMatrix.needsUpdate = true;
      if (bInst.instanceColor) bInst.instanceColor.needsUpdate = true;
      bInst.frustumCulled = false;
      detailGroup.add(bInst);
      rec.instancedMeshes.push(bInst);
    }

    // 2. Canonical GLB Buildings, Landmarks, Utility Poles, Vehicles + PostgreSQL Live-Ops Overrides
    const byAsset = new Map<string, Array<{ x: number; y: number; z: number; yaw: number; scale: number }>>();
    const pushProp = (assetId: string, x: number, y: number, z: number, yaw: number, scale: number) => {
      let arr = byAsset.get(assetId);
      if (!arr) {
        arr = [];
        byAsset.set(assetId, arr);
      }
      arr.push({ x, y, z, yaw, scale });
    };

    for (let i = 0; i < rec.chunkData.p.length; i++) {
      const [aIdx, x10, y10, z10, yaw100, s100, lod] = rec.chunkData.p[i];
      if (lod > maxLod) continue;
      const assetId = manifest.assets[aIdx];
      if (!assetId) continue;
      pushProp(assetId, x10 * 0.1, y10 * 0.1, z10 * 0.1, yaw100 * 0.01, s100 * 0.01);
    }

    if (manifest.liveOverrides && manifest.liveOverrides.length > 0) {
      for (const ov of manifest.liveOverrides) {
        if (ov.chunkKey !== rec.key || ov.lod > maxLod) continue;
        const pos = gpsToWorld3D(ov.lat, ov.lon, ov.eleM, manifest.origin);
        const yawRad = Math.PI - (ov.yawDeg * Math.PI) / 180;
        pushProp(ov.assetId, pos.x, pos.y, pos.z, yawRad, ov.scale || 1.0);
      }
    }

    const attachGlbBatch = (
      assetId: string,
      list: Array<{ x: number; y: number; z: number; yaw: number; scale: number }>,
      tpl: SceneryAssetTemplate,
    ) => {
      if (disposed || !mounted.has(rec.key) || rec.detailGroup !== detailGroup) return;
      registerGlass(tpl);
      const localDummy = new THREE.Object3D();
      for (let sIdx = 0; sIdx < tpl.subMeshes.length; sIdx++) {
        const sm = tpl.subMeshes[sIdx];
        const inst = new THREE.InstancedMesh(sm.geometry, sm.material, list.length);
        inst.name = `ChunkGLB_${rec.key}_${assetId}_${sIdx}`;
        for (let i = 0; i < list.length; i++) {
          const item = list[i];
          localDummy.position.set(item.x, item.y, item.z);
          localDummy.rotation.set(0, item.yaw, 0);
          localDummy.scale.setScalar(item.scale);
          localDummy.updateMatrix();
          inst.setMatrixAt(i, localDummy.matrix);
        }
        inst.instanceMatrix.needsUpdate = true;
        inst.frustumCulled = false;
        inst.receiveShadow = true;
        inst.castShadow = false;
        detailGroup.add(inst);
        rec.instancedMeshes.push(inst);
      }
    };

    for (const [assetId, list] of byAsset) {
      const spec = SPEC_BY_ID.get(assetId);
      if (!spec) continue;
      const cached = getCachedSceneryTemplate(spec.file);
      if (cached) {
        attachGlbBatch(assetId, list, cached);
      } else {
        void loadSceneryTemplate(spec.id, spec.file)
          .then((tpl) => attachGlbBatch(assetId, list, tpl))
          .catch(() => undefined);
      }
    }
  };

  const unmountChunkDetails = (rec: MountedChunkRecord) => {
    if (!rec.detailMounted) return;
    rec.detailMounted = false;
    for (const inst of rec.instancedMeshes) {
      inst.dispose();
    }
    rec.instancedMeshes.length = 0;
    if (rec.detailGroup) {
      rec.group.remove(rec.detailGroup);
      rec.detailGroup.clear();
      rec.detailGroup = null;
    }
  };

  const mountChunk = (key: string, chunkData: CanonicalWorldChunk, wantDetails: boolean) => {
    if (disposed || mounted.has(key)) return;
    const chunkGroup = new THREE.Group();
    chunkGroup.name = `BandungChunk_${key}`;

    const terrainGeo = buildChunkTerrainGeometry(chunkData, manifest?.chunkSizeM ?? BANDUNG_CHUNK_SIZE_M);
    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    terrainMesh.receiveShadow = true;
    terrainMesh.name = `BandungTerrain_${key}`;
    chunkGroup.add(terrainMesh);

    const rec: MountedChunkRecord = {
      key,
      gx: chunkData.gx,
      gz: chunkData.gz,
      group: chunkGroup,
      detailMounted: false,
      detailGroup: null,
      terrainGeo,
      instancedMeshes: [],
      disposables: [],
      chunkData,
    };

    mounted.set(key, rec);
    group.add(chunkGroup);
    if (wantDetails) {
      mountChunkDetails(rec);
    }
  };

  const disposeChunk = (key: string) => {
    const rec = mounted.get(key);
    if (!rec) return;
    unmountChunkDetails(rec);
    rec.terrainGeo.dispose();
    for (const d of rec.disposables) d.dispose();
    group.remove(rec.group);
    rec.group.clear();
    mounted.delete(key);
  };

  const syncChunksAround = (x: number, z: number, force = false) => {
    lastX = x;
    lastZ = z;
    if (disposed || !manifest) return;

    const { gx: curGx, gz: curGz, key: curKey } = worldXZToChunkCoords(x, z, manifest.chunkSizeM);
    if (!force && curKey === lastCenterKey) return;
    lastCenterKey = curKey;

    const terrainRadius = 2; // 5x5 km smooth SRTM mountain & valley horizon
    const detailRadius = 1; // 3x3 km crisp GLB buildings, poles & flora

    // 1. Unload distant chunks (> 2 chunks away)
    for (const [k, rec] of mounted) {
      if (Math.abs(rec.gx - curGx) > terrainRadius || Math.abs(rec.gz - curGz) > terrainRadius) {
        disposeChunk(k);
      }
    }

    // 2. Mount or toggle detail LOD for chunks in active radius
    for (let dx = -terrainRadius; dx <= terrainRadius; dx++) {
      for (let dz = -terrainRadius; dz <= terrainRadius; dz++) {
        const gx = curGx + dx;
        const gz = curGz + dz;
        const key = `${gx}_${gz}`;
        if (!manifest.chunks[key]) continue;

        const wantDetails =
          quality !== 'low' && Math.abs(dx) <= detailRadius && Math.abs(dz) <= detailRadius;

        const existing = mounted.get(key);
        if (existing) {
          if (wantDetails && !existing.detailMounted) mountChunkDetails(existing);
          else if (!wantDetails && existing.detailMounted) unmountChunkDetails(existing);
          continue;
        }

        const cached = getCachedBandungChunk(key);
        if (cached) {
          mountChunk(key, cached, wantDetails);
        } else if (!loadingKeys.has(key)) {
          loadingKeys.add(key);
          void loadBandungWorldChunk(key, manifest)
            .then((chunk) => {
              loadingKeys.delete(key);
              if (!chunk || disposed || !manifest) return;
              const nowCenter = worldXZToChunkCoords(lastX, lastZ, manifest.chunkSizeM);
              const ddx = Math.abs(chunk.gx - nowCenter.gx);
              const ddz = Math.abs(chunk.gz - nowCenter.gz);
              if (ddx <= terrainRadius && ddz <= terrainRadius) {
                const stillWantDetails =
                  quality !== 'low' && ddx <= detailRadius && ddz <= detailRadius;
                mountChunk(key, chunk, stillWantDetails);
              }
            })
            .catch(() => {
              loadingKeys.delete(key);
            });
        }
      }
    }
  };

  // Bootstrap manifest & mount initial 3x3 detail ring around starting coordinate so frame 0 is ready!
  let resolveReady!: () => void;
  const ready = new Promise<void>((res) => {
    resolveReady = res;
  });

  const bootstrap = async () => {
    try {
      if (!manifest) {
        manifest = await loadBandungWorldManifest();
      }
      if (disposed || !manifest) return;
      const { gx: curGx, gz: curGz } = worldXZToChunkCoords(lastX, lastZ, manifest.chunkSizeM);
      // Pre-await the immediate 3x3 chunks around start so scene fade-in has zero blink!
      const corePromises: Promise<unknown>[] = [];
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const key = `${curGx + dx}_${curGz + dz}`;
          if (manifest.chunks[key] && !getCachedBandungChunk(key)) {
            corePromises.push(loadBandungWorldChunk(key, manifest));
          }
        }
      }
      if (corePromises.length > 0) {
        await Promise.all(corePromises);
      }
      if (!disposed) {
        syncChunksAround(lastX, lastZ, true);
      }
    } catch {
      // Safe fallback
    } finally {
      readyResolved = true;
      resolveReady();
    }
  };

  if (manifest) {
    // Synchronous fast-path if chunks already cached
    syncChunksAround(initialX, initialZ, true);
    const { gx, gz } = worldXZToChunkCoords(initialX, initialZ, manifest.chunkSizeM);
    const centerKey = `${gx}_${gz}`;
    if (mounted.has(centerKey) || !manifest.chunks[centerKey]) {
      readyResolved = true;
      resolveReady();
    } else {
      void bootstrap();
    }
  } else {
    void bootstrap();
  }

  return {
    group,
    ready,
    isReady: () => readyResolved,
    updateCenter: (x, z) => syncChunksAround(x, z, false),
    applyTimeOfDay: updateGlassGlow,
    setQuality: (nextQ) => {
      if (nextQ === quality) return;
      quality = nextQ;
      for (const rec of mounted.values()) {
        unmountChunkDetails(rec);
      }
      syncChunksAround(lastX, lastZ, true);
    },
    dispose: () => {
      disposed = true;
      for (const key of Array.from(mounted.keys())) {
        disposeChunk(key);
      }
      for (const d of sharedDisposables) d.dispose();
      glassMaterials.clear();
      group.clear();
    },
  };
}
