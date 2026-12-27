import { create } from 'zustand';
import type {
  ActivityRecord,
  BleDeviceInfo,
  LiveTelemetry,
  PowerSmoothing,
  RideMode,
  RiderProfile,
  Route,
  SensorAssignments,
  SensorCapability,
  SensorRole,
  TelemetryPoint,
  Workout,
} from '../types/cycling';
import { DEFAULT_RIDER_PROFILE, db, initializeOfflineDatabase } from '../db/database';
import { sensorManager } from '../core/ble/sensorManager';
import { computeRollingAverage, summarizeActivity } from '../core/analytics';
import { getRouteStateAtDistance, stepVirtualSpeedKmh } from '../core/physics';
import {
  evaluateWorkoutAtTime,
  flattenWorkoutBlocks,
  playIntervalCue,
} from '../core/workout/engine';

export type AppTab = 'ride' | 'workouts' | 'routes' | 'sensors' | 'history' | 'profile';

const EMPTY_TELEMETRY: LiveTelemetry = {
  powerInstantW: 0,
  power3sW: 0,
  power10sW: 0,
  cadenceRpm: 0,
  heartRateBpm: 0,
  speedKmh: 0,
  distanceM: 0,
  elevationM: 0,
  elevationGainM: 0,
  gradePct: 0,
  targetPowerW: 0,
  resistancePct: 30,
  elapsedSec: 0,
};

let tickTimer: ReturnType<typeof setInterval> | null = null;
let powerWindowBuffer: number[] = [];
let lastCueKey = '';
let sensorUnsubscribe: (() => void) | null = null;

interface AppState {
  activeTab: AppTab;
  dbReady: boolean;
  isOnline: boolean;
  toast: { message: string; type: 'info' | 'success' | 'error' } | null;

  profile: RiderProfile;
  workouts: Workout[];
  routes: Route[];
  activities: ActivityRecord[];

  // BLE state
  devices: BleDeviceInfo[];
  assignments: SensorAssignments;
  lastCommandLabel: string;
  bleLogs: string[];
  bleScanning: boolean;
  bleScanLabel: string;
  bleAcceptAll: boolean;
  simEffortW: number;
  simCadenceRpm: number;

  // Ride session state
  rideMode: RideMode;
  rideStatus: 'idle' | 'running' | 'paused';
  selectedWorkoutId: string;
  selectedRouteId: string;
  intensityBiasPct: number;
  manualResistancePct: number;
  powerSmoothing: PowerSmoothing;
  workoutElapsedSec: number;
  startedAt: number | null;
  telemetry: LiveTelemetry;
  recordedPoints: TelemetryPoint[];
  lastSavedActivityId: string | null;

  // Actions
  init: () => Promise<void>;
  setActiveTab: (tab: AppTab) => void;
  showToast: (message: string, type?: 'info' | 'success' | 'error') => void;
  clearToast: () => void;

  // Profile actions
  updateProfile: (patch: Partial<RiderProfile>) => Promise<void>;

  // Workout CRUD
  saveWorkout: (workout: Workout) => Promise<void>;
  deleteWorkout: (id: string) => Promise<void>;
  selectWorkoutAndRide: (id: string) => void;

  // Route CRUD
  saveRoute: (route: Route) => Promise<void>;
  deleteRoute: (id: string) => Promise<void>;
  selectRouteAndRide: (id: string) => void;

  // Activity actions
  deleteActivity: (id: string) => Promise<void>;

  // BLE actions
  connectBleDevice: (service: SensorCapability | 'any', acceptAllOverride?: boolean) => Promise<void>;
  cancelBleScan: () => void;
  setBleAcceptAll: (enabled: boolean) => void;
  connectSimulator: () => Promise<void>;
  disconnectDevice: (deviceId: string) => Promise<void>;
  assignSensorRole: (role: SensorRole, deviceId: string | null) => void;
  setSimulatorEffort: (watts: number, cadenceRpm?: number) => void;

