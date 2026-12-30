import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRESET_ROUTES } from '../routes/presets';
import { buildRoad3DPoints, sampleRoadFrameAtDistance } from '../world3d/kinematics';
import { computeRoadBankSideCaps, type Road3DVisual } from '../world3d/routeTo3dSpline';
import {
  ASIA_3D_ASSETS_CREDIT,
  classifyRouteElevationZone,
  SCENERY_ASSETS,
} from '../world3d/sceneryCatalog';
import {
  computeGeoLandmarkPlacements,
  headingDegToThreeYaw,
} from '../world3d/geoLandmarkPlacer3d';
import { computeRoadsideSceneryPlacements } from '../world3d/buildingPlacer3d';
import type { Route } from '../../types/cycling';

function createHeadlessRoadVisual(route: Route): Road3DVisual {
  const roadPoints = buildRoad3DPoints(route, 1.25);
  const totalDistanceM = route.totalDistanceM;
  const sampleGeometryFrame = (distanceM: number) =>
    sampleRoadFrameAtDistance(roadPoints, Math.max(0, Math.min(totalDistanceM, distanceM)), false);

  const stepM = 12;
  const samples: Array<{ dist: number; frame: ReturnType<typeof sampleGeometryFrame> }> = [];
  for (let d = 0; d <= Math.min(totalDistanceM, 30000); d += stepM) {
    samples.push({ dist: d, frame: sampleGeometryFrame(d) });
  }
  const { leftCaps, rightCaps, isClearOfRoad } = computeRoadBankSideCaps(samples, 3.85, 130);

  return {
    group: null as unknown as Road3DVisual['group'],
    roadPoints,
    totalDistanceM,
    loopable: Boolean(route.loopable),
    updateChevrons: () => {},
    sampleFrame: sampleGeometryFrame,
    sampleGeometryFrame,
    isClearOfRoad,
    getSideCapAt: (distanceM: number, side: -1 | 1) => {
      const idx = Math.max(0, Math.min(samples.length - 1, Math.round(distanceM / stepM)));
      return side === -1 ? leftCaps[idx] : rightCaps[idx];
    },
    dispose: () => {},
  };
}

