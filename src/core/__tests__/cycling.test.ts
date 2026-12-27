import { describe, expect, it } from 'vitest';
import {
  computeCadenceFromCrankDelta,
  computeSpeedFromWheelDelta,
  encodeFecBasicResistance,
  encodeFecTargetPower,
  encodeFecTrackResistance,
  encodeFtmsSimulationParameters,
  encodeFtmsTargetPower,
  encodeFtmsTargetResistance,
  encodeWahooSimGrade,
  encodeWahooTargetPower,
  encodeWahooUnlock,
  parseCscMeasurement,
  parseCyclingPowerMeasurement,
  parseFecPacket,
  parseFtmsControlResponse,
  parseHeartRateMeasurement,
  parseIndoorBikeData,
} from '../ble/parsers';
import { getRouteStateAtDistance, parseGpxToRoute, solveSpeedMs } from '../physics';
import { calculateIntensityFactor, calculateNormalizedPower, calculateTSS, summarizeActivity } from '../analytics';
import { estimateWorkoutMetrics, evaluateWorkoutAtTime, flattenWorkoutBlocks } from '../workout/engine';
import { parseZwoToWorkout, workoutToZwo } from '../workout/zwo';
import { PRESET_WORKOUTS } from '../workout/presets';
import { PRESET_ROUTES } from '../routes/presets';
import { exportActivityToTcx } from '../export/tcx';
import { computeFitCrc, exportActivityToFit } from '../export/fit';
import { SensorManager } from '../ble/sensorManager';
import type { ActivityRecord } from '../../types/cycling';

