import { create } from 'zustand';
import type { ActivityRecord, AuthMetaRecord, RiderProfile, Route } from '../types/cycling';
import {
  DEFAULT_WIND,
  computeLocalWind,
  type WindPreset,
  type WindVector,
} from '../core/aerodynamics';
import {
  probeServerConnectivity,
  type ServerHealthSnapshot,
} from '../core/online/connectivity';
import {
  finishGoogleOAuthIfPresent,
  getSavedAuthMeta,
  loginOnlineAccount,
  logoutOnlineSession,
  refreshOnlineSession,
  registerOnlineAccount,
  type OnlineUser,
} from '../core/online/authClient';
import {
  countUnmigratedLocalData,
  downloadActivityTelemetry,
  migrateLocalDataToAccount,
  pushAndPullCloudSync,
} from '../core/online/syncEngine';
import {
  realtimeClient,
  type MapDotEntry,
  type OnlineBotSnapshot,
  type OnlineRiderSnapshot,
  type RealtimeConnState,
} from '../core/online/realtimeClient';
import {
  fetchOnlinePelotons,
  joinOnlinePeloton,
  type PelotonTierInfo,
} from '../core/online/pelotonClient';
import {
  createGroupRide,
  joinGroupRideByCode,
  listPublicGroupRides,
  startGroupRideByCode,
  type GroupRideDTO,
} from '../core/online/groupRideClient';
import {
  fetchSegmentLeaderboard,
  fetchSegments,
  submitSegmentEffort,
  type KomEffortDTO,
  type KomSegmentDTO,
} from '../core/online/leaderboardClient';

export type AppEntryState = 'gate' | 'auth' | 'dashboard';
export type SessionMode = 'offline' | 'online';

import { packAppearance } from '../core/garage/catalog';
export interface OnlineDraftState {
  draftFactor: number;
  ridersAheadInCone: number;
  status: 'front' | 'single_wheel' | 'peloton' | 'deep_peloton';
  wattsSaved: number;
  aeroDragW?: number;
  windDeltaW?: number;
  headwindMs: number;
  crosswindMs: number;
}

interface OnlineState {
  entryState: AppEntryState;
  sessionMode: SessionMode;
  connectivity: ServerHealthSnapshot;
  savedAuthMeta: AuthMetaRecord | null;
  user: OnlineUser | null;
  accessToken: string | null;
  accessExpiresAtMs: number;
  refreshToken: string | null;
  authBusy: boolean;
  authError: string | null;
  syncBusy: boolean;
  lastSyncSummary: string | null;
  pendingSyncCount: number;

  // 1-time local data migration prompt (blocks auto-push until answered!)
  pendingMigrationCounts: {
    activities: number;
    routes: number;
    locations: number;
    workouts: number;
    plans: number;
    total: number;
  } | null;

  // Realtime multiplayer & peloton
  wsState: RealtimeConnState;
  lastBatchSeq: number;
  lastBatchRecvPerfMs: number;
  reconnectedNoticeAtMs: number | null;
  activeRoomId: string | null;
  activePelotonTier: PelotonTierInfo | null;
  pelotons: PelotonTierInfo[];
  onlineBots: OnlineBotSnapshot[];
  onlineRiders: OnlineRiderSnapshot[];
  mapDots: MapDotEntry[];
  totalHumansInRoom: number;
  botCountInRoom: number;
  lastKudos: { fromName: string; ts: number } | null;
  pelotonFilter: 'live_and_pacers' | 'live_only';

  // Wind & Aero
  wind: WindVector;
  offlineWindPreset: WindPreset;
  offlineWindSpeedKmh: number;
  offlineWindFromDeg: number;
  liveAero: OnlineDraftState;

  // Group Rides (Fase 5)
  publicGroups: GroupRideDTO[];
  activeGroup: GroupRideDTO | null;
  groupCountdownSec: number | null;
  groupStartAtMs: number | null;
  groupKeepTogether: boolean;
  groupAvgSpeedKmh: number;

  // Segments & KOM Leaderboard (Fase 5)
  segments: KomSegmentDTO[];
  activeLeaderboardSegId: string | null;
  leaderboardEntries: KomEffortDTO[];
  leaderboardVerifiedOnly: boolean;
  segmentBenchmarks: Record<string, { komSec?: number; prSec?: number }>;
  activeSegmentRun: {
    segment: KomSegmentDTO;
    startedAtSec: number;
    elapsedSec: number;
    powerSumW: number;
    hrSumBpm: number;
    hrSamples: number;
    headwindSumMs: number;
    samples: number;
    komSec?: number;
    prSec?: number;
  } | null;
  lastSegmentResult: {
    name: string;
    elapsedSec: number;
    avgPowerW: number;
    avgWkg: number;
    isVerified: boolean;
    ts: number;
  } | null;

