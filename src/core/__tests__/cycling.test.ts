import { describe, expect, it } from 'vitest';
import {
  computeCadenceFromCrankDelta,
  computeSpeedFromWheelDelta,
  encodeFecBasicResistance,
  encodeFecTargetPower,
  encodeFecTrackResistance,
  encodeFecWindResistance,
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
import {
  computeSyntheticRouteHeadingDeg,
  getRouteStateAtDistance,
  parseGpxToRoute,
  solveSpeedMs,
} from '../physics';
import { computeDraftFactor, evaluateAeroState, projectWindComponents } from '../aerodynamics';
import { buildOwnerScopedSyncPayload, uploadActivityTelemetry } from '../online/syncEngine';
import { realtimeClient } from '../online/realtimeClient';
import { resolvePowerSensorSource } from '../../store/useAppStore';
import { calculateIntensityFactor, calculateNormalizedPower, calculateTSS, summarizeActivity } from '../analytics';
import { estimateWorkoutMetrics, evaluateWorkoutAtTime, flattenWorkoutBlocks } from '../workout/engine';
import { parseZwoToWorkout, workoutToZwo } from '../workout/zwo';
import { PRESET_WORKOUTS } from '../workout/presets';
import { PRESET_ROUTES } from '../routes/presets';
import { exportActivityToTcx } from '../export/tcx';
import { exportActivityToGpx } from '../export/gpx';
import { computeFitCrc, exportActivityToFit, fitSemicirclesToDegrees } from '../export/fit';
import {
  enrichActivityWithRouteGps,
  findBestGpsRouteForActivity,
  inspectActivityGps,
} from '../export/gpsEnricher';
import { SensorManager } from '../ble/sensorManager';
import { getGradientTheme, interpolateGradientHex } from '../world3d/gradientTheme';
import * as THREE from 'three';
import {
  buildRoad3DPoints,
  computeRightHandedForwardBasis,
  sampleRoadFrameAtDistance,
  shouldRideOutOfSaddle,
  solveCyclistLegIK2D,
} from '../world3d/kinematics';
import { buildRoadSurfaceGeometries, computeRoadBankSideCaps } from '../world3d/routeTo3dSpline';
import { buildBandungOpenWorldNetwork3D } from '../world3d/bandungOpenWorld3d';
import { BANDUNG_WORLD_ORIGIN, gpsToWorld3D } from '../world3d/worldOrigin';
import { signedLoopDeltaM, stepRemoteRiderDistancePLL } from '../world3d/remoteRiders3d';
import {
  buildNearbyRiderEntries,
  createInitialBotStates,
  getBotCountForDensity,
  stepBotStates,
} from '../world3d/botPeloton3d';
import {
  appendJunctionToFreeRideRoute,
  autoContinueFreeRideRoute,
  createOfflineFreeRideRoute,
  getOutgoingJunctionChoices,
  getUpcomingFreeRideJunction,
  performUTurnOnRoute,
  rerouteAtFreeRideJunction,
} from '../routes/openMapGraph';
import {
  computeRoutePointsWithLocalDem,
  loadLocalDemGrid,
  sampleLocalElevationM,
} from '../routes/localDem';
import {
  buildSavedLocationFromSearch,
  classifyBandungRegion,
  findExistingMatchingLocation,
} from '../routes/locationClassifier';
import { buildMultiStopOsrmCoords } from '../routes/onlineBuilder';
import { RSHS_LEMBANG_POINTS } from '../routes/rshsLembangData';
import { BANDUNG_JUNCTION_NODES, BANDUNG_OPEN_EDGES, BANDUNG_OPEN_NODES } from '../routes/bandungNetworkData';
import { exportRoutesToTbMap, parseTbMapFile } from '../routes/offlineMapPack';
import {
  PLAN_FOCUS_LIST,
  estimateFtpFromTestActivity,
  generateTrainingPlan,
  getPlanCompletionStats,
} from '../plans/planEngine';
import {
  buildStravaAuthorizeUrl,
  buildStravaUploadDescription,
  formatAthleteName,
  isStravaTokenExpired,
  uint8ArrayToBase64,
} from '../strava/stravaClient';
import {
  buildIntervalsActivityUrl,
  buildIntervalsAuthHeader,
  extractIntervalsActivityId,
  formatIntervalsAthleteName,
  normalizeIntervalsAthleteId,
} from '../integrations/intervalsClient';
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
    const src = PRESET_WORKOUTS.find((w) => w.id === 'preset-sweetspot-2x15')!; // Sweet Spot 2x15m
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

describe('3D World Kinematics, Gradient Colors, Free Ride Open Map & Offline Map Pack', () => {
  it('preserves exact thigh and shin bone lengths across 360-degree crank rotation (2-bone IK)', () => {
    const hip = { x: -0.24, y: 0.99 };
    const bb = { x: -0.05, y: 0.31 };
    const crankLen = 0.172;
    const thigh = 0.43;
    const shin = 0.42;

    for (let deg = 0; deg < 360; deg += 30) {
      const rad = (deg * Math.PI) / 180;
      const foot = {
        x: bb.x + Math.cos(rad) * crankLen,
        y: bb.y - Math.sin(rad) * crankLen + 0.04,
      };
      const { knee, footClamped } = solveCyclistLegIK2D(hip, foot, thigh, shin);
      const dThigh = Math.hypot(knee.x - hip.x, knee.y - hip.y);
      const dShin = Math.hypot(footClamped.x - knee.x, footClamped.y - knee.y);
      expect(dThigh).toBeCloseTo(thigh, 2);
      expect(dShin).toBeCloseTo(shin, 2);
      // Knee must bend forward (+x)
      expect(knee.x).toBeGreaterThan(hip.x);
    }

    expect(shouldRideOutOfSaddle(8.5, 220, 220, 72)).toBe(true);
    expect(shouldRideOutOfSaddle(1.0, 160, 220, 88)).toBe(false);
  });

  it('builds orthonormal 3D road frames and 6-level gradient colors for RSHS -> Lembang', () => {
    const rshs = PRESET_ROUTES.find((r) => r.id === 'preset-rshs-lembang')!;
    const road3d = buildRoad3DPoints(rshs, 1.25);
    expect(road3d.length).toBe(rshs.points.length);

    const frame = sampleRoadFrameAtDistance(road3d, 3500, false);
    const dotTR =
      frame.tangent.x * frame.right.x +
      frame.tangent.y * frame.right.y +
      frame.tangent.z * frame.right.z;
    const dotTU =
      frame.tangent.x * frame.up.x +
      frame.tangent.y * frame.up.y +
      frame.tangent.z * frame.up.z;
    expect(Math.abs(dotTR)).toBeLessThan(0.01);
    expect(Math.abs(dotTU)).toBeLessThan(0.01);
    expect(frame.up.y).toBeGreaterThan(0.8);

    expect(getGradientTheme(-3).label).toBe('Turunan');
    expect(getGradientTheme(0.5).label).toBe('Datar');
    expect(getGradientTheme(3.5).label).toBe('Tanjakan Ringan');
    expect(getGradientTheme(6.5).label).toBe('Tanjakan Menengah');
    expect(getGradientTheme(9.5).label).toBe('Tanjakan Curam');
    expect(getGradientTheme(12.5).label).toBe('Tanjakan Ekstrem');
    expect(interpolateGradientHex(9.5)).toBe(0xef4444);
  });

  it('produces strictly right-handed (det=+1) quaternion aligning local +Z FORWARD with road +tangent in all headings', () => {
    const headings: Array<{ x: number; y: number; z: number }> = [
      { x: 0, y: 0, z: -1 }, // North (RSHS -> Lembang initial direction!)
      { x: 1, y: 0, z: 0 }, // East
      { x: 0, y: 0, z: 1 }, // South
      { x: -1, y: 0, z: 0 }, // West
      { x: 0.3, y: 0.12, z: -0.946 }, // Steep curved uphill North-East
    ];

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();

    for (const rawT of headings) {
      const tLen = Math.hypot(rawT.x, rawT.y, rawT.z);
      const tangent = { x: rawT.x / tLen, y: rawT.y / tLen, z: rawT.z / tLen };
      const rightRaw = { x: -tangent.z, y: 0, z: tangent.x };
      const rLen = Math.hypot(rightRaw.x, rightRaw.y, rightRaw.z);
      const right = { x: rightRaw.x / rLen, y: 0, z: rightRaw.z / rLen };
      const up = {
        x: right.y * tangent.z - right.z * tangent.y,
        y: right.z * tangent.x - right.x * tangent.z,
        z: right.x * tangent.y - right.y * tangent.x,
      };

      const basis = computeRightHandedForwardBasis({
        position: { x: 0, y: 0, z: 0 },
        tangent,
        right,
        up,
        gradePct: 6,
        elevationM: 900,
      });

      // Determinant MUST be +1.0 (not -1.0 reflection!)
      expect(basis.determinant).toBeCloseTo(1, 5);

      m.makeBasis(
        new THREE.Vector3(basis.xAxis.x, basis.xAxis.y, basis.xAxis.z),
        new THREE.Vector3(basis.yAxis.x, basis.yAxis.y, basis.yAxis.z),
        new THREE.Vector3(basis.zAxis.x, basis.zAxis.y, basis.zAxis.z),
      );
      q.setFromRotationMatrix(m);

      // Local forward (+Z) MUST transform to world +tangent (facing destination, NOT backwards!)
      const worldFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
      const dotFwd = worldFwd.x * tangent.x + worldFwd.y * tangent.y + worldFwd.z * tangent.z;
      expect(dotFwd).toBeCloseTo(1, 4);

      // Local up (+Y) MUST transform to world +up
      const worldUp = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
      const dotUp = worldUp.x * up.x + worldUp.y * up.y + worldUp.z * up.z;
      expect(dotUp).toBeCloseTo(1, 4);
    }
  });

  it('routes offline Bandung North Free Ride graph, junction turns, U-Turn, and .tbmap roundtrip', () => {
    const { route, meta } = createOfflineFreeRideRoute('rshs', 'setiabudi');
    expect(route.totalDistanceM).toBeGreaterThan(2500);
    expect(meta.currentEndNodeId).toBe('setiabudi');

    const choices = getOutgoingJunctionChoices('setiabudi', meta.prevNodeId, 0);
    expect(choices.length).toBeGreaterThanOrEqual(2); // Ledeng and Ciumbuleuit

    const extended = appendJunctionToFreeRideRoute(route, 'setiabudi', choices[0].toNodeId);
    expect(extended.route.totalDistanceM).toBeGreaterThan(route.totalDistanceM);

    const uturn = performUTurnOnRoute(route, 1500);
    expect(uturn.totalDistanceM).toBeGreaterThan(2800);

    // Offline .tbmap export/import roundtrip
    const rawPack = exportRoutesToTbMap([route]);
    const imported = parseTbMapFile(rawPack);
    expect(imported.length).toBe(1);
    expect(imported[0].name).toBe(route.name);
  });

  it('opens full Bandung Raya 3D road network behind RSHS start & at every Simpang 3/4, with live Free Ride turns & auto-continue', () => {
    const { route, meta } = createOfflineFreeRideRoute('rshs', 'lembang');
    expect(meta.pathNodes && meta.pathNodes.length).toBeGreaterThanOrEqual(6);

    // 1. Right at Start (0m RSHS), rider can see & pick BOTH forward (Jalan Sukajadi) and backward (Jalan R.A.A. Wiranatakusumah)
    const startJunction = getUpcomingFreeRideJunction(meta, 0, 0);
    expect(startJunction).not.toBeNull();
    expect(startJunction!.nodeId).toBe('rshs');
    expect(startJunction!.choices.length).toBeGreaterThanOrEqual(2);
    expect(startJunction!.choices.some((c) => c.isPlanned)).toBe(true);

    // Start-line U-Turn smoothly enters the connected road behind RSHS instead of failing
    const startUturn = performUTurnOnRoute(route, 0, meta);
    expect(startUturn.totalDistanceM).toBeGreaterThan(1000);
    expect(startUturn._uturnMeta?.pathNodes?.[0]?.nextNodeId).toBe('j_19');

    // 2. Approaching intermediate Simpang 3 (j_7: Simpang Jl. Sukajadi x Jl. Sukagalih)
    const j7Marker = meta.pathNodes!.find((m) => m.nodeId === 'j_7')!;
    expect(j7Marker).toBeDefined();
    const upcomingJ7 = getUpcomingFreeRideJunction(meta, j7Marker.distanceM - 200, 0);
    expect(upcomingJ7).not.toBeNull();
    expect(upcomingJ7!.nodeId).toBe('j_7');
    expect(upcomingJ7!.choices.length).toBeGreaterThanOrEqual(2);
    const altBranch = upcomingJ7!.choices.find((c) => !c.isPlanned)!;
    expect(altBranch).toBeDefined();

    // Splicing onto altBranch preserves route.id and prefix distance without teleporting
    const spliced = rerouteAtFreeRideJunction(
      route,
      meta,
      upcomingJ7!.nodeId,
      upcomingJ7!.distanceM,
      altBranch.toNodeId,
      j7Marker.distanceM - 200,
    );
    expect(spliced.route.id).toBe(route.id);
    expect(spliced.route.totalDistanceM).toBeGreaterThan(j7Marker.distanceM + 500);
    expect(spliced.meta.pathNodes?.some((m) => m.nodeId === altBranch.toNodeId)).toBe(true);

    // 3. Approaching end of RSHS -> Lembang seamlessly auto-continues past Alun-Alun Lembang
    const continued = autoContinueFreeRideRoute(route, meta, route.totalDistanceM - 100);
    expect(continued.action).toBe('extended');
    expect(continued.route.totalDistanceM).toBeGreaterThan(route.totalDistanceM);

    // 4. Full 3D Bandung open-world network renders road behind RSHS Start & clears intersection barriers
    const roadPts = buildRoad3DPoints(route, 1.25);
    const stepM = 8;
    const count = Math.ceil(route.totalDistanceM / stepM) + 1;
    const geoSamples = Array.from({ length: count }, (_, i) => {
      const dist = Math.min(route.totalDistanceM, i * stepM);
      return { dist, frame: sampleRoadFrameAtDistance(roadPts, dist, false) };
    });
    const dummyTex = new THREE.CanvasTexture(null as unknown as HTMLCanvasElement);
    const openWorld = buildBandungOpenWorldNetwork3D(
      route,
      geoSamples,
      { map: dummyTex, bumpMap: dummyTex, roughnessMap: dummyTex },
      1.25,
    );
    expect(openWorld).not.toBeNull();
    expect(openWorld!.edgeCount).toBe(BANDUNG_OPEN_EDGES.length);
    expect(openWorld!.junctionApronCount).toBeGreaterThanOrEqual(70);

    // Confirm real road geometry exists directly BEHIND RSHS start (rshs -> j_19)!
    const backEdge = BANDUNG_OPEN_EDGES.find(
      (e) => (e.fromId === 'rshs' && e.toId === 'j_19') || (e.fromId === 'j_19' && e.toId === 'rshs'),
    )!;
    const backPt = backEdge.fromId === 'rshs' ? backEdge.points[1] : backEdge.points[backEdge.points.length - 2];
    const backWorld = gpsToWorld3D(backPt.lat!, backPt.lon!, backPt.elevationM, BANDUNG_WORLD_ORIGIN);
    expect(openWorld!.isClearOfNetworkRoads(backWorld.x, backWorld.z, 8)).toBe(false);

    // Confirm side opening opens guardrail/cliff cleanly at j_7 Simpang 3!
    const j7Frame = sampleRoadFrameAtDistance(roadPts, j7Marker.distanceM, false);
    const leftOpen = openWorld!.getSideOpeningFactor(
      j7Frame.position.x,
      j7Frame.position.z,
      j7Frame.right.x,
      j7Frame.right.z,
      j7Frame.tangent.x,
      j7Frame.tangent.z,
      -1,
      j7Marker.distanceM,
      route.totalDistanceM,
    );
    const rightOpen = openWorld!.getSideOpeningFactor(
      j7Frame.position.x,
      j7Frame.position.z,
      j7Frame.right.x,
      j7Frame.right.z,
      j7Frame.tangent.x,
      j7Frame.tangent.z,
      1,
      j7Marker.distanceM,
      route.totalDistanceM,
    );
    expect(Math.min(leftOpen, rightOpen)).toBeLessThan(0.5);

    openWorld!.dispose();
    dummyTex.dispose();
  });

  it('guarantees zero spline foldover, zero tangent flip, and zero green verge/hill wall crossing intersections (e.g. j_19 Pajajaran x Cihampelas)', () => {
    // Reproduce exact screenshot route: RSHS -> j_19 (Simpang Pajajaran x Cihampelas) -> j_4 (Kebon Kawung x Cicendo)
    const { route, meta } = createOfflineFreeRideRoute('rshs', 'j_4');
    const j19 = meta.pathNodes!.find((m) => m.nodeId === 'j_19')!;
    expect(j19).toBeDefined();

    const roadPts = buildRoad3DPoints(route, 1.25);

    // 1. Sample every 1 meter across j_19 (-60m .. +60m): MUST be strictly forward with zero backward loop or 180° flip!
    for (let d = Math.max(2, j19.distanceM - 60); d <= Math.min(route.totalDistanceM - 2, j19.distanceM + 60); d += 1) {
      const f0 = sampleRoadFrameAtDistance(roadPts, d, false);
      const f1 = sampleRoadFrameAtDistance(roadPts, d + 1.5, false);
      const dx = f1.position.x - f0.position.x;
      const dz = f1.position.z - f0.position.z;
      const stepDot = dx * f0.tangent.x + dz * f0.tangent.z;
      expect(stepDot, `Backward spline loop at dist=${d}m near j_19`).toBeGreaterThan(0.2);

      const tanDot = f0.tangent.x * f1.tangent.x + f0.tangent.z * f1.tangent.z;
      expect(tanDot, `Sudden tangent flip at dist=${d}m near j_19`).toBeGreaterThan(0.4);
    }

    // 2. Verify NO network verge vertex lies on top of the active road or inside j_19 junction mouth
    const stepM = Math.max(5.5, Math.min(9.5, route.totalDistanceM / 920));
    const sampleCount = Math.max(2, Math.ceil(route.totalDistanceM / stepM) + 1);
    const geoSamples = Array.from({ length: sampleCount }, (_, i) => {
      const dist = Math.min(route.totalDistanceM, i * stepM);
      return { dist, frame: sampleRoadFrameAtDistance(roadPts, dist, false) };
    });
    const dummyTex = new THREE.CanvasTexture(null as unknown as HTMLCanvasElement);
    const openWorld = buildBandungOpenWorldNetwork3D(
      route,
      geoSamples,
      { map: dummyTex, bumpMap: dummyTex, roughnessMap: dummyTex },
      1.25,
    )!;

    const j19Frame = sampleRoadFrameAtDistance(roadPts, j19.distanceM, false);
    let vergeIntrusionVerts = 0;
    openWorld.group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.name.startsWith('BandungRoadVerge_')) return;
      const pos = obj.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vz = pos.getZ(i);
        if (Math.hypot(vx - j19Frame.position.x, vz - j19Frame.position.z) < 7.5) {
          vergeIntrusionVerts++;
        }
      }
    });
    expect(vergeIntrusionVerts).toBe(0);

    // 3. Verify carveTerrainAroundNetworkRoads keeps hillside strictly below Jalan Pajajaran branch!
    const pajajaranEdge = BANDUNG_OPEN_EDGES.find(
      (e) => (e.fromId === 'j_19' && e.toId === 'j_12') || (e.fromId === 'j_12' && e.toId === 'j_19'),
    )!;
    const pBranch =
      pajajaranEdge.fromId === 'j_19'
        ? pajajaranEdge.points[2]
        : pajajaranEdge.points[pajajaranEdge.points.length - 3];
    const branchWorld = gpsToWorld3D(pBranch.lat!, pBranch.lon!, pBranch.elevationM, BANDUNG_WORLD_ORIGIN);
    const carvedY = openWorld.carveTerrainAroundNetworkRoads(
      branchWorld.x,
      branchWorld.z,
      branchWorld.y + 12.0,
    );
    expect(carvedY).toBeLessThan(branchWorld.y - 0.15);

    openWorld.dispose();
    dummyTex.dispose();
  });

  it('proves via 3D THREE.Raycaster that ZERO bank/cliff/rail/verge triangles block the road at any Bandung intersection (including j_19 straight & 90° turn)', () => {
    const testRoutes = [
      createOfflineFreeRideRoute('rshs', 'j_4'), // Exact screenshot route through j_19
      createOfflineFreeRideRoute('rshs', 'j_12'), // 90° left turn at j_19 onto Jl. Pajajaran
      createOfflineFreeRideRoute('rshs', 'lembang'), // 5 Simpang 3/4 north corridor
      createOfflineFreeRideRoute('rshs', 'alun_alun'), // Downtown multi-turn corridor
    ];

    const dummyTex = new THREE.CanvasTexture(null as unknown as HTMLCanvasElement);
    const matDouble = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    const raycaster = new THREE.Raycaster();
    const origin = new THREE.Vector3();
    const dir = new THREE.Vector3();

    for (const { route, meta } of testRoutes) {
      const geom = buildRoadSurfaceGeometries(route, {
        map: dummyTex,
        bumpMap: dummyTex,
        roughnessMap: dummyTex,
      });

      const bankMesh = new THREE.Mesh(geom.bankGeo, matDouble);
      bankMesh.name = 'bankMesh';
      const cliffMesh = new THREE.Mesh(geom.cliffGeo, matDouble);
      cliffMesh.name = 'cliffMesh';
      const railMesh = new THREE.Mesh(geom.railGeo, matDouble);
      railMesh.name = 'railMesh';

      const obstacles: THREE.Object3D[] = [bankMesh, cliffMesh, railMesh];
      geom.openWorldNet?.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.name.startsWith('BandungRoadVerge_')) {
          obj.material = matDouble;
          obstacles.push(obj);
        }
      });

      // Check every junction along the route (-32m .. +32m every 4m) across left, center & right lanes
      const junctions = (meta.pathNodes ?? []).filter((m) => m.distanceM > 30 && m.distanceM < route.totalDistanceM - 30);
      for (const jn of junctions) {
        for (let d = Math.max(5, jn.distanceM - 32); d <= Math.min(route.totalDistanceM - 5, jn.distanceM + 32); d += 4) {
          const f = geom.sampleGeometryFrame(d);
          // 1. Vertical upward rays across full asphalt width (-2.4m, 0m, +2.4m) from +0.25m above road
          for (const latOff of [-2.4, 0, 2.4]) {
            origin.set(
              f.position.x + f.right.x * latOff,
              f.position.y + 0.25,
              f.position.z + f.right.z * latOff,
            );
            dir.set(0, 1, 0);
            raycaster.set(origin, dir);
            raycaster.near = 0;
            raycaster.far = 30;
            const upHits = raycaster.intersectObjects(obstacles, false);
            expect(
              upHits.length,
              `${route.name} @ ${jn.nodeId} (${Math.round(d)}m, lat=${latOff}m): overhead hit by ${upHits[0]?.object.name} at dy=+${upHits[0]?.distance.toFixed(2)}m`,
            ).toBe(0);
          }

          // 2. Forward rider-height ray along road lane (+1.12m right, +1.0m up, 10m ahead)
          origin.set(
            f.position.x + f.right.x * 1.12,
            f.position.y + 1.0,
            f.position.z + f.right.z * 1.12,
          );
          dir.set(f.tangent.x, f.tangent.y, f.tangent.z).normalize();
          raycaster.set(origin, dir);
          raycaster.near = 0;
          raycaster.far = 10;
          const fwdHits = raycaster.intersectObjects(obstacles, false);
          expect(
            fwdHits.length,
            `${route.name} @ ${jn.nodeId} (${Math.round(d)}m): forward wall hit by ${fwdHits[0]?.object.name} at ${fwdHits[0]?.distance.toFixed(2)}m`,
          ).toBe(0);
        }

        // 3. Also raycast straight UP along every branching side street leaving this junction (8m..55m out!)
        const branchEdges = BANDUNG_OPEN_EDGES.filter(
          (e) =>
            (e.fromId === jn.nodeId || e.toId === jn.nodeId) &&
            e.fromId !== jn.prevNodeId &&
            e.toId !== jn.prevNodeId &&
            e.fromId !== jn.nextNodeId &&
            e.toId !== jn.nextNodeId,
        );
        for (const be of branchEdges) {
          const pts = be.fromId === jn.nodeId ? be.points : [...be.points].reverse();
          for (let k = 1; k < Math.min(pts.length, 4); k++) {
            const bp = pts[k];
            if (bp.lat === undefined || bp.lon === undefined) continue;
            const bw = gpsToWorld3D(bp.lat, bp.lon, bp.elevationM, BANDUNG_WORLD_ORIGIN);
            origin.set(bw.x, bw.y + 0.3, bw.z);
            dir.set(0, 1, 0);
            raycaster.set(origin, dir);
            raycaster.near = 0;
            raycaster.far = 30;
            const sideHits = raycaster.intersectObjects(obstacles, false);
            expect(
              sideHits.length,
              `${route.name} branch ${be.name} from ${jn.nodeId} pt#${k}: buried by ${sideHits[0]?.object.name} at dy=+${sideHits[0]?.distance.toFixed(2)}m`,
            ).toBe(0);
          }
        }
      }

      geom.roadGeo.dispose();
      geom.bankGeo.dispose();
      geom.cliffGeo.dispose();
      geom.railGeo.dispose();
      geom.openWorldNet?.dispose();
    }

    matDouble.dispose();
    dummyTex.dispose();
  }, 15000);

  it('supports expanded Bandung Raya Opsi B offline network (60 nodes, 5 regions, Utara-Selatan & Barat-Timur) and 6 real-GPS Bandung preset routes', () => {
    expect(BANDUNG_OPEN_NODES.length).toBe(60);
    expect(BANDUNG_JUNCTION_NODES.length).toBeGreaterThanOrEqual(40);
    expect(BANDUNG_OPEN_EDGES.length).toBeGreaterThanOrEqual(100);

    // Ensure every OSM road edge is deduplicated (zero duplicate node-pairs & all 60 hubs connected)
    const adj = new Map<string, string[]>();
    for (const e of BANDUNG_OPEN_EDGES) {
      if (!adj.has(e.fromId)) adj.set(e.fromId, []);
      if (!adj.has(e.toId)) adj.set(e.toId, []);
      adj.get(e.fromId)!.push(e.toId);
      adj.get(e.toId)!.push(e.fromId);
    }
    const visited = new Set<string>(['rshs']);
    const queue = ['rshs'];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const nb of adj.get(cur) ?? []) {
        if (!visited.has(nb)) {
          visited.add(nb);
          queue.push(nb);
        }
      }
    }
    for (const hub of BANDUNG_OPEN_NODES) {
      expect(visited.has(hub.id), `Disconnected hub: ${hub.id}`).toBe(true);
    }

    const regions = new Set(BANDUNG_OPEN_NODES.map((n) => n.region));
    expect(regions.has('utara')).toBe(true);
    expect(regions.has('pusat')).toBe(true);
    expect(regions.has('timur')).toBe(true);
    expect(regions.has('selatan')).toBe(true);
    expect(regions.has('barat')).toBe(true);

    // Cross-city routing Utara -> Selatan (Tangkuban Perahu -> Ciwidey)
    const northToSouth = createOfflineFreeRideRoute('tangkuban_perahu', 'ciwidey');
    expect(northToSouth.route.totalDistanceM).toBeGreaterThan(45000);
    expect(northToSouth.meta.currentEndNodeId).toBe('ciwidey');
    expect(northToSouth.route.points.every((p) => p.lat !== undefined && p.lon !== undefined)).toBe(true);

    // Cross-city routing Barat -> Timur (KBP Padalarang -> Jatinangor)
    const westToEast = createOfflineFreeRideRoute('kbp', 'jatinangor');
    expect(westToEast.route.totalDistanceM).toBeGreaterThan(35000);
    expect(westToEast.meta.currentEndNodeId).toBe('jatinangor');

    // All 6 real-GPS Bandung Raya preset routes exist with real distance & elevation gain
    const expectedPresetIds = [
      'preset-rshs-lembang',
      'preset-bandung-tangkuban',
      'preset-bandung-cartil',
      'preset-bandung-ciwidey',
      'preset-bandung-kbp-gasibu',
      'preset-bandung-jatinangor',
    ];
    for (const id of expectedPresetIds) {
      const r = PRESET_ROUTES.find((item) => item.id === id);
      expect(r, `Missing preset route ${id}`).toBeDefined();
      expect(r!.totalDistanceM).toBeGreaterThan(8000);
      expect(r!.elevationGainM).toBeGreaterThan(50);
      expect(r!.points.length).toBeGreaterThan(20);
      expect(r!.points[0].lat).toBeDefined();
    }
  });

  it('computes Bandung Raya elevations and climb profile 100% locally from bundled SRTM DEM (zero Open-Meteo)', async () => {
    const grid = await loadLocalDemGrid();
    expect(grid.width).toBe(1445);
    expect(grid.height).toBe(1334);

    // Known Bandung landmarks from local SRTM grid
    const alunEle = sampleLocalElevationM(grid, -6.9218, 107.6071)!;
    const rshsEle = sampleLocalElevationM(grid, -6.89865, 107.59915)!;
    const lembangEle = sampleLocalElevationM(grid, -6.81245, 107.61775)!;
    const mokoEle = sampleLocalElevationM(grid, -6.8424, 107.6766)!;
    const tpEle = sampleLocalElevationM(grid, -6.7615, 107.6185)!;

    expect(alunEle).toBeGreaterThan(690);
    expect(alunEle).toBeLessThan(735);
    expect(rshsEle).toBeGreaterThan(730);
    expect(rshsEle).toBeLessThan(775);
    expect(lembangEle).toBeGreaterThan(1220);
    expect(lembangEle).toBeLessThan(1285);
    expect(mokoEle).toBeGreaterThan(1350);
    expect(tpEle).toBeGreaterThan(1780);
    expect(sampleLocalElevationM(grid, 0, 0)).toBeNull();

    // Full route elevation profile computed locally along RSHS -> Lembang GPS track
    const sampled = RSHS_LEMBANG_POINTS.map((p) => ({
      lat: p.lat!,
      lon: p.lon!,
      distanceM: p.distanceM,
    }));
    const localPts = await computeRoutePointsWithLocalDem(sampled);
    expect(localPts.length).toBe(sampled.length);

    let gain = 0;
    let maxG = 0;
    for (let i = 1; i < localPts.length; i++) {
      const dE = localPts[i].elevationM - localPts[i - 1].elevationM;
      if (dE > 0) gain += dE;
      if (localPts[i].gradePct > maxG) maxG = localPts[i].gradePct;
    }
    expect(gain).toBeGreaterThan(460);
    expect(gain).toBeLessThan(620);
    expect(maxG).toBeGreaterThan(6);
    expect(maxG).toBeLessThan(16);

    await expect(
      computeRoutePointsWithLocalDem([{ lat: -6.175, lon: 106.827, distanceM: 0 }]),
    ).rejects.toThrow(/luar cakupan/i);
  });

  it('auto-classifies searched Bandung locations (e.g., Surapati Core & Bukit Moko -> timur) and deduplicates saved locations', () => {
    const surapati = buildSavedLocationFromSearch({
      query: 'surapati core',
      label: 'Surapati Core',
      displayName: 'Surapati Core, Jl. PHH Mustofa, Cibeunying Kidul, Bandung, Jawa Barat',
      lat: -6.9009,
      lon: 107.6495,
    });
    expect(surapati.name).toBe('Surapati Core');
    expect(surapati.region).toBe('timur');

    const moko = buildSavedLocationFromSearch({
      query: 'bukit moko',
      label: 'Bukit Moko',
      displayName: 'Bukit Moko, Cimenyan, Kabupaten Bandung, Jawa Barat',
      lat: -6.8424,
      lon: 107.6766,
    });
    expect(moko.name).toBe('Bukit Moko');
    expect(moko.region).toBe('timur');

    // Also works purely from coordinates without district name!
    expect(classifyBandungRegion(-6.9009, 107.6495)).toBe('timur');
    expect(classifyBandungRegion(-6.8424, 107.6766)).toBe('timur');
    expect(classifyBandungRegion(-6.9024, 107.6187)).toBe('pusat');
    expect(classifyBandungRegion(-6.81245, 107.61775)).toBe('utara');
    expect(classifyBandungRegion(-7.1662, 107.4021)).toBe('selatan');
    expect(classifyBandungRegion(-6.8634, 107.4754)).toBe('barat');

    // Deduplication matches existing saved location by name or proximity (< 120m)
    const dup = findExistingMatchingLocation('Surapati Core', -6.9008, 107.6496, [surapati, moko]);
    expect(dup?.id).toBe(surapati.id);
    const brandNew = findExistingMatchingLocation('Waroeng Daweung', -6.848, 107.672, [surapati, moko]);
    expect(brandNew).toBeNull();

    // Multi-stop OSRM coordinate chaining (A -> B -> C -> D) + Padasuka via insertion on Surapati Core -> Bukit Moko leg
    const chain4 = buildMultiStopOsrmCoords(
      [
        { lat: -6.89865, lon: 107.59915, label: 'RS Hasan Sadikin' },
        { lat: -6.9009, lon: 107.6495, label: 'Surapati Core' },
        { lat: -6.8424, lon: 107.6766, label: 'Bukit Moko' },
        { lat: -6.81245, lon: 107.61775, label: 'Alun-Alun Lembang' },
      ],
      true,
    );
    const segs = chain4.split(';');
    expect(segs.length).toBe(5); // 4 stops + 1 Padasuka via inserted between Surapati Core & Bukit Moko
    expect(segs[0]).toBe('107.59915,-6.89865');
    expect(segs[2]).toBe('107.654332,-6.898844');
    expect(segs[4]).toBe('107.61775,-6.81245');
  });

  it('simulates AI bot peloton & pacers with grade physics, oncoming traffic, lateral passing, and nearby leaderboard', () => {
    expect(getBotCountForDensity('off', 'high')).toBe(0);
    expect(getBotCountForDensity('light', 'high')).toBe(4);
    expect(getBotCountForDensity('medium', 'high')).toBe(8);
    expect(getBotCountForDensity('peloton', 'high')).toBe(14);
    expect(getBotCountForDensity('peloton', 'low')).toBe(5);

    const bots = createInitialBotStates(500, 13200, false, 8);
    expect(bots.length).toBe(8);
    const pacer = bots.find((b) => b.profile.role === 'pacer')!;
    const oncoming = bots.find((b) => b.profile.role === 'oncoming')!;
    expect(pacer).toBeDefined();
    expect(oncoming).toBeDefined();

    const pacerStart = pacer.distanceM;
    const oncomingStart = oncoming.distanceM;

    // Step 2 seconds first to confirm oncoming descends in -distance before passing behind player
    for (let s = 0; s < 20; s++) {
      stepBotStates(bots, {
        dtSec: 0.1,
        elapsedSec: s * 0.1,
        playerDistanceM: 500 + s * 0.4,
        playerLaneM: 1.12,
        totalDistanceM: 13200,
        loopable: false,
        sampleGradeAt: () => 6.0,
      });
    }
    expect(oncoming.distanceM).toBeLessThan(oncomingStart - 20);
    expect(oncoming.laneOffsetM).toBeLessThan(-0.8);

    // Continue to 10 seconds total: pacer climbs steadily & oncoming recycles cleanly ahead once past camera!
    for (let s = 20; s < 100; s++) {
      stepBotStates(bots, {
        dtSec: 0.1,
        elapsedSec: s * 0.1,
        playerDistanceM: 500 + s * 0.4,
        playerLaneM: 1.12,
        totalDistanceM: 13200,
        loopable: false,
        sampleGradeAt: () => 6.0,
      });
    }

    // Same-direction pacer advances forward, slower on 6% climb than on flat
    expect(pacer.distanceM).toBeGreaterThan(pacerStart + 20);
    expect(pacer.speedKmh).toBeLessThan(24);
    // Oncoming rider passed behind player and recycled ahead to keep the road lively
    expect(oncoming.distanceM).toBeGreaterThan(540);
    expect(oncoming.laneOffsetM).toBeLessThan(-0.8);

    // Nearby riders leaderboard includes player + nearest same-direction bots sorted furthest ahead -> behind
    const nearby = buildNearbyRiderEntries(
      bots,
      {
        name: 'Arya',
        distanceM: 540,
        speedKmh: 16,
        powerW: 210,
        weightKg: 70,
        jerseyColor: '#f05423',
      },
      13200,
      false,
      5,
    );
    expect(nearby.some((n) => n.isPlayer)).toBe(true);
    expect(nearby.every((n) => n.role !== 'oncoming')).toBe(true);
    for (let i = 1; i < nearby.length; i++) {
      expect(nearby[i - 1].deltaM).toBeGreaterThanOrEqual(nearby[i].deltaM);
    }
  });
});

