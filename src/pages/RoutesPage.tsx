import { useEffect, useRef, useState } from 'react';
import {
  Compass,
  Download,
  Globe,
  HardDriveDownload,
  Loader2,
  MapPin,
  Package,
  Play,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { parseGpxToRoute } from '../core/physics';
import { fetchRealWorldRoute } from '../core/routes/onlineBuilder';
import {
  cacheRouteMapTiles,
  exportRoutesToTbMap,
  getOfflineTileCacheStats,
  parseTbMapFile,
} from '../core/routes/offlineMapPack';
import { ElevationChart } from '../components/ElevationChart';
import { RouteMapView } from '../components/RouteMapView';
import type { Route } from '../types/cycling';

function downloadText(filename: string, content: string) {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function RoutesPage() {
  const routes = useAppStore((s) => s.routes);
  const isOnline = useAppStore((s) => s.isOnline);
  const saveRoute = useAppStore((s) => s.saveRoute);
  const deleteRoute = useAppStore((s) => s.deleteRoute);
  const selectRouteAndRide = useAppStore((s) => s.selectRouteAndRide);
  const startFreeRideFromNode = useAppStore((s) => s.startFreeRideFromNode);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const showToast = useAppStore((s) => s.showToast);

  const gpxInputRef = useRef<HTMLInputElement | null>(null);
  const tbMapInputRef = useRef<HTMLInputElement | null>(null);

  const [showBuilder, setShowBuilder] = useState(false);
  const [origin, setOrigin] = useState('Rumah Sakit Hasan Sadikin Bandung');
  const [destination, setDestination] = useState('Alun-Alun Lembang Bandung');
  const [customName, setCustomName] = useState('');
  const [loadingRoute, setLoadingRoute] = useState(false);

  const [cachingRouteId, setCachingRouteId] = useState<string | null>(null);
  const [cacheProgress, setCacheProgress] = useState('');
  const [tileStats, setTileStats] = useState({ tileCount: 0, approxMb: 0 });

  useEffect(() => {
    void getOfflineTileCacheStats().then(setTileStats);
  }, []);

  const handleImportGpx = async (file: File) => {
    try {
      const xml = await file.text();
      const route = parseGpxToRoute(xml, file.name.replace(/\.gpx$/i, ''));
      await saveRoute(route);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal membaca file GPX.', 'error');
    }
  };

  const handleImportTbMap = async (file: File) => {
    try {
      const text = await file.text();
      const imported = parseTbMapFile(text);
      for (const r of imported) {
        await saveRoute(r);
      }
      showToast(`${imported.length} rute berhasil di-import dari paket .tbmap offline!`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal membaca file .tbmap.', 'error');
    }
  };

  const handleExportAllTbMap = () => {
    const json = exportRoutesToTbMap(routes);
    downloadText(`trainingbike_routes_${Date.now()}.tbmap`, json);
    showToast(`Paket peta (${routes.length} rute) diekspor ke .tbmap.`, 'success');
  };

  const handleCacheOfflineTiles = async (route: Route) => {
    if (!isOnline) {
      showToast('Sambungkan internet sementara untuk mengunduh cache gambar peta rute ini.', 'error');
      return;
    }
    setCachingRouteId(route.id);
    setCacheProgress('0%');
    try {
      const res = await cacheRouteMapTiles(route, 'roadmap', [13, 14, 15], (done, total) => {
        setCacheProgress(`${Math.round((done / Math.max(1, total)) * 100)}%`);
      });
      const stats = await getOfflineTileCacheStats();
      setTileStats(stats);
      showToast(`${res.cached} ubin peta "${route.name}" tersimpan di cache offline!`, 'success');
    } finally {
      setCachingRouteId(null);
      setCacheProgress('');
    }
  };

  const handleGenerateMapRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!origin.trim() || !destination.trim()) {
      showToast('Isi lokasi awal dan tujuan terlebih dahulu.', 'error');
      return;
    }
    setLoadingRoute(true);
    try {
      const route = await fetchRealWorldRoute(origin, destination, customName);
      await saveRoute(route);
      setShowBuilder(false);
      setCustomName('');
      selectRouteAndRide(route.id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal mengambil rute dari peta.', 'error');
    } finally {
      setLoadingRoute(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-white/[0.08] pb-4">
        <div>
          <div className="text-[11px] font-mono uppercase tracking-[0.16em] text-[#f05423]">
            GPS Elevation &amp; 3D Terrain
          </div>
          <h1 className="font-display text-3xl font-bold uppercase tracking-tight text-[#f4f4f2] mt-0.5">
            SIM Routes &amp; Open Map
          </h1>
          <p className="text-xs text-[#8c919a] mt-1">
            Simulasikan tanjakan 3D nyata, eksplorasi bebas di Free Ride Open Map, atau import paket .gpx &amp; .tbmap.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={gpxInputRef}
            type="file"
            accept=".gpx,.xml"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportGpx(f);
              e.target.value = '';
            }}
          />
          <input
            ref={tbMapInputRef}
            type="file"
            accept=".tbmap,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportTbMap(f);
              e.target.value = '';
            }}
          />

          <button
            onClick={() => gpxInputRef.current?.click()}
            className="px-3 py-2 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/10 text-[#f4f4f2] text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-[#8c919a]" /> Import .GPX
          </button>
          <button
            onClick={() => tbMapInputRef.current?.click()}
            className="px-3 py-2 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/10 text-[#f4f4f2] text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Package className="w-3.5 h-3.5 text-[#8c919a]" /> Import .TBMAP
          </button>
          <button
            onClick={handleExportAllTbMap}
            className="px-3 py-2 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/10 text-[#f4f4f2] text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#8c919a]" /> Export .TBMAP
          </button>
          <button
            onClick={() => setShowBuilder(!showBuilder)}
            className="px-3.5 py-2 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Buat Rute Peta
          </button>
        </div>
      </div>

      {/* Free Ride Open Map Banner */}
      <div className="p-4 rounded-xl bg-[#131518] border border-white/[0.08] flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <Compass className="w-5 h-5 text-[#f05423] mt-0.5 shrink-0" />
          <div>
            <div className="font-semibold text-[#f4f4f2] text-sm">
              Free Ride Open Map — Bandung Utara (100% Offline)
            </div>
            <p className="text-xs text-[#8c919a] mt-0.5">
              10 titik hub saling terhubung (RSHS, PVJ, Setiabudi, Ledeng, Ciumbuleuit, Punclut, Dago Atas, Farm House, Lembang) dengan navigasi persimpangan &amp; U-Turn. Cache lokal:{' '}
              <span className="font-mono text-[#f4f4f2]">{tileStats.tileCount} tiles ({tileStats.approxMb} MB)</span>.
            </p>
          </div>
        </div>
        <button
          onClick={() => {
            startFreeRideFromNode('rshs', 'lembang');
            setActiveTab('ride');
          }}
          className="px-4 py-2 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] font-semibold text-xs whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Globe className="w-3.5 h-3.5" /> Mulai Free Ride
        </button>
      </div>

      {/* Real-World Map Route Builder */}
      {showBuilder && (
        <form
          onSubmit={(e) => void handleGenerateMapRoute(e)}
          className="p-5 rounded-xl bg-[#131518] border border-white/12 space-y-4"
        >
          <div>
            <h2 className="font-semibold text-[#f4f4f2] text-sm">Generator Rute Jalan Raya Nyata</h2>
            <p className="text-xs text-[#8c919a] mt-0.5">
              Masukkan nama tempat, koordinat (-6.8986, 107.5991), atau link Google Maps. Rute otomatis tersimpan offline.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block text-[#8c919a] mb-1">Titik Awal</label>
              <input
                type="text"
                value={origin}
                onChange={(e) => setOrigin(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2] focus:outline-none focus:border-[#f05423]"
              />
            </div>
            <div>
              <label className="block text-[#8c919a] mb-1">Titik Tujuan</label>
              <input
                type="text"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2] focus:outline-none focus:border-[#f05423]"
              />
            </div>
            <div>
              <label className="block text-[#8c919a] mb-1">Nama Rute (Opsional)</label>
              <input
                type="text"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="Otomatis dari nama tempat"
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2] focus:outline-none focus:border-[#f05423]"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowBuilder(false)}
              className="px-3.5 py-2 rounded-lg bg-[#1a1d22] text-[#c7cbd1] text-xs font-medium cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={loadingRoute}
              className="px-4 py-2 rounded-lg bg-[#f05423] hover:bg-[#ff6434] disabled:opacity-60 text-[#f4f4f2] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              {loadingRoute ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Mengambil Rute &amp; Elevasi...
                </>
              ) : (
                <>
                  <MapPin className="w-3.5 h-3.5" /> Simpan Offline &amp; Mulai 3D
                </>
              )}
            </button>
          </div>
        </form>
      )}

      {/* Route Cards Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {routes.map((route) => {
          const hasGps = route.points.some((p) => p.lat !== undefined && p.lon !== undefined);
          const isCaching = cachingRouteId === route.id;
          return (
            <div
              key={route.id}
              className="p-5 rounded-xl bg-[#131518] border border-white/[0.08] hover:border-white/20 transition-colors flex flex-col justify-between gap-4"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-[10px] font-mono uppercase tracking-[0.12em] text-[#8c919a]">
                      <span className="text-[#f05423]">{route.isPreset ? 'Preset' : 'Custom GPX'}</span>
                      {hasGps ? ' · Real GPS + 3D' : ''}
                      {route.loopable ? ' · Loop' : ''}
                    </div>
                    <h3 className="font-semibold text-[#f4f4f2] text-lg mt-0.5">{route.name}</h3>
                  </div>

                  {!route.isPreset && (
                    <button
                      onClick={() => void deleteRoute(route.id)}
                      className="p-2 rounded-lg hover:bg-rose-500/10 text-[#8c919a] hover:text-rose-400 cursor-pointer"
                      title="Hapus rute"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {hasGps && <RouteMapView route={route} height={155} compact isOnline={isOnline} />}
                <ElevationChart route={route} height={104} compact />

                <p className="text-xs text-[#8c919a]">{route.description}</p>

                <div className="grid grid-cols-3 gap-2 pt-3 border-t border-white/[0.07] font-mono">
                  <div>
                    <div className="text-[10px] uppercase text-[#6c727c]">Jarak</div>
                    <div className="font-display text-2xl font-bold text-[#f4f4f2] tabular-nums">
                      {(route.totalDistanceM / 1000).toFixed(2)} <span className="text-xs font-mono text-[#8c919a]">km</span>
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-[#6c727c]">Elev Gain</div>
                    <div className="font-display text-2xl font-bold text-emerald-400 tabular-nums">
                      +{route.elevationGainM} <span className="text-xs font-mono text-[#8c919a]">m</span>
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-[#6c727c]">Max Grade</div>
                    <div className="font-display text-2xl font-bold text-amber-400 tabular-nums">
                      {route.maxGradePct}%
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => selectRouteAndRide(route.id)}
                  className="flex-1 px-4 py-2.5 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" /> Mulai 3D SIM Mode
                </button>
                {hasGps && (
                  <button
                    disabled={isCaching}
                    onClick={() => void handleCacheOfflineTiles(route)}
                    className="px-3 py-2.5 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/10 text-[#f4f4f2] text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer"
                    title="Unduh ubin peta rute ke IndexedDB agar tampil saat offline"
                  >
                    {isCaching ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#f05423]" /> {cacheProgress}
                      </>
                    ) : (
                      <>
                        <HardDriveDownload className="w-3.5 h-3.5 text-[#8c919a]" /> Cache Peta
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