  // Actions
  bootstrap: () => Promise<void>;
  recheckConnectivity: () => Promise<ServerHealthSnapshot>;
  enterOfflineMode: () => void;
  openOnlineEntry: () => Promise<void>;
  backToGate: () => void;
  ensureFreshAccessToken: (force?: boolean) => Promise<string | null>;
  completeAuthSession: (
    resp: { user: OnlineUser; tokens: { accessToken: string; refreshToken: string; expiresInSec?: number } },
    profile: RiderProfile,
  ) => Promise<void>;
  quickResumeOnline: (profile: RiderProfile) => Promise<void>;
  loginWithEmail: (email: string, password: string, profile: RiderProfile) => Promise<void>;
  registerWithEmail: (email: string, password: string, name: string, profile: RiderProfile) => Promise<void>;
  logoutToGate: () => Promise<void>;
  resolveLocalMigration: (importLocal: boolean, profile: RiderProfile) => Promise<void>;
  syncNow: (profile: RiderProfile) => Promise<void>;
  fetchActivityTelemetryOnDemand: (activityId: string) => Promise<boolean>;

  // Wind controls
  setOfflineWind: (preset: WindPreset, speedKmh?: number, fromDeg?: number) => void;
  tickOfflineWind: (elapsedSec: number) => void;
  setLiveAero: (aero: OnlineDraftState) => void;
  setPelotonFilter: (f: 'live_and_pacers' | 'live_only') => void;

  // Peloton & WS actions
  refreshPelotons: () => Promise<void>;
  joinPelotonRoom: (
    tierId: string,
    profile: RiderProfile,
    sensorSource: 'ble_hardware' | 'virtual_simulator',
  ) => Promise<{ routeId: string; spawnDistM: number; matchSpeedKmh: number } | null>;
  joinWorldRoom: (routeId: string, profile: RiderProfile, sensorSource: 'ble_hardware' | 'virtual_simulator') => Promise<void>;
  leaveRealtimeRoom: () => void;
  sendLiveTelemetry: (payload: {
    d: number; v: number; w: number; wkg: number; rpm: number; g: number; lane: number; draft: number; lat?: number; lon?: number; ele?: number; hdg?: number;
  }) => void;
  sendRideOn: (targetUid: string) => void;
  sendQuickEmote: (code: 'wave' | 'fire' | 'climb' | 'draft') => void;

  // Group Ride actions
  refreshPublicGroups: () => Promise<void>;
  createNewGroup: (
    payload: {
      title: string;
      route: Route;
      visibility: 'private' | 'public';
      keepTogether: boolean;
      windSpeedKmh: number;
      windFromDeg: number;
    },
    profile: RiderProfile,
    sensorSource: 'ble_hardware' | 'virtual_simulator',
  ) => Promise<GroupRideDTO | null>;
  joinGroupByCode: (
    code: string,
    profile: RiderProfile,
    sensorSource: 'ble_hardware' | 'virtual_simulator',
  ) => Promise<GroupRideDTO | null>;
  toggleGroupReady: () => void;
  startActiveGroup: () => Promise<void>;
  leaveActiveGroup: () => void;
  registerGroupAutoStartHandler: (fn: ((group: GroupRideDTO) => void) | null) => void;
  registerDataChangedHandler: (fn: (() => Promise<void>) | null) => void;

  // KOM Segment actions
  refreshSegments: (routeId?: string) => Promise<void>;
  loadLeaderboard: (segmentId: string, verifiedOnly?: boolean) => Promise<void>;
  trackLiveSegments: (params: {
    routeId: string;
    distanceM: number;
    elapsedRideSec: number;
    powerW: number;
    hrBpm: number;
    headwindMs: number;
    weightKg: number;
    sensorSource: 'ble_hardware' | 'virtual_simulator';
  }) => void;
  resetLiveSegmentTracker: () => void;
  submitEffortAfterRide: (
    segmentId: string,
    payload: {
      activityId: string;
      elapsedSec: number;
      avgPowerW: number;
      avgWkg: number;
      avgHrBpm?: number;
      avgSpeedKmh: number;
      avgHeadwindMs: number;
      sensorSource: 'ble_hardware' | 'virtual_simulator';
    },
  ) => Promise<KomEffortDTO | null>;
  syncActivityIfOnline: (activity: ActivityRecord, profile: RiderProfile) => Promise<void>;
}

const INITIAL_HEALTH: ServerHealthSnapshot = {
  status: 'checking',
  latencyMs: null,
  onlineRidersCount: 0,
  googleOAuthEnabled: false,
  pelotonTiers: 7,
  botsPerPeloton: 8,
  checkedAtMs: 0,
};

