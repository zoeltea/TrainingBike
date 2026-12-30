import type { Route } from '../types/cycling';

export type WindPreset = 'calm' | 'breeze' | 'moderate' | 'strong' | 'custom';

export interface WindVector {
  speedKmh: number; // Sustained wind speed (km/h)
  fromDeg: number; // Compass direction wind blows FROM (0=N, 90=E, 180=S, 270=W)
  gustKmh: number; // Instantaneous gust speed (km/h)
  preset: WindPreset;
}

export interface NearbyDraftCandidate {
  id: string;
  distanceM: number;
  laneOffsetM: number;
  speedKmh?: number;
}

export interface AeroDraftResult {
  /** Fraction of aero drag reduced: 0.0 (breaking wind in front) .. 0.45 (deep peloton) */
  draftFactor: number;
  /** Number of riders inside the slipstream cone ahead */
  ridersAheadInCone: number;
  /** Human-readable riding position */
  status: 'front' | 'single_wheel' | 'peloton' | 'deep_peloton';
  /** Estimated watts saved right now compared to riding solo in front */
  wattsSaved: number;
  /** Current aerodynamic drag power (W) the rider is pushing against air */
  aeroDragW: number;
  /** Net wind wattage penalty vs calm air (+ = headwind harder, - = tailwind easier) */
  windDeltaW: number;
  /** Projected headwind component in m/s (+ = headwind/harder, - = tailwind/faster) */
  headwindMs: number;
  /** Crosswind component in m/s (+ = from right, - = from left) */
  crosswindMs: number;
  /** Equivalent grade delta (%) for hybrid smart trainer resistance feel */
  effectiveGradeDeltaPct: number;
}

export const MAX_DRAFT_FACTOR = 0.45;
export const WIND_PRESETS: Array<{ id: WindPreset; label: string; speedKmh: number }> = [
  { id: 'calm', label: 'Tenang (0 km/h)', speedKmh: 0 },
  { id: 'breeze', label: 'Sepoi (10 km/h)', speedKmh: 10 },
  { id: 'moderate', label: 'Sedang (18 km/h)', speedKmh: 18 },
  { id: 'strong', label: 'Kencang (28 km/h)', speedKmh: 28 },
];

export const DEFAULT_WIND: WindVector = {
  speedKmh: 0,
  fromDeg: 45,
  gustKmh: 0,
  preset: 'calm',
};

/**
 * Compute smoothly oscillating natural wind vector for offline rides.
 */
export function computeLocalWind(
  baseSpeedKmh: number,
  baseFromDeg: number,
  preset: WindPreset,
  elapsedSec: number,
): WindVector {
  if (baseSpeedKmh <= 0.1) {
    return { speedKmh: 0, fromDeg: baseFromDeg, gustKmh: 0, preset: 'calm' };
  }
  const gustWave = 1 + 0.15 * Math.sin(elapsedSec * 0.08) * Math.cos(elapsedSec * 0.023);
  const dirShift = 12 * Math.sin(elapsedSec * 0.031);
  return {
    speedKmh: Number(Math.max(0, baseSpeedKmh).toFixed(1)),
    fromDeg: Number(((baseFromDeg + dirShift + 360) % 360).toFixed(1)),
    gustKmh: Number(Math.max(0, baseSpeedKmh * gustWave).toFixed(1)),
    preset,
  };
}

/**
 * Project wind vector onto the rider's travel heading (compass degrees).
 * Positive headwindMs = riding INTO wind (slower & heavier).
 * Negative headwindMs = riding WITH wind / tailwind (faster & lighter).
 */
export function projectWindComponents(
  wind: WindVector,
  riderHeadingDeg = 0,
): { headwindMs: number; crosswindMs: number; relAngleDeg: number } {
  const windMs = Math.max(0, wind.gustKmh) / 3.6;
  const relAngleDeg = ((wind.fromDeg - riderHeadingDeg) % 360 + 540) % 360 - 180; // -180..+180
  const rad = (relAngleDeg * Math.PI) / 180;
  return {
    headwindMs: windMs * Math.cos(rad),
    crosswindMs: windMs * Math.sin(rad),
    relAngleDeg,
  };
}

export function getWindRelationLabel(relAngleDeg: number, speedKmh: number): {
  label: string;
  type: 'calm' | 'headwind' | 'tailwind' | 'crosswind';
} {
  if (speedKmh < 1.5) return { label: 'TENANG', type: 'calm' };
  const abs = Math.abs(relAngleDeg);
  if (abs <= 50) return { label: 'HEADWIND', type: 'headwind' };
  if (abs >= 130) return { label: 'TAILWIND', type: 'tailwind' };
  return { label: 'CROSSWIND', type: 'crosswind' };
}

/**
 * Compute peloton slipstream draft factor (0% at front .. 45% in dense pack).
 * Accounts for crosswind echelon shift so riders shelter slightly leeward during crosswinds.
 */
