import type { Route } from '../types/cycling';
import { getRouteStateAtDistance } from '../core/physics';

interface ElevationChartProps {
  route: Route;
  currentDistanceM?: number;
  height?: number;
  compact?: boolean;
}

function gradeColor(gradePct: number): string {
  if (gradePct >= 9) return '#ef4444'; // steep red
  if (gradePct >= 6) return '#f97316'; // hard orange
  if (gradePct >= 3) return '#facc15'; // climb yellow
  if (gradePct >= 0.5) return '#34d399'; // false flat green
  if (gradePct <= -2) return '#38bdf8'; // descent sky blue
  return '#64748b'; // flat slate
}

export function ElevationChart({
  route,
  currentDistanceM,
  height = 175,
  compact = false,
}: ElevationChartProps) {
  if (route.points.length < 2 || route.totalDistanceM <= 0) {
    return (
      <div
        style={{ height }}
        className="w-full rounded-xl bg-slate-900/70 border border-slate-800 flex items-center justify-center text-xs text-slate-500"
      >
        Data rute tidak tersedia
      </div>
    );
  }

  const vw = 1000;
  const vh = 200;
  const padTop = compact ? 14 : 38;
  const padBottom = compact ? 8 : 16;
  const plotH = vh - padTop - padBottom;

  const elevations = route.points.map((p) => p.elevationM);
  const minEle = Math.min(...elevations);
  const maxEle = Math.max(...elevations);
  const spanEle = Math.max(20, maxEle - minEle);

  const toX = (distM: number) => (distM / route.totalDistanceM) * vw;
  const toY = (eleM: number) => padTop + plotH - ((eleM - minEle) / spanEle) * plotH;

  const maxCols = compact ? 90 : 180;
  const step = Math.max(1, Math.floor(route.points.length / maxCols));
  const sampled = route.points.filter((_, idx) => idx % step === 0 || idx === route.points.length - 1);

  const riderState =
    currentDistanceM !== undefined ? getRouteStateAtDistance(route, currentDistanceM) : null;
  const riderPct = riderState
    ? Math.max(0, Math.min(100, (riderState.lapDistanceM / route.totalDistanceM) * 100))
    : null;
  const riderX = riderState ? toX(riderState.lapDistanceM) : null;
  const riderY = riderState ? toY(riderState.elevationM) : null;

  const linePath = sampled
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(p.distanceM).toFixed(1)} ${toY(p.elevationM).toFixed(1)}`)
    .join(' ');

  const startEle = Math.round(route.points[0].elevationM);
  const endEle = Math.round(route.points[route.points.length - 1].elevationM);

  return (
    <div
      style={{ height }}
      className="w-full relative select-none rounded-xl bg-slate-950/90 border border-slate-800/80 overflow-hidden"
    >
      <svg
        viewBox={`0 0 ${vw} ${vh}`}
        preserveAspectRatio="none"
        className="w-full h-full block"
      >
        {/* Colored grade polygons */}
        {sampled.slice(0, -1).map((p0, idx) => {
          const p1 = sampled[idx + 1];
          const x1 = toX(p0.distanceM);
          const x2 = toX(p1.distanceM);
          const y1 = toY(p0.elevationM);
          const y2 = toY(p1.elevationM);
          const yBase = padTop + plotH;
          const color = gradeColor((p0.gradePct + p1.gradePct) / 2);

          return (
            <polygon
              key={idx}
              points={`${x1},${yBase} ${x1},${y1} ${x2},${y2} ${x2},${yBase}`}
              fill={color}
              fillOpacity={0.34}
            />
          );
        })}

        {/* Crisp top ridge stroke */}
        <path
          d={linePath}
          fill="none"
          stroke="#e2e8f0"
          strokeWidth={compact ? 2.5 : 3}
          strokeOpacity={0.92}
          vectorEffect="non-scaling-stroke"
        />

        {/* Vertical progress line */}
        {riderX !== null && (
          <line
            x1={riderX}
            x2={riderX}
            y1={padTop}
            y2={padTop + plotH}
            stroke="#22d3ee"
            strokeWidth={1.8}
            strokeDasharray="4 3"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>

      {/* Crisp circular rider dot rendered in unstretched screen space */}
      {riderPct !== null && riderY !== null && (
        <div
          className="absolute w-3 h-3 rounded-full bg-cyan-400 border-2 border-slate-950 shadow-[0_0_10px_#22d3ee] pointer-events-none -translate-x-1/2 -translate-y-1/2"
          style={{
            left: `${riderPct}%`,
            top: `${(riderY / vh) * 100}%`,
          }}
        />
      )}

      {/* Unstretched crisp HTML overlay labels */}
      {!compact && (
        <div className="absolute top-1 left-2.5 right-2.5 flex items-center justify-between gap-2 text-[10px] font-semibold text-slate-300/90 pointer-events-none tabular-nums">
          <span>
            Start {startEle}m → Max {Math.round(maxEle)}m • Gain +{route.elevationGainM}m
          </span>
          <span>
            {riderState ? `${Math.round(riderState.progressPct)}% • ` : ''}
            {(route.totalDistanceM / 1000).toFixed(1)} km (Max {route.maxGradePct}% • End {endEle}m)
          </span>
        </div>
      )}
    </div>
  );
}
