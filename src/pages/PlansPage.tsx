import { useMemo, useState } from 'react';
import {
  Award,
  CalendarRange,
  CheckCircle2,
  Circle,
  Play,
  Plus,
  Target,
  Trash2,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import {
  PLAN_FOCUS_LIST,
  getPlanCompletionStats,
} from '../core/plans/planEngine';
import type { FtpTestType, PlanFocus, PlanLevel, TrainingPlan } from '../types/cycling';

const DAY_NAMES = ['', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];

function FtpProgressionChart({ plan }: { plan: TrainingPlan }) {
  const months = Array.from({ length: plan.durationMonths + 1 }, (_, i) => i);
  const milestoneFor = (m: number) =>
    Math.round(plan.startFtpW + ((plan.targetFtpW - plan.startFtpW) * m) / plan.durationMonths);

  const actualByMonth = new Map(plan.ftpHistory.map((c) => [c.monthNumber, c.ftpW]));

  const allVals = [
    plan.startFtpW,
    plan.targetFtpW,
    ...plan.ftpHistory.map((h) => h.ftpW),
  ];
  const minW = Math.max(50, Math.min(...allVals) - 15);
  const maxW = Math.max(...allVals) + 15;
  const span = Math.max(20, maxW - minW);

  const vw = 680;
  const vh = 155;
  const padX = 44;
  const padY = 20;
  const plotW = vw - padX * 2;
  const plotH = vh - padY * 2;

  const toX = (m: number) => padX + (m / Math.max(1, plan.durationMonths)) * plotW;
  const toY = (w: number) => padY + plotH - ((w - minW) / span) * plotH;

  const targetLine = months.map((m) => `${toX(m).toFixed(1)},${toY(milestoneFor(m)).toFixed(1)}`).join(' ');
  const actualPoints = months
    .filter((m) => actualByMonth.has(m))
    .map((m) => ({ m, w: actualByMonth.get(m)! }));
  const actualLine = actualPoints.map((p) => `${toX(p.m).toFixed(1)},${toY(p.w).toFixed(1)}`).join(' ');

  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${vw} ${vh}`} className="w-full h-40 rounded-xl bg-slate-950/90 border border-slate-800">
        {[0, 0.5, 1].map((f) => {
          const y = padY + plotH * f;
          const val = Math.round(maxW - span * f);
          return (
            <g key={f}>
              <line x1={padX} x2={vw - padX} y1={y} y2={y} stroke="#1e293b" strokeWidth={1} />
              <text x={padX - 6} y={y + 3} textAnchor="end" fill="#64748b" fontSize="10">
                {val}W
              </text>
            </g>
          );
        })}

        {/* Target FTP progression dashed line */}
        <polyline
          fill="none"
          stroke="#f59e0b"
          strokeWidth={2}
          strokeDasharray="6 4"
          strokeOpacity={0.75}
          points={targetLine}
        />

        {/* Actual measured FTP progression */}
        {actualPoints.length > 1 && (
          <polyline fill="none" stroke="#22d3ee" strokeWidth={3} points={actualLine} />
        )}

        {/* Month markers */}
        {months.map((m) => {
          const x = toX(m);
          const targetW = milestoneFor(m);
          const actualW = actualByMonth.get(m);
          return (
            <g key={m}>
              <circle cx={x} cy={toY(targetW)} r={3.5} fill="#f59e0b" opacity={0.7} />
              {actualW !== undefined && (
                <>
                  <circle cx={x} cy={toY(actualW)} r={5.5} fill="#22d3ee" stroke="#090d16" strokeWidth={2} />
                  <text x={x} y={toY(actualW) - 9} textAnchor="middle" fill="#67e8f9" fontSize="10" fontWeight="700">
                    {actualW}W
                  </text>
                </>
              )}
              <text x={x} y={vh - 5} textAnchor="middle" fill="#94a3b8" fontSize="10">
                {m === 0 ? 'Start' : `Bln ${m}`}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function PlansPage() {
  const profile = useAppStore((s) => s.profile);
  const trainingPlans = useAppStore((s) => s.trainingPlans);
  const createTrainingPlan = useAppStore((s) => s.createTrainingPlan);
  const setActiveTrainingPlan = useAppStore((s) => s.setActiveTrainingPlan);
  const deleteTrainingPlan = useAppStore((s) => s.deleteTrainingPlan);
  const launchPlanSession = useAppStore((s) => s.launchPlanSession);
  const togglePlanSessionCompleted = useAppStore((s) => s.togglePlanSessionCompleted);
  const recordMonthlyFtpCheckpoint = useAppStore((s) => s.recordMonthlyFtpCheckpoint);

  const activePlan = useMemo(
    () => trainingPlans.find((p) => p.isActive) ?? trainingPlans[0] ?? null,
    [trainingPlans],
  );

  const [showCreator, setShowCreator] = useState(trainingPlans.length === 0);
  const [selectedMonth, setSelectedMonth] = useState(1);

  // Plan Creator Form state
  const [focus, setFocus] = useState<PlanFocus>('climbing');
  const [level, setLevel] = useState<PlanLevel>('beginner');
  const [durationMonths, setDurationMonths] = useState<number>(3);
  const [daysPerWeek, setDaysPerWeek] = useState<number>(5);
  const [ftpTestType, setFtpTestType] = useState<FtpTestType>('ramp');
  const [startDateIso, setStartDateIso] = useState<string>(new Date().toISOString().slice(0, 10));
  const [planName, setPlanName] = useState<string>('');
  const [targetFtpW, setTargetFtpW] = useState<number>(Math.round(profile.ftp * 1.12));

  // Manual Monthly FTP Check-In state
  const [ftpLogMonth, setFtpLogMonth] = useState(1);
  const [ftpLogValue, setFtpLogValue] = useState(profile.ftp + 8);

  const selectedFocusMeta = PLAN_FOCUS_LIST.find((f) => f.id === focus) ?? PLAN_FOCUS_LIST[0];

  const handleFocusOrDurationChange = (nextFocus: PlanFocus, nextMonths: number) => {
    setFocus(nextFocus);
    setDurationMonths(nextMonths);
    const meta = PLAN_FOCUS_LIST.find((f) => f.id === nextFocus) ?? PLAN_FOCUS_LIST[0];
    const suggested = Math.round(
      profile.ftp * (1 + (meta.expectedGainPctPerMonth / 100) * nextMonths),
    );
    setTargetFtpW(suggested);
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    await createTrainingPlan({
      name: planName,
      focus,
      level,
      durationMonths,
      daysPerWeek,
      ftpTestType,
      startDateIso,
      currentFtpW: profile.ftp,
      targetFtpW,
    });
    setPlanName('');
    setSelectedMonth(1);
    setShowCreator(false);
  };

  const stats = activePlan ? getPlanCompletionStats(activePlan) : null;
  const visibleMonth = activePlan ? Math.min(selectedMonth, activePlan.durationMonths) : 1;
  const monthWeeks = activePlan
    ? activePlan.weeks.filter((w) => w.monthNumber === visibleMonth)
    : [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight">Training Plans (1–6 Bulan)</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Program latihan progresif berjangka dengan <strong>Tes FTP otomatis di akhir setiap bulan</strong> (Minggu ke-4) agar target daya terus meningkat sesuai fokusmu.
          </p>
        </div>

        <button
          onClick={() => setShowCreator(!showCreator)}
          className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-sm inline-flex items-center gap-1.5 cursor-pointer self-start"
        >
          <Plus className="w-4 h-4" /> {showCreator ? 'Tutup Form' : 'Buat Training Plan Baru'}
        </button>
      </div>

      {/* PLAN CREATOR WIZARD */}
      {(showCreator || !activePlan) && (
        <form
          onSubmit={(e) => void handleCreatePlan(e)}
          className="p-5 rounded-2xl bg-[#0e1628] border border-cyan-500/35 space-y-5"
        >
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-cyan-500/15 text-cyan-300">
              <CalendarRange className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-bold text-white text-base">Rancang Training Plan Progresif</h2>
              <p className="text-xs text-slate-400">
                Setiap siklus 4 minggu menerapkan pola <strong>3 minggu peningkatan beban + 1 minggu recovery &amp; Evaluasi Tes FTP</strong>.
              </p>
            </div>
          </div>

          {/* 8 Focus Cards */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-2">
              1. Pilih Fokus / Disiplin Latihan
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {PLAN_FOCUS_LIST.map((f) => {
                const selected = focus === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => handleFocusOrDurationChange(f.id, durationMonths)}
                    className={`text-left p-3 rounded-xl border transition-all cursor-pointer ${
                      selected
                        ? 'bg-cyan-500/15 border-cyan-400 shadow-md'
                        : 'bg-slate-900/80 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold text-white">{f.title}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 mt-1 line-clamp-2">{f.subtitle}</div>
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-cyan-200/80 mt-2 bg-slate-900/70 border border-slate-800 rounded-xl px-3 py-2">
              <strong>{selectedFocusMeta.title}:</strong> {selectedFocusMeta.description}
            </p>
            {focus === 'climbing' && (
              <div className="mt-2 p-3 rounded-xl bg-emerald-950/35 border border-emerald-500/35 text-[11px] text-emerald-100/90 space-y-1">
                <div className="font-bold text-emerald-300">
                  Panduan Resmi Tabel Climbing Plan — The Big Book of Bicycling (Hal. 169–170):
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-0.5 text-slate-300">
                  <span>• <strong>Climb Repeats:</strong> 78–83% MHR (~90–93% FTP), <strong>70–85 RPM</strong></span>
                  <span>• <strong>MT Intervals (Muscle Tension):</strong> Gigi berat, <strong>50–60 RPM</strong>, HR rendah</span>
                  <span>• <strong>Tempo:</strong> 80% MHR (~82% FTP), gigi agak berat, <strong>70–75 RPM</strong></span>
                  <span>• <strong>Steady State:</strong> Lactate Threshold (~96–98% FTP), <strong>85–95 RPM</strong></span>
                </div>
              </div>
            )}
          </div>

          {/* Plan Parameters */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
            <div>
              <label className="block text-slate-400 mb-1">2. Level Program (Buku)</label>
              <select
                value={level}
                onChange={(e) => {
                  const nextLvl = e.target.value as PlanLevel;
                  setLevel(nextLvl);
                  if (focus === 'climbing') {
                    setDaysPerWeek(nextLvl === 'advanced' ? 6 : 5);
                  }
                }}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white font-semibold"
              >
                <option value="beginner">Beginner / Menengah (Teks Hitam • 7–10j/mgg)</option>
                <option value="advanced">Advanced / Lanjutan (Teks Putih • 11–15j/mgg)</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-400 mb-1">3. Durasi Program</label>
              <select
                value={durationMonths}
                onChange={(e) => handleFocusOrDurationChange(focus, Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white font-semibold"
              >
                <option value={1}>1 Bulan (4 Minggu • 1x Tes FTP)</option>
                <option value={2}>2 Bulan (8 Minggu • 2x Tes FTP)</option>
                <option value={3}>3 Bulan (12 Minggu • Tabel Penuh p.170)</option>
                <option value={4}>4 Bulan (16 Minggu • 4x Tes FTP)</option>
                <option value={6}>6 Bulan (24 Minggu • 2 Siklus + 6x FTP)</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-400 mb-1">4. Hari Latihan / Minggu</label>
              <select
                value={daysPerWeek}
                onChange={(e) => setDaysPerWeek(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white font-semibold"
              >
                <option value={3}>3 Hari (Sel, Kam, Sab — Inti Interval)</option>
                <option value={4}>4 Hari (Sel, Kam, Sab, Min)</option>
                <option value={5}>5 Hari (Sel–Min • persis tabel Beg p.170)</option>
                <option value={6}>6 Hari (Sen–Min • persis tabel Adv p.170)</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-400 mb-1">5. Protokol Tes FTP Bulanan</label>
              <select
                value={ftpTestType}
                onChange={(e) => setFtpTestType(e.target.value as FtpTestType)}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white font-semibold"
              >
                <option value="ramp">FTP Ramp Test (25m — Praktis)</option>
                <option value="ftp20">20-Min FTP Test (Allen &amp; Coggan)</option>
                <option value="ftp8">8-Min Dual Test (CTS Carmichael)</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-400 mb-1">
                6. Target FTP Akhir ({profile.ftp}W)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={profile.ftp + 5}
                  max={600}
                  value={targetFtpW}
                  onChange={(e) => setTargetFtpW(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-amber-300 font-bold tabular-nums"
                />
                <span className="text-emerald-300 font-bold whitespace-nowrap">
                  +{Math.round(((targetFtpW - profile.ftp) / Math.max(1, profile.ftp)) * 100)}%
                </span>
              </div>
            </div>

            <div>
              <label className="block text-slate-400 mb-1">7. Tanggal Mulai</label>
              <input
                type="date"
                value={startDateIso}
                onChange={(e) => setStartDateIso(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white"
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2 border-t border-slate-800">
            <input
              type="text"
              value={planName}
              onChange={(e) => setPlanName(e.target.value)}
              placeholder="Nama program kustom (opsional)..."
              className="sm:w-80 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
            />
            <button
              type="submit"
              className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Target className="w-4 h-4" /> Generate &amp; Aktifkan Training Plan ({durationMonths * 4} Minggu)
            </button>
          </div>
        </form>
      )}

      {/* SAVED PLANS SWITCHER (if user has > 1 plan) */}
      {trainingPlans.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-400">Program Tersimpan:</span>
          {trainingPlans.map((p) => (
            <button
              key={p.id}
              onClick={() => {
                void setActiveTrainingPlan(p.id);
                setSelectedMonth(1);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                p.id === activePlan?.id
                  ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                  : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              {p.name}
            </button>
          ))}
        </div>
      )}

      {/* ACTIVE PLAN DASHBOARD */}
      {activePlan && stats && (
        <div className="space-y-5">
          {/* Summary Banner + FTP Chart */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="p-5 rounded-2xl bg-[#0e1628] border border-slate-800 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-cyan-500/20 text-cyan-300">
                      {PLAN_FOCUS_LIST.find((f) => f.id === activePlan.focus)?.badge ?? activePlan.focus}
                    </span>
                    <h2 className="text-lg font-bold text-white mt-1.5">{activePlan.name}</h2>
                    <div className="text-xs text-slate-400 mt-0.5">
                      {activePlan.durationMonths} Bulan ({activePlan.weeks.length} Minggu) • {activePlan.daysPerWeek} hari/minggu • Mulai {activePlan.startDateIso}
                    </div>
                  </div>
                  <button
                    onClick={() => void deleteTrainingPlan(activePlan.id)}
                    className="p-2 rounded-lg bg-slate-900 hover:bg-rose-500/20 text-rose-400 cursor-pointer"
                    title="Hapus plan ini"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                {/* Progress Bar */}
                <div className="mt-4 space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-400">Progres Latihan</span>
                    <span className="font-bold text-cyan-300 tabular-nums">
                      {stats.completedCount}/{stats.totalCount} sesi ({stats.completionPct}%)
                    </span>
                  </div>
                  <div className="h-2.5 rounded-full bg-slate-900 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all"
                      style={{ width: `${stats.completionPct}%` }}
                    />
                  </div>
                </div>

                {/* FTP Target Metrics */}
                <div className="grid grid-cols-3 gap-2 mt-4 text-center text-xs">
                  <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800">
                    <div className="text-[10px] text-slate-500">FTP AWAL</div>
                    <div className="font-bold text-slate-200 tabular-nums">{activePlan.startFtpW} W</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-900/90 border border-cyan-500/30">
                    <div className="text-[10px] text-cyan-400">FTP SAAT INI</div>
                    <div className="font-black text-cyan-300 tabular-nums">{activePlan.currentFtpW} W</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-900/90 border border-amber-500/30">
                    <div className="text-[10px] text-amber-400">TARGET</div>
                    <div className="font-black text-amber-300 tabular-nums">{activePlan.targetFtpW} W</div>
                  </div>
                </div>
              </div>

              {stats.nextSession && (
                <button
                  onClick={() => launchPlanSession(activePlan.id, stats.nextSession!.id)}
                  className="w-full px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-current" /> Mulai Sesi Berikutnya: {stats.nextSession.workoutName}
                </button>
              )}
            </div>

            {/* Monthly FTP Progression Chart & Manual Update */}
            <div className="lg:col-span-2 p-5 rounded-2xl bg-[#0e1628] border border-slate-800 flex flex-col justify-between gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-bold text-white flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-cyan-400" />
                  Grafik Kenaikan FTP Bulanan (Aktual vs Milestone Target)
                </div>
                <div className="flex items-center gap-3 text-[11px] text-slate-400">
                  <span className="flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 inline-block" /> Aktual
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-400 inline-block" /> Target Milestone
                  </span>
                </div>
              </div>

              <FtpProgressionChart plan={activePlan} />

              {/* Quick Manual FTP Test Result Log */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800 text-xs">
                <span className="text-slate-400">
                  Catat / sesuaikan hasil Tes FTP bulanan (otomatis update zona profil):
                </span>
                <div className="flex items-center gap-2">
                  <select
                    value={ftpLogMonth}
                    onChange={(e) => setFtpLogMonth(Number(e.target.value))}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white"
                  >
                    {Array.from({ length: activePlan.durationMonths }, (_, i) => i + 1).map((m) => (
                      <option key={m} value={m}>
                        Bulan {m}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={60}
                    max={600}
                    value={ftpLogValue}
                    onChange={(e) => setFtpLogValue(Number(e.target.value))}
                    className="w-20 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-cyan-300 font-bold tabular-nums"
                  />
                  <span className="text-slate-400">W</span>
                  <button
                    onClick={() => void recordMonthlyFtpCheckpoint(activePlan.id, ftpLogMonth, ftpLogValue)}
                    className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold cursor-pointer"
                  >
                    Update FTP
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Month Tabs Selector */}
          <div className="flex flex-wrap items-center gap-2">
            {Array.from({ length: activePlan.durationMonths }, (_, i) => i + 1).map((m) => {
              const mSessions = activePlan.weeks
                .filter((w) => w.monthNumber === m)
                .flatMap((w) => w.sessions);
              const done = mSessions.filter((s) => s.completed).length;
              return (
                <button
                  key={m}
                  onClick={() => setSelectedMonth(m)}
                  className={`px-4 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer flex items-center gap-2 ${
                    visibleMonth === m
                      ? 'bg-cyan-500 text-slate-950 border-cyan-400'
                      : 'bg-[#0e1628] text-slate-300 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <span>Bulan {m}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] tabular-nums ${
                      visibleMonth === m ? 'bg-slate-950/20 text-slate-950' : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {done}/{mSessions.length}
                  </span>
                </button>
              );
            })}
          </div>

          {/* 4 Weeks Calendar Grid for Selected Month */}
          <div className="space-y-4">
            {monthWeeks.map((week) => (
              <div
                key={week.weekNumber}
                className={`p-4 rounded-2xl border space-y-3 ${
                  week.isRecoveryWeek
                    ? 'bg-amber-950/20 border-amber-500/35'
                    : 'bg-[#0e1628] border-slate-800'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs font-black text-white">
                      Minggu {week.weekNumber}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-bold uppercase ${
                        week.isRecoveryWeek
                          ? 'bg-amber-500/20 text-amber-300'
                          : week.phase === 'Peak'
                            ? 'bg-rose-500/20 text-rose-300'
                            : week.phase === 'Build'
                              ? 'bg-cyan-500/20 text-cyan-300'
                              : 'bg-emerald-500/20 text-emerald-300'
                      }`}
                    >
                      {week.phase}
                    </span>
                  </div>
                  <div className="text-xs text-slate-400 tabular-nums">
                    Target Milestone Bulan {week.monthNumber}:{' '}
                    <strong className="text-amber-300">{week.targetFtpMilestoneW} W</strong>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                  {week.sessions.map((sess) => {
                    const isTest = sess.role === 'ftp_test';
                    return (
                      <div
                        key={sess.id}
                        className={`p-3.5 rounded-xl border flex flex-col justify-between gap-3 ${
                          sess.completed
                            ? 'bg-emerald-950/20 border-emerald-500/30'
                            : isTest
                              ? 'bg-amber-500/10 border-amber-400/45'
                              : 'bg-slate-900/90 border-slate-800'
                        }`}
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-slate-400 font-medium">
                              {DAY_NAMES[sess.dayOfWeek]} • {sess.scheduledDateIso}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                                isTest
                                  ? 'bg-amber-400 text-slate-950'
                                  : sess.role === 'key'
                                    ? 'bg-cyan-500/20 text-cyan-300'
                                    : sess.role === 'endurance'
                                      ? 'bg-emerald-500/20 text-emerald-300'
                                      : 'bg-slate-800 text-slate-400'
                              }`}
                            >
                              {isTest ? 'FTP TEST' : sess.role}
                            </span>
                          </div>

                          <div className="font-semibold text-white text-sm flex items-center gap-1.5">
                            {isTest && <Award className="w-4 h-4 text-amber-400 shrink-0" />}
                            <span>{sess.workoutName}</span>
                          </div>

                          {sess.notes && (
                            <p className="text-[11px] text-slate-400 leading-relaxed">{sess.notes}</p>
                          )}

                          {sess.recordedFtpW && (
                            <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 text-[11px] font-bold">
                              <Zap className="w-3 h-3" /> Hasil FTP: {sess.recordedFtpW} W
                            </div>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                          <button
                            onClick={() => launchPlanSession(activePlan.id, sess.id)}
                            className={`flex-1 px-3 py-1.5 rounded-lg font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                              isTest
                                ? 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                                : 'bg-cyan-500 hover:bg-cyan-400 text-slate-950'
                            }`}
                          >
                            <Play className="w-3 h-3 fill-current" /> {isTest ? 'Mulai Tes FTP' : 'Mulai (ERG 3D)'}
                          </button>

                          <button
                            onClick={() => void togglePlanSessionCompleted(activePlan.id, sess.id)}
                            className={`p-1.5 rounded-lg border cursor-pointer ${
                              sess.completed
                                ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                                : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white'
                            }`}
                            title={sess.completed ? 'Tandai belum selesai' : 'Tandai selesai'}
                          >
                            {sess.completed ? (
                              <CheckCircle2 className="w-4 h-4" />
                            ) : (
                              <Circle className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
