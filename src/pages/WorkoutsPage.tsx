import { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  Edit3,
  Play,
  Plus,
  Save,
  Search,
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
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-white/[0.08] pb-4">
          <div>
            <div className="text-[11px] font-mono uppercase tracking-[0.16em] text-[#f05423]">ERG Authoring</div>
            <h1 className="font-display text-3xl font-bold uppercase tracking-tight text-[#f4f4f2]">
              Custom Workout Builder
            </h1>
            <p className="text-xs text-[#8c919a] mt-0.5">
              Susun blok latihan mandiri dengan durasi, target % FTP / Watt, interval, dan instruksi.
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
            <div className="grid grid-cols-3 gap-2 pt-3 border-t border-white/[0.07]">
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
                <div className="text-[10px] font-mono uppercase text-[#6c727c]">Est. IF</div>
                <div className="font-display text-xl font-bold text-[#f05423] tabular-nums">
                  {est.estimatedIF}
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-2 p-4 rounded-xl bg-[#131518] border border-white/[0.08] flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between text-[11px] font-mono text-[#8c919a]">
              <span>LIVE PREVIEW · FTP {profile.ftp}W</span>
              <span>Avg {est.avgFtpPct}% FTP · NP ~{est.estimatedNP}W</span>
            </div>
            <WorkoutChart blocks={editing.blocks} ftp={profile.ftp} height={175} />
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
                      </div>
                    </>
                  )}

                  <div>
                    <label className="block text-[#8c919a] mb-1">Target RPM</label>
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
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2] font-mono tabular-nums"
                    />
                  </div>
                </div>

                <input
                  type="text"
                  value={block.cueText ?? ''}
                  onChange={(e) => updateBlock(block.id, { cueText: e.target.value || undefined })}
                  placeholder="Instruksi / catatan layar saat blok ini aktif (opsional)..."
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
            Structured ERG Library · {workouts.length} Sessions
          </div>
          <h1 className="font-display text-3xl font-bold uppercase tracking-tight text-[#f4f4f2] mt-0.5">
            Workouts &amp; Builder
          </h1>
          <p className="text-xs text-[#8c919a] mt-1">
            Pilih program latihan terstruktur untuk ERG Mode, buat custom workout sendiri, atau import file .zwo / .json.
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
                  <div className="text-[10px] font-mono uppercase tracking-[0.12em] text-[#8c919a]">
                    <span className="text-[#f05423]">{w.category}</span> · {sourceLabel}
                  </div>
                  <h3 className="font-semibold text-[#f4f4f2] text-base mt-1">{w.name}</h3>
                  {w.sourceDetail && (
                    <div className="text-[11px] text-[#6c727c] mt-0.5 truncate">{w.sourceDetail}</div>
                  )}
                </div>

                <WorkoutChart blocks={w.blocks} ftp={profile.ftp} height={92} compact />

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
                  onClick={() => selectWorkoutAndRide(w.id)}
                  className="flex-1 px-3.5 py-2 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" /> Mulai (ERG)
                </button>

                <div className="flex items-center gap-1">
                  <button
                    onClick={() => (w.isPreset ? cloneWorkout(w) : setEditing(w))}
                    className="p-2 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/[0.08] text-[#c7cbd1] cursor-pointer"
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
    </div>
  );
}