  // Ride controls
  setRideMode: (mode: RideMode) => void;
  setSelectedWorkoutId: (id: string) => void;
  setSelectedRouteId: (id: string) => void;
  setPowerSmoothing: (smoothing: PowerSmoothing) => void;
  adjustIntensityBias: (deltaPct: number) => void;
  setManualResistancePct: (pct: number) => void;
  skipWorkoutBlock: (direction: 1 | -1) => void;
  startRide: () => void;
  pauseRide: () => void;
  resumeRide: () => void;
  finishAndSaveRide: (customTitle?: string) => Promise<ActivityRecord | null>;
  discardRide: () => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  activeTab: 'ride',
  dbReady: false,
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  toast: null,

  profile: DEFAULT_RIDER_PROFILE,
  workouts: [],
  routes: [],
  activities: [],

  devices: [],
  assignments: {
    power: null,
    cadence: null,
    speed: null,
    heartRate: null,
    controllable: null,
  },
  lastCommandLabel: 'Idle',
  bleLogs: [],
  bleScanning: false,
  bleScanLabel: '',
  bleAcceptAll: true,
  simEffortW: 185,
  simCadenceRpm: 88,

  rideMode: 'erg',
  rideStatus: 'idle',
  selectedWorkoutId: 'preset-sweetspot-2x15',
  selectedRouteId: 'preset-rshs-lembang',
  intensityBiasPct: 100,
  manualResistancePct: 30,
  powerSmoothing: '3s',
  workoutElapsedSec: 0,
  startedAt: null,
  telemetry: { ...EMPTY_TELEMETRY },
  recordedPoints: [],
  lastSavedActivityId: null,

  init: async () => {
    if (get().dbReady) return;
    const { profile, workouts, routes, activities } = await initializeOfflineDatabase();

    set({
      dbReady: true,
      profile,
      workouts,
      routes,
      activities,
      powerSmoothing: profile.defaultSmoothing,
      selectedWorkoutId: workouts[0]?.id ?? 'preset-sweetspot-2x15',
      selectedRouteId:
        routes.find((r) => r.id === 'preset-rshs-lembang')?.id ?? routes[0]?.id ?? 'preset-rshs-lembang',
    });

    if (typeof window !== 'undefined') {
      const updateOnline = () => set({ isOnline: navigator.onLine });
      window.addEventListener('online', updateOnline);
      window.addEventListener('offline', updateOnline);
    }

    if (!sensorUnsubscribe) {
      sensorUnsubscribe = sensorManager.subscribe((snap) => {
        const state = get();
        const powerInstant = snap.merged.powerW;
        // Maintain live instant metrics even while idle so rider sees sensor activity immediately
        if (state.rideStatus === 'idle') {
          powerWindowBuffer.push(powerInstant);
          if (powerWindowBuffer.length > 20) powerWindowBuffer.shift();
          set({
            devices: snap.devices,
            assignments: snap.assignments,
            lastCommandLabel: snap.lastCommandLabel,
            bleLogs: snap.bleLogs,
            telemetry: {
              ...state.telemetry,
              powerInstantW: powerInstant,
              power3sW: computeRollingAverage(powerWindowBuffer, 6),
              power10sW: computeRollingAverage(powerWindowBuffer, 20),
              cadenceRpm: snap.merged.cadenceRpm,
              heartRateBpm: snap.merged.heartRateBpm,
            },
          });
        } else {
          set({
            devices: snap.devices,
            assignments: snap.assignments,
            lastCommandLabel: snap.lastCommandLabel,
            bleLogs: snap.bleLogs,
          });
        }
      });
    }
  },

  setActiveTab: (tab) => set({ activeTab: tab }),

  showToast: (message, type = 'info') => {
    set({ toast: { message, type } });
    setTimeout(() => {
      const current = get().toast;
      if (current && current.message === message) {
        set({ toast: null });
      }
    }, 3600);
  },

  clearToast: () => set({ toast: null }),

  updateProfile: async (patch) => {
    const updated: RiderProfile = {
      ...get().profile,
      ...patch,
      updatedAt: Date.now(),
    };
    await db.profiles.put(updated);
    set({
      profile: updated,
      powerSmoothing: updated.defaultSmoothing,
    });
    get().showToast('Profil pengendara disimpan secara offline.', 'success');
  },

