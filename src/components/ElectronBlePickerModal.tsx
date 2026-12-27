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
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-xl bg-[#131518] border border-white/12 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Bluetooth className="w-4 h-4 text-[#f05423] shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-[#f4f4f2]">
                {bleScanLabel || 'Pilih Perangkat Bluetooth'}
              </h2>
              <p className="text-[11px] font-mono text-[#8c919a] flex items-center gap-1.5 mt-0.5">
                <Loader2 className="w-3 h-3 animate-spin text-[#f05423]" />
                Memindai BLE... ({devices.length} ditemukan)
              </p>
            </div>
          </div>
          <button
            onClick={handleCancel}
            className="p-1.5 rounded-lg text-[#8c919a] hover:text-[#f4f4f2] hover:bg-white/5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {devices.length > 4 && (
          <div className="px-4 pt-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#6c727c] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari nama trainer / sensor..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#1a1d22] border border-white/10 text-xs text-[#f4f4f2] focus:outline-none focus:border-[#f05423]"
              />
            </div>
          </div>
        )}

        <div className="p-4 max-h-80 overflow-y-auto space-y-2">
          {filtered.length === 0 ? (
            <div className="py-6 px-3 text-center space-y-3">
              <Loader2 className="w-6 h-6 animate-spin text-[#f05423] mx-auto" />
              <div className="text-xs font-medium text-[#f4f4f2]">
                Mencari sensor Bluetooth di sekitar PC...
              </div>
              <div className="text-[11px] text-[#8c919a] text-left bg-[#0c0d0f] border border-white/[0.07] rounded-lg p-3 space-y-1">
                <div className="font-semibold text-[#c7cbd1]">Tips jika perangkat belum muncul:</div>
                <div>1. Pastikan Bluetooth aktif &amp; putar pedal agar sensor bangun.</div>
                <div>2. Pastikan trainer tidak sedang terhubung ke HP atau aplikasi lain.</div>
                <div>3. Jika pernah di-pair di Windows Settings, Remove Device lalu scan langsung dari sini.</div>
              </div>
            </div>
          ) : (
            filtered.map((dev) => {
              const isCycling = CYCLING_NAME_REGEX.test(dev.deviceName);
              return (
                <button
                  key={dev.deviceId}
                  onClick={() => handleSelect(dev.deviceId)}
                  className={`w-full text-left px-4 py-3 rounded-lg border transition-colors flex items-center justify-between cursor-pointer ${
                    isCycling
                      ? 'bg-[#191c22] hover:bg-[#22262e] border-[#f05423]/40'
                      : 'bg-[#0c0d0f] hover:bg-[#191c22] border-white/[0.07]'
                  }`}
                >
                  <div className="min-w-0 pr-3">
                    <div className="text-sm font-semibold text-[#f4f4f2] flex items-center gap-2 truncate">
                      <span className="truncate">{dev.deviceName}</span>
                      {isCycling && (
                        <span className="text-[10px] font-mono uppercase text-[#f05423] shrink-0">
                          · Cycling
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-[#6c727c] truncate">{dev.deviceId}</div>
                  </div>
                  <span className="px-3 py-1 rounded bg-[#f05423] text-[#f4f4f2] text-xs font-semibold shrink-0">
                    Connect
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="px-5 py-3 border-t border-white/[0.08] flex items-center justify-between">
          <span className="text-[11px] font-mono text-[#6c727c]">Klik perangkat untuk menyambungkan GATT</span>
          <button
            onClick={handleCancel}
            className="px-3.5 py-1.5 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] text-[#c7cbd1] text-xs font-medium cursor-pointer"
          >
            Batal Scan
          </button>
        </div>
      </div>
    </div>
  );
}
