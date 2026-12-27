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
        className="w-full rounded-xl bg-slate-950/80 border border-slate-800/80 flex items-center justify-center text-xs text-slate-500"
      >
        Grafik telemetri real-time (Power • HR • Cadence) muncul saat sesi berjalan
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
  const toY = (val: number, max: number) => padY + plotH - (Math.min(max, Math.max(0, val)) / max) * plotH;

  const powerPath = sampled.map((p, i) => `${toX(i).toFixed(1)},${toY(p.powerW, maxPower).toFixed(1)}`).join(' ');
  const hrPath = sampled
    .filter((p) => p.heartRateBpm > 0)
    .map((p) => {
      const idx = sampled.indexOf(p);
      return `${toX(idx).toFixed(1)},${toY(p.heartRateBpm, maxHr).toFixed(1)}`;
    })
    .join(' ');
  const cadPath = sampled
    .filter((p) => p.cadenceRpm > 0)
    .map((p) => {
      const idx = sampled.indexOf(p);
      return `${toX(idx).toFixed(1)},${toY(p.cadenceRpm, maxCad).toFixed(1)}`;
    })
    .join(' ');
  const targetPath = sampled
    .filter((p) => (p.targetPowerW ?? 0) > 0)
    .map((p) => {
      const idx = sampled.indexOf(p);
      return `${toX(idx).toFixed(1)},${toY(p.targetPowerW ?? 0, maxPower).toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="w-full space-y-1.5">
      <div className="flex items-center justify-between text-[11px] text-slate-400 px-1">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 inline-block" /> Power (W)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-400 inline-block" /> Heart Rate (BPM)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 inline-block" /> Cadence (RPM)
          </span>
        </div>
        <span>Max {Math.round(maxPower / 1.1)} W</span>
      </div>

      <svg
        viewBox={`0 0 ${vw} ${vh}`}
        preserveAspectRatio="none"
        style={{ height }}
        className="w-full rounded-xl bg-slate-950/90 border border-slate-800/80"
      >
        {[0.25, 0.5, 0.75].map((f) => (
          <line
            key={f}
            x1={0}
            x2={vw}
            y1={padY + plotH * f}
            y2={padY + plotH * f}
            stroke="#1e293b"
            strokeWidth={1}
          />
        ))}

        {targetPath && (
          <polyline
            fill="none"
            stroke="#facc15"
            strokeWidth={1.8}
            strokeDasharray="6 4"
            strokeOpacity={0.75}
            points={targetPath}
          />
        )}
        {cadPath && (
          <polyline fill="none" stroke="#34d399" strokeWidth={1.8} strokeOpacity={0.8} points={cadPath} />
        )}
        {hrPath && (
          <polyline fill="none" stroke="#fb7185" strokeWidth={2} strokeOpacity={0.9} points={hrPath} />
        )}
        <polyline fill="none" stroke="#22d3ee" strokeWidth={2.4} points={powerPath} />
      </svg>
    </div>
  );
}