describe('Training Plan Engine (1-6 Months, Monthly FTP Test) & Expanded 28-Workout Library', () => {
  it('contains 25+ curated workouts including Emily Furia book protocols and popular classics', () => {
    expect(PRESET_WORKOUTS.length).toBeGreaterThanOrEqual(25);
    const bookWorkouts = PRESET_WORKOUTS.filter((w) => w.source === 'book_emily_furia');
    const popularWorkouts = PRESET_WORKOUTS.filter((w) => w.source === 'popular_classic');
    expect(bookWorkouts.length).toBeGreaterThanOrEqual(10);
    expect(popularWorkouts.length).toBeGreaterThanOrEqual(8);

    // Every single preset workout must have valid duration & positive estimated TSS
    for (const w of PRESET_WORKOUTS) {
      const est = estimateWorkoutMetrics(w, 220);
      expect(est.totalDurationSec).toBeGreaterThanOrEqual(1200);
      expect(est.estimatedTSS).toBeGreaterThan(10);
    }
  });

  it('generates 1-to-6 month plans for all 8 focuses with mandatory monthly FTP tests at Week 4', () => {
    for (const focusMeta of PLAN_FOCUS_LIST) {
      const plan = generateTrainingPlan({
        focus: focusMeta.id,
        durationMonths: 6,
        daysPerWeek: 4,
        ftpTestType: 'ramp',
        startDateIso: '2026-01-05',
        currentFtpW: 200,
        targetFtpW: 250,
      });

      expect(plan.weeks.length).toBe(24);
      expect(plan.targetFtpW).toBe(250);

      // Every 4th week (4, 8, 12, 16, 20, 24) MUST be recovery week with exactly 1 FTP test session
      for (let m = 1; m <= 6; m++) {
        const w4 = plan.weeks[m * 4 - 1];
        expect(w4.isRecoveryWeek).toBe(true);
        const ftpTests = w4.sessions.filter((s) => s.role === 'ftp_test');
        expect(ftpTests.length).toBe(1);
        expect(w4.targetFtpMilestoneW).toBeGreaterThan(200);
      }

      const stats = getPlanCompletionStats(plan);
      expect(stats.totalCount).toBe(24 * 4);
      expect(stats.nextSession).not.toBeNull();
    }
  });

  it('estimates new FTP accurately from Ramp, 20-Min, and 8-Min test telemetry', () => {
    const makePts = (len: number, powerW: number) =>
      Array.from({ length: len }, (_, i) => ({
        timestamp: 1735000000000 + i * 1000,
        elapsedSec: i + 1,
        powerW,
        cadenceRpm: 90,
        heartRateBpm: 170,
        speedKmh: 35,
        distanceM: i * 10,
        elevationM: 750,
        gradePct: 0,
      }));

    // Ramp: best 1-min 320W -> 75% = 240W
    expect(estimateFtpFromTestActivity(makePts(180, 320), 'ramp')).toBe(240);
    // 20-Min: 260W avg -> 95% = 247W
    expect(estimateFtpFromTestActivity(makePts(1200, 260), 'ftp20')).toBe(247);
    // 8-Min CTS: 280W avg -> 90% = 252W
    expect(estimateFtpFromTestActivity(makePts(480, 280), 'ftp8')).toBe(252);
  });

  it('generates exact PDF page 170 Climbing Plan (Beginner & Advanced) with Climb Repeats, MT Intervals, Steady State & monthly FTP tests', () => {
    const begPlan = generateTrainingPlan({
      focus: 'climbing',
      level: 'beginner',
      durationMonths: 3,
      daysPerWeek: 5,
      ftpTestType: 'ramp',
      startDateIso: '2026-01-05',
      currentFtpW: 200,
      targetFtpW: 225,
    });

    expect(begPlan.weeks.length).toBe(12);
    // Week 1 Tue: Climb Repeats 2x8m, Thu: Tempo + MT Intervals (50-60 RPM), Sat: Steady State on a climb
    const w1Tue = begPlan.weeks[0].sessions.find((s) => s.dayOfWeek === 2)!;
    const w1Wed = begPlan.weeks[0].sessions.find((s) => s.dayOfWeek === 3)!;
    const w1Thu = begPlan.weeks[0].sessions.find((s) => s.dayOfWeek === 4)!;
    const w1Sat = begPlan.weeks[0].sessions.find((s) => s.dayOfWeek === 6)!;
    expect(w1Tue.workoutId).toBe('book-p170-climb-repeats-2x8');
    expect(w1Tue.notes).toContain('2x8m Climb Repeats');
    expect(w1Wed.workoutId).toBe('preset-endurance-z2');
    expect(w1Thu.workoutId).toBe('book-p170-tempo-mt-w1');
    expect(w1Thu.notes).toContain('MT Intervals');
    expect(w1Sat.workoutId).toBe('book-p170-steady-state-3x10');

    // Advanced level upgrades Wed to 2x20m Climbing Tempo and adds Mon Recovery Ride when 6 days/week
    const advPlan = generateTrainingPlan({
      focus: 'climbing',
      level: 'advanced',
      durationMonths: 3,
      daysPerWeek: 6,
      ftpTestType: 'ftp20',
      startDateIso: '2026-01-05',
      currentFtpW: 240,
      targetFtpW: 270,
    });
    const advW1Mon = advPlan.weeks[0].sessions.find((s) => s.dayOfWeek === 1)!;
    const advW1Wed = advPlan.weeks[0].sessions.find((s) => s.dayOfWeek === 3)!;
    expect(advW1Mon.role).toBe('recovery');
    expect(advW1Wed.workoutId).toBe('book-p170-climbing-tempo');
    expect(advW1Wed.notes).toContain('2x20m Tempo');

    // Weeks 4, 8, 12 all include Monthly FTP Test using selected protocol (ftp20)
    for (const wIdx of [3, 7, 11]) {
      const testSess = advPlan.weeks[wIdx].sessions.find((s) => s.role === 'ftp_test');
      expect(testSess).toBeDefined();
      expect(testSess!.workoutId).toBe('preset-ftp-20min-test');
    }
  });
});

