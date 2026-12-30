import { BandungLocationOptions, groupedNodes } from './BandungLocationOptions';
import { useMemo, useState } from 'react';
import {
  Compass,
  Globe,
  Loader2,
  MapPin,
  Navigation,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  BANDUNG_JUNCTION_NODES,
  BANDUNG_OPEN_EDGES,
  BANDUNG_OPEN_NODES,
  type BandungRegion,
} from '../core/routes/bandungNetworkData';
import type { Route } from '../types/cycling';
import { getRouteStateAtDistance } from '../core/physics';
import { useOnlineStore } from '../store/useOnlineStore';

interface OpenMapModalProps {
  open: boolean;
  onClose: () => void;
  isOnline: boolean;
  activeRoute?: Route;
  currentDistanceM?: number;
  onSelectOfflineHub: (startNodeId: string, destNodeId?: string) => void;
  onClickOnlineDestination: (lat: number, lon: number, label?: string) => Promise<void>;
}

const TILE_SIZE = 256;

const REGION_META: Array<{
  id: BandungRegion | 'all';
  label: string;
  color: string;
  center: { lat: number; lon: number };
  zoom: number;
}> = [
  { id: 'all', label: 'Semua Bandung Raya', color: '#f05423', center: { lat: -6.915, lon: 107.612 }, zoom: 11 },
  { id: 'utara', label: 'Utara', color: '#22c55e', center: { lat: -6.825, lon: 107.615 }, zoom: 12 },
  { id: 'pusat', label: 'Pusat', color: '#38bdf8', center: { lat: -6.912, lon: 107.618 }, zoom: 13 },
  { id: 'timur', label: 'Timur', color: '#f59e0b', center: { lat: -6.915, lon: 107.702 }, zoom: 12 },
  { id: 'selatan', label: 'Selatan', color: '#ec4899', center: { lat: -7.01, lon: 107.575 }, zoom: 12 },
  { id: 'barat', label: 'Barat', color: '#a855f7', center: { lat: -6.882, lon: 107.532 }, zoom: 12 },
];

const REGION_COLOR_MAP: Record<BandungRegion, string> = {
  utara: '#22c55e',
  pusat: '#38bdf8',
  timur: '#f59e0b',
  selatan: '#ec4899',
  barat: '#a855f7',
};

const MAJOR_HUB_IDS = new Set([
  'tangkuban_perahu',
  'lembang',
  'dago_pakar',
  'punclut',
  'rshs',
  'gasibu',
  'alun_alun',
  'cicaheum',
  'cartil',
  'ujungberung',
  'gedebage',
  'jatinangor',
  'buah_batu',
  'soreang',
  'banjaran',
  'ciwidey',
  'cimahi',
  'padalarang',
  'kbp',
]);

function latLonToWorldPx(lat: number, lon: number, zoom: number): { x: number; y: number } {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const x = ((lon + 180) / 360) * scale;
  const sinLat = Math.max(-0.9999, Math.min(0.9999, Math.sin((lat * Math.PI) / 180)));
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

function worldPxToLatLon(wx: number, wy: number, zoom: number): { lat: number; lon: number } {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const lon = (wx / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * wy) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat, lon };
}