describe('BLE GATT Parsers & FTMS Encoders', () => {
  it('parses FTMS Indoor Bike Data (0x2AD2) with speed, cadence, power, and HR', () => {
    // Flags: bit 0 = 0 (Instantaneous Speed present), bit 2 (Cadence), bit 6 (Power), bit 9 (HR)
    const flags = 0x0004 | 0x0040 | 0x0200;
    const buf = new ArrayBuffer(2 + 2 + 2 + 2 + 1);
    const v = new DataView(buf);
    v.setUint16(0, flags, true);
    v.setUint16(2, 3250, true); // 32.50 km/h
    v.setUint16(4, 180, true); // 90.0 RPM (0.5 resolution)
    v.setInt16(6, 245, true); // 245 W
    v.setUint8(8, 152); // 152 BPM

    const parsed = parseIndoorBikeData(v);
    expect(parsed.speedKmh).toBe(32.5);
    expect(parsed.cadenceRpm).toBe(90);
    expect(parsed.powerW).toBe(245);
    expect(parsed.heartRateBpm).toBe(152);
  });

  it('parses CPS Cycling Power Measurement (0x2A63) with crank revolution data', () => {
    // Flags: bit 5 = Crank Revolution Data present
    const buf = new ArrayBuffer(8);
    const v = new DataView(buf);
    v.setUint16(0, 0x0020, true);
    v.setInt16(2, 310, true);
    v.setUint16(4, 1200, true);
    v.setUint16(6, 4096, true);

    const parsed = parseCyclingPowerMeasurement(v);
    expect(parsed.powerW).toBe(310);
    expect(parsed.cumulativeCrankRevs).toBe(1200);
    expect(parsed.lastCrankEventTime).toBe(4096);
  });

  it('parses CSC Measurement (0x2A5B) and computes cadence & wheel speed with 16-bit rollover', () => {
    const buf = new ArrayBuffer(1 + 6 + 4);
    const v = new DataView(buf);
    v.setUint8(0, 0x03); // Wheel + Crank present
    v.setUint32(1, 100, true);
    v.setUint16(5, 65000, true);
    v.setUint16(7, 65535, true);
    v.setUint16(9, 65000, true);

    const parsed = parseCscMeasurement(v);
    expect(parsed.cumulativeWheelRevs).toBe(100);
    expect(parsed.cumulativeCrankRevs).toBe(65535);

    // 1.5 crank revs in 1.0 sec (1024 ticks) = 90 RPM (testing 16-bit rollover across 65535 -> 2)
    const s0 = computeCadenceFromCrankDelta(undefined, 65535, 65000, 1000);
    const s1 = computeCadenceFromCrankDelta(s0.nextState, 2, (65000 + 2048) & 0xffff, 3000);
    expect(s1.rpm).toBe(90);

    // 5 wheel revs * 2.105m = 10.525m in 1.0 sec -> 37.9 km/h
    const w0 = computeSpeedFromWheelDelta(undefined, 100, 1000, 2105, 1000, 1024);
    const w1 = computeSpeedFromWheelDelta(w0.nextState, 105, 2024, 2105, 2000, 1024);
    expect(w1.speedKmh).toBeCloseTo(37.9, 1);
  });

  it('parses HRS Heart Rate Measurement (0x2A37) for both 8-bit and 16-bit packets', () => {
    const buf8 = new Uint8Array([0x00, 148]);
    expect(parseHeartRateMeasurement(new DataView(buf8.buffer)).heartRateBpm).toBe(148);

    const buf16 = new ArrayBuffer(3);
    const v16 = new DataView(buf16);
    v16.setUint8(0, 0x01);
    v16.setUint16(1, 192, true);
    expect(parseHeartRateMeasurement(v16).heartRateBpm).toBe(192);
  });

  it('encodes FTMS ERG (0x05), SIM (0x11), Resistance (0x04) commands accurately', () => {
    const erg = encodeFtmsTargetPower(235);
    expect(erg.byteLength).toBe(3);
    expect(erg[0]).toBe(0x05);
    expect(new DataView(erg.buffer).getInt16(1, true)).toBe(235);

    const sim = encodeFtmsSimulationParameters({ windSpeedMs: 0, gradePct: -4.5, crr: 0.004, cw: 0.51 });
    expect(sim.byteLength).toBe(7);
    expect(sim[0]).toBe(0x11);
    expect(new DataView(sim.buffer).getInt16(3, true)).toBe(-450);
    expect(sim[5]).toBe(40);
    expect(sim[6]).toBe(51);

    const res = encodeFtmsTargetResistance(50, 100);
    expect(Array.from(res)).toEqual([0x04, 50]);

    const resp = parseFtmsControlResponse(new DataView(new Uint8Array([0x80, 0x05, 0x01]).buffer));
    expect(resp).toEqual({ requestOpCode: 0x05, resultCode: 0x01, success: true });
  });

  it('encodes & parses ANT+ FE-C over BLE and Wahoo Control frames accurately', () => {
    const fecErg = encodeFecTargetPower(200);
    expect(fecErg.length).toBe(13);
    expect(fecErg[0]).toBe(0xa4);
    expect(fecErg[4]).toBe(0x31);
    // 200W * 4 = 800 (0x0320)
    expect(fecErg[10] | (fecErg[11] << 8)).toBe(800);
    let xor = 0;
    for (let i = 0; i < 12; i++) xor ^= fecErg[i];
    expect(fecErg[12]).toBe(xor);

    const fecSim = encodeFecTrackResistance(5.0, 0.004);
    expect(fecSim[4]).toBe(0x33);
    // (5 + 200) / 0.01 = 20500
    expect(fecSim[9] | (fecSim[10] << 8)).toBe(20500);

    const fecRes = encodeFecBasicResistance(60);
    expect(fecRes[4]).toBe(0x30);
    expect(fecRes[11]).toBe(120);

    // FE-C Page 25 (0x19) Specific Trainer Data: cadence 92 RPM, power 275 W (0x113)
    const rx = new Uint8Array([0xa4, 0x09, 0x4e, 0x05, 0x19, 0x01, 92, 0, 0, 0x13, 0x01, 0x00, 0x00]);
    expect(parseFecPacket(new DataView(rx.buffer))).toEqual({ cadenceRpm: 92, powerW: 275 });

    expect(Array.from(encodeWahooUnlock())).toEqual([0x20, 0xee, 0xfc]);
    expect(Array.from(encodeWahooTargetPower(250))).toEqual([0x42, 250, 0]);
    const wSim = encodeWahooSimGrade(0);
    expect(wSim[0]).toBe(0x46);
    expect(wSim[1] | (wSim[2] << 8)).toBe(32768);
  });
});

