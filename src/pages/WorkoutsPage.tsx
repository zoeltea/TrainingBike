import { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  Edit3,
  Eye,
  Gauge,
  Play,
  Plus,
  Save,
  Search,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type {
  PowerTargetUnit,
  Workout,
  WorkoutBlock,
  WorkoutBlockType,
  WorkoutCategory,
  WorkoutSource,
} from '../types/cycling';
import { estimateWorkoutMetrics } from '../core/workout/engine';
import { getPowerZoneForWatts } from '../core/zones';
import { formatDuration } from '../core/analytics';
import { parseZwoToWorkout, workoutToZwo } from '../core/workout/zwo';
import { WorkoutChart } from '../components/WorkoutChart';

const SOURCE_OPTIONS: Array<{ id: WorkoutSource | 'all'; label: string }> = [
  { id: 'all', label: 'Semua' },
  { id: 'book_emily_furia', label: 'Buku Emily Furia' },
  { id: 'popular_classic', label: 'Populer' },
  { id: 'core', label: 'Core' },
  { id: 'custom', label: 'Custom Saya' },
];

const CATEGORY_OPTIONS: Array<{ id: WorkoutCategory | 'all'; label: string }> = [
  { id: 'all', label: 'Semua Kategori' },
  { id: 'climbing', label: 'Climbing' },
  { id: 'timetrial', label: 'Time Trial' },
  { id: 'race', label: 'Road Race' },
  { id: 'gravel', label: 'Gravel' },
  { id: 'sweetspot', label: 'Sweet Spot' },
  { id: 'threshold', label: 'Threshold' },
  { id: 'vo2max', label: 'VO2 Max' },
  { id: 'anaerobic', label: 'Anaerobic' },
  { id: 'endurance', label: 'Endurance' },
  { id: 'tempo', label: 'Tempo' },
  { id: 'weightloss', label: 'Fat Burn / EPOC' },
  { id: 'drills', label: 'Cadence Drills' },
  { id: 'test', label: 'FTP Tests' },
  { id: 'recovery', label: 'Recovery' },
  { id: 'custom', label: 'Custom' },
];

function createEmptyBlock(type: WorkoutBlockType): WorkoutBlock {
  const id = `blk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  switch (type) {
    case 'warmup':
      return { id, type, label: 'Warmup', durationSec: 300, unit: 'ftpPct', powerStart: 0.45, powerEnd: 0.75, cadenceTarget: 85 };
    case 'cooldown':
      return { id, type, label: 'Cooldown', durationSec: 300, unit: 'ftpPct', powerStart: 0.55, powerEnd: 0.35, cadenceTarget: 80 };
    case 'intervals':
      return {
        id,
        type,
        label: 'Intervals',
        durationSec: 180,
        unit: 'ftpPct',
        powerStart: 1.05,
        repeat: 4,
        offDurationSec: 120,
        offPower: 0.55,
        cadenceTarget: 92,
      };
    case 'freeride':
      return { id, type, label: 'Free Ride', durationSec: 300, unit: 'ftpPct', powerStart: 0.7 };
    default:
      return { id, type: 'steady', label: 'Steady State', durationSec: 600, unit: 'ftpPct', powerStart: 0.8, cadenceTarget: 88 };
  }
}

function createDrillTemplateBlock(kind: 'big_gear' | 'fast_pedaling'): WorkoutBlock {
  const id = `blk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  if (kind === 'big_gear') {
    return {
      id,
      type: 'intervals',
      label: 'Big-Gear Torque (MT)',
      durationSec: 300,
      unit: 'ftpPct',
      powerStart: 0.84,
      repeat: 4,
      offDurationSec: 180,
      offPower: 0.52,
      cadenceTarget: 58,
      cueText: 'Gigi berat 55–65 RPM! Dorong kuat bulat dengan tubuh atas rileks untuk kekuatan otot tanjakan.',
    };
  }
  return {
    id,
    type: 'intervals',
    label: 'Fast Pedaling Spin-Up',
    durationSec: 45,
    unit: 'ftpPct',
    powerStart: 0.75,
    repeat: 5,
    offDurationSec: 45,
    offPower: 0.50,
    cadenceTarget: 110,
    cueText: 'Gigi ringan 105–115 RPM! Putar kaki cepat & halus tanpa memantul di sadel.',
  };
}

function blockPowerToWatts(val: number, unit: PowerTargetUnit, ftp: number): number {
  return unit === 'watts' ? Math.round(val) : Math.round(val * ftp);
}

function blockPowerToFtpPct(val: number, unit: PowerTargetUnit, ftp: number): number {
  return unit === 'ftpPct' ? Math.round(val * 100) : Math.round((val / Math.max(50, ftp)) * 100);
}

function getCadenceStyleBadge(rpm?: number): { label: string; colorClass: string } | null {
  if (!rpm || rpm <= 0) return null;
  if (rpm <= 68) {
    return {
      label: `Big Gear · ${rpm} RPM`,
      colorClass: 'bg-amber-500/15 border-amber-500/35 text-amber-300',
    };
  }
  if (rpm >= 100) {
    return {
      label: `Fast Pedal · ${rpm} RPM`,
      colorClass: 'bg-cyan-500/15 border-cyan-500/35 text-cyan-300',
    };
  }
  return {
    label: `${rpm} RPM`,
    colorClass: 'bg-white/[0.05] border-white/10 text-[#c7cbd1]',
  };
}

function summarizeWorkoutPowerAndCadence(workout: Workout, ftp: number) {
  let peakW = 0;
  let peakPct = 0;
  let minRpm = Infinity;
  let maxRpm = 0;
  let hasBigGear = false;
  let hasFastPedal = false;

  for (const b of workout.blocks) {
    if (b.type !== 'freeride') {
      const w1 = blockPowerToWatts(b.powerStart, b.unit, ftp);
      const w2 = b.powerEnd !== undefined ? blockPowerToWatts(b.powerEnd, b.unit, ftp) : w1;
      const p1 = blockPowerToFtpPct(b.powerStart, b.unit, ftp);
      const p2 = b.powerEnd !== undefined ? blockPowerToFtpPct(b.powerEnd, b.unit, ftp) : p1;
      if (w1 > peakW) peakW = w1;
      if (w2 > peakW) peakW = w2;
      if (p1 > peakPct) peakPct = p1;
      if (p2 > peakPct) peakPct = p2;
    }
    if (b.cadenceTarget && b.cadenceTarget > 0) {
      if (b.cadenceTarget < minRpm) minRpm = b.cadenceTarget;
      if (b.cadenceTarget > maxRpm) maxRpm = b.cadenceTarget;
      if (b.cadenceTarget <= 68) hasBigGear = true;
      if (b.cadenceTarget >= 100) hasFastPedal = true;
    }
  }

  return {
    peakW,
    peakPct,
    minRpm: minRpm === Infinity ? null : minRpm,
    maxRpm: maxRpm === 0 ? null : maxRpm,
    hasBigGear,
    hasFastPedal,
  };
}

function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function WorkoutsPage() {
  const workouts = useAppStore((s) => s.workouts);
  const profile = useAppStore((s) => s.profile);
  const saveWorkout = useAppStore((s) => s.saveWorkout);
  const deleteWorkout = useAppStore((s) => s.deleteWorkout);
  const updateProfile = useAppStore((s) => s.updateProfile);
  const selectWorkoutAndRide = useAppStore((s) => s.selectWorkoutAndRide);
  const showToast = useAppStore((s) => s.showToast);

  const [categoryFilter, setCategoryFilter] = useState<WorkoutCategory | 'all'>('all');
  const [sourceFilter, setSourceFilter] = useState<WorkoutSource | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [inspecting, setInspecting] = useState<Workout | null>(null);
  const [previewFtp, setPreviewFtp] = useState<number>(profile.ftp);
  const [editing, setEditing] = useState<Workout | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const openInspector = (w: Workout) => {
    setPreviewFtp(profile.ftp);
    setInspecting(w);
  };

  const filtered = workouts.filter((w) => {
    const matchCat = categoryFilter === 'all' || w.category === categoryFilter;
    const effectiveSource: WorkoutSource = w.source ?? (w.isPreset ? 'core' : 'custom');
    const matchSrc = sourceFilter === 'all' || effectiveSource === sourceFilter;
    const q = searchQuery.trim().toLowerCase();
    const matchSearch =
      !q ||
      w.name.toLowerCase().includes(q) ||
      w.description.toLowerCase().includes(q) ||
      (w.author?.toLowerCase().includes(q) ?? false) ||
      (w.sourceDetail?.toLowerCase().includes(q) ?? false);
    return matchCat && matchSrc && matchSearch;
  });

  const startNewWorkout = () => {
    const now = Date.now();
    setPreviewFtp(profile.ftp);
    setEditing({
      id: `custom-${now}-${Math.random().toString(36).slice(2, 6)}`,
      name: 'Custom Latihan Baru',
      description: 'Latihan mandiri custom durasi, target power (% FTP / Watt), dan cadence (Big Gear / Fast Pedaling).',
      category: 'custom',
      isPreset: false,
      author: profile.name || 'Rider',
      blocks: [
        createEmptyBlock('warmup'),
        createEmptyBlock('intervals'),
        createEmptyBlock('cooldown'),
      ],
      createdAt: now,
      updatedAt: now,
    });
  };

  const cloneWorkout = (src: Workout) => {
    const now = Date.now();
    setPreviewFtp(profile.ftp);
    setInspecting(null);
    setEditing({
      ...src,
      id: `custom-${now}-${Math.random().toString(36).slice(2, 6)}`,
      name: `${src.name} (Copy)`,
      category: 'custom',
      isPreset: false,
      blocks: src.blocks.map((b, i) => ({ ...b, id: `blk-${now}-${i}` })),
      createdAt: now,
      updatedAt: now,
    });
  };

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(text) as Workout;
        if (!parsed.blocks || !Array.isArray(parsed.blocks) || parsed.blocks.length === 0) {
          throw new Error('Format JSON workout tidak valid.');
        }
        const now = Date.now();
        await saveWorkout({
          ...parsed,
          id: `custom-json-${now}`,
          isPreset: false,
          category: 'custom',
          createdAt: now,
          updatedAt: now,
        });
      } else {
        const parsed = parseZwoToWorkout(text, file.name.replace(/\.zwo$/i, ''));
        await saveWorkout(parsed);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal membaca file workout.', 'error');
    }
  };

  const updateBlock = (blockId: string, patch: Partial<WorkoutBlock>) => {
    if (!editing) return;
    setEditing({
      ...editing,
      blocks: editing.blocks.map((b) => (b.id === blockId ? { ...b, ...patch } : b)),
    });
  };

  const moveBlock = (index: number, delta: -1 | 1) => {
    if (!editing) return;
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= editing.blocks.length) return;
    const copy = [...editing.blocks];
    const [item] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, item);
    setEditing({ ...editing, blocks: copy });
  };

  const duplicateBlock = (index: number) => {
    if (!editing) return;
    const copy = [...editing.blocks];
    const clone: WorkoutBlock = {
      ...copy[index],
      id: `blk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    };
    copy.splice(index + 1, 0, clone);
    setEditing({ ...editing, blocks: copy });
  };

  const removeBlock = (blockId: string) => {
    if (!editing || editing.blocks.length <= 1) return;
    setEditing({
      ...editing,
      blocks: editing.blocks.filter((b) => b.id !== blockId),
    });
  };

  const handleSaveEditor = async (launchRide = false) => {
    if (!editing) return;
    if (!editing.name.trim()) {
      showToast('Nama workout tidak boleh kosong.', 'error');
      return;
    }
    await saveWorkout(editing);
    const savedId = editing.id;
    setEditing(null);
    if (launchRide) {
      selectWorkoutAndRide(savedId);
    }
  };

  // --- CUSTOM WORKOUT BUILDER VIEW ---
  if (editing) {
    const activeFtp = Math.max(60, previewFtp || profile.ftp);
    const est = estimateWorkoutMetrics(editing, activeFtp);

    return (
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-white/[0.08] pb-4">
          <div>
            <div className="text-[11px] font-mono uppercase tracking-[0.16em] text-[#f05423]">ERG Authoring</div>
            <h1 className="font-display text-3xl font-bold uppercase tracking-tight text-[#f4f4f2]">
              Custom Workout Builder
            </h1>
            <p className="text-xs text-[#8c919a] mt-0.5">
              Susun blok latihan mandiri dengan target <strong>% FTP / Watt langsung</strong>, target RPM (Big Gear / Fast Pedaling), dan catatan teknik.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setEditing(null)}
              className="px-3.5 py-2 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/10 text-[#c7cbd1] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" /> Batal
            </button>
            <button
              onClick={() => void handleSaveEditor(false)}
              className="px-3.5 py-2 rounded-lg bg-[#1f2329] hover:bg-[#2a2f38] border border-white/12 text-[#f4f4f2] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" /> Simpan
            </button>
            <button
              onClick={() => void handleSaveEditor(true)}
              className="px-4 py-2 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" /> Simpan &amp; Mulai
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl bg-[#131518] border border-white/[0.08] space-y-3">
            <div>
              <label className="block text-xs text-[#8c919a] mb-1">Nama Latihan</label>
              <input
                type="text"
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-sm text-[#f4f4f2] focus:outline-none focus:border-[#f05423]"
              />
            </div>
            <div>
              <label className="block text-xs text-[#8c919a] mb-1">Deskripsi</label>
              <textarea
                rows={2}
                value={editing.description}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-xs text-[#c7cbd1] focus:outline-none focus:border-[#f05423]"
              />
            </div>

            {/* Live FTP Reference Control */}
            <div className="p-2.5 rounded-lg bg-[#0c0d0f] border border-white/[0.07] space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#8c919a] font-mono">FTP ACUAN (W)</span>
                {activeFtp !== profile.ftp && (
                  <button
                    type="button"
                    onClick={() => void updateProfile({ ftp: activeFtp })}
                    className="text-[10px] text-[#f05423] hover:underline font-semibold cursor-pointer"
                  >
                    Simpan ke Profil ({activeFtp}W)
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={60}
                  max={600}
                  value={activeFtp}
                  onChange={(e) => setPreviewFtp(Math.max(60, Math.min(600, Number(e.target.value) || 60)))}
                  className="w-24 px-2.5 py-1 rounded bg-[#1a1d22] border border-white/10 text-xs font-mono font-bold text-[#f05423] tabular-nums"
                />
                <span className="text-[11px] font-mono text-[#8c919a]">
                  W · {(activeFtp / Math.max(35, profile.weightKg)).toFixed(2)} W/kg
                </span>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/[0.07]">
              <div>
                <div className="text-[10px] font-mono uppercase text-[#6c727c]">Durasi</div>
                <div className="font-display text-xl font-bold text-[#f4f4f2] tabular-nums">
                  {formatDuration(est.totalDurationSec)}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-mono uppercase text-[#6c727c]">Est. TSS</div>
                <div className="font-display text-xl font-bold text-amber-400 tabular-nums">
                  {est.estimatedTSS}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-mono uppercase text-[#6c727c]">Est. NP</div>
                <div className="font-display text-xl font-bold text-[#f05423] tabular-nums">
                  {est.estimatedNP}W
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-2 p-4 rounded-xl bg-[#131518] border border-white/[0.08] flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between text-[11px] font-mono text-[#8c919a]">
              <span>LIVE PREVIEW · FTP {activeFtp}W</span>
              <span>Avg {est.avgFtpPct}% FTP ({Math.round((est.avgFtpPct / 100) * activeFtp)}W) · IF {est.estimatedIF}</span>
            </div>
            <WorkoutChart blocks={editing.blocks} ftp={activeFtp} height={175} />
            <div className="flex flex-wrap gap-1.5">
              {(['warmup', 'steady', 'intervals', 'freeride', 'cooldown'] as WorkoutBlockType[]).map((t) => (
                <button
                  key={t}
                  onClick={() => setEditing({ ...editing, blocks: [...editing.blocks, createEmptyBlock(t)] })}
                  className="px-3 py-1.5 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/10 text-xs font-medium text-[#f4f4f2] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-[#f05423]" />
                  {t === 'warmup'
                    ? 'Warmup'
                    : t === 'steady'
                      ? 'Steady'
                      : t === 'intervals'
                        ? 'Intervals'
                        : t === 'freeride'
                          ? 'Free Ride'
                          : 'Cooldown'}
                </button>
              ))}
              <button
                onClick={() =>
                  setEditing({
                    ...editing,
                    blocks: [...editing.blocks, createDrillTemplateBlock('big_gear')],
                  })
                }
                className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-xs font-semibold text-amber-300 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Big Gear (58 RPM)
              </button>
              <button
                onClick={() =>
                  setEditing({
                    ...editing,
                    blocks: [...editing.blocks, createDrillTemplateBlock('fast_pedaling')],
                  })
                }
                className="px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-xs font-semibold text-cyan-300 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Fast Pedaling (110 RPM)
              </button>
            </div>
          </div>
        </div>

        {/* Block Editor List */}
        <div className="space-y-3">
          {editing.blocks.map((block, index) => {
            const mins = Math.floor(block.durationSec / 60);
            const secs = block.durationSec % 60;
            const offMins = Math.floor((block.offDurationSec ?? 60) / 60);
            const offSecs = (block.offDurationSec ?? 60) % 60;

            const isRamp = block.type === 'warmup' || block.type === 'cooldown';
            const isIntervals = block.type === 'intervals';
            const isFreeRide = block.type === 'freeride';

            const displayPowerVal = (v: number) =>
              block.unit === 'ftpPct' ? Math.round(v * 100) : Math.round(v);
            const parsePowerInput = (raw: number) =>
              block.unit === 'ftpPct' ? Math.max(0.2, raw / 100) : Math.max(30, raw);

            const equivLabel = (v: number) => {
              const w = blockPowerToWatts(v, block.unit, activeFtp);
              const pct = blockPowerToFtpPct(v, block.unit, activeFtp);
              const z = getPowerZoneForWatts(w, activeFtp);
              return block.unit === 'ftpPct'
                ? `= ${w} W (${z.shortName})`
                : `= ${pct}% FTP (${z.shortName})`;
            };

            const switchUnit = (newUnit: PowerTargetUnit) => {
              if (newUnit === block.unit) return;
              const convert = (val: number) =>
                newUnit === 'watts'
                  ? Math.round(val * activeFtp)
                  : Number((val / Math.max(50, activeFtp)).toFixed(2));
              updateBlock(block.id, {
                unit: newUnit,
                powerStart: convert(block.powerStart),
                powerEnd: block.powerEnd !== undefined ? convert(block.powerEnd) : undefined,
                offPower: block.offPower !== undefined ? convert(block.offPower) : undefined,
              });
            };

            const cadenceBadge = getCadenceStyleBadge(block.cadenceTarget);

            return (
              <div
                key={block.id}
                className="p-4 rounded-xl bg-[#131518] border border-white/[0.08] space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                    <span className="font-mono text-xs text-[#f05423] w-5 shrink-0">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <span className="text-[11px] font-mono uppercase text-[#8c919a] shrink-0">{block.type}</span>
                    <input
                      type="text"
                      value={block.label ?? ''}
                      onChange={(e) => updateBlock(block.id, { label: e.target.value })}
                      placeholder="Label blok"
                      className="px-2.5 py-1 rounded-lg bg-[#1a1d22] border border-white/10 text-xs text-[#f4f4f2] w-full sm:w-44 focus:outline-none focus:border-[#f05423]"
                    />
                    {cadenceBadge && (
                      <span className={`px-2 py-0.5 rounded border text-[10px] font-mono ${cadenceBadge.colorClass}`}>
                        {cadenceBadge.label}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {!isFreeRide && (
                      <div className="inline-flex rounded-lg bg-[#0c0d0f] border border-white/10 p-0.5 text-[11px] font-mono mr-2">
                        <button
                          onClick={() => switchUnit('ftpPct')}
                          className={`px-2 py-0.5 rounded cursor-pointer ${
                            block.unit === 'ftpPct' ? 'bg-[#f05423] text-[#f4f4f2]' : 'text-[#8c919a]'
                          }`}
                        >
                          % FTP
                        </button>
                        <button
                          onClick={() => switchUnit('watts')}
                          className={`px-2 py-0.5 rounded cursor-pointer ${
                            block.unit === 'watts' ? 'bg-[#f05423] text-[#f4f4f2]' : 'text-[#8c919a]'
                          }`}
                        >
                          Watt
                        </button>
                      </div>
                    )}
                    <button onClick={() => moveBlock(index, -1)} disabled={index === 0} className="p-1.5 rounded bg-[#1a1d22] text-[#c7cbd1] disabled:opacity-30 cursor-pointer"><ArrowUp className="w-3.5 h-3.5" /></button>
                    <button onClick={() => moveBlock(index, 1)} disabled={index === editing.blocks.length - 1} className="p-1.5 rounded bg-[#1a1d22] text-[#c7cbd1] disabled:opacity-30 cursor-pointer"><ArrowDown className="w-3.5 h-3.5" /></button>
                    <button onClick={() => duplicateBlock(index)} className="p-1.5 rounded bg-[#1a1d22] text-[#c7cbd1] hover:text-[#f4f4f2] cursor-pointer"><Copy className="w-3.5 h-3.5" /></button>
                    <button onClick={() => removeBlock(block.id)} disabled={editing.blocks.length <= 1} className="p-1.5 rounded bg-[#1a1d22] text-rose-400 disabled:opacity-30 cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                  <div>
                    <label className="block text-[#8c919a] mb-1">
                      {isIntervals ? 'Work (m:s)' : 'Durasi (m:s)'}
                    </label>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={0}
                        max={240}
                        value={mins}
                        onChange={(e) =>
                          updateBlock(block.id, { durationSec: Math.max(5, Number(e.target.value) * 60 + secs) })
                        }
                        className="w-16 px-2 py-1.5 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2] font-mono tabular-nums"
                      />
                      <span className="text-[#6c727c]">:</span>
                      <input
                        type="number"
                        min={0}
                        max={59}
                        value={secs}
                        onChange={(e) =>
                          updateBlock(block.id, {
                            durationSec: Math.max(5, mins * 60 + Math.min(59, Math.max(0, Number(e.target.value)))),
                          })
                        }
                        className="w-14 px-2 py-1.5 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2] font-mono tabular-nums"
                      />
                    </div>
                  </div>

                  {!isFreeRide && (
                    <div>
                      <label className="block text-[#8c919a] mb-1">
                        {isRamp ? 'Awal' : isIntervals ? 'Work' : 'Target'} ({block.unit === 'ftpPct' ? '% FTP' : 'W'})
                      </label>
                      <input
                        type="number"
                        min={block.unit === 'ftpPct' ? 25 : 40}
                        max={block.unit === 'ftpPct' ? 250 : 1200}
                        value={displayPowerVal(block.powerStart)}
                        onChange={(e) => updateBlock(block.id, { powerStart: parsePowerInput(Number(e.target.value)) })}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2] font-mono tabular-nums"
                      />
                      <div className="text-[10px] font-mono text-[#8c919a] mt-0.5 tabular-nums">
                        {equivLabel(block.powerStart)}
                      </div>
                    </div>
                  )}

                  {isRamp && (
                    <div>
                      <label className="block text-[#8c919a] mb-1">
                        Akhir ({block.unit === 'ftpPct' ? '% FTP' : 'W'})
                      </label>
                      <input
                        type="number"
                        min={block.unit === 'ftpPct' ? 25 : 40}
                        max={block.unit === 'ftpPct' ? 250 : 1200}
                        value={displayPowerVal(block.powerEnd ?? block.powerStart)}
                        onChange={(e) => updateBlock(block.id, { powerEnd: parsePowerInput(Number(e.target.value)) })}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2] font-mono tabular-nums"
                      />
                      <div className="text-[10px] font-mono text-[#8c919a] mt-0.5 tabular-nums">
                        {equivLabel(block.powerEnd ?? block.powerStart)}
                      </div>
                    </div>
                  )}

                  {isIntervals && (
                    <>
                      <div>
                        <label className="block text-[#8c919a] mb-1">Repeat (x)</label>
                        <input
                          type="number"
                          min={1}
                          max={30}
                          value={block.repeat ?? 3}
                          onChange={(e) => updateBlock(block.id, { repeat: Math.max(1, Number(e.target.value)) })}
                          className="w-full px-2.5 py-1.5 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2] font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[#8c919a] mb-1">Rest (m:s)</label>
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            max={60}
                            value={offMins}
                            onChange={(e) =>
                              updateBlock(block.id, {
                                offDurationSec: Math.max(5, Number(e.target.value) * 60 + offSecs),
                              })
                            }
                            className="w-16 px-2 py-1.5 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2] font-mono tabular-nums"
                          />
                          <span className="text-[#6c727c]">:</span>
                          <input
                            type="number"
                            min={0}
                            max={59}
                            value={offSecs}
                            onChange={(e) =>
                              updateBlock(block.id, {
                                offDurationSec: Math.max(
                                  5,
                                  offMins * 60 + Math.min(59, Math.max(0, Number(e.target.value))),
                                ),
                              })
                            }
                            className="w-14 px-2 py-1.5 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2] font-mono tabular-nums"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[#8c919a] mb-1">
                          Rest ({block.unit === 'ftpPct' ? '% FTP' : 'W'})
                        </label>
                        <input
                          type="number"
                          min={block.unit === 'ftpPct' ? 25 : 40}
                          max={block.unit === 'ftpPct' ? 150 : 600}
                          value={displayPowerVal(block.offPower ?? (block.unit === 'ftpPct' ? 0.5 : 100))}
                          onChange={(e) => updateBlock(block.id, { offPower: parsePowerInput(Number(e.target.value)) })}
                          className="w-full px-2.5 py-1.5 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2] font-mono tabular-nums"
                        />
                        <div className="text-[10px] font-mono text-[#8c919a] mt-0.5 tabular-nums">
                          {equivLabel(block.offPower ?? (block.unit === 'ftpPct' ? 0.5 : 100))}
                        </div>
                      </div>
                    </>
                  )}

                  <div>
                    <label className="block text-[#8c919a] mb-1">Target RPM</label>
                    <input
                      type="number"
                      min={0}
                      max={140}
                      placeholder="60 Big / 110 Fast"
                      value={block.cadenceTarget ?? ''}
                      onChange={(e) =>
                        updateBlock(block.id, {
                          cadenceTarget: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2] font-mono tabular-nums"
                    />
                  </div>
                </div>

                <input
                  type="text"
                  value={block.cueText ?? ''}
                  onChange={(e) => updateBlock(block.id, { cueText: e.target.value || undefined })}
                  placeholder="Instruksi / catatan layar saat blok ini aktif (misal: gigi berat 60 RPM atau fast pedaling 110 RPM)..."
                  className="w-full px-3 py-1.5 rounded-lg bg-[#0c0d0f] border border-white/[0.07] text-xs text-[#c7cbd1] focus:outline-none focus:border-[#f05423]"
                />
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // --- WORKOUT LIBRARY VIEW ---
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-white/[0.08] pb-4">
        <div>
          <div className="text-[11px] font-mono uppercase tracking-[0.16em] text-[#f05423]">
            Structured ERG Library · {workouts.length} Sessions · FTP {profile.ftp}W
          </div>
          <h1 className="font-display text-3xl font-bold uppercase tracking-tight text-[#f4f4f2] mt-0.5">
            Workouts &amp; Builder
          </h1>
          <p className="text-xs text-[#8c919a] mt-1">
            Klik <strong>Detail</strong> pada latihan mana saja untuk melihat susunan blok, target Watt &amp; % FTP, target RPM (Big Gear / Fast Pedaling), serta simulasi FTP.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".zwo,.xml,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportFile(f);
              e.target.value = '';
            }}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            className="px-3.5 py-2 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/10 text-[#f4f4f2] text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-[#8c919a]" /> Import .ZWO / .JSON
          </button>
          <button
            onClick={startNewWorkout}
            className="px-4 py-2 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Buat Custom Workout
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="flex flex-wrap rounded-lg bg-[#131518] p-0.5 border border-white/[0.08] max-w-full">
            {SOURCE_OPTIONS.map((src) => (
              <button
                key={src.id}
                onClick={() => setSourceFilter(src.id)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  sourceFilter === src.id
                    ? 'bg-[#23272f] text-[#f4f4f2]'
                    : 'text-[#8c919a] hover:text-[#f4f4f2]'
                }`}
              >
                {src.label}
              </button>
            ))}
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as WorkoutCategory | 'all')}
            className="px-3 py-1.5 rounded-lg bg-[#131518] border border-white/[0.08] text-xs text-[#f4f4f2] focus:outline-none focus:border-[#f05423]"
          >
            {CATEGORY_OPTIONS.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.label}
              </option>
            ))}
          </select>
        </div>

        <div className="relative md:w-64">
          <Search className="w-3.5 h-3.5 text-[#6c727c] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={`Cari di ${workouts.length} workout...`}
            className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#131518] border border-white/[0.08] text-xs text-[#f4f4f2] focus:outline-none focus:border-[#f05423]"
          />
        </div>
      </div>

      {/* Workout Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {filtered.map((w) => {
          const est = estimateWorkoutMetrics(w, profile.ftp);
          const meta = summarizeWorkoutPowerAndCadence(w, profile.ftp);
          const avgW = Math.round((est.avgFtpPct / 100) * profile.ftp);
          const sourceLabel =
            w.source === 'book_emily_furia'
              ? 'Big Book of Bicycling'
              : w.source === 'popular_classic'
                ? 'Populer'
                : !w.isPreset
                  ? 'Custom'
                  : 'Core';
          return (
            <div
              key={w.id}
              className="p-4 rounded-xl bg-[#131518] border border-white/[0.08] hover:border-white/20 transition-colors flex flex-col justify-between gap-4"
            >
              <div className="space-y-3">
                <div>
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-[0.12em] text-[#8c919a]">
                    <span>
                      <span className="text-[#f05423]">{w.category}</span> · {sourceLabel}
                    </span>
                    <span className="text-[#c7cbd1]">{w.blocks.length} blok</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => openInspector(w)}
                    className="text-left font-semibold text-[#f4f4f2] hover:text-[#f05423] text-base mt-1 transition-colors cursor-pointer"
                  >
                    {w.name}
                  </button>
                  {w.sourceDetail && (
                    <div className="text-[11px] text-[#6c727c] mt-0.5 truncate">{w.sourceDetail}</div>
                  )}
                </div>

                <div onClick={() => openInspector(w)} className="cursor-pointer">
                  <WorkoutChart blocks={w.blocks} ftp={profile.ftp} height={92} compact />
                </div>

                {/* Quick Target Power (% FTP & Watt) + Cadence / Technique Tags */}
                <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                  <span className="px-2 py-0.5 rounded bg-[#1a1d22] border border-white/[0.08] text-[#f4f4f2] inline-flex items-center gap-1">
                    <Zap className="w-3 h-3 text-[#f05423]" />
                    Peak {meta.peakW}W ({meta.peakPct}% FTP)
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[#1a1d22] border border-white/[0.08] text-[#c7cbd1]">
                    Avg {avgW}W ({est.avgFtpPct}%)
                  </span>
                  {meta.hasBigGear && (
                    <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-300">
                      Big Gear ({meta.minRpm} RPM)
                    </span>
                  )}
                  {meta.hasFastPedal && (
                    <span className="px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/35 text-cyan-300">
                      Fast Pedal ({meta.maxRpm} RPM)
                    </span>
                  )}
                  {!meta.hasBigGear && !meta.hasFastPedal && meta.minRpm && meta.maxRpm && (
                    <span className="px-2 py-0.5 rounded bg-white/[0.05] border border-white/10 text-[#9ca3af] inline-flex items-center gap-1">
                      <Gauge className="w-3 h-3" />
                      {meta.minRpm === meta.maxRpm ? `${meta.minRpm}` : `${meta.minRpm}–${meta.maxRpm}`} RPM
                    </span>
                  )}
                </div>

                <p className="text-xs text-[#8c919a] line-clamp-2">{w.description}</p>

                <div className="flex items-center justify-between pt-2 border-t border-white/[0.07] font-mono text-xs tabular-nums">
                  <div>
                    <span className="text-[10px] text-[#6c727c] mr-1.5">DUR</span>
                    <span className="text-[#f4f4f2]">{formatDuration(est.totalDurationSec)}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-[#6c727c] mr-1.5">TSS</span>
                    <span className="text-amber-400">{est.estimatedTSS}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-[#6c727c] mr-1.5">IF</span>
                    <span className="text-[#f4f4f2]">{est.estimatedIF}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <button
                  onClick={() => openInspector(w)}
                  className="px-3 py-2 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/10 text-[#f4f4f2] font-medium text-xs inline-flex items-center gap-1.5 cursor-pointer"
                  title="Lihat rincian blok latihan, target Watt, % FTP & RPM"
                >
                  <Eye className="w-3.5 h-3.5 text-[#f05423]" /> Detail
                </button>

                <button
                  onClick={() => selectWorkoutAndRide(w.id)}
                  className="flex-1 px-3 py-2 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" /> Mulai (ERG)
                </button>

                <div className="flex items-center gap-1">
                  <button
                    onClick={() => (w.isPreset ? cloneWorkout(w) : setEditing(w))}
                    className="p-2 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/[0.08] text-[#c7cbd1] cursor-pointer"
                    title={w.isPreset ? 'Duplikasi & Modifikasi Target' : 'Edit Workout'}
                  >
                    {w.isPreset ? <Copy className="w-3.5 h-3.5" /> : <Edit3 className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    onClick={() =>
                      downloadTextFile(
                        `${w.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.zwo`,
                        workoutToZwo(w, profile.ftp),
                        'application/xml;charset=utf-8',
                      )
                    }
                    className="p-2 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/[0.08] text-[#c7cbd1] cursor-pointer"
                    title="Export ke .ZWO"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                  {!w.isPreset && (
                    <button
                      onClick={() => void deleteWorkout(w.id)}
                      className="p-2 rounded-lg bg-[#1a1d22] hover:bg-rose-500/15 border border-white/[0.08] text-rose-400 cursor-pointer"
                      title="Hapus Custom Workout"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* === WORKOUT DETAIL INSPECTOR MODAL === */}
      {inspecting && (() => {
        const ftp = Math.max(60, previewFtp || profile.ftp);
        const est = estimateWorkoutMetrics(inspecting, ftp);
        const meta = summarizeWorkoutPowerAndCadence(inspecting, ftp);
        const avgW = Math.round((est.avgFtpPct / 100) * ftp);

        return (
          <div
            onClick={() => setInspecting(null)}
            className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-3 sm:p-5"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-4xl rounded-xl bg-[#131518] border border-white/12 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
            >
              {/* Modal Header */}
              <div className="px-5 py-4 border-b border-white/[0.08] flex items-start justify-between gap-3">
                <div>
                  <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#f05423]">
                    {inspecting.category} · {inspecting.author}
                    {inspecting.sourceDetail ? ` · ${inspecting.sourceDetail}` : ''}
                  </div>
                  <h2 className="font-display text-2xl font-bold text-[#f4f4f2] mt-0.5">
                    {inspecting.name}
                  </h2>
                  <p className="text-xs text-[#9ca3af] mt-1 leading-relaxed">{inspecting.description}</p>
                </div>
                <button
                  onClick={() => setInspecting(null)}
                  className="p-1.5 rounded-lg text-[#8c919a] hover:text-[#f4f4f2] hover:bg-white/5 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Scrollable Body */}
              <div className="p-5 space-y-5 overflow-y-auto">
                {/* Interactive FTP Target Simulator + KPI Summary */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                  <div className="md:col-span-5 p-3.5 rounded-lg bg-[#0c0d0f] border border-white/[0.08] space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-mono uppercase text-[#8c919a]">Target FTP Acuan</span>
                      <span className="font-mono text-[#f05423] font-bold">
                        {ftp} W ({(ftp / Math.max(35, profile.weightKg)).toFixed(2)} W/kg)
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min={80}
                        max={450}
                        step={5}
                        value={ftp}
                        onChange={(e) => setPreviewFtp(Number(e.target.value))}
                        className="flex-1 accent-[#f05423] cursor-pointer"
                      />
                      <input
                        type="number"
                        min={60}
                        max={600}
                        value={ftp}
                        onChange={(e) => setPreviewFtp(Math.max(60, Math.min(600, Number(e.target.value) || 60)))}
                        className="w-16 px-2 py-1 rounded bg-[#1a1d22] border border-white/10 text-xs font-mono font-bold text-[#f4f4f2] text-right tabular-nums"
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-[#8c919a]">
                      <span>FTP profil saat ini: {profile.ftp} W</span>
                      {ftp !== profile.ftp && (
                        <button
                          onClick={() => void updateProfile({ ftp })}
                          className="text-[#f05423] hover:underline font-semibold cursor-pointer"
                        >
                          Terapkan {ftp}W ke Profil
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="md:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono">
                    <div className="p-3 rounded-lg bg-[#0c0d0f] border border-white/[0.08]">
                      <div className="text-[9px] text-[#6c727c] uppercase">Durasi</div>
                      <div className="font-display text-xl font-bold text-[#f4f4f2] tabular-nums mt-0.5">
                        {formatDuration(est.totalDurationSec)}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#0c0d0f] border border-white/[0.08]">
                      <div className="text-[9px] text-[#6c727c] uppercase">Target Avg</div>
                      <div className="font-display text-xl font-bold text-[#f4f4f2] tabular-nums mt-0.5">
                        {avgW}W
                      </div>
                      <div className="text-[10px] text-[#8c919a]">{est.avgFtpPct}% FTP</div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#0c0d0f] border border-white/[0.08]">
                      <div className="text-[9px] text-[#6c727c] uppercase">Target Peak</div>
                      <div className="font-display text-xl font-bold text-[#f05423] tabular-nums mt-0.5">
                        {meta.peakW}W
                      </div>
                      <div className="text-[10px] text-[#8c919a]">{meta.peakPct}% FTP</div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#0c0d0f] border border-white/[0.08]">
                      <div className="text-[9px] text-[#6c727c] uppercase">NP / TSS / IF</div>
                      <div className="font-display text-xl font-bold text-amber-400 tabular-nums mt-0.5">
                        {est.estimatedTSS}
                      </div>
                      <div className="text-[10px] text-[#8c919a]">NP {est.estimatedNP}W · IF {est.estimatedIF}</div>
                    </div>
                  </div>
                </div>

                {/* Full Workout Chart */}
                <WorkoutChart blocks={inspecting.blocks} ftp={ftp} height={165} />

                {/* Step-by-Step Detailed Block Breakdown */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-[#8c919a]">
                    <span>Rincian Tahapan Latihan ({inspecting.blocks.length} Blok)</span>
                    <span>Target Watt dihitung dari FTP {ftp} W</span>
                  </div>

                  <div className="rounded-lg border border-white/[0.08] overflow-hidden divide-y divide-white/[0.06] bg-[#0c0d0f]">
                    {inspecting.blocks.map((b, idx) => {
                      const isRamp = b.type === 'warmup' || b.type === 'cooldown';
                      const isInt = b.type === 'intervals';
                      const isFree = b.type === 'freeride';

                      const wStart = blockPowerToWatts(b.powerStart, b.unit, ftp);
                      const pctStart = blockPowerToFtpPct(b.powerStart, b.unit, ftp);
                      const wEnd = b.powerEnd !== undefined ? blockPowerToWatts(b.powerEnd, b.unit, ftp) : wStart;
                      const pctEnd = b.powerEnd !== undefined ? blockPowerToFtpPct(b.powerEnd, b.unit, ftp) : pctStart;
                      const wOff = b.offPower !== undefined ? blockPowerToWatts(b.offPower, b.unit, ftp) : Math.round(ftp * 0.5);
                      const pctOff = b.offPower !== undefined ? blockPowerToFtpPct(b.offPower, b.unit, ftp) : 50;

                      const zone = getPowerZoneForWatts(isRamp ? (wStart + wEnd) / 2 : wStart, ftp);
                      const cadBadge = getCadenceStyleBadge(b.cadenceTarget);
                      const totalBlockSec = isInt
                        ? (b.repeat ?? 1) * (b.durationSec + (b.offDurationSec ?? 60))
                        : b.durationSec;

                      return (
                        <div key={b.id} className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <span
                              className="w-1 self-stretch rounded-full shrink-0 mt-0.5"
                              style={{ backgroundColor: isFree ? '#64748b' : zone.color }}
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-[10px] text-[#6c727c]">
                                  {String(idx + 1).padStart(2, '0')}
                                </span>
                                <span className="text-xs font-semibold text-[#f4f4f2]">
                                  {b.label || b.type}
                                </span>
                                {!isFree && (
                                  <span
                                    className="px-1.5 py-0.2 rounded text-[9px] font-mono font-bold text-[#0c0d0f]"
                                    style={{ backgroundColor: zone.color }}
                                  >
                                    {zone.shortName}
                                  </span>
                                )}
                                {cadBadge && (
                                  <span className={`px-1.5 py-0.2 rounded border text-[10px] font-mono ${cadBadge.colorClass}`}>
                                    {cadBadge.label}
                                  </span>
                                )}
                              </div>
                              {b.cueText && (
                                <p className="text-[11px] text-[#8c919a] mt-0.5 leading-snug">{b.cueText}</p>
                              )}
                            </div>
                          </div>

                          <div className="text-left sm:text-right font-mono text-xs shrink-0 space-y-0.5 pl-3.5 sm:pl-0">
                            {isFree ? (
                              <div className="text-[#c7cbd1]">
                                Free Ride · {formatDuration(b.durationSec)}
                              </div>
                            ) : isRamp ? (
                              <>
                                <div className="text-[#f4f4f2] font-semibold tabular-nums">
                                  {wStart}W → {wEnd}W{' '}
                                  <span className="text-[#8c919a] font-normal">
                                    ({pctStart}% → {pctEnd}% FTP)
                                  </span>
                                </div>
                                <div className="text-[10px] text-[#8c919a]">
                                  Durasi {formatDuration(b.durationSec)}
                                </div>
                              </>
                            ) : isInt ? (
                              <>
                                <div className="text-[#f4f4f2] font-semibold tabular-nums">
                                  {b.repeat ?? 1}× ({formatDuration(b.durationSec)} @ {wStart}W / {pctStart}%)
                                </div>
                                <div className="text-[10px] text-[#8c919a] tabular-nums">
                                  Rest {formatDuration(b.offDurationSec ?? 60)} @ {wOff}W ({pctOff}%) · Total {formatDuration(totalBlockSec)}
                                </div>
                              </>
                            ) : (
                              <>
                                <div className="text-[#f4f4f2] font-semibold tabular-nums">
                                  {wStart}W{' '}
                                  <span className="text-[#8c919a] font-normal">({pctStart}% FTP)</span>
                                </div>
                                <div className="text-[10px] text-[#8c919a]">
                                  Durasi {formatDuration(b.durationSec)}
                                </div>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Modal Footer Actions */}
              <div className="px-5 py-3.5 border-t border-white/[0.08] bg-[#101215] flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => (inspecting.isPreset ? cloneWorkout(inspecting) : (setEditing(inspecting), setInspecting(null)))}
                    className="px-3.5 py-2 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/10 text-[#f4f4f2] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {inspecting.isPreset ? <Copy className="w-3.5 h-3.5" /> : <Edit3 className="w-3.5 h-3.5" />}
                    {inspecting.isPreset ? 'Duplikasi & Sesuaikan Power/RPM' : 'Edit Workout'}
                  </button>
                  <button
                    onClick={() =>
                      downloadTextFile(
                        `${inspecting.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.zwo`,
                        workoutToZwo(inspecting, ftp),
                        'application/xml;charset=utf-8',
                      )
                    }
                    className="px-3.5 py-2 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/10 text-[#c7cbd1] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> Export .ZWO
                  </button>
                </div>

                <button
                  onClick={() => {
                    const id = inspecting.id;
                    setInspecting(null);
                    selectWorkoutAndRide(id);
                  }}
                  className="px-5 py-2 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" /> Mulai Latihan (ERG · FTP {profile.ftp}W)
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
