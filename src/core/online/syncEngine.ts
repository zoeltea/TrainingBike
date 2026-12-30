import type {
  ActivityRecord,
  RiderProfile,
  Route,
  SavedLocation,
  SyncQueueItem,
  TelemetryPoint,
  TrainingPlan,
  Workout,
} from '../../types/cycling';
import { db } from '../../db/database';
import { getApiBaseUrl } from './config';

import {color,withGarage,type RiderProfileAppearance} from '../garage/catalog';

type CloudProfile = Partial<RiderProfile> & {
  prefsJson?: RiderProfileAppearance & {garageUpdatedAt?:number};
};

export function mergeGarage(local:RiderProfile,cloud:CloudProfile):RiderProfile {
  const prefs=cloud.prefsJson;
  if (!prefs?.bikeSetup || !prefs.avatar) return local;
  const stamp=prefs.garageUpdatedAt ?? cloud.updatedAt;
  if(!stamp || !Number.isSafeInteger(stamp) || stamp <= (local.garageUpdatedAt??0))return local;
  return withGarage({...local,avatar:prefs.avatar,bikeSetup:prefs.bikeSetup,
    jerseyColor:color(cloud.jerseyColor,local.jerseyColor??'#06b6d4'),garageUpdatedAt:stamp,
    updatedAt:Math.max(local.updatedAt,stamp)});
}

export interface SyncPullResult {
  serverTimeMs: number;
  profile?: CloudProfile;
  activities: Array<Record<string, unknown>>;
  customRoutes: Array<Record<string, unknown>>;
  savedLocations: SavedLocation[];
  workouts: Array<{ id: string; payload: Workout; deleted?: boolean; updatedAt: number }>;
  trainingPlans: Array<{ id: string; isActive?: boolean; payload: TrainingPlan; deleted?: boolean; updatedAt: number }>;
}

export interface SyncPushResponse {
  ok: boolean;
  applied: number;
  serverTimeMs: number;
  confirmed?: {
    profile?: boolean;
    activities?: string[];
    customRoutes?: string[];
    savedLocations?: string[];
    workouts?: string[];
    trainingPlans?: string[];
  };
  failed?: Array<{ entityType: string; id: string; error: string }>;
}

export interface SyncExecutionSummary {
  applied: number;
  pendingRemaining: number;
  failedCount: number;
  pulledActivities: number;
  pulledRoutes: number;
  pulledLocations: number;
  pulledWorkouts: number;
  pulledPlans: number;
}

export function isLocalUnowned(ownerId?: string): boolean {
  return !ownerId || ownerId === 'local';
}

export function belongsToAccount(ownerId: string | undefined, activeUserId: string): boolean {
  return ownerId === activeUserId;
}

/**
 * Enqueue a mutation in Dexie's persistent FIFO syncQueue so offline/failed syncs survive restarts.
 */
export async function enqueueSyncMutation(
  item: Omit<SyncQueueItem, 'seq' | 'createdAt'>,
): Promise<void> {
  if (!item.ownerId || item.ownerId === 'local') return;
  const existing = await db.syncQueue
    .where('ownerId')
    .equals(item.ownerId)
    .filter((q) => q.entityType === item.entityType && q.entityId === item.entityId)
    .toArray();
  for (const e of existing) {
    if (e.seq !== undefined) await db.syncQueue.delete(e.seq);
  }
  await db.syncQueue.add({
    ...item,
    createdAt: Date.now(),
  });
}

export async function countUnmigratedLocalData(): Promise<{
  activities: number;
  routes: number;
  locations: number;
  workouts: number;
  plans: number;
  total: number;
}> {
  const [acts, rts, locs, wks, pls] = await Promise.all([
    db.activities.toArray(),
    db.routes.toArray(),
    db.savedLocations.toArray(),
    db.workouts.toArray(),
    db.trainingPlans.toArray(),
  ]);
  const activities = acts.filter((a) => isLocalUnowned(a.ownerId)).length;
  const routes = rts.filter((r) => !r.isPreset && isLocalUnowned(r.ownerId)).length;
  const locations = locs.filter((l) => isLocalUnowned(l.ownerId)).length;
  const workouts = wks.filter((w) => !w.isPreset && isLocalUnowned(w.ownerId)).length;
  const plans = pls.filter((p) => isLocalUnowned(p.ownerId)).length;
  return {
    activities,
    routes,
    locations,
    workouts,
    plans,
    total: activities + routes + locations + workouts + plans,
  };
}