describe('Strava OAuth2 & GPS .FIT Upload Helpers', () => {
  it('encodes GPS coordinates in Garmin .FIT v2.0 binary with valid header & file CRC-16', () => {
    const gpsPoints = Array.from({ length: 30 }, (_, i) => ({
      timestamp: 1735000000000 + i * 1000,
      elapsedSec: i + 1,
      powerW: 215,
      cadenceRpm: 88,
      heartRateBpm: 152,
      speedKmh: 22.5,
      distanceM: (i + 1) * 6.25,
      elevationM: 760 + i * 0.6,
      gradePct: 5.5,
      lat: -6.898 + i * 0.0001,
      lon: 107.599 + i * 0.00005,
    }));

    const summary = summarizeActivity(gpsPoints, 220, 188);
    const act: ActivityRecord = {
      id: 'act-strava-gps',
      title: 'SIM: RSHS Bandung → Lembang',
      mode: 'sim',
      routeName: 'RSHS Bandung → Lembang',
      startedAt: 1735000000000,
      endedAt: 1735000030000,
      ftpAtRide: 220,
      summary,
      points: gpsPoints,
    };

    const fit = exportActivityToFit(act);
    expect(fit[0]).toBe(14);
    expect(String.fromCharCode(fit[8], fit[9], fit[10], fit[11])).toBe('.FIT');
    expect(fit[12] | (fit[13] << 8)).toBe(computeFitCrc(fit, 0, 12));
    expect(fit[fit.length - 2] | (fit[fit.length - 1] << 8)).toBe(computeFitCrc(fit, 0, fit.length - 2));

    // Base64 conversion preserves binary roundtrip
    const b64 = uint8ArrayToBase64(fit);
    expect(b64.length).toBeGreaterThan(100);
    expect(Buffer.from(b64, 'base64').byteLength).toBe(fit.byteLength);

    // Description & OAuth helpers
    const desc = buildStravaUploadDescription(act);
    expect(desc).toContain('TrainingBike 3D');
    expect(desc).toContain('Avg 215 W');
    expect(desc).toContain('RSHS Bandung');

    const authUrl = buildStravaAuthorizeUrl('123456', 'http://localhost:17421/strava/callback');
    expect(authUrl).toContain('https://www.strava.com/oauth/authorize?');
    expect(authUrl).toContain('client_id=123456');
    expect(authUrl).toContain('scope=activity%3Awrite%2Cread');

    expect(isStravaTokenExpired(1000, 1000)).toBe(true);
    expect(isStravaTokenExpired(1200, 1000)).toBe(true); // within 5m safety window
    expect(isStravaTokenExpired(2000, 1000)).toBe(false);
    expect(formatAthleteName({ id: 9, firstname: 'Zul', lastname: 'Yatman' })).toBe('Zul Yatman');
  });

  it('builds Intervals.icu HTTP Basic Auth header (API_KEY:<key>), URLs, and response parsers accurately', () => {
    const hdr = buildIntervalsAuthHeader('my_secret_key_123');
    expect(hdr).toBe(`Basic ${Buffer.from('API_KEY:my_secret_key_123').toString('base64')}`);
    expect(normalizeIntervalsAthleteId('')).toBe('0');
    expect(normalizeIntervalsAthleteId(' i98765 ')).toBe('i98765');
    expect(extractIntervalsActivityId({ id: 'i12345678' })).toBe('i12345678');
    expect(extractIntervalsActivityId({ activities: [{ id: 'i998877' }] })).toBe('i998877');
    expect(buildIntervalsActivityUrl('i12345678')).toBe('https://intervals.icu/activities/i12345678');
    expect(formatIntervalsAthleteName({ id: 'i42', name: 'Zul Yatman' })).toBe('Zul Yatman');
  });

  it('encodes complete Strava-ready FIT v2.0 GPS metadata (DeviceInfo, Record lat/lon/grade/enhanced, Lap/Session bounds nec/swc, sub_sport=58) and projects GPS onto older non-GPS rides', () => {
    // Simulate an older 13 km RSHS -> Lembang ride recorded without lat/lon coordinates
    const legacyPoints = Array.from({ length: 60 }, (_, i) => ({
      timestamp: 1798380601000 + i * 1000,
      elapsedSec: i + 1,
      powerW: 210 + (i % 20),
      cadenceRpm: 86,
      heartRateBpm: 155,
      speedKmh: 28,
      distanceM: Math.round((i + 1) * 200), // 200m .. 12,000m along RSHS->Lembang
      elevationM: 760 + i * 7,
      gradePct: 4.5,
    }));
    const legacySummary = summarizeActivity(legacyPoints, 220, 188);
    const legacyAct: ActivityRecord = {
      id: 'act-legacy-rshs',
      title: 'SIM: RS Hasan Sadikin → Lembang (Bandung)',
      mode: 'sim',
      startedAt: 1798380601000,
      endedAt: 1798380661000,
      ftpAtRide: 220,
      summary: legacySummary,
      points: legacyPoints,
    };

    expect(inspectActivityGps(legacyAct).hasGps).toBe(false);
    const matched = findBestGpsRouteForActivity(legacyAct, PRESET_ROUTES);
    expect(matched?.id).toBe('preset-rshs-lembang');

    const enriched = enrichActivityWithRouteGps(legacyAct, matched!);
    const gpsInfo = inspectActivityGps(enriched);
    expect(gpsInfo.hasGps).toBe(true);
    expect(gpsInfo.hasMovement).toBe(true);
    expect(gpsInfo.gpsPointCount).toBe(60);

    // Export GPX 1.1 with GPS + Power + HR + Cadence
    const gpx = exportActivityToGpx(enriched);
    expect(gpx).toContain('<type>VirtualRide</type>');
    expect(gpx).toContain('<trkpt lat="-6.89');
    expect(gpx).toContain('<power>210</power>');

    // Decode exported FIT binary message-by-message to verify Strava map fields
    const fit = exportActivityToFit(enriched);
    expect(fit[0]).toBe(14);
    expect(fit[12] | (fit[13] << 8)).toBe(computeFitCrc(fit, 0, 12));
    expect(fit[fit.length - 2] | (fit[fit.length - 1] << 8)).toBe(computeFitCrc(fit, 0, fit.length - 2));

    const view = new DataView(fit.buffer, fit.byteOffset, fit.byteLength);
    const dataSize = view.getUint32(4, true);
    let off = 14;
    const end = 14 + dataSize;
    const defs = new Map<number, { gmsg: number; fields: Array<[number, number, number]> }>();
    const decoded: Array<{ gmsg: number; vals: Record<number, number> }> = [];

    while (off < end) {
      const rh = fit[off++];
      const local = rh & 0x0f;
      if (rh & 0x40) {
        off += 2; // reserved + arch
        const gmsg = view.getUint16(off, true);
        off += 2;
        const nf = fit[off++];
        const fields: Array<[number, number, number]> = [];
        for (let f = 0; f < nf; f++) {
          fields.push([fit[off], fit[off + 1], fit[off + 2]]);
          off += 3;
        }
        defs.set(local, { gmsg, fields });
      } else {
        const def = defs.get(local)!;
        const vals: Record<number, number> = {};
        for (const [fnum, fsz, fbt] of def.fields) {
          if (fsz === 1) vals[fnum] = view.getUint8(off);
          else if (fsz === 2) vals[fnum] = fbt === 0x83 ? view.getInt16(off, true) : view.getUint16(off, true);
          else if (fsz === 4) vals[fnum] = fbt === 0x85 ? view.getInt32(off, true) : view.getUint32(off, true);
          off += fsz;
        }
        decoded.push({ gmsg: def.gmsg, vals });
      }
    }

    const fileId = decoded.find((m) => m.gmsg === 0)!;
    expect(fileId.vals[0]).toBe(4); // activity
    expect(fileId.vals[3]).toBeGreaterThan(0); // serial_number

    const devInfo = decoded.find((m) => m.gmsg === 23)!;
    expect(devInfo).toBeDefined();
    expect(devInfo.vals[0]).toBe(0); // creator device_index
    expect(devInfo.vals[25]).toBe(5); // source_type = local

    const records = decoded.filter((m) => m.gmsg === 20);
    expect(records.length).toBe(60);
    const firstLat = fitSemicirclesToDegrees(records[0].vals[0]);
    const firstLon = fitSemicirclesToDegrees(records[0].vals[1]);
    expect(firstLat).toBeCloseTo(-6.897, 2);
    expect(firstLon).toBeCloseTo(107.599, 2);
    expect(records[0].vals[9]).toBe(450); // grade 4.5% * 100
    expect(records[0].vals[78]).toBeGreaterThan(6000); // enhanced_altitude

    const lap = decoded.find((m) => m.gmsg === 19)!;
    expect(lap.vals[25]).toBe(2); // sport = cycling
    expect(lap.vals[39]).toBe(58); // sub_sport = virtual_activity
    expect(fitSemicirclesToDegrees(lap.vals[3])).toBeCloseTo(firstLat, 4);
    expect(fitSemicirclesToDegrees(lap.vals[5])).toBeLessThan(-6.81);

    const session = decoded.find((m) => m.gmsg === 18)!;
    expect(session.vals[5]).toBe(2); // cycling
    expect(session.vals[6]).toBe(58); // virtual_activity (Strava Virtual Ride with map)
    expect(session.vals[29]).toBeGreaterThan(session.vals[31]); // nec_lat > swc_lat
    expect(session.vals[30]).toBeGreaterThan(session.vals[32]); // nec_long > swc_long

    const actMsg = decoded.find((m) => m.gmsg === 34)!;
    expect(actMsg.vals[5]).toBeGreaterThan(0); // local_timestamp
  });
});

