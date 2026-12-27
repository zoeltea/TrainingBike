import { useEffect, useState } from 'react';
import { Bluetooth, Loader2, Search, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';

interface ElectronBleDevice {
  deviceId: string;
  deviceName: string;
}

interface DesktopBridge {
  isElectron: boolean;
  platform: string;
  onBleDeviceList: (cb: (devices: ElectronBleDevice[]) => void) => () => void;
  selectBleDevice: (deviceId: string) => void;
  cancelBleSelection: () => void;
}

export function getDesktopBridge(): DesktopBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { trainingBikeDesktop?: DesktopBridge }).trainingBikeDesktop;
}

const CYCLING_NAME_REGEX =
  /kickr|tacx|flux|neo|flow|elite|suito|direto|justo|magene|gravat|thinkrider|cycplus|xplova|garmin|wahoo|tickr|coospo|polar|xoss|igp|stages|favero|assioma|quarq|srm|saris|hammer|bkool|wattbike|zwift|trainer|bike|cadence|speed|power|hrm|heart|ant|ftms|fec/i;

/**
 * Interactive Bluetooth Device Picker modal shown automatically when Web Bluetooth
 * scans for sensors inside the Electron Desktop app.
 */
export function ElectronBlePickerModal() {
  const bleScanning = useAppStore((s) => s.bleScanning);
  const bleScanLabel = useAppStore((s) => s.bleScanLabel);
  const cancelBleScan = useAppStore((s) => s.cancelBleScan);

  const [devices, setDevices] = useState<ElectronBleDevice[]>([]);
  const [query, setQuery] = useState('');

  const bridge = getDesktopBridge();

  useEffect(() => {
    if (!bridge?.isElectron) return;
    const unsub = bridge.onBleDeviceList((list) => {
      setDevices(list);
    });
    return unsub;
  }, [bridge]);

  // Reset discovered list whenever a fresh scan starts
  useEffect(() => {
    if (!bleScanning) {
      setDevices([]);
      setQuery('');
    }
  }, [bleScanning]);

  if (!bridge?.isElectron || !bleScanning) return null;

  const filtered = devices
    .filter((d) => {
      if (!query.trim()) return true;
      const q = query.toLowerCase();
      return d.deviceName.toLowerCase().includes(q) || d.deviceId.toLowerCase().includes(q);
    })
    .sort((a, b) => {
      const aCyc = CYCLING_NAME_REGEX.test(a.deviceName) ? 0 : 1;
      const bCyc = CYCLING_NAME_REGEX.test(b.deviceName) ? 0 : 1;
      if (aCyc !== bCyc) return aCyc - bCyc;
      const aNamed = a.deviceName.startsWith('Unnamed') || a.deviceName.startsWith('Unknown') ? 1 : 0;
      const bNamed = b.deviceName.startsWith('Unnamed') || b.deviceName.startsWith('Unknown') ? 1 : 0;
      return aNamed - bNamed;
    });

  const handleSelect = (deviceId: string) => {
    bridge.selectBleDevice(deviceId);
  };

  const handleCancel = () => {
    cancelBleScan();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl bg-[#0e1628] border border-cyan-500/30 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-cyan-500/15 text-cyan-400">
              <Bluetooth className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">
                {bleScanLabel || 'Pilih Perangkat Bluetooth'}
              </h2>
              <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
                <Loader2 className="w-3 h-3 animate-spin text-cyan-400" />
                Memindai BLE Windows... ({devices.length} perangkat ditemukan)
              </p>
            </div>
          </div>
          <button
            onClick={handleCancel}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search filter */}
        {devices.length > 4 && (
          <div className="px-4 pt-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari nama trainer / sensor..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-cyan-500"
              />
            </div>
          </div>
        )}

        <div className="p-4 max-h-80 overflow-y-auto space-y-2">
          {filtered.length === 0 ? (
            <div className="py-6 px-3 text-center space-y-3">
              <Loader2 className="w-7 h-7 animate-spin text-cyan-400 mx-auto" />
              <div className="text-xs font-medium text-slate-200">
                Mencari sensor Bluetooth di sekitar PC...
              </div>
              <div className="text-[11px] text-slate-400 text-left bg-slate-900/90 border border-slate-800 rounded-xl p-3 space-y-1">
                <div className="font-semibold text-slate-300">Tips jika perangkat belum muncul:</div>
                <div>1. Pastikan Bluetooth Windows aktif & putar pedal agar sensor bangun.</div>
                <div>
                  2. Pastikan trainer/sensor <strong>tidak sedang terhubung</strong> ke HP atau aplikasi lain (Zwift/MyWhoosh/aplikasi bawaan trainer).
                </div>
                <div>
                  3. Jika sebelumnya pernah di-pair lewat <em>Windows Settings → Bluetooth</em>, coba <strong>Remove Device</strong> dulu di Windows lalu scan langsung dari sini.
                </div>
              </div>
            </div>
          ) : (
            filtered.map((dev) => {
              const isCycling = CYCLING_NAME_REGEX.test(dev.deviceName);
              return (
                <button
                  key={dev.deviceId}
                  onClick={() => handleSelect(dev.deviceId)}
                  className={`w-full text-left px-4 py-3 rounded-xl border transition-colors flex items-center justify-between cursor-pointer ${
                    isCycling
                      ? 'bg-cyan-500/10 hover:bg-cyan-500/20 border-cyan-500/35'
                      : 'bg-slate-900 hover:bg-slate-800/90 border-slate-800'
                  }`}
                >
                  <div className="min-w-0 pr-3">
                    <div className="text-sm font-semibold text-white flex items-center gap-2 truncate">
                      <span className="truncate">{dev.deviceName}</span>
                      {isCycling && (
                        <span className="px-1.5 py-0.5 text-[9px] font-bold uppercase rounded bg-cyan-500/20 text-cyan-300 shrink-0">
                          Cycling
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 truncate">{dev.deviceId}</div>
                  </div>
                  <span className="px-3 py-1 rounded-lg bg-cyan-500 text-slate-950 text-xs font-bold shrink-0">
                    Connect
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-800 flex items-center justify-between">
          <span className="text-[11px] text-slate-500">
            Klik perangkat untuk menyambungkan GATT
          </span>
          <button
            onClick={handleCancel}
            className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
          >
            Batal Scan
          </button>
        </div>
      </div>
    </div>
  );
}