/**
 * Explicitly transfers ONLY unowned ('local') records to `userId` and queues them for cloud sync.
 * Never touches records owned by another user account.
 */
export async function migrateLocalDataToAccount(userId: string): Promise<void> {
  const [acts, rts, locs, wks, pls] = await Promise.all([
    db.activities.toArray(),
    db.routes.toArray(),
    db.savedLocations.toArray(),
    db.workouts.toArray(),
    db.trainingPlans.toArray(),
  ]);

  for (const a of acts) {
    if (isLocalUnowned(a.ownerId)) {
      await db.activities.put({ ...a, ownerId: userId, syncStatus: 'pending' });
      await enqueueSyncMutation({ ownerId: userId, entityType: 'activity', entityId: a.id, action: 'upsert' });
    }
  }
  for (const r of rts) {
    if (!r.isPreset && isLocalUnowned(r.ownerId)) {
      await db.routes.put({ ...r, ownerId: userId, syncStatus: 'pending' });
      await enqueueSyncMutation({ ownerId: userId, entityType: 'route', entityId: r.id, action: 'upsert' });
    }
  }
  for (const l of locs) {
    if (isLocalUnowned(l.ownerId)) {
      await db.savedLocations.put({ ...l, ownerId: userId, syncStatus: 'pending' });
      await enqueueSyncMutation({ ownerId: userId, entityType: 'location', entityId: l.id, action: 'upsert' });
    }
  }
  for (const w of wks) {
    if (!w.isPreset && isLocalUnowned(w.ownerId)) {
      await db.workouts.put({ ...w, ownerId: userId, syncStatus: 'pending' });
      await enqueueSyncMutation({ ownerId: userId, entityType: 'workout', entityId: w.id, action: 'upsert' });
    }
  }
  for (const p of pls) {
    if (isLocalUnowned(p.ownerId)) {
      await db.trainingPlans.put({ ...p, ownerId: userId, syncStatus: 'pending' });
      await enqueueSyncMutation({ ownerId: userId, entityType: 'plan', entityId: p.id, action: 'upsert' });
    }
  }
}

/**
 * Pure helper building strictly owner-scoped sync push payload so Account A / local data
 * can NEVER leak into Account B.
 */
