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
import {
  evaluateWorkoutAtTime,
  flattenWorkoutBlocks,
  playIntervalCue,
} from '../core/workout/engine';
import {
  appendJunctionToFreeRideRoute,
  createOfflineFreeRideRoute,
  performUTurnOnRoute,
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

export type AppTab = 'ride' | 'plans' | 'workouts' | 'routes' | 'sensors' | 'history' | 'profile';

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
  chooseFreeRideJunction: (toNodeId: string) => void;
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
  selectedRouteId: 'preset-rshs-lembang',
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

    set({
      dbReady: true,
      profile,
      workouts,
      routes,
      savedLocations,
      activities,
      trainingPlans,
      cockpitView: profile.cockpitView ?? '3d',
      powerSmoothing: profile.defaultSmoothing,
      selectedWorkoutId: workouts[0]?.id ?? 'preset-sweetspot-2x15',
      selectedRouteId:
        routes.find((r) => r.id === 'preset-rshs-lembang')?.id ?? routes[0]?.id ?? 'preset-rshs-lembang',
      freeRideRoute: initialFreeRide.route,
      freeRideMeta: initialFreeRide.meta,
    });

    if (typeof window !== 'undefined') {
      const updateOnline = () => set({ isOnline: navigator.onLine });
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

  saveCustomLocation: async (loc, silent = false) => {
    const existing = findExistingMatchingLocation(loc.name, loc.lat, loc.lon, get().savedLocations);
    if (existing) {
      return 'isCustom' in existing ? existing : loc;
    }
    await db.savedLocations.put(loc);
    const savedLocations = await db.savedLocations.orderBy('createdAt').reverse().toArray();
    set({ savedLocations });
    if (!silent) {
      get().showToast(
        `"${loc.name}" otomatis disimpan ke ${BANDUNG_REGION_LABELS[loc.region]}!`,
        'success',
      );
    }
    return loc;
  },

  updateCustomLocationRegion: async (id, region) => {
    const existing = await db.savedLocations.get(id);
    if (!existing) return;
    const updated: SavedLocation = { ...existing, region };
    await db.savedLocations.put(updated);
    const savedLocations = await db.savedLocations.orderBy('createdAt').reverse().toArray();
    set({ savedLocations });
    get().showToast(`"${updated.name}" dipindahkan ke ${BANDUNG_REGION_LABELS[region]}.`, 'info');
  },

  deleteCustomLocation: async (id) => {
    await db.savedLocations.delete(id);
    const savedLocations = await db.savedLocations.orderBy('createdAt').reverse().toArray();
    set({ savedLocations });
    get().showToast('Lokasi tersimpan dihapus.', 'info');
  },

  deleteActivity: async (id) => {
    await db.activities.delete(id);
    const activities = await db.activities.orderBy('startedAt').reverse().toArray();
    set({ activities });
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
    const existing = await db.trainingPlans.toArray();
    for (const p of existing) {
      if (p.isActive) {
        await db.trainingPlans.put({ ...p, isActive: false });
      }
    }
    const plan = generateTrainingPlan(input);
    await db.trainingPlans.put(plan);
    const trainingPlans = await db.trainingPlans.orderBy('updatedAt').reverse().toArray();
    set({ trainingPlans });
    get().showToast(`Training Plan "${plan.name}" berhasil dibuat & disimpan offline!`, 'success');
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
    if (mode === 'freeride' && !state.freeRideRoute) {
      const fr = createOfflineFreeRideRoute('rshs', 'lembang');
      set({ freeRideRoute: fr.route, freeRideMeta: fr.meta });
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
    get().showToast(`Free Ride Open Map: ${fr.route.name}`, 'success');
  },

  chooseFreeRideJunction: (toNodeId) => {
    const s = get();
    if (!s.freeRideRoute || !s.freeRideMeta?.currentEndNodeId) return;
    const extended = appendJunctionToFreeRideRoute(
      s.freeRideRoute,
      s.freeRideMeta.currentEndNodeId,
      toNodeId,
    );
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
    const reversed = performUTurnOnRoute(baseRoute, s.telemetry.distanceM);
    set({
      rideMode: s.rideMode === 'erg' ? 'erg' : 'freeride',
      freeRideRoute: reversed,
      freeRideMeta: {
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

      const activeVisualRoute =
        s.rideMode === 'freeride' && s.freeRideRoute
          ? s.freeRideRoute
          : s.routes.find((r) => r.id === s.selectedRouteId) ?? s.routes[0];

      if (activeVisualRoute) {
        const rs = getRouteStateAtDistance(activeVisualRoute, s.telemetry.distanceM);
        gradePct = s.rideMode === 'resistance' ? 0 : rs.gradePct;
        lat = rs.lat;
        lon = rs.lon;
        const prevElev = s.telemetry.elevationM;
        elevationM = rs.elevationM;
        if (elevationM > prevElev && s.telemetry.elapsedSec > 0) {
          elevationGainM += elevationM - prevElev;
        }
      }

      // Determine active trainer control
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
            void sensorManager.sendSimParameters({ gradePct: 0, crr: s.profile.crr });
          }
        }
      } else if (s.rideMode === 'sim' || s.rideMode === 'freeride') {
        const scaledGrade = gradePct * (s.profile.trainerDifficulty / 100);
        void sensorManager.sendSimParameters({
          gradePct: scaledGrade,
          crr: s.profile.crr,
          cw: Number((0.5 * 1.225 * s.profile.cda * 2.5).toFixed(2)),
        });
      } else {
        // Manual Resistance mode
        void sensorManager.sendResistanceLevel(s.manualResistancePct);
      }

      // Compute virtual speed from cycling physics
      const speedKmh = stepVirtualSpeedKmh(
        s.telemetry.speedKmh,
        {
          powerW,
          gradePct: s.rideMode === 'sim' || s.rideMode === 'freeride' ? gradePct : 0,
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
    };

    await db.activities.put(record);
    const activities = await db.activities.orderBy('startedAt').reverse().toArray();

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
