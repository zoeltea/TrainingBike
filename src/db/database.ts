import Dexie, { type EntityTable } from 'dexie';
import type {
  ActivityRecord,
  AuthMetaRecord,
  OfflineMapTile,
  RiderProfile,
  Route,
  SavedLocation,
  SyncQueueItem,
  TrainingPlan,
  Workout,
} from '../types/cycling';
import { PRESET_WORKOUTS } from '../core/workout/presets';

import {withGarage} from '../core/garage/catalog';
export const DEFAULT_RIDER_PROFILE: RiderProfile = {
  id: 'default-rider',
  name: 'Rider',
  ftp: 220,
  weightKg: 70,
  bikeWeightKg: 8.5,
  maxHr: 188,
  restingHr: 56,
  wheelCircumferenceMm: 2105, // 700x25c
  cda: 0.32,
  crr: 0.004,
  defaultSmoothing: '3s',
  trainerDifficulty: 50,
  audioCuesEnabled: true,
  powerMatchEnabled: false,
  hybridAeroAssist: true,
  cockpitView: '3d',
  graphicsQuality: 'medium',
  worldTimeOfDay: 'morning',
  botDensity: 'medium',
  jerseyColor: '#06b6d4',
  bikeColor: '#e2e8f0',
  updatedAt: Date.now(),
};

export interface CachedWorldManifestRecord {
  worldId: string;
  version: string;
  etag?: string;
  manifestJson: string;
  savedAt: number;
}

export interface CachedWorldChunkRecord {
  /** Composite key `${worldVersion}:${chunkKey}` */
  key: string;
  worldVersion: string;
  chunkKey: string;
  payloadJson: string;
  savedAt: number;
}

class TrainingBikeDatabase extends Dexie {
  profiles!: EntityTable<RiderProfile, 'id'>;
  workouts!: EntityTable<Workout, 'id'>;
  routes!: EntityTable<Route, 'id'>;
  activities!: EntityTable<ActivityRecord, 'id'>;
  mapTiles!: EntityTable<OfflineMapTile, 'key'>;
  trainingPlans!: EntityTable<TrainingPlan, 'id'>;
  savedLocations!: EntityTable<SavedLocation, 'id'>;
  syncQueue!: EntityTable<SyncQueueItem, 'seq'>;
  authMeta!: EntityTable<AuthMetaRecord, 'key'>;
  worldManifests!: EntityTable<CachedWorldManifestRecord, 'worldId'>;
  worldChunks!: EntityTable<CachedWorldChunkRecord, 'key'>;

  constructor() {
    super('TrainingBikeOfflineDB');
    this.version(1).stores({
      profiles: 'id, updatedAt',
      workouts: 'id, category, isPreset, updatedAt',
      routes: 'id, isPreset, createdAt',
      activities: 'id, startedAt, mode',
    });
    this.version(2).stores({
      profiles: 'id, updatedAt',
      workouts: 'id, category, isPreset, updatedAt',
      routes: 'id, isPreset, createdAt',
      activities: 'id, startedAt, mode',
      mapTiles: 'key, layer, z, savedAt',
    });
    this.version(3).stores({
      profiles: 'id, updatedAt',
      workouts: 'id, category, isPreset, updatedAt',
      routes: 'id, isPreset, createdAt',
      activities: 'id, startedAt, mode',
      mapTiles: 'key, layer, z, savedAt',
      trainingPlans: 'id, isActive, updatedAt',
    });
    this.version(4).stores({
      profiles: 'id, updatedAt',
      workouts: 'id, category, isPreset, updatedAt',
      routes: 'id, isPreset, createdAt',
      activities: 'id, startedAt, mode',
      mapTiles: 'key, layer, z, savedAt',
      trainingPlans: 'id, isActive, updatedAt',
      savedLocations: 'id, region, createdAt',
    });
    this.version(5).stores({
      profiles: 'id, updatedAt',
      workouts: 'id, category, isPreset, updatedAt',
      routes: 'id, isPreset, createdAt',
      activities: 'id, startedAt, mode, ownerId, syncStatus',
      mapTiles: 'key, layer, z, savedAt',
      trainingPlans: 'id, isActive, updatedAt',
      savedLocations: 'id, region, createdAt, ownerId',
      syncQueue: '++seq, ownerId, entityType, entityId, createdAt',
      authMeta: 'key',
    });
    this.version(6).stores({
      profiles: 'id, updatedAt',
      workouts: 'id, category, isPreset, updatedAt',
      routes: 'id, isPreset, createdAt',
      activities: 'id, startedAt, mode, ownerId, syncStatus',
      mapTiles: 'key, layer, z, savedAt',
      trainingPlans: 'id, isActive, updatedAt',
      savedLocations: 'id, region, createdAt, ownerId',
      syncQueue: '++seq, ownerId, entityType, entityId, createdAt',
      authMeta: 'key',
      worldManifests: 'worldId',
      worldChunks: 'key, worldVersion, savedAt',
    });
  }
}

export const db = new TrainingBikeDatabase();

/**
 * Ensure default rider profile, all preset workouts, and preset routes exist in IndexedDB.
 * Safe to call on every app startup (idempotent, works 100% offline).
 */
export async function initializeOfflineDatabase(): Promise<{
  profile: RiderProfile;
  workouts: Workout[];
  routes: Route[];
  activities: ActivityRecord[];
  trainingPlans: TrainingPlan[];
  savedLocations: SavedLocation[];
}> {
  let profile = await db.profiles.get(DEFAULT_RIDER_PROFILE.id);
  if (!profile) {
    profile = withGarage({ ...DEFAULT_RIDER_PROFILE, updatedAt: Date.now() });
    await db.profiles.put(profile);
  }

  for (const preset of PRESET_WORKOUTS) {
    // Keep preset workouts up-to-date (adds all new book & popular workouts seamlessly)
    await db.workouts.put(preset);
  }

  // Clean Simulasi Rute from 0 once so user starts with a completely empty route list
  // (no preset routes auto-seeded; any new routes created/imported afterward are persisted normally).
  const ROUTE_CLEAN_KEY = 'tb_routes_clean_v1';
  if (typeof localStorage !== 'undefined' && !localStorage.getItem(ROUTE_CLEAN_KEY)) {
    await db.routes.clear();
    localStorage.setItem(ROUTE_CLEAN_KEY, '1');
  }

  const [workouts, routes, activities, trainingPlans, savedLocations] = await Promise.all([
    db.workouts.orderBy('updatedAt').reverse().toArray(),
    db.routes.orderBy('createdAt').toArray(),
    db.activities.orderBy('startedAt').reverse().toArray(),
    db.trainingPlans.orderBy('updatedAt').reverse().toArray(),
    db.savedLocations.orderBy('createdAt').reverse().toArray(),
  ]);

  return { profile: withGarage(profile), workouts, routes, activities, trainingPlans, savedLocations };
}
