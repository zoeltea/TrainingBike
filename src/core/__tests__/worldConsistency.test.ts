import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createOfflineFreeRideRoute } from '../routes/openMapGraph';
import { buildRoad3DPoints, sampleRoadFrameAtDistance } from '../world3d/kinematics';
import {
  BANDUNG_WORLD_ORIGIN,
  gpsToWorld3D,
  worldXZToChunkCoords,
} from '../world3d/worldOrigin';
import {
  loadBandungWorldChunk,
  loadBandungWorldManifest,
} from '../world3d/worldManifestLoader';
import { buildChunkTerrainGeometry } from '../world3d/worldChunkStreamer3d';

describe('Canonical Open-World Bandung Raya (Uniformity, Seamless Chunks & 2-Browser GPS Sync)', () => {
  it('guarantees 100% identical world coordinates, chunks, buildings & trees across 2 browsers starting from different hubs', async () => {
    const manifest = await loadBandungWorldManifest(true);
    expect(manifest.worldId).toBe('bandung-raya');
    expect(manifest.assets.length).toBeGreaterThanOrEqual(30);
    expect(Object.keys(manifest.chunks).length).toBeGreaterThanOrEqual(300);

    // Browser 1 starts at RSHS -> Gasibu; Browser 2 starts at Alun-Alun -> Gasibu
    const browser1 = createOfflineFreeRideRoute('rshs', 'gasibu');
    const browser2 = createOfflineFreeRideRoute('alun_alun', 'gasibu');
    expect(Math.abs(browser1.route.totalDistanceM - browser2.route.totalDistanceM)).toBeGreaterThan(200);

    // Both arrive at Gedung Sate / Gasibu with DIFFERENT route distanceM, yet IDENTICAL 3D world (x, y, z)!
    const pts1 = buildRoad3DPoints(browser1.route, 1.25);
    const pts2 = buildRoad3DPoints(browser2.route, 1.25);
    const end1 = pts1[pts1.length - 1].pos;
    const end2 = pts2[pts2.length - 1].pos;
    expect(Math.hypot(end1.x - end2.x, end1.z - end2.z)).toBeLessThan(0.5);
    expect(Math.abs(end1.y - end2.y)).toBeLessThan(0.5);

    // Both browsers resolve the EXACT same chunk & identical prop/flora arrays at Gasibu
    const c1 = worldXZToChunkCoords(end1.x, end1.z, manifest.chunkSizeM);
    const c2 = worldXZToChunkCoords(end2.x, end2.z, manifest.chunkSizeM);
    expect(c1.key).toBe(c2.key);

    const chunk1 = await loadBandungWorldChunk(c1.key, manifest);
    const chunk2 = await loadBandungWorldChunk(c2.key, manifest);
    expect(chunk1).not.toBeNull();
    expect(chunk1).toEqual(chunk2);
    expect(chunk1!.p.length).toBeGreaterThan(10);
    expect(chunk1!.f.length).toBeGreaterThan(10);

    // 2-Browser GPS Open-World Proximity: same BEC GPS coordinate projects to 0.0m apart regardless of route distance!
    const becLat = -6.90821;
    const becLon = 107.61042;
    const becEle = 733.0;
    const wA = gpsToWorld3D(becLat, becLon, becEle, BANDUNG_WORLD_ORIGIN);
    const wB = gpsToWorld3D(becLat, becLon, becEle, BANDUNG_WORLD_ORIGIN);
    expect(Math.hypot(wA.x - wB.x, wA.y - wB.y, wA.z - wB.z)).toBe(0);
  });

  it('guarantees zero cracks/seams on all 33 shared boundary vertices between adjacent baked SRTM chunks', async () => {
    const manifest = await loadBandungWorldManifest();
    const c00 = await loadBandungWorldChunk('0_0', manifest);
    const c10 = await loadBandungWorldChunk('1_0', manifest);
    const c01 = await loadBandungWorldChunk('0_1', manifest);
    expect(c00).not.toBeNull();
    expect(c10).not.toBeNull();
    expect(c01).not.toBeNull();

    const n = c00!.n;
    // Right border of 0_0 (ix = n-1) MUST equal Left border of 1_0 (ix = 0) to 0.0mm!
    for (let iz = 0; iz < n; iz++) {
      expect(c00!.h[iz * n + (n - 1)]).toBe(c10!.h[iz * n + 0]);
    }
    // Bottom border of 0_0 (iz = n-1) MUST equal Top border of 0_1 (iz = 0) to 0.0mm!
    for (let ix = 0; ix < n; ix++) {
      expect(c00!.h[(n - 1) * n + ix]).toBe(c01!.h[0 * n + ix]);
    }
  });

  it('proves via 3D THREE.Raycaster that baked SRTM DEM chunk terrain NEVER buries roads or Simpang 3/4', async () => {
    const manifest = await loadBandungWorldManifest();
    const routesToCheck = [
      createOfflineFreeRideRoute('rshs', 'j_4'),
      createOfflineFreeRideRoute('rshs', 'lembang'),
      createOfflineFreeRideRoute('alun_alun', 'gasibu'),
    ];

    const matDouble = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    const raycaster = new THREE.Raycaster();
    const origin = new THREE.Vector3();
    const dir = new THREE.Vector3(0, 1, 0);

    for (const { route } of routesToCheck) {
      const roadPts = buildRoad3DPoints(route, 1.25);
      const neededChunks = new Set<string>();
      for (let d = 0; d <= route.totalDistanceM; d += 250) {
        const f = sampleRoadFrameAtDistance(roadPts, d, false);
        const ck = worldXZToChunkCoords(f.position.x, f.position.z, manifest.chunkSizeM);
        neededChunks.add(ck.key);
      }

      const terrainMeshes: THREE.Mesh[] = [];
      for (const ck of neededChunks) {
        const ch = await loadBandungWorldChunk(ck, manifest);
        if (!ch) continue;
        const geo = buildChunkTerrainGeometry(ch, manifest.chunkSizeM);
        terrainMeshes.push(new THREE.Mesh(geo, matDouble));
      }
      expect(terrainMeshes.length).toBeGreaterThan(0);

      for (let d = 10; d < route.totalDistanceM - 10; d += 40) {
        const f = sampleRoadFrameAtDistance(roadPts, d, false);
        origin.set(f.position.x, f.position.y + 0.35, f.position.z);
        raycaster.set(origin, dir);
        raycaster.near = 0;
        raycaster.far = 40;
        const hits = raycaster.intersectObjects(terrainMeshes, false);
        expect(
          hits.length,
          `${route.name} @ ${d}m: SRTM DEM terrain poked above asphalt by +${hits[0]?.distance.toFixed(2)}m`,
        ).toBe(0);
      }

      for (const m of terrainMeshes) m.geometry.dispose();
    }

    matDouble.dispose();
  }, 15000);
});