describe('Asia 3D Assets Scenery Catalog & Geo-Landmark Integration', () => {
  it('contains all 47 curated assets with valid 1:1 metric dimensions and CC BY 4.0 credit', () => {
    expect(SCENERY_ASSETS.length).toBe(47);
    const core = SCENERY_ASSETS.filter((a) => a.tier === 'core');
    const extra = SCENERY_ASSETS.filter((a) => a.tier === 'extra');
    expect(core.length).toBe(11);
    expect(extra.length).toBe(36);
    expect(ASIA_3D_ASSETS_CREDIT.packLine).toContain('CC BY 4.0');
    expect(ASIA_3D_ASSETS_CREDIT.osmLine).toContain('OpenStreetMap');

    for (const a of SCENERY_ASSETS) {
      expect(a.sizeM.w).toBeGreaterThan(0);
      expect(a.sizeM.d).toBeGreaterThan(0);
      expect(a.sizeM.h).toBeGreaterThan(0);
      expect(a.footprintRadiusM).toBeGreaterThan(0);
      expect(a.bytes).toBeLessThan(600_000); // every single Draco+WebP GLB < 600 KB
    }
  });

  it('maps OSM compass heading_deg accurately to Three.js +Z-forward rotation.y', () => {
    // 0 deg = North (-Z): +Z rotated by PI -> (0, 0, -1)
    expect(headingDegToThreeYaw(0)).toBeCloseTo(Math.PI, 5);
    // 90 deg = East (+X): +Z rotated by +PI/2 -> (+1, 0, 0)
    expect(headingDegToThreeYaw(90)).toBeCloseTo(Math.PI / 2, 5);
    // 180 deg = South (+Z): +Z rotated by 0 -> (0, 0, +1)
    expect(headingDegToThreeYaw(180)).toBeCloseTo(0, 5);
    // 270 deg = West (-X): +Z rotated by -PI/2 -> (-1, 0, 0)
    expect(headingDegToThreeYaw(270)).toBeCloseTo(-Math.PI / 2, 5);

    // Gedung Sate (358.8 deg -> almost due North toward Gasibu)
    const gsYaw = headingDegToThreeYaw(358.8);
    expect(Math.cos(gsYaw)).toBeLessThan(-0.99); // faces -Z (North)
    expect(Math.sin(gsYaw)).toBeLessThan(0); // slightly West of North
  });

  it('geo-pins Gedung Sate at exact 1:1 scale on Bandung Gasibu routes without road overlap', () => {
    const landmarks = SCENERY_ASSETS.filter((a) => a.kind === 'landmark');

    for (const routeId of ['preset-bandung-cartil', 'preset-bandung-kbp-gasibu', 'preset-bandung-jatinangor']) {
      const route = PRESET_ROUTES.find((r) => r.id === routeId)!;
      expect(route).toBeDefined();
      const road = createHeadlessRoadVisual(route);
      const placed = computeGeoLandmarkPlacements(route, road, landmarks);

      const gs = placed.find((p) => p.spec.id === 'gedung_sate');
      expect(gs, `Expected gedung_sate on ${routeId}`).toBeDefined();
      expect(gs!.scale).toBe(1.0);
      expect(gs!.nearestRoadDistM).toBeLessThan(350);
      // Verify road clearance so asphalt never cuts through the building core
      expect(road.isClearOfRoad(gs!.x, gs!.z, 38)).toBe(true);
    }

    // Synthetic non-GPS route should return zero geo-landmarks safely
    const flat = PRESET_ROUTES.find((r) => r.id === 'preset-flat-tempo-loop')!;
    const flatRoad = createHeadlessRoadVisual(flat);
    expect(computeGeoLandmarkPlacements(flat, flatRoad, landmarks)).toEqual([]);
  });

  it('places roadside buildings at strict 1:1 scale with zero overlaps and biome zoning on RSHS -> Lembang', () => {
    const route = PRESET_ROUTES.find((r) => r.id === 'preset-rshs-lembang')!;
    expect(classifyRouteElevationZone(720, route)).toBe('urban');
    expect(classifyRouteElevationZone(840, route)).toBe('suburban');
    expect(classifyRouteElevationZone(1150, route)).toBe('highland');

    const road = createHeadlessRoadVisual(route);
    const landmarks = computeGeoLandmarkPlacements(
      route,
      road,
      SCENERY_ASSETS.filter((a) => a.kind === 'landmark'),
    );

    // Low quality produces zero GLB placements (uses lightweight procedural fallback)
    expect(computeRoadsideSceneryPlacements(route, road, 'low', SCENERY_ASSETS, landmarks)).toEqual([]);

    const highPlaced = computeRoadsideSceneryPlacements(route, road, 'high', SCENERY_ASSETS, landmarks);
    expect(highPlaced.length).toBeGreaterThan(40);

    // Every single placement uses exact 1:1 metric scale and respects road clearance
    const buildings = highPlaced.filter((p) => p.spec.kind === 'building');
    expect(buildings.length).toBeGreaterThan(20);
    for (const b of buildings) {
      expect(b.scale).toBe(1.0);
      expect(road.isClearOfRoad(b.x, b.z, 3.85 + 1.5)).toBe(true);
    }

    // Verify pairwise non-overlap among placed buildings
    for (let i = 0; i < buildings.length; i++) {
      for (let j = i + 1; j < buildings.length; j++) {
        const a = buildings[i];
        const b = buildings[j];
        const d = Math.hypot(a.x - b.x, a.z - b.z);
        expect(d).toBeGreaterThanOrEqual(a.spec.footprintRadiusM + b.spec.footprintRadiusM + 2.0);
      }
    }

    // Verify multiple distinct Indonesian building types appear along the climb
    const uniqueBuildingIds = new Set(buildings.map((b) => b.spec.id));
    expect(uniqueBuildingIds.size).toBeGreaterThanOrEqual(6);
  });

  it('keeps Gedung Sate plaza clear of random roadside buildings on Gedung Sate -> Cartil', () => {
    const route = PRESET_ROUTES.find((r) => r.id === 'preset-bandung-cartil')!;
    const road = createHeadlessRoadVisual(route);
    const landmarks = computeGeoLandmarkPlacements(
      route,
      road,
      SCENERY_ASSETS.filter((a) => a.kind === 'landmark'),
    );
    const gs = landmarks.find((l) => l.spec.id === 'gedung_sate')!;
    expect(gs).toBeDefined();

    const placed = computeRoadsideSceneryPlacements(route, road, 'high', SCENERY_ASSETS, landmarks);
    for (const p of placed) {
      const d = Math.hypot(p.x - gs.x, p.z - gs.z);
      expect(d).toBeGreaterThanOrEqual(gs.exclusionRadiusM);
    }
  });

  it('validates every scenery GLB binary on disk (no missing files, valid glTF header, no unsupported KTX2)', () => {
    const sceneryDir = path.resolve(process.cwd(), 'public', 'models', 'scenery');
    for (const asset of SCENERY_ASSETS) {
      const fullPath = path.join(sceneryDir, asset.file);
      expect(fs.existsSync(fullPath), `Missing scenery GLB: ${asset.file}`).toBe(true);
      const buf = fs.readFileSync(fullPath);
      expect(buf.toString('utf8', 0, 4)).toBe('glTF');
      const jsonLen = buf.readUInt32LE(12);
      const gltf = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8')) as {
        meshes?: unknown[];
        extensionsRequired?: string[];
      };
      expect((gltf.meshes ?? []).length).toBeGreaterThan(0);
      expect(gltf.extensionsRequired ?? []).not.toContain('KHR_texture_basisu');
    }
  });

  it('places utility poles consistently on one side at exact 30m intervals and keeps traffic light poles off asphalt', () => {
    const route = PRESET_ROUTES.find((r) => r.id === 'preset-bandung-kbp-gasibu') ?? PRESET_ROUTES[0];
    const road = createHeadlessRoadVisual(route);
    const landmarks = computeGeoLandmarkPlacements(
      route,
      road,
      SCENERY_ASSETS.filter((a) => a.kind === 'landmark'),
    );
    const placed = computeRoadsideSceneryPlacements(route, road, 'high', SCENERY_ASSETS, landmarks);
    const poles = placed.filter((p) => p.spec.id === 'utility_pole');
    expect(poles.length).toBeGreaterThan(0);

    for (let i = 0; i < poles.length; i++) {
      const p = poles[i];
      // Exact 30m station spacing matching utility_pole.glb 30m (-15m..+15m) cable span
      expect(p.distanceM % 30).toBe(0);
      // Pole stays consistently on left verge (side = -1)
      const f = road.sampleGeometryFrame(p.distanceM);
      const signedLat = (p.x - f.position.x) * f.right.x + (p.z - f.position.z) * f.right.z;
      expect(signedLat).toBeLessThan(-5.0);
      // Never overlaps adjacent pole
      if (i > 0) {
        const prev = poles[i - 1];
        expect(Math.hypot(p.x - prev.x, p.z - prev.z)).toBeGreaterThanOrEqual(27.5);
      }
      expect(road.isClearOfRoad(p.x, p.z, 3.85 + 1.0)).toBe(true);
    }

    // Verify every traffic_light vertical concrete base (local X = -2.53m) stays completely off asphalt!
    const lights = placed.filter((p) => p.spec.id === 'traffic_light');
    for (const tl of lights) {
      const cosY = Math.cos(tl.yaw);
      const sinY = Math.sin(tl.yaw);
      const poleX = tl.x + cosY * -2.53;
      const poleZ = tl.z - sinY * -2.53;
      expect(road.isClearOfRoad(poleX, poleZ, 3.85 + 0.9)).toBe(true);
    }
  });
});