  saveWorkout: async (workout) => {
    const normalized: Workout = { ...workout, updatedAt: Date.now() };
    await db.workouts.put(normalized);
    const workouts = await db.workouts.orderBy('updatedAt').reverse().toArray();
    set({ workouts, selectedWorkoutId: normalized.id });
    get().showToast(`Workout "${normalized.name}" tersimpan offline.`, 'success');
  },

  deleteWorkout: async (id) => {
    await db.workouts.delete(id);
    const workouts = await db.workouts.orderBy('updatedAt').reverse().toArray();
    const sel = get().selectedWorkoutId === id ? (workouts[0]?.id ?? '') : get().selectedWorkoutId;
    set({ workouts, selectedWorkoutId: sel });
    get().showToast('Workout dihapus.', 'info');
  },

  selectWorkoutAndRide: (id) => {
    set({
      selectedWorkoutId: id,
      rideMode: 'erg',
      activeTab: 'ride',
      workoutElapsedSec: get().rideStatus === 'idle' ? 0 : get().workoutElapsedSec,
    });
  },

  saveRoute: async (route) => {
    await db.routes.put(route);
    const routes = await db.routes.orderBy('createdAt').toArray();
    set({ routes, selectedRouteId: route.id });
    get().showToast(`Rute "${route.name}" tersimpan offline.`, 'success');
  },

  deleteRoute: async (id) => {
    await db.routes.delete(id);
    const routes = await db.routes.orderBy('createdAt').toArray();
    const sel = get().selectedRouteId === id ? (routes[0]?.id ?? '') : get().selectedRouteId;
    set({ routes, selectedRouteId: sel });
    get().showToast('Rute dihapus.', 'info');
  },

  selectRouteAndRide: (id) => {
    set({
      selectedRouteId: id,
      rideMode: 'sim',
      activeTab: 'ride',
    });
  },

  deleteActivity: async (id) => {
    await db.activities.delete(id);
    const activities = await db.activities.orderBy('startedAt').reverse().toArray();
    set({ activities });
    get().showToast('Riwayat latihan dihapus.', 'info');
  },

  setBleAcceptAll: (enabled) => set({ bleAcceptAll: enabled }),

  cancelBleScan: () => {
    const bridge = (
      window as unknown as { trainingBikeDesktop?: { cancelBleSelection?: () => void } }
    ).trainingBikeDesktop;
    bridge?.cancelBleSelection?.();
    set({ bleScanning: false, bleScanLabel: '' });
  },

