export type RideMode = 'erg' | 'sim' | 'resistance';

export type PowerSmoothing = '1s' | '3s' | '10s';

export type SensorRole = 'power' | 'cadence' | 'speed' | 'heartRate' | 'controllable';

export type SensorCapability = 'ftms' | 'cps' | 'csc' | 'hrs';

export interface RiderProfile {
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
  updatedAt: number;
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

export interface Workout {
  id: string;
  name: string;
  description: string;
  category: 'recovery' | 'endurance' | 'tempo' | 'sweetspot' | 'threshold' | 'vo2max' | 'test' | 'custom';
  isPreset: boolean;
  author: string;
  blocks: WorkoutBlock[];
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
}
