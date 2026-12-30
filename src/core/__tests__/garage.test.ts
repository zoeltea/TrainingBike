import { describe, expect, it } from 'vitest';
import {
  bikes,
  wheels,
  equipment,
  packAppearance,
  unpackAppearance,
  presets,
  withGarage,
  draftMultiplier,
  resolveGlbAssetSpec,
} from '../garage/catalog';
import { DEFAULT_RIDER_PROFILE } from '../../db/database';
import { mergeGarage, buildOwnerScopedSyncPayload } from '../online/syncEngine';
import { solveSpeedMs } from '../physics';
import { evaluateAeroState } from '../aerodynamics';
import { bankAngle } from '../world3d/kinematics';
const kits = bikes.flatMap((b) =>
  wheels
    .filter((w) => w.types.includes(b.type))
    .map((w) => equipment({ bikeModelId: b.id, wheelsetId: w.id })),
);
describe('Garage', () => {
  it('normalizes old profiles without losing manual values', () => {
    const profile = withGarage(DEFAULT_RIDER_PROFILE);
    expect(profile.bikeSetup?.bikeModelId).toBe('polygon-helios-a8x');
    expect(profile.bikeWeightKg).toBe(DEFAULT_RIDER_PROFILE.bikeWeightKg);
    expect(equipment({ bikeModelId: 'scott-spark-rc', wheelsetId: 'zipp-858-super9' }).wheel.types).toContain(
      'mtb_xc',
    );
  });
  it('combines every compatible wheel and frame', () => {
    expect(bikes).toHaveLength(17);
    expect(wheels).toHaveLength(13);
    expect(kits).toHaveLength(103);
    for (const { bike, wheel, physics, aero, climb } of kits) {
      expect(physics.bikeWeightKg).toBeCloseTo(bike.weightKg + wheel.deltaWeightKg);
      expect(physics.cda).toBeCloseTo(bike.cda + wheel.deltaCda);
      expect(physics.crr).toBeCloseTo(bike.crr + wheel.deltaCrr);
      expect(aero).toBe(Math.round((bike.aero + wheel.aero) / 2));
      expect(climb).toBe(Math.round((bike.climb + wheel.climb) / 2));
      expect(physics.wheelCircumferenceMm).toBe(
        bike.type === 'mtb_xc' ? 2310 : bike.type === 'gravel' ? 2200 : 2105,
      );
    }

    // Verify 100% Modular GLB asset mapping across ALL 17 bikes (including Gravel & MTB XC!)
    const colnago = equipment({ bikeModelId: 'colnago-y1rs', wheelsetId: 'trispoke-disc' });
    const colSpec = resolveGlbAssetSpec(colnago);
    expect(colSpec.useGlb).toBe(true);
    expect(colSpec.framesetFile).toBe('frameset_colnago_y1rs.glb');
    expect(colSpec.wheelsetFile).toBe('wheelset_tt_trispoke_disc.glb');
    expect(colSpec.frameDecalFile).toBe('decal_frame_colnago.png');

    for (const k of kits) {
      expect(resolveGlbAssetSpec(k).useGlb).toBe(true);
    }
    const mtbSpec = resolveGlbAssetSpec(equipment({ bikeModelId: 'polygon-syncline-c5' }));
    expect(mtbSpec.wheelsetFile).toBe('wheelset_24mm_climbing.glb');
    const gravelSpec = resolveGlbAssetSpec(equipment({ bikeModelId: 'polygon-tambora-g8x' }));
    expect(gravelSpec.wheelsetFile).toBe('wheelset_35mm_allround.glb');
  });
  it('ranks solo bikes at 220 W for a 70 kg rider', () => {
    for (const gradePct of [0, 7, 8, 9, 10]) {
      const speed = (k: (typeof kits)[number]) =>
        solveSpeedMs({ ...k.physics, gradePct, powerW: 220, riderWeightKg: 70 });
      const best = [...kits].sort((a, b) => speed(b) - speed(a))[0];
      if (gradePct === 0) {
        expect(best.bike.type).toBe('tt_triathlon');
        for (const tt of bikes.filter((b) => b.type === 'tt_triathlon'))
          expect(Math.max(...kits.filter((k) => k.bike === tt).map(speed))).toBeGreaterThan(
            Math.max(...kits.filter((k) => k.bike.type !== 'tt_triathlon').map(speed)),
          );
      } else {
        expect(best.bike.id).toBe('specialized-aethos');
        expect(best.wheel.id).toBe('lightweight-meilenstein');
      }
    }
  });
  it('prevents residual TT draft and scales MTB drafting', () => {
    const params = {
      speedKmh: 33,
      cda: 0.32,
      riderWeightKg: 70,
      bikeWeightKg: 8,
      wind: { speedKmh: 0, gustKmh: 0, fromDeg: 0, preset: 'calm' as const },
      playerDistanceM: 50,
      playerLaneM: 0,
      candidates: [{ id: 'ahead', distanceM: 53, laneOffsetM: 0 }],
    };
    const solo = evaluateAeroState({
      ...params,
      prevDraftFactor: 0.44,
      draftMultiplier: draftMultiplier('tt_triathlon'),
    });
    expect(solo.draftFactor).toBe(0);
    expect(
      evaluateAeroState({ ...params, draftMultiplier: draftMultiplier('mtb_xc') }).draftFactor,
    ).toBeCloseTo(evaluateAeroState(params).draftFactor * 0.85, 2);
    expect(bankAngle({ x: 0, z: 1 }, { x: 1, z: 0 }, 80)).toBeCloseTo((-16 * Math.PI) / 180);
  });
  it('preserves every appearance and syncs newer Garage data only', () => {
    for (const { setup } of kits)
      for (const avatar of Object.values(presets)) {
        const profile = withGarage({
          ...DEFAULT_RIDER_PROFILE,
          avatar,
          bikeSetup: setup,
          garageUpdatedAt: 123,
        });
        const wire = packAppearance(profile);
        expect(JSON.stringify(wire).length).toBeLessThan(80);
        const restored = unpackAppearance(wire, setup.frameColor);
        expect(restored.avatar).toEqual(avatar);
        expect(packAppearance(restored)).toEqual(wire);
      }
    const profile = withGarage({
      ...DEFAULT_RIDER_PROFILE,
      bikeSetup: kits[0].setup,
      avatar: presets.hijab_cyclist,
      garageUpdatedAt: 123,
    });
    const { payload } = buildOwnerScopedSyncPayload({
      profile,
      userId: 'test',
      activities: [],
      routes: [],
      workouts: [],
      trainingPlans: [],
      savedLocations: [],
    });
    expect(mergeGarage(DEFAULT_RIDER_PROFILE, payload.profile).bikeSetup).toEqual(profile.bikeSetup);
    expect(mergeGarage(DEFAULT_RIDER_PROFILE, payload.profile).avatar).toEqual(profile.avatar);
    expect(mergeGarage(profile, {})).toBe(profile);
  });
});
