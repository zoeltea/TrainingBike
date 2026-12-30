import { BandungLocationOptions } from '../components/BandungLocationOptions';
import { BANDUNG_OPEN_NODES, type OpenMapNode } from '../core/routes/bandungNetworkData';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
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
  X,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { parseGpxToRoute } from '../core/physics';
import { fetchRealWorldMultiStopRoute } from '../core/routes/onlineBuilder';
import {
  cacheRouteMapTiles,
  exportRoutesToTbMap,
  getOfflineTileCacheStats,
  parseTbMapFile,
} from '../core/routes/offlineMapPack';
import { ElevationChart } from '../components/ElevationChart';
import { RouteMapView } from '../components/RouteMapView';
import type { Route, SavedLocation } from '../types/cycling';

function downloadText(filename: string, content: string) {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function LocationField({
  label,
  value,
  onChange,
  allNodesById,
  savedLocations,
  hideLabel = false,
}: {
  label: string;
  value: string;
  onChange: (location: string) => void;
  allNodesById: Map<string, OpenMapNode | SavedLocation>;
  savedLocations: SavedLocation[];
  hideLabel?: boolean;
}) {
  const [manual, setManual] = useState(!allNodesById.has(value));

  return (
    <div>
      <label className="block">
        {!hideLabel && <span className="block text-[#8c919a] mb-1">{label}</span>}
        <select
          aria-label={label}
          value={manual ? '' : value}
          onChange={(event) => {
            const location = event.target.value;
            setManual(!location);
            onChange(location);
          }}
          className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2] focus:outline-none focus:border-[#f05423]"
        >
          <BandungLocationOptions savedLocations={savedLocations} />
          <option value="">Masukkan lokasi lain (otomatis disimpan lokal)...</option>
        </select>
      </label>
      {manual && (
        <input
          aria-label={label + ' manual'}
          placeholder="Ketik lokasi (mis. Surapati Core, Bukit Moko) atau koordinat..."
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="w-full mt-1.5 px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2] focus:outline-none focus:border-[#f05423]"
        />
      )}
    </div>
  );
}

export function RoutesPage() {
  const routes = useAppStore((s) => s.routes);
  const savedLocations = useAppStore((s) => s.savedLocations);
  const isOnline = useAppStore((s) => s.isOnline);
  const saveRoute = useAppStore((s) => s.saveRoute);
  const deleteRoute = useAppStore((s) => s.deleteRoute);
  const saveCustomLocation = useAppStore((s) => s.saveCustomLocation);
  const selectRouteAndRide = useAppStore((s) => s.selectRouteAndRide);
  const startFreeRideFromNode = useAppStore((s) => s.startFreeRideFromNode);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const showToast = useAppStore((s) => s.showToast);

  const allNodesById = useMemo(() => {
    const map = new Map<string, OpenMapNode | SavedLocation>();
    for (const n of BANDUNG_OPEN_NODES) map.set(n.id, n);
    for (const loc of savedLocations) map.set(loc.id, loc);
    return map;
  }, [savedLocations]);

  const resolveInputRef = useRef<(val: string) => OpenMapNode | SavedLocation | string>((v) => v);
  resolveInputRef.current = (val: string) => {
    const byId = allNodesById.get(val);
    if (byId) return byId;
    const norm = val.trim().toLowerCase();
    if (!norm) return val;
    const bySavedName = savedLocations.find(
      (l) => l.name.toLowerCase() === norm || l.sourceQuery?.toLowerCase() === norm,
    );
    return bySavedName ?? val;
  };

  const gpxInputRef = useRef<HTMLInputElement | null>(null);
  const tbMapInputRef = useRef<HTMLInputElement | null>(null);

  const [showBuilder, setShowBuilder] = useState(false);
  // Multi-stop waypoints: stops[0] = Titik Awal (A), stops[1..N-1] = Tujuan 1..N-1 (B, C, D...)
  const [stops, setStops] = useState<Array<{ key: string; value: string }>>([
    { key: 'stop-a', value: 'rshs' },
    { key: 'stop-b', value: 'lembang' },
  ]);
  const [viaPadasuka, setViaPadasuka] = useState(true);
  const resolvedStopNames = stops.map((s) =>
    (allNodesById.get(s.value)?.name ?? s.value).trim().toLowerCase(),
  );
  const isMokoRoute = resolvedStopNames.some((name, idx) => {
    if (idx >= resolvedStopNames.length - 1) return false;
    const pair = [name, resolvedStopNames[idx + 1]];
    return pair.some((n) => n.includes('surapati core')) && pair.some((n) => n.includes('bukit moko'));
  });
  const [customName, setCustomName] = useState('');
  const [loadingRoute, setLoadingRoute] = useState(false);

  const updateStopValue = (index: number, value: string) => {
    setStops((prev) => prev.map((s, i) => (i === index ? { ...s, value } : s)));
  };

  const addDestinationStop = () => {
    if (stops.length >= 10) {
      showToast('Maksimal 10 titik per rute (Awal + 9 tujuan).', 'info');
      return;
    }
    const lastVal = stops[stops.length - 1]?.value;
    // Suggest a sensible next Bandung hub different from the previous stop
    const fallbackNext =
      BANDUNG_OPEN_NODES.find((n) => n.id !== lastVal && !stops.some((s) => s.value === n.id))?.id ??
      'tangkuban_perahu';
    setStops((prev) => [
      ...prev,
      { key: `stop-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, value: fallbackNext },
    ]);
  };

  const removeDestinationStop = (index: number) => {
    if (stops.length <= 2) return;
    setStops((prev) => prev.filter((_, i) => i !== index));
  };

  const moveStop = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= stops.length) return;
    setStops((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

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
    if (routes.length === 0) {
      showToast('Belum ada rute untuk diekspor.', 'info');
      return;
    }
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

  const [retry, setRetry] = useState(0);
  const [preview, setPreview] = useState<{ key: string; route?: Route; error?: string }>();
  const via = isMokoRoute && viaPadasuka;
  const stopValues = stops.map((s) => s.value);
  const stopValuesKey = JSON.stringify(stopValues);
  const previewKey = JSON.stringify([stopValues, via, retry]);

  const hasEmptyStop = stopValues.some((v) => !v.trim());
  const hasAdjacentDuplicate = resolvedStopNames.some(
    (name, idx) => idx > 0 && name !== '' && name === resolvedStopNames[idx - 1],
  );
  const validationError = hasEmptyStop
    ? 'Lengkapi semua titik awal dan tujuan.'
    : hasAdjacentDuplicate
      ? 'Dua titik yang berurutan harus berbeda (rute memutar A → B → A diperbolehkan).'
      : '';
  const current = preview?.key === previewKey ? preview : undefined;
  const previewRoute = current?.route;

  useEffect(() => {
    if (!showBuilder || validationError) {
      setPreview(undefined);
      return;
    }

    const parsedStops = JSON.parse(stopValuesKey) as string[];
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const newlyGeocoded: SavedLocation[] = [];
        const route = await fetchRealWorldMultiStopRoute(
          parsedStops.map((val) => resolveInputRef.current(val)),
          undefined,
          via,
          controller.signal,
          (saved) => newlyGeocoded.push(saved),
        );
        if (!controller.signal.aborted) {
          setPreview({ key: previewKey, route });
          // Auto-save any newly searched custom locations permanently into local IndexedDB under their Bandung region!
          for (const loc of newlyGeocoded) {
            void saveCustomLocation(loc);
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setPreview({
            key: previewKey,
            error: err instanceof Error ? err.message : 'Gagal memuat jalur.',
          });
        }
      }
    }, 650);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [showBuilder, validationError, stopValuesKey, via, previewKey, saveCustomLocation]);

  const handleGenerateMapRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!previewRoute || loadingRoute) return;
    setLoadingRoute(true);
    try {
      const route = { ...previewRoute, name: customName.trim() || previewRoute.name };
      await saveRoute(route);
      setShowBuilder(false);
      setCustomName('');
      selectRouteAndRide(route.id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal menyimpan rute.', 'error');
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
              Pilih titik Open Map Bandung Raya atau masukkan lokasi lain. Periksa jalur sebelum menyimpan rute offline.
            </p>
          </div>

          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-mono text-[11px] text-[#8c919a]">
                URUTAN TITIK ({stops.map((_, i) => String.fromCharCode(65 + i)).join(' → ')})
              </div>
              <button
                type="button"
                onClick={addDestinationStop}
                disabled={stops.length >= 10}
                className="px-3 py-1.5 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] disabled:opacity-40 border border-[#f05423]/40 text-[#f4f4f2] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#f05423]" /> Tambah Tujuan {stops.length}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {stops.map((stop, idx) => {
                const letter = String.fromCharCode(65 + idx);
                const isFirst = idx === 0;
                const isLast = idx === stops.length - 1;
                const stopLabel = isFirst
                  ? `Titik Awal (${letter})`
                  : isLast && stops.length > 2
                    ? `Tujuan ${idx} / Akhir (${letter})`
                    : `Tujuan ${idx} (${letter})`;

                return (
                  <div
                    key={stop.key}
                    className="p-3 rounded-lg bg-[#0c0d0f] border border-white/[0.08] space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                        <span
                          className={`w-5 h-5 rounded-full inline-flex items-center justify-center font-bold text-[10px] ${
                            isFirst
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                              : isLast
                                ? 'bg-[#f05423]/20 text-[#f05423] border border-[#f05423]/40'
                                : 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                          }`}
                        >
                          {letter}
                        </span>
                        <span className="text-[#c7cbd1] font-medium">{stopLabel}</span>
                      </span>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveStop(idx, -1)}
                          disabled={idx === 0}
                          className="p-1 rounded bg-[#1a1d22] hover:bg-[#23272f] text-[#c7cbd1] disabled:opacity-30 cursor-pointer"
                          title="Geser lebih awal"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveStop(idx, 1)}
                          disabled={idx === stops.length - 1}
                          className="p-1 rounded bg-[#1a1d22] hover:bg-[#23272f] text-[#c7cbd1] disabled:opacity-30 cursor-pointer"
                          title="Geser lebih akhir"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        {stops.length > 2 && (
                          <button
                            type="button"
                            onClick={() => removeDestinationStop(idx)}
                            className="p-1 rounded bg-[#1a1d22] hover:bg-rose-500/15 text-rose-400 cursor-pointer"
                            title={`Hapus ${stopLabel}`}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    <LocationField
                      label={stopLabel}
                      value={stop.value}
                      onChange={(val) => updateStopValue(idx, val)}
                      allNodesById={allNodesById}
                      savedLocations={savedLocations}
                      hideLabel
                    />
                  </div>
                );
              })}
            </div>

            <div>
              <label className="block text-[#8c919a] mb-1">Nama Rute (Opsional)</label>
              <input
                type="text"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder={
                  previewRoute
                    ? `Otomatis: ${previewRoute.name}`
                    : 'Otomatis dari urutan titik (A → B → C → ...)'
                }
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-[#f4f4f2] focus:outline-none focus:border-[#f05423]"
              />
            </div>
          </div>

          {isMokoRoute && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={viaPadasuka}
                onChange={(event) => setViaPadasuka(event.target.checked)}
              />
              Lewat Jalan Padasuka (Cimenyan)
            </label>
          )}

          <section aria-label="Pratinjau jalur" className="space-y-2 text-xs">
            {previewRoute ? (
              <>
                <h3 className="font-semibold text-[#f4f4f2]">Pratinjau jalur</h3>
                <RouteMapView key={previewRoute.id} route={previewRoute} height={300} fitWidth compact isOnline={isOnline} />
                <dl className="grid grid-cols-3 gap-2 py-2 text-[#a9adb5] tabular-nums">
                  <div>
                    <dt>Total jarak</dt>
                    <dd className="mt-1 text-base font-semibold text-[#f4f4f2]">
                      {(previewRoute.totalDistanceM / 1000).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} km
                    </dd>
                  </div>
                  <div>
                    <dt>Total elevasi naik</dt>
                    <dd className="mt-1 text-base font-semibold text-[#f4f4f2]">
                      +{previewRoute.elevationGainM.toLocaleString('id-ID')} m
                    </dd>
                  </div>
                  <div>
                    <dt>Gradien maks.</dt>
                    <dd className="mt-1 text-base font-semibold text-[#fb8357]">
                      {previewRoute.maxGradePct.toLocaleString('id-ID')}%
                    </dd>
                  </div>
                </dl>
                <ElevationChart route={previewRoute} height={130} compact />
              </>
            ) : (
              <div role="status" className="flex items-center gap-2 rounded-lg bg-[#1a1d22] p-4 text-[#c7cbd1]">
                {validationError || (current?.error ? (
                  <>
                    <span>{current.error}</span>
                    <button type="button" onClick={() => setRetry((count) => count + 1)} className="shrink-0 text-[#f05423]">
                      Coba lagi
                    </button>
                  </>
                ) : (
                  <><Loader2 className="w-4 h-4 animate-spin" /> Memuat jalur dan elevasi...</>
                ))}
              </div>
            )}
          </section>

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
              disabled={loadingRoute || !previewRoute}
              className="px-4 py-2 rounded-lg bg-[#f05423] hover:bg-[#ff6434] disabled:opacity-60 text-[#f4f4f2] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              {loadingRoute ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Menyimpan rute...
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

      {/* Route Cards Grid (or Clean Empty State from 0) */}
      {routes.length === 0 ? (
        <div className="p-10 rounded-xl bg-[#131518] border border-dashed border-white/15 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-[#1a1d22] border border-white/10 flex items-center justify-center mx-auto">
            <MapPin className="w-6 h-6 text-[#f05423]" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="text-base font-semibold text-[#f4f4f2]">
              Daftar Simulasi Rute Masih Kosong (0 Rute)
            </h3>
            <p className="text-xs text-[#8c919a]">
              Daftar simulasi rute sudah dibersihkan dari nol. Anda dapat membuat rute baru, mengimpor file GPX / .tbmap, atau langsung menjelajah dengan Free Ride Open Map.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              onClick={() => setShowBuilder(true)}
              className="px-4 py-2 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Buat Simulasi Rute Baru
            </button>
            <button
              onClick={() => gpxInputRef.current?.click()}
              className="px-3.5 py-2 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/10 text-[#f4f4f2] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" /> Import GPX
            </button>
            <button
              onClick={() => {
                startFreeRideFromNode('rshs', 'lembang');
                setActiveTab('ride');
              }}
              className="px-3.5 py-2 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/10 text-[#f4f4f2] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Compass className="w-3.5 h-3.5 text-[#f05423]" /> Free Ride Open Map
            </button>
          </div>
        </div>
      ) : (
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
                        <span className="text-[#f05423]">{route.isPreset ? 'Peloton Track' : 'Custom Route'}</span>
                        {hasGps ? ' · Real GPS + 3D' : ''}
                        {route.loopable ? ' · Loop' : ''}
                      </div>
                      <h3 className="font-semibold text-[#f4f4f2] text-lg mt-0.5">{route.name}</h3>
                    </div>

                    <button
                      onClick={() => void deleteRoute(route.id)}
                      className="p-2 rounded-lg hover:bg-rose-500/10 text-[#8c919a] hover:text-rose-400 cursor-pointer"
                      title="Hapus rute"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                {hasGps && <RouteMapView route={route} height={155} compact isOnline={isOnline} />}
                <details className="text-sm text-[#f4f4f2]">
                  <summary className="cursor-pointer text-[#f05423]">Detail jalur</summary>
                  <div className="mt-2 max-h-60 overflow-y-auto space-y-2 pr-2">
                    {route.roadSegments?.length ? (
                      <>
                        <p>{route.landmarks?.[0]?.name}</p>
                        <ol className="list-decimal pl-6 space-y-1 text-[#c7cbd1]">
                          {route.roadSegments.map((segment, index) => (
                            <li key={index}>
                              {segment.name} · {Math.round(segment.distanceM).toLocaleString('id-ID')} m
                            </li>
                          ))}
                        </ol>
                        <p>{route.landmarks?.[route.landmarks.length - 1]?.name}</p>
                      </>
                    ) : (
                      <>
                        <p>{route.description}</p>
                        {route.landmarks?.map((point, index) => (
                          <p key={index}>{(point.distanceM / 1000).toFixed(2)} km · {point.name}</p>
                        ))}
                        <p className="text-[#8c919a]">Nama jalan per ruas belum tersedia untuk rute ini.</p>
                      </>
                    )}
                  </div>
                </details>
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
      )}
    </div>
  );
}
