import { create } from 'zustand';
import type {
  ActivityRecord,
  BleDeviceInfo,
  CameraAngleMode,
  CockpitViewMode,
  IntervalsConnectionConfig,
  LiveTelemetry,
  PowerSmoothing,
  RideMode,
  RiderProfile,
  Route,
  SavedLocation,
  SensorAssignments,
  SensorCapability,
  SensorRole,
  StravaConnectionConfig,
  TelemetryPoint,
  TrainingPlan,
  Workout,
} from '../types/cycling';
import { DEFAULT_RIDER_PROFILE, db, initializeOfflineDatabase } from '../db/database';
import { PRESET_ROUTES } from '../core/routes/presets';
import {
  buildStravaAuthorizeUrl,
  exchangeStravaCode,
  formatAthleteName,
  hasElectronStravaBridge,
  uploadActivityRecordToStrava,
} from '../core/strava/stravaClient';
import {
  formatIntervalsAthleteName,
  normalizeIntervalsAthleteId,
  testIntervalsConnection,
  uploadActivityRecordToIntervals,
} from '../core/integrations/intervalsClient';
import {
  enrichActivityWithRouteGps,
  findBestGpsRouteForActivity,
  inspectActivityGps,
} from '../core/export/gpsEnricher';
import { sensorManager } from '../core/ble/sensorManager';
import { computeRollingAverage, summarizeActivity } from '../core/analytics';
import { getRouteStateAtDistance, stepVirtualSpeedKmh } from '../core/physics';
import { evaluateAeroState } from '../core/aerodynamics';
import { enqueueSyncMutation, isLocalUnowned } from '../core/online/syncEngine';
import { useOnlineStore } from './useOnlineStore';

/**
 * Determines whether pedaling power truly comes from a physical BLE power meter / smart trainer
 * rather than the built-in MockTrainerTransport (even if a physical HR strap is connected!).
 */
export function resolvePowerSensorSource(
  devices: BleDeviceInfo[],
  assignments: SensorAssignments,
): 'ble_hardware' | 'virtual_simulator' {
  const powerDeviceId = assignments.power ?? assignments.controllable;
  if (powerDeviceId) {
    const dev = devices.find((d) => d.id === powerDeviceId && d.connected);
    if (dev) {
      return dev.transport === 'mock' ? 'virtual_simulator' : 'ble_hardware';
    }
  }
  const hasRealPowerDevice = devices.some(
    (d) =>
      d.connected &&
      d.transport !== 'mock' &&
      (d.capabilities.includes('ftms') || d.capabilities.includes('cps')),
  );
  return hasRealPowerDevice ? 'ble_hardware' : 'virtual_simulator';
}

function getActiveOwnerId(): string {
  const st = useOnlineStore.getState();
  return st.sessionMode === 'online' && st.user ? st.user.id : 'local';
}

function matchesOwner(ownerId: string | undefined, activeOwner: string): boolean {
  if (activeOwner === 'local') return isLocalUnowned(ownerId);
  return ownerId === activeOwner;
}
import {
  evaluateWorkoutAtTime,
  flattenWorkoutBlocks,
  playIntervalCue,
} from '../core/workout/engine';
import {
  appendJunctionToFreeRideRoute,
  autoContinueFreeRideRoute,
  createOfflineFreeRideRoute,
  performUTurnOnRoute,
  rerouteAtFreeRideJunction,
  spliceOnlineDestinationOntoRoute,
  type FreeRideSessionMeta,
} from '../core/routes/openMapGraph';
import {
  estimateFtpFromTestActivity,
  generateTrainingPlan,
  type GeneratePlanInput,
} from '../core/plans/planEngine';
import {
  BANDUNG_REGION_LABELS,
  findExistingMatchingLocation,
} from '../core/routes/locationClassifier';
import type { BandungRegion } from '../core/routes/bandungNetworkData';

import {draftMultiplier, withGarage} from '../core/garage/catalog';
import { backgroundTicker, computeElapsedWholeSeconds } from '../core/backgroundTicker';
export type AppTab = 'garage' | 'ride' | 'online' | 'plans' | 'workouts' | 'routes' | 'sensors' | 'history' | 'profile';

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

const RIDE_TICK_CHANNEL = 'ride-simulation-1hz';
let rideLastTickAtMs = 0;
let releaseRideKeepAlive: (() => void) | null = null;
let rideVisibilityCleanup: (() => void) | null = null;
let powerWindowBuffer: number[] = [];
let lastCueKey = '';
let sensorUnsubscribe: (() => void) | null = null;

function stopRideBackgroundLoops() {
  backgroundTicker.stop(RIDE_TICK_CHANNEL);
  rideLastTickAtMs = 0;
  if (rideVisibilityCleanup) {
    rideVisibilityCleanup();
    rideVisibilityCleanup = null;
  }
  if (releaseRideKeepAlive) {
    releaseRideKeepAlive();
    releaseRideKeepAlive = null;
  }
}
let pendingSpawnOverride: {
  distanceM: number;
  initialSpeedKmh: number;
  assistRemainingSec: number;
  targetSpeedKmh: number;
} | null = null;

interface AppState {
  activeTab: AppTab;
  dbReady: boolean;
  isOnline: boolean;
  toast: { message: string; type: 'info' | 'success' | 'error' } | null;

  profile: RiderProfile;
  workouts: Workout[];
  routes: Route[];
  savedLocations: SavedLocation[];
  activities: ActivityRecord[];
  trainingPlans: TrainingPlan[];
  activePlanSession: { planId: string; sessionId: string } | null;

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
  cockpitView: CockpitViewMode;
  cameraMode: CameraAngleMode;
  selectedWorkoutId: string;
  selectedRouteId: string;
  freeRideRoute: Route | null;
  freeRideMeta: FreeRideSessionMeta | null;
  intensityBiasPct: number;
  manualResistancePct: number;
  powerSmoothing: PowerSmoothing;
  workoutElapsedSec: number;
  startedAt: number | null;
  telemetry: LiveTelemetry;
  recordedPoints: TelemetryPoint[];
  lastSavedActivityId: string | null;

  // Cloud sync state (Intervals.icu + Strava)
  intervalsConnecting: boolean;
  intervalsUploadingActivityId: string | null;
  intervalsUploadStage: string;
  stravaConnecting: boolean;
  stravaUploadingActivityId: string | null;
  stravaUploadStage: string;

  // Actions
  init: () => Promise<void>;
  reloadForActiveOwner: () => Promise<void>;
  registerEphemeralRoute: (route: Route) => void;
  launchOnlineRide: (params: {
    route?: Route;
    routeId?: string;
    startDistanceM?: number;
    initialSpeedKmh?: number;
    speedMatchAssistSec?: number;
    autoStart?: boolean;
  }) => void;
  setActiveTab: (tab: AppTab) => void;
  showToast: (message: string, type?: 'info' | 'success' | 'error') => void;
  clearToast: () => void;

  // Profile & Cloud Sync actions
  updateProfile: (patch: Partial<RiderProfile>) => Promise<void>;
  saveIntervalsSettings: (patch: Partial<IntervalsConnectionConfig>) => Promise<void>;
  connectIntervals: (apiKey: string, athleteId?: string) => Promise<void>;
  disconnectIntervals: () => Promise<void>;
  uploadActivityToIntervals: (activityId: string) => Promise<ActivityRecord | null>;
  saveStravaSettings: (patch: Partial<StravaConnectionConfig>) => Promise<void>;
  connectStrava: (clientId: string, clientSecret: string) => Promise<void>;
  disconnectStrava: () => Promise<void>;
  uploadActivityToStrava: (activityId: string) => Promise<ActivityRecord | null>;

  // Workout CRUD
  saveWorkout: (workout: Workout) => Promise<void>;
  deleteWorkout: (id: string) => Promise<void>;
  selectWorkoutAndRide: (id: string) => void;

  // Route CRUD
  saveRoute: (route: Route) => Promise<void>;
  deleteRoute: (id: string) => Promise<void>;
  selectRouteAndRide: (id: string) => void;

