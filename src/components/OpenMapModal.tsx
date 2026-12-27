import { useState } from 'react';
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
import { BANDUNG_OPEN_EDGES, BANDUNG_OPEN_NODES } from '../core/routes/bandungNetworkData';
import type { Route } from '../types/cycling';
import { getRouteStateAtDistance } from '../core/physics';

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

/**
 * Interactive Open Map modal for Free Ride Exploration:
 * - 100% Offline: click any North Bandung hub node (Start -> Destination) on the connected road graph.
 * - Online: click ANY point on the Google Map / Satellite to route there on-the-fly!
 */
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
  const [zoom, setZoom] = useState(13);
  const [center, setCenter] = useState({ lat: -6.858, lon: 107.608 });
  const [selectedStartId, setSelectedStartId] = useState<string>('rshs');
  const [selectedDestId, setSelectedDestId] = useState<string>('lembang');
  const [clickedPin, setClickedPin] = useState<{ lat: number; lon: number } | null>(null);
  const [loadingOnline, setLoadingOnline] = useState(false);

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

  const pan = (dLat: number, dLon: number) => {
    setCenter((c) => ({ lat: c.lat + dLat, lon: c.lon + dLon }));
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
      <div className="w-full max-w-5xl rounded-2xl bg-[#0e1628] border border-cyan-500/35 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-cyan-500/15 text-cyan-400">
              <Globe className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">Free Ride — Open Map Explorer</h2>
              <p className="text-[11px] text-slate-400">
                Pilih titik di jaringan jalan <strong>Bandung Utara (100% Offline)</strong>, atau klik titik mana saja di peta untuk menyambung rute langsung (Online).
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Interactive Open Map Canvas */}
        <div className="p-4 space-y-4 overflow-y-auto">
          <div
            onClick={handleMapClick}
            style={{ height: 390 }}
            className="relative w-full rounded-xl overflow-hidden bg-[#0a1222] border border-slate-800 cursor-crosshair select-none"
          >
            <div
              className="absolute inset-0 opacity-25 pointer-events-none"
              style={{
                backgroundImage:
                  'linear-gradient(to right, #1e293b 1px, transparent 1px), linear-gradient(to bottom, #1e293b 1px, transparent 1px)',
                backgroundSize: '32px 32px',
              }}
            />

            {/* Map Tiles */}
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
                    filter: effectiveLayer === 'roadmap' ? 'brightness(0.86)' : 'brightness(0.9)',
                  }}
                />
              ))}
            </div>

            {/* Offline Connected Bandung North Road Graph SVG Overlay */}
            <svg viewBox={`0 0 ${viewW} ${viewH}`} preserveAspectRatio="none" className="absolute inset-0 w-full h-full pointer-events-none">
              {BANDUNG_OPEN_EDGES.map((edge) => (
                <polyline
                  key={edge.id}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth={4}
                  strokeOpacity={0.75}
                  strokeLinecap="round"
                  points={edge.points
                    .filter((p) => p.lat !== undefined && p.lon !== undefined)
                    .map((p) => {
                      const pt = project(p.lat!, p.lon!);
                      return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
                    })
                    .join(' ')}
                />
              ))}

              {/* Active Rider Position */}
              {riderState?.lat !== undefined && riderState?.lon !== undefined && (() => {
                const rp = project(riderState.lat, riderState.lon);
                return (
                  <g transform={`translate(${rp.x}, ${rp.y})`}>
                    <circle r={12} fill="#22d3ee" fillOpacity={0.3} />
                    <circle r={6} fill="#22d3ee" stroke="#ffffff" strokeWidth={2} />
                  </g>
                );
              })()}

              {/* Offline Hub Nodes */}
              {BANDUNG_OPEN_NODES.map((node) => {
                const pt = project(node.lat, node.lon);
                const isStart = node.id === selectedStartId;
                const isDest = node.id === selectedDestId;
                return (
                  <g key={node.id}>
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={isStart || isDest ? 7 : 5}
                      fill={isStart ? '#10b981' : isDest ? '#f43f5e' : '#0f172a'}
                      stroke="#ffffff"
                      strokeWidth={2}
                    />
                    <g transform={`translate(${pt.x + 8}, ${pt.y + 4})`}>
                      <rect
                        x={-3}
                        y={-11}
                        width={node.name.length * 5.8 + 8}
                        height={15}
                        rx={4}
                        fill="#090d16"
                        fillOpacity={0.84}
                      />
                      <text fill="#f8fafc" fontSize="10" fontWeight="600">
                        {node.name}
                      </text>
                    </g>
                  </g>
                );
              })}

              {/* Clicked Custom Pin */}
              {clickedPin && (() => {
                const cp = project(clickedPin.lat, clickedPin.lon);
                return (
                  <g transform={`translate(${cp.x}, ${cp.y})`}>
                    <circle r={11} fill="#facc15" fillOpacity={0.3} />
                    <circle r={6} fill="#facc15" stroke="#090d16" strokeWidth={2} />
                  </g>
                );
              })()}
            </svg>

            {/* Map Controls Overlay (stop propagation so clicking buttons doesn't drop a pin) */}
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute top-3 right-3 flex items-center gap-1.5"
            >
              <div className="inline-flex rounded-xl bg-slate-950/90 border border-slate-700 p-0.5 text-[11px]">
                {(['roadmap', 'hybrid', 'offline'] as const).map((l) => (
                  <button
                    key={l}
                    onClick={() => setLayer(l)}
                    className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer ${
                      effectiveLayer === l ? 'bg-cyan-500 text-slate-950' : 'text-slate-300'
                    }`}
                  >
                    {l === 'roadmap' ? 'Google Map' : l === 'hybrid' ? 'Satelit' : 'Offline'}
                  </button>
                ))}
              </div>
              <div className="inline-flex rounded-xl bg-slate-950/90 border border-slate-700 overflow-hidden">
                <button
                  onClick={() => setZoom((z) => Math.max(11, z - 1))}
                  className="p-1.5 text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => setZoom((z) => Math.min(16, z + 1))}
                  className="p-1.5 text-slate-300 hover:bg-slate-800 border-l border-slate-800 cursor-pointer"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Pan Controls */}
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute bottom-3 right-3 flex items-center gap-1 bg-slate-950/90 border border-slate-700 rounded-xl p-1 text-[10px] text-slate-300"
            >
              <button onClick={() => pan(0.015, 0)} className="px-2 py-1 hover:bg-slate-800 rounded cursor-pointer">
                ↑
              </button>
              <button onClick={() => pan(-0.015, 0)} className="px-2 py-1 hover:bg-slate-800 rounded cursor-pointer">
                ↓
              </button>
              <button onClick={() => pan(0, -0.015)} className="px-2 py-1 hover:bg-slate-800 rounded cursor-pointer">
                ←
              </button>
              <button onClick={() => pan(0, 0.015)} className="px-2 py-1 hover:bg-slate-800 rounded cursor-pointer">
                →
              </button>
            </div>
          </div>

          {/* Controls: Offline Hub Picker + Online Clicked Pin Action */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* 100% Offline Bandung North Open Graph Picker */}
            <div className="p-4 rounded-xl bg-slate-900/90 border border-slate-800 space-y-3">
              <div className="text-xs font-semibold text-cyan-300 flex items-center gap-1.5">
                <Compass className="w-4 h-4" /> Jaringan Jalan Terbuka Bandung Utara (100% Offline)
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="block text-slate-400 mb-1">Titik Start (Hijau)</label>
                  <select
                    value={selectedStartId}
                    onChange={(e) => setSelectedStartId(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white"
                  >
                    {BANDUNG_OPEN_NODES.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Arah Tujuan (Merah)</label>
                  <select
                    value={selectedDestId}
                    onChange={(e) => setSelectedDestId(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white"
                  >
                    {BANDUNG_OPEN_NODES.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <button
                onClick={() => {
                  onSelectOfflineHub(selectedStartId, selectedDestId);
                  onClose();
                }}
                className="w-full px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Navigation className="w-3.5 h-3.5" /> Mulai Free Ride Offline dari Titik Ini
              </button>
            </div>

            {/* Online Click-to-Reroute Any Point on Map */}
            <div className="p-4 rounded-xl bg-slate-900/90 border border-slate-800 flex flex-col justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                  <MapPin className="w-4 h-4" /> Klik Tujuan Bebas di Peta (Online Reroute)
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Klik titik mana saja di peta di atas untuk menjatuhkan pin kuning, lalu sambungkan rute 3D dari posisimu sekarang ke pin tersebut tanpa menghentikan latihan.
                </p>
                {clickedPin && (
                  <div className="mt-2 px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] font-mono text-amber-200">
                    Pin Dipilih: {clickedPin.lat.toFixed(5)}, {clickedPin.lon.toFixed(5)}
                  </div>
                )}
              </div>
              <button
                disabled={!clickedPin || !isOnline || loadingOnline}
                onClick={() => void handleGoToOnlinePin()}
                className="w-full px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {loadingOnline ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Menyambungkan Rute & Elevasi...
                  </>
                ) : !isOnline ? (
                  'Butuh Internet untuk Pin Bebas Online'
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
