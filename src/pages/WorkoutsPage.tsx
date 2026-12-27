import { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Copy,
  Download,
  Edit3,
  Play,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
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
import { formatDuration } from '../core/analytics';
import { parseZwoToWorkout, workoutToZwo } from '../core/workout/zwo';
import { WorkoutChart } from '../components/WorkoutChart';

const SOURCE_OPTIONS: Array<{ id: WorkoutSource | 'all'; label: string }> = [
  { id: 'all', label: 'Semua Sumber' },
  { id: 'book_emily_furia', label: 'Buku Emily Furia' },
  { id: 'popular_classic', label: 'Populer / Klasik' },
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
      return { id, type: 'steady', label: 'Steady State', durationSec: 600, unit: 'ftpPct', powerStart: 0.80, cadenceTarget: 88 };
  }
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
  const selectWorkoutAndRide = useAppStore((s) => s.selectWorkoutAndRide);
  const showToast = useAppStore((s) => s.showToast);

  const [categoryFilter, setCategoryFilter] = useState<WorkoutCategory | 'all'>('all');
  const [sourceFilter, setSourceFilter] = useState<WorkoutSource | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [editing, setEditing] = useState<Workout | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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
    setEditing({
      id: `custom-${now}-${Math.random().toString(36).slice(2, 6)}`,
      name: 'Custom Latihan Baru',
      description: 'Latihan mandiri custom durasi dan zona daya.',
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

  // Builder helpers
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
    const est = estimateWorkoutMetrics(editing, profile.ftp);

    return (
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-white">Custom Workout Builder</h1>
            <p className="text-xs text-slate-400">
              Susun blok latihan mandiri dengan durasi, target % FTP / Watt, interval, dan instruksi sendiri.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setEditing(null)}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <X className="w-4 h-4" /> Batal
            </button>
            <button
              onClick={() => void handleSaveEditor(false)}
              className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Save className="w-4 h-4" /> Simpan
            </button>
            <button
              onClick={() => void handleSaveEditor(true)}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-4 h-4" /> Simpan & Mulai
            </button>
          </div>
        </div>

        {/* Metadata & Live Preview */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="p-4 rounded-2xl bg-[#0e1628] border border-slate-800 space-y-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Nama Latihan</label>
              <input
                type="text"
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white focus:outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Deskripsi</label>
              <textarea
                rows={2}
                value={editing.description}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
              />
            </div>
            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-800 text-center">
              <div className="p-2 rounded-xl bg-slate-900/90">
                <div className="text-[10px] text-slate-400">DURASI</div>
                <div className="text-sm font-bold text-white tabular-nums">
                  {formatDuration(est.totalDurationSec)}
                </div>
              </div>
              <div className="p-2 rounded-xl bg-slate-900/90">
                <div className="text-[10px] text-slate-400">EST. TSS</div>
                <div className="text-sm font-bold text-amber-300 tabular-nums">{est.estimatedTSS}</div>
              </div>
              <div className="p-2 rounded-xl bg-slate-900/90">
                <div className="text-[10px] text-slate-400">EST. IF</div>
                <div className="text-sm font-bold text-cyan-300 tabular-nums">{est.estimatedIF}</div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-2 p-4 rounded-2xl bg-[#0e1628] border border-slate-800 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Live Workout Preview (FTP {profile.ftp} W)
              </span>
              <span className="text-xs text-slate-400">
                Avg {est.avgFtpPct}% FTP • NP ~{est.estimatedNP} W
              </span>
            </div>
            <WorkoutChart blocks={editing.blocks} ftp={profile.ftp} height={180} />
            <div className="flex flex-wrap gap-2">
              {(['warmup', 'steady', 'intervals', 'freeride', 'cooldown'] as WorkoutBlockType[]).map((t) => (
                <button
                  key={t}
                  onClick={() =>
                    setEditing({ ...editing, blocks: [...editing.blocks, createEmptyBlock(t)] })
                  }
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-cyan-400" />
                  {t === 'warmup'
                    ? 'Warmup Ramp'
                    : t === 'steady'
                      ? 'Steady Block'
                      : t === 'intervals'
                        ? 'Intervals (On/Off)'
                        : t === 'freeride'
                          ? 'Free Ride'
                          : 'Cooldown Ramp'}
                </button>
              ))}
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

            const switchUnit = (newUnit: PowerTargetUnit) => {
              if (newUnit === block.unit) return;
              const convert = (val: number) =>
                newUnit === 'watts'
                  ? Math.round(val * profile.ftp)
                  : Number((val / Math.max(50, profile.ftp)).toFixed(2));
              updateBlock(block.id, {
                unit: newUnit,
                powerStart: convert(block.powerStart),
                powerEnd: block.powerEnd !== undefined ? convert(block.powerEnd) : undefined,
                offPower: block.offPower !== undefined ? convert(block.offPower) : undefined,
              });
            };

            return (
              <div
                key={block.id}
                className="p-4 rounded-2xl bg-[#0e1628] border border-slate-800 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="w-6 h-6 rounded-lg bg-slate-800 text-xs font-bold text-cyan-300 flex items-center justify-center">
                      {index + 1}
                    </span>
                    <span className="px-2 py-0.5 text-[11px] font-semibold uppercase rounded bg-cyan-500/15 text-cyan-300">
                      {block.type}
                    </span>
                    <input
                      type="text"
                      value={block.label ?? ''}
                      onChange={(e) => updateBlock(block.id, { label: e.target.value })}
                      placeholder="Label blok"
                      className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-sm text-white w-44 focus:outline-none focus:border-cyan-500"
                    />
                  </div>

                  <div className="flex items-center gap-1.5">
                    {!isFreeRide && (
                      <div className="inline-flex rounded-lg bg-slate-900 border border-slate-700 p-0.5 text-[11px] mr-2">
                        <button
                          onClick={() => switchUnit('ftpPct')}
                          className={`px-2 py-0.5 rounded-md cursor-pointer ${
                            block.unit === 'ftpPct' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-400'
                          }`}
                        >
                          % FTP
                        </button>
                        <button
                          onClick={() => switchUnit('watts')}
                          className={`px-2 py-0.5 rounded-md cursor-pointer ${
                            block.unit === 'watts' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-400'
                          }`}
                        >
                          Watt
                        </button>
                      </div>
                    )}
                    <button
                      onClick={() => moveBlock(index, -1)}
                      disabled={index === 0}
                      className="p-1.5 rounded-lg bg-slate-800 text-slate-300 disabled:opacity-30 cursor-pointer"
                      title="Geser ke atas"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => moveBlock(index, 1)}
                      disabled={index === editing.blocks.length - 1}
                      className="p-1.5 rounded-lg bg-slate-800 text-slate-300 disabled:opacity-30 cursor-pointer"
                      title="Geser ke bawah"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => duplicateBlock(index)}
                      className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-cyan-300 cursor-pointer"
                      title="Duplikasi blok"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => removeBlock(block.id)}
                      disabled={editing.blocks.length <= 1}
                      className="p-1.5 rounded-lg bg-slate-800 text-rose-400 disabled:opacity-30 cursor-pointer"
                      title="Hapus blok"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Controls Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                  {/* Duration Min + Sec */}
                  <div>
                    <label className="block text-slate-400 mb-1">
                      {isIntervals ? 'Durasi Work (m:s)' : 'Durasi (m:s)'}
                    </label>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={0}
                        max={240}
                        value={mins}
                        onChange={(e) =>
                          updateBlock(block.id, {
                            durationSec: Math.max(5, Number(e.target.value) * 60 + secs),
                          })
                        }
                        className="w-16 px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white tabular-nums"
                      />
                      <span className="text-slate-500">:</span>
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
                        className="w-14 px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white tabular-nums"
                      />
                    </div>
                  </div>

                  {/* Primary / Start Power */}
                  {!isFreeRide && (
                    <div>
                      <label className="block text-slate-400 mb-1">
                        {isRamp ? 'Power Awal' : isIntervals ? 'Power Work' : 'Target Power'} ({block.unit === 'ftpPct' ? '% FTP' : 'W'})
                      </label>
                      <input
                        type="number"
                        min={block.unit === 'ftpPct' ? 25 : 40}
                        max={block.unit === 'ftpPct' ? 250 : 1200}
                        value={displayPowerVal(block.powerStart)}
                        onChange={(e) =>
                          updateBlock(block.id, { powerStart: parsePowerInput(Number(e.target.value)) })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white tabular-nums"
                      />
                    </div>
                  )}

                  {/* End Power for Warmup/Cooldown */}
                  {isRamp && (
                    <div>
                      <label className="block text-slate-400 mb-1">
                        Power Akhir ({block.unit === 'ftpPct' ? '% FTP' : 'W'})
                      </label>
                      <input
                        type="number"
                        min={block.unit === 'ftpPct' ? 25 : 40}
                        max={block.unit === 'ftpPct' ? 250 : 1200}
                        value={displayPowerVal(block.powerEnd ?? block.powerStart)}
                        onChange={(e) =>
                          updateBlock(block.id, { powerEnd: parsePowerInput(Number(e.target.value)) })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white tabular-nums"
                      />
                    </div>
                  )}

                  {/* Interval-specific controls */}
                  {isIntervals && (
                    <>
                      <div>
                        <label className="block text-slate-400 mb-1">Pengulangan (x)</label>
                        <input
                          type="number"
                          min={1}
                          max={30}
                          value={block.repeat ?? 3}
                          onChange={(e) =>
                            updateBlock(block.id, { repeat: Math.max(1, Number(e.target.value)) })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-400 mb-1">Durasi Rest (m:s)</label>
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
                            className="w-16 px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white tabular-nums"
                          />
                          <span className="text-slate-500">:</span>
                          <input
                            type="number"
                            min={0}
                            max={59}
                            value={offSecs}
                            onChange={(e) =>
                              updateBlock(block.id, {
                                offDurationSec: Math.max(5, offMins * 60 + Math.min(59, Math.max(0, Number(e.target.value)))),
                              })
                            }
                            className="w-14 px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white tabular-nums"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-slate-400 mb-1">
                          Power Rest ({block.unit === 'ftpPct' ? '% FTP' : 'W'})
                        </label>
                        <input
                          type="number"
                          min={block.unit === 'ftpPct' ? 25 : 40}
                          max={block.unit === 'ftpPct' ? 150 : 600}
                          value={displayPowerVal(block.offPower ?? (block.unit === 'ftpPct' ? 0.5 : 100))}
                          onChange={(e) =>
                            updateBlock(block.id, { offPower: parsePowerInput(Number(e.target.value)) })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white tabular-nums"
                        />
                      </div>
                    </>
                  )}

                  {/* Cadence Target */}
                  <div>
                    <label className="block text-slate-400 mb-1">Target Cadence (RPM)</label>
                    <input
                      type="number"
                      min={0}
                      max={140}
                      placeholder="Opsional"
                      value={block.cadenceTarget ?? ''}
                      onChange={(e) =>
                        updateBlock(block.id, {
                          cadenceTarget: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white tabular-nums"
                    />
                  </div>
                </div>

                {/* Cue text */}
                <div>
                  <input
                    type="text"
                    value={block.cueText ?? ''}
                    onChange={(e) => updateBlock(block.id, { cueText: e.target.value || undefined })}
                    placeholder="Instruksi / catatan layar saat blok ini aktif (opsional)..."
                    className="w-full px-3 py-1.5 rounded-lg bg-slate-900/70 border border-slate-800 text-xs text-slate-300 focus:outline-none focus:border-cyan-500"
                  />
                </div>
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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight">Workouts & Custom Builder</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Pilih program latihan terstruktur untuk ERG Mode, buat latihan custom sendiri, atau import file <code className="text-cyan-300">.zwo</code> / <code className="text-cyan-300">.json</code>.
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
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-4 h-4 text-cyan-400" /> Import .ZWO / .JSON
          </button>
          <button
            onClick={startNewWorkout}
            className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Buat Custom Workout
          </button>
        </div>
      </div>

      {/* Source Tabs + Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {SOURCE_OPTIONS.map((src) => (
            <button
              key={src.id}
              onClick={() => setSourceFilter(src.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                sourceFilter === src.id
                  ? 'bg-indigo-500/20 border-indigo-400/50 text-indigo-200'
                  : 'bg-[#0e1628] border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              {src.id === 'book_emily_furia' && <BookOpen className="w-3.5 h-3.5 text-amber-400" />}
              {src.id === 'popular_classic' && <Sparkles className="w-3.5 h-3.5 text-cyan-400" />}
              {src.label}
            </button>
          ))}
        </div>

        <div className="relative md:w-64">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={`Cari di ${workouts.length} workout...`}
            className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-cyan-500"
          />
        </div>
      </div>

      {/* Category Filter Pills */}
      <div className="flex flex-wrap gap-1.5">
        {CATEGORY_OPTIONS.map((cat) => (
          <button
            key={cat.id}
            onClick={() => setCategoryFilter(cat.id)}
            className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
              categoryFilter === cat.id
                ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-300'
                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {/* Workout Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {filtered.map((w) => {
          const est = estimateWorkoutMetrics(w, profile.ftp);
          return (
            <div
              key={w.id}
              className="p-4 rounded-2xl bg-[#0e1628] border border-slate-800 hover:border-slate-700 transition-colors flex flex-col justify-between gap-4"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2 py-0.5 text-[10px] font-semibold uppercase rounded bg-slate-800 text-cyan-300">
                        {w.category}
                      </span>
                      {w.source === 'book_emily_furia' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded bg-amber-500/15 text-amber-300 border border-amber-500/25">
                          <BookOpen className="w-2.5 h-2.5" /> Big Book of Bicycling
                        </span>
                      )}
                      {w.source === 'popular_classic' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded bg-indigo-500/15 text-indigo-300">
                          <Sparkles className="w-2.5 h-2.5" /> Populer
                        </span>
                      )}
                      {!w.isPreset && (
                        <span className="px-2 py-0.5 text-[10px] font-semibold uppercase rounded bg-emerald-500/15 text-emerald-300">
                          Custom
                        </span>
                      )}
                    </div>
                    <h3 className="font-semibold text-white text-base mt-1.5">{w.name}</h3>
                    {w.sourceDetail && (
                      <div className="text-[10px] text-slate-500 mt-0.5">{w.sourceDetail}</div>
                    )}
                  </div>
                </div>

                <WorkoutChart blocks={w.blocks} ftp={profile.ftp} height={96} compact />

                <p className="text-xs text-slate-400 line-clamp-2">{w.description}</p>

                <div className="grid grid-cols-3 gap-2 text-center text-xs bg-slate-900/80 rounded-xl p-2 border border-slate-800/80">
                  <div>
                    <div className="text-[10px] text-slate-500">DURASI</div>
                    <div className="font-bold text-white tabular-nums">{formatDuration(est.totalDurationSec)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">TSS</div>
                    <div className="font-bold text-amber-300 tabular-nums">{est.estimatedTSS}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">IF</div>
                    <div className="font-bold text-cyan-300 tabular-nums">{est.estimatedIF}</div>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                <button
                  onClick={() => selectWorkoutAndRide(w.id)}
                  className="flex-1 px-3.5 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" /> Latihan (ERG)
                </button>

                <div className="flex items-center gap-1">
                  <button
                    onClick={() => (w.isPreset ? cloneWorkout(w) : setEditing(w))}
                    className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                    title={w.isPreset ? 'Duplikasi & Modifikasi' : 'Edit Workout'}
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
                    className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                    title="Export ke .ZWO (Zwift XML)"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                  {!w.isPreset && (
                    <button
                      onClick={() => void deleteWorkout(w.id)}
                      className="p-2 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-rose-400 cursor-pointer"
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
    </div>
  );
}
