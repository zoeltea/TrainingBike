export type RideMode = 'erg' | 'sim' | 'freeride' | 'resistance';

export type PowerSmoothing = '1s' | '3s' | '10s';

export type CockpitViewMode = '3d' | 'classic';
export type GraphicsQuality = 'low' | 'medium' | 'high';
export type WorldTimeOfDay = 'morning' | 'sunset' | 'night';
export type BotPelotonDensity = 'off' | 'light' | 'medium' | 'peloton';
export type CameraAngleMode =
  | 'center'
  | 'high'
  | 'chase'
  | 'aero'
  | 'low'
  | 'side'
  | 'front'
  | 'pov'
  | 'drone';

export type SensorRole = 'power' | 'cadence' | 'speed' | 'heartRate' | 'controllable';

export type SensorCapability = 'ftms' | 'cps' | 'csc' | 'hrs';

export interface IntervalsConnectionConfig {
  apiKey: string;
  athleteId: string; // '0' auto-resolves to the API key owner
  athleteName?: string;
  athleteAvatarUrl?: string;
  autoUploadOnSave: boolean;
  connectedAt?: number;
}

export interface StravaConnectionConfig {
  clientId: string;
  clientSecret: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // Unix seconds
  athleteId?: number;
  athleteName?: string;
  athleteAvatarUrl?: string;
  autoUploadOnSave: boolean;
  uploadAsVirtualRide: boolean;
  connectedAt?: number;
}

import type { BikeSetupConfig, RiderAvatarConfig } from '../core/garage/catalog';
export type { BikeSetupConfig, RiderAvatarConfig, BikeTypeId } from '../core/garage/catalog';
export interface RiderProfile {
  garageUpdatedAt?: number;
  avatar?: RiderAvatarConfig;
  bikeSetup?: BikeSetupConfig;
  id: string;
  name: string;
  ftp: number; // Watts
  weightKg: number; // Rider weight in kg
  bikeWeightKg: number; // Bike + gear weight in kg
  maxHr: number; // BPM
  restingHr: number; // BPM
  wheelCircumferenceMm: number; // e.g., 2105 mm for 700x25c
  cda: number; // Aerodynamic drag area (m^2), typical 0.32
  crr: number; // Rolling resistance coefficient, typical 0.004
  defaultSmoothing: PowerSmoothing;
  trainerDifficulty: number; // 0..100 (%)
  audioCuesEnabled: boolean;
  powerMatchEnabled: boolean;
  hybridAeroAssist?: boolean;
  cockpitView?: CockpitViewMode;
  graphicsQuality?: GraphicsQuality;
  worldTimeOfDay?: WorldTimeOfDay;
  botDensity?: BotPelotonDensity;
  jerseyColor?: string;
  bikeColor?: string;
  intervals?: IntervalsConnectionConfig;
  strava?: StravaConnectionConfig;
  updatedAt: number;
}

export interface OfflineMapTile {
  key: string; // e.g. "roadmap/15/26174/16998"
  layer: 'roadmap' | 'hybrid';
  z: number;
  x: number;
  y: number;
  blob: Blob;
  savedAt: number;
}

export interface ZoneDefinition {
  zone: number;
  name: string;
  shortName: string;
  minPct: number;
  maxPct: number;
  minVal: number;
  maxVal: number;
  color: string;
  bgClass: string;
}

export type WorkoutBlockType = 'warmup' | 'steady' | 'intervals' | 'freeride' | 'cooldown';

export type PowerTargetUnit = 'ftpPct' | 'watts';

export interface WorkoutBlock {
  id: string;
  type: WorkoutBlockType;
  label?: string;
  /** Duration in seconds (for intervals, duration of ONE 'on' work interval) */
  durationSec: number;
  /** Target unit: % of FTP (e.g. 0.88 = 88% FTP) or absolute watts */
  unit: PowerTargetUnit;
  /** Primary power target (or start power for warmup/cooldown ramp, or 'on' power for intervals) */
  powerStart: number;
  /** End power for warmup/cooldown ramps (same as powerStart if steady) */
  powerEnd?: number;
  /** Intervals only: number of repetitions */
  repeat?: number;
  /** Intervals only: recovery ('off') duration in seconds */
  offDurationSec?: number;
  /** Intervals only: recovery ('off') power target */
  offPower?: number;
  /** Optional cadence target (RPM) */
  cadenceTarget?: number;
  /** Optional on-screen coaching text shown during this block */
  cueText?: string;
}

