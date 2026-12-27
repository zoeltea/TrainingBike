import type { FlattenedSegment, Workout, WorkoutBlock } from '../../types/cycling';
import { calculateIntensityFactor, calculateNormalizedPower, calculateTSS } from '../analytics';

/**
 * Resolve a block power value to absolute Watts given the rider's FTP.
 */
export function resolvePowerToWatts(value: number, unit: 'ftpPct' | 'watts', ftp: number): number {
  if (unit === 'watts') return Math.max(0, Math.round(value));
  return Math.max(0, Math.round(value * Math.max(50, ftp)));
}

/**
 * Resolve a block power value to FTP ratio (e.g., 0.88 = 88% FTP).
 */
export function resolvePowerToFtpRatio(value: number, unit: 'ftpPct' | 'watts', ftp: number): number {
  if (unit === 'ftpPct') return Math.max(0, value);
  return Math.max(0, value / Math.max(50, ftp));
}

/**
 * Expand high-level WorkoutBlocks (including multi-repeat Intervals) into a sequential timeline of FlattenedSegments.
 */
export function flattenWorkoutBlocks(blocks: WorkoutBlock[]): FlattenedSegment[] {
  const segments: FlattenedSegment[] = [];
  let cursorSec = 0;

  for (const block of blocks) {
    if (block.type === 'intervals') {
      const repeat = Math.max(1, Math.round(block.repeat ?? 1));
      const onDur = Math.max(5, Math.round(block.durationSec));
      const offDur = Math.max(5, Math.round(block.offDurationSec ?? 60));
      const offPower = block.offPower ?? (block.unit === 'ftpPct' ? 0.5 : 100);

      for (let r = 1; r <= repeat; r++) {
        // Work ("ON") interval
        segments.push({
          id: `${block.id}-on-${r}`,
          parentBlockId: block.id,
          index: segments.length,
          type: 'intervals',
          label: `${block.label || 'Interval'} (${r}/${repeat} Work)`,
          startSec: cursorSec,
          endSec: cursorSec + onDur,
          durationSec: onDur,
          unit: block.unit,
          powerStart: block.powerStart,
          powerEnd: block.powerStart,
          cadenceTarget: block.cadenceTarget,
          cueText: block.cueText,
          isFreeRide: false,
        });
        cursorSec += onDur;

        // Recovery ("OFF") interval
        segments.push({
          id: `${block.id}-off-${r}`,
          parentBlockId: block.id,
          index: segments.length,
          type: 'steady',
          label: `${block.label || 'Interval'} (${r}/${repeat} Rest)`,
          startSec: cursorSec,
          endSec: cursorSec + offDur,
          durationSec: offDur,
          unit: block.unit,
          powerStart: offPower,
          powerEnd: offPower,
          cadenceTarget: undefined,
          cueText: 'Recovery — atur napas dan turunkan detak jantung.',
          isFreeRide: false,
        });
        cursorSec += offDur;
      }
    } else {
      const dur = Math.max(5, Math.round(block.durationSec));
      const isRamp = block.type === 'warmup' || block.type === 'cooldown';
      const pEnd = isRamp ? (block.powerEnd ?? block.powerStart) : block.powerStart;

      segments.push({
        id: `${block.id}-seg`,
        parentBlockId: block.id,
        index: segments.length,
        type: block.type,
        label: block.label || defaultBlockLabel(block.type),
        startSec: cursorSec,
        endSec: cursorSec + dur,
        durationSec: dur,
        unit: block.unit,
        powerStart: block.powerStart,
        powerEnd: pEnd,
        cadenceTarget: block.cadenceTarget,
        cueText: block.cueText,
        isFreeRide: block.type === 'freeride',
      });
      cursorSec += dur;
    }
  }

  return segments;
}

function defaultBlockLabel(type: WorkoutBlock['type']): string {
  switch (type) {
    case 'warmup':
      return 'Warmup';
    case 'cooldown':
      return 'Cooldown';
    case 'freeride':
      return 'Free Ride';
    case 'intervals':
      return 'Intervals';
    default:
      return 'Steady State';
  }
}

export interface WorkoutPlaybackSnapshot {
  completed: boolean;
  totalDurationSec: number;
  remainingTotalSec: number;
  currentSegment: FlattenedSegment | null;
  nextSegment: FlattenedSegment | null;
  segmentElapsedSec: number;
  segmentRemainingSec: number;
  targetPowerW: number;
  targetFtpRatio: number;
  isFreeRide: boolean;
}

/**
 * Evaluate exact workout state and target power (with intensityBiasPct applied, e.g. 100 = 100%)
 * at a given workout elapsed time in seconds.
 */