  connectBleDevice: async (service, acceptAllOverride) => {
    const acceptAll = acceptAllOverride ?? get().bleAcceptAll;
    const labelMap: Record<SensorCapability | 'any', string> = {
      ftms: 'Scan Smart Trainer (FTMS / FE-C / Wahoo)',
      cps: 'Scan Power Meter (CPS)',
      csc: 'Scan Cadence / Speed (CSC)',
      hrs: 'Scan Heart Rate (HRS)',
      any: 'Scan Semua Perangkat BLE',
    };

    // Cancel any previous hung Electron scan cleanly first
    const bridge = (
      window as unknown as { trainingBikeDesktop?: { cancelBleSelection?: () => void } }
    ).trainingBikeDesktop;
    if (get().bleScanning) {
      bridge?.cancelBleSelection?.();
    }

    set({ bleScanning: true, bleScanLabel: labelMap[service] });
    try {
      const dev = await sensorManager.connectBle(service, get().profile.wheelCircumferenceMm, {
        acceptAllDevices: acceptAll,
      });
      get().showToast(
        `Terhubung ke ${dev.name} (${dev.capabilities.join(', ').toUpperCase()})`,
        'success',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sensorManager.pushLog(`Error BLE: ${msg}`);
      if (
        !msg.toLowerCase().includes('cancelled') &&
        !msg.toLowerCase().includes('canceled') &&
        !msg.toLowerCase().includes('user cancelled')
      ) {
        get().showToast(msg, 'error');
      }
    } finally {
      set({ bleScanning: false, bleScanLabel: '' });
    }
  },

  connectSimulator: async () => {
    const dev = await sensorManager.connectSimulator(get().profile.wheelCircumferenceMm);
    const effort = sensorManager.mockTransport.getVirtualEffort();
    set({ simEffortW: effort.effortW, simCadenceRpm: effort.cadenceRpm });
    get().showToast(`${dev.name} aktif (Mode Simulasi Offline).`, 'success');
  },

  disconnectDevice: async (deviceId) => {
    await sensorManager.disconnect(deviceId);
    get().showToast('Perangkat diputuskan.', 'info');
  },

  assignSensorRole: (role, deviceId) => {
    sensorManager.assignRole(role, deviceId);
  },

  setSimulatorEffort: (watts, cadenceRpm) => {
    sensorManager.mockTransport.setVirtualEffort(watts, cadenceRpm);
    const eff = sensorManager.mockTransport.getVirtualEffort();
    set({ simEffortW: eff.effortW, simCadenceRpm: eff.cadenceRpm });
  },

  setRideMode: (mode) => {
    set({ rideMode: mode });
    const state = get();
    if (state.rideStatus === 'running') {
      if (mode === 'resistance') {
        void sensorManager.sendResistanceLevel(state.manualResistancePct, { force: true });
      } else if (mode === 'sim') {
        const effGrade = state.telemetry.gradePct * (state.profile.trainerDifficulty / 100);
        void sensorManager.sendSimParameters({ gradePct: effGrade, crr: state.profile.crr }, { force: true });
      } else if (mode === 'erg' && state.telemetry.targetPowerW > 0) {
        void sensorManager.sendErgTargetPower(state.telemetry.targetPowerW, {
          force: true,
          powerMatchEnabled: state.profile.powerMatchEnabled,
        });
      }
    }
  },

  setSelectedWorkoutId: (id) => {
    set({
      selectedWorkoutId: id,
      ...(get().rideStatus === 'idle' ? { workoutElapsedSec: 0 } : {}),
    });
  },

  setSelectedRouteId: (id) => set({ selectedRouteId: id }),

  setPowerSmoothing: (smoothing) => set({ powerSmoothing: smoothing }),

  adjustIntensityBias: (deltaPct) => {
    const next = Math.max(50, Math.min(150, get().intensityBiasPct + deltaPct));
    set({ intensityBiasPct: next });
  },

  setManualResistancePct: (pct) => {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    set({
      manualResistancePct: clamped,
      telemetry: { ...get().telemetry, resistancePct: clamped },
    });
    if (get().rideMode === 'resistance') {
      void sensorManager.sendResistanceLevel(clamped, { force: true });
    }
  },

  skipWorkoutBlock: (direction) => {
    const state = get();
    const workout = state.workouts.find((w) => w.id === state.selectedWorkoutId);
    if (!workout) return;
    const segments = flattenWorkoutBlocks(workout.blocks);
    if (segments.length === 0) return;

    const currentIdx = segments.findIndex(
      (s) => state.workoutElapsedSec >= s.startSec && state.workoutElapsedSec < s.endSec,
    );
    if (currentIdx === -1) return;

    const nextIdx = Math.max(0, Math.min(segments.length - 1, currentIdx + direction));
    set({ workoutElapsedSec: segments[nextIdx].startSec });
    lastCueKey = '';
  },

  startRide: () => {
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }

    const state = get();
    const selectedRoute = state.routes.find((r) => r.id === state.selectedRouteId);
    const startElev = selectedRoute?.points[0]?.elevationM ?? 0;

    powerWindowBuffer = [];
    lastCueKey = '';

    set({
      rideStatus: 'running',
      startedAt: Date.now(),
      workoutElapsedSec: 0,
      recordedPoints: [],
      lastSavedActivityId: null,
      telemetry: {
        ...EMPTY_TELEMETRY,
        elevationM: startElev,
        resistancePct: state.manualResistancePct,
      },
    });

    const runTick = () => {
      const s = get();
      if (s.rideStatus !== 'running') return;

      const merged = sensorManager.getSnapshot().merged;
      const now = Date.now();
      const powerW = Math.max(0, Math.round(merged.powerW));
      const cadenceRpm = Math.max(0, Math.round(merged.cadenceRpm));
      const heartRateBpm = Math.max(0, Math.round(merged.heartRateBpm));

      powerWindowBuffer.push(powerW);
      if (powerWindowBuffer.length > 10) powerWindowBuffer.shift();

      const power3sW = computeRollingAverage(powerWindowBuffer, 3);
      const power10sW = computeRollingAverage(powerWindowBuffer, 10);

      const nextElapsedSec = s.telemetry.elapsedSec + 1;
      let nextWorkoutElapsedSec = s.workoutElapsedSec;
      let targetPowerW = 0;
      let gradePct = 0;
      let elevationM = s.telemetry.elevationM;
      let elevationGainM = s.telemetry.elevationGainM;
      let lat: number | undefined;
      let lon: number | undefined;

      // Determine active control & target grade/power
      if (s.rideMode === 'erg') {
        const workout = s.workouts.find((w) => w.id === s.selectedWorkoutId);
        if (workout) {
          const segments = flattenWorkoutBlocks(workout.blocks);
          const snap = evaluateWorkoutAtTime(
            segments,
            s.workoutElapsedSec,
            s.profile.ftp,
            s.intensityBiasPct,
          );
          targetPowerW = snap.targetPowerW;

          if (!snap.completed) {
            // Audio countdown cues (3-2-1-GO)
            if (s.profile.audioCuesEnabled && snap.currentSegment) {
              const rem = Math.round(snap.segmentRemainingSec);
              const cueId = `${snap.currentSegment.id}:${rem}`;
              if (cueId !== lastCueKey) {
                if (rem === 3 || rem === 2 || rem === 1) {
                  lastCueKey = cueId;
                  playIntervalCue('countdown');
                } else if (snap.segmentElapsedSec === 0 && snap.currentSegment.index > 0) {
                  lastCueKey = cueId;
                  playIntervalCue('transition');
                }
              }
            }

            if (snap.isFreeRide) {
              void sensorManager.sendSimParameters({ gradePct: 0, crr: s.profile.crr });
            } else {
              void sensorManager.sendErgTargetPower(targetPowerW, {
                powerMatchEnabled: s.profile.powerMatchEnabled,
              });
            }
            nextWorkoutElapsedSec = s.workoutElapsedSec + 1;
          } else {
            const finishCueId = `finish:${workout.id}`;
            if (s.profile.audioCuesEnabled && lastCueKey !== finishCueId) {
              lastCueKey = finishCueId;
              playIntervalCue('finish');
            }
            // Gently release ERG to flat road once structured workout finishes
            void sensorManager.sendSimParameters({ gradePct: 0, crr: s.profile.crr });
          }
        }
      } else if (s.rideMode === 'sim') {
        const route = s.routes.find((r) => r.id === s.selectedRouteId);
        if (route) {
          const routeState = getRouteStateAtDistance(route, s.telemetry.distanceM);
          gradePct = routeState.gradePct;
          lat = routeState.lat;
          lon = routeState.lon;
          const prevElev = s.telemetry.elevationM;
          elevationM = routeState.elevationM;
          if (elevationM > prevElev && s.telemetry.elapsedSec > 0) {
            elevationGainM += elevationM - prevElev;
          }
          const scaledGrade = gradePct * (s.profile.trainerDifficulty / 100);
          void sensorManager.sendSimParameters({
            gradePct: scaledGrade,
            crr: s.profile.crr,
            cw: Number((0.5 * 1.225 * s.profile.cda * 2.5).toFixed(2)),
          });
        }
      } else {
        // Manual Resistance mode
        void sensorManager.sendResistanceLevel(s.manualResistancePct);
      }

      // Compute virtual speed from cycling physics (or use direct wheel speed sensor if assigned & non-mock)
      const speedKmh = stepVirtualSpeedKmh(
        s.telemetry.speedKmh,
        {
          powerW,
          gradePct: s.rideMode === 'sim' ? gradePct : 0,
          riderWeightKg: s.profile.weightKg,
          bikeWeightKg: s.profile.bikeWeightKg,
          cda: s.profile.cda,
          crr: s.profile.crr,
        },
        1,
      );

      const nextDistanceM = s.telemetry.distanceM + speedKmh / 3.6;

      const point: TelemetryPoint = {
        timestamp: now,
        elapsedSec: nextElapsedSec,
        powerW,
        targetPowerW: s.rideMode === 'erg' ? targetPowerW : undefined,
        cadenceRpm,
        heartRateBpm,
        speedKmh,
        distanceM: Number(nextDistanceM.toFixed(1)),
        elevationM: Number(elevationM.toFixed(1)),
        gradePct: Number(gradePct.toFixed(1)),
        lat,
        lon,
        resistancePct: s.rideMode === 'resistance' ? s.manualResistancePct : undefined,
      };

      set({
        workoutElapsedSec: nextWorkoutElapsedSec,
        telemetry: {
          powerInstantW: powerW,
          power3sW,
          power10sW,
          cadenceRpm,
          heartRateBpm,
          speedKmh,
          distanceM: nextDistanceM,
          elevationM,
          elevationGainM,
          gradePct,
          targetPowerW,
          resistancePct: s.manualResistancePct,
          elapsedSec: nextElapsedSec,
        },
        recordedPoints: [...s.recordedPoints, point],
      });
    };

    tickTimer = setInterval(runTick, 1000);
    runTick();
  },