export function buildOwnerScopedSyncPayload(params: {
  userId: string;
  profile: RiderProfile;
  activities: ActivityRecord[];
  routes: Route[];
  savedLocations: SavedLocation[];
  workouts: Workout[];
  trainingPlans: TrainingPlan[];
  queuedDeletes?: SyncQueueItem[];
}) {
  const { userId, profile, activities, routes, savedLocations, workouts, trainingPlans, queuedDeletes = [] } = params;

  const myActs = activities.filter((a) => belongsToAccount(a.ownerId, userId) && a.syncStatus !== 'synced');
  const myRoutes = routes.filter((r) => !r.isPreset && belongsToAccount(r.ownerId, userId) && r.syncStatus !== 'synced');
  const myLocs = savedLocations.filter((l) => belongsToAccount(l.ownerId, userId) && l.syncStatus !== 'synced');
  const myWorkouts = workouts.filter((w) => !w.isPreset && belongsToAccount(w.ownerId, userId) && w.syncStatus !== 'synced');
  const myPlans = trainingPlans.filter((p) => belongsToAccount(p.ownerId, userId) && p.syncStatus !== 'synced');

  const delActs = queuedDeletes
    .filter((q) => q.ownerId === userId && q.action === 'delete' && q.entityType === 'activity')
    .map((q) => ({
      id: q.entityId,
      title: '',
      mode: 'sim',
      sensorSource: 'ble_hardware',
      startedAt: 0,
      endedAt: 0,
      ftpAtRide: 220,
      summary: {},
      deleted: true,
      updatedAt: q.createdAt,
    }));

  const delRoutes = queuedDeletes
    .filter((q) => q.ownerId === userId && q.action === 'delete' && q.entityType === 'route')
    .map((q) => ({
      id: q.entityId,
      name: '',
      description: '',
      totalDistanceM: 0,
      elevationGainM: 0,
      maxGradePct: 0,
      payload: {},
      isPublic: false,
      deleted: true,
      updatedAt: q.createdAt,
    }));

  const delWorkouts = queuedDeletes
    .filter((q) => q.ownerId === userId && q.action === 'delete' && q.entityType === 'workout')
    .map((q) => ({ id: q.entityId, payload: {}, deleted: true, updatedAt: q.createdAt }));

  const delPlans = queuedDeletes
    .filter((q) => q.ownerId === userId && q.action === 'delete' && q.entityType === 'plan')
    .map((q) => ({ id: q.entityId, isActive: false, payload: {}, deleted: true, updatedAt: q.createdAt }));

  return {
    myActs,
    myRoutes,
    myLocs,
    myWorkouts,
    myPlans,
    payload: {
      profile: {
        prefsJson: {avatar:profile.avatar,bikeSetup:profile.bikeSetup,garageUpdatedAt:profile.garageUpdatedAt??0},
        name: profile.name,
        ftp: profile.ftp,
        weightKg: profile.weightKg,
        bikeWeightKg: profile.bikeWeightKg,
        maxHr: profile.maxHr,
        restingHr: profile.restingHr,
        wheelCircumferenceMm: profile.wheelCircumferenceMm,
        cda: profile.cda,
        crr: profile.crr,
        trainerDifficulty: profile.trainerDifficulty,
        jerseyColor: profile.jerseyColor ?? '#06b6d4',
        bikeColor: profile.bikeColor ?? '#e2e8f0',
        updatedAt: profile.updatedAt,
      },
      activities: [
        ...myActs.map((a) => ({
          id: a.id,
          title: a.title,
          mode: a.mode,
          routeId: a.routeId,
          routeName: a.routeName,
          workoutId: a.workoutId,
          sensorSource: a.sensorSource ?? 'virtual_simulator',
          startedAt: a.startedAt,
          endedAt: a.endedAt,
          ftpAtRide: a.ftpAtRide,
          summary: a.summary,
          updatedAt: a.endedAt,
        })),
        ...delActs,
      ],
      customRoutes: [
        ...myRoutes.map((r) => ({
          id: r.id,
          name: r.name,
          description: r.description,
          totalDistanceM: r.totalDistanceM,
          elevationGainM: r.elevationGainM,
          maxGradePct: r.maxGradePct,
          payload: r,
          isPublic: false,
          updatedAt: r.createdAt,
        })),
        ...delRoutes,
      ],
      savedLocations: myLocs.map((l) => ({
        id: l.id,
        name: l.name,
        region: l.region,
        lat: l.lat,
        lon: l.lon,
        sourceQuery: l.sourceQuery,
        displayName: l.displayName,
        createdAt: l.createdAt,
      })),
      workouts: [
        ...myWorkouts.map((w) => ({
          id: w.id,
          payload: w,
          updatedAt: w.updatedAt,
        })),
        ...delWorkouts,
      ],
      trainingPlans: [
        ...myPlans.map((p) => ({
          id: p.id,
          isActive: p.isActive,
          payload: p,
          updatedAt: p.updatedAt,
        })),
        ...delPlans,
      ],
    },
  };
}