describe('Online Peloton Aerodynamics (Drafting, Headwind/Tailwind) & FE-C Page 50 Wind', () => {
  it('computes 0% draft in front, higher shelter in single wheel, and max shelter (~44%) inside deep peloton', () => {
    const front = computeDraftFactor({
      playerDistanceM: 1000,
      playerLaneM: 1.1,
      candidates: [
        { id: 'behind', distanceM: 995, laneOffsetM: 1.1 },
      ],
    });
    expect(front.draftFactor).toBe(0);
    expect(front.status).toBe('front');

    const single = computeDraftFactor({
      playerDistanceM: 1000,
      playerLaneM: 1.1,
      candidates: [
        { id: 'lead', distanceM: 1002.2, laneOffsetM: 1.1 },
      ],
    });
    expect(single.draftFactor).toBeGreaterThan(0.2);
    expect(single.ridersAheadInCone).toBe(1);

    const deepPack = computeDraftFactor({
      playerDistanceM: 1000,
      playerLaneM: 1.1,
      candidates: [
        { id: 'b1', distanceM: 1002.0, laneOffsetM: 1.0 },
        { id: 'b2', distanceM: 1002.4, laneOffsetM: 1.6 },
        { id: 'b3', distanceM: 1004.5, laneOffsetM: 0.9 },
        { id: 'b4', distanceM: 1005.0, laneOffsetM: 1.5 },
        { id: 'b5', distanceM: 1007.2, laneOffsetM: 1.1 },
        { id: 'b6', distanceM: 1008.8, laneOffsetM: 1.2 },
      ],
    });
    expect(deepPack.draftFactor).toBeGreaterThan(0.35);
    expect(deepPack.draftFactor).toBeLessThanOrEqual(0.45);
    expect(deepPack.ridersAheadInCone).toBeGreaterThanOrEqual(5);
  });

  it('slows rider in headwind, speeds up in tailwind, and saves significant watts when drafting', () => {
    const calmSolo = solveSpeedMs({
      powerW: 200, gradePct: 0, riderWeightKg: 70, bikeWeightKg: 8.5, cda: 0.32, crr: 0.004,
    }) * 3.6;
    const hwSolo = solveSpeedMs({
      powerW: 200, gradePct: 0, riderWeightKg: 70, bikeWeightKg: 8.5, cda: 0.32, crr: 0.004, headwindMs: 20 / 3.6,
    }) * 3.6;
    const hwDraft = solveSpeedMs({
      powerW: 200, gradePct: 0, riderWeightKg: 70, bikeWeightKg: 8.5, cda: 0.32, crr: 0.004, headwindMs: 20 / 3.6, draftFactor: 0.44,
    }) * 3.6;
    const twSolo = solveSpeedMs({
      powerW: 200, gradePct: 0, riderWeightKg: 70, bikeWeightKg: 8.5, cda: 0.32, crr: 0.004, headwindMs: -20 / 3.6,
    }) * 3.6;

    expect(hwSolo).toBeLessThan(calmSolo - 5);
    expect(hwDraft).toBeGreaterThan(hwSolo + 3);
    expect(twSolo).toBeGreaterThan(calmSolo + 5);

    const projHead = projectWindComponents({ speedKmh: 18, fromDeg: 0, gustKmh: 18, preset: 'moderate' }, 0);
    expect(projHead.headwindMs).toBeCloseTo(5, 1);

    const aero = evaluateAeroState({
      speedKmh: 38,
      cda: 0.32,
      riderWeightKg: 70,
      bikeWeightKg: 8.5,
      headingDeg: 0,
      wind: { speedKmh: 18, fromDeg: 0, gustKmh: 18, preset: 'moderate' },
      playerDistanceM: 1000,
      playerLaneM: 1.1,
      candidates: [
        { id: 'b1', distanceM: 1002.0, laneOffsetM: 1.1 },
        { id: 'b2', distanceM: 1004.0, laneOffsetM: 1.2 },
        { id: 'b3', distanceM: 1006.0, laneOffsetM: 1.0 },
        { id: 'b4', distanceM: 1008.0, laneOffsetM: 1.1 },
      ],
      prevDraftFactor: 0.38,
      dtSec: 1,
    });
    expect(aero.wattsSaved).toBeGreaterThan(60);
    expect(aero.effectiveGradeDeltaPct).toBeGreaterThanOrEqual(-2.5);
    expect(aero.effectiveGradeDeltaPct).toBeLessThanOrEqual(2.5);
  });

  it('encodes ANT+ FE-C Page 50 (0x32) wind resistance frame with valid XOR checksum', () => {
    const frame = encodeFecWindResistance(0.32, 15, 0.35);
    expect(frame.length).toBe(13);
    expect(frame[0]).toBe(0xa4);
    expect(frame[4]).toBe(0x32); // Page 50
    expect(frame[9]).toBe(32); // 0.32 / 0.01
    expect(frame[10]).toBe(142); // 15 + 127
    expect(frame[11]).toBe(65); // (1 - 0.35) * 100
    let xor = 0;
    for (let i = 0; i < 12; i++) xor ^= frame[i];
    expect(frame[12]).toBe(xor);
  });
});