  // Custom Saved Locations (auto-saved when searching places outside default 60 Bandung hubs)
  saveCustomLocation: (loc: SavedLocation, silent?: boolean) => Promise<SavedLocation>;
  updateCustomLocationRegion: (id: string, region: BandungRegion) => Promise<void>;
  deleteCustomLocation: (id: string) => Promise<void>;

  // Activity actions
  deleteActivity: (id: string) => Promise<void>;
  attachRouteGpsToActivity: (activityId: string, routeId: string) => Promise<ActivityRecord | null>;

  // Training Plan actions
  createTrainingPlan: (input: GeneratePlanInput) => Promise<TrainingPlan>;
  setActiveTrainingPlan: (planId: string) => Promise<void>;
  deleteTrainingPlan: (planId: string) => Promise<void>;
  launchPlanSession: (planId: string, sessionId: string) => void;
  togglePlanSessionCompleted: (planId: string, sessionId: string) => Promise<void>;
  recordMonthlyFtpCheckpoint: (
    planId: string,
    monthNumber: number,
    newFtpW: number,
    note?: string,
  ) => Promise<void>;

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
  setCockpitView: (view: CockpitViewMode) => void;
  setCameraMode: (cam: CameraAngleMode) => void;
  setSelectedWorkoutId: (id: string) => void;
  setSelectedRouteId: (id: string) => void;
  startFreeRideFromNode: (startNodeId: string, destNodeId?: string) => void;
  chooseFreeRideJunction: (
    toNodeId: string,
    junctionNodeId?: string,
    junctionDistanceM?: number,
  ) => void;
  triggerUTurn: () => void;
  rerouteOnlinePin: (lat: number, lon: number, label?: string) => Promise<void>;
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
  savedLocations: [],
  activities: [],
  trainingPlans: [],
  activePlanSession: null,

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

  rideMode: 'sim',
  rideStatus: 'idle',
  cockpitView: '3d',
  cameraMode: 'chase',
  selectedWorkoutId: 'preset-sweetspot-2x15',
  selectedRouteId: '',
  freeRideRoute: null,
  freeRideMeta: null,
  intensityBiasPct: 100,
  manualResistancePct: 30,
  powerSmoothing: '3s',
  workoutElapsedSec: 0,
  startedAt: null,
  telemetry: { ...EMPTY_TELEMETRY },
  recordedPoints: [],
  lastSavedActivityId: null,
  intervalsConnecting: false,
  intervalsUploadingActivityId: null,
  intervalsUploadStage: '',
  stravaConnecting: false,
  stravaUploadingActivityId: null,
  stravaUploadStage: '',

