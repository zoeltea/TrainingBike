import type {
  FtpTestType,
  PlanFocus,
  PlanSession,
  PlanWeek,
  TelemetryPoint,
  TrainingPlan,
  Workout,
} from '../../types/cycling';
import { PRESET_WORKOUTS } from '../workout/presets';

export interface PlanFocusMeta {
  id: PlanFocus;
  title: string;
  subtitle: string;
  badge: string;
  expectedGainPctPerMonth: number;
  description: string;
}

export const PLAN_FOCUS_LIST: PlanFocusMeta[] = [
  {
    id: 'climbing',
    title: 'Climbing & Tanjakan (W/kg)',
    subtitle: 'Menanjak panjang & curam (RSHS–Lembang / HC Climbs)',
    badge: 'Climbing',
    expectedGainPctPerMonth: 3.5,
    description:
      'Memadukan Big-Gear Force, Climbing Over-Unders, Climbing Repeats, Hill Surges, dan Pyramid Pacing untuk menaikkan tenaga tanjakan & W/kg.',
  },
  {
    id: 'timetrial',
    title: 'Time Trial (40K TT & Aero)',
    subtitle: 'Daya konstan tinggi & pacing aerodinamis',
    badge: 'Time Trial',
    expectedGainPctPerMonth: 3.5,
    description:
      'Terinspirasi Plan #2 & #4 *The Big Book of Bicycling*: fokus 2x20m Threshold, SST Long, Aero Tempo, dan Fast Pedaling.',
  },
  {
    id: 'roadrace',
    title: 'Road Race & Criterium',
    subtitle: 'Serangan, breakaway, microbursts & sprint finish',
    badge: 'Road Race',
    expectedGainPctPerMonth: 3.2,
    description:
      'Kombinasi Rønnestad 30/15s, 40/20s Crit Surges, Speed Play Fartlek, Crisscross Over-Unders, Tabata, dan Hill Sprints.',
  },
  {
    id: 'gravel',
    title: 'Gravel & Gran Fondo',
    subtitle: 'Daya tahan jarak jauh, durability & tanjakan berkerikil',
    badge: 'Gravel / Fondo',
    expectedGainPctPerMonth: 3.0,
    description:
      'Membangun fondasi aerobik panjang (Polarized Z2), Gravel Grinder Surges, Big-Gear Tempo, dan Century Climbing Repeats.',
  },
  {
    id: 'ftp_increase',
    title: 'FTP Increase Builder',
    subtitle: 'Periodisasi Sweet Spot → Threshold → VO2 Peak',
    badge: 'FTP Boost',
    expectedGainPctPerMonth: 4.0,
    description:
      'Program khusus menaikkan angka FTP setinggi mungkin dengan progresi 3-minggu beban + 1-minggu deload & evaluasi FTP bulanan.',
  },
  {
    id: 'target_watt',
    title: 'Target Watt Goal',
    subtitle: 'Kejar target Watt spesifik (misal 260 W / 300 W)',
    badge: 'Target Watt',
    expectedGainPctPerMonth: 3.8,
    description:
      'Masukkan target Watt impianmu; sistem menghitung milestone kenaikan FTP tiap bulan dan menyusun porsi Sweet Spot, Threshold, & VO2 Max.',
  },
  {
    id: 'polarized',
    title: 'Polarized 80/20 (Anti Dead-Zone)',
    subtitle: '80% Zone 1–2 ringan + 20% Zone 4–5 tajam',
    badge: 'Polarized 80/20',
    expectedGainPctPerMonth: 3.5,
    description:
      'Menggabungkan model Dr. Stephen Seiler & Neal Henderson "16+5" (*The Big Book of Bicycling*) agar bebas plateau Zone 3.',
  },
  {
    id: 'weight_loss',
    title: 'Fat Burn & EPOC Fitness',
    subtitle: 'Pembakaran lemak optimal + peningkatan kebugaran',
    badge: 'EPOC / Lean',
    expectedGainPctPerMonth: 2.8,
    description:
      'Adaptasi Bab 18 *The Big Book of Bicycling* (Chris Carmichael & Dr. Len Kravitz): LSD Z2 + Carmichael 60m Fat-Burner + EPOC Supramaximal.',
  },
];

