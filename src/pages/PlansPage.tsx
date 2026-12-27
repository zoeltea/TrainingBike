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
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { PLAN_FOCUS_LIST, getPlanCompletionStats } from '../core/plans/planEngine';
import type { FtpTestType, PlanFocus, PlanLevel, TrainingPlan } from '../types/cycling';

const DAY_NAMES = ['', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];

function FtpProgressionChart({ plan }: { plan: TrainingPlan }) {
  const months = Array.from({ length: plan.durationMonths + 1 }, (_, i) => i);
  const milestoneFor = (m: number) =>
    Math.round(plan.startFtpW + ((plan.targetFtpW - plan.startFtpW) * m) / plan.durationMonths);

  const actualByMonth = new Map(plan.ftpHistory.map((c) => [c.monthNumber, c.ftpW]));

  const allVals = [plan.startFtpW, plan.targetFtpW, ...plan.ftpHistory.map((h) => h.ftpW)];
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
      <svg viewBox={`0 0 ${vw} ${vh}`} className="w-full h-40 rounded-lg bg-[#0c0d0f] border border-white/[0.07]">
        {[0, 0.5, 1].map((f) => {
          const y = padY + plotH * f;
          const val = Math.round(maxW - span * f);
          return (
            <g key={f}>
              <line x1={padX} x2={vw - padX} y1={y} y2={y} stroke="#ffffff" strokeOpacity={0.06} strokeWidth={1} />
              <text x={padX - 6} y={y + 3} textAnchor="end" fill="#6c727c" fontSize="10">
                {val}W
              </text>
            </g>
          );
        })}

        <polyline
          fill="none"
          stroke="#8c919a"
          strokeWidth={1.6}
          strokeDasharray="5 4"
          strokeOpacity={0.7}
          points={targetLine}
        />

        {actualPoints.length > 1 && (
          <polyline fill="none" stroke="#f05423" strokeWidth={2.5} points={actualLine} />
        )}

        {months.map((m) => {
          const x = toX(m);
          const targetW = milestoneFor(m);
          const actualW = actualByMonth.get(m);
          return (
            <g key={m}>
              <circle cx={x} cy={toY(targetW)} r={3} fill="#8c919a" opacity={0.75} />
              {actualW !== undefined && (
                <>
                  <circle cx={x} cy={toY(actualW)} r={5} fill="#f05423" stroke="#f4f4f2" strokeWidth={1.8} />
                  <text x={x} y={toY(actualW) - 9} textAnchor="middle" fill="#f4f4f2" fontSize="10" fontWeight="600">
                    {actualW}W
                  </text>
                </>
              )}
              <text x={x} y={vh - 5} textAnchor="middle" fill="#8c919a" fontSize="10">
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

  const [focus, setFocus] = useState<PlanFocus>('climbing');
  const [level, setLevel] = useState<PlanLevel>('beginner');
  const [durationMonths, setDurationMonths] = useState<number>(3);
  const [daysPerWeek, setDaysPerWeek] = useState<number>(5);
  const [ftpTestType, setFtpTestType] = useState<FtpTestType>('ramp');
  const [startDateIso, setStartDateIso] = useState<string>(new Date().toISOString().slice(0, 10));
  const [planName, setPlanName] = useState<string>('');
  const [targetFtpW, setTargetFtpW] = useState<number>(Math.round(profile.ftp * 1.12));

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
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-white/[0.08] pb-4">
        <div>
          <div className="text-[11px] font-mono uppercase tracking-[0.16em] text-[#f05423]">
            Periodization · 1–6 Months
          </div>
          <h1 className="font-display text-3xl font-bold uppercase tracking-tight text-[#f4f4f2] mt-0.5">
            Training Plans
          </h1>
          <p className="text-xs text-[#8c919a] mt-1 max-w-2xl">
            Program latihan progresif berjangka dengan Tes FTP otomatis di akhir setiap bulan (Minggu ke-4) agar target daya terus meningkat sesuai fokusmu.
          </p>
        </div>

        <button
          onClick={() => setShowCreator(!showCreator)}
          className="px-4 py-2 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] font-semibold text-xs whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer self-start"
        >
          <Plus className="w-4 h-4" /> {showCreator ? 'Tutup Form' : 'Buat Plan Baru'}
        </button>
      </div>

      {/* PLAN CREATOR WIZARD */}
      {(showCreator || !activePlan) && (
        <form
          onSubmit={(e) => void handleCreatePlan(e)}
          className="p-5 rounded-xl bg-[#131518] border border-white/10 space-y-5"
        >
          <div className="flex items-start gap-3">
            <CalendarRange className="w-4 h-4 text-[#f05423] mt-0.5 shrink-0" />
            <div>
              <h2 className="font-semibold text-[#f4f4f2] text-sm">Rancang Training Plan Progresif</h2>
              <p className="text-xs text-[#8c919a] mt-0.5">
                Setiap siklus 4 minggu menerapkan pola 3 minggu peningkatan beban + 1 minggu recovery &amp; Evaluasi Tes FTP.
              </p>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-mono uppercase tracking-wider text-[#8c919a] mb-2">
              1. Fokus / Disiplin Latihan
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {PLAN_FOCUS_LIST.map((f) => {
                const selected = focus === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => handleFocusOrDurationChange(f.id, durationMonths)}
                    className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#1b1e24] border-[#f05423]'
                        : 'bg-[#0c0d0f] border-white/[0.07] hover:border-white/20'
                    }`}
                  >
                    <div className="text-xs font-semibold text-[#f4f4f2]">{f.title}</div>
                    <div className="text-[11px] text-[#8c919a] mt-1 line-clamp-2">{f.subtitle}</div>
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-[#c7cbd1] mt-2.5 pl-3 border-l-2 border-[#f05423]">
              <strong className="text-[#f4f4f2]">{selectedFocusMeta.title}:</strong> {selectedFocusMeta.description}
            </p>
            {focus === 'climbing' && (
              <div className="mt-2.5 p-3 rounded-lg bg-[#0c0d0f] border border-white/[0.07] text-[11px] text-[#c7cbd1] space-y-1">
                <div className="font-mono uppercase tracking-wider text-[10px] text-[#8c919a]">
                  Panduan Resmi Tabel Climbing Plan — The Big Book of Bicycling (Hal. 169–170)
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-0.5 text-[#8c919a]">
                  <span>· <strong className="text-[#f4f4f2]">Climb Repeats:</strong> 78–83% MHR (~90–93% FTP), 70–85 RPM</span>
                  <span>· <strong className="text-[#f4f4f2]">MT Intervals:</strong> Gigi berat, 50–60 RPM, HR rendah</span>
                  <span>· <strong className="text-[#f4f4f2]">Tempo:</strong> 80% MHR (~82% FTP), 70–75 RPM</span>
                  <span>· <strong className="text-[#f4f4f2]">Steady State:</strong> Lactate Threshold (~96–98% FTP), 85–95 RPM</span>
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
            <div>
              <label className="block text-[#8c919a] mb-1">2. Level Program</label>
              <select
                value={level}
                onChange={(e) => {
                  const nextLvl = e.target.value as PlanLevel;
                  setLevel(nextLvl);
                  if (focus === 'climbing') {
                    setDaysPerWeek(nextLvl === 'advanced' ? 6 : 5);
                  }
                }}
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2]"
              >
                <option value="beginner">Beginner / Menengah (7–10j/mgg)</option>
                <option value="advanced">Advanced / Lanjutan (11–15j/mgg)</option>
              </select>
            </div>

            <div>
              <label className="block text-[#8c919a] mb-1">3. Durasi Program</label>
              <select
                value={durationMonths}
                onChange={(e) => handleFocusOrDurationChange(focus, Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2]"
              >
                <option value={1}>1 Bulan (4 Minggu · 1x FTP)</option>
                <option value={2}>2 Bulan (8 Minggu · 2x FTP)</option>
                <option value={3}>3 Bulan (12 Minggu · Penuh)</option>
                <option value={4}>4 Bulan (16 Minggu · 4x FTP)</option>
                <option value={6}>6 Bulan (24 Minggu · 6x FTP)</option>
              </select>
            </div>

            <div>
              <label className="block text-[#8c919a] mb-1">4. Hari / Minggu</label>
              <select
                value={daysPerWeek}
                onChange={(e) => setDaysPerWeek(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2]"
              >
                <option value={3}>3 Hari (Sel, Kam, Sab)</option>
                <option value={4}>4 Hari (Sel, Kam, Sab, Min)</option>
                <option value={5}>5 Hari (Sel–Min · Beg)</option>
                <option value={6}>6 Hari (Sen–Min · Adv)</option>
              </select>
            </div>

            <div>
              <label className="block text-[#8c919a] mb-1">5. Protokol Tes FTP</label>
              <select
                value={ftpTestType}
                onChange={(e) => setFtpTestType(e.target.value as FtpTestType)}
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2]"
              >
                <option value="ramp">FTP Ramp Test (25m)</option>
                <option value="ftp20">20-Min FTP Test</option>
                <option value="ftp8">8-Min Dual Test</option>
              </select>
            </div>

            <div>
              <label className="block text-[#8c919a] mb-1">6. Target FTP ({profile.ftp}W)</label>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={profile.ftp + 5}
                  max={600}
                  value={targetFtpW}
                  onChange={(e) => setTargetFtpW(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2] font-mono tabular-nums"
                />
                <span className="text-emerald-400 font-mono text-[11px] whitespace-nowrap">
                  +{Math.round(((targetFtpW - profile.ftp) / Math.max(1, profile.ftp)) * 100)}%
                </span>
              </div>
            </div>

            <div>
              <label className="block text-[#8c919a] mb-1">7. Tanggal Mulai</label>
              <input
                type="date"
                value={startDateIso}
                onChange={(e) => setStartDateIso(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2]"
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-3 border-t border-white/[0.08]">
            <input
              type="text"
              value={planName}
              onChange={(e) => setPlanName(e.target.value)}
              placeholder="Nama program kustom (opsional)..."
              className="w-full sm:w-80 px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-xs text-[#f4f4f2]"
            />
            <button
              type="submit"
              className="px-5 py-2.5 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Target className="w-4 h-4" /> Generate &amp; Aktifkan ({durationMonths * 4} Minggu)
            </button>
          </div>
        </form>
      )}

      {/* Saved Plans Switcher */}
      {trainingPlans.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-mono uppercase tracking-wider text-[10px] text-[#6c727c]">Program:</span>
          {trainingPlans.map((p) => (
            <button
              key={p.id}
              onClick={() => {
                void setActiveTrainingPlan(p.id);
                setSelectedMonth(1);
              }}
              className={`px-3 py-1.5 rounded-lg font-medium border cursor-pointer transition-colors ${
                p.id === activePlan?.id
                  ? 'bg-[#1f2329] border-[#f05423] text-[#f4f4f2]'
                  : 'bg-[#131518] border-white/[0.07] text-[#8c919a] hover:text-[#f4f4f2]'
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
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="p-5 rounded-xl bg-[#131518] border border-white/[0.08] flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#f05423]">
                      {PLAN_FOCUS_LIST.find((f) => f.id === activePlan.focus)?.badge ?? activePlan.focus}
                    </div>
                    <h2 className="text-lg font-semibold text-[#f4f4f2] mt-1">{activePlan.name}</h2>
                    <div className="text-xs font-mono text-[#8c919a] mt-1">
                      {activePlan.durationMonths} bln · {activePlan.weeks.length} mgg · {activePlan.daysPerWeek} hr/mgg
                    </div>
                  </div>
                  <button
                    onClick={() => void deleteTrainingPlan(activePlan.id)}
                    className="p-2 rounded-lg hover:bg-rose-500/10 text-[#8c919a] hover:text-rose-400 cursor-pointer"
                    title="Hapus plan ini"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                {/* Progress Hairline */}
                <div className="mt-5 space-y-1.5">
                  <div className="flex justify-between text-xs font-mono">
                    <span className="text-[#8c919a]">Progres</span>
                    <span className="text-[#f4f4f2] tabular-nums">
                      {stats.completedCount}/{stats.totalCount} · {stats.completionPct}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-sm bg-[#262a31] overflow-hidden">
                    <div
                      className="h-full bg-[#f05423] transition-all"
                      style={{ width: `${stats.completionPct}%` }}
                    />
                  </div>
                </div>

                {/* Unboxed KPI Trio */}
                <div className="grid grid-cols-3 gap-3 mt-5 pt-4 border-t border-white/[0.07]">
                  <div>
                    <div className="text-[10px] font-mono uppercase text-[#6c727c]">FTP Awal</div>
                    <div className="font-display text-2xl font-bold text-[#c7cbd1] tabular-nums">
                      {activePlan.startFtpW}W
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-mono uppercase text-[#f05423]">Saat Ini</div>
                    <div className="font-display text-2xl font-bold text-[#f4f4f2] tabular-nums">
                      {activePlan.currentFtpW}W
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-mono uppercase text-[#6c727c]">Target</div>
                    <div className="font-display text-2xl font-bold text-amber-400 tabular-nums">
                      {activePlan.targetFtpW}W
                    </div>
                  </div>
                </div>
              </div>

              {stats.nextSession && (
                <button
                  onClick={() => launchPlanSession(activePlan.id, stats.nextSession!.id)}
                  className="w-full px-4 py-2.5 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" /> Lanjut: {stats.nextSession.workoutName}
                </button>
              )}
            </div>

            <div className="lg:col-span-2 p-5 rounded-xl bg-[#131518] border border-white/[0.08] flex flex-col justify-between gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold text-[#f4f4f2] flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-[#f05423]" />
                  Progresi FTP Bulanan
                </div>
                <div className="flex items-center gap-4 text-[11px] font-mono text-[#8c919a]">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-[2px] bg-[#f05423] inline-block" /> Aktual
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-[2px] bg-[#8c919a] inline-block" /> Milestone
                  </span>
                </div>
              </div>

              <FtpProgressionChart plan={activePlan} />

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/[0.07] text-xs">
                <span className="text-[#8c919a]">Catat hasil Tes FTP bulanan (otomatis update zona):</span>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={ftpLogMonth}
                    onChange={(e) => setFtpLogMonth(Number(e.target.value))}
                    className="px-2.5 py-1.5 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2]"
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
                    className="w-20 px-2.5 py-1.5 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2] font-mono tabular-nums"
                  />
                  <span className="text-[#8c919a] font-mono">W</span>
                  <button
                    onClick={() => void recordMonthlyFtpCheckpoint(activePlan.id, ftpLogMonth, ftpLogValue)}
                    className="px-3 py-1.5 rounded-lg bg-[#1f2329] hover:bg-[#2a2f38] border border-white/12 text-[#f4f4f2] font-medium cursor-pointer"
                  >
                    Update
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Month Tabs */}
          <div className="flex flex-wrap items-center gap-1.5 border-b border-white/[0.08] pb-3">
            {Array.from({ length: activePlan.durationMonths }, (_, i) => i + 1).map((m) => {
              const mSessions = activePlan.weeks
                .filter((w) => w.monthNumber === m)
                .flatMap((w) => w.sessions);
              const done = mSessions.filter((s) => s.completed).length;
              return (
                <button
                  key={m}
                  onClick={() => setSelectedMonth(m)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer flex items-center gap-2 ${
                    visibleMonth === m
                      ? 'bg-[#f05423] text-[#f4f4f2] border-[#f05423]'
                      : 'bg-[#131518] text-[#8c919a] border-white/[0.07] hover:text-[#f4f4f2]'
                  }`}
                >
                  <span>Bulan {m}</span>
                  <span className="font-mono text-[10px] opacity-80 tabular-nums">
                    {done}/{mSessions.length}
                  </span>
                </button>
              );
            })}
          </div>

          {/* 4 Weeks Schedule */}
          <div className="space-y-4">
            {monthWeeks.map((week) => (
              <div
                key={week.weekNumber}
                className="p-4 rounded-xl bg-[#131518] border border-white/[0.08] space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
                  <div className="flex items-center gap-2.5 text-xs font-mono">
                    <span className="font-semibold text-[#f4f4f2]">Minggu {week.weekNumber}</span>
                    <span className="text-white/20">·</span>
                    <span className={week.isRecoveryWeek ? 'text-amber-400 uppercase' : 'text-[#8c919a] uppercase'}>
                      {week.phase}
                    </span>
                  </div>
                  <div className="text-xs font-mono text-[#8c919a] tabular-nums">
                    Target Bulan {week.monthNumber}: <span className="text-[#f4f4f2]">{week.targetFtpMilestoneW} W</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                  {week.sessions.map((sess) => {
                    const isTest = sess.role === 'ftp_test';
                    return (
                      <div
                        key={sess.id}
                        className={`p-3.5 rounded-lg border flex flex-col justify-between gap-3 ${
                          sess.completed
                            ? 'bg-[#0f1412] border-emerald-500/30'
                            : isTest
                              ? 'bg-[#191512] border-[#f05423]/45'
                              : 'bg-[#0c0d0f] border-white/[0.07]'
                        }`}
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                            <span className="text-[#8c919a]">
                              {DAY_NAMES[sess.dayOfWeek]} · {sess.scheduledDateIso}
                            </span>
                            <span className={isTest ? 'text-[#f05423] uppercase' : 'text-[#6c727c] uppercase'}>
                              {isTest ? 'FTP TEST' : sess.role}
                            </span>
                          </div>

                          <div className="font-semibold text-[#f4f4f2] text-sm flex items-center gap-1.5">
                            {isTest && <Award className="w-4 h-4 text-[#f05423] shrink-0" />}
                            <span>{sess.workoutName}</span>
                          </div>

                          {sess.notes && (
                            <p className="text-[11px] text-[#8c919a] leading-relaxed">{sess.notes}</p>
                          )}

                          {sess.recordedFtpW && (
                            <div className="text-[11px] font-mono text-emerald-400">
                              Hasil FTP · {sess.recordedFtpW} W
                            </div>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                          <button
                            onClick={() => launchPlanSession(activePlan.id, sess.id)}
                            className={`flex-1 px-3 py-1.5 rounded-lg font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                              isTest
                                ? 'bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2]'
                                : 'bg-[#1f2329] hover:bg-[#2a2f38] text-[#f4f4f2]'
                            }`}
                          >
                            <Play className="w-3 h-3 fill-current" /> {isTest ? 'Mulai Tes FTP' : 'Mulai (ERG 3D)'}
                          </button>

                          <button
                            onClick={() => void togglePlanSessionCompleted(activePlan.id, sess.id)}
                            className={`p-1.5 rounded-lg border cursor-pointer ${
                              sess.completed
                                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-400'
                                : 'bg-[#131518] border-white/10 text-[#6c727c] hover:text-[#f4f4f2]'
                            }`}
                            title={sess.completed ? 'Tandai belum selesai' : 'Tandai selesai'}
                          >
                            {sess.completed ? <CheckCircle2 className="w-4 h-4" /> : <Circle className="w-4 h-4" />}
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