  init: async () => {
    if (get().dbReady) return;
    const { profile, workouts, routes, activities, trainingPlans, savedLocations } = await initializeOfflineDatabase();

    const initialFreeRide = createOfflineFreeRideRoute('rshs', 'lembang');
    const owner = getActiveOwnerId();

    set({
      dbReady: true,
      profile,
      workouts: workouts.filter((w) => w.isPreset || matchesOwner(w.ownerId, owner)),
      routes: routes.filter((r) => r.isPreset || matchesOwner(r.ownerId, owner)),
      savedLocations: savedLocations.filter((l) => matchesOwner(l.ownerId, owner)),
      activities: activities.filter((a) => matchesOwner(a.ownerId, owner)),
      trainingPlans: trainingPlans.filter((p) => matchesOwner(p.ownerId, owner)),
      cockpitView: profile.cockpitView ?? '3d',
      powerSmoothing: profile.defaultSmoothing,
      selectedWorkoutId: workouts[0]?.id ?? 'preset-sweetspot-2x15',
      selectedRouteId: routes[0]?.id ?? '',
      freeRideRoute: initialFreeRide.route,
      freeRideMeta: initialFreeRide.meta,
    });

    // Keep Dexie lists strictly isolated whenever user switches Offline <-> Account A <-> Account B or sync pulls!
    useOnlineStore.getState().registerDataChangedHandler(async () => {
      await get().reloadForActiveOwner();
      const saved = await db.profiles.get(get().profile.id);
      if (saved && get().rideStatus === 'idle' && (saved.garageUpdatedAt ?? 0) > (get().profile.garageUpdatedAt ?? 0)) {
        set({profile: withGarage(saved)});
      }
    });
    // Auto-start all Group Ride members cleanly on server countdown completion
    useOnlineStore.getState().registerGroupAutoStartHandler((group) => {
      const snap = group.routeSnapshot && group.routeSnapshot.points?.length ? group.routeSnapshot : undefined;
      get().launchOnlineRide({
        route: snap,
        routeId: group.routeId,
        startDistanceM: 0,
        initialSpeedKmh: 0,
        autoStart: true,
      });
    });

    if (typeof window !== 'undefined') {
      const updateOnline = () => {
        set({ isOnline: navigator.onLine });
        if (navigator.onLine) {
          const onlineSt = useOnlineStore.getState();
          if (onlineSt.sessionMode === 'online' && onlineSt.user && !onlineSt.pendingMigrationCounts) {
            void onlineSt.syncNow(get().profile);
          }
        }
      };
      window.addEventListener('online', updateOnline);
      window.addEventListener('offline', updateOnline);

      // Handle Strava OAuth2 Web redirect callback (?strava_callback=1&code=...)
      const qs = new URLSearchParams(window.location.search);
      if (qs.get('strava_callback') === '1') {
        const code = qs.get('code');
        const err = qs.get('error');
        window.history.replaceState({}, '', window.location.pathname);
        set({ activeTab: 'profile' });

        if (err) {
          get().showToast(`Otorisasi Strava dibatalkan (${err}).`, 'info');
        } else if (code) {
          const savedStrava = profile.strava;
          if (savedStrava?.clientId && savedStrava?.clientSecret) {
            set({ stravaConnecting: true });
            void exchangeStravaCode({
              clientId: savedStrava.clientId,
              clientSecret: savedStrava.clientSecret,
              code,
            })
              .then(async (tok) => {
                const updatedStrava: StravaConnectionConfig = {
                  ...savedStrava,
                  accessToken: tok.access_token,
                  refreshToken: tok.refresh_token,
                  expiresAt: tok.expires_at,
                  athleteId: tok.athlete?.id,
                  athleteName: formatAthleteName(tok.athlete),
                  athleteAvatarUrl: tok.athlete?.profile_medium || tok.athlete?.profile,
                  connectedAt: Date.now(),
                };
                const updatedProfile: RiderProfile = {
                  ...get().profile,
                  strava: updatedStrava,
                  updatedAt: Date.now(),
                };
                await db.profiles.put(updatedProfile);
                set({ profile: updatedProfile, stravaConnecting: false });
                get().showToast(`Berhasil terhubung ke Strava (${updatedStrava.athleteName})!`, 'success');
              })
              .catch((e) => {
                set({ stravaConnecting: false });
                get().showToast(e instanceof Error ? e.message : 'Gagal menghubungkan Strava.', 'error');
              });
          } else {
            get().showToast('Client ID/Secret Strava belum tersimpan. Isi lalu coba hubungkan lagi.', 'error');
          }
        }
      }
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

  reloadForActiveOwner: async () => {
    const owner = getActiveOwnerId();
    const [workouts, routes, activities, trainingPlans, savedLocations] = await Promise.all([
      db.workouts.orderBy('updatedAt').reverse().toArray(),
      db.routes.orderBy('createdAt').toArray(),
      db.activities.orderBy('startedAt').reverse().toArray(),
      db.trainingPlans.orderBy('updatedAt').reverse().toArray(),
      db.savedLocations.orderBy('createdAt').reverse().toArray(),
    ]);
    set({
      workouts: workouts.filter((w) => w.isPreset || matchesOwner(w.ownerId, owner)),
      routes: routes.filter((r) => r.isPreset || matchesOwner(r.ownerId, owner)),
      activities: activities.filter((a) => matchesOwner(a.ownerId, owner)),
      trainingPlans: trainingPlans.filter((p) => matchesOwner(p.ownerId, owner)),
      savedLocations: savedLocations.filter((l) => matchesOwner(l.ownerId, owner)),
    });
  },

  registerEphemeralRoute: (route) => {
    if (!route || !route.id || !route.points?.length) return;
    set((s) => {
      const exists = s.routes.some((r) => r.id === route.id);
      return exists ? {} : { routes: [route, ...s.routes] };
    });
  },

  launchOnlineRide: ({ route, routeId, startDistanceM = 0, initialSpeedKmh = 0, speedMatchAssistSec = 0, autoStart = true }) => {
    if (route && route.id && route.points?.length) {
      get().registerEphemeralRoute(route);
    } else if (routeId && !get().routes.some((r) => r.id === routeId)) {
      const internalPelotonRoute = PRESET_ROUTES.find((r) => r.id === routeId);
      if (internalPelotonRoute) {
        get().registerEphemeralRoute(internalPelotonRoute);
      }
    }
    const targetRouteId = route?.id || routeId || get().selectedRouteId;
    pendingSpawnOverride = {
      distanceM: Math.max(0, startDistanceM),
      initialSpeedKmh: Math.max(0, initialSpeedKmh),
      assistRemainingSec: Math.max(0, speedMatchAssistSec),
      targetSpeedKmh: Math.max(0, initialSpeedKmh),
    };
    set({
      selectedRouteId: targetRouteId,
      rideMode: 'sim',
      activeTab: 'ride',
    });
    if (autoStart) {
      get().startRide();
    } else {
      const r = get().routes.find((rt) => rt.id === targetRouteId);
      const rs = r ? getRouteStateAtDistance(r, startDistanceM) : null;
      set((s) => ({
        telemetry: {
          ...s.telemetry,
          distanceM: startDistanceM,
          speedKmh: initialSpeedKmh,
          elevationM: rs?.elevationM ?? s.telemetry.elevationM,
          gradePct: rs?.gradePct ?? 0,
        },
      }));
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
    if (get().rideStatus !== 'idle' && (patch.bikeSetup || patch.avatar)) return;
    const current = get().profile;
    const bikeSetup = patch.bikeSetup ?? current.bikeSetup;
    const paintChanged = !patch.bikeSetup && patch.bikeColor && patch.bikeColor !== current.bikeColor;
    const garageChanged = patch.bikeSetup || patch.avatar || paintChanged || (patch.jerseyColor && patch.jerseyColor !== current.jerseyColor);
    const updated = withGarage({
      ...current, ...patch,
      bikeSetup: paintChanged && bikeSetup ? {...bikeSetup,useFactoryPaint:false,frameColor:patch.bikeColor!} : bikeSetup,
      garageUpdatedAt: garageChanged ? Date.now() : current.garageUpdatedAt,
      updatedAt: Date.now(),
    });
    await db.profiles.put(updated);
    set({
      profile: updated,
      powerSmoothing: updated.defaultSmoothing,
    });
    get().showToast('Profil pengendara disimpan secara offline.', 'success');
  },

  saveIntervalsSettings: async (patch) => {
    const prev = get().profile.intervals ?? {
      apiKey: '',
      athleteId: '0',
      autoUploadOnSave: false,
    };
    const nextIntervals: IntervalsConnectionConfig = { ...prev, ...patch };
    const updated: RiderProfile = {
      ...get().profile,
      intervals: nextIntervals,
      updatedAt: Date.now(),
    };
    await db.profiles.put(updated);
    set({ profile: updated });
  },

  connectIntervals: async (apiKey, athleteId = '0') => {
    const cleanKey = apiKey.trim();
    const cleanAid = normalizeIntervalsAthleteId(athleteId);
    if (!cleanKey) {
      get().showToast('Masukkan Personal API Key Intervals.icu terlebih dahulu.', 'error');
      return;
    }

    set({ intervalsConnecting: true });
    try {
      const athlete = await testIntervalsConnection({ apiKey: cleanKey, athleteId: cleanAid });
      const prev = get().profile.intervals;
      const connected: IntervalsConnectionConfig = {
        apiKey: cleanKey,
        athleteId: athlete.id ? String(athlete.id) : cleanAid,
        athleteName: formatIntervalsAthleteName(athlete),
        athleteAvatarUrl: athlete.profile_medium,
        autoUploadOnSave: prev?.autoUploadOnSave ?? true,
        connectedAt: Date.now(),
      };
      await get().saveIntervalsSettings(connected);
      set({ intervalsConnecting: false });
      get().showToast(`Terhubung ke Intervals.icu sebagai ${connected.athleteName}!`, 'success');
    } catch (err) {
      set({ intervalsConnecting: false });
      get().showToast(
        err instanceof Error ? err.message : 'Gagal menghubungkan ke Intervals.icu.',
        'error',
      );
    }
  },

  disconnectIntervals: async () => {
    await get().saveIntervalsSettings({
      apiKey: '',
      athleteId: '0',
      athleteName: undefined,
      athleteAvatarUrl: undefined,
      connectedAt: undefined,
    });
    get().showToast('Koneksi Intervals.icu diputuskan.', 'info');
  },

  uploadActivityToIntervals: async (activityId) => {
    const state = get();
    const intervals = state.profile.intervals;
    if (!intervals?.apiKey) {
      get().showToast('Intervals.icu belum terhubung. Masukkan API Key di tab Profil.', 'error');
      return null;
    }

    let act =
      (await db.activities.get(activityId)) ?? state.activities.find((a) => a.id === activityId);
    if (!act) {
      get().showToast('Aktivitas tidak ditemukan.', 'error');
      return null;
    }

    if (!inspectActivityGps(act).hasGps) {
      const matched = findBestGpsRouteForActivity(act, state.routes);
      if (matched) {
        act = enrichActivityWithRouteGps(act, matched);
      }
    }

    set({
      intervalsUploadingActivityId: activityId,
      intervalsUploadStage: 'Menyiapkan file .FIT...',
    });
    try {
      const result = await uploadActivityRecordToIntervals(act, intervals, (stage) => {
        set({ intervalsUploadStage: stage });
      });

      const updatedAct: ActivityRecord = {
        ...act,
        intervalsActivityId: result.activityId,
        intervalsUrl: result.intervalsUrl,
        intervalsUploadedAt: Date.now(),
        intervalsUploadError: undefined,
      };
      await db.activities.put(updatedAct);
      const activities = await db.activities.orderBy('startedAt').reverse().toArray();
      set({
        activities,
        intervalsUploadingActivityId: null,
        intervalsUploadStage: '',
      });
      get().showToast(`Berhasil diunggah ke Intervals.icu! (${updatedAct.title})`, 'success');
      return updatedAct;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gagal mengunggah aktivitas ke Intervals.icu.';
      const failedAct: ActivityRecord = {
        ...act,
        intervalsUploadError: msg,
      };
      await db.activities.put(failedAct);
      const activities = await db.activities.orderBy('startedAt').reverse().toArray();
      set({
        activities,
        intervalsUploadingActivityId: null,
        intervalsUploadStage: '',
      });
      get().showToast(msg, 'error');
      return null;
    }
  },

  saveStravaSettings: async (patch) => {
    const prev = get().profile.strava ?? {
      clientId: '',
      clientSecret: '',
      accessToken: '',
      refreshToken: '',
      expiresAt: 0,
      autoUploadOnSave: false,
      uploadAsVirtualRide: true,
    };
    const nextStrava: StravaConnectionConfig = { ...prev, ...patch };
    const updated: RiderProfile = {
      ...get().profile,
      strava: nextStrava,
      updatedAt: Date.now(),
    };
    await db.profiles.put(updated);
    set({ profile: updated });
  },

  connectStrava: async (clientId, clientSecret) => {
    const cleanId = clientId.trim();
    const cleanSecret = clientSecret.trim();
    if (!cleanId || !cleanSecret) {
      get().showToast('Masukkan Strava Client ID dan Client Secret terlebih dahulu.', 'error');
      return;
    }

    await get().saveStravaSettings({ clientId: cleanId, clientSecret: cleanSecret });

    if (hasElectronStravaBridge()) {
      set({ stravaConnecting: true });
      try {
        const { code } = await window.trainingBikeDesktop!.strava!.startOAuth(cleanId);
        const tok = await exchangeStravaCode({
          clientId: cleanId,
          clientSecret: cleanSecret,
          code,
        });
        const prev = get().profile.strava;
        const connected: StravaConnectionConfig = {
          clientId: cleanId,
          clientSecret: cleanSecret,
          accessToken: tok.access_token,
          refreshToken: tok.refresh_token,
          expiresAt: tok.expires_at,
          athleteId: tok.athlete?.id,
          athleteName: formatAthleteName(tok.athlete),
          athleteAvatarUrl: tok.athlete?.profile_medium || tok.athlete?.profile,
          autoUploadOnSave: prev?.autoUploadOnSave ?? false,
          uploadAsVirtualRide: prev?.uploadAsVirtualRide ?? true,
          connectedAt: Date.now(),
        };
        await get().saveStravaSettings(connected);
        set({ stravaConnecting: false });
        get().showToast(`Terhubung ke Strava sebagai ${connected.athleteName}!`, 'success');
      } catch (err) {
        set({ stravaConnecting: false });
        get().showToast(err instanceof Error ? err.message : 'Gagal menghubungkan akun Strava.', 'error');
      }
      return;
    }

    // Web browser flow: redirect to Strava OAuth & return to localhost/?strava_callback=1
    if (typeof window !== 'undefined') {
      const redirectUri = `${window.location.origin}${window.location.pathname}?strava_callback=1`;
      window.location.href = buildStravaAuthorizeUrl(cleanId, redirectUri);
    }
  },

  disconnectStrava: async () => {
    const prev = get().profile.strava;
    await get().saveStravaSettings({
      clientId: prev?.clientId ?? '',
      clientSecret: prev?.clientSecret ?? '',
      accessToken: '',
      refreshToken: '',
      expiresAt: 0,
      athleteId: undefined,
      athleteName: undefined,
      athleteAvatarUrl: undefined,
      connectedAt: undefined,
    });
    get().showToast('Koneksi Strava diputuskan.', 'info');
  },

  uploadActivityToStrava: async (activityId) => {
    const state = get();
    const strava = state.profile.strava;
    if (!strava?.accessToken || !strava?.refreshToken) {
      get().showToast('Akun Strava belum terhubung. Hubungkan dulu di tab Profil.', 'error');
      return null;
    }

    let act = (await db.activities.get(activityId)) ?? state.activities.find((a) => a.id === activityId);
    if (!act) {
      get().showToast('Aktivitas tidak ditemukan.', 'error');
      return null;
    }

    if (!inspectActivityGps(act).hasGps) {
      const matched = findBestGpsRouteForActivity(act, state.routes);
      if (matched) {
        act = enrichActivityWithRouteGps(act, matched);
      }
    }

    set({ stravaUploadingActivityId: activityId, stravaUploadStage: 'Menyiapkan upload Strava...' });
    try {
      const result = await uploadActivityRecordToStrava(act, strava, (stage) => {
        set({ stravaUploadStage: stage });
      });

      if (result.tokenRefreshed) {
        await get().saveStravaSettings(result.updatedConfig);
      }

      const updatedAct: ActivityRecord = {
        ...act,
        stravaUploadId: result.uploadId,
        stravaActivityId: result.activityId,
        stravaUrl: result.stravaUrl,
        stravaUploadedAt: Date.now(),
        stravaUploadError: undefined,
      };
      await db.activities.put(updatedAct);
      const activities = await db.activities.orderBy('startedAt').reverse().toArray();
      set({
        activities,
        stravaUploadingActivityId: null,
        stravaUploadStage: '',
      });
      get().showToast(`Berhasil diunggah ke Strava! (${updatedAct.title})`, 'success');
      return updatedAct;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengunggah aktivitas ke Strava.';
      const failedAct: ActivityRecord = {
        ...act,
        stravaUploadError: msg,
      };
      await db.activities.put(failedAct);
      const activities = await db.activities.orderBy('startedAt').reverse().toArray();
      set({
        activities,
        stravaUploadingActivityId: null,
        stravaUploadStage: '',
      });
      get().showToast(msg, 'error');
      return null;
    }
  },

  saveWorkout: async (workout) => {
    const owner = getActiveOwnerId();
    const isOnlineSession = owner !== 'local';
    const normalized: Workout = {
      ...workout,
      ownerId: workout.isPreset ? undefined : owner,
      syncStatus: workout.isPreset ? undefined : isOnlineSession ? 'pending' : 'local_only',
      updatedAt: Date.now(),
    };
    await db.workouts.put(normalized);
    if (!normalized.isPreset && isOnlineSession) {
      await enqueueSyncMutation({ ownerId: owner, entityType: 'workout', entityId: normalized.id, action: 'upsert' });
    }
    await get().reloadForActiveOwner();
    set({ selectedWorkoutId: normalized.id });
    get().showToast(`Workout "${normalized.name}" tersimpan.`, 'success');
  },

  deleteWorkout: async (id) => {
    const owner = getActiveOwnerId();
    await db.workouts.delete(id);
    if (owner !== 'local') {
      await enqueueSyncMutation({ ownerId: owner, entityType: 'workout', entityId: id, action: 'delete' });
    }
    await get().reloadForActiveOwner();
    const workouts = get().workouts;
    const sel = get().selectedWorkoutId === id ? (workouts[0]?.id ?? '') : get().selectedWorkoutId;
    set({ selectedWorkoutId: sel });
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
    const owner = getActiveOwnerId();
    const isOnlineSession = owner !== 'local';
    const tagged: Route = {
      ...route,
      ownerId: route.isPreset ? undefined : owner,
      syncStatus: route.isPreset ? undefined : isOnlineSession ? 'pending' : 'local_only',
    };
    await db.routes.put(tagged);
    if (!tagged.isPreset && isOnlineSession) {
      await enqueueSyncMutation({ ownerId: owner, entityType: 'route', entityId: tagged.id, action: 'upsert' });
    }
    await get().reloadForActiveOwner();
    set({ selectedRouteId: tagged.id });
    get().showToast(`Rute "${tagged.name}" tersimpan.`, 'success');
  },

  deleteRoute: async (id) => {
    const owner = getActiveOwnerId();
    await db.routes.delete(id);
    if (owner !== 'local') {
      await enqueueSyncMutation({ ownerId: owner, entityType: 'route', entityId: id, action: 'delete' });
    }
    await get().reloadForActiveOwner();
    const routes = get().routes;
    const sel = get().selectedRouteId === id ? (routes[0]?.id ?? '') : get().selectedRouteId;
    set({ selectedRouteId: sel });
    get().showToast('Rute dihapus.', 'info');
  },

  selectRouteAndRide: (id) => {
    set({
      selectedRouteId: id,
      rideMode: 'sim',
      activeTab: 'ride',
    });
  },

  saveCustomLocation: async (loc, silent = false) => {
    const existing = findExistingMatchingLocation(loc.name, loc.lat, loc.lon, get().savedLocations);
    if (existing) {
      return 'isCustom' in existing ? existing : loc;
    }
    const owner = getActiveOwnerId();
    const isOnlineSession = owner !== 'local';
    const tagged: SavedLocation = {
      ...loc,
      ownerId: owner,
      syncStatus: isOnlineSession ? 'pending' : 'local_only',
    };
    await db.savedLocations.put(tagged);
    if (isOnlineSession) {
      await enqueueSyncMutation({ ownerId: owner, entityType: 'location', entityId: tagged.id, action: 'upsert' });
    }
    await get().reloadForActiveOwner();
    if (!silent) {
      get().showToast(
        `"${tagged.name}" otomatis disimpan ke ${BANDUNG_REGION_LABELS[tagged.region]}!`,
        'success',
      );
    }
    return tagged;
  },

  updateCustomLocationRegion: async (id, region) => {
    const existing = await db.savedLocations.get(id);
    if (!existing) return;
    const owner = getActiveOwnerId();
    const updated: SavedLocation = { ...existing, region, syncStatus: owner !== 'local' ? 'pending' : 'local_only' };
    await db.savedLocations.put(updated);
    if (owner !== 'local') {
      await enqueueSyncMutation({ ownerId: owner, entityType: 'location', entityId: id, action: 'upsert' });
    }
    await get().reloadForActiveOwner();
    get().showToast(`"${updated.name}" dipindahkan ke ${BANDUNG_REGION_LABELS[region]}.`, 'info');
  },

  deleteCustomLocation: async (id) => {
    await db.savedLocations.delete(id);
    await get().reloadForActiveOwner();
    get().showToast('Lokasi tersimpan dihapus.', 'info');
  },

  deleteActivity: async (id) => {
    const owner = getActiveOwnerId();
    await db.activities.delete(id);
    if (owner !== 'local') {
      await enqueueSyncMutation({ ownerId: owner, entityType: 'activity', entityId: id, action: 'delete' });
    }
    await get().reloadForActiveOwner();
    get().showToast('Riwayat latihan dihapus.', 'info');
  },

  attachRouteGpsToActivity: async (activityId, routeId) => {
    const state = get();
    const act =
      (await db.activities.get(activityId)) ?? state.activities.find((a) => a.id === activityId);
    const route = state.routes.find((r) => r.id === routeId);
    if (!act || !route) {
      get().showToast('Aktivitas atau rute GPS tidak ditemukan.', 'error');
      return null;
    }
    const enriched = enrichActivityWithRouteGps(act, route);
    await db.activities.put(enriched);
    const activities = await db.activities.orderBy('startedAt').reverse().toArray();
    set({ activities });
    get().showToast(`Peta GPS "${route.name}" berhasil disematkan ke riwayat!`, 'success');
    return enriched;
  },

  createTrainingPlan: async (input) => {
    const owner = getActiveOwnerId();
    const isOnlineSession = owner !== 'local';
    const existing = await db.trainingPlans.toArray();
    for (const p of existing) {
      if (p.isActive && matchesOwner(p.ownerId, owner)) {
        await db.trainingPlans.put({ ...p, isActive: false });
      }
    }
    const plan: TrainingPlan = {
      ...generateTrainingPlan(input),
      ownerId: owner,
      syncStatus: isOnlineSession ? 'pending' : 'local_only',
    };
    await db.trainingPlans.put(plan);
    if (isOnlineSession) {
      await enqueueSyncMutation({ ownerId: owner, entityType: 'plan', entityId: plan.id, action: 'upsert' });
    }
    await get().reloadForActiveOwner();
    get().showToast(`Training Plan "${plan.name}" berhasil dibuat & disimpan!`, 'success');
    return plan;
  },

  setActiveTrainingPlan: async (planId) => {
    const existing = await db.trainingPlans.toArray();
    for (const p of existing) {
      await db.trainingPlans.put({ ...p, isActive: p.id === planId, updatedAt: p.id === planId ? Date.now() : p.updatedAt });
    }
    const trainingPlans = await db.trainingPlans.orderBy('updatedAt').reverse().toArray();
    set({ trainingPlans });
  },

  deleteTrainingPlan: async (planId) => {
    await db.trainingPlans.delete(planId);
    const trainingPlans = await db.trainingPlans.orderBy('updatedAt').reverse().toArray();
    set({
      trainingPlans,
      activePlanSession:
        get().activePlanSession?.planId === planId ? null : get().activePlanSession,
    });
    get().showToast('Training Plan dihapus.', 'info');
  },

  launchPlanSession: (planId, sessionId) => {
    const plan = get().trainingPlans.find((p) => p.id === planId);
    const session = plan?.weeks.flatMap((w) => w.sessions).find((s) => s.id === sessionId);
    if (!session) return;
    set({
      activePlanSession: { planId, sessionId },
      selectedWorkoutId: session.workoutId,
      rideMode: 'erg',
      activeTab: 'ride',
      workoutElapsedSec: get().rideStatus === 'idle' ? 0 : get().workoutElapsedSec,
    });
    get().showToast(`Sesi Plan siap: ${session.workoutName}`, 'info');
  },

  togglePlanSessionCompleted: async (planId, sessionId) => {
    const plan = await db.trainingPlans.get(planId);
    if (!plan) return;
    const updated: TrainingPlan = {
      ...plan,
      updatedAt: Date.now(),
      weeks: plan.weeks.map((w) => ({
        ...w,
        sessions: w.sessions.map((s) =>
          s.id === sessionId
            ? { ...s, completed: !s.completed, completedAt: !s.completed ? Date.now() : undefined }
            : s,
        ),
      })),
    };
    await db.trainingPlans.put(updated);
    const trainingPlans = await db.trainingPlans.orderBy('updatedAt').reverse().toArray();
    set({ trainingPlans });
  },

  recordMonthlyFtpCheckpoint: async (planId, monthNumber, newFtpW, note) => {
    const safeFtp = Math.max(60, Math.min(600, Math.round(newFtpW)));
    const plan = await db.trainingPlans.get(planId);
    if (!plan) return;
    const todayIso = new Date().toISOString().slice(0, 10);
    const filtered = plan.ftpHistory.filter((c) => c.monthNumber !== monthNumber);
    const nextHistory = [
      ...filtered,
      {
        monthNumber,
        dateIso: todayIso,
        ftpW: safeFtp,
        testType: plan.ftpTestType,
        note: note || `Evaluasi FTP Bulan ${monthNumber}`,
      },
    ].sort((a, b) => a.monthNumber - b.monthNumber);

    const updatedPlan: TrainingPlan = {
      ...plan,
      currentFtpW: safeFtp,
      ftpHistory: nextHistory,
      updatedAt: Date.now(),
    };
    await db.trainingPlans.put(updatedPlan);

    const updatedProfile: RiderProfile = {
      ...get().profile,
      ftp: safeFtp,
      updatedAt: Date.now(),
    };
    await db.profiles.put(updatedProfile);

    const trainingPlans = await db.trainingPlans.orderBy('updatedAt').reverse().toArray();
    set({ trainingPlans, profile: updatedProfile });
    get().showToast(
      `FTP Bulan ${monthNumber} diperbarui ke ${safeFtp} W! Target zona latihan otomatis naik.`,
      'success',
    );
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
    if (mode === 'freeride') {
      const online = useOnlineStore.getState();
      if (online.activeRoomId?.startsWith('peloton:')) {
        online.leaveRealtimeRoom();
      }
      if (!state.freeRideRoute) {
        const fr = createOfflineFreeRideRoute('rshs', 'lembang');
        set({ freeRideRoute: fr.route, freeRideMeta: fr.meta });
      }
    }
    if (state.rideStatus === 'running') {
      if (mode === 'resistance') {
        void sensorManager.sendResistanceLevel(state.manualResistancePct, { force: true });
      } else if (mode === 'sim' || mode === 'freeride') {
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

  setCockpitView: (view) => {
    set({ cockpitView: view });
    void db.profiles.put({ ...get().profile, cockpitView: view, updatedAt: Date.now() });
  },

  setCameraMode: (cam) => set({ cameraMode: cam }),

  startFreeRideFromNode: (startNodeId, destNodeId) => {
    const online = useOnlineStore.getState();
    if (online.activeRoomId?.startsWith('peloton:')) {
      online.leaveRealtimeRoom();
    }
    const fr = createOfflineFreeRideRoute(startNodeId, destNodeId);
    const startElev = fr.route.points[0]?.elevationM ?? 0;
    set({
      rideMode: 'freeride',
      freeRideRoute: fr.route,
      freeRideMeta: fr.meta,
      ...(get().rideStatus === 'idle'
        ? { telemetry: { ...get().telemetry, distanceM: 0, elevationM: startElev } }
        : {}),
    });
    const stNow = get();
    const rsInit = getRouteStateAtDistance(fr.route, stNow.rideStatus === 'idle' ? 0 : stNow.telemetry.distanceM);
    if (online.sessionMode === 'online' && online.wsState === 'connected' && rsInit.lat !== undefined && rsInit.lon !== undefined) {
      online.sendLiveTelemetry({
        d: Number((stNow.rideStatus === 'idle' ? 0 : stNow.telemetry.distanceM).toFixed(1)),
        v: 0,
        w: 0,
        wkg: 0,
        rpm: 0,
        g: Number(rsInit.gradePct.toFixed(1)),
        lane: 1.12,
        draft: 0,
        lat: rsInit.lat,
        lon: rsInit.lon,
        ele: Number(rsInit.elevationM.toFixed(1)),
        hdg: rsInit.headingDeg ?? 0,
      });
    }
    get().showToast(`Free Ride Open Map: ${fr.route.name}`, 'success');
  },

  chooseFreeRideJunction: (toNodeId, junctionNodeId, junctionDistanceM) => {
    const s = get();
    if (!s.freeRideRoute || !s.freeRideMeta) return;
    const extended =
      junctionNodeId !== undefined && junctionDistanceM !== undefined
        ? rerouteAtFreeRideJunction(
            s.freeRideRoute,
            s.freeRideMeta,
            junctionNodeId,
            junctionDistanceM,
            toNodeId,
            s.telemetry.distanceM,
          )
        : s.freeRideMeta.currentEndNodeId
          ? appendJunctionToFreeRideRoute(
              s.freeRideRoute,
              s.freeRideMeta.currentEndNodeId,
              toNodeId,
              s.freeRideMeta.prevNodeId,
              s.freeRideMeta.pathNodes,
            )
          : null;
    if (!extended) return;
    set({
      freeRideRoute: extended.route,
      freeRideMeta: extended.meta,
    });
    get().showToast(`Arah dipilih: ${extended.meta.activeSegmentName}`, 'info');
  },

  triggerUTurn: () => {
    const s = get();
    const baseRoute =
      s.rideMode === 'freeride'
        ? s.freeRideRoute
        : s.routes.find((r) => r.id === s.selectedRouteId) ?? s.routes[0];
    if (!baseRoute) return;
    const reversed = performUTurnOnRoute(
      baseRoute,
      s.telemetry.distanceM,
      s.rideMode === 'freeride' ? s.freeRideMeta : null,
    );
    set({
      rideMode: s.rideMode === 'erg' ? 'erg' : 'freeride',
      freeRideRoute: reversed,
      freeRideMeta: reversed._uturnMeta ?? {
        currentEndNodeId: null,
        prevNodeId: null,
        activeSegmentName: 'U-Turn Return',
      },
    });
    get().showToast('U-Turn! Sepeda berbalik arah 180°.', 'info');
  },

  rerouteOnlinePin: async (lat, lon, label) => {
    const s = get();
    const baseRoute =
      s.rideMode === 'freeride' && s.freeRideRoute
        ? s.freeRideRoute
        : s.routes.find((r) => r.id === s.selectedRouteId) ?? s.routes[0];
    if (!baseRoute) return;
    try {
      const updated = await spliceOnlineDestinationOntoRoute(
        baseRoute,
        s.telemetry.distanceM,
        lat,
        lon,
        label,
      );
      set({
        rideMode: s.rideMode === 'erg' ? 'erg' : 'freeride',
        freeRideRoute: updated,
        freeRideMeta: {
          currentEndNodeId: null,
          prevNodeId: null,
          activeSegmentName: updated.name,
        },
      });
      get().showToast(`Rute 3D diarahkan ke ${label || 'Pin Open Map'}!`, 'success');
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Gagal menyambung rute online.', 'error');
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
    stopRideBackgroundLoops();

    const state = get();
    const selectedRoute =
      state.rideMode === 'freeride' && state.freeRideRoute
        ? state.freeRideRoute
        : state.routes.find((r) => r.id === state.selectedRouteId) ?? state.routes[0];
    const spawn = pendingSpawnOverride;
    pendingSpawnOverride = null;
    const startDistM = spawn?.distanceM ?? 0;
    const startSpeedKmh = spawn?.initialSpeedKmh ?? 0;
    let speedMatchAssistSec = spawn?.assistRemainingSec ?? 0;
    const assistTargetSpeedKmh = spawn?.targetSpeedKmh ?? 0;

    const startState = selectedRoute ? getRouteStateAtDistance(selectedRoute, startDistM) : null;
    const startElev = startState?.elevationM ?? selectedRoute?.points[0]?.elevationM ?? 0;

    powerWindowBuffer = [];
    lastCueKey = '';

    // Hold Web Lock + optional Screen Wake Lock so Chrome/Edge/Electron never freeze an active ride while minimized
    releaseRideKeepAlive = backgroundTicker.acquireRideKeepAlive();

    // Automatically join public world room when starting a normal SIM/FreeRide ride while online
    const onlineStart = useOnlineStore.getState();
    const targetRoomRouteId =
      state.rideMode === 'freeride' ? 'freeride-bandung' : selectedRoute?.id;
    if (onlineStart.sessionMode === 'online' && !onlineStart.activeRoomId && targetRoomRouteId) {
      void onlineStart.joinWorldRoom(
        targetRoomRouteId,
        state.profile,
        resolvePowerSensorSource(state.devices, state.assignments),
      );
    }

    const rideStartNow = Date.now();
    rideLastTickAtMs = rideStartNow;

    set({
      rideStatus: 'running',
      startedAt: rideStartNow,
      workoutElapsedSec: 0,
      recordedPoints: [],
      lastSavedActivityId: null,
      telemetry: {
        ...EMPTY_TELEMETRY,
        distanceM: startDistM,
        speedKmh: startSpeedKmh,
        elevationM: startElev,
        gradePct: startState?.gradePct ?? 0,
        resistancePct: state.manualResistancePct,
      },
    });

    const runTick = (forceSingleStep = false) => {
      const s = get();
      if (s.rideStatus !== 'running') return;

      const now = Date.now();
      let steps = 1;
      if (forceSingleStep) {
        rideLastTickAtMs = now;
      } else {
        const elapsed = computeElapsedWholeSeconds(rideLastTickAtMs, now, 600);
        if (elapsed.steps <= 0) return;
        steps = elapsed.steps;
        rideLastTickAtMs = elapsed.nextAnchorMs;
      }

      const merged = sensorManager.getSnapshot().merged;
      const powerW = Math.max(0, Math.round(merged.powerW));
      const cadenceRpm = Math.max(0, Math.round(merged.cadenceRpm));
      const heartRateBpm = Math.max(0, Math.round(merged.heartRateBpm));

      const onlineSt = useOnlineStore.getState();
      const sensorSourceNow = resolvePowerSensorSource(s.devices, s.assignments);
      const draftCandidates =
        onlineSt.sessionMode === 'online' && onlineSt.wsState === 'connected'
          ? [
              ...onlineSt.onlineBots.map((b) => ({
                id: b.uid,
                distanceM: b.d,
                laneOffsetM: b.lane,
                speedKmh: b.v,
              })),
              ...onlineSt.onlineRiders
                .filter((r) => r.uid !== onlineSt.user?.id)
                .map((r) => ({
                  id: r.uid,
                  distanceM: r.d,
                  laneOffsetM: r.lane,
                  speedKmh: r.v,
                })),
            ]
          : [];

      const activeWorkout =
        s.rideMode === 'erg' ? s.workouts.find((w) => w.id === s.selectedWorkoutId) : undefined;
      const workoutSegments = activeWorkout ? flattenWorkoutBlocks(activeWorkout.blocks) : null;

      let curElapsedSec = s.telemetry.elapsedSec;
      let curWorkoutElapsedSec = s.workoutElapsedSec;
      let curSpeedKmh = s.telemetry.speedKmh;
      let curDistanceM = s.telemetry.distanceM;
      let curElevationM = s.telemetry.elevationM;
      let curElevationGainM = s.telemetry.elevationGainM;
      let curGradePct = s.telemetry.gradePct;
      let curTargetPowerW = s.telemetry.targetPowerW;
      let curLat: number | undefined;
      let curLon: number | undefined;
      let curHeadingDeg = 0;
      let curFreeRideRoute = s.freeRideRoute;
      let curFreeRideMeta = s.freeRideMeta;
      let power3sW = s.telemetry.power3sW;
      let power10sW = s.telemetry.power10sW;
      let curAero: ReturnType<typeof evaluateAeroState> | null = null;
      let prevDraftFactor = onlineSt.liveAero.draftFactor;
      let lastErgCommand: { kind: 'erg'; watts: number } | { kind: 'sim_flat' } | null = null;
      const newPoints: TelemetryPoint[] = [];

      for (let stepIdx = 0; stepIdx < steps; stepIdx++) {
        const isFinalStep = stepIdx === steps - 1;
        const stepTs = now - (steps - 1 - stepIdx) * 1000;

        powerWindowBuffer.push(powerW);
        if (powerWindowBuffer.length > 10) powerWindowBuffer.shift();
        power3sW = computeRollingAverage(powerWindowBuffer, 3);
        power10sW = computeRollingAverage(powerWindowBuffer, 10);

        const prevElapsedSec = curElapsedSec;
        curElapsedSec += 1;
        curTargetPowerW = 0;
        curGradePct = 0;
        curLat = undefined;
        curLon = undefined;
        curHeadingDeg = 0;

        const activeVisualRoute =
          s.rideMode === 'freeride' && curFreeRideRoute
            ? curFreeRideRoute
            : s.routes.find((r) => r.id === s.selectedRouteId) ?? s.routes[0];

        if (activeVisualRoute) {
          const rs = getRouteStateAtDistance(activeVisualRoute, curDistanceM);
          curGradePct = s.rideMode === 'resistance' ? 0 : rs.gradePct;
          curLat = rs.lat;
          curLon = rs.lon;
          curHeadingDeg = rs.headingDeg ?? 0;
          const prevElev = curElevationM;
          curElevationM = rs.elevationM;
          if (curElevationM > prevElev && prevElapsedSec > 0) {
            curElevationGainM += curElevationM - prevElev;
          }
        }

        // Compute synchronized wind & peloton drafting aerodynamics (offline or online)
        onlineSt.tickOfflineWind(curElapsedSec);
        const liveWind = useOnlineStore.getState().wind;
        curAero = evaluateAeroState({
          speedKmh: curSpeedKmh,
          cda: s.profile.cda,
          riderWeightKg: s.profile.weightKg,
          bikeWeightKg: s.profile.bikeWeightKg,
          headingDeg: curHeadingDeg,
          wind: liveWind,
          playerDistanceM: curDistanceM,
          playerLaneM: 1.12,
          candidates: draftCandidates,
          route: activeVisualRoute,
          draftMultiplier: draftMultiplier(s.profile.bikeSetup?.bikeType),
          prevDraftFactor,
          dtSec: 1,
        });
        prevDraftFactor = curAero.draftFactor;

        // Advance ERG workout timeline (emit audio cues only on latest wall-clock step)
        if (s.rideMode === 'erg' && activeWorkout && workoutSegments) {
          const snap = evaluateWorkoutAtTime(
            workoutSegments,
            curWorkoutElapsedSec,
            s.profile.ftp,
            s.intensityBiasPct,
          );
          curTargetPowerW = snap.targetPowerW;

          if (!snap.completed) {
            if (isFinalStep && s.profile.audioCuesEnabled && snap.currentSegment) {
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

            lastErgCommand = snap.isFreeRide
              ? { kind: 'sim_flat' }
              : { kind: 'erg', watts: curTargetPowerW };
            curWorkoutElapsedSec += 1;
          } else {
            if (isFinalStep) {
              const finishCueId = `finish:${activeWorkout.id}`;
              if (s.profile.audioCuesEnabled && lastCueKey !== finishCueId) {
                lastCueKey = finishCueId;
                playIntervalCue('finish');
              }
            }
            lastErgCommand = { kind: 'sim_flat' };
          }
        }

        // Compute virtual speed from cycling physics (with live headwind/tailwind + peloton draft!)
        curSpeedKmh = stepVirtualSpeedKmh(
          curSpeedKmh,
          {
            powerW,
            gradePct: s.rideMode === 'sim' || s.rideMode === 'freeride' ? curGradePct : 0,
            riderWeightKg: s.profile.weightKg,
            bikeWeightKg: s.profile.bikeWeightKg,
            cda: s.profile.cda,
            crr: s.profile.crr,
            headwindMs: curAero.headwindMs,
            draftFactor: curAero.draftFactor,
          },
          1,
        );

        // 5-second Peloton Teleport Speed-Match Assist (when rider is actively pedaling > 30 RPM)
        if (speedMatchAssistSec > 0) {
          speedMatchAssistSec -= 1;
          if (cadenceRpm >= 30 && assistTargetSpeedKmh > 0) {
            curSpeedKmh = Number((curSpeedKmh * 0.35 + assistTargetSpeedKmh * 0.65).toFixed(1));
          }
        }

        // Group Ride "Keep Everyone Together" smooth rubber-banding when pedaling
        if (onlineSt.groupKeepTogether && onlineSt.groupAvgSpeedKmh > 3 && cadenceRpm >= 30) {
          curSpeedKmh = Number((curSpeedKmh * 0.45 + onlineSt.groupAvgSpeedKmh * 0.55).toFixed(1));
        }

        curDistanceM += curSpeedKmh / 3.6;

        // Open-World Free Ride: seamlessly extend ahead onto continuing Bandung roads before
        // reaching the end of the current path (or auto U-Turn at a mountain dead-end like Kawah Ratu)
        if (s.rideMode === 'freeride' && curFreeRideRoute && curFreeRideMeta) {
          const cont = autoContinueFreeRideRoute(curFreeRideRoute, curFreeRideMeta, curDistanceM);
          if (cont.action !== 'none') {
            curFreeRideRoute = cont.route;
            curFreeRideMeta = cont.meta;
          }
        }

        if (activeVisualRoute) {
          onlineSt.trackLiveSegments({
            routeId: activeVisualRoute.id,
            distanceM: curDistanceM,
            elapsedRideSec: curElapsedSec,
            powerW,
            hrBpm: heartRateBpm,
            headwindMs: curAero.headwindMs,
            weightKg: s.profile.weightKg,
            sensorSource: sensorSourceNow,
          });
        }

        newPoints.push({
          timestamp: stepTs,
          elapsedSec: curElapsedSec,
          powerW,
          targetPowerW: s.rideMode === 'erg' ? curTargetPowerW : undefined,
          cadenceRpm,
          heartRateBpm,
          speedKmh: curSpeedKmh,
          distanceM: Number(curDistanceM.toFixed(1)),
          elevationM: Number(curElevationM.toFixed(1)),
          gradePct: Number(curGradePct.toFixed(1)),
          lat: curLat,
          lon: curLon,
          resistancePct: s.rideMode === 'resistance' ? s.manualResistancePct : undefined,
          windSpeedKmh: liveWind.gustKmh,
          draftFactor: curAero.draftFactor,
        });
      }

      if (!curAero) return;

      onlineSt.setLiveAero(curAero);

      // Issue active smart-trainer FTMS command once with latest computed state
      if (s.rideMode === 'erg') {
        if (lastErgCommand?.kind === 'erg') {
          void sensorManager.sendErgTargetPower(lastErgCommand.watts, {
            powerMatchEnabled: s.profile.powerMatchEnabled,
          });
        } else if (lastErgCommand?.kind === 'sim_flat') {
          void sensorManager.sendSimParameters({ gradePct: 0, crr: s.profile.crr });
        }
      } else if (s.rideMode === 'sim' || s.rideMode === 'freeride') {
        const hybridBonus = s.profile.hybridAeroAssist !== false ? curAero.effectiveGradeDeltaPct : 0;
        const scaledGrade = curGradePct * (s.profile.trainerDifficulty / 100) + hybridBonus;
        const effCw = Number((0.51 * (1 - curAero.draftFactor)).toFixed(2));
        void sensorManager.sendSimParameters({
          gradePct: scaledGrade,
          windSpeedMs: curAero.headwindMs,
          crr: s.profile.crr,
          cw: effCw,
        });
      } else {
        void sensorManager.sendResistanceLevel(s.manualResistancePct);
      }

      // Broadcast compact live telemetry to Go realtime Hub (runs even while minimized via Web Worker!)
      const finalWind = useOnlineStore.getState().wind;
      onlineSt.sendLiveTelemetry({
        d: Number(curDistanceM.toFixed(1)),
        v: curSpeedKmh,
        w: powerW,
        wkg: Number((powerW / Math.max(35, s.profile.weightKg)).toFixed(2)),
        rpm: cadenceRpm,
        g: Number(curGradePct.toFixed(1)),
        lane: 1.12,
        draft: curAero.draftFactor,
        lat: curLat,
        lon: curLon,
        ele: Number(curElevationM.toFixed(1)),
        hdg: curHeadingDeg,
      });

      set({
        workoutElapsedSec: curWorkoutElapsedSec,
        ...(curFreeRideRoute !== s.freeRideRoute
          ? { freeRideRoute: curFreeRideRoute, freeRideMeta: curFreeRideMeta }
          : {}),
        telemetry: {
          powerInstantW: powerW,
          power3sW,
          power10sW,
          cadenceRpm,
          heartRateBpm,
          speedKmh: curSpeedKmh,
          distanceM: curDistanceM,
          elevationM: curElevationM,
          elevationGainM: curElevationGainM,
          gradePct: curGradePct,
          targetPowerW: curTargetPowerW,
          resistancePct: s.manualResistancePct,
          elapsedSec: curElapsedSec,
          draftFactor: curAero.draftFactor,
          wattsSaved: curAero.wattsSaved,
          draftStatus: curAero.status,
          headwindMs: curAero.headwindMs,
          crosswindMs: curAero.crosswindMs,
          windSpeedKmh: finalWind.gustKmh,
          windFromDeg: finalWind.fromDeg,
        },
        recordedPoints: [...s.recordedPoints, ...newPoints],
      });
    };

    // Drive 1 Hz ride simulation from Dedicated Web Worker so minimizing browser / standby NEVER stops cycling!
    backgroundTicker.start(RIDE_TICK_CHANNEL, 1000, () => runTick(false));

    // Also flush any wall-clock delta immediately upon returning from OS sleep or hidden tab
    const onWake = () => {
      if (typeof document === 'undefined' || !document.hidden) {
        runTick(false);
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onWake);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', onWake);
    }
    rideVisibilityCleanup = () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onWake);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onWake);
      }
    };

    runTick(true);
  },

  pauseRide: () => {
    if (get().rideStatus === 'running') {
      set({ rideStatus: 'paused' });
    }
  },

  resumeRide: () => {
    if (get().rideStatus === 'paused') {
      // Re-anchor wall clock so paused duration is never counted as catch-up distance/time
      rideLastTickAtMs = Date.now();
      set({ rideStatus: 'running' });
    }
  },

  finishAndSaveRide: async (customTitle) => {
    stopRideBackgroundLoops();

    const state = get();
    if (state.recordedPoints.length === 0) {
      set({ rideStatus: 'idle', startedAt: null, workoutElapsedSec: 0, telemetry: { ...EMPTY_TELEMETRY } });
      return null;
    }

    const workout = state.workouts.find((w) => w.id === state.selectedWorkoutId);
    const activeRoute =
      state.rideMode === 'freeride' && state.freeRideRoute
        ? state.freeRideRoute
        : state.routes.find((r) => r.id === state.selectedRouteId);
    const defaultTitle =
      state.rideMode === 'erg' && workout
        ? `ERG: ${workout.name}`
        : state.rideMode === 'freeride' && state.freeRideRoute
          ? state.freeRideRoute.name
          : state.rideMode === 'sim' && activeRoute
            ? `SIM: ${activeRoute.name}`
            : 'Manual Resistance Ride';

    const onlineNow = useOnlineStore.getState();
    const sensorSource = resolvePowerSensorSource(state.devices, state.assignments);
    const owner = getActiveOwnerId();
    const summary = summarizeActivity(state.recordedPoints, state.profile.ftp, state.profile.maxHr);
    const record: ActivityRecord = {
      id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: customTitle?.trim() || defaultTitle,
      mode: state.rideMode,
      workoutId: state.rideMode === 'erg' ? workout?.id : undefined,
      workoutName: state.rideMode === 'erg' ? workout?.name : undefined,
      routeId: activeRoute?.id,
      routeName: activeRoute?.name,
      startedAt: state.startedAt ?? Date.now() - summary.durationSec * 1000,
      endedAt: Date.now(),
      ftpAtRide: state.profile.ftp,
      summary,
      points: state.recordedPoints,
      ownerId: owner,
      sensorSource,
      syncStatus: owner !== 'local' ? 'pending' : 'local_only',
    };

    await db.activities.put(record);
    if (owner !== 'local') {
      await enqueueSyncMutation({ ownerId: owner, entityType: 'activity', entityId: record.id, action: 'upsert' });
    }
    onlineNow.resetLiveSegmentTracker();
    void onlineNow.syncActivityIfOnline(record, state.profile);
    const activities = (await db.activities.orderBy('startedAt').reverse().toArray()).filter((a) =>
      matchesOwner(a.ownerId, owner),
    );

    let planToastMsg: string | null = null;
    if (state.activePlanSession) {
      const { planId, sessionId } = state.activePlanSession;
      const plan = await db.trainingPlans.get(planId);
      if (plan) {
        const targetSess = plan.weeks.flatMap((w) => w.sessions).find((s) => s.id === sessionId);
        let autoFtpW: number | undefined;

        if (targetSess?.role === 'ftp_test') {
          const est = estimateFtpFromTestActivity(state.recordedPoints, plan.ftpTestType);
          if (est >= 60) {
            autoFtpW = est;
          }
        }

        const updatedPlan: TrainingPlan = {
          ...plan,
          currentFtpW: autoFtpW ?? plan.currentFtpW,
          updatedAt: Date.now(),
          weeks: plan.weeks.map((w) => ({
            ...w,
            sessions: w.sessions.map((s) =>
              s.id === sessionId
                ? {
                    ...s,
                    completed: true,
                    completedAt: Date.now(),
                    activityId: record.id,
                    recordedFtpW: autoFtpW,
                  }
                : s,
            ),
          })),
          ftpHistory:
            autoFtpW && targetSess
              ? [
                  ...plan.ftpHistory.filter((c) => c.monthNumber !== targetSess.monthNumber),
                  {
                    monthNumber: targetSess.monthNumber,
                    dateIso: new Date().toISOString().slice(0, 10),
                    ftpW: autoFtpW,
                    testType: plan.ftpTestType,
                    note: `Auto-evaluasi dari ${targetSess.workoutName}`,
                  },
                ].sort((a, b) => a.monthNumber - b.monthNumber)
              : plan.ftpHistory,
        };
        await db.trainingPlans.put(updatedPlan);

        if (autoFtpW && targetSess) {
          const updatedProfile: RiderProfile = {
            ...state.profile,
            ftp: autoFtpW,
            updatedAt: Date.now(),
          };
          await db.profiles.put(updatedProfile);
          set({ profile: updatedProfile });
          planToastMsg = `Tes FTP Bulan ${targetSess.monthNumber} selesai! FTP baru: ${autoFtpW} W (zona latihan otomatis disesuaikan).`;
        }

        const trainingPlans = await db.trainingPlans.orderBy('updatedAt').reverse().toArray();
        set({ trainingPlans });
      }
    }

    set({
      rideStatus: 'idle',
      startedAt: null,
      workoutElapsedSec: 0,
      recordedPoints: [],
      telemetry: { ...EMPTY_TELEMETRY },
      activities,
      activePlanSession: null,
      lastSavedActivityId: record.id,
      activeTab: 'history',
    });

    get().showToast(planToastMsg ?? `Aktivitas "${record.title}" disimpan offline!`, 'success');

    // Optional Auto-Upload to Intervals.icu (Free Official API) & Strava when connected & online
    const latestIntervals = get().profile.intervals;
    if (latestIntervals?.autoUploadOnSave && latestIntervals.apiKey && get().isOnline) {
      void get().uploadActivityToIntervals(record.id);
    }

    const latestStrava = get().profile.strava;
    if (latestStrava?.autoUploadOnSave && latestStrava.refreshToken && get().isOnline) {
      void get().uploadActivityToStrava(record.id);
    }

    return record;
  },

  discardRide: () => {
    stopRideBackgroundLoops();
    powerWindowBuffer = [];
    useOnlineStore.getState().resetLiveSegmentTracker();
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