export type WorkoutCategory =
  | 'recovery'
  | 'endurance'
  | 'tempo'
  | 'sweetspot'
  | 'threshold'
  | 'vo2max'
  | 'anaerobic'
  | 'climbing'
  | 'timetrial'
  | 'race'
  | 'gravel'
  | 'drills'
  | 'weightloss'
  | 'test'
  | 'custom';

export type WorkoutSource = 'book_emily_furia' | 'popular_classic' | 'core' | 'custom';

export interface Workout {
  id: string;
  name: string;
  description: string;
  category: WorkoutCategory;
  source?: WorkoutSource;
  sourceDetail?: string;
  tags?: string[];
  isPreset: boolean;
  author: string;
  blocks: WorkoutBlock[];
  ownerId?: string;
  syncStatus?: 'local_only' | 'pending' | 'synced';
  createdAt: number;
  updatedAt: number;
}

export type PlanFocus =
  | 'climbing'
  | 'timetrial'
  | 'roadrace'
  | 'gravel'
  | 'ftp_increase'
  | 'target_watt'
  | 'polarized'
  | 'weight_loss';

export type FtpTestType = 'ramp' | 'ftp20' | 'ftp8';
export type PlanLevel = 'beginner' | 'advanced';

export interface PlanSession {
  id: string;
  weekNumber: number; // 1..24
  monthNumber: number; // 1..6
  dayOfWeek: number; // 1=Mon .. 7=Sun
  scheduledDateIso: string; // YYYY-MM-DD
  workoutId: string;
  workoutName: string;
  role: 'key' | 'endurance' | 'recovery' | 'ftp_test';
  notes?: string;
  completed: boolean;
  completedAt?: number;
  activityId?: string;
  recordedFtpW?: number;
}

export interface PlanWeek {
  weekNumber: number;
  monthNumber: number;
  phase: 'Base' | 'Build' | 'Peak' | 'Recovery & FTP Test';
  isRecoveryWeek: boolean;
  targetFtpMilestoneW: number;
  sessions: PlanSession[];
}

export interface FtpCheckpoint {
  monthNumber: number; // 0 = baseline, 1..6 = end of month test
  dateIso: string;
  ftpW: number;
  testType: FtpTestType | 'baseline' | 'manual';
  note?: string;
}

export interface TrainingPlan {
  id: string;
  name: string;
  focus: PlanFocus;
  level?: PlanLevel;
  durationMonths: number; // 1..6
  daysPerWeek: number; // 3..6
  ftpTestType: FtpTestType;
  startDateIso: string;
  startFtpW: number;
  targetFtpW: number;
  currentFtpW: number;
  isActive: boolean;
  weeks: PlanWeek[];
  ftpHistory: FtpCheckpoint[];
  ownerId?: string;
  syncStatus?: 'local_only' | 'pending' | 'synced';
  createdAt: number;
  updatedAt: number;
}

export interface FlattenedSegment {
  id: string;
  parentBlockId: string;
  index: number;
  type: WorkoutBlockType;
  label: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  unit: PowerTargetUnit;
  powerStart: number;
  powerEnd: number;
  cadenceTarget?: number;
  cueText?: string;
  isFreeRide: boolean;
}

export interface RoutePoint {
  /** Cumulative distance from route start in meters */
  distanceM: number;
  /** Elevation in meters */
  elevationM: number;
  /** Local road gradient in percent (e.g., 5.2 = 5.2% uphill, -2.0 = -2% downhill) */
  gradePct: number;
  /** Optional geographic coordinates (from imported GPX) */
  lat?: number;
  lon?: number;
}

export interface RouteLandmark {
  name: string;
  distanceM: number;
  lat?: number;
  lon?: number;
}

export interface SavedLocation {
  id: string;
  name: string;
  region: 'utara' | 'pusat' | 'timur' | 'selatan' | 'barat';
  lat: number;
  lon: number;
  sourceQuery?: string;
  displayName?: string;
  isCustom: true;
  ownerId?: string;
  syncStatus?: 'local_only' | 'pending' | 'synced';
  createdAt: number;
}