describe('Cycling Physics & Route Engine', () => {
  it('computes realistic cycling speed on flat vs steep climb', () => {
    const flatKmh =
      solveSpeedMs({
        powerW: 220,
        gradePct: 0,
        riderWeightKg: 70,
        bikeWeightKg: 8.5,
        cda: 0.32,
        crr: 0.004,
      }) * 3.6;

    const climbKmh =
      solveSpeedMs({
        powerW: 220,
        gradePct: 8,
        riderWeightKg: 70,
        bikeWeightKg: 8.5,
        cda: 0.32,
        crr: 0.004,
      }) * 3.6;

    expect(flatKmh).toBeGreaterThan(31);
    expect(flatKmh).toBeLessThan(38);
    expect(climbKmh).toBeGreaterThan(10);
    expect(climbKmh).toBeLessThan(15);
  });

  it('interpolates preset route state and loops properly', () => {
    const loopRoute = PRESET_ROUTES.find((r) => r.loopable)!;
    const half = getRouteStateAtDistance(loopRoute, loopRoute.totalDistanceM / 2);
    expect(half.lapNumber).toBe(1);
    expect(half.progressPct).toBeCloseTo(50, 0);

    const lap2 = getRouteStateAtDistance(loopRoute, loopRoute.totalDistanceM + 500);
    expect(lap2.lapNumber).toBe(2);
    expect(lap2.lapDistanceM).toBeCloseTo(500, 0);
  });

  it('interpolates real GPS coordinates, heading, and landmarks on RSHS -> Lembang route', () => {
    const rshsLembang = PRESET_ROUTES.find((r) => r.id === 'preset-rshs-lembang')!;
    expect(rshsLembang).toBeDefined();
    expect(rshsLembang.totalDistanceM).toBeGreaterThan(13000);
    expect(rshsLembang.elevationGainM).toBeGreaterThan(450);

    const atStart = getRouteStateAtDistance(rshsLembang, 100);
    expect(atStart.lat).toBeCloseTo(-6.898, 2);
    expect(atStart.lon).toBeCloseTo(107.599, 2);
    expect(atStart.headingDeg).toBeDefined();
    expect(atStart.nextLandmark?.name).toContain('Paris Van Java');

    const nearLedeng = getRouteStateAtDistance(rshsLembang, 5000);
    expect(nearLedeng.nextLandmark?.name).toContain('Terminal Ledeng');
  });

  it('parses GPX XML into a normalized Route with elevation gain', () => {
    const gpx = `<?xml version="1.0" encoding="UTF-8"?>
      <gpx version="1.1"><trk><name>Test Hill</name><trkseg>
        <trkpt lat="-6.9000" lon="107.6000"><ele>700</ele></trkpt>
        <trkpt lat="-6.9010" lon="107.6000"><ele>708</ele></trkpt>
        <trkpt lat="-6.9020" lon="107.6000"><ele>718</ele></trkpt>
      </trkseg></trk></gpx>`;
    const route = parseGpxToRoute(gpx);
    expect(route.name).toBe('Test Hill');
    expect(route.totalDistanceM).toBeGreaterThan(200);
    expect(route.elevationGainM).toBe(18);
  });
});