export function evaluateWorkoutAtTime(
  segments: FlattenedSegment[],
  elapsedSec: number,
  ftp: number,
  intensityBiasPct = 100,
): WorkoutPlaybackSnapshot {
  const totalDurationSec = segments.length > 0 ? segments[segments.length - 1].endSec : 0;
  const biasScale = Math.max(0.5, Math.min(1.5, intensityBiasPct / 100));

  if (segments.length === 0 || elapsedSec >= totalDurationSec) {
    return {
      completed: segments.length > 0,
      totalDurationSec,
      remainingTotalSec: 0,
      currentSegment: null,
      nextSegment: null,
      segmentElapsedSec: 0,
      segmentRemainingSec: 0,
      targetPowerW: 0,
      targetFtpRatio: 0,
      isFreeRide: true,
    };
  }

  const safeElapsed = Math.max(0, elapsedSec);
  let idx = 0;
  for (let i = 0; i < segments.length; i++) {
    if (safeElapsed >= segments[i].startSec && safeElapsed < segments[i].endSec) {
      idx = i;
      break;
    }
  }

  const seg = segments[idx];
  const nextSeg = idx + 1 < segments.length ? segments[idx + 1] : null;
  const segmentElapsedSec = safeElapsed - seg.startSec;
  const segmentRemainingSec = Math.max(0, seg.endSec - safeElapsed);
  const progress = seg.durationSec > 0 ? Math.min(1, segmentElapsedSec / seg.durationSec) : 0;

  const interpolatedValue = seg.powerStart + (seg.powerEnd - seg.powerStart) * progress;
  const baseWatts = resolvePowerToWatts(interpolatedValue, seg.unit, ftp);
  const targetPowerW = seg.isFreeRide ? 0 : Math.round(baseWatts * biasScale);
  const targetFtpRatio = seg.isFreeRide ? 0 : targetPowerW / Math.max(50, ftp);

  return {
    completed: false,
    totalDurationSec,
    remainingTotalSec: Math.max(0, totalDurationSec - safeElapsed),
    currentSegment: seg,
    nextSegment: nextSeg,
    segmentElapsedSec,
    segmentRemainingSec,
    targetPowerW,
    targetFtpRatio,
    isFreeRide: seg.isFreeRide,
  };
}

export interface WorkoutEstimate {
  totalDurationSec: number;
  estimatedNP: number;
  estimatedIF: number;
  estimatedTSS: number;
  avgFtpPct: number;
}

/**
 * Estimate duration, NP, IF, and TSS for a workout based on rider FTP.
 */
export function estimateWorkoutMetrics(workout: Pick<Workout, 'blocks'>, ftp: number): WorkoutEstimate {
  const segments = flattenWorkoutBlocks(workout.blocks);
  if (segments.length === 0) {
    return { totalDurationSec: 0, estimatedNP: 0, estimatedIF: 0, estimatedTSS: 0, avgFtpPct: 0 };
  }

  const totalDurationSec = segments[segments.length - 1].endSec;
  const samples: number[] = [];
  let sumWatts = 0;

  for (const seg of segments) {
    for (let s = 0; s < seg.durationSec; s++) {
      const t = seg.durationSec > 1 ? s / (seg.durationSec - 1) : 0;
      const val = seg.powerStart + (seg.powerEnd - seg.powerStart) * t;
      const w = resolvePowerToWatts(val, seg.unit, ftp);
      samples.push(w);
      sumWatts += w;
    }
  }

  const estimatedNP = calculateNormalizedPower(samples);
  const estimatedIF = calculateIntensityFactor(estimatedNP, ftp);
  const estimatedTSS = calculateTSS(totalDurationSec, estimatedNP, ftp);
  const avgWatts = samples.length > 0 ? sumWatts / samples.length : 0;
  const avgFtpPct = Math.round((avgWatts / Math.max(50, ftp)) * 100);

  return {
    totalDurationSec,
    estimatedNP,
    estimatedIF,
    estimatedTSS,
    avgFtpPct,
  };
}

/**
 * Lightweight offline Web Audio API beep cue for interval countdowns (3-2-1-GO).
 */
let sharedAudioCtx: AudioContext | null = null;

export function playIntervalCue(kind: 'countdown' | 'transition' | 'finish'): void {
  if (typeof window === 'undefined') return;
  const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtor) return;

  try {
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtor();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }

    const now = sharedAudioCtx.currentTime;
    const osc = sharedAudioCtx.createOscillator();
    const gain = sharedAudioCtx.createGain();
    osc.connect(gain);
    gain.connect(sharedAudioCtx.destination);

    if (kind === 'countdown') {
      osc.frequency.setValueAtTime(660, now);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.start(now);
      osc.stop(now + 0.13);
    } else if (kind === 'transition') {
      osc.frequency.setValueAtTime(980, now);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      osc.start(now);
      osc.stop(now + 0.30);
    } else {
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.12);
      osc.frequency.setValueAtTime(783.99, now + 0.24);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
      osc.start(now);
      osc.stop(now + 0.58);
    }
  } catch {
    // Audio playback may be blocked prior to user gesture; safely ignore.
  }
}
