import { useMemo, useState } from 'react';
import {
  Compass,
  ExternalLink,
  Layers,
  MapPin,
  Maximize2,
  Navigation,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { Route } from '../types/cycling';
import { getRouteStateAtDistance } from '../core/physics';

type MapLayer = 'roadmap' | 'hybrid' | 'offline';

interface RouteMapViewProps {
  route: Route;
  currentDistanceM?: number;
  height?: number;
  compact?: boolean;
  isOnline?: boolean;
}

const TILE_SIZE = 256;

function latLonToWorldPx(lat: number, lon: number, zoom: number): { x: number; y: number } {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const x = ((lon + 180) / 360) * scale;
  const sinLat = Math.sin((lat * Math.PI) / 180);
  const clampedSin = Math.max(-0.9999, Math.min(0.9999, sinLat));
  const y = (0.5 - Math.log((1 + clampedSin) / (1 - clampedSin)) / (4 * Math.PI)) * scale;
  return { x, y };
}

function gradeStrokeColor(gradePct: number): string {
  if (gradePct >= 8.5) return '#ef4444';
  if (gradePct >= 5.5) return '#f97316';
  if (gradePct >= 2.5) return '#facc15';
  if (gradePct >= 0.5) return '#34d399';
  return '#38bdf8';
}

function getTileUrl(layer: MapLayer, x: number, y: number, z: number): string | null {
  if (layer === 'offline') return null;
  const lyrs = layer === 'hybrid' ? 'y' : 'm';
  return `https://mt1.google.com/vt/lyrs=${lyrs}&x=${x}&y=${y}&z=${z}&hl=id`;
}

export function RouteMapView({
  route,
  currentDistanceM,
  height = 310,
  compact = false,
  isOnline = true,
}: RouteMapViewProps) {
  const [layer, setLayer] = useState<MapLayer>(isOnline ? 'roadmap' : 'offline');
  const [followRider, setFollowRider] = useState(!compact);
  const [zoom, setZoom] = useState(compact ? 12 : 15);
  const [failedTiles, setFailedTiles] = useState<Record<string, boolean>>({});

  const gpsPoints = useMemo(
    () => route.points.filter((p): p is typeof p & { lat: number; lon: number } => p.lat !== undefined && p.lon !== undefined),
    [route.points],
  );

  const hasGps = gpsPoints.length >= 2;
  const riderState = useMemo(
    () => (currentDistanceM !== undefined ? getRouteStateAtDistance(route, currentDistanceM) : null),
    [route, currentDistanceM],
  );

  const bounds = useMemo(() => {
    if (!hasGps) return null;
    let minLat = 90;
    let maxLat = -90;
    let minLon = 180;
    let maxLon = -180;
    for (const p of gpsPoints) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lon < minLon) minLon = p.lon;
      if (p.lon > maxLon) maxLon = p.lon;
    }
    return {
      minLat,
      maxLat,
      minLon,
      maxLon,
      centerLat: (minLat + maxLat) / 2,
      centerLon: (minLon + maxLon) / 2,
    };
  }, [gpsPoints, hasGps]);

  if (!hasGps || !bounds) {
    return null;
  }

  // Logical viewport dimensions for projection
  const viewW = compact ? 520 : 840;
  const viewH = height;

  // Determine active zoom & center (Follow Rider vs Overview)
  let activeZoom = zoom;
  let centerLat = bounds.centerLat;
  let centerLon = bounds.centerLon;

  if (followRider && riderState?.lat !== undefined && riderState?.lon !== undefined && !compact) {
    centerLat = riderState.lat;
    centerLon = riderState.lon;
  } else {
    // Fit entire route cleanly inside viewW x viewH
    for (let z = 16; z >= 10; z--) {
      const pMin = latLonToWorldPx(bounds.maxLat, bounds.minLon, z);
      const pMax = latLonToWorldPx(bounds.minLat, bounds.maxLon, z);
      if (pMax.x - pMin.x <= viewW * 0.78 && pMax.y - pMin.y <= viewH * 0.78) {
        activeZoom = z;
        break;
      }
      activeZoom = z;
    }
  }

  const centerWorld = latLonToWorldPx(centerLat, centerLon, activeZoom);
  const originX = centerWorld.x - viewW / 2;
  const originY = centerWorld.y - viewH / 2;

  const project = (lat: number, lon: number) => {
    const wp = latLonToWorldPx(lat, lon, activeZoom);
    return {
      x: wp.x - originX,
      y: wp.y - originY,
    };
  };

  // Compute visible Slippy Map tiles
  const effectiveLayer: MapLayer = isOnline ? layer : 'offline';
  const maxTileIdx = Math.pow(2, activeZoom) - 1;
  const minTx = Math.max(0, Math.floor(originX / TILE_SIZE));
  const maxTx = Math.min(maxTileIdx, Math.floor((originX + viewW) / TILE_SIZE));
  const minTy = Math.max(0, Math.floor(originY / TILE_SIZE));
  const maxTy = Math.min(maxTileIdx, Math.floor((originY + viewH) / TILE_SIZE));

  const tiles: Array<{ key: string; url: string; left: number; top: number }> = [];
  if (effectiveLayer !== 'offline') {
    for (let tx = minTx; tx <= maxTx; tx++) {
      for (let ty = minTy; ty <= maxTy; ty++) {
        const url = getTileUrl(effectiveLayer, tx, ty, activeZoom);
        const key = `${effectiveLayer}-${activeZoom}-${tx}-${ty}`;
        if (url && !failedTiles[key]) {
          tiles.push({
            key,
            url,
            left: tx * TILE_SIZE - originX,
            top: ty * TILE_SIZE - originY,
          });
        }
      }
    }
  }

  const riderPt =
    riderState?.lat !== undefined && riderState?.lon !== undefined
      ? project(riderState.lat, riderState.lon)
      : project(gpsPoints[0].lat, gpsPoints[0].lon);

  const headingDeg = riderState?.headingDeg ?? 0;

  const streetViewUrl =
    riderState?.lat !== undefined && riderState?.lon !== undefined
      ? `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${riderState.lat.toFixed(6)},${riderState.lon.toFixed(6)}&heading=${Math.round(headingDeg)}`
      : `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${gpsPoints[0].lat.toFixed(6)},${gpsPoints[0].lon.toFixed(6)}`;

  return (
    <div
      style={{ height }}
      className="relative w-full rounded-xl overflow-hidden bg-[#0a1222] border border-slate-800 select-none"
    >
      {/* Subtle Offline Tactical Grid (always present as seamless fallback underneath tiles) */}
      <div
        className="absolute inset-0 opacity-25 pointer-events-none"
        style={{
          backgroundImage:
            'linear-gradient(to right, #1e293b 1px, transparent 1px), linear-gradient(to bottom, #1e293b 1px, transparent 1px)',
          backgroundSize: '36px 36px',
        }}
      />

      {/* Live Map Tiles Layer (Google Roadmap / Satellite Hybrid when online) */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div
          className="relative w-full h-full"
          style={{
            // Map container scales logically to SVG viewBox using percentage positioning
          }}
        >
          {tiles.map((t) => (
            <img
              key={t.key}
              src={t.url}
              alt=""
              draggable={false}
              onError={() =>
                setFailedTiles((prev) => ({
                  ...prev,
                  [t.key]: true,
                }))
              }
              style={{
                position: 'absolute',
                left: `${(t.left / viewW) * 100}%`,
                top: `${(t.top / viewH) * 100}%`,
                width: `${(TILE_SIZE / viewW) * 100}%`,
                height: `${(TILE_SIZE / viewH) * 100}%`,
                filter:
                  effectiveLayer === 'roadmap'
                    ? 'brightness(0.86) contrast(1.06) saturate(0.95)'
                    : 'brightness(0.88)',
              }}
            />
          ))}
        </div>
      </div>

      {/* SVG Route Polyline, Landmarks & Live Cyclist Marker */}
      <svg
        viewBox={`0 0 ${viewW} ${viewH}`}
        preserveAspectRatio="none"
        className="absolute inset-0 w-full h-full pointer-events-none"
      >
        {/* Outer dark halo for high legibility on both light roadmap and satellite */}
        <polyline
          fill="none"
          stroke="#020617"
          strokeWidth={compact ? 7 : 10}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeOpacity={0.78}
          points={gpsPoints
            .map((p) => {
              const pt = project(p.lat, p.lon);
              return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
            })
            .join(' ')}
        />

        {/* Gradient-colored road segments */}
        {gpsPoints.slice(0, -1).map((p0, idx) => {
          const p1 = gpsPoints[idx + 1];
          const a = project(p0.lat, p0.lon);
          const b = project(p1.lat, p1.lon);
          const isPassed = riderState !== null && p1.distanceM <= riderState.lapDistanceM;
          return (
            <line
              key={idx}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={isPassed ? '#22d3ee' : gradeStrokeColor((p0.gradePct + p1.gradePct) / 2)}
              strokeWidth={compact ? 4 : 5.5}
              strokeLinecap="round"
              strokeOpacity={isPassed ? 0.95 : 0.92}
            />
          );
        })}

        {/* Start & Finish pins + Landmarks */}
        {route.landmarks?.map((lm, idx) => {
          if (lm.lat === undefined || lm.lon === undefined) return null;
          const pt = project(lm.lat, lm.lon);
          if (pt.x < -30 || pt.x > viewW + 30 || pt.y < -30 || pt.y > viewH + 30) return null;
          const isStart = idx === 0;
          const isEnd = idx === (route.landmarks?.length ?? 0) - 1;
          const showLabel = !compact || isStart || isEnd;
          return (
            <g key={lm.name}>
              <circle
                cx={pt.x}
                cy={pt.y}
                r={isStart || isEnd ? 6.5 : 4.5}
                fill={isStart ? '#10b981' : isEnd ? '#f43f5e' : '#0f172a'}
                stroke="#ffffff"
                strokeWidth={2}
              />
              {showLabel && (
                <g transform={`translate(${pt.x + 9}, ${pt.y + 4})`}>
                  <rect
                    x={-4}
                    y={-12}
                    width={lm.name.length * 6.3 + 10}
                    height={16}
                    rx={5}
                    fill="#090d16"
                    fillOpacity={0.85}
                    stroke="#334155"
                    strokeWidth={0.8}
                  />
                  <text fill="#f8fafc" fontSize="10.5" fontWeight="600">
                    {lm.name}
                  </text>
                </g>
              )}
            </g>
          );
        })}

        {/* Pulsing Live Cyclist Avatar + Directional Arrow */}
        {!compact && (
          <g transform={`translate(${riderPt.x}, ${riderPt.y})`}>
            <circle r={16} fill="#22d3ee" fillOpacity={0.25} />
            <circle r={9.5} fill="#06b6d4" stroke="#ffffff" strokeWidth={2.5} />
            <g transform={`rotate(${headingDeg})`}>
              <polygon points="0,-7 4.5,4 0,1.5 -4.5,4" fill="#090d16" />
            </g>
          </g>
        )}
      </svg>

      {/* Top-Left HUD: Current Location / Next Landmark */}
      {!compact && (
        <div className="absolute top-3 left-3 z-10 flex flex-col gap-1.5 max-w-xs">
          <div className="px-3 py-1.5 rounded-xl bg-slate-950/85 backdrop-blur border border-slate-700/80 text-xs shadow-lg">
            <div className="flex items-center gap-1.5 text-cyan-300 font-semibold">
              <MapPin className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {riderState?.nextLandmark
                  ? `Menuju ${riderState.nextLandmark.name}`
                  : riderState?.currentLandmark || route.name}
              </span>
            </div>
            <div className="text-[11px] text-slate-300 mt-0.5 flex items-center gap-3 tabular-nums">
              {riderState?.nextLandmark && (
                <span>
                  {(riderState.nextLandmark.remainingM / 1000).toFixed(2)} km lagi
                </span>
              )}
              {riderState?.lat !== undefined && riderState?.lon !== undefined && (
                <span className="text-slate-400 font-mono text-[10px]">
                  {riderState.lat.toFixed(4)}, {riderState.lon.toFixed(4)}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Top-Right Controls: Layer Switcher + Follow/Overview + Zoom */}
      {!compact && (
        <div className="absolute top-3 right-3 z-10 flex flex-wrap items-center gap-1.5">
          {/* Map Layer Selector */}
          <div className="inline-flex rounded-xl bg-slate-950/90 backdrop-blur border border-slate-700/80 p-0.5 text-[11px]">
            {(
              [
                { id: 'roadmap', label: 'Google Map' },
                { id: 'hybrid', label: 'Satelit' },
                { id: 'offline', label: 'Offline' },
              ] as Array<{ id: MapLayer; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                onClick={() => setLayer(opt.id)}
                className={`px-2.5 py-1 rounded-lg font-semibold transition-colors cursor-pointer ${
                  effectiveLayer === opt.id
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            onClick={() => setFollowRider(!followRider)}
            className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold inline-flex items-center gap-1 backdrop-blur cursor-pointer ${
              followRider
                ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                : 'bg-slate-950/90 border-slate-700/80 text-slate-300'
            }`}
            title={followRider ? 'Mode Ikuti Sepeda' : 'Mode Lihat Semua Rute'}
          >
            {followRider ? <Navigation className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            {followRider ? 'Follow' : 'Full'}
          </button>

          {followRider && (
            <div className="inline-flex rounded-xl bg-slate-950/90 backdrop-blur border border-slate-700/80 overflow-hidden">
              <button
                onClick={() => setZoom((z) => Math.max(12, z - 1))}
                className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
                title="Zoom Out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setZoom((z) => Math.min(17, z + 1))}
                className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 border-l border-slate-800 cursor-pointer"
                title="Zoom In"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {isOnline && (
            <a
              href={streetViewUrl}
              target="_blank"
              rel="noreferrer"
              className="px-2.5 py-1.5 rounded-xl bg-slate-950/90 hover:bg-slate-900 border border-slate-700/80 text-[11px] font-semibold text-amber-300 inline-flex items-center gap-1 backdrop-blur"
              title="Buka Google Street View di posisi saat ini"
            >
              <ExternalLink className="w-3 h-3" /> Street View
            </a>
          )}
        </div>
      )}

      {/* Bottom Legend / Badge */}
      <div className="absolute bottom-2.5 left-3 right-3 z-10 flex items-center justify-between text-[10px] pointer-events-none">
        <div className="px-2.5 py-1 rounded-lg bg-slate-950/85 border border-slate-800 text-slate-300 flex items-center gap-2">
          <Layers className="w-3 h-3 text-cyan-400" />
          <span>
            {effectiveLayer === 'offline'
              ? 'Offline Vector GPS Map'
              : effectiveLayer === 'hybrid'
                ? 'Google Satellite Hybrid + Live GPS'
                : 'Google Roadmap + Live GPS'}
          </span>
        </div>

        {!compact && (
          <div className="px-2.5 py-1 rounded-lg bg-slate-950/85 border border-slate-800 text-slate-300 flex items-center gap-2">
            <Compass className="w-3 h-3 text-cyan-400" />
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block" /> 0–3%
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-yellow-400 inline-block" /> 3–6%
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-orange-400 inline-block" /> 6–9%
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-red-500 inline-block" /> 9%+
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