describe('Workout Engine, ZWO Roundtrip & Analytics', () => {
  it('flattens intervals, evaluates ramps with intensity bias, and estimates TSS/IF', () => {
    const sweetSpot = PRESET_WORKOUTS.find((w) => w.id === 'preset-sweetspot-2x15')!;
    const segs = flattenWorkoutBlocks(sweetSpot.blocks);
    // Warmup(1) + Steady(1) + Intervals 2x(on+off = 4) + Cooldown(1) = 7 segments
    expect(segs.length).toBe(7);

    const midWork = evaluateWorkoutAtTime(segs, 600 + 100, 200, 105);
    expect(midWork.targetPowerW).toBe(Math.round(200 * 0.9 * 1.05));

    const est = estimateWorkoutMetrics(sweetSpot, 200);
    expect(est.totalDurationSec).toBe(3300);
    expect(est.estimatedIF).toBeGreaterThan(0.75);
    expect(est.estimatedTSS).toBeGreaterThan(50);
  });

  it('round-trips Workout -> .ZWO XML -> Workout accurately', () => {
    const src = PRESET_WORKOUTS[2]; // Sweet Spot 2x15m
    const xml = workoutToZwo(src, 220);
    expect(xml).toContain('<IntervalsT');
    const parsed = parseZwoToWorkout(xml);
    expect(parsed.name).toBe(src.name);
    expect(parsed.blocks.length).toBe(src.blocks.length);
    expect(parsed.blocks[2].type).toBe('intervals');
    expect(parsed.blocks[2].repeat).toBe(2);
  });

  it('calculates NP, IF, TSS and exports valid .TCX and .FIT binary with valid CRCs', () => {
    const points = Array.from({ length: 120 }, (_, i) => ({
      timestamp: 1735000000000 + i * 1000,
      elapsedSec: i + 1,
      powerW: i < 60 ? 180 : 260,
      cadenceRpm: 90,
      heartRateBpm: 150,
      speedKmh: 34,
      distanceM: (i + 1) * (34 / 3.6),
      elevationM: 100 + i * 0.2,
      gradePct: 2,
    }));

    const np = calculateNormalizedPower(points.map((p) => p.powerW));
    expect(np).toBeGreaterThan(220);
    expect(calculateIntensityFactor(220, 220)).toBe(1);
    expect(calculateTSS(3600, 220, 220)).toBe(100);

    const summary = summarizeActivity(points, 220, 188);
    const act: ActivityRecord = {
      id: 'act-test',
      title: 'Test Session',
      mode: 'erg',
      startedAt: 1735000000000,
      endedAt: 1735000120000,
      ftpAtRide: 220,
      summary,
      points,
    };

    const tcx = exportActivityToTcx(act);
    expect(tcx).toContain('<TrainingCenterDatabase');
    expect(tcx).toContain('<ns3:Watts>260</ns3:Watts>');

    const fit = exportActivityToFit(act);
    expect(fit[0]).toBe(14); // 14-byte header
    expect(String.fromCharCode(fit[8], fit[9], fit[10], fit[11])).toBe('.FIT');
    const expectedHeaderCrc = computeFitCrc(fit, 0, 12);
    const storedHeaderCrc = fit[12] | (fit[13] << 8);
    expect(storedHeaderCrc).toBe(expectedHeaderCrc);

    const expectedFileCrc = computeFitCrc(fit, 0, fit.length - 2);
    const storedFileCrc = fit[fit.length - 2] | (fit[fit.length - 1] << 8);
    expect(storedFileCrc).toBe(expectedFileCrc);
  });
});

describe('SensorManager & Virtual Trainer Simulator Integration', () => {
  it('connects simulator, auto-assigns roles, streams telemetry, and sends ERG/SIM/RES commands', async () => {
    const manager = new SensorManager();
    const dev = await manager.connectSimulator(2105);
    expect(dev.connected).toBe(true);
    expect(dev.capabilities).toEqual(['ftms', 'cps', 'csc', 'hrs']);

    const snap = manager.getSnapshot();
    expect(snap.assignments.controllable).toBe(dev.id);
    expect(snap.assignments.power).toBe(dev.id);
    expect(snap.assignments.cadence).toBe(dev.id);
    expect(snap.assignments.heartRate).toBe(dev.id);

    await manager.sendErgTargetPower(210, { force: true });
    expect(manager.getSnapshot().lastCommandLabel).toBe('ERG 210 W');

    await manager.sendSimParameters({ gradePct: 6.5 }, { force: true });
    expect(manager.getSnapshot().lastCommandLabel).toBe('SIM +6.5%');

    await manager.sendResistanceLevel(45, { force: true });
    expect(manager.getSnapshot().lastCommandLabel).toBe('RES 45%');

    // Wait slightly over 1 simulator tick (500ms) to confirm live telemetry streams into merged state
    await new Promise((resolve) => setTimeout(resolve, 600));
    const live = manager.getSnapshot().merged;
    expect(live.powerW).toBeGreaterThan(0);
    expect(live.cadenceRpm).toBeGreaterThan(0);
    expect(live.heartRateBpm).toBeGreaterThan(60);

    await manager.disconnect(dev.id);
    expect(manager.getSnapshot().devices.length).toBe(0);
    expect(manager.getSnapshot().assignments.controllable).toBeNull();
  });
});
