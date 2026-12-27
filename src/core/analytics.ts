import type { ActivitySummary, TelemetryPoint } from '../types/cycling';
import { getHrZoneForBpm, getPowerZoneForWatts } from './zones';

/**
 * Compute Coggan Normalized Power (NP) from 1 Hz power samples.
 * Algorithm: 30-second rolling average -> raise to 4th power -> mean -> 4th root.
 * Falls back to arithmetic mean for rides shorter than 30 seconds.
 */
export function calculateNormalizedPower(powerSamples: number[]): number {
  if (powerSamples.length === 0) return 0;
  if (powerSamples.length < 30) {
    const sum = powerSamples.reduce((acc, v) => acc + Math.max(0, v), 0);
    return Math.round(sum / powerSamples.length);
  }

  let rollingSum = 0;
  let fourthPowerSum = 0;
  let rollingCount = 0;

  for (let i = 0; i < powerSamples.length; i++) {
    rollingSum += Math.max(0, powerSamples[i]);
    if (i >= 30) {
      rollingSum -= Math.max(0, powerSamples[i - 30]);
    }
    if (i >= 29) {
      const avg30 = rollingSum / 30;
      fourthPowerSum += Math.pow(avg30, 4);
      rollingCount++;
    }
  }

  if (rollingCount === 0) return 0;
  return Math.round(Math.pow(fourthPowerSum / rollingCount, 0.25));
}

export function calculateIntensityFactor(normalizedPowerW: number, ftp: number): number {
  if (ftp <= 0 || normalizedPowerW <= 0) return 0;
  return Number((normalizedPowerW / ftp).toFixed(2));
}

export function calculateTSS(durationSec: number, normalizedPowerW: number, ftp: number): number {
  if (durationSec <= 0 || normalizedPowerW <= 0 || ftp <= 0) return 0;
  const intensityFactor = normalizedPowerW / ftp;
  const tss = ((durationSec * normalizedPowerW * intensityFactor) / (ftp * 3600)) * 100;
  return Math.round(tss);
}

export function computeRollingAverage(samples: number[], windowSize: number): number {
  if (samples.length === 0) return 0;
  const count = Math.min(samples.length, Math.max(1, windowSize));
  let sum = 0;
  for (let i = samples.length - count; i < samples.length; i++) {
    sum += samples[i];
  }
  return Math.round(sum / count);
}

export function summarizeActivity(
  points: TelemetryPoint[],
  ftp: number,
  maxHr: number,
): ActivitySummary {
  if (points.length === 0) {
    return {
      durationSec: 0,
      distanceM: 0,
      elevationGainM: 0,
      avgPowerW: 0,
      maxPowerW: 0,
      normalizedPowerW: 0,
      intensityFactor: 0,
      tss: 0,
      totalWorkKj: 0,
      avgCadenceRpm: 0,
      maxCadenceRpm: 0,
      avgHrBpm: 0,
      maxHrBpm: 0,
      avgSpeedKmh: 0,
      maxSpeedKmh: 0,
      powerZoneSeconds: [0, 0, 0, 0, 0, 0, 0],
      hrZoneSeconds: [0, 0, 0, 0, 0],
    };
  }

  const powerSamples: number[] = [];
  let powerSum = 0;
  let maxPowerW = 0;
  let cadenceSum = 0;
  let cadenceNonZeroCount = 0;
  let maxCadenceRpm = 0;
  let hrSum = 0;
  let hrNonZeroCount = 0;
  let maxHrBpm = 0;
  let speedSum = 0;
  let maxSpeedKmh = 0;
  let elevationGainM = 0;
  const powerZoneSeconds = [0, 0, 0, 0, 0, 0, 0];
  const hrZoneSeconds = [0, 0, 0, 0, 0];

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const pw = Math.max(0, p.powerW);
    powerSamples.push(pw);
    powerSum += pw;
    if (pw > maxPowerW) maxPowerW = pw;

    if (p.cadenceRpm > 0) {
      cadenceSum += p.cadenceRpm;
      cadenceNonZeroCount++;
      if (p.cadenceRpm > maxCadenceRpm) maxCadenceRpm = p.cadenceRpm;
    }

    if (p.heartRateBpm > 0) {
      hrSum += p.heartRateBpm;
      hrNonZeroCount++;
      if (p.heartRateBpm > maxHrBpm) maxHrBpm = p.heartRateBpm;
      const hz = getHrZoneForBpm(p.heartRateBpm, maxHr);
      hrZoneSeconds[hz.zone - 1]++;
    }

    speedSum += Math.max(0, p.speedKmh);
    if (p.speedKmh > maxSpeedKmh) maxSpeedKmh = p.speedKmh;

    if (i > 0) {
      const dElev = p.elevationM - points[i - 1].elevationM;
      if (dElev > 0) elevationGainM += dElev;
    }

    const pz = getPowerZoneForWatts(pw, ftp);
    powerZoneSeconds[pz.zone - 1]++;
  }

  const durationSec = points.length;
  const avgPowerW = Math.round(powerSum / durationSec);
  const normalizedPowerW = calculateNormalizedPower(powerSamples);
  const intensityFactor = calculateIntensityFactor(normalizedPowerW, ftp);
  const tss = calculateTSS(durationSec, normalizedPowerW, ftp);
  const totalWorkKj = Math.round(powerSum / 1000); // 1W * 1s = 1J -> /1000 = kJ
  const lastPoint = points[points.length - 1];

  return {
    durationSec,
    distanceM: Math.round(lastPoint.distanceM),
    elevationGainM: Math.round(elevationGainM),
    avgPowerW,
    maxPowerW: Math.round(maxPowerW),
    normalizedPowerW,
    intensityFactor,
    tss,
    totalWorkKj,
    avgCadenceRpm: cadenceNonZeroCount > 0 ? Math.round(cadenceSum / cadenceNonZeroCount) : 0,
    maxCadenceRpm: Math.round(maxCadenceRpm),
    avgHrBpm: hrNonZeroCount > 0 ? Math.round(hrSum / hrNonZeroCount) : 0,
    maxHrBpm: Math.round(maxHrBpm),
    avgSpeedKmh: Number((speedSum / durationSec).toFixed(1)),
    maxSpeedKmh: Number(maxSpeedKmh.toFixed(1)),
    powerZoneSeconds,
    hrZoneSeconds,
  };
}

export function formatDuration(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