export const FTP_TEST_WORKOUT_ID: Record<FtpTestType, string> = {
  ramp: 'preset-ftp-ramp-test',
  ftp20: 'preset-ftp-20min-test',
  ftp8: 'preset-ftp-8min-cts',
};

const WORKOUT_LOOKUP = new Map<string, Workout>(PRESET_WORKOUTS.map((w) => [w.id, w]));

function getWorkoutName(id: string): string {
  return WORKOUT_LOOKUP.get(id)?.name ?? id;
}

/**
 * Curated phase-specific key workout pools per PlanFocus (Base -> Build -> Peak).
 */
const FOCUS_WORKOUT_POOLS: Record<
  PlanFocus,
  {
    baseKey: string[];
    buildKey: string[];
    peakKey: string[];
    endurance: string[];
    recovery: string[];
  }
> = {
  climbing: {
    baseKey: ['book-big-gear-tempo', 'preset-sweetspot-2x15', 'book-big-gear-force'],
    buildKey: ['book-climbing-over-unders', 'book-century-climbing-repeats', 'pop-climb-pyramid-lembang'],
    peakKey: ['book-hill-surges', 'pop-climb-pyramid-lembang', 'book-hill-sprints-power'],
    endurance: ['preset-endurance-z2', 'pop-polarized-long-z2'],
    recovery: ['preset-recovery-spin', 'book-cadence-pyramid'],
  },
  timetrial: {
    baseKey: ['preset-sweetspot-2x15', 'pop-tt-aero-tempo-cruise', 'book-fast-pedaling-drills'],
    buildKey: ['pop-sst-long-3x15', 'book-40k-tt-2x20', 'preset-threshold-3x8'],
    peakKey: ['book-40k-tt-2x20', 'pop-crisscross-threshold', 'pop-the-gorby'],
    endurance: ['preset-endurance-z2', 'preset-tempo-cadence'],
    recovery: ['preset-recovery-spin', 'book-cadence-pyramid'],
  },
  roadrace: {
    baseKey: ['preset-sweetspot-2x15', 'book-fast-pedaling-drills', 'book-midday-stress-buster'],
    buildKey: ['pop-40-20-crit-surges', 'pop-crisscross-threshold', 'book-speed-play-fartlek'],
    peakKey: ['pop-ronnestad-30-15', 'pop-tabata-20-10', 'book-hill-sprints-power'],
    endurance: ['preset-endurance-z2', 'pop-gravel-grinder-surges'],
    recovery: ['preset-recovery-spin', 'book-cadence-pyramid'],
  },
  gravel: {
    baseKey: ['book-big-gear-tempo', 'preset-sweetspot-2x15', 'pop-polarized-long-z2'],
    buildKey: ['pop-gravel-grinder-surges', 'book-century-climbing-repeats', 'pop-sst-long-3x15'],
    peakKey: ['pop-gravel-grinder-surges', 'book-climbing-over-unders', 'book-hill-surges'],
    endurance: ['pop-polarized-long-z2', 'preset-endurance-z2'],
    recovery: ['preset-recovery-spin', 'book-cadence-pyramid'],
  },
  ftp_increase: {
    baseKey: ['preset-sweetspot-2x15', 'book-big-gear-tempo', 'pop-sst-long-3x15'],
    buildKey: ['preset-threshold-3x8', 'pop-crisscross-threshold', 'book-40k-tt-2x20'],
    peakKey: ['pop-ronnestad-30-15', 'pop-the-gorby', 'preset-vo2max-5x3'],
    endurance: ['preset-endurance-z2', 'pop-polarized-long-z2'],
    recovery: ['preset-recovery-spin', 'book-fast-pedaling-drills'],
  },
  target_watt: {
    baseKey: ['preset-sweetspot-2x15', 'pop-sst-long-3x15', 'book-big-gear-force'],
    buildKey: ['book-40k-tt-2x20', 'pop-crisscross-threshold', 'book-climbing-over-unders'],
    peakKey: ['pop-ronnestad-30-15', 'pop-the-gorby', 'preset-vo2max-5x3'],
    endurance: ['preset-endurance-z2', 'pop-polarized-long-z2'],
    recovery: ['preset-recovery-spin', 'book-cadence-pyramid'],
  },
  polarized: {
    baseKey: ['book-dead-zone-16-5-z5', 'preset-vo2max-5x3', 'book-fast-pedaling-drills'],
    buildKey: ['pop-ronnestad-30-15', 'book-dead-zone-16-5-z5', 'pop-the-gorby'],
    peakKey: ['pop-ronnestad-30-15', 'pop-40-20-crit-surges', 'pop-the-gorby'],
    endurance: ['pop-polarized-long-z2', 'preset-endurance-z2'],
    recovery: ['preset-recovery-spin', 'preset-endurance-z2'],
  },
  weight_loss: {
    baseKey: ['book-carmichael-weightloss-60', 'preset-tempo-cadence', 'book-midday-stress-buster'],
    buildKey: ['book-carmichael-weightloss-60', 'book-epoc-supramaximal', 'preset-sweetspot-2x15'],
    peakKey: ['book-epoc-supramaximal', 'pop-ronnestad-30-15', 'book-carmichael-weightloss-60'],
    endurance: ['pop-polarized-long-z2', 'preset-endurance-z2'],
    recovery: ['preset-recovery-spin', 'book-cadence-pyramid'],
  },
};