export function computeDraftFactor(params: {
  playerDistanceM: number;
  playerLaneM: number;
  candidates: NearbyDraftCandidate[];
  crosswindMs?: number;
  loopLengthM?: number;
}): { draftFactor: number; ridersAheadInCone: number; status: AeroDraftResult['status'] } {
  const { playerDistanceM, playerLaneM, candidates, crosswindMs = 0, loopLengthM } = params;
  // Crosswind shifts the slipstream cone slightly leeward (up to ±0.8m)
  const echelonShiftM = Math.max(-0.8, Math.min(0.8, -crosswindMs * 0.14));

  let bestSingle = 0;
  let extraSum = 0;
  let count = 0;

  for (const c of candidates) {
    let deltaM = c.distanceM - playerDistanceM;
    if (loopLengthM && loopLengthM > 200) {
      while (deltaM > loopLengthM / 2) deltaM -= loopLengthM;
      while (deltaM < -loopLengthM / 2) deltaM += loopLengthM;
    }
    // Slipstream cone spans 0.8m to 12.0m ahead
    if (deltaM < 0.8 || deltaM > 12.0) continue;

    const lateralDist = Math.abs(c.laneOffsetM - (playerLaneM + echelonShiftM));
    const maxLateral = deltaM < 3.5 ? 1.25 : 1.55;
    if (lateralDist > maxLateral) continue;

    // Closer & more centered riders shield more wind
    const distFactor = Math.max(0, 1 - (deltaM - 1.5) / 11.5);
    const latFactor = Math.max(0.35, 1 - (lateralDist / maxLateral) * 0.6);
    const riderShelter = 0.28 * distFactor * latFactor;
    if (riderShelter > bestSingle) {
      extraSum += bestSingle * 0.28;
      bestSingle = riderShelter;
    } else {
      extraSum += riderShelter * 0.28;
    }
    count++;
  }

  const raw = Math.min(MAX_DRAFT_FACTOR, bestSingle + Math.min(0.18, extraSum));
  const draftFactor = Number(raw.toFixed(3));
  let status: AeroDraftResult['status'] = 'front';
  if (draftFactor >= 0.39) status = 'deep_peloton';
  else if (draftFactor >= 0.29) status = 'peloton';
  else if (draftFactor >= 0.12) status = 'single_wheel';

  return { draftFactor, ridersAheadInCone: count, status };
}

/**
 * Compute full aerodynamic snapshot: draft %, watts saved vs pulling solo in front,
 * headwind/crosswind projections, and optional hybrid effective grade delta for smart trainers.
 */
export function evaluateAeroState(params: {
  speedKmh: number;
  cda: number;
  riderWeightKg: number;
  bikeWeightKg: number;
  headingDeg?: number;
  wind: WindVector;
  playerDistanceM: number;
  playerLaneM: number;
  candidates: NearbyDraftCandidate[];
  route?: Route | null;
  draftMultiplier?: number;
  prevDraftFactor?: number;
  dtSec?: number;
}): AeroDraftResult {
  const {
    speedKmh,
    cda,
    riderWeightKg,
    bikeWeightKg,
    headingDeg = 0,
    wind,
    playerDistanceM,
    playerLaneM,
    candidates,
    route,
    draftMultiplier = 1,
    prevDraftFactor = 0,
    dtSec = 1,
  } = params;

  const { headwindMs, crosswindMs } = projectWindComponents(wind, headingDeg);
  const rawDraft = computeDraftFactor({
    playerDistanceM,
    playerLaneM,
    candidates,
    crosswindMs,
    loopLengthM: route?.loopable ? route.totalDistanceM : undefined,
  });

  // Smooth draft transitions so stepping into/out of the peloton feels natural (tau ~0.8s)
  const alpha = Math.min(1, Math.max(0.08, dtSec / 0.8));
  const draftFactor = draftMultiplier === 0 ? 0 : Number((prevDraftFactor + (rawDraft.draftFactor * draftMultiplier - prevDraftFactor) * alpha).toFixed(3));

  const speedMs = Math.max(0, speedKmh / 3.6);
  const vRel = speedMs + headwindMs;
  const fAeroSolo = 0.5 * 1.225 * cda * vRel * Math.abs(vRel);
  const fAeroDraft = fAeroSolo * (1 - draftFactor);
  const fAeroCalmSolo = 0.5 * 1.225 * cda * speedMs * speedMs;

  const wattsSaved = Math.max(0, Math.round((fAeroSolo - fAeroDraft) * speedMs));
  const aeroDragW = Math.max(0, Math.round(fAeroDraft * speedMs));
  const windDeltaW = Math.round((fAeroSolo - fAeroCalmSolo) * speedMs);

  // Hybrid Effective Grade Assist: translate net wind/draft aero difference vs calm solo
  // into a subtle clamped grade delta (±2.5%) so trainers that ignore native windSpeed still feel real!
  const totalMass = Math.max(30, riderWeightKg + bikeWeightKg);
  const deltaAeroForceN = fAeroDraft - fAeroCalmSolo;
  const rawGradeDeltaPct = (deltaAeroForceN / (totalMass * 9.80665)) * 100;
  const effectiveGradeDeltaPct = Number(Math.max(-2.5, Math.min(2.5, rawGradeDeltaPct)).toFixed(2));

  return {
    draftFactor,
    ridersAheadInCone: rawDraft.ridersAheadInCone,
    status: draftMultiplier === 0 ? 'front' : rawDraft.status,
    wattsSaved,
    aeroDragW,
    windDeltaW,
    headwindMs: Number(headwindMs.toFixed(2)),
    crosswindMs: Number(crosswindMs.toFixed(2)),
    effectiveGradeDeltaPct,
  };
}
