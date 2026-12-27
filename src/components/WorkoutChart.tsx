import type { TelemetryPoint, WorkoutBlock } from '../types/cycling';
import { flattenWorkoutBlocks, resolvePowerToFtpRatio } from '../core/workout/engine';
import { getPowerZoneColorByRatio } from '../core/zones';

interface WorkoutChartProps {
  blocks: WorkoutBlock[];
  ftp: number;
  elapsedSec?: number;
  recordedPoints?: TelemetryPoint[];
  intensityBiasPct?: number;
  height?: number;
  compact?: boolean;
}

export function WorkoutChart({
  blocks,
  ftp,
  elapsedSec,
  recordedPoints,
  intensityBiasPct = 100,
  height = 170,
  compact = false,
}: WorkoutChartProps) {
  const segments = flattenWorkoutBlocks(blocks);
  const totalSec = segments.length > 0 ? segments[segments.length - 1].endSec : 0;
  const biasScale = intensityBiasPct / 100;

  if (totalSec === 0) {
    return (
      <div
        style={{ height }}
        className="w-full rounded-xl bg-slate-900/70 border border-slate-800 flex items-center justify-center text-xs text-slate-500"
      >
        Belum ada blok latihan
      </div>
    );
  }

  const maxRatio = Math.max(
    1.25,
    ...segments.map((s) =>
      Math.max(
        resolvePowerToFtpRatio(s.powerStart, s.unit, ftp) * biasScale,
        resolvePowerToFtpRatio(s.powerEnd, s.unit, ftp) * biasScale,
      ),
    ),
  ) * 1.1;

  const vw = 1000;
  const vh = 200;
  const padTop = compact ? 6 : 16;
  const padBottom = compact ? 4 : 20;
  const plotH = vh - padTop - padBottom;

  const toX = (sec: number) => (sec / totalSec) * vw;
  const toY = (ratio: number) => padTop + plotH - (Math.min(ratio, maxRatio) / maxRatio) * plotH;

  const ftpLineY = toY(1.0);
  const playheadX = elapsedSec !== undefined ? toX(Math.min(elapsedSec, totalSec)) : null;

  // Build recorded power polyline overlay if riding
  let powerTrace = '';
  if (recordedPoints && recordedPoints.length > 1 && !compact) {
    const step = Math.max(1, Math.floor(recordedPoints.length / 300));
    const coords: string[] = [];
    for (let i = 0; i < recordedPoints.length; i += step) {
      const p = recordedPoints[i];
      if (p.elapsedSec <= totalSec) {
        coords.push(`${toX(p.elapsedSec).toFixed(1)},${toY(p.powerW / Math.max(50, ftp)).toFixed(1)}`);
      }
    }
    powerTrace = coords.join(' ');
  }

  return (
    <div className="w-full relative select-none">
      <svg
        viewBox={`0 0 ${vw} ${vh}`}
        preserveAspectRatio="none"
        style={{ height }}
        className="w-full rounded-xl bg-slate-950/90 border border-slate-800/80 overflow-hidden"
      >
        {/* Subtle horizontal reference grid */}
        {!compact &&
          [0.5, 0.75, 1.0, 1.25].map((r) => {
            if (r > maxRatio) return null;
            const y = toY(r);
            return (
              <line
                key={r}
                x1={0}
                x2={vw}
                y1={y}
                y2={y}
                stroke={r === 1.0 ? '#facc15' : '#1e293b'}
                strokeOpacity={r === 1.0 ? 0.45 : 0.8}
                strokeDasharray={r === 1.0 ? '6 5' : undefined}
                strokeWidth={r === 1.0 ? 1.5 : 1}
              />
            );
          })}

        {/* Workout segments */}
        {segments.map((seg) => {
          const x1 = toX(seg.startSec);
          const x2 = toX(seg.endSec);
          const rStart = seg.isFreeRide
            ? 0.55
            : resolvePowerToFtpRatio(seg.powerStart, seg.unit, ftp) * biasScale;
          const rEnd = seg.isFreeRide
            ? 0.55
            : resolvePowerToFtpRatio(seg.powerEnd, seg.unit, ftp) * biasScale;
          const yStart = toY(rStart);
          const yEnd = toY(rEnd);
          const yBase = padTop + plotH;
          const midRatio = (rStart + rEnd) / 2;
          const fill = seg.isFreeRide ? '#64748b' : getPowerZoneColorByRatio(midRatio);

          const isPast = elapsedSec !== undefined && seg.endSec <= elapsedSec;
          const isActive =
            elapsedSec !== undefined && elapsedSec >= seg.startSec && elapsedSec < seg.endSec;

          const points = `${x1},${yBase} ${x1},${yStart} ${x2},${yEnd} ${x2},${yBase}`;

          return (
            <g key={seg.id}>
              <polygon
                points={points}
                fill={fill}
                fillOpacity={isActive ? 0.92 : isPast ? 0.35 : 0.72}
                stroke="#090d16"
                strokeWidth={compact ? 0.8 : 1.5}
              />
              {seg.isFreeRide && !compact && (
                <line
                  x1={x1}
                  x2={x2}
                  y1={yStart}
                  y2={yEnd}
                  stroke="#e2e8f0"
                  strokeDasharray="4 4"
                  strokeWidth={2}
                />
              )}
            </g>
          );
        })}

        {/* Actual recorded power trace */}
        {powerTrace && (
          <polyline
            fill="none"
            stroke="#ffffff"
            strokeWidth={2.4}
            strokeOpacity={0.9}
            points={powerTrace}
          />
        )}

        {/* Active Playhead */}
        {playheadX !== null && (
          <g>
            <line
              x1={playheadX}
              x2={playheadX}
              y1={0}
              y2={vh}
              stroke="#22d3ee"
              strokeWidth={3}
            />
            <circle cx={playheadX} cy={padTop + 4} r={5} fill="#22d3ee" />
          </g>
        )}

        {/* FTP Label */}
        {!compact && (
          <text
            x={vw - 8}
            y={Math.max(14, ftpLineY - 5)}
            textAnchor="end"
            fill="#facc15"
            fontSize="11"
            fontWeight="700"
            opacity="0.85"
          >
            FTP {ftp}W
          </text>
        )}
      </svg>
    </div>
  );
}
