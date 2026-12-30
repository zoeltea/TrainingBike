import {useAppStore} from '../store/useAppStore';
import { ThumbsUp, Trophy, Wind } from 'lucide-react';
import { useOnlineStore } from '../store/useOnlineStore';
import { getWindRelationLabel, projectWindComponents } from '../core/aerodynamics';
import { formatDuration } from '../core/analytics';

export function LiveAeroHud({ headingDeg = 0 }: { headingDeg?: number }) {
  const tt = useAppStore(s=>s.profile.bikeSetup?.bikeType === 'tt_triathlon');
  const sessionMode = useOnlineStore((s) => s.sessionMode);
  const wsState = useOnlineStore((s) => s.wsState);
  const reconnectedNoticeAtMs = useOnlineStore((s) => s.reconnectedNoticeAtMs);
  const wind = useOnlineStore((s) => s.wind);
  const liveAero = useOnlineStore((s) => s.liveAero);
  const totalHumansInRoom = useOnlineStore((s) => s.totalHumansInRoom);
  const botCountInRoom = useOnlineStore((s) => s.botCountInRoom);
  const activePelotonTier = useOnlineStore((s) => s.activePelotonTier);
  const lastKudos = useOnlineStore((s) => s.lastKudos);
  const activeSegmentRun = useOnlineStore((s) => s.activeSegmentRun);
  const lastSegmentResult = useOnlineStore((s) => s.lastSegmentResult);

  const proj = projectWindComponents(wind, headingDeg);
  const rel = getWindRelationLabel(proj.relAngleDeg, wind.gustKmh);
  const draftPct = Math.round(liveAero.draftFactor * 100);

  return (
    <div className="flex flex-col gap-1.5 pointer-events-none select-none">
      {/* Live Multiplayer Status Pill (stays calm on track during sudden disconnect & shows recovery) */}
      {sessionMode === 'online' && (
        <div
          className={`px-2.5 py-1 rounded-lg border text-[10px] font-mono inline-flex items-center gap-2 self-start ${
            wsState === 'reconnecting'
              ? 'bg-amber-950/90 border-amber-400/50 text-amber-100'
              : reconnectedNoticeAtMs
                ? 'bg-emerald-950/90 border-emerald-400/60 text-emerald-100'
                : 'bg-[#0c0d0f]/85 border-white/10 text-[#f4f4f2]'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              wsState === 'connected'
                ? 'bg-emerald-400'
                : wsState === 'reconnecting'
                  ? 'bg-amber-400 animate-pulse'
                  : 'bg-[#6c727c]'
            }`}
          />
          <span>
            {wsState === 'connected'
              ? reconnectedNoticeAtMs
                ? '✓ Kembali Online — Terhubung ke jalur!'
                : activePelotonTier
                  ? `${activePelotonTier.name} · ${botCountInRoom + totalHumansInRoom} rider`
                  : `LIVE · ${totalHumansInRoom} rider${botCountInRoom > 0 ? ` · ${botCountInRoom} bot` : ''}`
              : wsState === 'reconnecting'
                ? 'Koneksi putus · Tetap di jalur (auto-reconnect...)'
                : 'Online Standby'}
          </span>
        </div>
      )}

      {/* Drafting / Pulling Pill */}
      <div
        className={`px-2.5 py-1 rounded-lg border text-[10px] font-mono inline-flex items-center gap-2 self-start ${
          draftPct >= 12
            ? 'bg-emerald-950/80 border-emerald-400/40 text-emerald-200'
            : 'bg-[#1a1310]/85 border-[#f05423]/40 text-orange-200'
        }`}
      >
        {tt ? 'TT AERO · NO DRAFT' : draftPct >= 12 ? (
          <span>
            DRAFT -{draftPct}%{liveAero.wattsSaved > 0 ? ` · Hemat ${liveAero.wattsSaved}W` : ''}
          </span>
        ) : (
          <span>
            FRONT · MEMBELAH ANGIN (0%)
            {liveAero.aeroDragW && liveAero.aeroDragW > 5 ? ` · Aero ${liveAero.aeroDragW}W` : ''}
          </span>
        )}
      </div>

      {/* Wind Speed & Direction Compass Pill */}
      <div
        className={`px-2.5 py-1 rounded-lg border text-[10px] font-mono inline-flex items-center gap-1.5 self-start ${
          rel.type === 'headwind'
            ? 'bg-rose-950/80 border-rose-400/40 text-rose-200'
            : rel.type === 'tailwind'
              ? 'bg-emerald-950/80 border-emerald-400/40 text-emerald-200'
              : rel.type === 'crosswind'
                ? 'bg-amber-950/80 border-amber-400/40 text-amber-200'
                : 'bg-[#0c0d0f]/75 border-white/10 text-[#9ca3af]'
        }`}
      >
        <Wind className="w-3 h-3 shrink-0" />
        <span>
          {rel.label} {wind.gustKmh.toFixed(1)} km/h
          {liveAero.windDeltaW && Math.abs(liveAero.windDeltaW) >= 4
            ? ` (${liveAero.windDeltaW > 0 ? '+' : ''}${liveAero.windDeltaW}W)`
            : ''}
        </span>
      </div>

      {/* Live KOM Segment Timer Banner with PR & KOM #1 comparison */}
      {activeSegmentRun && (
        <div className="px-2.5 py-1.5 rounded-lg bg-amber-950/90 border border-amber-400/50 text-[10px] font-mono text-amber-100 inline-flex items-center gap-2 self-start">
          <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>
            {activeSegmentRun.segment.name} · {formatDuration(activeSegmentRun.elapsedSec)} ·{' '}
            {Math.round(activeSegmentRun.powerSumW / Math.max(1, activeSegmentRun.samples))}W
            {activeSegmentRun.prSec ? ` · PR ${formatDuration(activeSegmentRun.prSec)}` : ''}
            {activeSegmentRun.komSec ? ` · KOM ${formatDuration(activeSegmentRun.komSec)}` : ''}
          </span>
        </div>
      )}

      {/* Finished KOM Segment Toast */}
      {lastSegmentResult && (
        <div className="px-2.5 py-1.5 rounded-lg bg-emerald-950/90 border border-emerald-400/50 text-[10px] font-mono text-emerald-100 inline-flex items-center gap-2 self-start">
          <Trophy className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>
            KOM Finis: {lastSegmentResult.name} ({formatDuration(lastSegmentResult.elapsedSec)} ·{' '}
            {lastSegmentResult.avgWkg.toFixed(2)} W/kg{' '}
            {lastSegmentResult.isVerified ? '✓ Verified' : '· Sim'})
          </span>
        </div>
      )}

      {/* Incoming Ride On toast */}
      {lastKudos && (
        <div className="px-2.5 py-1.5 rounded-lg bg-sky-500/20 border border-sky-400/50 text-[11px] font-semibold text-sky-100 inline-flex items-center gap-1.5 self-start">
          <ThumbsUp className="w-3.5 h-3.5" /> Ride On dari {lastKudos.fromName}!
        </div>
      )}
    </div>
  );
}