describe('Online Audit Regression Tests (P0 Cross-Account Isolation, Telemetry PUT, P1 Power Source)', () => {
  it('strictly isolates owner-scoped sync payloads across local, Account A, and Account B for all 5 entity types', () => {
    const baseProfile = {
      id: 'default-rider',
      name: 'Account B',
      ftp: 230,
      weightKg: 70,
      bikeWeightKg: 8.5,
      maxHr: 188,
      restingHr: 56,
      wheelCircumferenceMm: 2105,
      cda: 0.32,
      crr: 0.004,
      defaultSmoothing: '3s' as const,
      trainerDifficulty: 50,
      audioCuesEnabled: true,
      powerMatchEnabled: false,
      updatedAt: 1000,
    };

    const dummySummary = {
      durationSec: 600,
      distanceM: 5000,
      elevationGainM: 100,
      avgPowerW: 200,
      maxPowerW: 300,
      normalizedPowerW: 205,
      intensityFactor: 0.9,
      tss: 15,
      totalWorkKj: 120,
      avgCadenceRpm: 88,
      maxCadenceRpm: 100,
      avgHrBpm: 145,
      maxHrBpm: 165,
      avgSpeedKmh: 30,
      maxSpeedKmh: 40,
      powerZoneSeconds: [0, 0, 0, 600, 0, 0, 0],
      hrZoneSeconds: [0, 0, 600, 0, 0],
    };

    const res = buildOwnerScopedSyncPayload({
      userId: 'user-B',
      profile: baseProfile,
      activities: [
        { id: 'act-local', title: 'Local', mode: 'sim', startedAt: 1, endedAt: 2, ftpAtRide: 220, summary: dummySummary, points: [], ownerId: 'local', syncStatus: 'local_only' },
        { id: 'act-A', title: 'Acc A', mode: 'sim', startedAt: 1, endedAt: 2, ftpAtRide: 220, summary: dummySummary, points: [], ownerId: 'user-A', syncStatus: 'pending' },
        { id: 'act-B-synced', title: 'Acc B synced', mode: 'sim', startedAt: 1, endedAt: 2, ftpAtRide: 220, summary: dummySummary, points: [], ownerId: 'user-B', syncStatus: 'synced' },
        { id: 'act-B-pending', title: 'Acc B pending', mode: 'sim', startedAt: 1, endedAt: 2, ftpAtRide: 220, summary: dummySummary, points: [], ownerId: 'user-B', syncStatus: 'pending' },
      ],
      routes: [
        { id: 'rt-preset', name: 'Preset', description: '', isPreset: true, totalDistanceM: 1000, elevationGainM: 10, maxGradePct: 1, avgGradePct: 1, loopable: false, points: [], createdAt: 1 },
        { id: 'rt-A', name: 'Route A', description: '', isPreset: false, totalDistanceM: 1000, elevationGainM: 10, maxGradePct: 1, avgGradePct: 1, loopable: false, points: [], ownerId: 'user-A', syncStatus: 'pending', createdAt: 1 },
        { id: 'rt-B', name: 'Route B', description: '', isPreset: false, totalDistanceM: 1000, elevationGainM: 10, maxGradePct: 1, avgGradePct: 1, loopable: false, points: [], ownerId: 'user-B', syncStatus: 'pending', createdAt: 1 },
      ],
      savedLocations: [
        { id: 'loc-local', name: 'Local Loc', region: 'timur', lat: -6.9, lon: 107.65, isCustom: true, ownerId: 'local', createdAt: 1 },
        { id: 'loc-B', name: 'Loc B', region: 'timur', lat: -6.9, lon: 107.65, isCustom: true, ownerId: 'user-B', syncStatus: 'pending', createdAt: 1 },
      ],
      workouts: [
        { id: 'wk-local', name: 'Local Wk', description: '', category: 'custom', isPreset: false, author: 'me', blocks: [], ownerId: 'local', syncStatus: 'local_only', createdAt: 1, updatedAt: 1 },
        { id: 'wk-A', name: 'Wk A', description: '', category: 'custom', isPreset: false, author: 'A', blocks: [], ownerId: 'user-A', syncStatus: 'pending', createdAt: 1, updatedAt: 1 },
        { id: 'wk-B', name: 'Wk B', description: '', category: 'custom', isPreset: false, author: 'B', blocks: [], ownerId: 'user-B', syncStatus: 'pending', createdAt: 1, updatedAt: 1 },
      ],
      trainingPlans: [
        { id: 'pl-A', name: 'Plan A', focus: 'climbing', durationMonths: 1, daysPerWeek: 3, ftpTestType: 'ramp', startDateIso: '2026-01-01', startFtpW: 200, targetFtpW: 220, currentFtpW: 200, isActive: true, weeks: [], ftpHistory: [], ownerId: 'user-A', syncStatus: 'pending', createdAt: 1, updatedAt: 1 },
        { id: 'pl-B', name: 'Plan B', focus: 'climbing', durationMonths: 1, daysPerWeek: 3, ftpTestType: 'ramp', startDateIso: '2026-01-01', startFtpW: 200, targetFtpW: 220, currentFtpW: 200, isActive: true, weeks: [], ftpHistory: [], ownerId: 'user-B', syncStatus: 'pending', createdAt: 1, updatedAt: 1 },
      ],
    });

    expect(res.payload.activities.map((a) => a.id)).toEqual(['act-B-pending']);
    expect(res.payload.customRoutes.map((r) => r.id)).toEqual(['rt-B']);
    expect(res.payload.savedLocations.map((l) => l.id)).toEqual(['loc-B']);
    expect(res.payload.workouts.map((w) => w.id)).toEqual(['wk-B']);
    expect(res.payload.trainingPlans.map((p) => p.id)).toEqual(['pl-B']);
  });

  it('returns false when activity telemetry PUT returns HTTP 500 so activity stays pending', async () => {
    const fakeAct = {
      id: 'act-fail-500',
      title: 'Test',
      mode: 'sim' as const,
      startedAt: 1,
      endedAt: 2,
      ftpAtRide: 220,
      summary: {} as never,
      points: [{ timestamp: 1, elapsedSec: 1, powerW: 200, cadenceRpm: 85, heartRateBpm: 140, speedKmh: 30, distanceM: 10, elevationM: 700, gradePct: 1 }],
    };
    const failFetch = (async () => new Response('err', { status: 500 })) as unknown as typeof fetch;
    const okFetch = (async () => new Response('{"ok":true}', { status: 200 })) as unknown as typeof fetch;

    expect(await uploadActivityTelemetry('tok', fakeAct, failFetch)).toBe(false);
    expect(await uploadActivityTelemetry('tok', fakeAct, okFetch)).toBe(true);
  });

  it('classifies physical HR strap + mock power trainer as virtual_simulator (not ble_hardware)', () => {
    const hrPlusMock = [
      { id: 'hrm-1', name: 'A-tech HRM', transport: 'web-bluetooth' as const, capabilities: ['hrs' as const], connected: true, lastSeenAt: 1, readings: { heartRateBpm: 145 } },
      { id: 'mock-1', name: 'Virtual Simulator', transport: 'mock' as const, capabilities: ['ftms' as const], connected: true, lastSeenAt: 1, readings: { powerW: 220 } },
    ];
    expect(
      resolvePowerSensorSource(hrPlusMock, {
        power: 'mock-1',
        cadence: 'mock-1',
        speed: 'mock-1',
        heartRate: 'hrm-1',
        controllable: 'mock-1',
      }),
    ).toBe('virtual_simulator');

    const realTrainer = [
      { id: 'hrm-1', name: 'A-tech HRM', transport: 'web-bluetooth' as const, capabilities: ['hrs' as const], connected: true, lastSeenAt: 1, readings: { heartRateBpm: 145 } },
      { id: 'think-1', name: 'Think X501', transport: 'web-bluetooth' as const, capabilities: ['ftms' as const], connected: true, lastSeenAt: 1, readings: { powerW: 220 } },
    ];
    expect(
      resolvePowerSensorSource(realTrainer, {
        power: 'think-1',
        cadence: 'think-1',
        speed: 'think-1',
        heartRate: 'hrm-1',
        controllable: 'think-1',
      }),
    ).toBe('ble_hardware');
  });

  it('keeps room intact on sudden offline drop and immediately triggers reconnect when online returns', () => {
    const states: string[] = [];
    const origWS = globalThis.WebSocket;
    let openedUrls: string[] = [];
    class FakeWebSocket {
      static OPEN = 1;
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      sent: string[] = [];
      constructor(url: string) {
        openedUrls.push(url);
      }
      send(data: string) {
        this.sent.push(data);
      }
      close() {
        this.readyState = 3;
      }
    }
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWebSocket;
    try {
      realtimeClient.connect({
        token: 'jwt-1',
        roomId: 'peloton:pacer-25',
        joinProfile: { name: 'Arya', jersey: '#f05423', bike: '#111', weightKg: 70, src: 'ble_hardware' },
        callbacks: { onStateChange: (s) => states.push(s) },
      });
      realtimeClient.sendTelemetry({ d: 4520, v: 33.4, w: 205, wkg: 2.93, rpm: 88, g: 1.5, lane: 1.12, draft: 0.35 });

      // Simulate sudden internet drop mid-ride
      realtimeClient.handleBrowserOffline();
      expect(realtimeClient.getRoomId()).toBe('peloton:pacer-25');
      expect(realtimeClient.getState()).toBe('reconnecting');

      // Simulate internet coming back immediately
      realtimeClient.triggerImmediateReconnect();
      expect(openedUrls.length).toBeGreaterThanOrEqual(2);
      expect(openedUrls[openedUrls.length - 1]).toContain('room=peloton%3Apacer-25');
      expect(states).toContain('reconnecting');
    } finally {
      realtimeClient.disconnect();
      (globalThis as unknown as { WebSocket: unknown }).WebSocket = origWS;
    }
  });

  it('prevents 3D terrain loop-seam wraparound & clamps tight hairpin inside bank offset', () => {
    const flatLoop = PRESET_ROUTES.find((r) => r.id === 'preset-flat-tempo-loop')!;
    const pts = buildRoad3DPoints(flatLoop, 1.25);
    const totalM = pts[pts.length - 1].distanceM;

    // Non-wrapping finite geometry endpoint MUST stay at ~-19km, NEVER wrap back to (0,0,0)!
    const endFrame = sampleRoadFrameAtDistance(pts, totalM, false);
    const startFrame = sampleRoadFrameAtDistance(pts, 0, false);
    const endToStart = Math.hypot(
      endFrame.position.x - startFrame.position.x,
      endFrame.position.z - startFrame.position.z,
    );
    expect(endToStart).toBeGreaterThan(10000);

    // Sharp right hairpin (radius = 30m) MUST clamp right-side bank cap strictly below 30m
    const hairpinSamples = Array.from({ length: 40 }, (_, i) => {
      const angle = (i / 39) * Math.PI; // 180-degree right turn of radius 30m
      const R = 30;
      return {
        dist: i * ((Math.PI * R) / 39),
        frame: {
          position: { x: R - Math.cos(angle) * R, y: 0, z: -Math.sin(angle) * R },
          tangent: { x: Math.sin(angle), y: 0, z: -Math.cos(angle) },
          right: { x: Math.cos(angle), y: 0, z: Math.sin(angle) },
          up: { x: 0, y: 1, z: 0 },
          gradePct: 0,
          elevationM: 700,
        },
      };
    });
    const { rightCaps, leftCaps, isClearOfRoad } = computeRoadBankSideCaps(hairpinSamples, 3.85, 130);
    // Mid-hairpin right cap must stay well inside curvature center (< 22m instead of folding 130m across road!)
    expect(rightCaps[20]).toBeLessThan(22);
    // Outer left side can still expand smoothly
    expect(leftCaps[20]).toBeGreaterThan(rightCaps[20]);
    // Point directly on road asphalt must fail clearance check
    expect(isClearOfRoad(hairpinSamples[10].frame.position.x, hairpinSamples[10].frame.position.z, 5)).toBe(false);
  });

  it('advances peloton riders smoothly with monotonic PLL velocity without surge-brake oscillation', () => {
    const serverSpeedKmh = 36; // 10.0 m/s
    let visualDistM = 1000;
    let visualSpeedMs = 10.0;
    let serverDistM = 1000;
    let lastServerTickSec = 0;

    const frameSpeeds: number[] = [];
    // Simulate 3 seconds at 60 FPS with 250ms server updates (+ slight +/-20ms jitter)
    const dt = 1 / 60;
    for (let f = 1; f <= 180; f++) {
      const t = f * dt;
      // Server packet arrives every 250ms
      if (t - lastServerTickSec >= 0.25) {
        serverDistM += 10.0 * (t - lastServerTickSec);
        lastServerTickSec = t;
      }
      const prevDist = visualDistM;
      const res = stepRemoteRiderDistancePLL({
        visualDistM,
        visualSpeedMs,
        serverDistM,
        serverSpeedKmh,
        elapsedSincePosChangeSec: t - lastServerTickSec,
        dtSec: dt,
        totalDistanceM: 20000,
        loopable: true,
      });
      visualDistM = res.visualDistM;
      visualSpeedMs = res.visualSpeedMs;
      const instSpeedMs = signedLoopDeltaM(visualDistM, prevDist, 20000, true) / dt;
      frameSpeeds.push(instSpeedMs);
    }

    const minSpd = Math.min(...frameSpeeds);
    const maxSpd = Math.max(...frameSpeeds);
    // Speed must stay tightly locked near 10.0 m/s (no braking drops, no surges!)
    expect(minSpd).toBeGreaterThan(9.5);
    expect(maxSpd).toBeLessThan(10.5);

    // Loop-seam wrap from 19999m -> 2m must advance smoothly forward without snapping backwards!
    const wrapRes = stepRemoteRiderDistancePLL({
      visualDistM: 19999.5,
      visualSpeedMs: 10,
      serverDistM: 1.5,
      serverSpeedKmh: 36,
      elapsedSincePosChangeSec: 0,
      dtSec: 1 / 60,
      totalDistanceM: 20000,
      loopable: true,
    });
    expect(wrapRes.hardSnapped).toBe(false);
    expect(signedLoopDeltaM(wrapRes.visualDistM, 19999.5, 20000, true)).toBeGreaterThan(0);
  });

  it('enforces symmetric wind heading and front-breaking-wind penalty vs peloton draft', () => {
    const flatLoop = PRESET_ROUTES.find((r) => r.id === 'preset-flat-tempo-loop')!;
    const rs = getRouteStateAtDistance(flatLoop, 13880);
    expect(rs.headingDeg).toBeDefined();
    expect(rs.headingDeg).toBeCloseTo(computeSyntheticRouteHeadingDeg(13880), 2);

    const wind = { speedKmh: 10, fromDeg: 35, gustKmh: 10, preset: 'breeze' as const };

    // Rider breaking wind in FRONT (no bots ahead) vs drafting inside peloton at IDENTICAL 3.0 W/kg (210W)
    const aeroFront = evaluateAeroState({
      speedKmh: 33,
      cda: 0.32,
      riderWeightKg: 70,
      bikeWeightKg: 8.5,
      headingDeg: rs.headingDeg,
      wind,
      playerDistanceM: 13880,
      playerLaneM: 1.12,
      candidates: [
        { id: 'pacer', distanceM: 13868, laneOffsetM: 0.65 }, // behind player (-12m)
      ],
      route: flatLoop,
      prevDraftFactor: 0,
      dtSec: 1,
    });
    const aeroPeloton = evaluateAeroState({
      speedKmh: 33,
      cda: 0.32,
      riderWeightKg: 70,
      bikeWeightKg: 8.5,
      headingDeg: rs.headingDeg,
      wind,
      playerDistanceM: 13880,
      playerLaneM: 1.12,
      candidates: [
        { id: 'pacer', distanceM: 13882.2, laneOffsetM: 0.9 },
        { id: 'escort-1', distanceM: 13884.5, laneOffsetM: 1.25 },
        { id: 'escort-2', distanceM: 13886.8, laneOffsetM: 1.0 },
      ],
      route: flatLoop,
      prevDraftFactor: 0.35,
      dtSec: 1,
    });

    expect(aeroFront.draftFactor).toBe(0);
    expect(aeroFront.aeroDragW).toBeGreaterThan(100);
    expect(aeroPeloton.draftFactor).toBeGreaterThan(0.3);
    expect(aeroFront.effectiveGradeDeltaPct).toBeGreaterThan(aeroPeloton.effectiveGradeDeltaPct + 0.5);

    // At identical 210W (3.0 W/kg), pulling in FRONT must be >= 4 km/h SLOWER than drafting in peloton!
    const front30Kmh =
      solveSpeedMs({
        powerW: 210,
        gradePct: 0,
        riderWeightKg: 70,
        bikeWeightKg: 8.5,
        cda: 0.32,
        crr: 0.004,
        headwindMs: aeroFront.headwindMs,
        draftFactor: aeroFront.draftFactor,
      }) * 3.6;
    const draft30Kmh =
      solveSpeedMs({
        powerW: 210,
        gradePct: 0,
        riderWeightKg: 70,
        bikeWeightKg: 8.5,
        cda: 0.32,
        crr: 0.004,
        headwindMs: aeroPeloton.headwindMs,
        draftFactor: aeroPeloton.draftFactor,
      }) * 3.6;
    expect(draft30Kmh - front30Kmh).toBeGreaterThan(4.0);

    // At 1.6 W/kg (112W) in front, rider MUST be >= 6 km/h SLOWER than 3.0 W/kg Pacer (204W) in same wind!
    const front16Kmh =
      solveSpeedMs({
        powerW: 112,
        gradePct: 0,
        riderWeightKg: 70,
        bikeWeightKg: 8.5,
        cda: 0.32,
        crr: 0.004,
        headwindMs: aeroFront.headwindMs,
        draftFactor: 0,
      }) * 3.6;
    const pacer30Kmh =
      solveSpeedMs({
        powerW: 204,
        gradePct: 0,
        riderWeightKg: 68,
        bikeWeightKg: 8.5,
        cda: 0.32,
        crr: 0.004,
        headwindMs: aeroFront.headwindMs,
        draftFactor: 0,
      }) * 3.6;
    expect(pacer30Kmh - front16Kmh).toBeGreaterThan(6.0);
    expect(front16Kmh).toBeLessThan(27.0);
  });
});