// Recommended day-of-week templates (1=Mon .. 7=Sun)
const DAY_SLOTS_BY_FREQ: Record<number, number[]> = {
  3: [2, 4, 6], // Tue, Thu, Sat
  4: [2, 4, 6, 7], // Tue, Thu, Sat, Sun
  5: [2, 3, 4, 6, 7], // Tue, Wed, Thu, Sat, Sun
  6: [2, 3, 4, 5, 6, 7], // Tue..Sun (Mon rest)
};

function addDaysIso(startIso: string, daysToAdd: number): string {
  const base = new Date(`${startIso}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + daysToAdd);
  return base.toISOString().slice(0, 10);
}

export interface GeneratePlanInput {
  name?: string;
  focus: PlanFocus;
  durationMonths: number; // 1..6
  daysPerWeek: number; // 3..6
  ftpTestType: FtpTestType;
  startDateIso: string; // YYYY-MM-DD
  currentFtpW: number;
  targetFtpW?: number;
}

/**
 * Generate a full periodized Training Plan (1 to 6 months, 4 to 24 weeks)
 * using 3-week progressive overload + 1-week Recovery & Mandatory Monthly FTP Test.
 */
export function generateTrainingPlan(input: GeneratePlanInput): TrainingPlan {
  const durationMonths = Math.max(1, Math.min(6, Math.round(input.durationMonths)));
  const daysPerWeek = Math.max(3, Math.min(6, Math.round(input.daysPerWeek)));
  const totalWeeks = durationMonths * 4;
  const startFtpW = Math.max(60, Math.round(input.currentFtpW));

  const focusMeta = PLAN_FOCUS_LIST.find((f) => f.id === input.focus) ?? PLAN_FOCUS_LIST[0];
  const defaultGainFactor = 1 + (focusMeta.expectedGainPctPerMonth / 100) * durationMonths;
  const targetFtpW = Math.max(
    startFtpW + 5,
    Math.round(input.targetFtpW ?? startFtpW * defaultGainFactor),
  );

  const pool = FOCUS_WORKOUT_POOLS[input.focus];
  const daySlots = DAY_SLOTS_BY_FREQ[daysPerWeek] ?? DAY_SLOTS_BY_FREQ[4];
  const testWorkoutId = FTP_TEST_WORKOUT_ID[input.ftpTestType];
  const planId = `plan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  const weeks: PlanWeek[] = [];

  for (let w = 1; w <= totalWeeks; w++) {
    const monthNumber = Math.ceil(w / 4);
    const weekInMonth = ((w - 1) % 4) + 1; // 1, 2, 3 = build load; 4 = recovery + monthly FTP test
    const isRecoveryWeek = weekInMonth === 4;

    // Macro phase progression across months
    let phase: PlanWeek['phase'];
    if (isRecoveryWeek) {
      phase = 'Recovery & FTP Test';
    } else if (durationMonths === 1) {
      phase = weekInMonth === 1 ? 'Base' : weekInMonth === 2 ? 'Build' : 'Peak';
    } else {
      const progressRatio = monthNumber / durationMonths;
      phase = progressRatio <= 0.45 ? 'Base' : progressRatio <= 0.8 ? 'Build' : 'Peak';
    }

    const keyPool =
      phase === 'Base'
        ? pool.baseKey
        : phase === 'Build'
          ? pool.buildKey
          : pool.peakKey;

    const targetFtpMilestoneW = Math.round(
      startFtpW + ((targetFtpW - startFtpW) * monthNumber) / durationMonths,
    );

    const sessions: PlanSession[] = [];

    daySlots.forEach((dow, slotIdx) => {
      const dayOffset = (w - 1) * 7 + (dow - 1);
      const scheduledDateIso = addDaysIso(input.startDateIso, dayOffset);

      let workoutId: string;
      let role: PlanSession['role'];
      let notes: string;

      if (isRecoveryWeek) {
        // Week 4 of EVERY month: deload rides + Monthly FTP Evaluation on the final/second-last day!
        const testSlotIdx = daySlots.length >= 4 ? daySlots.length - 2 : daySlots.length - 1;
        if (slotIdx === testSlotIdx) {
          workoutId = testWorkoutId;
          role = 'ftp_test';
          notes = `Evaluasi FTP Bulan ${monthNumber} (Target Milestone: ~${targetFtpMilestoneW} W). Hasil tes akan memperbarui zona latihan bulan berikutnya!`;
        } else if (slotIdx === 0) {
          workoutId = pool.recovery[0];
          role = 'recovery';
          notes = 'Deload ringan untuk menyegarkan kaki sebelum Tes FTP bulanan.';
        } else if (slotIdx < testSlotIdx) {
          workoutId = 'book-fast-pedaling-drills';
          role = 'recovery';
          notes = 'Opener ringan menjaga kaki tetap responsif tanpa kelelahan.';
        } else {
          workoutId = pool.endurance[0];
          role = 'endurance';
          notes = 'Spinning santai Zone 2 setelah Tes FTP.';
        }
      } else {
        // Normal Overload Week (Weeks 1, 2, 3 of each month)
        if (slotIdx === 0) {
          // Primary Key Session #1 (Tuesday)
          workoutId = keyPool[(w + 0) % keyPool.length];
          role = 'key';
          notes =
            weekInMonth === 3
              ? `Minggu Peak Bulan ${monthNumber}: sesi kunci intensitas utama.`
              : `Sesi kunci #1 fokus ${focusMeta.badge} (Fase ${phase}).`;
        } else if (slotIdx === 1 && daysPerWeek >= 5) {
          // Mid-week Active Recovery / Cadence Drill (Wednesday)
          workoutId = pool.recovery[w % pool.recovery.length];
          role = 'recovery';
          notes = 'Pemulihan aktif & efisiensi putaran kaki.';
        } else if (
          (daysPerWeek <= 4 && slotIdx === 1) ||
          (daysPerWeek >= 5 && slotIdx === 2)
        ) {
          // Primary Key Session #2 (Thursday)
          workoutId = keyPool[(w + 1) % keyPool.length];
          role = 'key';
          notes = `Sesi kunci #2 fokus ${focusMeta.badge} (Fase ${phase}).`;
        } else if (slotIdx === daySlots.length - 1 && daysPerWeek >= 4) {
          // Sunday Recovery / Endurance flush
          workoutId = daysPerWeek >= 5 ? pool.recovery[0] : pool.endurance[0];
          role = daysPerWeek >= 5 ? 'recovery' : 'endurance';
          notes = 'Sesi akhir pekan santai untuk konsolidasi adaptasi.';
        } else if (daysPerWeek === 6 && slotIdx === 3) {
          workoutId = pool.recovery[1] ?? pool.recovery[0];
          role = 'recovery';
          notes = 'Recovery ringan sebelum sesi panjang akhir pekan.';
        } else {
          // Weekend Endurance / Discipline Long Session (Saturday)
          workoutId =
            weekInMonth === 3 && input.focus !== 'polarized'
              ? keyPool[(w + 2) % keyPool.length]
              : pool.endurance[w % pool.endurance.length];
          role = 'endurance';
          notes = 'Volume aerobik & ketahanan otot (*durability*).';
        }
      }

      sessions.push({
        id: `${planId}-w${w}-d${dow}`,
        weekNumber: w,
        monthNumber,
        dayOfWeek: dow,
        scheduledDateIso,
        workoutId,
        workoutName: getWorkoutName(workoutId),
        role,
        notes,
        completed: false,
      });
    });

    weeks.push({
      weekNumber: w,
      monthNumber,
      phase,
      isRecoveryWeek,
      targetFtpMilestoneW,
      sessions,
    });
  }

  const now = Date.now();
  return {
    id: planId,
    name:
      input.name?.trim() ||
      `${focusMeta.title} (${durationMonths} Bulan${input.focus === 'target_watt' ? ` → ${targetFtpW}W` : ''})`,
    focus: input.focus,
    durationMonths,
    daysPerWeek,
    ftpTestType: input.ftpTestType,
    startDateIso: input.startDateIso,
    startFtpW,
    targetFtpW,
    currentFtpW: startFtpW,
    isActive: true,
    weeks,
    ftpHistory: [
      {
        monthNumber: 0,
        dateIso: input.startDateIso,
        ftpW: startFtpW,
        testType: 'baseline',
        note: 'FTP Awal Program',
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Compute best rolling average power over a given window (in seconds) from 1 Hz telemetry.
 */
export function computeBestRollingPower(points: TelemetryPoint[], windowSec: number): number {
  if (points.length === 0) return 0;
  const w = Math.min(points.length, Math.max(1, windowSec));
  let sum = 0;
  let best = 0;
  for (let i = 0; i < points.length; i++) {
    sum += Math.max(0, points[i].powerW);
    if (i >= w) sum -= Math.max(0, points[i - w].powerW);
    if (i >= w - 1) {
      const avg = sum / w;
      if (avg > best) best = avg;
    }
  }
  return Math.round(best);
}

/**
 * Automatically estimate new FTP (Watts) from a completed FTP Test activity!
 * - Ramp Test: 75% of best 1-minute average power
 * - 20-Min Test: 95% of best 20-minute average power
 * - 8-Min CTS Test: 90% of best 8-minute average power
 */
export function estimateFtpFromTestActivity(
  points: TelemetryPoint[],
  testType: FtpTestType,
): number {
  if (points.length < 30) return 0;
  if (testType === 'ramp') {
    const best1m = computeBestRollingPower(points, 60);
    return Math.round(best1m * 0.75);
  }
  if (testType === 'ftp20') {
    const best20m = computeBestRollingPower(points, Math.min(1200, points.length));
    return Math.round(best20m * 0.95);
  }
  const best8m = computeBestRollingPower(points, Math.min(480, points.length));
  return Math.round(best8m * 0.90);
}

export function getPlanCompletionStats(plan: TrainingPlan): {
  completedCount: number;
  totalCount: number;
  completionPct: number;
  nextSession: PlanSession | null;
} {
  let completedCount = 0;
  let totalCount = 0;
  let nextSession: PlanSession | null = null;

  for (const w of plan.weeks) {
    for (const s of w.sessions) {
      totalCount++;
      if (s.completed) {
        completedCount++;
      } else if (!nextSession) {
        nextSession = s;
      }
    }
  }

  return {
    completedCount,
    totalCount,
    completionPct: totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0,
    nextSession,
  };
}
