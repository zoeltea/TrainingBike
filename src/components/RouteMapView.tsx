import { useEffect, useMemo, useRef, useState } from 'react';
import {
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
import { useOnlineStore } from '../store/useOnlineStore';
import {
  getCachedTileUrl,
  getGoogleTileUrl,
  makeTileCacheKey,
} from '../core/routes/offlineMapPack';
import {
  BANDUNG_JUNCTION_NODES,
  BANDUNG_OPEN_EDGES,
} from '../core/routes/bandungNetworkData';

const BANDUNG_EDGE_BBOXES = BANDUNG_OPEN_EDGES.map((edge) => {
  let minLat = 90;
  let maxLat = -90;
  let minLon = 180;
  let maxLon = -180;
  for (const p of edge.points) {
    if (p.lat === undefined || p.lon === undefined) continue;
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lon < minLon) minLon = p.lon;
    if (p.lon > maxLon) maxLon = p.lon;
  }
  return { edge, minLat, maxLat, minLon, maxLon };
});

type MapLayer = 'roadmap' | 'hybrid' | 'offline';

interface RouteMapViewProps {
  route: Route;
  currentDistanceM?: number;
  height?: number;
  compact?: boolean;
  fitWidth?: boolean;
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
  fitWidth = false,
  variant = 'full',
  isOnline = true,
  onExpandClick,
}: RouteMapViewProps) {
  const isPip = variant === 'pip';
  const mapDots = useOnlineStore((s) => s.mapDots);
  const onlineBots = useOnlineStore((s) => s.onlineBots);
  const onlineRiders = useOnlineStore((s) => s.onlineRiders);
  const selfUid = useOnlineStore((s) => s.user?.id);
  const onlineSessionMode = useOnlineStore((s) => s.sessionMode);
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

  const mapRef = useRef<HTMLDivElement>(null);
  const [mapWidth, setMapWidth] = useState(0);

  useEffect(() => {
    const container = mapRef.current;
    if (!fitWidth || !container) return;
    const observer = new ResizeObserver(([entry]) => {
      setMapWidth(entry.contentRect.width);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [fitWidth, hasGps]);

  const viewW = fitWidth && mapWidth ? mapWidth : isPip ? 320 : compact ? 520 : 840;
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

  const isBandungArea =
    bounds.minLat >= -7.22 &&
    bounds.maxLat <= -6.65 &&
    bounds.minLon >= 107.35 &&
    bounds.maxLon <= 107.9;

  const visibleBandungEdges = isBandungArea
    ? BANDUNG_EDGE_BBOXES.filter(({ minLat, maxLat, minLon, maxLon }) => {
        const pNW = project(maxLat, minLon);
        const pSE = project(minLat, maxLon);
        return pSE.x >= -36 && pNW.x <= viewW + 36 && pSE.y >= -36 && pNW.y <= viewH + 36;
      })
    : [];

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
      ref={mapRef}
      style={{ height: fitWidth ? height + 2 : height }}
      className="relative w-full rounded-lg overflow-hidden bg-[#101215] border border-white/10 select-none shadow-lg"
    >
      {/* Clean Offline Topographic Grid */}
      <div
        className="absolute inset-0 opacity-20 pointer-events-none"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(255,255,255,0.12) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.12) 1px, transparent 1px)',
          backgroundSize: isPip ? '24px 24px' : '36px 36px',
        }}
      />

      {/* Map Tiles Layer */}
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
                  ? 'brightness(0.76) contrast(1.08) saturate(0.75)'
                  : 'brightness(0.84) saturate(0.9)',
            }}
          />
        ))}
      </div>

      {/* SVG Route Polyline, Landmarks & Rider Arrow */}
      <svg
        viewBox={`0 0 ${viewW} ${viewH}`}
        preserveAspectRatio="none"
        className="absolute inset-0 w-full h-full pointer-events-none"
      >
        {/* Full Open Bandung Raya OSM Road Network underneath active route (zero cutoffs!) */}
        {visibleBandungEdges.map(({ edge }) => {
          const polyPts = edge.points
            .filter((p) => p.lat !== undefined && p.lon !== undefined)
            .map((p) => {
              const pt = project(p.lat!, p.lon!);
              return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
            })
            .join(' ');
          return (
            <g key={`bg-osm-${edge.id}`}>
              <polyline
                fill="none"
                stroke="#0c0d0f"
                strokeWidth={isPip ? 3.8 : compact ? 4.4 : 5.4}
                strokeOpacity={0.55}
                strokeLinecap="round"
                strokeLinejoin="round"
                points={polyPts}
              />
              <polyline
                fill="none"
                stroke="#e2e8f0"
                strokeWidth={isPip ? 2.0 : compact ? 2.2 : 2.8}
                strokeOpacity={isPip ? 0.56 : 0.65}
                strokeLinecap="round"
                strokeLinejoin="round"
                points={polyPts}
              />
            </g>
          );
        })}

        {/* Real OSM Simpang 3 / Simpang 4 intersection markers */}
        {isBandungArea &&
          activeZoom >= 13 &&
          BANDUNG_JUNCTION_NODES.map((jNode) => {
            const pt = project(jNode.lat, jNode.lon);
            if (pt.x < -12 || pt.x > viewW + 12 || pt.y < -12 || pt.y > viewH + 12) return null;
            return (
              <circle
                key={`bg-junc-${jNode.id}`}
                cx={pt.x}
                cy={pt.y}
                r={isPip ? 2.2 : 3.0}
                fill="#131518"
                stroke="#f4f4f2"
                strokeWidth={1.1}
                opacity={0.82}
              />
            );
          })}

        <polyline
          fill="none"
          stroke="#0c0d0f"
          strokeWidth={isPip ? 6 : compact ? 7 : 9}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeOpacity={0.85}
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
              stroke={isPassed ? '#f4f4f2' : segHex}
              strokeWidth={isPip ? 3.2 : compact ? 3.8 : 5}
              strokeLinecap="round"
              strokeOpacity={isPassed ? 0.92 : 0.9}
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
            const isStopWaypoint = lm.name.startsWith('Tujuan ');
            const showLabel = !compact || isStart || isEnd || isStopWaypoint;
            return (
              <g key={`${lm.name}-${idx}`}>
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={isStart || isEnd ? 6 : isStopWaypoint ? 5 : 4}
                  fill={isStart ? '#10b981' : isEnd ? '#f05423' : isStopWaypoint ? '#38bdf8' : '#131518'}
                  stroke="#f4f4f2"
                  strokeWidth={1.8}
                />
                {showLabel && (
                  <g transform={`translate(${pt.x + 9}, ${pt.y + 4})`}>
                    <rect
                      x={-4}
                      y={-12}
                      width={lm.name.length * 6.3 + 10}
                      height={16}
                      rx={3}
                      fill="#101215"
                      fillOpacity={0.9}
                      stroke="rgba(255,255,255,0.14)"
                      strokeWidth={0.8}
                    />
                    <text fill="#f4f4f2" fontSize="10.5" fontWeight="600">
                      {lm.name}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

        {/* Live Online Server Bots (supports both GPS open-world & 1D peloton) */}
        {onlineSessionMode === 'online' &&
          onlineBots.map((bot) => {
            const hasBotGps =
              bot.lat !== undefined && bot.lon !== undefined && (bot.lat !== 0 || bot.lon !== 0);
            const bs = hasBotGps ? null : getRouteStateAtDistance(route, bot.d);
            const lat = hasBotGps ? bot.lat! : bs?.lat;
            const lon = hasBotGps ? bot.lon! : bs?.lon;
            if (lat === undefined || lon === undefined) return null;
            const pt = project(lat, lon);
            if (pt.x < -12 || pt.x > viewW + 12 || pt.y < -12 || pt.y > viewH + 12) return null;
            const isPacer = bot.role === 'pacer';
            return (
              <g key={`bot-dot-${bot.uid}`} transform={`translate(${pt.x}, ${pt.y})`}>
                {isPacer && <circle r={isPip ? 8 : 10} fill={bot.jersey || '#eab308'} fillOpacity={0.32} />}
                <circle
                  r={isPacer ? (isPip ? 4.5 : 5.5) : 3.2}
                  fill={bot.jersey || '#38bdf8'}
                  stroke={isPacer ? '#f4f4f2' : '#0c0d0f'}
                  strokeWidth={isPacer ? 1.6 : 1.1}
                />
              </g>
            );
          })}

        {/* Global distant map dots (excluding self & riders already rendered at 4 Hz) */}
        {onlineSessionMode === 'online' &&
          mapDots
            .filter(
              (dot) =>
                dot.uid !== selfUid &&
                !onlineRiders.some((r) => r.uid === dot.uid && (r.lat || r.lon)),
            )
            .map((dot) => {
              if (!Number.isFinite(dot.lat) || !Number.isFinite(dot.lon)) return null;
              const pt = project(dot.lat, dot.lon);
              if (pt.x < -10 || pt.x > viewW + 10 || pt.y < -10 || pt.y > viewH + 10) return null;
              return (
                <g key={`dot-${dot.uid}`} transform={`translate(${pt.x}, ${pt.y})`}>
                  <circle r={isPip ? 5 : 6.5} fill={dot.jersey || '#38bdf8'} fillOpacity={0.28} />
                  <circle r={isPip ? 3 : 4} fill={dot.jersey || '#38bdf8'} stroke="#0c0d0f" strokeWidth={1.2} />
                </g>
              );
            })}

        {/* Crisp Vermilion Cyclist Marker (Self) */}
        {!compact && (
          <g transform={`translate(${riderPt.x}, ${riderPt.y})`}>
            <circle r={isPip ? 11 : 14} fill="#f05423" fillOpacity={0.22} />
            <circle r={isPip ? 6.5 : 8.5} fill="#f05423" stroke="#f4f4f2" strokeWidth={2} />
            <g transform={`rotate(${headingDeg})`}>
              <polygon
                points={isPip ? '0,-4.5 3,2.5 0,1 -3,2.5' : '0,-6 4,3.5 0,1.2 -4,3.5'}
                fill="#f4f4f2"
              />
            </g>
          </g>
        )}

        {/* Real-Time 4 Hz Online Human Riders rendered ABOVE self halo with heading arrow & anti-overlap */}
        {onlineSessionMode === 'online' &&
          onlineRiders
            .filter((r) => r.uid !== selfUid && r.lat !== undefined && r.lon !== undefined && (r.lat !== 0 || r.lon !== 0))
            .map((r, idx) => {
              const rawPt = project(r.lat!, r.lon!);
              if (rawPt.x < -16 || rawPt.x > viewW + 16 || rawPt.y < -16 || rawPt.y > viewH + 16) {
                return null;
              }
              // Prevent overlapping directly underneath self marker when riding side-by-side (0-5m)!
              const dSelf = Math.hypot(rawPt.x - riderPt.x, rawPt.y - riderPt.y);
              let drawX = rawPt.x;
              let drawY = rawPt.y;
              if (!compact && dSelf < (isPip ? 8 : 11)) {
                const ang = ((idx * 1.9 + 0.65) % (Math.PI * 2));
                const nudge = isPip ? 9 : 12;
                drawX = riderPt.x + Math.cos(ang) * nudge;
                drawY = riderPt.y + Math.sin(ang) * nudge;
              }
              const rHdg = r.hdg ?? 0;
              return (
                <g key={`live-human-${r.uid}`} transform={`translate(${drawX}, ${drawY})`}>
                  <circle r={isPip ? 8.5 : 10.5} fill="#22d3ee" fillOpacity={0.28} />
                  <circle
                    r={isPip ? 5.2 : 6.5}
                    fill={r.jersey || '#06b6d4'}
                    stroke="#ffffff"
                    strokeWidth={1.8}
                  />
                  <g transform={`rotate(${rHdg})`}>
                    <polygon
                      points={isPip ? '0,-3.5 2.4,2 0,0.8 -2.4,2' : '0,-4.5 3,2.6 0,1 -3,2.6'}
                      fill="#ffffff"
                    />
                  </g>
                  {!isPip && (
                    <g transform="translate(8, 3)">
                      <rect
                        x={-2}
                        y={-9}
                        width={Math.min(12, r.name.length) * 5.6 + 8}
                        height={13}
                        rx={3}
                        fill="#0c0d0f"
                        fillOpacity={0.88}
                        stroke="#22d3ee"
                        strokeWidth={0.8}
                      />
                      <text fill="#e0f2fe" fontSize="9.5" fontWeight="600">
                        {r.name.slice(0, 12)}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
      </svg>

      {/* PiP Compact Controls (zero backdrop-blur) */}
      {isPip && (
        <div className="absolute top-1.5 left-1.5 right-1.5 z-10 flex items-center justify-between gap-1">
          <div className="inline-flex rounded bg-[#101215]/92 border border-white/10 p-0.5 text-[9px] font-mono">
            {(['roadmap', 'hybrid', 'offline'] as MapLayer[]).map((m) => (
              <button
                key={m}
                onClick={() => setLayer(m)}
                className={`px-1.5 py-0.5 rounded-sm cursor-pointer ${
                  layer === m ? 'bg-[#f05423] text-[#f4f4f2]' : 'text-[#8c919a] hover:text-[#f4f4f2]'
                }`}
              >
                {m === 'roadmap' ? 'Map' : m === 'hybrid' ? 'Sat' : 'Off'}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setFollowRider(!followRider)}
              className="p-1 rounded bg-[#101215]/92 border border-white/10 text-[#f4f4f2] cursor-pointer"
              title={followRider ? 'Ikuti Sepeda' : 'Lihat Penuh'}
            >
              {followRider ? <Navigation className="w-3 h-3 text-[#f05423]" /> : <Maximize2 className="w-3 h-3" />}
            </button>
            {onExpandClick && (
              <button
                onClick={onExpandClick}
                className="px-1.5 py-0.5 rounded bg-[#101215]/92 hover:bg-[#1b1e24] border border-white/15 text-[#f4f4f2] text-[9px] font-mono cursor-pointer"
                title="Buka Open Map"
              >
                Expand
              </button>
            )}
          </div>
        </div>
      )}

      {/* Full Mode Controls (Non-overlapping responsive flex bar) */}
      {!compact && !isPip && (
        <div className="absolute top-2.5 left-2.5 right-2.5 z-10 flex flex-wrap items-start justify-between gap-2 pointer-events-none">
          <div className="px-3 py-1.5 rounded-lg bg-[#101215]/92 border border-white/10 text-xs max-w-full sm:max-w-xs pointer-events-auto">
            <div className="flex items-center gap-1.5 text-[#f4f4f2] font-medium">
              <MapPin className="w-3.5 h-3.5 text-[#f05423] shrink-0" />
              <span className="truncate">
                {riderState?.nextLandmark
                  ? `Menuju ${riderState.nextLandmark.name}`
                  : riderState?.currentLandmark || route.name}
              </span>
            </div>
            <div className="text-[11px] font-mono text-[#8c919a] mt-0.5 flex flex-wrap items-center gap-2 tabular-nums">
              {riderState?.nextLandmark && (
                <span>{(riderState.nextLandmark.remainingM / 1000).toFixed(2)} km lagi</span>
              )}
              {riderState?.lat !== undefined && riderState?.lon !== undefined && (
                <span className="text-[10px]">
                  {riderState.lat.toFixed(4)}, {riderState.lon.toFixed(4)}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pointer-events-auto">
            <div className="inline-flex rounded-lg bg-[#101215]/92 border border-white/10 p-0.5 text-[11px]">
              {(
                [
                  { id: 'roadmap', label: 'Map' },
                  { id: 'hybrid', label: 'Satelit' },
                  { id: 'offline', label: 'Offline' },
                ] as Array<{ id: MapLayer; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  onClick={() => setLayer(opt.id)}
                  className={`px-2 py-1 rounded font-medium transition-colors cursor-pointer ${
                    layer === opt.id ? 'bg-[#f05423] text-[#f4f4f2]' : 'text-[#8c919a] hover:text-[#f4f4f2]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              onClick={() => setFollowRider(!followRider)}
              className={`px-2 py-1.5 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                followRider
                  ? 'bg-[#1f2329] border-white/15 text-[#f4f4f2]'
                  : 'bg-[#101215]/92 border-white/10 text-[#8c919a]'
              }`}
            >
              {followRider ? <Navigation className="w-3.5 h-3.5 text-[#f05423]" /> : <Maximize2 className="w-3.5 h-3.5" />}
              {followRider ? 'Follow' : 'Full'}
            </button>

            {followRider && (
              <div className="inline-flex rounded-lg bg-[#101215]/92 border border-white/10 overflow-hidden">
                <button
                  onClick={() => setZoom((z) => Math.max(12, z - 1))}
                  className="p-1.5 text-[#c7cbd1] hover:text-[#f4f4f2] hover:bg-white/5 cursor-pointer"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => setZoom((z) => Math.min(17, z + 1))}
                  className="p-1.5 text-[#c7cbd1] hover:text-[#f4f4f2] hover:bg-white/5 border-l border-white/10 cursor-pointer"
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
                className="px-2 py-1.5 rounded-lg bg-[#101215]/92 hover:bg-[#1b1e24] border border-white/10 text-[11px] font-medium text-[#c7cbd1] hover:text-[#f4f4f2] inline-flex items-center gap-1"
              >
                <ExternalLink className="w-3 h-3" /> <span className="hidden sm:inline">Street View</span>
              </a>
            )}
          </div>
        </div>
      )}

      {/* Bottom Legend / PiP Next Landmark Footer */}
      {isPip ? (
        <div className="absolute bottom-1.5 left-1.5 right-1.5 z-10 px-2 py-1 rounded bg-[#101215]/92 border border-white/10 text-[10px] text-[#f4f4f2] flex items-center justify-between gap-2 pointer-events-none">
          <span className="truncate font-medium">
            {riderState?.nextLandmark ? riderState.nextLandmark.name : route.name}
          </span>
          {riderState?.nextLandmark && (
            <span className="text-[#f05423] font-mono tabular-nums shrink-0">
              {(riderState.nextLandmark.remainingM / 1000).toFixed(1)} km
            </span>
          )}
        </div>
      ) : (
        <div className="absolute bottom-2.5 left-2.5 right-2.5 z-10 flex flex-wrap items-center justify-between gap-1.5 text-[10px] font-mono pointer-events-none">
          <div className="px-2.5 py-1 rounded bg-[#101215]/90 border border-white/10 text-[#c7cbd1] flex items-center gap-2">
            <Layers className="w-3 h-3 text-[#f05423]" />
            <span>
              {layer === 'offline' || tiles.length === 0
                ? 'Offline Vector GPS'
                : layer === 'hybrid'
                  ? 'Satellite Hybrid'
                  : 'Roadmap'}
            </span>
          </div>

          {!compact && (
            <div className="hidden sm:flex px-2.5 py-1 rounded bg-[#101215]/90 border border-white/10 text-[#c7cbd1] items-center gap-2.5">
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
