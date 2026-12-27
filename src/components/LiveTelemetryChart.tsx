import type { TelemetryPoint } from '../types/cycling';

interface LiveTelemetryChartProps {
  points: TelemetryPoint[];
  windowSec?: number;
  height?: number;
  showAll?: boolean;
}

export function LiveTelemetryChart({
  points,
  windowSec = 180,
  height = 150,
  showAll = false,
}: LiveTelemetryChartProps) {
  const slice = showAll ? points : points.slice(-windowSec);

  if (slice.length < 2) {
    return (
      <div
        style={{ height }}
        className="w-full rounded-lg bg-[#0c0d0f] border border-white/[0.07] flex items-center justify-center text-xs font-mono text-[#6c727c]"
      >
        Grafik telemetri real-time (Power · HR · Cadence) muncul saat sesi berjalan
      </div>
    );
  }

  const vw = 1000;
  const vh = 180;
  const padY = 14;
  const plotH = vh - padY * 2;

  const maxPower = Math.max(250, ...slice.map((p) => Math.max(p.powerW, p.targetPowerW ?? 0))) * 1.1;
  const maxHr = Math.max(195, ...slice.map((p) => p.heartRateBpm));
  const maxCad = 130;

  const step = Math.max(1, Math.floor(slice.length / 240));
  const sampled = slice.filter((_, i) => i % step === 0 || i === slice.length - 1);

  const toX = (idx: number) => (idx / Math.max(1, sampled.length - 1)) * vw;
  const toY = (val: number, max: number) =>
    padY + plotH - (Math.min(max, Math.max(0, val)) / max) * plotH;

  const powerCoords = sampled.map((p, i) => `${toX(i).toFixed(1)},${toY(p.powerW, maxPower).toFixed(1)}`);
  const powerPath = powerCoords.join(' ');
  const powerArea = `0,${padY + plotH} ${powerPath} ${vw},${padY + plotH}`;

  const hrPath = sampled
    .map((p, idx) => (p.heartRateBpm > 0 ? `${toX(idx).toFixed(1)},${toY(p.heartRateBpm, maxHr).toFixed(1)}` : null))
    .filter((v): v is string => v !== null)
    .join(' ');
  const cadPath = sampled
    .map((p, idx) => (p.cadenceRpm > 0 ? `${toX(idx).toFixed(1)},${toY(p.cadenceRpm, maxCad).toFixed(1)}` : null))
    .filter((v): v is string => v !== null)
    .join(' ');
  const targetPath = sampled
    .map((p, idx) =>
      (p.targetPowerW ?? 0) > 0 ? `${toX(idx).toFixed(1)},${toY(p.targetPowerW ?? 0, maxPower).toFixed(1)}` : null,
    )
    .filter((v): v is string => v !== null)
    .join(' ');

  return (
    <div className="w-full space-y-2">
      <div className="flex items-center justify-between text-[11px] font-mono text-[#8c919a]">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-[2px] bg-[#f05423] inline-block" /> Power (W)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-[2px] bg-rose-400 inline-block" /> HR (BPM)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-[2px] bg-emerald-400 inline-block" /> Cadence (RPM)
          </span>
        </div>
        <span className="tabular-nums">Peak {Math.round(maxPower / 1.1)} W</span>
      </div>

      <svg
        viewBox={`0 0 ${vw} ${vh}`}
        preserveAspectRatio="none"
        style={{ height }}
        className="w-full rounded-lg bg-[#0c0d0f] border border-white/[0.07] block"
      >
        <defs>
          <linearGradient id="powerAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f05423" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#f05423" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {[0.25, 0.5, 0.75].map((f) => (
          <line
            key={f}
            x1={0}
            x2={vw}
            y1={padY + plotH * f}
            y2={padY + plotH * f}
            stroke="#ffffff"
            strokeOpacity={0.05}
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        ))}

        <polygon points={powerArea} fill="url(#powerAreaGrad)" />

        {targetPath && (
          <polyline
            fill="none"
            stroke="#eab308"
            strokeWidth={1.5}
            strokeDasharray="5 4"
            strokeOpacity={0.7}
            vectorEffect="non-scaling-stroke"
            points={targetPath}
          />
        )}
        {cadPath && (
          <polyline
            fill="none"
            stroke="#34d399"
            strokeWidth={1.5}
            strokeOpacity={0.75}
            vectorEffect="non-scaling-stroke"
            points={cadPath}
          />
        )}
        {hrPath && (
          <polyline
            fill="none"
            stroke="#fb7185"
            strokeWidth={1.7}
            strokeOpacity={0.85}
            vectorEffect="non-scaling-stroke"
            points={hrPath}
          />
        )}
        <polyline
          fill="none"
          stroke="#f05423"
          strokeWidth={2.2}
          vectorEffect="non-scaling-stroke"
          points={powerPath}
        />
      </svg>
    </div>
  );
}
