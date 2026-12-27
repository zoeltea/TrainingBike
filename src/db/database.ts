import Dexie, { type EntityTable } from 'dexie';
import type { ActivityRecord, RiderProfile, Route, Workout } from '../types/cycling';
import { PRESET_WORKOUTS } from '../core/workout/presets';
import { PRESET_ROUTES } from '../core/routes/presets';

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
  updatedAt: Date.now(),
};

class TrainingBikeDatabase extends Dexie {
  profiles!: EntityTable<RiderProfile, 'id'>;
  workouts!: EntityTable<Workout, 'id'>;
  routes!: EntityTable<Route, 'id'>;
  activities!: EntityTable<ActivityRecord, 'id'>;

  constructor() {
    super('TrainingBikeOfflineDB');
    this.version(1).stores({
      profiles: 'id, updatedAt',
      workouts: 'id, category, isPreset, updatedAt',
      routes: 'id, isPreset, createdAt',
      activities: 'id, startedAt, mode',
    });
  }
}

export const db = new TrainingBikeDatabase();

/**
 * Ensure default rider profile, preset workouts, and preset routes exist in IndexedDB.
 * Safe to call on every app startup (idempotent, works 100% offline).
 */
export async function initializeOfflineDatabase(): Promise<{
  profile: RiderProfile;
  workouts: Workout[];
  routes: Route[];
  activities: ActivityRecord[];
}> {
  let profile = await db.profiles.get(DEFAULT_RIDER_PROFILE.id);
  if (!profile) {
    profile = { ...DEFAULT_RIDER_PROFILE, updatedAt: Date.now() };
    await db.profiles.put(profile);
  }

  for (const preset of PRESET_WORKOUTS) {
    const existing = await db.workouts.get(preset.id);
    if (!existing) {
      await db.workouts.put(preset);
    }
  }

  for (const route of PRESET_ROUTES) {
    const existing = await db.routes.get(route.id);
    if (!existing) {
      await db.routes.put(route);
    }
  }

  const [workouts, routes, activities] = await Promise.all([
    db.workouts.orderBy('updatedAt').reverse().toArray(),
    db.routes.orderBy('createdAt').toArray(),
    db.activities.orderBy('startedAt').reverse().toArray(),
  ]);

  return { profile, workouts, routes, activities };
}
