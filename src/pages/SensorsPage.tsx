import { useEffect, useState } from 'react';
import {
  Activity,
  Battery,
  Bluetooth,
  Cpu,
  Gauge,
  Heart,
  Link2Off,
  Radio,
  Sliders,
  Terminal,
  Zap,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { sensorManager } from '../core/ble/sensorManager';
import type { SensorCapability, SensorRole } from '../types/cycling';

const SCAN_BUTTONS: Array<{
  service: SensorCapability;
  title: string;
  protocol: string;
  desc: string;
  icon: typeof Zap;
}> = [
  {
    service: 'ftms',
    title: 'Smart Trainer',
    protocol: 'FTMS / FE-C / Wahoo',
    desc: 'Kontrol ERG & SIM Mode + Power/Cadence/Speed',
    icon: Sliders,
  },
  {
    service: 'cps',
    title: 'Power Meter',
    protocol: 'BLE CPS (0x1818)',
    desc: 'Crank / Pedal Power Meter (Watt & Cadence)',
    icon: Zap,
  },
  {
    service: 'csc',
    title: 'Cadence / Speed',
    protocol: 'BLE CSC (0x1816)',
    desc: 'Sensor RPM kayuhan & kecepatan roda',
    icon: Gauge,
  },
  {
    service: 'hrs',
    title: 'Heart Rate',
    protocol: 'BLE HRS (0x180D)',
    desc: 'Chest strap / armband HRM (BPM)',
    icon: Heart,
  },
];

const ROLE_LABELS: Array<{ role: SensorRole; label: string; capFilter: SensorCapability[] }> = [
  { role: 'controllable', label: 'Controllable Trainer (ERG / SIM)', capFilter: ['ftms'] },
  { role: 'power', label: 'Power Source (Watts)', capFilter: ['cps', 'ftms'] },
  { role: 'cadence', label: 'Cadence Source (RPM)', capFilter: ['csc', 'cps', 'ftms'] },
  { role: 'speed', label: 'Speed Source (km/h)', capFilter: ['csc', 'ftms'] },
  { role: 'heartRate', label: 'Heart Rate Source (BPM)', capFilter: ['hrs', 'ftms'] },
];

export function SensorsPage() {
  const devices = useAppStore((s) => s.devices);
  const assignments = useAppStore((s) => s.assignments);
  const profile = useAppStore((s) => s.profile);
  const bleLogs = useAppStore((s) => s.bleLogs);
  const bleAcceptAll = useAppStore((s) => s.bleAcceptAll);
  const simEffortW = useAppStore((s) => s.simEffortW);
  const simCadenceRpm = useAppStore((s) => s.simCadenceRpm);

  const connectBleDevice = useAppStore((s) => s.connectBleDevice);
  const setBleAcceptAll = useAppStore((s) => s.setBleAcceptAll);
  const connectSimulator = useAppStore((s) => s.connectSimulator);
  const disconnectDevice = useAppStore((s) => s.disconnectDevice);
  const assignSensorRole = useAppStore((s) => s.assignSensorRole);
  const setSimulatorEffort = useAppStore((s) => s.setSimulatorEffort);
  const updateProfile = useAppStore((s) => s.updateProfile);

  const [adapterReady, setAdapterReady] = useState<boolean | null>(null);

  useEffect(() => {
    void sensorManager.checkBluetoothAdapter().then(setAdapterReady);
  }, []);

  const caps = sensorManager.getPlatformCapabilities();
  const hasSimulator = devices.some((d) => d.transport === 'mock' && d.connected);

  const adapterStatusText = caps.capacitorBle
    ? 'Android Native BLE Active'
    : caps.webBluetooth
      ? adapterReady === false
        ? 'Adapter Bluetooth Nonaktif'
        : 'Web Bluetooth Ready'
      : 'Browser tanpa Web Bluetooth';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-white/[0.08] pb-4">
        <div>
          <div className="text-[11px] font-mono uppercase tracking-[0.16em] text-[#f05423]">
            Hardware Bridge · {adapterStatusText}
          </div>
          <h1 className="font-display text-3xl font-bold uppercase tracking-tight text-[#f4f4f2] mt-0.5">
            Bluetooth Sensors
          </h1>
          <p className="text-xs text-[#8c919a] mt-1">
            Hubungkan Smart Trainer (FTMS, FE-C, Wahoo), Power Meter, Cadence/Speed, dan Heart Rate secara offline lewat BLE.
          </p>
        </div>

        <button
          onClick={() => void connectBleDevice('any', true)}
          className="px-4 py-2 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] font-semibold text-xs whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer self-start"
        >
          <Bluetooth className="w-3.5 h-3.5" /> Scan Semua Perangkat
        </button>
      </div>

      {/* Broad Compatibility Scan Bar */}
      <div className="p-4 rounded-xl bg-[#131518] border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <Radio className="w-4 h-4 text-[#f05423] mt-0.5 shrink-0" />
          <div>
            <div className="text-sm font-semibold text-[#f4f4f2]">
              Mode Kompatibilitas Scan (Tampilkan Semua Perangkat BLE)
            </div>
            <p className="text-xs text-[#8c919a] mt-0.5">
              Aktifkan agar trainer seperti Magene, ThinkRider, Tacx, Cycplus, atau Wahoo yang tidak menyiarkan UUID FTMS di awal tetap tampil saat scan.
            </p>
          </div>
        </div>

        <button
          onClick={() => setBleAcceptAll(!bleAcceptAll)}
          className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
            bleAcceptAll ? 'bg-[#f05423]' : 'bg-[#262a31]'
          }`}
          title="Toggle Tampilkan Semua Perangkat BLE"
        >
          <div
            className={`w-5 h-5 rounded-full bg-[#f4f4f2] transition-transform ${
              bleAcceptAll ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </button>
      </div>

      {/* Pair Hardware Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {SCAN_BUTTONS.map((btn) => {
          const Icon = btn.icon;
          return (
            <button
              key={btn.service}
              onClick={() => void connectBleDevice(btn.service)}
              className="group text-left p-4 rounded-xl bg-[#131518] hover:bg-[#191c21] border border-white/[0.08] hover:border-white/20 transition-colors cursor-pointer flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-center justify-between mb-3">
                  <Icon className="w-5 h-5 text-[#f05423]" />
                  <span className="text-[10px] font-mono text-[#6c727c]">{btn.protocol}</span>
                </div>
                <div className="font-semibold text-[#f4f4f2] text-base">{btn.title}</div>
                <div className="text-xs text-[#8c919a] mt-1">{btn.desc}</div>
              </div>
              <div className="inline-flex items-center gap-1.5 text-xs font-mono text-[#c7cbd1] group-hover:text-[#f05423] transition-colors">
                <Bluetooth className="w-3.5 h-3.5" /> Scan &amp; Pair →
              </div>
            </button>
          );
        })}
      </div>

      {/* Virtual Simulator Card */}
      <div className="p-5 rounded-xl bg-[#131518] border border-white/[0.08] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <Cpu className="w-5 h-5 text-[#f05423] mt-0.5 shrink-0" />
          <div>
            <div className="font-semibold text-[#f4f4f2] text-sm flex items-center gap-2">
              Virtual Smart Trainer Simulator
              {hasSimulator && <span className="text-[10px] font-mono uppercase text-emerald-400">· Active</span>}
            </div>
            <p className="text-xs text-[#8c919a] mt-0.5 max-w-2xl">
              Simulator bawaan untuk mencoba ERG Mode, SIM Mode, Custom Workout, dan rekaman aktivitas secara offline tanpa trainer fisik.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {hasSimulator ? (
            <>
              <div className="flex items-center gap-3 bg-[#0c0d0f] border border-white/[0.08] rounded-lg px-3.5 py-2 text-xs font-mono">
                <span className="text-[#8c919a]">
                  Effort <span className="text-[#f4f4f2] tabular-nums">{simEffortW} W</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={450}
                  step={5}
                  value={simEffortW}
                  onChange={(e) => setSimulatorEffort(Number(e.target.value), simCadenceRpm)}
                  className="w-28"
                />
              </div>
              <button
                onClick={() => void disconnectDevice('mock-virtual-trainer')}
                className="px-3.5 py-2 rounded-lg bg-[#1a1d22] hover:bg-rose-500/15 border border-rose-500/30 text-rose-400 text-xs font-medium cursor-pointer"
              >
                Matikan Simulator
              </button>
            </>
          ) : (
            <button
              onClick={() => void connectSimulator()}
              className="px-4 py-2 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] font-semibold text-xs whitespace-nowrap shrink-0 cursor-pointer"
            >
              Aktifkan Virtual Simulator
            </button>
          )}
        </div>
      </div>

      {/* Connected Devices + Sensor Role Priority */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="p-5 rounded-xl bg-[#131518] border border-white/[0.08] space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-[#f4f4f2] text-sm flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#f05423]" />
              Perangkat Terhubung ({devices.length})
            </h2>
            <button
              onClick={() => void connectBleDevice('any', true)}
              className="text-xs font-mono text-[#f05423] hover:text-[#ff6434] cursor-pointer"
            >
              + Scan BLE
            </button>
          </div>

          {devices.length === 0 ? (
            <div className="py-10 text-center rounded-lg border border-dashed border-white/10 text-xs text-[#6c727c]">
              Belum ada sensor terhubung. Klik salah satu kartu di atas atau aktifkan Virtual Simulator.
            </div>
          ) : (
            <div className="space-y-3">
              {devices.map((dev) => (
                <div
                  key={dev.id}
                  className="p-4 rounded-lg bg-[#0c0d0f] border border-white/[0.07] flex flex-col gap-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-semibold text-[#f4f4f2] text-sm">{dev.name}</div>
                      <div className="text-[10px] font-mono uppercase text-[#8c919a] mt-1 flex items-center gap-2">
                        <span>{dev.capabilities.join(' · ')}</span>
                        {dev.batteryLevel !== undefined && (
                          <span className="inline-flex items-center gap-1 text-emerald-400">
                            <Battery className="w-3 h-3" /> {dev.batteryLevel}%
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      onClick={() => void disconnectDevice(dev.id)}
                      className="p-2 rounded-lg text-[#8c919a] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                      title="Putuskan koneksi"
                    >
                      <Link2Off className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2.5 border-t border-white/[0.06] font-mono text-xs tabular-nums">
                    <div>
                      <div className="text-[#6c727c] text-[10px]">POWER</div>
                      <div className="text-[#f4f4f2]">
                        {dev.readings.powerW !== undefined ? `${dev.readings.powerW} W` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#6c727c] text-[10px]">CAD</div>
                      <div className="text-[#f4f4f2]">
                        {dev.readings.cadenceRpm !== undefined ? `${dev.readings.cadenceRpm}` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#6c727c] text-[10px]">HR</div>
                      <div className="text-[#f4f4f2]">
                        {dev.readings.heartRateBpm !== undefined ? `${dev.readings.heartRateBpm}` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#6c727c] text-[10px]">SPD</div>
                      <div className="text-[#f4f4f2]">
                        {dev.readings.speedKmh !== undefined ? `${dev.readings.speedKmh}` : '—'}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-5 rounded-xl bg-[#131518] border border-white/[0.08] space-y-4">
          <div>
            <h2 className="font-semibold text-[#f4f4f2] text-sm">Prioritas Sumber Sensor</h2>
            <p className="text-xs text-[#8c919a] mt-0.5">
              Pilih perangkat utama untuk tiap metrik jika menghubungkan beberapa sensor sekaligus.
            </p>
          </div>

          <div className="space-y-3">
            {ROLE_LABELS.map(({ role, label, capFilter }) => {
              const eligible = devices.filter((d) =>
                d.capabilities.some((c) => capFilter.includes(c)),
              );
              return (
                <div key={role} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <label className="text-xs text-[#c7cbd1]">{label}</label>
                  <select
                    value={assignments[role] ?? ''}
                    onChange={(e) => assignSensorRole(role, e.target.value || null)}
                    className="sm:w-56 px-3 py-1.5 rounded-lg bg-[#1a1d22] border border-white/10 text-xs text-[#f4f4f2] focus:outline-none focus:border-[#f05423]"
                  >
                    <option value="">— Tidak ada —</option>
                    {eligible.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>

          <div className="pt-4 border-t border-white/[0.07] flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-[#f4f4f2]">PowerMatch (ERG Correction)</div>
              <div className="text-xs text-[#8c919a]">
                Sesuaikan target ERG trainer otomatis berdasarkan bacaan Power Meter eksternal.
              </div>
            </div>
            <button
              onClick={() => void updateProfile({ powerMatchEnabled: !profile.powerMatchEnabled })}
              className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                profile.powerMatchEnabled ? 'bg-[#f05423]' : 'bg-[#262a31]'
              }`}
            >
              <div
                className={`w-5 h-5 rounded-full bg-[#f4f4f2] transition-transform ${
                  profile.powerMatchEnabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* BLE Diagnostics Log */}
      <div className="p-4 rounded-xl bg-[#131518] border border-white/[0.08] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
          <span className="text-[#c7cbd1] flex items-center gap-2">
            <Terminal className="w-3.5 h-3.5 text-[#f05423]" />
            BLE Diagnostics
          </span>
          <span className="text-[11px] text-[#6c727c] break-all">
            {typeof window !== 'undefined' ? window.location.origin : ''} · Secure:{' '}
            {typeof window !== 'undefined' && window.isSecureContext ? 'Yes' : 'No'}
          </span>
        </div>
        <div className="p-3 rounded-lg bg-[#0c0d0f] border border-white/[0.06] font-mono text-[11px] text-[#8c919a] max-h-36 overflow-y-auto space-y-1">
          {bleLogs.length === 0 ? (
            <div className="text-[#6c727c]">
              Belum ada log BLE. Klik Scan &amp; Pair untuk melihat status pemindaian dan GATT services perangkat.
            </div>
          ) : (
            bleLogs.map((line, i) => (
              <div key={i} className={line.includes('Error') ? 'text-rose-400' : 'text-[#c7cbd1]'}>
                {line}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
