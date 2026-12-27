import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileCode2,
  History,
  Loader2,
  MapPin,
  Save,
  Trash2,
  Trophy,
  UploadCloud,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { formatDuration } from '../core/analytics';
import { HR_ZONE_SPECS, POWER_ZONE_SPECS } from '../core/zones';
import { exportActivityToTcx } from '../core/export/tcx';
import { exportActivityToFit } from '../core/export/fit';
import { exportActivityToGpx } from '../core/export/gpx';
import {
  buildPreviewRouteFromActivity,
  enrichActivityWithRouteGps,
  findBestGpsRouteForActivity,
  inspectActivityGps,
  routeHasGps,
} from '../core/export/gpsEnricher';
import { LiveTelemetryChart } from '../components/LiveTelemetryChart';
import { RouteMapView } from '../components/RouteMapView';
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
  const routes = useAppStore((s) => s.routes);
  const isOnline = useAppStore((s) => s.isOnline);
  const profile = useAppStore((s) => s.profile);
  const lastSavedActivityId = useAppStore((s) => s.lastSavedActivityId);
  const deleteActivity = useAppStore((s) => s.deleteActivity);
  const attachRouteGpsToActivity = useAppStore((s) => s.attachRouteGpsToActivity);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const uploadActivityToIntervals = useAppStore((s) => s.uploadActivityToIntervals);
  const intervalsUploadingActivityId = useAppStore((s) => s.intervalsUploadingActivityId);
  const intervalsUploadStage = useAppStore((s) => s.intervalsUploadStage);
  const uploadActivityToStrava = useAppStore((s) => s.uploadActivityToStrava);
  const stravaUploadingActivityId = useAppStore((s) => s.stravaUploadingActivityId);
  const stravaUploadStage = useAppStore((s) => s.stravaUploadStage);

  const intervalsConnected = Boolean(profile.intervals?.apiKey && profile.intervals?.connectedAt);
  const stravaConnected = Boolean(profile.strava?.accessToken && profile.strava?.refreshToken);

  const [selectedId, setSelectedId] = useState<string | null>(lastSavedActivityId);
  const [overrideRouteByAct, setOverrideRouteByAct] = useState<Record<string, string>>({});
  const [showMapPreview, setShowMapPreview] = useState<boolean>(true);
  const active: ActivityRecord | undefined =
    activities.find((a) => a.id === selectedId) ?? activities[0];

  const gpsRoutes = useMemo(() => routes.filter(routeHasGps), [routes]);

  const activeGpsInfo = useMemo(() => {
    if (!active) return null;
    const rawStatus = inspectActivityGps(active);
    const chosenRouteId = overrideRouteByAct[active.id];
    const matchedRoute =
      (chosenRouteId ? gpsRoutes.find((r) => r.id === chosenRouteId) : undefined) ??
      findBestGpsRouteForActivity(active, routes);

    // If user explicitly picked a non-empty override route OR activity has no moving GPS, project GPS onto route!
    const needsProjection = Boolean(chosenRouteId) || !rawStatus.hasMovement;
    const exportActivity =
      needsProjection && matchedRoute ? enrichActivityWithRouteGps(active, matchedRoute) : active;
    const exportStatus = inspectActivityGps(exportActivity);
    const previewRoute = buildPreviewRouteFromActivity(exportActivity);

    return {
      rawStatus,
      exportStatus,
      exportActivity,
      matchedRoute,
      projected: needsProjection && Boolean(matchedRoute),
      previewRoute,
    };
  }, [active, gpsRoutes, overrideRouteByAct, routes]);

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
    const resolved = activeGpsInfo && active?.id === act.id ? activeGpsInfo.exportActivity : act;
    const tcx = exportActivityToTcx(resolved);
    const slug = resolved.title.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    triggerDownload(`${slug}_${resolved.startedAt}.tcx`, tcx, 'application/vnd.garmin.tcx+xml');
  };

  const handleExportGpx = (act: ActivityRecord) => {
    const resolved = activeGpsInfo && active?.id === act.id ? activeGpsInfo.exportActivity : act;
    const gpx = exportActivityToGpx(resolved);
    const slug = resolved.title.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    triggerDownload(`${slug}_${resolved.startedAt}.gpx`, gpx, 'application/gpx+xml');
  };

  const handleExportFit = (act: ActivityRecord) => {
    const resolved = activeGpsInfo && active?.id === act.id ? activeGpsInfo.exportActivity : act;
    const fitBytes = exportActivityToFit(resolved);
    const slug = resolved.title.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const copy = new Uint8Array(fitBytes);
    triggerDownload(`${slug}_${resolved.startedAt}.fit`, copy.buffer, 'application/octet-stream');
  };

  const handleQuickStravaFreeUpload = (act: ActivityRecord) => {
    handleExportFit(act);
    window.open('https://www.strava.com/upload/select', '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-white/[0.08] pb-4">
        <div className="text-[11px] font-mono uppercase tracking-[0.16em] text-[#f05423]">
          Offline Activity Archive · {activities.length} Sessions
        </div>
        <h1 className="font-display text-3xl font-bold uppercase tracking-tight text-[#f4f4f2] mt-0.5">
          Riwayat Latihan &amp; Export
        </h1>
        <p className="text-xs text-[#8c919a] mt-1">
          Seluruh sesi tersimpan 100% offline di IndexedDB dengan ringkasan daya, detak jantung, cadence, dan export .fit / .tcx.
        </p>
      </div>

      {/* All-Time Records Strip */}
      {activities.length > 0 && (
        <div className="p-4 rounded-xl bg-[#131518] border border-white/[0.08] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
            <span className="text-[#f4f4f2] flex items-center gap-1.5 uppercase tracking-wider text-[11px]">
              <Trophy className="w-3.5 h-3.5 text-[#f05423]" /> All-Time Peaks
            </span>
            <span className="text-[#8c919a] tabular-nums">
              {(allTimeRecords.totalDistanceM / 1000).toFixed(1)} km · {formatDuration(allTimeRecords.totalDurationSec)}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 border-t border-white/[0.07]">
            <div>
              <div className="text-[10px] font-mono uppercase text-[#6c727c]">Max Power</div>
              <div className="font-display text-3xl font-bold text-[#f4f4f2] tabular-nums">
                {allTimeRecords.maxPowerW > 0 ? `${allTimeRecords.maxPowerW}` : '—'}
                <span className="text-xs font-mono text-[#8c919a] ml-1">W</span>
              </div>
            </div>
            <div>
              <div className="text-[10px] font-mono uppercase text-[#6c727c]">Max Heart Rate</div>
              <div className="font-display text-3xl font-bold text-[#f4f4f2] tabular-nums">
                {allTimeRecords.maxHrBpm > 0 ? `${allTimeRecords.maxHrBpm}` : '—'}
                <span className="text-xs font-mono text-[#8c919a] ml-1">BPM</span>
              </div>
            </div>
            <div>
              <div className="text-[10px] font-mono uppercase text-[#6c727c]">Max Cadence</div>
              <div className="font-display text-3xl font-bold text-[#f4f4f2] tabular-nums">
                {allTimeRecords.maxCadenceRpm > 0 ? `${allTimeRecords.maxCadenceRpm}` : '—'}
                <span className="text-xs font-mono text-[#8c919a] ml-1">RPM</span>
              </div>
            </div>
            <div>
              <div className="text-[10px] font-mono uppercase text-[#6c727c]">Max Speed</div>
              <div className="font-display text-3xl font-bold text-[#f4f4f2] tabular-nums">
                {allTimeRecords.maxSpeedKmh > 0 ? allTimeRecords.maxSpeedKmh.toFixed(1) : '—'}
                <span className="text-xs font-mono text-[#8c919a] ml-1">km/h</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {activities.length === 0 ? (
        <div className="p-12 rounded-xl bg-[#131518] border border-dashed border-white/10 text-center space-y-2">
          <History className="w-7 h-7 text-[#6c727c] mx-auto" />
          <div className="font-semibold text-[#f4f4f2] text-sm">Belum ada riwayat latihan</div>
          <p className="text-xs text-[#8c919a]">
            Mulai sesi di tab Cockpit lalu klik &ldquo;Selesai &amp; Simpan&rdquo;.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Activity List */}
          <div className="space-y-2 lg:max-h-[75vh] lg:overflow-y-auto lg:pr-1">
            {activities.map((act) => {
              const isSelected = active?.id === act.id;
              return (
                <button
                  key={act.id}
                  onClick={() => setSelectedId(act.id)}
                  className={`w-full text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#191c22] border-[#f05423]'
                      : 'bg-[#131518] border-white/[0.08] hover:border-white/20'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                    <span className="flex items-center gap-1.5">
                      <span className="uppercase text-[#f05423]">{act.mode}</span>
                      {act.intervalsUrl && (
                        <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-bold">
                          ICU ✓
                        </span>
                      )}
                      {act.stravaUrl && (
                        <span className="px-1.5 py-0.2 rounded bg-[#fc4c02]/20 text-[#fc4c02] text-[9px] font-bold">
                          STRAVA ✓
                        </span>
                      )}
                    </span>
                    <span className="text-[#8c919a]">
                      {new Date(act.startedAt).toLocaleDateString('id-ID', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <div className="font-semibold text-[#f4f4f2] text-sm mt-1 truncate">{act.title}</div>

                  <div className="grid grid-cols-4 gap-1 mt-2.5 font-mono text-[11px] tabular-nums">
                    <div>
                      <span className="text-[#6c727c] block text-[9px]">DUR</span>
                      <span className="text-[#f4f4f2]">{formatDuration(act.summary.durationSec)}</span>
                    </div>
                    <div>
                      <span className="text-[#6c727c] block text-[9px]">AVG</span>
                      <span className="text-[#f4f4f2]">{act.summary.avgPowerW}W</span>
                    </div>
                    <div>
                      <span className="text-[#6c727c] block text-[9px]">NP</span>
                      <span className="text-amber-400">{act.summary.normalizedPowerW}W</span>
                    </div>
                    <div>
                      <span className="text-[#6c727c] block text-[9px]">TSS</span>
                      <span className="text-[#f4f4f2]">{act.summary.tss}</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right Detailed Inspector */}
          {active && (
            <div className="lg:col-span-2 p-5 rounded-xl bg-[#131518] border border-white/[0.08] space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-white/[0.08]">
                <div>
                  <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#f05423]">
                    {active.mode} Session
                  </div>
                  <h2 className="text-xl font-semibold text-[#f4f4f2] mt-0.5">{active.title}</h2>
                  <div className="text-xs font-mono text-[#8c919a] mt-1">
                    {new Date(active.startedAt).toLocaleString('id-ID')} · FTP {active.ftpAtRide} W
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Primary: Intervals.icu Free Official API Upload */}
                  {active.intervalsUrl ? (
                    <a
                      href={active.intervalsUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3.5 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/45 text-emerald-300 font-semibold text-xs inline-flex items-center gap-1.5"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Lihat di Intervals.icu <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : intervalsConnected ? (
                    <button
                      onClick={() => void uploadActivityToIntervals(active.id)}
                      disabled={intervalsUploadingActivityId !== null}
                      className="px-3.5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#0c0d0f] font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {intervalsUploadingActivityId === active.id ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" /> {intervalsUploadStage || 'Mengunggah...'}
                        </>
                      ) : (
                        <>
                          <UploadCloud className="w-3.5 h-3.5" /> Upload Intervals.icu
                        </>
                      )}
                    </button>
                  ) : (
                    <button
                      onClick={() => setActiveTab('profile')}
                      className="px-3.5 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                      title="Hubungkan Intervals.icu (Gratis) di menu Profil untuk auto-upload 1-klik"
                    >
                      <UploadCloud className="w-3.5 h-3.5" /> Hubungkan Intervals.icu
                    </button>
                  )}

                  {/* Secondary: Strava Direct API (if connected) OR Free 1-Click Strava Web Upload */}
                  {active.stravaUrl ? (
                    <a
                      href={active.stravaUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3 py-2 rounded-lg bg-[#fc4c02]/15 hover:bg-[#fc4c02]/25 border border-[#fc4c02]/45 text-[#fc4c02] font-semibold text-xs inline-flex items-center gap-1.5"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Strava <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : stravaConnected ? (
                    <button
                      onClick={() => void uploadActivityToStrava(active.id)}
                      disabled={stravaUploadingActivityId !== null}
                      className="px-3 py-2 rounded-lg bg-[#fc4c02] hover:bg-[#ff5e1a] disabled:opacity-60 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {stravaUploadingActivityId === active.id ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" /> {stravaUploadStage || 'Mengunggah...'}
                        </>
                      ) : (
                        <>
                          <UploadCloud className="w-3.5 h-3.5" /> Strava
                        </>
                      )}
                    </button>
                  ) : (
                    <button
                      onClick={() => handleQuickStravaFreeUpload(active)}
                      className="px-3 py-2 rounded-lg bg-[#fc4c02]/12 hover:bg-[#fc4c02]/22 border border-[#fc4c02]/35 text-[#fc4c02] font-medium text-xs inline-flex items-center gap-1.5 cursor-pointer"
                      title="Unduh .FIT & langsung buka halaman upload gratis resmi Strava"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Strava Web (.FIT)
                    </button>
                  )}

                  <button
                    onClick={() => handleExportFit(active)}
                    className="px-3 py-2 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/10 text-[#f4f4f2] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                    title="Unduh file Garmin .FIT v2.0 lengkap dengan peta GPS Virtual Ride, Power, HR & Cadence"
                  >
                    <Download className="w-3.5 h-3.5 text-[#f05423]" /> .FIT
                  </button>
                  <button
                    onClick={() => handleExportGpx(active)}
                    className="px-3 py-2 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/10 text-[#f4f4f2] font-medium text-xs inline-flex items-center gap-1.5 cursor-pointer"
                    title="Unduh file .GPX 1.1 dengan koordinat GPS, elevasi, power, HR & cadence"
                  >
                    <MapPin className="w-3.5 h-3.5 text-emerald-400" /> .GPX
                  </button>
                  <button
                    onClick={() => handleExportTcx(active)}
                    className="px-3 py-2 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/10 text-[#f4f4f2] font-medium text-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-[#8c919a]" /> .TCX
                  </button>
                  <button
                    onClick={() => {
                      void deleteActivity(active.id);
                      setSelectedId(null);
                    }}
                    className="p-2 rounded-lg bg-[#1a1d22] hover:bg-rose-500/15 border border-white/10 text-rose-400 cursor-pointer"
                    title="Hapus aktivitas"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {active.intervalsUploadError && !active.intervalsUrl && (
                <div className="px-3.5 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
                  Upload Intervals.icu terakhir gagal: {active.intervalsUploadError}
                </div>
              )}

              {active.stravaUploadError && !active.stravaUrl && (
                <div className="px-3.5 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex items-center justify-between gap-2">
                  <span>Upload Strava terakhir gagal: {active.stravaUploadError}</span>
                  <a
                    href="https://www.strava.com/upload/select"
                    target="_blank"
                    rel="noreferrer"
                    className="underline text-[#f4f4f2] shrink-0"
                  >
                    Upload Manual ↗
                  </a>
                </div>
              )}

              {/* Strava / Intervals.icu GPS Map Status & Route Projection Panel */}
              {activeGpsInfo && (
                <div className="p-3.5 rounded-xl bg-[#0c0d0f] border border-white/[0.08] space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#f4f4f2]">
                        <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span>Peta GPS Strava (Virtual Ride · .FIT / .GPX)</span>
                        {activeGpsInfo.exportStatus.hasMovement ? (
                          <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 font-mono text-[10px]">
                            ✓ GPS Siap ({activeGpsInfo.exportStatus.gpsPointCount} titik)
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-300 font-mono text-[10px]">
                            Jarak terlalu pendek ({Math.round(activeGpsInfo.exportStatus.totalDistanceM)}m)
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#8c919a]">
                        {activeGpsInfo.rawStatus.hasMovement && !overrideRouteByAct[active.id] ? (
                          <>
                            Koordinat GPS asli terekam langsung selama gowes — file <code>.FIT</code> otomatis menuliskan{' '}
                            <code>Virtual Ride</code> + koordinat peta agar Strava menampilkan peta rute.
                          </>
                        ) : (
                          <>
                            Sesi ini belum memiliki koordinat GPS terekam (sesi lama / ERG / rute non-GPS). Saat export{' '}
                            <code>.FIT</code>/<code>.GPX</code>/upload, jejak GPS otomatis diproyeksikan ke rute terpilih di bawah:
                          </>
                        )}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowMapPreview((v) => !v)}
                      className="px-2.5 py-1 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/10 text-[11px] font-mono text-[#c7cbd1] shrink-0 cursor-pointer"
                    >
                      {showMapPreview ? 'Sembunyikan Peta' : 'Lihat Peta GPS'}
                    </button>
                  </div>

                  {gpsRoutes.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <label className="text-[11px] font-mono text-[#8c919a] shrink-0">Peta Rute Export:</label>
                      <select
                        value={
                          overrideRouteByAct[active.id] ??
                          (activeGpsInfo.rawStatus.hasMovement ? '' : (activeGpsInfo.matchedRoute?.id ?? ''))
                        }
                        onChange={(e) =>
                          setOverrideRouteByAct((prev) => ({
                            ...prev,
                            [active.id]: e.target.value,
                          }))
                        }
                        className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg bg-[#131518] border border-white/10 text-xs text-[#f4f4f2] focus:outline-none focus:border-[#f05423]"
                      >
                        {activeGpsInfo.rawStatus.hasMovement && (
                          <option value="">
                            GPS Asli Rekaman ({activeGpsInfo.rawStatus.gpsPointCount} titik)
                          </option>
                        )}
                        {gpsRoutes.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name} ({(r.totalDistanceM / 1000).toFixed(1)} km · +{r.elevationGainM}m)
                          </option>
                        ))}
                      </select>

                      {activeGpsInfo.projected && activeGpsInfo.matchedRoute && (
                        <button
                          type="button"
                          onClick={async () => {
                            await attachRouteGpsToActivity(active.id, activeGpsInfo.matchedRoute!.id);
                            setOverrideRouteByAct((prev) => {
                              const next = { ...prev };
                              delete next[active.id];
                              return next;
                            });
                          }}
                          className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 font-semibold text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                          title="Simpan koordinat GPS rute ini permanen ke riwayat IndexedDB"
                        >
                          <Save className="w-3.5 h-3.5" /> Simpan Peta ke Riwayat
                        </button>
                      )}
                    </div>
                  )}

                  {showMapPreview && activeGpsInfo.previewRoute && (
                    <RouteMapView
                      route={activeGpsInfo.previewRoute}
                      currentDistanceM={activeGpsInfo.previewRoute.totalDistanceM}
                      height={200}
                      isOnline={isOnline}
                    />
                  )}
                </div>
              )}

              {/* Avg & Max Metrics */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 font-mono text-xs">
                <div className="p-3.5 rounded-lg bg-[#0c0d0f] border border-white/[0.07]">
                  <div className="text-[10px] uppercase text-[#8c919a]">Power</div>
                  <div className="mt-1.5 flex items-baseline justify-between">
                    <span className="text-[#6c727c]">Avg</span>
                    <span className="text-[#f4f4f2] tabular-nums">{active.summary.avgPowerW} W</span>
                  </div>
                  <div className="mt-0.5 flex items-baseline justify-between">
                    <span className="text-[#6c727c]">Max</span>
                    <span className="text-[#f05423] font-semibold tabular-nums">{active.summary.maxPowerW} W</span>
                  </div>
                  <div className="mt-0.5 flex items-baseline justify-between border-t border-white/[0.06] pt-1">
                    <span className="text-[#6c727c]">NP</span>
                    <span className="text-amber-400 tabular-nums">{active.summary.normalizedPowerW} W</span>
                  </div>
                </div>

                <div className="p-3.5 rounded-lg bg-[#0c0d0f] border border-white/[0.07]">
                  <div className="text-[10px] uppercase text-[#8c919a]">Heart Rate</div>
                  <div className="mt-1.5 flex items-baseline justify-between">
                    <span className="text-[#6c727c]">Avg</span>
                    <span className="text-[#f4f4f2] tabular-nums">
                      {active.summary.avgHrBpm > 0 ? `${active.summary.avgHrBpm} bpm` : '—'}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-baseline justify-between">
                    <span className="text-[#6c727c]">Max</span>
                    <span className="text-rose-400 font-semibold tabular-nums">
                      {active.summary.maxHrBpm > 0 ? `${active.summary.maxHrBpm} bpm` : '—'}
                    </span>
                  </div>
                </div>

                <div className="p-3.5 rounded-lg bg-[#0c0d0f] border border-white/[0.07]">
                  <div className="text-[10px] uppercase text-[#8c919a]">Cadence</div>
                  <div className="mt-1.5 flex items-baseline justify-between">
                    <span className="text-[#6c727c]">Avg</span>
                    <span className="text-[#f4f4f2] tabular-nums">
                      {active.summary.avgCadenceRpm > 0 ? `${active.summary.avgCadenceRpm} rpm` : '—'}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-baseline justify-between">
                    <span className="text-[#6c727c]">Max</span>
                    <span className="text-emerald-400 font-semibold tabular-nums">
                      {active.summary.maxCadenceRpm > 0 ? `${active.summary.maxCadenceRpm} rpm` : '—'}
                    </span>
                  </div>
                </div>

                <div className="p-3.5 rounded-lg bg-[#0c0d0f] border border-white/[0.07]">
                  <div className="text-[10px] uppercase text-[#8c919a]">Speed</div>
                  <div className="mt-1.5 flex items-baseline justify-between">
                    <span className="text-[#6c727c]">Avg</span>
                    <span className="text-[#f4f4f2] tabular-nums">{active.summary.avgSpeedKmh.toFixed(1)} km/h</span>
                  </div>
                  <div className="mt-0.5 flex items-baseline justify-between">
                    <span className="text-[#6c727c]">Max</span>
                    <span className="text-amber-400 font-semibold tabular-nums">{active.summary.maxSpeedKmh.toFixed(1)} km/h</span>
                  </div>
                </div>
              </div>

              {/* Secondary KPI Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 py-3 border-y border-white/[0.07] font-mono text-xs">
                {[
                  { label: 'Durasi', val: formatDuration(active.summary.durationSec) },
                  { label: 'Jarak', val: `${(active.summary.distanceM / 1000).toFixed(2)} km` },
                  { label: 'Elev Gain', val: `+${active.summary.elevationGainM} m` },
                  { label: 'Work', val: `${active.summary.totalWorkKj} kJ` },
                  { label: 'IF / TSS', val: `${active.summary.intensityFactor} / ${active.summary.tss}` },
                ].map((k) => (
                  <div key={k.label}>
                    <div className="text-[10px] text-[#6c727c] uppercase">{k.label}</div>
                    <div className="text-sm text-[#f4f4f2] mt-0.5 tabular-nums">{k.val}</div>
                  </div>
                ))}
              </div>

              <LiveTelemetryChart points={active.points} showAll height={180} />

              {/* Time in Zones */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2">
                <div className="space-y-2">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-[#8c919a]">
                    Time in Power Zones
                  </div>
                  {POWER_ZONE_SPECS.map((z, idx) => {
                    const sec = active.summary.powerZoneSeconds[idx] ?? 0;
                    const pct = active.summary.durationSec > 0 ? (sec / active.summary.durationSec) * 100 : 0;
                    return (
                      <div key={z.zone} className="flex items-center gap-2 text-xs font-mono">
                        <span className="w-7 text-[#f4f4f2]">{z.shortName}</span>
                        <div className="flex-1 h-2 bg-[#0c0d0f] rounded-sm overflow-hidden">
                          <div className="h-full" style={{ width: `${pct}%`, backgroundColor: z.color }} />
                        </div>
                        <span className="w-16 text-right text-[#8c919a] tabular-nums">{formatDuration(sec)}</span>
                      </div>
                    );
                  })}
                </div>

                <div className="space-y-2">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-[#8c919a]">
                    Time in Heart Rate Zones
                  </div>
                  {HR_ZONE_SPECS.map((z, idx) => {
                    const sec = active.summary.hrZoneSeconds[idx] ?? 0;
                    const totalHrSec = active.summary.hrZoneSeconds.reduce((a, b) => a + b, 0);
                    const pct = totalHrSec > 0 ? (sec / totalHrSec) * 100 : 0;
                    return (
                      <div key={z.zone} className="flex items-center gap-2 text-xs font-mono">
                        <span className="w-7 text-[#f4f4f2]">{z.shortName}</span>
                        <div className="flex-1 h-2 bg-[#0c0d0f] rounded-sm overflow-hidden">
                          <div className="h-full" style={{ width: `${pct}%`, backgroundColor: z.color }} />
                        </div>
                        <span className="w-16 text-right text-[#8c919a] tabular-nums">{formatDuration(sec)}</span>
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
