import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import type { GlbBikeAssetSpec } from '../garage/catalog';

let gltfLoaderSingleton: GLTFLoader | null = null;
let textureLoaderSingleton: THREE.TextureLoader | null = null;

const glbPromiseCache = new Map<string, Promise<GLTF>>();
const glbResolvedCache = new Map<string, GLTF>();
const decalPromiseCache = new Map<string, Promise<THREE.Texture>>();
const decalResolvedCache = new Map<string, THREE.Texture>();

export interface SplitBikeClips {
  crankClip: THREE.AnimationClip | null;
  wheelClip: THREE.AnimationClip | null;
}

const splitClipCache = new WeakMap<GLTF, SplitBikeClips>();

function isBrowserEnv(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

export function getSharedGltfLoader(): GLTFLoader {
  if (!gltfLoaderSingleton) {
    const draco = new DRACOLoader();
    // Strictly local offline WASM/JS Draco decoder bundled in public/draco/ (zero CDN!)
    draco.setDecoderPath('./draco/');
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
    gltfLoaderSingleton = loader;
  }
  return gltfLoaderSingleton;
}

function getGltfLoader(): GLTFLoader {
  return getSharedGltfLoader();
}

function getTextureLoader(): THREE.TextureLoader {
  if (!textureLoaderSingleton) {
    textureLoaderSingleton = new THREE.TextureLoader();
  }
  return textureLoaderSingleton;
}

export function loadModularGlb(filename: string): Promise<GLTF> {
  if (!isBrowserEnv()) {
    return Promise.reject(new Error('GLB loading requires browser environment'));
  }
  const existing = glbPromiseCache.get(filename);
  if (existing) return existing;

  const promise = new Promise<GLTF>((resolve, reject) => {
    getGltfLoader().load(
      `./models/${filename}`,
      (gltf) => {
        glbResolvedCache.set(filename, gltf);
        resolve(gltf);
      },
      undefined,
      (err) => {
        glbPromiseCache.delete(filename);
        reject(err);
      },
    );
  });

  glbPromiseCache.set(filename, promise);
  return promise;
}

export function getCachedModularGlb(filename: string): GLTF | null {
  return glbResolvedCache.get(filename) ?? null;
}

export function loadBrandDecalTexture(filename: string): Promise<THREE.Texture> {
  if (!isBrowserEnv()) {
    return Promise.reject(new Error('Texture loading requires browser environment'));
  }
  const existing = decalPromiseCache.get(filename);
  if (existing) return existing;

  const promise = new Promise<THREE.Texture>((resolve, reject) => {
    getTextureLoader().load(
      `./models/decals/${filename}`,
      (tex) => {
        // CRITICAL: glTF UVs expect flipY = false and SRGB color space!
        tex.flipY = false;
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 8;
        tex.needsUpdate = true;
        decalResolvedCache.set(filename, tex);
        resolve(tex);
      },
      undefined,
      (err) => {
        decalPromiseCache.delete(filename);
        reject(err);
      },
    );
  });

  decalPromiseCache.set(filename, promise);
  return promise;
}

export function getCachedBrandDecalTexture(filename: string): THREE.Texture | null {
  return decalResolvedCache.get(filename) ?? null;
}

/**
 * Splits Bike_Pedal_Spin_360 into two clean AnimationClips:
 * - crankClip: Crank, Pedal.L, Pedal.R (driven strictly by cadenceRpm, stops when coasting!)
 * - wheelClip: Wheel_Front, Wheel_Rear (driven strictly by road speedKmh along Blender's exact axle axes!)
 */
export function getSplitBikeClips(mechanicalsGltf: GLTF): SplitBikeClips {
  const cached = splitClipCache.get(mechanicalsGltf);
  if (cached) return cached;

  const source =
    mechanicalsGltf.animations.find((a) => a.name === 'Bike_Pedal_Spin_360') ??
    mechanicalsGltf.animations[0] ??
    null;

  if (!source) {
    const empty: SplitBikeClips = { crankClip: null, wheelClip: null };
    splitClipCache.set(mechanicalsGltf, empty);
    return empty;
  }

  const crankTracks: THREE.KeyframeTrack[] = [];
  const wheelTracks: THREE.KeyframeTrack[] = [];

  for (const track of source.tracks) {
    const isWheel = track.name.startsWith('Wheel_Front.') || track.name.startsWith('Wheel_Rear.');
    if (isWheel) {
      wheelTracks.push(track.clone());
    } else if (
      track.name.startsWith('Crank.') ||
      track.name.startsWith('Pedal.L.') ||
      track.name.startsWith('Pedal.R.') ||
      track.name.startsWith('PedalL.') ||
      track.name.startsWith('PedalR.')
    ) {
      crankTracks.push(track.clone());
    }
  }

  const result: SplitBikeClips = {
    crankClip:
      crankTracks.length > 0 ? new THREE.AnimationClip('Bike_Crank_Only', source.duration, crankTracks) : null,
    wheelClip:
      wheelTracks.length > 0 ? new THREE.AnimationClip('Bike_Wheels_Only', source.duration, wheelTracks) : null,
  };
  splitClipCache.set(mechanicalsGltf, result);
  return result;
}

export function getCyclistPedalClip(characterGltf: GLTF): THREE.AnimationClip | null {
  return (
    characterGltf.animations.find((a) => a.name === 'Cyclist_Pedal_Seated_360') ??
    characterGltf.animations[0] ??
    null
  );
}

export interface LoadedModularBundle {
  characterGltf: GLTF;
  mechanicalsGltf: GLTF;
  framesetGltf: GLTF;
  wheelsetGltf: GLTF;
  frameDecalTex: THREE.Texture | null;
  rimDecalTex: THREE.Texture | null;
}

/**
 * Synchronously returns a ready modular bundle if every asset is already cached in memory
 * (instant < 1ms rebuild when switching frameset/wheelset in Garage or cloning nearby peloton riders!).
 */
export function getCachedModularBundle(spec: GlbBikeAssetSpec): LoadedModularBundle | null {
  if (!spec.useGlb) return null;
  const characterGltf = getCachedModularGlb('cyclist_character.glb');
  const mechanicalsGltf = getCachedModularGlb('shared_bike_mechanicals.glb');
  const framesetGltf = getCachedModularGlb(spec.framesetFile);
  const wheelsetGltf = getCachedModularGlb(spec.wheelsetFile);
  if (!characterGltf || !mechanicalsGltf || !framesetGltf || !wheelsetGltf) return null;

  const frameDecalTex = spec.frameDecalFile ? getCachedBrandDecalTexture(spec.frameDecalFile) : null;
  const rimDecalTex = spec.rimDecalFile ? getCachedBrandDecalTexture(spec.rimDecalFile) : null;
  if (spec.frameDecalFile && !frameDecalTex) return null;
  if (spec.rimDecalFile && !rimDecalTex) return null;

  return { characterGltf, mechanicalsGltf, framesetGltf, wheelsetGltf, frameDecalTex, rimDecalTex };
}

/**
 * Loads all modular GLB parts + brand decals in parallel and caches them permanently in memory.
 */
export async function loadModularBundle(spec: GlbBikeAssetSpec): Promise<LoadedModularBundle> {
  const [characterGltf, mechanicalsGltf, framesetGltf, wheelsetGltf, frameDecalTex, rimDecalTex] =
    await Promise.all([
      loadModularGlb('cyclist_character.glb'),
      loadModularGlb('shared_bike_mechanicals.glb'),
      loadModularGlb(spec.framesetFile),
      loadModularGlb(spec.wheelsetFile),
      spec.frameDecalFile ? loadBrandDecalTexture(spec.frameDecalFile) : Promise.resolve(null),
      spec.rimDecalFile ? loadBrandDecalTexture(spec.rimDecalFile) : Promise.resolve(null),
    ]);

  return {
    characterGltf,
    mechanicalsGltf,
    framesetGltf,
    wheelsetGltf,
    frameDecalTex,
    rimDecalTex,
  };
}

let corePreloadPromise: Promise<void> | null = null;

/**
 * Pre-warms all modular cyclist, bike frameset, wheelset & brand decal GLB files in the background
 * so 3D World, Peloton & Garage Studio mount instantaneously with ZERO old-model blink!
 */
export function preloadCoreGlbAssets(): Promise<void> {
  if (!isBrowserEnv()) return Promise.resolve();
  if (corePreloadPromise) return corePreloadPromise;
  corePreloadPromise = Promise.allSettled([
    loadModularGlb('cyclist_character.glb'),
    loadModularGlb('shared_bike_mechanicals.glb'),
    loadModularGlb('frameset_polygon_helios.glb'),
    loadModularGlb('frameset_cervelo_s5.glb'),
    loadModularGlb('frameset_colnago_y1rs.glb'),
    loadModularGlb('wheelset_24mm_climbing.glb'),
    loadModularGlb('wheelset_35mm_allround.glb'),
    loadModularGlb('wheelset_50mm_aero.glb'),
    loadModularGlb('wheelset_60mm_deep_sawtooth.glb'),
    loadModularGlb('wheelset_tt_80mm_disc.glb'),
    loadModularGlb('wheelset_tt_trispoke_disc.glb'),
    loadBrandDecalTexture('decal_frame_polygon.png'),
    loadBrandDecalTexture('decal_frame_cervelo.png'),
    loadBrandDecalTexture('decal_frame_colnago.png'),
    loadBrandDecalTexture('decal_rim_entity.png'),
    loadBrandDecalTexture('decal_rim_zipp.png'),
  ]).then(() => undefined);
  return corePreloadPromise;
}
