import type { Route } from '../types/cycling';
import { getRouteStateAtDistance } from '../core/physics';

interface ElevationChartProps {
  route: Route;
  currentDistanceM?: number;
  height?: number;
  compact?: boolean;
}

function gradeColor(gradePct: number): string {
  if (gradePct >= 9) return '#ef4444';
  if (gradePct >= 6) return '#f05423';
  if (gradePct >= 3) return '#eab308';
  if (gradePct >= 0.5) return '#34d399';
  if (gradePct <= -2) return '#60a5fa';
  return '#6b7280';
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
        className="w-full rounded-lg bg-[#0c0d0f] border border-white/[0.07] flex items-center justify-center text-xs text-[#6c727c]"
      >
        Data rute tidak tersedia
      </div>
    );
  }

  const vw = 1000;
  const vh = 200;
  const padTop = compact ? 12 : 34;
  const padBottom = compact ? 6 : 12;
  const plotH = vh - padTop - padBottom;

  const elevations = route.points.map((p) => p.elevationM);
  const minEle = Math.min(...elevations);
  const maxEle = Math.max(...elevations);
  const spanEle = Math.max(20, maxEle - minEle);

  const toX = (distM: number) => (distM / route.totalDistanceM) * vw;
  const toY = (eleM: number) => padTop + plotH - ((eleM - minEle) / spanEle) * plotH;

  const maxCols = 180;
  const step = Math.max(1, Math.floor(route.points.length / maxCols));
  const sampled = compact ? route.points : route.points.filter((_, idx) => idx % step === 0 || idx === route.points.length - 1);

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
      className="w-full relative select-none rounded-lg bg-[#0c0d0f] border border-white/[0.07] overflow-hidden"
    >
      <svg
        viewBox={`0 0 ${vw} ${vh}`}
        preserveAspectRatio="none"
        className="w-full h-full block"
      >
        {/* Subtle horizontal architectural reference lines */}
        {!compact &&
          [0.33, 0.66].map((f) => (
            <line
              key={f}
              x1={0}
              x2={vw}
              y1={padTop + plotH * f}
              y2={padTop + plotH * f}
              stroke="#ffffff"
              strokeOpacity={0.05}
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          ))}

        {/* Restrained colored grade elevation area */}
        {sampled.slice(0, -1).map((p0, idx) => {
          const p1 = sampled[idx + 1];
          const x1 = toX(p0.distanceM);
          const x2 = toX(p1.distanceM);
          const y1 = toY(p0.elevationM);
          const y2 = toY(p1.elevationM);
          const yBase = padTop + plotH;
          const color = gradeColor(compact ? p1.gradePct : (p0.gradePct + p1.gradePct) / 2);

          return (
            <polygon
              key={idx}
              points={`${x1},${yBase} ${x1},${y1} ${x2},${y2} ${x2},${yBase}`}
              fill={color}
              fillOpacity={compact ? 0.32 : 0.28}
              shapeRendering={compact ? 'crispEdges' : 'auto'}
            />
          );
        })}

        {/* Crisp chalk ridge stroke */}
        <path
          d={linePath}
          fill="none"
          stroke="#f4f4f2"
          strokeWidth={compact ? 1.8 : 2.2}
          strokeOpacity={0.9}
          vectorEffect="non-scaling-stroke"
        />

        {/* Vertical vermilion progress rule */}
        {riderX !== null && (
          <line
            x1={riderX}
            x2={riderX}
            y1={padTop}
            y2={padTop + plotH}
            stroke="#f05423"
            strokeWidth={1.6}
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>

      {/* Smoothly gliding rider marker dot */}
      {riderPct !== null && riderY !== null && (
        <div
          className="absolute w-2.5 h-2.5 rounded-full bg-[#f05423] border-2 border-[#f4f4f2] pointer-events-none -translate-x-1/2 -translate-y-1/2 transition-all duration-300 ease-linear"
          style={{
            left: `${riderPct}%`,
            top: `${(riderY / vh) * 100}%`,
          }}
        />
      )}

      {/* Unboxed crisp metadata overlay */}
      {!compact && (
        <div className="absolute top-1.5 left-2.5 right-2.5 flex items-center justify-between gap-2 text-[10px] font-mono text-[#8c919a] pointer-events-none tabular-nums">
          <span>
            {startEle}m → {Math.round(maxEle)}m · +{route.elevationGainM}m
          </span>
          <span>
            {riderState ? `${Math.round(riderState.progressPct)}% · ` : ''}
            {(route.totalDistanceM / 1000).toFixed(1)} km · Max {route.maxGradePct}% · End {endEle}m
          </span>
        </div>
      )}
    </div>
  );
}