export interface Route {
  id: string;
  name: string;
  description: string;
  isPreset: boolean;
  totalDistanceM: number;
  elevationGainM: number;
  maxGradePct: number;
  avgGradePct: number;
  loopable: boolean;
  points: RoutePoint[];
  landmarks?: RouteLandmark[];
  roadSegments?: Array<{ name: string; distanceM: number }>;
  ownerId?: string;
  syncStatus?: 'local_only' | 'pending' | 'synced';
  createdAt: number;
}

export interface TelemetryPoint {
  timestamp: number; // Unix ms
  elapsedSec: number;
  powerW: number;
  targetPowerW?: number;
  cadenceRpm: number;
  heartRateBpm: number;
  speedKmh: number;
  distanceM: number;
  elevationM: number;
  gradePct: number;
  lat?: number;
  lon?: number;
  resistancePct?: number;
  windSpeedKmh?: number;
  draftFactor?: number;
}

export interface SyncQueueItem {
  seq?: number;
  ownerId: string;
  entityType: 'profile' | 'activity' | 'route' | 'location' | 'workout' | 'plan';
  entityId: string;
  action: 'upsert' | 'delete';
  createdAt: number;
}

export interface AuthMetaRecord {
  key: 'current';
  userId: string;
  email: string;
  displayName: string;
  avatarUrl?: string;
  refreshToken?: string;
  lastSyncedAtMs?: number;
  updatedAt: number;
}

export interface ActivitySummary {
  durationSec: number;
  distanceM: number;
  elevationGainM: number;
  avgPowerW: number;
  maxPowerW: number;
  normalizedPowerW: number;
  intensityFactor: number;
  tss: number;
  totalWorkKj: number;
  avgCadenceRpm: number;
  maxCadenceRpm: number;
  avgHrBpm: number;
  maxHrBpm: number;
  avgSpeedKmh: number;
  maxSpeedKmh: number;
  powerZoneSeconds: number[]; // length 7 (Z1..Z7)
  hrZoneSeconds: number[]; // length 5 (Z1..Z5)
}

export interface ActivityRecord {
  id: string;
  title: string;
  mode: RideMode;
  workoutId?: string;
  workoutName?: string;
  routeId?: string;
  routeName?: string;
  startedAt: number;
  endedAt: number;
  ftpAtRide: number;
  summary: ActivitySummary;
  points: TelemetryPoint[];
  stravaUploadId?: string;
  stravaActivityId?: string;
  stravaUrl?: string;
  stravaUploadedAt?: number;
  stravaUploadError?: string;
  intervalsActivityId?: string;
  intervalsUrl?: string;
  intervalsUploadedAt?: number;
  intervalsUploadError?: string;
  ownerId?: string;
  sensorSource?: 'ble_hardware' | 'virtual_simulator';
  syncStatus?: 'local_only' | 'pending' | 'synced';
}

export interface BleDeviceInfo {
  id: string;
  name: string;
  transport: 'web-bluetooth' | 'capacitor' | 'mock';
  capabilities: SensorCapability[];
  connected: boolean;
  batteryLevel?: number;
  lastSeenAt: number;
  /** Latest sensor readings reported directly by this device */
  readings: {
    powerW?: number;
    cadenceRpm?: number;
    speedKmh?: number;
    heartRateBpm?: number;
    resistanceLevel?: number;
  };
}

export interface SensorAssignments {
  power: string | null;
  cadence: string | null;
  speed: string | null;
  heartRate: string | null;
  controllable: string | null;
}

export interface LiveTelemetry {
  powerInstantW: number;
  power3sW: number;
  power10sW: number;
  cadenceRpm: number;
  heartRateBpm: number;
  speedKmh: number;
  distanceM: number;
  elevationM: number;
  elevationGainM: number;
  gradePct: number;
  targetPowerW: number;
  resistancePct: number;
  elapsedSec: number;
  draftFactor?: number;
  wattsSaved?: number;
  draftStatus?: 'front' | 'single_wheel' | 'peloton' | 'deep_peloton';
  headwindMs?: number;
  crosswindMs?: number;
  windSpeedKmh?: number;
  windFromDeg?: number;
}
