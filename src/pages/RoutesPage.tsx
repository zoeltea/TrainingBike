import { useRef, useState } from 'react';
import {
  Globe,
  Loader2,
  MapPin,
  Mountain,
  Play,
  Plus,
  Repeat,
  Trash2,
  TrendingUp,
  Upload,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { parseGpxToRoute } from '../core/physics';
import { fetchRealWorldRoute } from '../core/routes/onlineBuilder';
import { ElevationChart } from '../components/ElevationChart';
import { RouteMapView } from '../components/RouteMapView';

export function RoutesPage() {
  const routes = useAppStore((s) => s.routes);
  const isOnline = useAppStore((s) => s.isOnline);
  const saveRoute = useAppStore((s) => s.saveRoute);
  const deleteRoute = useAppStore((s) => s.deleteRoute);
  const selectRouteAndRide = useAppStore((s) => s.selectRouteAndRide);
  const showToast = useAppStore((s) => s.showToast);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [showBuilder, setShowBuilder] = useState(false);
  const [origin, setOrigin] = useState('Rumah Sakit Hasan Sadikin Bandung');
  const [destination, setDestination] = useState('Alun-Alun Lembang Bandung');
  const [customName, setCustomName] = useState('');
  const [loadingRoute, setLoadingRoute] = useState(false);

  const handleImportGpx = async (file: File) => {
    try {
      const xml = await file.text();
      const route = parseGpxToRoute(xml, file.name.replace(/\.gpx$/i, ''));
      await saveRoute(route);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal membaca file GPX.', 'error');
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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight">SIM Mode Routes & Peta Nyata</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Simulasikan tanjakan jalan raya asli lengkap dengan peta live Google Map / Satelit / Offline Vector, atau buat rute baru dari nama tempat / koordinat / file <code className="text-cyan-300">.gpx</code>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".gpx,.xml"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportGpx(f);
              e.target.value = '';
            }}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-4 h-4 text-cyan-400" /> Import .GPX
          </button>
          <button
            onClick={() => setShowBuilder(!showBuilder)}
            className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Buat Rute dari Peta
          </button>
        </div>
      </div>

      {/* Real-World Map Route Builder (saves offline to IndexedDB) */}
      {showBuilder && (
        <form
          onSubmit={(e) => void handleGenerateMapRoute(e)}
          className="p-5 rounded-2xl bg-[#0e1628] border border-cyan-500/35 space-y-4"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-cyan-500/15 text-cyan-300">
                <Globe className="w-4 h-4" />
              </div>
              <div>
                <h2 className="font-semibold text-white text-sm">
                  Generator Rute Jalan Raya Nyata (Tersimpan 100% Offline)
                </h2>
                <p className="text-xs text-slate-400">
                  Masukkan nama tempat, koordinat (<code className="text-cyan-300">-6.8986, 107.5991</code>), atau link Google Maps. Rute & elevasi nyata akan diunduh sekali lalu disimpan offline.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block text-slate-400 mb-1">Titik Awal (Start)</label>
              <input
                type="text"
                value={origin}
                onChange={(e) => setOrigin(e.target.value)}
                placeholder="Contoh: Rumah Sakit Hasan Sadikin Bandung"
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white focus:outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Titik Tujuan (Finish)</label>
              <input
                type="text"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                placeholder="Contoh: Tangkuban Perahu / Punclut / Lembang"
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white focus:outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Nama Rute (Opsional)</label>
              <input
                type="text"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="Otomatis dari nama tempat"
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white focus:outline-none focus:border-cyan-500"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowBuilder(false)}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={loadingRoute}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              {loadingRoute ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Mengambil Rute & Elevasi...
                </>
              ) : (
                <>
                  <MapPin className="w-3.5 h-3.5" /> Buat, Simpan Offline & Mulai SIM
                </>
              )}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {routes.map((route) => {
          const hasGps = route.points.some((p) => p.lat !== undefined && p.lon !== undefined);
          return (
            <div
              key={route.id}
              className={`p-5 rounded-2xl bg-[#0e1628] border transition-colors flex flex-col justify-between gap-4 ${
                route.id === 'preset-rshs-lembang'
                  ? 'border-cyan-500/45 shadow-lg shadow-cyan-500/5'
                  : 'border-slate-800 hover:border-slate-700'
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2 py-0.5 text-[10px] font-semibold uppercase rounded bg-slate-800 text-cyan-300">
                        {route.isPreset ? 'Preset Route' : 'Custom Map / GPX'}
                      </span>
                      {hasGps && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                          <MapPin className="w-3 h-3" /> Real GPS Map
                        </span>
                      )}
                      {route.loopable && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] rounded bg-emerald-500/15 text-emerald-300">
                          <Repeat className="w-3 h-3" /> Loop
                        </span>
                      )}
                    </div>
                    <h3 className="font-semibold text-white text-lg mt-1.5">{route.name}</h3>
                  </div>

                  {!route.isPreset && (
                    <button
                      onClick={() => void deleteRoute(route.id)}
                      className="p-2 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-rose-400 cursor-pointer"
                      title="Hapus rute"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {hasGps && (
                  <RouteMapView route={route} height={165} compact isOnline={isOnline} />
                )}

                <ElevationChart route={route} height={115} compact />

                <p className="text-xs text-slate-400">{route.description}</p>

                <div className="grid grid-cols-3 gap-2 text-center text-xs bg-slate-900/80 rounded-xl p-2.5 border border-slate-800/80">
                  <div>
                    <div className="text-[10px] text-slate-500">JARAK</div>
                    <div className="font-bold text-white tabular-nums">
                      {(route.totalDistanceM / 1000).toFixed(2)} km
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">ELEVATION GAIN</div>
                    <div className="font-bold text-emerald-300 tabular-nums inline-flex items-center gap-1">
                      <Mountain className="w-3 h-3" /> +{route.elevationGainM} m
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">MAX GRADE</div>
                    <div className="font-bold text-amber-300 tabular-nums inline-flex items-center gap-1">
                      <TrendingUp className="w-3 h-3" /> {route.maxGradePct}%
                    </div>
                  </div>
                </div>
              </div>

              <button
                onClick={() => selectRouteAndRide(route.id)}
                className="w-full px-4 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" /> Mulai SIM Mode di Rute Ini
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