  pauseRide: () => {
    if (get().rideStatus === 'running') {
      set({ rideStatus: 'paused' });
    }
  },

  resumeRide: () => {
    if (get().rideStatus === 'paused') {
      set({ rideStatus: 'running' });
    }
  },

  finishAndSaveRide: async (customTitle) => {
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }

    const state = get();
    if (state.recordedPoints.length === 0) {
      set({ rideStatus: 'idle', startedAt: null, workoutElapsedSec: 0, telemetry: { ...EMPTY_TELEMETRY } });
      return null;
    }

    const workout = state.workouts.find((w) => w.id === state.selectedWorkoutId);
    const route = state.routes.find((r) => r.id === state.selectedRouteId);
    const defaultTitle =
      state.rideMode === 'erg' && workout
        ? `ERG: ${workout.name}`
        : state.rideMode === 'sim' && route
          ? `SIM: ${route.name}`
          : 'Manual Resistance Ride';

    const summary = summarizeActivity(state.recordedPoints, state.profile.ftp, state.profile.maxHr);
    const record: ActivityRecord = {
      id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: customTitle?.trim() || defaultTitle,
      mode: state.rideMode,
      workoutId: state.rideMode === 'erg' ? workout?.id : undefined,
      workoutName: state.rideMode === 'erg' ? workout?.name : undefined,
      routeId: state.rideMode === 'sim' ? route?.id : undefined,
      routeName: state.rideMode === 'sim' ? route?.name : undefined,
      startedAt: state.startedAt ?? Date.now() - summary.durationSec * 1000,
      endedAt: Date.now(),
      ftpAtRide: state.profile.ftp,
      summary,
      points: state.recordedPoints,
    };

    await db.activities.put(record);
    const activities = await db.activities.orderBy('startedAt').reverse().toArray();

    set({
      rideStatus: 'idle',
      startedAt: null,
      workoutElapsedSec: 0,
      recordedPoints: [],
      telemetry: { ...EMPTY_TELEMETRY },
      activities,
      lastSavedActivityId: record.id,
      activeTab: 'history',
    });

    get().showToast(`Aktivitas "${record.title}" disimpan offline!`, 'success');
    return record;
  },

  discardRide: () => {
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    powerWindowBuffer = [];
    set({
      rideStatus: 'idle',
      startedAt: null,
      workoutElapsedSec: 0,
      recordedPoints: [],
      telemetry: { ...EMPTY_TELEMETRY },
    });
    get().showToast('Sesi dibatalkan.', 'info');
  },
}));