export async function pushAndPullCloudSync(
  accessToken: string,
  userId: string,
  profile: RiderProfile,
  fetchImpl: typeof fetch = fetch,
): Promise<SyncExecutionSummary> {
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${accessToken}`,
  };

  const [allActs, allRoutes, allLocs, allWorkouts, allPlans, queueItems, meta] = await Promise.all([
    db.activities.toArray(),
    db.routes.toArray(),
    db.savedLocations.toArray(),
    db.workouts.toArray(),
    db.trainingPlans.toArray(),
    db.syncQueue.where('ownerId').equals(userId).sortBy('seq'),
    db.authMeta.get('current'),
  ]);

  const { myActs, myRoutes, myLocs, myWorkouts, myPlans, payload } = buildOwnerScopedSyncPayload({
    userId,
    profile,
    activities: allActs,
    routes: allRoutes,
    savedLocations: allLocs,
    workouts: allWorkouts,
    trainingPlans: allPlans,
    queuedDeletes: queueItems,
  });

  let applied = 0;
  let failedCount = 0;

  const pushRes = await fetchImpl(`${getApiBaseUrl()}/api/v1/sync/push`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

  if (!pushRes.ok) {
    throw new Error(`Sync push gagal (HTTP ${pushRes.status})`);
  }

  const pushData = (await pushRes.json()) as SyncPushResponse;
  applied = pushData.applied ?? 0;
  failedCount += pushData.failed?.length ?? 0;

  const confirmedActs = new Set(pushData.confirmed?.activities ?? []);
  const confirmedRoutes = new Set(pushData.confirmed?.customRoutes ?? []);
  const confirmedLocs = new Set(pushData.confirmed?.savedLocations ?? []);
  const confirmedWorkouts = new Set(pushData.confirmed?.workouts ?? []);
  const confirmedPlans = new Set(pushData.confirmed?.trainingPlans ?? []);

  // Only mark an activity synced when BOTH upsert was confirmed AND telemetry PUT returned 2xx!
  const fullySyncedActivityIds = new Set<string>();
  for (const a of myActs) {
    if (!confirmedActs.has(a.id)) {
      failedCount++;
      continue;
    }
    const telemetryOk = await uploadActivityTelemetry(accessToken, a, fetchImpl);
    if (!telemetryOk) {
      failedCount++;
      // Keep syncStatus = 'pending' and ensure item stays in syncQueue for automatic retry!
      await enqueueSyncMutation({ ownerId: userId, entityType: 'activity', entityId: a.id, action: 'upsert' });
      continue;
    }
    await db.activities.put({ ...a, ownerId: userId, syncStatus: 'synced' });
    fullySyncedActivityIds.add(a.id);
  }

  for (const r of myRoutes) {
    if (confirmedRoutes.has(r.id)) {
      await db.routes.put({ ...r, ownerId: userId, syncStatus: 'synced' });
    }
  }
  for (const l of myLocs) {
    if (confirmedLocs.has(l.id)) {
      await db.savedLocations.put({ ...l, ownerId: userId, syncStatus: 'synced' });
    }
  }
  for (const w of myWorkouts) {
    if (confirmedWorkouts.has(w.id)) {
      await db.workouts.put({ ...w, ownerId: userId, syncStatus: 'synced' });
    }
  }
  for (const p of myPlans) {
    if (confirmedPlans.has(p.id)) {
      await db.trainingPlans.put({ ...p, ownerId: userId, syncStatus: 'synced' });
    }
  }

  // Dequeue ONLY confirmed items from FIFO syncQueue
  for (const q of queueItems) {
    if (q.seq === undefined) continue;
    const ok =
      (q.entityType === 'profile' && Boolean(pushData.confirmed?.profile)) ||
      (q.entityType === 'activity' && (q.action === 'delete' ? confirmedActs.has(q.entityId) : fullySyncedActivityIds.has(q.entityId))) ||
      (q.entityType === 'route' && confirmedRoutes.has(q.entityId)) ||
      (q.entityType === 'location' && confirmedLocs.has(q.entityId)) ||
      (q.entityType === 'workout' && confirmedWorkouts.has(q.entityId)) ||
      (q.entityType === 'plan' && confirmedPlans.has(q.entityId));
    if (ok) {
      await db.syncQueue.delete(q.seq);
    }
  }

  // Pull delta changes from cloud and apply tombstones
  const sinceMs = meta?.userId === userId ? meta.lastSyncedAtMs ?? 0 : 0;
  const pullRes = await fetchImpl(`${getApiBaseUrl()}/api/v1/sync/pull?sinceMs=${sinceMs}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  let pulledActivities = 0;
  let pulledRoutes = 0;
  let pulledLocations = 0;
  let pulledWorkouts = 0;
  let pulledPlans = 0;

  if (pullRes.ok) {
    const pull = (await pullRes.json()) as SyncPullResult;

    if(pull.profile?.prefsJson?.bikeSetup){
      const remote=pull.profile;
      await db.transaction('rw',db.profiles,async()=>{
        const local=await db.profiles.get(profile.id);
        if(!local)return;
        const merged=mergeGarage(local,remote);
        if(merged!==local)await db.profiles.put(merged);
      });
    }
    for (const raw of pull.savedLocations ?? []) {
      await db.savedLocations.put({
        ...raw,
        isCustom: true,
        ownerId: userId,
        syncStatus: 'synced',
      });
      pulledLocations++;
    }

    for (const raw of pull.customRoutes ?? []) {
      const id = raw.id as string;
      if (raw.deleted) {
        const cur = await db.routes.get(id);
        if (cur && !cur.isPreset && cur.ownerId === userId) {
          await db.routes.delete(id);
        }
        continue;
      }
      const payloadRoute = raw.payload as Route | undefined;
      if (payloadRoute && payloadRoute.id) {
        await db.routes.put({ ...payloadRoute, ownerId: userId, syncStatus: 'synced' });
        pulledRoutes++;
      }
    }

    for (const raw of pull.activities ?? []) {
      const id = raw.id as string;
      if (raw.deleted) {
        const cur = await db.activities.get(id);
        if (cur && cur.ownerId === userId) {
          await db.activities.delete(id);
        }
        continue;
      }
      const existing = await db.activities.get(id);
      if (!existing) {
        await db.activities.put({
          id,
          title: (raw.title as string) || 'Cloud Ride',
          mode: (raw.mode as ActivityRecord['mode']) || 'sim',
          routeId: raw.routeId as string | undefined,
          routeName: raw.routeName as string | undefined,
          workoutId: raw.workoutId as string | undefined,
          startedAt: Number(raw.startedAt ?? Date.now()),
          endedAt: Number(raw.endedAt ?? Date.now()),
          ftpAtRide: Number(raw.ftpAtRide ?? 220),
          summary: raw.summary as ActivityRecord['summary'],
          points: [],
          ownerId: userId,
          sensorSource: (raw.sensorSource as ActivityRecord['sensorSource']) ?? 'ble_hardware',
          syncStatus: 'synced',
        });
        pulledActivities++;
      }
    }

    for (const w of pull.workouts ?? []) {
      if (w.deleted) {
        const cur = await db.workouts.get(w.id);
        if (cur && !cur.isPreset && cur.ownerId === userId) {
          await db.workouts.delete(w.id);
        }
        continue;
      }
      if (w.payload && w.payload.id) {
        await db.workouts.put({ ...w.payload, isPreset: false, ownerId: userId, syncStatus: 'synced' });
        pulledWorkouts++;
      }
    }

    for (const p of pull.trainingPlans ?? []) {
      if (p.deleted) {
        const cur = await db.trainingPlans.get(p.id);
        if (cur && cur.ownerId === userId) {
          await db.trainingPlans.delete(p.id);
        }
        continue;
      }
      if (p.payload && p.payload.id) {
        await db.trainingPlans.put({ ...p.payload, ownerId: userId, syncStatus: 'synced' });
        pulledPlans++;
      }
    }

    if (meta && meta.userId === userId && failedCount === 0) {
      await db.authMeta.put({ ...meta, lastSyncedAtMs: pull.serverTimeMs, updatedAt: Date.now() });
    }
  }

  const pendingRemaining = await db.syncQueue.where('ownerId').equals(userId).count();

  return {
    applied,
    pendingRemaining,
    failedCount,
    pulledActivities,
    pulledRoutes,
    pulledLocations,
    pulledWorkouts,
    pulledPlans,
  };
}

/**
 * Uploads full activity telemetry points to server storage; returns TRUE only on HTTP 2xx!
 */
export async function uploadActivityTelemetry(
  accessToken: string,
  act: ActivityRecord,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (!act.points || act.points.length === 0) return true;
  try {
    const res = await fetchImpl(`${getApiBaseUrl()}/api/v1/activities/${encodeURIComponent(act.id)}/telemetry`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(act.points),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * On-demand download of detailed telemetry points for a cloud-pulled activity on a second device.
 */
export async function downloadActivityTelemetry(
  accessToken: string,
  activityId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TelemetryPoint[] | null> {
  try {
    const res = await fetchImpl(
      `${getApiBaseUrl()}/api/v1/activities/${encodeURIComponent(activityId)}/telemetry`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!res.ok) return null;
    const pts = (await res.json()) as TelemetryPoint[];
    if (!Array.isArray(pts)) return null;
    const cur = await db.activities.get(activityId);
    if (cur) {
      await db.activities.put({ ...cur, points: pts });
    }
    return pts;
  } catch {
    return null;
  }
}