export function OpenMapModal({
  open,
  onClose,
  isOnline,
  activeRoute,
  currentDistanceM = 0,
  onSelectOfflineHub,
  onClickOnlineDestination,
}: OpenMapModalProps) {
  const [layer, setLayer] = useState<'roadmap' | 'hybrid' | 'offline'>(isOnline ? 'roadmap' : 'offline');
  const [zoom, setZoom] = useState(11);
  const mapDots = useOnlineStore((s) => s.mapDots);
  const onlineRiders = useOnlineStore((s) => s.onlineRiders);
  const onlineBots = useOnlineStore((s) => s.onlineBots);
  const selfUid = useOnlineStore((s) => s.user?.id);
  const onlineSessionMode = useOnlineStore((s) => s.sessionMode);
  const [center, setCenter] = useState({ lat: -6.915, lon: 107.612 });
  const [regionFilter, setRegionFilter] = useState<BandungRegion | 'all'>('all');
  const [selectedStartId, setSelectedStartId] = useState<string>('rshs');
  const [selectedDestId, setSelectedDestId] = useState<string>('lembang');
  const [pickTarget, setPickTarget] = useState<'start' | 'dest'>('dest');
  const [clickedPin, setClickedPin] = useState<{ lat: number; lon: number } | null>(null);
  const [loadingOnline, setLoadingOnline] = useState(false);

  const totalRoadKm = useMemo(
    () => Math.round(BANDUNG_OPEN_EDGES.reduce((sum, e) => sum + e.distanceM, 0) / 1000),
    [],
  );

  if (!open) return null;

  const viewW = 860;
  const viewH = 440;
  const centerWorld = latLonToWorldPx(center.lat, center.lon, zoom);
  const originX = centerWorld.x - viewW / 2;
  const originY = centerWorld.y - viewH / 2;

  const project = (lat: number, lon: number) => {
    const wp = latLonToWorldPx(lat, lon, zoom);
    return { x: wp.x - originX, y: wp.y - originY };
  };

  const effectiveLayer = isOnline ? layer : 'offline';
  const maxTile = Math.pow(2, zoom) - 1;
  const minTx = Math.max(0, Math.floor(originX / TILE_SIZE));
  const maxTx = Math.min(maxTile, Math.floor((originX + viewW) / TILE_SIZE));
  const minTy = Math.max(0, Math.floor(originY / TILE_SIZE));
  const maxTy = Math.min(maxTile, Math.floor((originY + viewH) / TILE_SIZE));

  const tiles: Array<{ key: string; url: string; left: number; top: number }> = [];
  if (effectiveLayer !== 'offline') {
    const lyrs = effectiveLayer === 'hybrid' ? 'y' : 'm';
    for (let tx = minTx; tx <= maxTx; tx++) {
      for (let ty = minTy; ty <= maxTy; ty++) {
        tiles.push({
          key: `${lyrs}-${zoom}-${tx}-${ty}`,
          url: `https://mt1.google.com/vt/lyrs=${lyrs}&x=${tx}&y=${ty}&z=${zoom}&hl=id`,
          left: tx * TILE_SIZE - originX,
          top: ty * TILE_SIZE - originY,
        });
      }
    }
  }

  const riderState = activeRoute ? getRouteStateAtDistance(activeRoute, currentDistanceM) : null;

  const handleMapClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const clickX = ((e.clientX - rect.left) / rect.width) * viewW;
    const clickY = ((e.clientY - rect.top) / rect.height) * viewH;

    // Check if user clicked close to any offline Bandung Raya node (within 14px)
    let nearestNode: (typeof BANDUNG_OPEN_NODES)[number] | null = null;
    let nearestDistPx = 15;
    for (const node of BANDUNG_OPEN_NODES) {
      const pt = project(node.lat, node.lon);
      const d = Math.hypot(pt.x - clickX, pt.y - clickY);
      if (d < nearestDistPx) {
        nearestDistPx = d;
        nearestNode = node;
      }
    }

    if (nearestNode) {
      if (pickTarget === 'start') {
        setSelectedStartId(nearestNode.id);
        setPickTarget('dest');
      } else {
        setSelectedDestId(nearestNode.id);
      }
      return;
    }

    const { lat, lon } = worldPxToLatLon(originX + clickX, originY + clickY, zoom);
    setClickedPin({ lat, lon });
  };

  const handleGoToOnlinePin = async () => {
    if (!clickedPin) return;
    setLoadingOnline(true);
    try {
      await onClickOnlineDestination(clickedPin.lat, clickedPin.lon);
      setClickedPin(null);
      onClose();
    } finally {
      setLoadingOnline(false);
    }
  };

  const handleRegionJump = (region: BandungRegion | 'all') => {
    setRegionFilter(region);
    const meta = REGION_META.find((r) => r.id === region);
    if (meta) {
      setCenter(meta.center);
      setZoom(meta.zoom);
    }
  };

  const pan = (dLat: number, dLon: number) => {
    const scale = zoom <= 11 ? 2.4 : zoom === 12 ? 1.4 : 0.8;
    setCenter((c) => ({ lat: c.lat + dLat * scale, lon: c.lon + dLon * scale }));
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-3 sm:p-5">
      <div className="w-full max-w-5xl rounded-xl bg-[#131518] border border-white/12 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Globe className="w-4 h-4 text-[#f05423] shrink-0" />
            <div>
              <h2 className="font-display uppercase tracking-wide text-lg font-bold text-[#f4f4f2] leading-none">
                Free Ride — Open Map Bandung Raya ({BANDUNG_OPEN_NODES.length} Titik · {totalRoadKm} km)
              </h2>
              <p className="text-xs text-[#8c919a] mt-1">
                Klik langsung titik daerah di peta (Utara–Selatan–Timur–Barat) untuk rute 100% Offline, atau klik area bebas untuk rute Online.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#8c919a] hover:text-[#f4f4f2] hover:bg-white/5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Interactive Open Map Canvas */}
        <div className="p-4 space-y-3.5 overflow-y-auto">
          {/* Region Quick Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {REGION_META.map((reg) => {
                const count =
                  reg.id === 'all'
                    ? BANDUNG_OPEN_NODES.length
                    : groupedNodes[reg.id].length;
                const active = regionFilter === reg.id;
                return (
                  <button
                    key={reg.id}
                    onClick={() => handleRegionJump(reg.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#23272f] border-white/25 text-[#f4f4f2]'
                        : 'bg-[#181b20] border-white/[0.06] text-[#8c919a] hover:text-[#f4f4f2]'
                    }`}
                  >
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: reg.color }} />
                    {reg.label} <span className="font-mono text-[10px] opacity-75">({count})</span>
                  </button>
                );
              })}
            </div>

            <div className="inline-flex items-center gap-1 text-[10px] font-mono bg-[#181b20] border border-white/[0.08] rounded-lg p-0.5">
              <span className="px-2 text-[#8c919a]">Klik node =</span>
              <button
                onClick={() => setPickTarget('start')}
                className={`px-2 py-0.5 rounded cursor-pointer ${
                  pickTarget === 'start' ? 'bg-emerald-500 text-[#0c0d0f] font-bold' : 'text-[#8c919a]'
                }`}
              >
                Start
              </button>
              <button
                onClick={() => setPickTarget('dest')}
                className={`px-2 py-0.5 rounded cursor-pointer ${
                  pickTarget === 'dest' ? 'bg-[#f05423] text-[#f4f4f2] font-bold' : 'text-[#8c919a]'
                }`}
              >
                Tujuan
              </button>
            </div>
          </div>

          <div
            onClick={handleMapClick}
            className="relative w-full h-[270px] sm:h-[360px] rounded-lg overflow-hidden bg-[#0c0d0f] border border-white/10 cursor-crosshair select-none"
          >
            <div
              className="absolute inset-0 opacity-20 pointer-events-none"
              style={{
                backgroundImage:
                  'linear-gradient(to right, rgba(255,255,255,0.12) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.12) 1px, transparent 1px)',
                backgroundSize: '32px 32px',
              }}
            />

            <div className="absolute inset-0 pointer-events-none">
              {tiles.map((t) => (
                <img
                  key={t.key}
                  src={t.url}
                  alt=""
                  draggable={false}
                  style={{
                    position: 'absolute',
                    left: `${(t.left / viewW) * 100}%`,
                    top: `${(t.top / viewH) * 100}%`,
                    width: `${(TILE_SIZE / viewW) * 100}%`,
                    height: `${(TILE_SIZE / viewH) * 100}%`,
                    filter: effectiveLayer === 'roadmap' ? 'brightness(0.74) saturate(0.75)' : 'brightness(0.84)',
                  }}
                />
              ))}
            </div>

            <svg viewBox={`0 0 ${viewW} ${viewH}`} preserveAspectRatio="none" className="absolute inset-0 w-full h-full pointer-events-none">
              {/* Crisp dark outline halo under deduplicated OSM road lines for readability */}
              {BANDUNG_OPEN_EDGES.map((edge) => {
                const polyPts = edge.points
                  .filter((p) => p.lat !== undefined && p.lon !== undefined)
                  .map((p) => {
                    const pt = project(p.lat!, p.lon!);
                    return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
                  })
                  .join(' ');
                return (
                  <g key={edge.id}>
                    <polyline
                      fill="none"
                      stroke="#0c0d0f"
                      strokeWidth={zoom <= 11 ? 3.4 : 4.8}
                      strokeOpacity={0.55}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={polyPts}
                    />
                    <polyline
                      fill="none"
                      stroke="#f4f4f2"
                      strokeWidth={zoom <= 11 ? 1.8 : 2.8}
                      strokeOpacity={zoom <= 11 ? 0.72 : 0.88}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={polyPts}
                    />
                  </g>
                );
              })}

              {/* Real OSM 3-way / 4-way road intersection markers (visible when zoomed in >= 12) */}
              {zoom >= 12 &&
                BANDUNG_JUNCTION_NODES.map((jNode) => {
                  const pt = project(jNode.lat, jNode.lon);
                  if (pt.x < -12 || pt.x > viewW + 12 || pt.y < -12 || pt.y > viewH + 12) return null;
                  return (
                    <circle
                      key={jNode.id}
                      cx={pt.x}
                      cy={pt.y}
                      r={zoom >= 13 ? 3.1 : 2.2}
                      fill="#181b20"
                      stroke="#f4f4f2"
                      strokeWidth={1.2}
                      opacity={0.85}
                    />
                  );
                })}

              {onlineSessionMode === 'online' &&
                onlineBots
                  .filter((b) => b.lat !== undefined && b.lon !== undefined && (b.lat !== 0 || b.lon !== 0))
                  .map((b) => {
                    const bp = project(b.lat!, b.lon!);
                    if (bp.x < -16 || bp.x > viewW + 16 || bp.y < -16 || bp.y > viewH + 16) return null;
                    return (
                      <g key={`om-bot-${b.uid}`} transform={`translate(${bp.x}, ${bp.y})`}>
                        <circle r={3.5} fill={b.jersey || '#38bdf8'} stroke="#0c0d0f" strokeWidth={1.1} opacity={0.88} />
                      </g>
                    );
                  })}

              {onlineSessionMode === 'online' &&
                mapDots
                  .filter(
                    (dot) =>
                      dot.uid !== selfUid &&
                      !onlineRiders.some((r) => r.uid === dot.uid && (r.lat || r.lon)),
                  )
                  .map((dot) => {
                    if (!Number.isFinite(dot.lat) || !Number.isFinite(dot.lon)) return null;
                    const dp = project(dot.lat, dot.lon);
                    if (dp.x < -16 || dp.x > viewW + 16 || dp.y < -16 || dp.y > viewH + 16) return null;
                    return (
                      <g key={`om-dot-${dot.uid}`} transform={`translate(${dp.x}, ${dp.y})`}>
                        <circle r={7} fill={dot.jersey || '#38bdf8'} fillOpacity={0.3} />
                        <circle r={4} fill={dot.jersey || '#38bdf8'} stroke="#0c0d0f" strokeWidth={1.3} />
                      </g>
                    );
                  })}

              {onlineSessionMode === 'online' &&
                onlineRiders
                  .filter((r) => r.uid !== selfUid && r.lat !== undefined && r.lon !== undefined && (r.lat !== 0 || r.lon !== 0))
                  .map((r) => {
                    const rp = project(r.lat!, r.lon!);
                    if (rp.x < -16 || rp.x > viewW + 16 || rp.y < -16 || rp.y > viewH + 16) return null;
                    return (
                      <g key={`om-live-${r.uid}`} transform={`translate(${rp.x}, ${rp.y})`}>
                        <circle r={9} fill="#22d3ee" fillOpacity={0.32} />
                        <circle r={5.2} fill={r.jersey || '#06b6d4'} stroke="#ffffff" strokeWidth={1.6} />
                      </g>
                    );
                  })}

              {riderState?.lat !== undefined && riderState?.lon !== undefined && (() => {
                const rp = project(riderState.lat, riderState.lon);
                return (
                  <g transform={`translate(${rp.x}, ${rp.y})`}>
                    <circle r={12} fill="#f05423" fillOpacity={0.28} />
                    <circle r={6} fill="#f05423" stroke="#f4f4f2" strokeWidth={2} />
                  </g>
                );
              })()}

              {BANDUNG_OPEN_NODES.map((node) => {
                const pt = project(node.lat, node.lon);
                if (pt.x < -30 || pt.x > viewW + 30 || pt.y < -30 || pt.y > viewH + 30) return null;
                const isStart = node.id === selectedStartId;
                const isDest = node.id === selectedDestId;
                const matchesRegion = regionFilter === 'all' || node.region === regionFilter;
                const showLabel =
                  isStart ||
                  isDest ||
                  (zoom >= 13 && matchesRegion) ||
                  (zoom === 12 && (matchesRegion && (regionFilter !== 'all' || MAJOR_HUB_IDS.has(node.id)))) ||
                  (zoom <= 11 && MAJOR_HUB_IDS.has(node.id));
                const shortName = node.name.split(' / ')[0].split(' (')[0];

                return (
                  <g key={node.id} opacity={matchesRegion || isStart || isDest ? 1 : 0.35}>
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={isStart || isDest ? 6.8 : zoom <= 11 ? 3.8 : 4.6}
                      fill={isStart ? '#10b981' : isDest ? '#f05423' : REGION_COLOR_MAP[node.region]}
                      stroke="#0c0d0f"
                      strokeWidth={1.6}
                    />
                    {showLabel && (
                      <g transform={`translate(${pt.x + 7}, ${pt.y + 3.5})`}>
                        <rect
                          x={-3}
                          y={-10}
                          width={shortName.length * 5.6 + 8}
                          height={14}
                          rx={3}
                          fill={isStart ? '#064e3b' : isDest ? '#7c2d12' : '#101215'}
                          fillOpacity={0.92}
                        />
                        <text fill="#f4f4f2" fontSize="9.5" fontWeight="600">
                          {shortName}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {clickedPin && (() => {
                const cp = project(clickedPin.lat, clickedPin.lon);
                return (
                  <g transform={`translate(${cp.x}, ${cp.y})`}>
                    <circle r={11} fill="#eab308" fillOpacity={0.3} />
                    <circle r={6} fill="#eab308" stroke="#0c0d0f" strokeWidth={2} />
                  </g>
                );
              })()}
            </svg>

            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute top-3 right-3 flex items-center gap-1.5"
            >
              <div className="inline-flex rounded-lg bg-[#101215]/92 border border-white/10 p-0.5 text-[11px]">
                {(['roadmap', 'hybrid', 'offline'] as const).map((l) => (
                  <button
                    key={l}
                    onClick={() => setLayer(l)}
                    className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                      effectiveLayer === l ? 'bg-[#f05423] text-[#f4f4f2]' : 'text-[#8c919a] hover:text-[#f4f4f2]'
                    }`}
                  >
                    {l === 'roadmap' ? 'Map' : l === 'hybrid' ? 'Satelit' : 'Offline'}
                  </button>
                ))}
              </div>
              <div className="inline-flex rounded-lg bg-[#101215]/92 border border-white/10 overflow-hidden">
                <button
                  onClick={() => setZoom((z) => Math.max(10, z - 1))}
                  className="p-1.5 text-[#c7cbd1] hover:bg-white/5 cursor-pointer"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => setZoom((z) => Math.min(16, z + 1))}
                  className="p-1.5 text-[#c7cbd1] hover:bg-white/5 border-l border-white/10 cursor-pointer"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute bottom-3 right-3 flex items-center gap-1 bg-[#101215]/92 border border-white/10 rounded-lg p-1 text-[10px] font-mono text-[#c7cbd1]"
            >
              <button onClick={() => pan(0.018, 0)} className="px-2 py-1 hover:bg-white/5 rounded cursor-pointer">↑</button>
              <button onClick={() => pan(-0.018, 0)} className="px-2 py-1 hover:bg-white/5 rounded cursor-pointer">↓</button>
              <button onClick={() => pan(0, -0.018)} className="px-2 py-1 hover:bg-white/5 rounded cursor-pointer">←</button>
              <button onClick={() => pan(0, 0.018)} className="px-2 py-1 hover:bg-white/5 rounded cursor-pointer">→</button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-4 rounded-lg bg-[#181b20] border border-white/[0.08] space-y-3">
              <div className="text-xs font-semibold text-[#f4f4f2] flex items-center gap-1.5">
                <Compass className="w-4 h-4 text-[#f05423]" /> Jaringan Jalan Bandung Raya (60 Titik · 100% Offline)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="block text-[#8c919a] mb-1">Titik Start (Hijau)</label>
                  <select
                    value={selectedStartId}
                    onChange={(e) => setSelectedStartId(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg bg-[#0c0d0f] border border-white/10 text-[#f4f4f2]"
                  >
                    <BandungLocationOptions />
                  </select>
                </div>
                <div>
                  <label className="block text-[#8c919a] mb-1">Arah Awal / Tujuan (Opsional · Semua Jalur Terbuka)</label>
                  <select
                    value={selectedDestId}
                    onChange={(e) => setSelectedDestId(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg bg-[#0c0d0f] border border-white/10 text-[#f4f4f2]"
                  >
                    <option value="">🌐 Bebas Jelajah (Tanpa Tujuan Tetap)</option>
                    <BandungLocationOptions />
                  </select>
                </div>
              </div>
              <button
                onClick={() => {
                  onSelectOfflineHub(selectedStartId, selectedDestId || undefined);
                  onClose();
                }}
                className="w-full px-4 py-2 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Navigation className="w-3.5 h-3.5" /> Mulai Free Ride (Semua Jalur Terbuka)
              </button>
            </div>

            <div className="p-4 rounded-lg bg-[#181b20] border border-white/[0.08] flex flex-col justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-[#f4f4f2] flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-amber-400" /> Klik Tujuan Bebas di Peta (Online Reroute)
                </div>
                <p className="text-[11px] text-[#8c919a] mt-1">
                  Klik area kosong di peta untuk menjatuhkan pin kuning di jalan mana saja di luar 60 titik utama, lalu sambungkan rute 3D langsung saat online.
                </p>
                {clickedPin && (
                  <div className="mt-2 px-2.5 py-1.5 rounded bg-[#0c0d0f] border border-white/10 text-[11px] font-mono text-amber-300">
                    Pin: {clickedPin.lat.toFixed(5)}, {clickedPin.lon.toFixed(5)}
                  </div>
                )}
              </div>
              <button
                disabled={!clickedPin || !isOnline || loadingOnline}
                onClick={() => void handleGoToOnlinePin()}
                className="w-full px-4 py-2 rounded-lg bg-[#1f2329] hover:bg-[#2a2f38] border border-white/12 disabled:opacity-40 text-[#f4f4f2] font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {loadingOnline ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Menyambungkan Rute &amp; Elevasi...
                  </>
                ) : !isOnline ? (
                  'Butuh Internet untuk Pin Online'
                ) : (
                  'Arahkan Sepeda ke Pin Kuning Ini'
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