let countdownInterval: ReturnType<typeof setInterval> | null = null;
let tokenRefreshTimer: ReturnType<typeof setInterval> | null = null;
let refreshInFlight: Promise<string | null> | null = null;
let onGroupAutoStart: ((group: GroupRideDTO) => void) | null = null;
let onDataChanged: (() => Promise<void>) | null = null;
let onlineFlushListenerRegistered = false;

function stopTokenRefreshLoop() {
  if (tokenRefreshTimer) {
    clearInterval(tokenRefreshTimer);
    tokenRefreshTimer = null;
  }
}

export const useOnlineStore = create<OnlineState>((set, get) => ({
  entryState: 'gate',
  sessionMode: 'offline',
  connectivity: INITIAL_HEALTH,
  savedAuthMeta: null,
  user: null,
  accessToken: null,
  accessExpiresAtMs: 0,
  refreshToken: null,
  authBusy: false,
  authError: null,
  syncBusy: false,
  lastSyncSummary: null,
  pendingSyncCount: 0,
  pendingMigrationCounts: null,

  wsState: 'disconnected',
  lastBatchSeq: 0,
  lastBatchRecvPerfMs: 0,
  reconnectedNoticeAtMs: null,
  activeRoomId: null,
  activePelotonTier: null,
  pelotons: [],
  onlineBots: [],
  onlineRiders: [],
  mapDots: [],
  totalHumansInRoom: 0,
  botCountInRoom: 0,
  lastKudos: null,
  pelotonFilter: 'live_and_pacers',

  wind: DEFAULT_WIND,
  offlineWindPreset: 'calm',
  offlineWindSpeedKmh: 0,
  offlineWindFromDeg: 45,
  liveAero: {
    draftFactor: 0,
    ridersAheadInCone: 0,
    status: 'front',
    wattsSaved: 0,
    aeroDragW: 0,
    windDeltaW: 0,
    headwindMs: 0,
    crosswindMs: 0,
  },

  publicGroups: [],
  activeGroup: null,
  groupCountdownSec: null,
  groupStartAtMs: null,
  groupKeepTogether: false,
  groupAvgSpeedKmh: 0,

  segments: [],
  activeLeaderboardSegId: null,
  leaderboardEntries: [],
  leaderboardVerifiedOnly: true,
  segmentBenchmarks: {},
  activeSegmentRun: null,
  lastSegmentResult: null,

  registerGroupAutoStartHandler: (fn) => {
    onGroupAutoStart = fn;
  },

  registerDataChangedHandler: (fn) => {
    onDataChanged = fn;
  },

  bootstrap: async () => {
    const meta = await getSavedAuthMeta().catch(() => null);
    set({ savedAuthMeta: meta });

    if (typeof window !== 'undefined' && !onlineFlushListenerRegistered) {
      onlineFlushListenerRegistered = true;
      // When internet suddenly drops mid-ride: NEVER exit dashboard, route, or ride!
      // Keep cyclist on the exact track & switch WS calmly into auto-reconnect mode.
      window.addEventListener('offline', () => {
        const st = get();
        if (st.sessionMode === 'online') {
          set((cur) => ({
            connectivity: {
              ...cur.connectivity,
              status: 'offline',
              error: 'Koneksi internet terputus sementara.',
            },
          }));
          realtimeClient.handleBrowserOffline();
        }
      });

      // The instant internet returns: immediately reconnect to the EXACT same room & flush sync!
      window.addEventListener('online', () => {
        const st = get();
        if (st.sessionMode === 'online' && st.user) {
          void st.recheckConnectivity();
          void st.ensureFreshAccessToken(false).then(() => {
            realtimeClient.triggerImmediateReconnect();
          });
        }
      });
    }

    // Check Google OAuth redirect callback (?auth_code=...)
    try {
      const oauthResp = await finishGoogleOAuthIfPresent();
      if (oauthResp) {
        const counts = await countUnmigratedLocalData();
        const expiresAt = Date.now() + (oauthResp.tokens.expiresInSec || 900) * 1000;
        set({
          user: oauthResp.user,
          accessToken: oauthResp.tokens.accessToken,
          accessExpiresAtMs: expiresAt,
          refreshToken: oauthResp.tokens.refreshToken,
          savedAuthMeta: await getSavedAuthMeta(),
          sessionMode: 'online',
          entryState: 'dashboard',
          pendingMigrationCounts: counts.total > 0 ? counts : null,
        });
        startTokenRefreshLoop(get);
        await onDataChanged?.();
        void get().refreshPelotons();
        void get().refreshSegments();
        return;
      }
    } catch (err) {
      set({ authError: err instanceof Error ? err.message : 'Login Google gagal', entryState: 'auth' });
    }

    await get().recheckConnectivity();
  },

  recheckConnectivity: async () => {
    set((s) => ({ connectivity: { ...s.connectivity, status: 'checking' } }));
    const snap = await probeServerConnectivity(2500);
    set({ connectivity: snap });
    if (snap.status === 'online') {
      void get().refreshPelotons();
    }
    return snap;
  },

  enterOfflineMode: () => {
    stopTokenRefreshLoop();
    realtimeClient.disconnect();
    set({
      sessionMode: 'offline',
      entryState: 'dashboard',
      lastBatchSeq: 0,
      lastBatchRecvPerfMs: 0,
      activeRoomId: null,
      activePelotonTier: null,
      activeGroup: null,
      groupCountdownSec: null,
      groupKeepTogether: false,
      groupAvgSpeedKmh: 0,
      onlineBots: [],
      onlineRiders: [],
      wind: computeLocalWind(get().offlineWindSpeedKmh, get().offlineWindFromDeg, get().offlineWindPreset, 0),
    });
    void onDataChanged?.();
  },

  openOnlineEntry: async () => {
    const snap = await get().recheckConnectivity();
    if (snap.status !== 'online') return;
    set({ authError: null, entryState: 'auth' });
  },

  backToGate: () => {
    stopTokenRefreshLoop();
    realtimeClient.disconnect();
    set({ entryState: 'gate', authError: null });
    void get().recheckConnectivity();
  },

  ensureFreshAccessToken: async (force = false) => {
    const st = get();
    if (st.sessionMode !== 'online') return null;
    if (!force && st.accessToken && st.accessExpiresAtMs - Date.now() > 120_000) {
      return st.accessToken;
    }
    if (refreshInFlight) return refreshInFlight;

    refreshInFlight = (async () => {
      try {
        const rt = get().refreshToken ?? (await getSavedAuthMeta())?.refreshToken;
        const resp = await refreshOnlineSession(rt);
        const expiresAt = Date.now() + (resp.tokens.expiresInSec || 900) * 1000;
        realtimeClient.updateToken(resp.tokens.accessToken);
        set({
          user: resp.user,
          accessToken: resp.tokens.accessToken,
          accessExpiresAtMs: expiresAt,
          refreshToken: resp.tokens.refreshToken,
          savedAuthMeta: await getSavedAuthMeta(),
        });
        return resp.tokens.accessToken;
      } catch {
        return get().accessToken;
      } finally {
        refreshInFlight = null;
      }
    })();

    return refreshInFlight;
  },

  completeAuthSession: async (resp, profile) => {
    const counts = await countUnmigratedLocalData();
    const expiresAt = Date.now() + (resp.tokens.expiresInSec || 900) * 1000;
    set({
      user: resp.user,
      accessToken: resp.tokens.accessToken,
      accessExpiresAtMs: expiresAt,
      refreshToken: resp.tokens.refreshToken,
      savedAuthMeta: await getSavedAuthMeta(),
      sessionMode: 'online',
      entryState: 'dashboard',
      authBusy: false,
      authError: null,
      pendingMigrationCounts: counts.total > 0 ? counts : null,
    });
    startTokenRefreshLoop(get);
    await onDataChanged?.();
    // P0 FIX: Wait for user migration choice before running first sync when local unmigrated data exists!
    if (counts.total === 0) {
      void get().syncNow(profile);
    }
    void get().refreshPelotons();
    void get().refreshSegments();
  },

  quickResumeOnline: async (profile) => {
    const meta = get().savedAuthMeta;
    set({ authBusy: true, authError: null });
    try {
      const resp = await refreshOnlineSession(meta?.refreshToken);
      await get().completeAuthSession(resp, profile);
    } catch (err) {
      set({
        authBusy: false,
        savedAuthMeta: null,
        entryState: 'auth',
        authError: err instanceof Error ? err.message : 'Sesi berakhir, silakan login ulang.',
      });
    }
  },

  loginWithEmail: async (email, password, profile) => {
    set({ authBusy: true, authError: null });
    try {
      const resp = await loginOnlineAccount(email, password);
      await get().completeAuthSession(resp, profile);
    } catch (err) {
      set({
        authBusy: false,
        authError: err instanceof Error ? err.message : 'Email atau password salah.',
      });
    }
  },

  registerWithEmail: async (email, password, name, profile) => {
    set({ authBusy: true, authError: null });
    try {
      const resp = await registerOnlineAccount(email, password, name);
      await get().completeAuthSession(resp, profile);
    } catch (err) {
      set({
        authBusy: false,
        authError: err instanceof Error ? err.message : 'Gagal membuat akun.',
      });
    }
  },

  logoutToGate: async () => {
    stopTokenRefreshLoop();
    const rt = get().refreshToken ?? get().savedAuthMeta?.refreshToken;
    realtimeClient.disconnect();
    await logoutOnlineSession(rt);
    set({
      user: null,
      accessToken: null,
      accessExpiresAtMs: 0,
      refreshToken: null,
      savedAuthMeta: null,
      sessionMode: 'offline',
      entryState: 'gate',
      activeRoomId: null,
      activePelotonTier: null,
      activeGroup: null,
      groupCountdownSec: null,
      groupKeepTogether: false,
      groupAvgSpeedKmh: 0,
      onlineBots: [],
      onlineRiders: [],
      pendingMigrationCounts: null,
    });
    await onDataChanged?.();
    void get().recheckConnectivity();
  },

  resolveLocalMigration: async (importLocal, profile) => {
    const user = get().user;
    set({ pendingMigrationCounts: null });
    if (importLocal && user) {
      await migrateLocalDataToAccount(user.id);
    }
    await onDataChanged?.();
    // Now run strictly owner-scoped sync AFTER user explicitly decided!
    await get().syncNow(profile);
  },

  syncNow: async (profile) => {
    realtimeClient.updateAppearance(packAppearance(profile),profile.jerseyColor,profile.bikeColor);
    const { user, sessionMode, pendingMigrationCounts } = get();
    if (sessionMode !== 'online' || !user || pendingMigrationCounts) return;
    const token = await get().ensureFreshAccessToken();
    if (!token) return;
    set({ syncBusy: true });
    try {
      const res = await pushAndPullCloudSync(token, user.id, profile);
      await onDataChanged?.();
      set({
        syncBusy: false,
        pendingSyncCount: res.pendingRemaining,
        lastSyncSummary:
          res.failedCount > 0
            ? `Sebagian tersinkron (${res.applied} ok, ${res.failedCount} tertunda)`
            : `Tersinkron (${res.applied} kirim, ${res.pulledActivities + res.pulledRoutes + res.pulledLocations + res.pulledWorkouts + res.pulledPlans} tarik)`,
      });
    } catch {
      set({ syncBusy: false, lastSyncSummary: 'Sync tertunda (akan dicoba ulang saat online)' });
    }
  },

  fetchActivityTelemetryOnDemand: async (activityId) => {
    const token = await get().ensureFreshAccessToken();
    if (!token) return false;
    const pts = await downloadActivityTelemetry(token, activityId);
    if (pts) {
      await onDataChanged?.();
      return true;
    }
    return false;
  },

  setOfflineWind: (preset, speedKmh, fromDeg) => {
    const presetMap: Record<WindPreset, number> = {
      calm: 0,
      breeze: 10,
      moderate: 18,
      strong: 28,
      custom: speedKmh ?? get().offlineWindSpeedKmh,
    };
    const nextSpeed = preset === 'custom' ? Math.max(0, Math.min(40, speedKmh ?? 0)) : presetMap[preset];
    const nextDeg = fromDeg ?? get().offlineWindFromDeg;
    set({
      offlineWindPreset: preset,
      offlineWindSpeedKmh: nextSpeed,
      offlineWindFromDeg: nextDeg,
      wind: computeLocalWind(nextSpeed, nextDeg, preset, 0),
    });
  },

  tickOfflineWind: (elapsedSec) => {
    if (get().sessionMode === 'online' && get().wsState === 'connected') return;
    set({
      wind: computeLocalWind(
        get().offlineWindSpeedKmh,
        get().offlineWindFromDeg,
        get().offlineWindPreset,
        elapsedSec,
      ),
    });
  },

  setLiveAero: (liveAero) => set({ liveAero }),
  setPelotonFilter: (pelotonFilter) => set({ pelotonFilter }),

  refreshPelotons: async () => {
    try {
      const pelotons = await fetchOnlinePelotons();
      set({ pelotons });
    } catch {
      // Keep last known snapshot
    }
  },

  joinPelotonRoom: async (tierId, profile, sensorSource) => {
    const token = await get().ensureFreshAccessToken();
    if (!token) return null;
    try {
      const res = await joinOnlinePeloton(token, tierId);
      set({
        activePelotonTier: res.peloton,
        activeRoomId: res.roomId,
        wind: res.wind,
        activeGroup: null,
        groupKeepTogether: false,
        groupAvgSpeedKmh: 0,
      });
      connectRealtimeHelper(token, res.roomId, profile, sensorSource, set, get);
      return {
        routeId: res.peloton.routeId,
        spawnDistM: res.spawnDistM,
        matchSpeedKmh: res.matchSpeedKmh,
      };
    } catch {
      return null;
    }
  },

  joinWorldRoom: async (routeId, profile, sensorSource) => {
    if (get().sessionMode !== 'online' || !get().user) return;
    const roomId = `world:${routeId}`;
    if (get().activeRoomId === roomId && (get().wsState === 'connected' || get().wsState === 'reconnecting')) {
      return;
    }
    const token = (await get().ensureFreshAccessToken()) || get().accessToken;
    if (!token) return;
    set({ activeRoomId: roomId, activePelotonTier: null, groupKeepTogether: false, groupAvgSpeedKmh: 0 });
    connectRealtimeHelper(token, roomId, profile, sensorSource, set, get);
  },

  leaveRealtimeRoom: () => {
    realtimeClient.disconnect();
    set({
      activeRoomId: null,
      activePelotonTier: null,
      lastBatchSeq: 0,
      lastBatchRecvPerfMs: 0,
      onlineBots: [],
      onlineRiders: [],
      mapDots: [],
      totalHumansInRoom: 0,
      botCountInRoom: 0,
      groupKeepTogether: false,
      groupAvgSpeedKmh: 0,
    });
  },

  sendLiveTelemetry: (payload) => {
    if (get().sessionMode === 'online' && get().wsState === 'connected') {
      realtimeClient.sendTelemetry(payload);
    }
  },

  sendRideOn: (targetUid) => realtimeClient.sendKudos(targetUid),
  sendQuickEmote: (code) => realtimeClient.sendEmote(code),

  refreshPublicGroups: async () => {
    try {
      const publicGroups = await listPublicGroupRides();
      set({ publicGroups });
    } catch {
      // Ignore offline error
    }
  },

  createNewGroup: async (payload, profile, sensorSource) => {
    const token = await get().ensureFreshAccessToken();
    if (!token) return null;
    const g = await createGroupRide(token, {
      title: payload.title,
      routeId: payload.route.id,
      routeSnapshot: payload.route,
      visibility: payload.visibility,
      keepTogether: payload.keepTogether,
      windSpeedKmh: payload.windSpeedKmh,
      windFromDeg: payload.windFromDeg,
    });
    set({
      activeGroup: g,
      activeRoomId: `group:${g.roomCode}`,
      groupKeepTogether: g.keepTogether,
      wind: computeLocalWind(g.windSpeedKmh, g.windFromDeg, 'custom', 0),
    });
    connectRealtimeHelper(token, `group:${g.roomCode}`, profile, sensorSource, set, get);
    return g;
  },

  joinGroupByCode: async (code, profile, sensorSource) => {
    const token = await get().ensureFreshAccessToken();
    if (!token) return null;
    const g = await joinGroupRideByCode(token, code);
    set({
      activeGroup: g,
      activeRoomId: `group:${g.roomCode}`,
      groupKeepTogether: g.keepTogether,
      wind: computeLocalWind(g.windSpeedKmh, g.windFromDeg, 'custom', 0),
    });
    connectRealtimeHelper(token, `group:${g.roomCode}`, profile, sensorSource, set, get);
    return g;
  },

  toggleGroupReady: () => {
    const st = get();
    const g = st.activeGroup;
    const uid = st.user?.id;
    if (!g || !uid) return;
    const me = g.members.find((m) => m.userId === uid);
    const nextReady = !me?.isReady;
    realtimeClient.sendReady(nextReady);
    set({
      activeGroup: {
        ...g,
        members: g.members.map((m) => (m.userId === uid ? { ...m, isReady: nextReady } : m)),
      },
    });
  },

  startActiveGroup: async () => {
    const token = await get().ensureFreshAccessToken();
    const activeGroup = get().activeGroup;
    if (!token || !activeGroup) return;
    await startGroupRideByCode(token, activeGroup.roomCode);
  },

  leaveActiveGroup: () => {
    if (countdownInterval) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }
    set({ activeGroup: null, groupCountdownSec: null, groupStartAtMs: null, groupKeepTogether: false, groupAvgSpeedKmh: 0 });
    get().leaveRealtimeRoom();
  },

  refreshSegments: async (routeId) => {
    try {
      const segments = await fetchSegments(routeId);
      set({ segments });
      if (!get().activeLeaderboardSegId && segments.length > 0) {
        void get().loadLeaderboard(segments[0].id, get().leaderboardVerifiedOnly);
      }
      // Pre-fetch KOM/PR benchmarks for live HUD comparison
      const token = await get().ensureFreshAccessToken();
      for (const seg of segments) {
        void fetchSegmentLeaderboard(seg.id, { verifiedOnly: true, accessToken: token ?? undefined })
          .then((res) => {
            set((s) => ({
              segmentBenchmarks: {
                ...s.segmentBenchmarks,
                [seg.id]: {
                  komSec: res.komTimeSec && res.komTimeSec > 0 ? res.komTimeSec : undefined,
                  prSec: res.myBest?.elapsedSec,
                },
              },
            }));
          })
          .catch(() => undefined);
      }
    } catch {
      // Ignore offline error
    }
  },

  loadLeaderboard: async (segmentId, verifiedOnly) => {
    const useVerified = verifiedOnly ?? get().leaderboardVerifiedOnly;
    set({ activeLeaderboardSegId: segmentId, leaderboardVerifiedOnly: useVerified });
    try {
      const token = await get().ensureFreshAccessToken();
      const res = await fetchSegmentLeaderboard(segmentId, {
        verifiedOnly: useVerified,
        accessToken: token ?? undefined,
      });
      set((s) => ({
        leaderboardEntries: res.entries,
        segmentBenchmarks: {
          ...s.segmentBenchmarks,
          [segmentId]: {
            komSec: res.komTimeSec && res.komTimeSec > 0 ? res.komTimeSec : undefined,
            prSec: res.myBest?.elapsedSec,
          },
        },
      }));
    } catch {
      set({ leaderboardEntries: [] });
    }
  },

  resetLiveSegmentTracker: () => set({ activeSegmentRun: null }),

  trackLiveSegments: ({ routeId, distanceM, elapsedRideSec, powerW, hrBpm, headwindMs, weightKg, sensorSource }) => {
    const st = get();
    if (st.sessionMode !== 'online' || !st.user || st.segments.length === 0) return;

    const cur = st.activeSegmentRun;
    if (cur) {
      const nextSamples = cur.samples + 1;
      const nextPowerSum = cur.powerSumW + powerW;
      const nextHrSum = cur.hrSumBpm + (hrBpm > 0 ? hrBpm : 0);
      const nextHrSamples = cur.hrSamples + (hrBpm > 0 ? 1 : 0);
      const nextHeadwindSum = cur.headwindSumMs + headwindMs;
      const segElapsed = Math.max(1, elapsedRideSec - cur.startedAtSec);

      if (distanceM >= cur.segment.endDistM) {
        const avgPowerW = Math.round(nextPowerSum / nextSamples);
        const avgWkg = Number((avgPowerW / Math.max(35, weightKg)).toFixed(2));
        const avgHrBpm = nextHrSamples > 0 ? Math.round(nextHrSum / nextHrSamples) : undefined;
        const avgHeadwindMs = Number((nextHeadwindSum / nextSamples).toFixed(2));
        const avgSpeedKmh = Number(((cur.segment.distanceM / segElapsed) * 3.6).toFixed(1));
        const segName = cur.segment.name;
        const segId = cur.segment.id;
        set({ activeSegmentRun: null });

        void get()
          .submitEffortAfterRide(segId, {
            activityId: `live-${Date.now()}`,
            elapsedSec: segElapsed,
            avgPowerW,
            avgWkg,
            avgHrBpm,
            avgSpeedKmh,
            avgHeadwindMs,
            sensorSource,
          })
          .then((saved) => {
            set({
              lastSegmentResult: {
                name: segName,
                elapsedSec: segElapsed,
                avgPowerW,
                avgWkg,
                isVerified: Boolean(saved?.isVerified),
                ts: Date.now(),
              },
            });
            setTimeout(() => {
              const r = get().lastSegmentResult;
              if (r && Date.now() - r.ts >= 7500) set({ lastSegmentResult: null });
            }, 8000);
          });
      } else {
        set({
          activeSegmentRun: {
            ...cur,
            elapsedSec: segElapsed,
            powerSumW: nextPowerSum,
            hrSumBpm: nextHrSum,
            hrSamples: nextHrSamples,
            headwindSumMs: nextHeadwindSum,
            samples: nextSamples,
          },
        });
      }
      return;
    }

    const match = st.segments.find(
      (seg) =>
        seg.routeId === routeId &&
        distanceM >= seg.startDistM &&
        distanceM < seg.endDistM - 50,
    );
    if (match) {
      const bm = st.segmentBenchmarks[match.id];
      set({
        activeSegmentRun: {
          segment: match,
          startedAtSec: elapsedRideSec,
          elapsedSec: 0,
          powerSumW: powerW,
          hrSumBpm: hrBpm > 0 ? hrBpm : 0,
          hrSamples: hrBpm > 0 ? 1 : 0,
          headwindSumMs: headwindMs,
          samples: 1,
          komSec: bm?.komSec,
          prSec: bm?.prSec,
        },
      });
    }
  },

  submitEffortAfterRide: async (segmentId, payload) => {
    const token = await get().ensureFreshAccessToken();
    if (!token) return null;
    try {
      return await submitSegmentEffort(token, segmentId, {
        ...payload,
        windSpeedKmh: get().wind.speedKmh,
      });
    } catch {
      return null;
    }
  },

  syncActivityIfOnline: async (_activity, profile) => {
    if (get().sessionMode === 'online' && get().user && !get().pendingMigrationCounts) {
      await get().syncNow(profile);
    }
  },
}));

