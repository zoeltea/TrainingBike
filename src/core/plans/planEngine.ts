import type {
  FtpTestType,
  PlanFocus,
  PlanLevel,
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
    title: 'Climbing & Tanjakan (Tabel Buku Hal. 170)',
    subtitle: 'Tabel 12-Minggu "How to Crush Climbs" (Emily Furia hal. 169–170)',
    badge: 'Climbing • p.170',
    expectedGainPctPerMonth: 3.5,
    description:
      'Mengikuti langsung tabel 12-minggu "How to Crush Climbs" di The Big Book of Bicycling hal. 169–170 (Climb Repeats 70–85 RPM, Tempo 70–75 RPM + MT Intervals 50–60 RPM, Steady State Climb 85–95 RPM) — tersedia versi Beginner & Advanced + Tes FTP bulanan di Minggu ke-4/8/12!',
  },
  {
    id: 'timetrial',
    title: 'Time Trial (40K TT & Aero)',
    subtitle: 'Terinspirasi Tabel 40K TT hal. 167 & Plan #4 hal. 179',
    badge: 'Time Trial • p.167',
    expectedGainPctPerMonth: 3.5,
    description:
      'Menggabungkan struktur 40K Time Trial hal. 167 & Plan #4 hal. 179 (LT Intervals, Power Intervals, VO2, 2x20m Threshold, & Aero Tempo).',
  },
  {
    id: 'roadrace',
    title: 'Road Race & Win a Sprint',
    subtitle: 'Terinspirasi Tabel Win a Sprint hal. 178 & Crit Surges',
    badge: 'Road Race • p.178',
    expectedGainPctPerMonth: 3.2,
    description:
      'Kombinasi tabel Win a Sprint hal. 178 (Power Intervals, VO2, Flat/High-Speed Sprints), Rønnestad 30/15s, 40/20s Crit Surges, dan Speed Play Fartlek.',
  },
  {
    id: 'gravel',
    title: 'Gravel, Dirt & Gran Fondo',
    subtitle: 'Terinspirasi Tabel Redline Dirt hal. 174 & Century hal. 232',
    badge: 'Gravel • p.174',
    expectedGainPctPerMonth: 3.0,
    description:
      'Membangun fondasi aerobik panjang (Polarized Z2), Climb Repeats, Hill Accelerations, Gravel Grinder Surges, dan Hill Sprints.',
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
      'Menggabungkan model Dr. Stephen Seiler & Neal Henderson "16+5" (The Big Book of Bicycling hal. 182–184) agar bebas plateau Zone 3.',
  },
  {
    id: 'weight_loss',
    title: 'Fat Burn & EPOC Fitness',
    subtitle: 'Pembakaran lemak optimal + peningkatan kebugaran',
    badge: 'EPOC / Lean',
    expectedGainPctPerMonth: 2.8,
    description:
      'Adaptasi Bab 18 The Big Book of Bicycling (Chris Carmichael hal. 167–168 & Dr. Len Kravitz hal. 165): LSD Z2 + 60m Fat-Burner + EPOC Supramaximal.',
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
 * Exact 12-week Climbing Plan table transcribed directly from
 * "The Big Book of Bicycling" (Emily Furia) pages 169–170:
 * "HOW TO ... CRUSH CLIMBS — HERE IS THE FASTEST WAY TO THE TOP OF THE MOUNTAIN"
 *
 * Legend (p. 169):
 * - Beginner (7–10 hrs/wk) = BLACK text (Mon & Fri Rest Days)
 * - Advanced (11–15 hrs/wk) = WHITE variations (Mon 1h Recovery Ride, Fri 1–1.5h Recovery Ride)
 * - RECOVERY RIDE: easy pace, light gear, 75–85 RPM
 * - CLIMB REPEATS: steady climb 78–83% MHR (~90–93% FTP), 70–85 RPM
 * - TEMPO: 80% MHR (~82% FTP), moderately hard gear, 70–75 RPM
 * - MT INTERVALS: gradual hill, big gear, low cadence 50–60 RPM, low HR (Muscle Tension strength)
 * - STEADY STATE: lactate threshold (85% + 3 bpm MHR / ~96–98% FTP), 85–95 RPM
 */
interface BookP170DayPrescription {
  workoutId: string;
  role: PlanSession['role'];
  beginnerText: string;
  advancedText: string;
  advancedWorkoutId?: string;
}

type BookP170WeekRow = {
  week: number; // 1..12
  phase: PlanWeek['phase'];
  isRecovery: boolean;
  days: Record<number, BookP170DayPrescription>; // 1=Mon .. 7=Sun
};

export const BOOK_P170_CLIMBING_WEEKS: BookP170WeekRow[] = [
  {
    week: 1,
    phase: 'Base',
    isRecovery: false,
    days: {
      1: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day (Pemula) • Opsional Recovery Spin ringan', advancedText: 'Hal. 170 W1 Sen (Adv): 1 jam Recovery Ride (75–85 RPM)' },
      2: { workoutId: 'book-p170-climb-repeats-2x8', role: 'key', beginnerText: 'Hal. 170 W1 Sel (Beg): 1j 15m dgn 2x8m Climb Repeats (70–85 RPM, rest 8m)', advancedText: 'Hal. 170 W1 Sel (Adv): 1j 45m dgn 3x8m Climb Repeats (70–85 RPM, rest 6m)' },
      3: { workoutId: 'preset-endurance-z2', role: 'endurance', beginnerText: 'Hal. 170 W1 Rab (Beg): 1 jam Conversational Z2', advancedText: 'Hal. 170 W1 Rab (Adv): 2j 15m dgn 2x20m Tempo (70–75 RPM, rest 10m)', advancedWorkoutId: 'book-p170-climbing-tempo' },
      4: { workoutId: 'book-p170-tempo-mt-w1', role: 'key', beginnerText: 'Hal. 170 W1 Kam (Beg): 1j 15m dgn 2x10m Tempo (rest 10m) + 3x5m MT Intervals @ 50–60 RPM (rest 3m)', advancedText: 'Hal. 170 W1 Kam (Adv): 1j 30m dgn 2x10m Tempo (rest 10m) + 3x5m MT Intervals @ 50–60 RPM (rest 3m)' },
      5: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day (Pemula) • Opsional Recovery Spin ringan', advancedText: 'Hal. 170 W1 Jum (Adv): 1j–1j 30m Recovery Ride (75–85 RPM)' },
      6: { workoutId: 'book-p170-steady-state-3x10', role: 'key', beginnerText: 'Hal. 170 W1 Sab (Beg): 1j 45m dgn 3x8m Steady State on a climb (85–95 RPM, rest 8m)', advancedText: 'Hal. 170 W1 Sab (Adv): 2j 30m dgn 3x8m Steady State on a climb (85–95 RPM, rest 8m)' },
      7: { workoutId: 'pop-polarized-long-z2', role: 'endurance', beginnerText: 'Hal. 170 W1 Min (Beg): 1j 45m Conversational Endurance Z2', advancedText: 'Hal. 170 W1 Min (Adv): 2–3 jam Conversational Endurance Z2' },
    },
  },
  {
    week: 2,
    phase: 'Base',
    isRecovery: false,
    days: {
      1: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day (Pemula)', advancedText: 'Hal. 170 W2 Sen (Adv): 1 jam Recovery Ride (75–85 RPM)' },
      2: { workoutId: 'book-p170-climb-repeats-2x8', role: 'key', beginnerText: 'Hal. 170 W2 Sel (Beg): 1j 30m dgn 3x8m Climb Repeats (70–85 RPM, rest 8m)', advancedText: 'Hal. 170 W2 Sel (Adv): 1j 45m dgn 3x10m Climb Repeats (70–85 RPM, rest 8m)', advancedWorkoutId: 'book-p170-climb-repeats-3x10' },
      3: { workoutId: 'preset-endurance-z2', role: 'endurance', beginnerText: 'Hal. 170 W2 Rab (Beg): 1 jam Conversational Z2', advancedText: 'Hal. 170 W2 Rab (Adv): 2j 15m dgn 2x27m Tempo (70–75 RPM, rest 8m)', advancedWorkoutId: 'book-p170-climbing-tempo' },
      4: { workoutId: 'book-p170-tempo-mt-w1', role: 'key', beginnerText: 'Hal. 170 W2 Kam: 1j 30m dgn 2x10m Tempo (rest 5m) + 4x4m MT Intervals @ 50–60 RPM (rest 2m)', advancedText: 'Hal. 170 W2 Kam: 1j 30m dgn 2x10m Tempo (rest 5m) + 4x4m MT Intervals @ 50–60 RPM (rest 2m)' },
      5: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day (Pemula)', advancedText: 'Hal. 170 W2 Jum (Adv): 1j–1j 30m Recovery Ride (75–85 RPM)' },
      6: { workoutId: 'book-p170-steady-state-3x10', role: 'key', beginnerText: 'Hal. 170 W2 Sab (Beg): 2 jam dgn 3x10m Steady State on a climb (85–95 RPM, rest 8m)', advancedText: 'Hal. 170 W2 Sab (Adv): 2j 45m dgn 3x10m Steady State on a climb (85–95 RPM, rest 8m)' },
      7: { workoutId: 'pop-polarized-long-z2', role: 'endurance', beginnerText: 'Hal. 170 W2 Min (Beg): 2 jam Conversational Endurance Z2', advancedText: 'Hal. 170 W2 Min (Adv): 2j 30m–3j 30m Conversational Endurance Z2' },
    },
  },
  {
    week: 3,
    phase: 'Base',
    isRecovery: false,
    days: {
      1: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day (Pemula)', advancedText: 'Hal. 170 W3 Sen (Adv): 1 jam Recovery Ride (75–85 RPM)' },
      2: { workoutId: 'book-p170-steady-state-3x10', role: 'key', beginnerText: 'Hal. 170 W3 Sel (Beg): 1j 45m dgn 3x10m Steady State (85–95 RPM, rest 10m)', advancedText: 'Hal. 170 W3 Sel (Adv): 2 jam dgn 3x12m Steady State (85–95 RPM, rest 8m)' },
      3: { workoutId: 'preset-endurance-z2', role: 'endurance', beginnerText: 'Hal. 170 W3 Rab (Beg): 45m Conversational Z2', advancedText: 'Hal. 170 W3 Rab (Adv): 2j 30m dgn 2x30m Tempo (70–75 RPM, rest 10m)', advancedWorkoutId: 'book-p170-climbing-tempo' },
      4: { workoutId: 'book-p170-tempo-mt-w1', role: 'key', beginnerText: 'Hal. 170 W3 Kam (Beg): 1j 45m dgn 2x15m Tempo (rest 8m) + 3x5m MT Intervals @ 50–60 RPM (rest 3m)', advancedText: 'Hal. 170 W3 Kam (Adv): 1j 30m dgn 2x15m Tempo (rest 8m) + 3x5m MT Intervals @ 50–60 RPM (rest 3m)' },
      5: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day (Pemula)', advancedText: 'Hal. 170 W3 Jum (Adv): 1j–1j 30m Recovery Ride (75–85 RPM)' },
      6: { workoutId: 'book-p170-steady-state-3x10', role: 'key', beginnerText: 'Hal. 170 W3 Sab (Beg): 2j 15m dgn 3x12m Steady State on a climb (85–95 RPM, rest 8m)', advancedText: 'Hal. 170 W3 Sab (Adv): 2j 45m dgn 3x12m Steady State on a climb (85–95 RPM, rest 8m)' },
      7: { workoutId: 'book-p170-climbing-tempo', role: 'endurance', beginnerText: 'Hal. 170 W3 Min (Beg): 2j 15m dgn 2x25m Tempo (70–75 RPM, rest 8m)', advancedText: 'Hal. 170 W3 Min (Adv): 3 jam dgn 2x25m Tempo (70–75 RPM, rest 8m)' },
    },
  },
  {
    week: 4,
    phase: 'Recovery & FTP Test',
    isRecovery: true,
    days: {
      1: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day', advancedText: 'Hal. 170 W4 Sen (Adv): 1 jam Recovery Ride' },
      2: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Hal. 170 W4 Sel (Deload): 45m santai (Adv: 1 jam)', advancedText: 'Hal. 170 W4 Sel (Deload Adv): 1 jam santai' },
      3: { workoutId: 'preset-endurance-z2', role: 'recovery', beginnerText: 'Hal. 170 W4 Rab (Deload): 1 jam ringan (Adv: 1j 30m)', advancedText: 'Hal. 170 W4 Rab (Deload Adv): 1j 30m ringan' },
      4: { workoutId: 'book-fast-pedaling-drills', role: 'recovery', beginnerText: 'Hal. 170 W4 Kam (Deload): 1j 15m ringan / opener sebelum Tes FTP', advancedText: 'Hal. 170 W4 Kam (Deload Adv): 1j 30m ringan / opener sebelum Tes FTP' },
      5: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day', advancedText: 'Hal. 170 W4 Jum (Adv): 1 jam Recovery Ride' },
      6: { workoutId: 'preset-ftp-ramp-test', role: 'ftp_test', beginnerText: 'Evaluasi Tes FTP Bulan 1 (Hal. 170 W4 Sab Recovery Week) — update otomatis zona latihan Bulan 2!', advancedText: 'Evaluasi Tes FTP Bulan 1 (Hal. 170 W4 Sab Recovery Week) — update otomatis zona latihan Bulan 2!' },
      7: { workoutId: 'preset-endurance-z2', role: 'endurance', beginnerText: 'Hal. 170 W4 Min: 2 jam santai Z2 (Adv: 2–3 jam)', advancedText: 'Hal. 170 W4 Min (Adv): 2–3 jam santai Z2' },
    },
  },
  {
    week: 5,
    phase: 'Build',
    isRecovery: false,
    days: {
      1: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day', advancedText: 'Hal. 170 W5 Sen (Adv): 1 jam Recovery Ride (75–85 RPM)' },
      2: { workoutId: 'book-p170-climb-repeats-3x10', role: 'key', beginnerText: 'Hal. 170 W5 Sel (Beg): 1j 15m dgn 2x10m Climb Repeats (70–85 RPM, rest 8m)', advancedText: 'Hal. 170 W5 Sel (Adv): 1j 45m dgn 3x10m Climb Repeats (70–85 RPM, rest 6m)' },
      3: { workoutId: 'preset-endurance-z2', role: 'endurance', beginnerText: 'Hal. 170 W5 Rab (Beg): 1 jam Conversational Z2', advancedText: 'Hal. 170 W5 Rab (Adv): 2j 30m dgn 2x30m Tempo (70–75 RPM, rest 10m)', advancedWorkoutId: 'book-p170-climbing-tempo' },
      4: { workoutId: 'book-p170-tempo-mt-w5', role: 'key', beginnerText: 'Hal. 170 W5 Kam (Beg): 1j 15m dgn 2x15m Tempo (rest 10m) + 4x4m MT Intervals @ 50–60 RPM (rest 3m)', advancedText: 'Hal. 170 W5 Kam (Adv): 1j 30m dgn 2x15m Tempo (rest 10m) + 4x4m MT Intervals @ 50–60 RPM (rest 3m)' },
      5: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day', advancedText: 'Hal. 170 W5 Jum (Adv): 1j–1j 30m Recovery Ride (75–85 RPM)' },
      6: { workoutId: 'book-p170-steady-state-3x10', role: 'key', beginnerText: 'Hal. 170 W5 Sab (Beg): 2j 15m dgn 3x12m Steady State on a climb (85–95 RPM, rest 10m)', advancedText: 'Hal. 170 W5 Sab (Adv): 2j 45m dgn 3x12m Steady State on a climb (85–95 RPM, rest 10m)' },
      7: { workoutId: 'book-p170-climbing-tempo', role: 'endurance', beginnerText: 'Hal. 170 W5 Min (Beg): 2 jam dgn 30m Tempo (70–75 RPM)', advancedText: 'Hal. 170 W5 Min (Adv): 3 jam dgn 30m Tempo (70–75 RPM)' },
    },
  },
  {
    week: 6,
    phase: 'Build',
    isRecovery: false,
    days: {
      1: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day', advancedText: 'Hal. 170 W6 Sen (Adv): 1 jam Recovery Ride (75–85 RPM)' },
      2: { workoutId: 'book-p170-climb-repeats-3x10', role: 'key', beginnerText: 'Hal. 170 W6 Sel (Beg): 1j 30m dgn 3x10m Climb Repeats (70–85 RPM, rest 10m)', advancedText: 'Hal. 170 W6 Sel (Adv): 1j 45m dgn 3x12m Climb Repeats (70–85 RPM, rest 8m)' },
      3: { workoutId: 'preset-endurance-z2', role: 'endurance', beginnerText: 'Hal. 170 W6 Rab (Beg): 1 jam Conversational Z2', advancedText: 'Hal. 170 W6 Rab (Adv): 2j 30m dgn 2x35m Tempo (70–75 RPM, rest 10m)', advancedWorkoutId: 'book-p170-climbing-tempo' },
      4: { workoutId: 'book-p170-tempo-mt-w5', role: 'key', beginnerText: 'Hal. 170 W6 Kam: 1j 45m dgn 3x10m Tempo (rest 5m) + 4x5m MT Intervals @ 50–60 RPM (rest 3m)', advancedText: 'Hal. 170 W6 Kam: 1j 45m dgn 3x10m Tempo (rest 5m) + 4x5m MT Intervals @ 50–60 RPM (rest 3m)' },
      5: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day', advancedText: 'Hal. 170 W6 Jum (Adv): 1j–1j 30m Recovery Ride (75–85 RPM)' },
      6: { workoutId: 'book-p170-steady-state-2x20', role: 'key', beginnerText: 'Hal. 170 W6 Sab (Beg): 2j 30m dgn 3x14m Steady State (85–95 RPM, rest 8m)', advancedText: 'Hal. 170 W6 Sab (Adv): 2j 45m dgn 3x16m Steady State on a climb (85–95 RPM, rest 6m)' },
      7: { workoutId: 'book-p170-climbing-tempo', role: 'endurance', beginnerText: 'Hal. 170 W6 Min (Beg): 2j 15m dgn 2x20m Tempo (70–75 RPM, rest 5m)', advancedText: 'Hal. 170 W6 Min (Adv): 3j 30m dgn 2x20m Tempo (70–75 RPM, rest 5m)' },
    },
  },
  {
    week: 7,
    phase: 'Build',
    isRecovery: false,
    days: {
      1: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day', advancedText: 'Hal. 170 W7 Sen (Adv): 1 jam Recovery Ride (75–85 RPM)' },
      2: { workoutId: 'book-p170-steady-state-2x20', role: 'key', beginnerText: 'Hal. 170 W7 Sel (Beg): 1j 45m dgn 2x20m Steady State on a climb (85–95 RPM, rest 6m)', advancedText: 'Hal. 170 W7 Sel (Adv): 2 jam dgn 2x20m Steady State on a climb (85–95 RPM, rest 6m)' },
      3: { workoutId: 'preset-endurance-z2', role: 'endurance', beginnerText: 'Hal. 170 W7 Rab (Beg): 45m Conversational Z2', advancedText: 'Hal. 170 W7 Rab (Adv): 2j 30m dgn 2x40m Tempo (70–75 RPM, rest 10m)', advancedWorkoutId: 'book-p170-climbing-tempo' },
      4: { workoutId: 'book-p170-tempo-mt-w5', role: 'key', beginnerText: 'Hal. 170 W7 Kam (Beg): 1j 45m dgn 2x15m Tempo (rest 5m) + 5x4m MT Intervals @ 50–60 RPM (rest 4m)', advancedText: 'Hal. 170 W7 Kam (Adv): 1j 30m dgn 2x15m Tempo (rest 5m) + 5x4m MT Intervals @ 50–60 RPM (rest 4m)' },
      5: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day', advancedText: 'Hal. 170 W7 Jum (Adv): 1j–1j 30m Recovery Ride (75–85 RPM)' },
      6: { workoutId: 'book-p170-steady-state-2x20', role: 'key', beginnerText: 'Hal. 170 W7 Sab (Beg): 2j 45m dgn 2x20m Steady State on a climb (85–95 RPM, rest 8m)', advancedText: 'Hal. 170 W7 Sab (Adv): 3 jam dgn 2x20m Steady State on a climb (85–95 RPM, rest 8m)' },
      7: { workoutId: 'book-p170-climbing-tempo', role: 'endurance', beginnerText: 'Hal. 170 W7 Min (Beg): 2j 45m dgn 2x30m Tempo (70–75 RPM, rest 5m)', advancedText: 'Hal. 170 W7 Min (Adv): 3j 30m dgn 2x30m Tempo (70–75 RPM, rest 5m)' },
    },
  },
  {
    week: 8,
    phase: 'Recovery & FTP Test',
    isRecovery: true,
    days: {
      1: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day', advancedText: 'Hal. 170 W8 Sen (Adv): 1 jam Recovery Ride' },
      2: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Hal. 170 W8 Sel (Deload): 1 jam santai', advancedText: 'Hal. 170 W8 Sel (Deload Adv): 1 jam santai' },
      3: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Hal. 170 W8 Rab: Rest (Beg) / 1j 30m ringan (Adv)', advancedText: 'Hal. 170 W8 Rab (Adv): 1j 30m santai Z2' },
      4: { workoutId: 'book-p170-tempo-mt-w5', role: 'recovery', beginnerText: 'Hal. 170 W8 Kam: 1j 30m dgn 2x15m Tempo (rest 5m) + 4x3m MT Intervals @ 50–60 RPM (rest 3m)', advancedText: 'Hal. 170 W8 Kam (Adv): 1j 30m dgn 2x15m Tempo (rest 5m) + 4x3m MT Intervals @ 50–60 RPM (rest 3m)' },
      5: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day', advancedText: 'Hal. 170 W8 Jum (Adv): 1 jam Recovery Ride' },
      6: { workoutId: 'preset-ftp-ramp-test', role: 'ftp_test', beginnerText: 'Evaluasi Tes FTP Bulan 2 (Hal. 170 W8 Sab Recovery Week) — naikkan target watt untuk Fase Peak Bulan 3!', advancedText: 'Evaluasi Tes FTP Bulan 2 (Hal. 170 W8 Sab Recovery Week) — naikkan target watt untuk Fase Peak Bulan 3!' },
      7: { workoutId: 'preset-endurance-z2', role: 'endurance', beginnerText: 'Hal. 170 W8 Min: 2j 30m Endurance santai Z2', advancedText: 'Hal. 170 W8 Min: 2j 30m Endurance santai Z2' },
    },
  },
  {
    week: 9,
    phase: 'Peak',
    isRecovery: false,
    days: {
      1: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day', advancedText: 'Hal. 170 W9 Sen (Adv): 1 jam Recovery Ride (75–85 RPM)' },
      2: { workoutId: 'book-p170-climb-repeats-2x8', role: 'key', beginnerText: 'Hal. 170 W9 Sel (Beg): 1j 15m dgn 3x8m Climb Repeats (70–85 RPM, rest 6m)', advancedText: 'Hal. 170 W9 Sel (Adv): 2 jam dgn 3x12m Climb Repeats (70–85 RPM, rest 6m)', advancedWorkoutId: 'book-p170-climb-repeats-3x10' },
      3: { workoutId: 'preset-endurance-z2', role: 'endurance', beginnerText: 'Hal. 170 W9 Rab (Beg): 1 jam Conversational Z2', advancedText: 'Hal. 170 W9 Rab (Adv): 2j 30m dgn 2x35m Tempo (70–75 RPM, rest 10m)', advancedWorkoutId: 'book-p170-climbing-tempo' },
      4: { workoutId: 'book-p170-tempo-mt-w9', role: 'key', beginnerText: 'Hal. 170 W9 Kam (Beg): 1j 15m dgn 2x10m Tempo (rest 5m) + 5x5m MT Intervals @ 50–60 RPM (rest 2m)', advancedText: 'Hal. 170 W9 Kam (Adv): 1j 45m dgn 2x10m Tempo (rest 5m) + 5x5m MT Intervals @ 50–60 RPM (rest 2m)' },
      5: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day', advancedText: 'Hal. 170 W9 Jum (Adv): 1j–1j 30m Recovery Ride (75–85 RPM)' },
      6: { workoutId: 'book-p170-climb-repeats-3x10', role: 'key', beginnerText: 'Hal. 170 W9 Sab (Beg): 2j 15m dgn 3x12m Climb Repeats (70–85 RPM, rest 5m)', advancedText: 'Hal. 170 W9 Sab (Adv): 2j 45m dgn 3x12m Climb Repeats (70–85 RPM, rest 5m)' },
      7: { workoutId: 'book-p170-climbing-tempo', role: 'endurance', beginnerText: 'Hal. 170 W9 Min (Beg): 2 jam dgn 30m Tempo (70–75 RPM)', advancedText: 'Hal. 170 W9 Min (Adv): 3 jam dgn 30m Tempo (70–75 RPM)' },
    },
  },
  {
    week: 10,
    phase: 'Peak',
    isRecovery: false,
    days: {
      1: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day', advancedText: 'Hal. 170 W10 Sen (Adv): 1 jam Recovery Ride (75–85 RPM)' },
      2: { workoutId: 'book-p170-climb-repeats-3x10', role: 'key', beginnerText: 'Hal. 170 W10 Sel (Beg): 1j 30m dgn 3x10m Climb Repeats (70–85 RPM, rest 8m)', advancedText: 'Hal. 170 W10 Sel (Adv): 2j 15m dgn 3x12m Climb Repeats (70–85 RPM, rest 8m)' },
      3: { workoutId: 'preset-endurance-z2', role: 'endurance', beginnerText: 'Hal. 170 W10 Rab (Beg): 1 jam Conversational Z2', advancedText: 'Hal. 170 W10 Rab (Adv): 2j 30m dgn 2x45m Tempo (70–75 RPM, rest 10m)', advancedWorkoutId: 'book-p170-climbing-tempo' },
      4: { workoutId: 'book-p170-tempo-mt-w9', role: 'key', beginnerText: 'Hal. 170 W10 Kam (Beg): 1j 30m dgn 2x10m Tempo (rest 5m) + 5x5m MT Intervals @ 50–60 RPM (rest 5m)', advancedText: 'Hal. 170 W10 Kam (Adv): 1j 45m dgn 2x10m Tempo (rest 5m) + 5x5m MT Intervals @ 50–60 RPM (rest 5m)' },
      5: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day', advancedText: 'Hal. 170 W10 Jum (Adv): 1j–1j 30m Recovery Ride (75–85 RPM)' },
      6: { workoutId: 'book-p170-climb-repeats-3x10', role: 'key', beginnerText: 'Hal. 170 W10 Sab (Beg): 2j 30m dgn 3x12m Climb Repeats (70–85 RPM, rest 8m)', advancedText: 'Hal. 170 W10 Sab (Adv): 2j 45m dgn 3x12m Climb Repeats (70–85 RPM, rest 8m)' },
      7: { workoutId: 'book-p170-climbing-tempo', role: 'endurance', beginnerText: 'Hal. 170 W10 Min (Beg): 2j 15m dgn 40m Tempo (70–75 RPM)', advancedText: 'Hal. 170 W10 Min (Adv): 3 jam dgn 30m Tempo (70–75 RPM)' },
    },
  },
  {
    week: 11,
    phase: 'Peak',
    isRecovery: false,
    days: {
      1: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day', advancedText: 'Hal. 170 W11 Sen (Adv): 1 jam Recovery Ride (75–85 RPM)' },
      2: { workoutId: 'book-p170-climb-repeats-2x15', role: 'key', beginnerText: 'Hal. 170 W11 Sel (Beg): 1j 45m dgn 2x15m Climb Repeats (70–85 RPM, rest 10m)', advancedText: 'Hal. 170 W11 Sel (Adv): 2j 30m dgn 4x10m Climb Repeats (70–85 RPM, rest 8m)' },
      3: { workoutId: 'preset-endurance-z2', role: 'endurance', beginnerText: 'Hal. 170 W11 Rab (Beg): 45m Conversational Z2', advancedText: 'Hal. 170 W11 Rab (Adv): 2j 30m dgn 2x45m Tempo (70–75 RPM, rest 10m)', advancedWorkoutId: 'book-p170-climbing-tempo' },
      4: { workoutId: 'book-p170-tempo-mt-w9', role: 'key', beginnerText: 'Hal. 170 W11 Kam (Beg): 1j 45m dgn 2x10m Tempo (rest 5m) + 4x7m MT Intervals @ 50–60 RPM (rest 5m)', advancedText: 'Hal. 170 W11 Kam (Adv): 2 jam dgn 2x10m Tempo (rest 5m) + 4x7m MT Intervals @ 50–60 RPM (rest 5m)' },
      5: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day', advancedText: 'Hal. 170 W11 Jum (Adv): 1j–1j 30m Recovery Ride (75–85 RPM)' },
      6: { workoutId: 'book-p170-climb-repeats-2x15', role: 'key', beginnerText: 'Hal. 170 W11 Sab (Beg): 2j 45m dgn 4x10m Climb Repeats (70–85 RPM, rest 6m)', advancedText: 'Hal. 170 W11 Sab (Adv): 3 jam dgn 4x10m Climb Repeats (70–85 RPM, rest 6m)' },
      7: { workoutId: 'book-p170-climbing-tempo', role: 'endurance', beginnerText: 'Hal. 170 W11 Min (Beg): 2j 45m dgn 50m Tempo (70–75 RPM)', advancedText: 'Hal. 170 W11 Min (Adv): 3j 30m dgn 30m Tempo (70–75 RPM)' },
    },
  },
  {
    week: 12,
    phase: 'Recovery & FTP Test',
    isRecovery: true,
    days: {
      1: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day (Taper)', advancedText: 'Hal. 170 W12 Sen (Adv Taper): 1 jam Recovery Ride' },
      2: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Hal. 170 W12 Sel (Taper): 1 jam santai Z2', advancedText: 'Hal. 170 W12 Sel (Taper): 1 jam santai Z2' },
      3: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Hal. 170 W12 Rab (Taper): Rest / 1 jam ringan', advancedText: 'Hal. 170 W12 Rab (Taper Adv): 1 jam ringan' },
      4: { workoutId: 'preset-tempo-cadence', role: 'recovery', beginnerText: 'Hal. 170 W12 Kam (Taper): 1j 30m dgn 20m Tempo (70–75 RPM) untuk menjaga kaki tajam', advancedText: 'Hal. 170 W12 Kam (Taper): 1j 30m dgn 20m Tempo (70–75 RPM)' },
      5: { workoutId: 'preset-recovery-spin', role: 'recovery', beginnerText: 'Rest Day', advancedText: 'Hal. 170 W12 Jum (Adv): 1 jam Recovery Ride ringan' },
      6: { workoutId: 'preset-ftp-ramp-test', role: 'ftp_test', beginnerText: 'Evaluasi Tes FTP Akhir Siklus 12-Minggu (Hal. 170 W12) — ukur lonjakan W/kg tanjakanmu!', advancedText: 'Evaluasi Tes FTP Akhir Siklus 12-Minggu (Hal. 170 W12) — ukur lonjakan W/kg tanjakanmu!' },
      7: { workoutId: 'pop-climb-pyramid-lembang', role: 'key', beginnerText: 'Hal. 170 W12 Min: EVENT / RACE DAY! Uji kekuatan tanjakanmu di RSHS → Lembang!', advancedText: 'Hal. 170 W12 Min: EVENT / RACE DAY! Uji kekuatan tanjakanmu di RSHS → Lembang!' },
    },
  },
];

/**
 * Curated phase-specific key workout pools for the other 7 PlanFocus disciplines.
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
    baseKey: ['book-p170-climb-repeats-2x8', 'book-p170-tempo-mt-w1', 'book-p170-steady-state-3x10'],
    buildKey: ['book-p170-climb-repeats-3x10', 'book-p170-tempo-mt-w5', 'book-p170-steady-state-2x20'],
    peakKey: ['book-p170-climb-repeats-2x15', 'book-p170-tempo-mt-w9', 'book-climbing-over-unders'],
    endurance: ['book-p170-climbing-tempo', 'preset-endurance-z2'],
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
// Notice 5 days/week = Tue, Wed, Thu, Sat, Sun — IDENTICAL to the 5 active columns of PDF Page 170!
const DAY_SLOTS_BY_FREQ: Record<number, number[]> = {
  3: [2, 4, 6], // Tue, Thu, Sat (3 core interval days of p.170!)
  4: [2, 4, 6, 7], // Tue, Thu, Sat, Sun
  5: [2, 3, 4, 6, 7], // Tue, Wed, Thu, Sat, Sun (Exact Beginner p.170 schedule!)
  6: [1, 2, 3, 4, 6, 7], // Mon(Rec), Tue, Wed, Thu, Sat, Sun (Advanced p.170 schedule!)
};

function addDaysIso(startIso: string, daysToAdd: number): string {
  const base = new Date(`${startIso}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + daysToAdd);
  return base.toISOString().slice(0, 10);
}

export interface GeneratePlanInput {
  name?: string;
  focus: PlanFocus;
  level?: PlanLevel;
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
 * For `focus === 'climbing'`, uses the EXACT 12-week Climbing Plan table from
 * "The Big Book of Bicycling" (Emily Furia) pages 169–170!
 */
export function generateTrainingPlan(input: GeneratePlanInput): TrainingPlan {
  const durationMonths = Math.max(1, Math.min(6, Math.round(input.durationMonths)));
  const daysPerWeek = Math.max(3, Math.min(6, Math.round(input.daysPerWeek)));
  const level: PlanLevel = input.level ?? 'beginner';
  const totalWeeks = durationMonths * 4;
  const startFtpW = Math.max(60, Math.round(input.currentFtpW));

  const focusMeta = PLAN_FOCUS_LIST.find((f) => f.id === input.focus) ?? PLAN_FOCUS_LIST[0];
  const defaultGainFactor = 1 + (focusMeta.expectedGainPctPerMonth / 100) * durationMonths;
  const targetFtpW = Math.max(
    startFtpW + 5,
    Math.round(input.targetFtpW ?? startFtpW * defaultGainFactor),
  );

  const pool = FOCUS_WORKOUT_POOLS[input.focus];
  const daySlots = DAY_SLOTS_BY_FREQ[daysPerWeek] ?? DAY_SLOTS_BY_FREQ[5];
  const testWorkoutId = FTP_TEST_WORKOUT_ID[input.ftpTestType];
  const planId = `plan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  const weeks: PlanWeek[] = [];

  for (let w = 1; w <= totalWeeks; w++) {
    const monthNumber = Math.ceil(w / 4);
    const weekInMonth = ((w - 1) % 4) + 1; // 1, 2, 3 = overload; 4 = recovery + monthly FTP test
    const isRecoveryWeek = weekInMonth === 4;

    const targetFtpMilestoneW = Math.round(
      startFtpW + ((targetFtpW - startFtpW) * monthNumber) / durationMonths,
    );

    // =========================================================================
    // EXACT PDF PAGE 170 CLIMBING PLAN ENGINE (Weeks 1..12, cycling cleanly for 4-6m)
    // =========================================================================
    if (input.focus === 'climbing') {
      const bookRow = BOOK_P170_CLIMBING_WEEKS[(w - 1) % 12];
      // If user chose 4–6 months, Cycle 2 (Weeks 13..24) automatically progresses to Advanced p.170 level at the new higher FTP!
      const effectiveLevel: PlanLevel = w > 12 ? 'advanced' : level;
      const cyclePrefix = w > 12 ? '[Siklus 2 • FTP Baru] ' : '';

      const sessions: PlanSession[] = daySlots.map((dow) => {
        const dayOffset = (w - 1) * 7 + (dow - 1);
        const scheduledDateIso = addDaysIso(input.startDateIso, dayOffset);
        const cell = bookRow.days[dow] ?? bookRow.days[2];

        const isFtpTest = cell.role === 'ftp_test';
        const workoutId = isFtpTest
          ? testWorkoutId
          : effectiveLevel === 'advanced' && cell.advancedWorkoutId
            ? cell.advancedWorkoutId
            : cell.workoutId;

        const baseNote =
          effectiveLevel === 'advanced' ? cell.advancedText : cell.beginnerText;
        const notes = isFtpTest
          ? `${cyclePrefix}Evaluasi FTP Bulan ${monthNumber} (Target ~${targetFtpMilestoneW} W) — ${baseNote}`
          : `${cyclePrefix}${baseNote}`;

        return {
          id: `${planId}-w${w}-d${dow}`,
          weekNumber: w,
          monthNumber,
          dayOfWeek: dow,
          scheduledDateIso,
          workoutId,
          workoutName: getWorkoutName(workoutId),
          role: cell.role,
          notes,
          completed: false,
        };
      });

      weeks.push({
        weekNumber: w,
        monthNumber,
        phase: bookRow.phase,
        isRecoveryWeek: bookRow.isRecovery,
        targetFtpMilestoneW,
        sessions,
      });
      continue;
    }

    // =========================================================================
    // PERIODIZED MULTI-DISCIPLINE ENGINE FOR ALL OTHER 7 FOCUSES
    // =========================================================================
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

    const sessions: PlanSession[] = [];

    daySlots.forEach((dow, slotIdx) => {
      const dayOffset = (w - 1) * 7 + (dow - 1);
      const scheduledDateIso = addDaysIso(input.startDateIso, dayOffset);

      let workoutId: string;
      let role: PlanSession['role'];
      let notes: string;

      if (isRecoveryWeek) {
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
        if (dow === 1) {
          workoutId = pool.recovery[0];
          role = 'recovery';
          notes = 'Recovery Ride ringan mengawali minggu latihan intensif.';
        } else if (dow === 2) {
          workoutId = keyPool[(w + 0) % keyPool.length];
          role = 'key';
          notes =
            weekInMonth === 3
              ? `Minggu Peak Bulan ${monthNumber}: sesi kunci intensitas utama.`
              : `Sesi kunci #1 fokus ${focusMeta.badge} (Fase ${phase}).`;
        } else if (dow === 3) {
          workoutId = level === 'advanced' ? pool.endurance[w % pool.endurance.length] : pool.recovery[w % pool.recovery.length];
          role = level === 'advanced' ? 'endurance' : 'recovery';
          notes =
            level === 'advanced'
              ? 'Volume aerobik / tempo menengah (level Advanced).'
              : 'Pemulihan aktif & efisiensi putaran kaki.';
        } else if (dow === 4) {
          workoutId = keyPool[(w + 1) % keyPool.length];
          role = 'key';
          notes = `Sesi kunci #2 fokus ${focusMeta.badge} (Fase ${phase}).`;
        } else if (dow === 6) {
          workoutId =
            weekInMonth === 3 && input.focus !== 'polarized'
              ? keyPool[(w + 2) % keyPool.length]
              : pool.endurance[w % pool.endurance.length];
          role = 'endurance';
          notes = 'Volume aerobik & ketahanan otot (durability).';
        } else {
          workoutId = level === 'advanced' ? pool.endurance[0] : pool.recovery[0];
          role = level === 'advanced' ? 'endurance' : 'recovery';
          notes = 'Sesi akhir pekan untuk konsolidasi adaptasi.';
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
    level,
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
