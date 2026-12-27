import { useEffect, useMemo, useState } from 'react';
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
import { getGradientTheme } from '../core/world3d/gradientTheme';
import {
  getCachedTileUrl,
  getGoogleTileUrl,
  makeTileCacheKey,
} from '../core/routes/offlineMapPack';

type MapLayer = 'roadmap' | 'hybrid' | 'offline';

interface RouteMapViewProps {
  route: Route;
  currentDistanceM?: number;
  height?: number;
  compact?: boolean;
  variant?: 'full' | 'pip';
  isOnline?: boolean;
  onExpandClick?: () => void;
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

export function RouteMapView({
  route,
  currentDistanceM,
  height = 310,
  compact = false,
  variant = 'full',
  isOnline = true,
  onExpandClick,
}: RouteMapViewProps) {
  const isPip = variant === 'pip';
  const [layer, setLayer] = useState<MapLayer>('roadmap');
  const [followRider, setFollowRider] = useState(!compact);
  const [zoom, setZoom] = useState(compact ? 12 : isPip ? 14 : 15);
  const [failedTiles, setFailedTiles] = useState<Record<string, boolean>>({});
  const [cachedTileUrls, setCachedTileUrls] = useState<Record<string, string>>({});

  const gpsPoints = useMemo(
    () =>
      route.points.filter(
        (p): p is typeof p & { lat: number; lon: number } =>
          p.lat !== undefined && p.lon !== undefined,
      ),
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

  const viewW = isPip ? 320 : compact ? 520 : 840;
  const viewH = height;

  let activeZoom = zoom;
  let centerLat = bounds?.centerLat ?? -6.858;
  let centerLon = bounds?.centerLon ?? 107.605;

  if (bounds) {
    if (followRider && riderState?.lat !== undefined && riderState?.lon !== undefined && !compact) {
      centerLat = riderState.lat;
      centerLon = riderState.lon;
    } else {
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
  }

  const centerWorld = latLonToWorldPx(centerLat, centerLon, activeZoom);
  const originX = centerWorld.x - viewW / 2;
  const originY = centerWorld.y - viewH / 2;

  const tileCoords = useMemo(() => {
    if (!hasGps || layer === 'offline') return [];
    const maxTileIdx = Math.pow(2, activeZoom) - 1;
    const minTx = Math.max(0, Math.floor(originX / TILE_SIZE));
    const maxTx = Math.min(maxTileIdx, Math.floor((originX + viewW) / TILE_SIZE));
    const minTy = Math.max(0, Math.floor(originY / TILE_SIZE));
    const maxTy = Math.min(maxTileIdx, Math.floor((originY + viewH) / TILE_SIZE));

    const out: Array<{ cacheKey: string; tx: number; ty: number; left: number; top: number }> = [];
    for (let tx = minTx; tx <= maxTx; tx++) {
      for (let ty = minTy; ty <= maxTy; ty++) {
        out.push({
          cacheKey: makeTileCacheKey(layer, activeZoom, tx, ty),
          tx,
          ty,
          left: tx * TILE_SIZE - originX,
          top: ty * TILE_SIZE - originY,
        });
      }
    }
    return out;
  }, [hasGps, layer, activeZoom, originX, originY, viewW, viewH]);

  // Check IndexedDB offline tile cache for visible tiles so cached areas work 100% offline!
  useEffect(() => {
    if (layer === 'offline' || tileCoords.length === 0) return;
    let cancelled = false;
    void (async () => {
      const found: Record<string, string> = {};
      for (const t of tileCoords) {
        if (cachedTileUrls[t.cacheKey]) continue;
        const cached = await getCachedTileUrl(layer, activeZoom, t.tx, t.ty);
        if (cached) found[t.cacheKey] = cached;
      }
      if (!cancelled && Object.keys(found).length > 0) {
        setCachedTileUrls((prev) => ({ ...prev, ...found }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tileCoords, layer, activeZoom, cachedTileUrls]);

  if (!hasGps || !bounds) {
    return null;
  }

  const project = (lat: number, lon: number) => {
    const wp = latLonToWorldPx(lat, lon, activeZoom);
    return {
      x: wp.x - originX,
      y: wp.y - originY,
    };
  };

  const tiles = tileCoords
    .map((t) => {
      const cached = cachedTileUrls[t.cacheKey];
      if (cached) {
        return { ...t, url: cached };
      }
      if (!isOnline || layer === 'offline' || failedTiles[t.cacheKey]) {
        return null;
      }
      return { ...t, url: getGoogleTileUrl(layer, activeZoom, t.tx, t.ty) };
    })
    .filter((t): t is NonNullable<typeof t> => t !== null);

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
      className="relative w-full rounded-xl overflow-hidden bg-[#0a1222] border border-slate-700/80 select-none shadow-lg"
    >
      {/* Seamless Offline Tactical Grid fallback */}
      <div
        className="absolute inset-0 opacity-25 pointer-events-none"
        style={{
          backgroundImage:
            'linear-gradient(to right, #1e293b 1px, transparent 1px), linear-gradient(to bottom, #1e293b 1px, transparent 1px)',
          backgroundSize: isPip ? '24px 24px' : '36px 36px',
        }}
      />

      {/* Map Tiles Layer (IndexedDB cached tiles first, then online Google tiles) */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        {tiles.map((t) => (
          <img
            key={t.cacheKey}
            src={t.url}
            alt=""
            draggable={false}
            onError={() =>
              setFailedTiles((prev) => ({
                ...prev,
                [t.cacheKey]: true,
              }))
            }
            style={{
              position: 'absolute',
              left: `${(t.left / viewW) * 100}%`,
              top: `${(t.top / viewH) * 100}%`,
              width: `${(TILE_SIZE / viewW) * 100}%`,
              height: `${(TILE_SIZE / viewH) * 100}%`,
              filter:
                layer === 'roadmap'
                  ? 'brightness(0.84) contrast(1.06) saturate(0.95)'
                  : 'brightness(0.88)',
            }}
          />
        ))}
      </div>

      {/* SVG Route Polyline (6-level Gradient Colors), Landmarks & Cyclist Arrow */}
      <svg
        viewBox={`0 0 ${viewW} ${viewH}`}
        preserveAspectRatio="none"
        className="absolute inset-0 w-full h-full pointer-events-none"
      >
        <polyline
          fill="none"
          stroke="#020617"
          strokeWidth={isPip ? 6 : compact ? 7 : 10}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeOpacity={0.8}
          points={gpsPoints
            .map((p) => {
              const pt = project(p.lat, p.lon);
              return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
            })
            .join(' ')}
        />

        {gpsPoints.slice(0, -1).map((p0, idx) => {
          const p1 = gpsPoints[idx + 1];
          const a = project(p0.lat, p0.lon);
          const b = project(p1.lat, p1.lon);
          const isPassed = riderState !== null && p1.distanceM <= riderState.lapDistanceM;
          const segHex = getGradientTheme((p0.gradePct + p1.gradePct) / 2).hex;
          return (
            <line
              key={idx}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={isPassed ? '#22d3ee' : segHex}
              strokeWidth={isPip ? 3.5 : compact ? 4 : 5.5}
              strokeLinecap="round"
              strokeOpacity={0.95}
            />
          );
        })}

        {!isPip &&
          route.landmarks?.map((lm, idx) => {
            if (lm.lat === undefined || lm.lon === undefined) return null;
            const pt = project(lm.lat, lm.lon);
            if (pt.x < -30 || pt.x > viewW + 30 || pt.y < -30 || pt.y > viewH + 30) return null;
            const isStart = idx === 0;
            const isEnd = idx === (route.landmarks?.length ?? 0) - 1;
            const showLabel = !compact || isStart || isEnd;
            return (
              <g key={`${lm.name}-${idx}`}>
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

        {/* Pulsing Cyclist Marker */}
        {!compact && (
          <g transform={`translate(${riderPt.x}, ${riderPt.y})`}>
            <circle r={isPip ? 12 : 16} fill="#22d3ee" fillOpacity={0.28} />
            <circle r={isPip ? 7 : 9.5} fill="#06b6d4" stroke="#ffffff" strokeWidth={2} />
            <g transform={`rotate(${headingDeg})`}>
              <polygon
                points={isPip ? '0,-5 3.5,3 0,1 -3.5,3' : '0,-7 4.5,4 0,1.5 -4.5,4'}
                fill="#090d16"
              />
            </g>
          </g>
        )}
      </svg>

      {/* PiP Compact Header Controls */}
      {isPip && (
        <div className="absolute top-1.5 left-1.5 right-1.5 z-10 flex items-center justify-between gap-1">
          <div className="inline-flex rounded-lg bg-slate-950/90 border border-slate-700/80 p-0.5 text-[9px]">
            {(['roadmap', 'hybrid', 'offline'] as MapLayer[]).map((m) => (
              <button
                key={m}
                onClick={() => setLayer(m)}
                className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer ${
                  layer === m ? 'bg-cyan-500 text-slate-950' : 'text-slate-300'
                }`}
              >
                {m === 'roadmap' ? 'Map' : m === 'hybrid' ? 'Sat' : 'Off'}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setFollowRider(!followRider)}
              className="p-1 rounded-lg bg-slate-950/90 border border-slate-700/80 text-cyan-300 cursor-pointer"
              title={followRider ? 'Ikuti Sepeda' : 'Lihat Penuh'}
            >
              {followRider ? <Navigation className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
            </button>
            {onExpandClick && (
              <button
                onClick={onExpandClick}
                className="px-1.5 py-0.5 rounded-lg bg-cyan-500/90 text-slate-950 text-[9px] font-bold cursor-pointer"
                title="Buka Open Map"
              >
                Open Map
              </button>
            )}
          </div>
        </div>
      )}

      {/* Full Mode HUD & Controls */}
      {!compact && !isPip && (
        <>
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
                  <span>{(riderState.nextLandmark.remainingM / 1000).toFixed(2)} km lagi</span>
                )}
                {riderState?.lat !== undefined && riderState?.lon !== undefined && (
                  <span className="text-slate-400 font-mono text-[10px]">
                    {riderState.lat.toFixed(4)}, {riderState.lon.toFixed(4)}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="absolute top-3 right-3 z-10 flex flex-wrap items-center gap-1.5">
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
                    layer === opt.id ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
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
            >
              {followRider ? <Navigation className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              {followRider ? 'Follow' : 'Full'}
            </button>

            {followRider && (
              <div className="inline-flex rounded-xl bg-slate-950/90 backdrop-blur border border-slate-700/80 overflow-hidden">
                <button
                  onClick={() => setZoom((z) => Math.max(12, z - 1))}
                  className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => setZoom((z) => Math.min(17, z + 1))}
                  className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 border-l border-slate-800 cursor-pointer"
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
              >
                <ExternalLink className="w-3 h-3" /> Street View
              </a>
            )}
          </div>
        </>
      )}

      {/* Bottom Legend / PiP Next Landmark Footer */}
      {isPip ? (
        <div className="absolute bottom-1.5 left-1.5 right-1.5 z-10 px-2 py-1 rounded-lg bg-slate-950/85 border border-slate-800 text-[10px] text-slate-200 flex items-center justify-between gap-2 pointer-events-none">
          <span className="truncate font-medium">
            {riderState?.nextLandmark ? riderState.nextLandmark.name : route.name}
          </span>
          {riderState?.nextLandmark && (
            <span className="text-cyan-300 font-bold tabular-nums shrink-0">
              {(riderState.nextLandmark.remainingM / 1000).toFixed(1)} km
            </span>
          )}
        </div>
      ) : (
        <div className="absolute bottom-2.5 left-3 right-3 z-10 flex items-center justify-between text-[10px] pointer-events-none">
          <div className="px-2.5 py-1 rounded-lg bg-slate-950/85 border border-slate-800 text-slate-300 flex items-center gap-2">
            <Layers className="w-3 h-3 text-cyan-400" />
            <span>
              {layer === 'offline' || tiles.length === 0
                ? 'Offline Vector GPS Map'
                : layer === 'hybrid'
                  ? 'Google Satellite Hybrid'
                  : 'Google Roadmap'}
            </span>
          </div>

          {!compact && (
            <div className="px-2.5 py-1 rounded-lg bg-slate-950/85 border border-slate-800 text-slate-300 flex items-center gap-2">
              <Compass className="w-3 h-3 text-cyan-400" />
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block" /> Flat
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-yellow-400 inline-block" /> 2–5%
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-orange-400 inline-block" /> 5–8%
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-red-500 inline-block" /> 8–11%
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-fuchsia-500 inline-block" /> 11%+
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
