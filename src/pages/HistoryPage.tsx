import { useMemo, useState } from 'react';
import {
  Activity,
  Calendar,
  Download,
  FileCode2,
  Gauge,
  Heart,
  History,
  Trash2,
  Trophy,
  Zap,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { formatDuration } from '../core/analytics';
import { HR_ZONE_SPECS, POWER_ZONE_SPECS } from '../core/zones';
import { exportActivityToTcx } from '../core/export/tcx';
import { exportActivityToFit } from '../core/export/fit';
import { LiveTelemetryChart } from '../components/LiveTelemetryChart';
import type { ActivityRecord } from '../types/cycling';

function triggerDownload(filename: string, data: BlobPart, mime: string) {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function HistoryPage() {
  const activities = useAppStore((s) => s.activities);
  const lastSavedActivityId = useAppStore((s) => s.lastSavedActivityId);
  const deleteActivity = useAppStore((s) => s.deleteActivity);

  const [selectedId, setSelectedId] = useState<string | null>(lastSavedActivityId);
  const active: ActivityRecord | undefined =
    activities.find((a) => a.id === selectedId) ?? activities[0];

  // Aggregate All-Time Max records across all saved rides
  const allTimeRecords = useMemo(() => {
    let maxPowerW = 0;
    let maxHrBpm = 0;
    let maxCadenceRpm = 0;
    let maxSpeedKmh = 0;
    let totalDistanceM = 0;
    let totalDurationSec = 0;

    for (const act of activities) {
      if (act.summary.maxPowerW > maxPowerW) maxPowerW = act.summary.maxPowerW;
      if (act.summary.maxHrBpm > maxHrBpm) maxHrBpm = act.summary.maxHrBpm;
      if (act.summary.maxCadenceRpm > maxCadenceRpm) maxCadenceRpm = act.summary.maxCadenceRpm;
      if (act.summary.maxSpeedKmh > maxSpeedKmh) maxSpeedKmh = act.summary.maxSpeedKmh;
      totalDistanceM += act.summary.distanceM;
      totalDurationSec += act.summary.durationSec;
    }

    return {
      maxPowerW,
      maxHrBpm,
      maxCadenceRpm,
      maxSpeedKmh,
      totalDistanceM,
      totalDurationSec,
    };
  }, [activities]);

  const handleExportTcx = (act: ActivityRecord) => {
    const tcx = exportActivityToTcx(act);
    const slug = act.title.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    triggerDownload(`${slug}_${act.startedAt}.tcx`, tcx, 'application/vnd.garmin.tcx+xml');
  };

  const handleExportFit = (act: ActivityRecord) => {
    const fitBytes = exportActivityToFit(act);
    const slug = act.title.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const copy = new Uint8Array(fitBytes);
    triggerDownload(`${slug}_${act.startedAt}.fit`, copy.buffer, 'application/octet-stream');
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white tracking-tight">Riwayat Latihan & Export</h1>
        <p className="text-sm text-slate-400 mt-0.5">
          Seluruh sesi tersimpan 100% offline di IndexedDB lengkap dengan nilai rata-rata & maksimum (Power, Heart Rate, Cadence, Speed). Export ke <code className="text-cyan-300">.fit</code> atau <code className="text-cyan-300">.tcx</code> kapan saja.
        </p>
      </div>

      {/* All-Time Max Records Banner */}
      {activities.length > 0 && (
        <div className="p-4 rounded-2xl bg-[#0e1628] border border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-amber-300 flex items-center gap-1.5">
              <Trophy className="w-4 h-4" /> All-Time Max Records ({activities.length} Sesi)
            </span>
            <span className="text-slate-400 tabular-nums">
              Total Jarak: <strong className="text-white">{(allTimeRecords.totalDistanceM / 1000).toFixed(1)} km</strong> • Total Waktu:{' '}
              <strong className="text-white">{formatDuration(allTimeRecords.totalDurationSec)}</strong>
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-900/90 border border-cyan-500/20">
              <div className="text-[10px] text-slate-400 uppercase flex items-center gap-1">
                <Zap className="w-3 h-3 text-cyan-400" /> Max Power
              </div>
              <div className="text-lg font-black text-cyan-300 tabular-nums mt-0.5">
                {allTimeRecords.maxPowerW > 0 ? `${allTimeRecords.maxPowerW} W` : '—'}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-900/90 border border-rose-500/20">
              <div className="text-[10px] text-slate-400 uppercase flex items-center gap-1">
                <Heart className="w-3 h-3 text-rose-400" /> Max Heart Rate
              </div>
              <div className="text-lg font-black text-rose-300 tabular-nums mt-0.5">
                {allTimeRecords.maxHrBpm > 0 ? `${allTimeRecords.maxHrBpm} BPM` : '—'}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-900/90 border border-emerald-500/20">
              <div className="text-[10px] text-slate-400 uppercase flex items-center gap-1">
                <Gauge className="w-3 h-3 text-emerald-400" /> Max Cadence
              </div>
              <div className="text-lg font-black text-emerald-300 tabular-nums mt-0.5">
                {allTimeRecords.maxCadenceRpm > 0 ? `${allTimeRecords.maxCadenceRpm} RPM` : '—'}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-900/90 border border-amber-500/20">
              <div className="text-[10px] text-slate-400 uppercase flex items-center gap-1">
                <Activity className="w-3 h-3 text-amber-400" /> Max Speed
              </div>
              <div className="text-lg font-black text-amber-300 tabular-nums mt-0.5">
                {allTimeRecords.maxSpeedKmh > 0 ? `${allTimeRecords.maxSpeedKmh.toFixed(1)} km/h` : '—'}
              </div>
            </div>
          </div>
        </div>
      )}

      {activities.length === 0 ? (
        <div className="p-12 rounded-2xl bg-[#0e1628] border border-dashed border-slate-800 text-center space-y-2">
          <History className="w-8 h-8 text-slate-600 mx-auto" />
          <div className="font-semibold text-slate-300">Belum ada riwayat latihan</div>
          <p className="text-xs text-slate-500">
            Mulai sesi di tab Cockpit (ERG Mode, SIM Mode, atau Resistance) lalu klik &ldquo;Selesai &amp; Simpan&rdquo;.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Left Activity List */}
          <div className="space-y-2.5 max-h-[75vh] overflow-y-auto pr-1">
            {activities.map((act) => {
              const isSelected = active?.id === act.id;
              return (
                <button
                  key={act.id}
                  onClick={() => setSelectedId(act.id)}
                  className={`w-full text-left p-4 rounded-2xl border transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-cyan-500/10 border-cyan-500/40'
                      : 'bg-[#0e1628] border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-slate-800 text-cyan-300">
                      {act.mode}
                    </span>
                    <span className="text-[11px] text-slate-400 flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      {new Date(act.startedAt).toLocaleDateString('id-ID', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <div className="font-semibold text-white text-sm mt-1.5 truncate">{act.title}</div>

                  {/* Row 1: Duration, Avg Power, NP, TSS */}
                  <div className="grid grid-cols-4 gap-1 mt-2.5 text-[11px] tabular-nums">
                    <div>
                      <span className="text-slate-500 block text-[9px]">DURASI</span>
                      <span className="text-slate-200 font-semibold">
                        {formatDuration(act.summary.durationSec)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[9px]">AVG W</span>
                      <span className="text-cyan-300 font-semibold">{act.summary.avgPowerW} W</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[9px]">NP</span>
                      <span className="text-amber-300 font-semibold">
                        {act.summary.normalizedPowerW} W
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[9px]">TSS</span>
                      <span className="text-emerald-300 font-semibold">{act.summary.tss}</span>
                    </div>
                  </div>

                  {/* Row 2: Max Power, Max HR, Max Cadence */}
                  <div className="grid grid-cols-3 gap-1 mt-2 pt-2 border-t border-slate-800/80 text-[10px] tabular-nums">
                    <div className="text-slate-400">
                      Max W: <strong className="text-cyan-200">{act.summary.maxPowerW} W</strong>
                    </div>
                    <div className="text-slate-400">
                      Max HR:{' '}
                      <strong className="text-rose-300">
                        {act.summary.maxHrBpm > 0 ? `${act.summary.maxHrBpm}` : '—'}
                      </strong>
                    </div>
                    <div className="text-slate-400">
                      Max RPM:{' '}
                      <strong className="text-emerald-300">
                        {act.summary.maxCadenceRpm > 0 ? `${act.summary.maxCadenceRpm}` : '—'}
                      </strong>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right Detailed Inspector */}
          {active && (
            <div className="lg:col-span-2 p-5 rounded-2xl bg-[#0e1628] border border-slate-800 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-800">
                <div>
                  <div className="text-xs text-cyan-400 font-semibold uppercase">{active.mode} Session</div>
                  <h2 className="text-xl font-bold text-white mt-0.5">{active.title}</h2>
                  <div className="text-xs text-slate-400 mt-1">
                    {new Date(active.startedAt).toLocaleString('id-ID')} • FTP saat latihan: {active.ftpAtRide} W
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => handleExportFit(active)}
                    className="px-3.5 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> Export .FIT
                  </button>
                  <button
                    onClick={() => handleExportTcx(active)}
                    className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-emerald-400" /> Export .TCX
                  </button>
                  <button
                    onClick={() => {
                      void deleteActivity(active.id);
                      setSelectedId(null);
                    }}
                    className="p-2 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 hover:bg-rose-500/25 cursor-pointer"
                    title="Hapus aktivitas"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Dedicated Avg & Max Cards for Power, Heart Rate, Cadence, Speed */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3.5 rounded-xl bg-slate-900/90 border border-cyan-500/25">
                  <div className="text-[10px] text-cyan-400 uppercase font-semibold flex items-center gap-1">
                    <Zap className="w-3 h-3" /> Power (Watt)
                  </div>
                  <div className="mt-1.5 flex items-baseline justify-between">
                    <span className="text-slate-400 text-[11px]">Avg</span>
                    <span className="text-base font-bold text-white tabular-nums">{active.summary.avgPowerW} W</span>
                  </div>
                  <div className="mt-0.5 flex items-baseline justify-between">
                    <span className="text-slate-400 text-[11px]">Max</span>
                    <span className="text-base font-black text-cyan-300 tabular-nums">{active.summary.maxPowerW} W</span>
                  </div>
                  <div className="mt-0.5 flex items-baseline justify-between border-t border-slate-800 pt-1">
                    <span className="text-slate-500 text-[10px]">NP</span>
                    <span className="text-xs font-bold text-yellow-300 tabular-nums">{active.summary.normalizedPowerW} W</span>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-900/90 border border-rose-500/25">
                  <div className="text-[10px] text-rose-400 uppercase font-semibold flex items-center gap-1">
                    <Heart className="w-3 h-3" /> Heart Rate
                  </div>
                  <div className="mt-1.5 flex items-baseline justify-between">
                    <span className="text-slate-400 text-[11px]">Avg</span>
                    <span className="text-base font-bold text-white tabular-nums">
                      {active.summary.avgHrBpm > 0 ? `${active.summary.avgHrBpm} bpm` : '—'}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-baseline justify-between">
                    <span className="text-slate-400 text-[11px]">Max</span>
                    <span className="text-base font-black text-rose-300 tabular-nums">
                      {active.summary.maxHrBpm > 0 ? `${active.summary.maxHrBpm} bpm` : '—'}
                    </span>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-900/90 border border-emerald-500/25">
                  <div className="text-[10px] text-emerald-400 uppercase font-semibold flex items-center gap-1">
                    <Gauge className="w-3 h-3" /> Cadence
                  </div>
                  <div className="mt-1.5 flex items-baseline justify-between">
                    <span className="text-slate-400 text-[11px]">Avg</span>
                    <span className="text-base font-bold text-white tabular-nums">
                      {active.summary.avgCadenceRpm > 0 ? `${active.summary.avgCadenceRpm} rpm` : '—'}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-baseline justify-between">
                    <span className="text-slate-400 text-[11px]">Max</span>
                    <span className="text-base font-black text-emerald-300 tabular-nums">
                      {active.summary.maxCadenceRpm > 0 ? `${active.summary.maxCadenceRpm} rpm` : '—'}
                    </span>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-900/90 border border-amber-500/25">
                  <div className="text-[10px] text-amber-400 uppercase font-semibold flex items-center gap-1">
                    <Activity className="w-3 h-3" /> Speed
                  </div>
                  <div className="mt-1.5 flex items-baseline justify-between">
                    <span className="text-slate-400 text-[11px]">Avg</span>
                    <span className="text-base font-bold text-white tabular-nums">
                      {active.summary.avgSpeedKmh.toFixed(1)} km/h
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-baseline justify-between">
                    <span className="text-slate-400 text-[11px]">Max</span>
                    <span className="text-base font-black text-amber-300 tabular-nums">
                      {active.summary.maxSpeedKmh.toFixed(1)} km/h
                    </span>
                  </div>
                </div>
              </div>

              {/* Secondary Session KPI Row */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                {[
                  { label: 'Durasi', val: formatDuration(active.summary.durationSec), cls: 'text-white' },
                  { label: 'Jarak', val: `${(active.summary.distanceM / 1000).toFixed(2)} km`, cls: 'text-cyan-300' },
                  { label: 'Elevation Gain', val: `+${active.summary.elevationGainM} m`, cls: 'text-emerald-300' },
                  { label: 'Work / Energy', val: `${active.summary.totalWorkKj} kJ`, cls: 'text-amber-300' },
                  { label: 'IF / TSS', val: `${active.summary.intensityFactor} / ${active.summary.tss}`, cls: 'text-yellow-300' },
                ].map((k) => (
                  <div key={k.label} className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800/80">
                    <div className="text-[10px] text-slate-500 uppercase">{k.label}</div>
                    <div className={`text-sm font-bold mt-0.5 tabular-nums ${k.cls}`}>{k.val}</div>
                  </div>
                ))}
              </div>

              {/* Full Ride Telemetry Graph */}
              <LiveTelemetryChart points={active.points} showAll height={180} />

              {/* Time in Zones */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                    <Zap className="w-3.5 h-3.5 text-cyan-400" /> Time in Power Zones
                  </div>
                  {POWER_ZONE_SPECS.map((z, idx) => {
                    const sec = active.summary.powerZoneSeconds[idx] ?? 0;
                    const pct = active.summary.durationSec > 0 ? (sec / active.summary.durationSec) * 100 : 0;
                    return (
                      <div key={z.zone} className="flex items-center gap-2 text-xs">
                        <span className="w-7 font-bold text-slate-300">{z.shortName}</span>
                        <div className="flex-1 h-2.5 bg-slate-900 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${pct}%`, backgroundColor: z.color }}
                          />
                        </div>
                        <span className="w-16 text-right text-slate-400 tabular-nums">
                          {formatDuration(sec)}
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-300">Time in Heart Rate Zones</div>
                  {HR_ZONE_SPECS.map((z, idx) => {
                    const sec = active.summary.hrZoneSeconds[idx] ?? 0;
                    const totalHrSec = active.summary.hrZoneSeconds.reduce((a, b) => a + b, 0);
                    const pct = totalHrSec > 0 ? (sec / totalHrSec) * 100 : 0;
                    return (
                      <div key={z.zone} className="flex items-center gap-2 text-xs">
                        <span className="w-7 font-bold text-slate-300">{z.shortName}</span>
                        <div className="flex-1 h-2.5 bg-slate-900 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${pct}%`, backgroundColor: z.color }}
                          />
                        </div>
                        <span className="w-16 text-right text-slate-400 tabular-nums">
                          {formatDuration(sec)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