function startTokenRefreshLoop(get: () => OnlineState) {
  stopTokenRefreshLoop();
  // Check every 60s so 15-min access JWT refreshes silently well before expiry during long rides!
  tokenRefreshTimer = setInterval(() => {
    const st = get();
    if (st.sessionMode === 'online' && st.user) {
      void st.ensureFreshAccessToken(false);
    }
  }, 60_000);
}

function connectRealtimeHelper(
  token: string,
  roomId: string,
  profile: RiderProfile,
  sensorSource: 'ble_hardware' | 'virtual_simulator',
  set: (partial: Partial<OnlineState> | ((s: OnlineState) => Partial<OnlineState>)) => void,
  get: () => OnlineState,
) {
  realtimeClient.connect({
    token,
    roomId,
    joinProfile: {
      app: packAppearance(profile),
      name: profile.name,
      jersey: profile.jerseyColor ?? '#06b6d4',
      bike: profile.bikeColor ?? '#e2e8f0',
      weightKg: profile.weightKg,
      src: sensorSource,
    },
    callbacks: {
      onNeedFreshToken: () => get().ensureFreshAccessToken(false),
      onStateChange: (wsState, wasReconnect) => {
        if (wsState === 'connected' && wasReconnect) {
          const ts = Date.now();
          set({ wsState, reconnectedNoticeAtMs: ts });
          setTimeout(() => {
            if (get().reconnectedNoticeAtMs === ts) {
              set({ reconnectedNoticeAtMs: null });
            }
          }, 4500);
        } else {
          set({ wsState });
        }
        if (wsState === 'connected' && !get().pendingMigrationCounts) {
          void get().syncNow(profile);
        }
      },
      onWelcome: (msg) =>
        set({
          totalHumansInRoom: msg.totalHumans,
          botCountInRoom: msg.botCount,
          wind: msg.wind,
        }),
      onBatch: (msg) =>
        set((s) => ({
          lastBatchSeq: s.lastBatchSeq + 1,
          lastBatchRecvPerfMs: typeof performance !== 'undefined' ? performance.now() : Date.now(),
          totalHumansInRoom: msg.totalHumans,
          botCountInRoom: msg.botCount,
          wind: msg.wind,
          groupKeepTogether: Boolean(msg.keepTogether),
          groupAvgSpeedKmh: msg.groupAvgSpeedKmh ?? 0,
          onlineBots: msg.bots,
          onlineRiders: msg.riders,
        })),
      onMapDots: (mapDots) => set({ mapDots }),
      onKudos: (fromName) => {
        set({ lastKudos: { fromName, ts: Date.now() } });
        setTimeout(() => {
          const cur = get().lastKudos;
          if (cur && Date.now() - cur.ts >= 3500) set({ lastKudos: null });
        }, 3800);
      },
      onGroupEvent: (ev) => {
        if (ev.status === 'member_ready' && ev.userId) {
          set((s) => {
            if (!s.activeGroup) return {};
            return {
              activeGroup: {
                ...s.activeGroup,
                members: s.activeGroup.members.map((m) =>
                  m.userId === ev.userId ? { ...m, isReady: Boolean(ev.isReady) } : m,
                ),
              },
            };
          });
          return;
        }
        if (ev.status === 'countdown' && ev.countdownSec) {
          const targetMs = ev.startAtMs ?? Date.now() + ev.countdownSec * 1000;
          set((s) => ({
            groupCountdownSec: ev.countdownSec!,
            groupStartAtMs: targetMs,
            groupKeepTogether: Boolean(ev.keepTogether ?? s.activeGroup?.keepTogether),
            activeGroup: s.activeGroup ? { ...s.activeGroup, status: 'countdown' } : null,
          }));
          if (countdownInterval) clearInterval(countdownInterval);
          countdownInterval = setInterval(() => {
            const rem = Math.max(0, Math.ceil((targetMs - Date.now()) / 1000));
            if (rem <= 0) {
              if (countdownInterval) clearInterval(countdownInterval);
              countdownInterval = null;
              set({ groupCountdownSec: null });
            } else {
              set({ groupCountdownSec: rem });
            }
          }, 250);
          return;
        }
        if (ev.status === 'active') {
          if (countdownInterval) {
            clearInterval(countdownInterval);
            countdownInterval = null;
          }
          const grp = get().activeGroup;
          set({
            groupCountdownSec: null,
            activeGroup: grp ? { ...grp, status: 'active' } : null,
          });
          if (grp && onGroupAutoStart) {
            onGroupAutoStart(grp);
          }
        }
      },
    },
  });
}
