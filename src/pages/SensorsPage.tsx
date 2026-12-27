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
  accent: string;
}> = [
  {
    service: 'ftms',
    title: 'Smart Trainer',
    protocol: 'FTMS / FE-C / Wahoo',
    desc: 'Kontrol ERG & SIM Mode + Power/Cadence/Speed',
    icon: Sliders,
    accent: 'from-cyan-500/20 to-blue-600/10 border-cyan-500/30 text-cyan-300',
  },
  {
    service: 'cps',
    title: 'Power Meter',
    protocol: 'BLE CPS (0x1818)',
    desc: 'Crank / Pedal Power Meter (Watt & Cadence)',
    icon: Zap,
    accent: 'from-amber-500/20 to-orange-600/10 border-amber-500/30 text-amber-300',
  },
  {
    service: 'csc',
    title: 'Cadence / Speed',
    protocol: 'BLE CSC (0x1816)',
    desc: 'Sensor RPM kayuhan & kecepatan roda',
    icon: Gauge,
    accent: 'from-emerald-500/20 to-teal-600/10 border-emerald-500/30 text-emerald-300',
  },
  {
    service: 'hrs',
    title: 'Heart Rate',
    protocol: 'BLE HRS (0x180D)',
    desc: 'Chest strap / armband HRM (BPM)',
    icon: Heart,
    accent: 'from-rose-500/20 to-pink-600/10 border-rose-500/30 text-rose-300',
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

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight">Bluetooth Sensors & Hardware</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Hubungkan Smart Trainer (FTMS, ANT+ FE-C over BLE, Wahoo), Power Meter, Cadence/Speed, dan Heart Rate secara offline lewat BLE.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={`px-3 py-1.5 rounded-full border font-medium ${
              caps.capacitorBle
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                : caps.webBluetooth
                  ? adapterReady === false
                    ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                    : 'bg-cyan-500/15 border-cyan-500/30 text-cyan-300'
                  : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
            }`}
          >
            {caps.capacitorBle
              ? 'Android Native BLE Active'
              : caps.webBluetooth
                ? adapterReady === false
                  ? 'Adapter Bluetooth Windows Nonaktif'
                  : 'Web Bluetooth Adapter Ready'
                : 'Browser tanpa Web Bluetooth'}
          </span>
        </div>
      </div>

      {/* Broad Compatibility Scan Bar */}
      <div className="p-4 rounded-2xl bg-[#0e1628] border border-cyan-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-xl bg-cyan-500/15 text-cyan-300 shrink-0">
            <Radio className="w-4 h-4" />
          </div>
          <div>
            <div className="text-sm font-semibold text-white">
              Mode Kompatibilitas Scan (`Tampilkan Semua Perangkat BLE`)
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Aktifkan agar trainer/controller yang tidak menyiarkan UUID FTMS di paket awal (seperti Magene, ThinkRider, Tacx, Cycplus, Wahoo) tetap tampil di daftar scan.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={() => setBleAcceptAll(!bleAcceptAll)}
            className={`w-12 h-6 rounded-full transition-colors p-0.5 cursor-pointer ${
              bleAcceptAll ? 'bg-cyan-500' : 'bg-slate-700'
            }`}
            title="Toggle Tampilkan Semua Perangkat BLE"
          >
            <div
              className={`w-5 h-5 rounded-full bg-white transition-transform ${
                bleAcceptAll ? 'translate-x-6' : 'translate-x-0'
              }`}
            />
          </button>
          <button
            onClick={() => void connectBleDevice('any', true)}
            className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Bluetooth className="w-3.5 h-3.5" /> Scan Semua Perangkat
          </button>
        </div>
      </div>

      {/* Pair Hardware Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {SCAN_BUTTONS.map((btn) => {
          const Icon = btn.icon;
          return (
            <button
              key={btn.service}
              onClick={() => void connectBleDevice(btn.service)}
              className={`text-left p-4 rounded-2xl bg-gradient-to-br border transition-all hover:scale-[1.01] active:scale-[0.99] cursor-pointer ${btn.accent}`}
            >
              <div className="flex items-center justify-between mb-3">
                <div className="p-2 rounded-xl bg-slate-950/60 border border-white/10">
                  <Icon className="w-5 h-5" />
                </div>
                <span className="text-[10px] font-mono opacity-85">{btn.protocol}</span>
              </div>
              <div className="font-semibold text-white text-base">{btn.title}</div>
              <div className="text-xs text-slate-300/80 mt-1">{btn.desc}</div>
              <div className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold">
                <Bluetooth className="w-3.5 h-3.5" /> Scan & Pair
              </div>
            </button>
          );
        })}
      </div>

      {/* Virtual Simulator Card for Offline Testing */}
      <div className="p-5 rounded-2xl bg-[#0e1628] border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="p-2.5 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-300">
            <Cpu className="w-5 h-5" />
          </div>
          <div>
            <div className="font-semibold text-white flex items-center gap-2">
              Virtual Smart Trainer Simulator
              {hasSimulator && (
                <span className="px-2 py-0.5 text-[10px] rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  ACTIVE
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-1 max-w-2xl">
              Aktifkan simulator bawaan untuk mencoba ERG Mode, SIM Mode, Custom Workout, dan rekaman aktivitas secara offline tanpa perlu menyalakan trainer fisik.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {hasSimulator ? (
            <>
              <div className="flex items-center gap-3 bg-slate-900/90 border border-slate-800 rounded-xl px-3.5 py-2 text-xs">
                <label className="text-slate-400">
                  Effort: <span className="text-cyan-300 font-bold tabular-nums">{simEffortW} W</span>
                </label>
                <input
                  type="range"
                  min={0}
                  max={450}
                  step={5}
                  value={simEffortW}
                  onChange={(e) => setSimulatorEffort(Number(e.target.value), simCadenceRpm)}
                  className="w-28 accent-cyan-400"
                />
              </div>
              <button
                onClick={() => void disconnectDevice('mock-virtual-trainer')}
                className="px-4 py-2 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-sm font-medium hover:bg-rose-500/25 cursor-pointer"
              >
                Matikan Simulator
              </button>
            </>
          ) : (
            <button
              onClick={() => void connectSimulator()}
              className="px-4 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-slate-950 font-semibold text-sm transition-colors cursor-pointer"
            >
              Aktifkan Virtual Simulator
            </button>
          )}
        </div>
      </div>

      {/* Connected Devices List + Sensor Priority */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-5 rounded-2xl bg-[#0e1628] border border-slate-800 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-white flex items-center gap-2">
              <Activity className="w-4 h-4 text-cyan-400" />
              Perangkat Terhubung ({devices.length})
            </h2>
            <button
              onClick={() => void connectBleDevice('any', true)}
              className="text-xs text-cyan-400 hover:text-cyan-300 font-medium cursor-pointer"
            >
              + Scan Semua Sensor BLE
            </button>
          </div>

          {devices.length === 0 ? (
            <div className="py-10 text-center rounded-xl border border-dashed border-slate-800 text-sm text-slate-500">
              Belum ada sensor yang terhubung. Klik salah satu kartu di atas atau aktifkan Virtual Simulator.
            </div>
          ) : (
            <div className="space-y-3">
              {devices.map((dev) => (
                <div
                  key={dev.id}
                  className="p-4 rounded-xl bg-slate-900/90 border border-slate-800 flex flex-col gap-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-semibold text-white text-sm flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-emerald-400" />
                        {dev.name}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                        {dev.capabilities.map((cap) => (
                          <span
                            key={cap}
                            className="px-2 py-0.5 text-[10px] font-mono uppercase rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/25"
                          >
                            {cap}
                          </span>
                        ))}
                        {dev.batteryLevel !== undefined && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] rounded bg-slate-800 text-slate-300">
                            <Battery className="w-3 h-3 text-emerald-400" />
                            {dev.batteryLevel}%
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      onClick={() => void disconnectDevice(dev.id)}
                      className="p-2 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      title="Putuskan koneksi"
                    >
                      <Link2Off className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Live Readings preview */}
                  <div className="grid grid-cols-4 gap-2 pt-2 border-t border-slate-800/80 text-xs">
                    <div>
                      <div className="text-slate-500 text-[10px]">POWER</div>
                      <div className="font-bold text-cyan-300 tabular-nums">
                        {dev.readings.powerW !== undefined ? `${dev.readings.powerW} W` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 text-[10px]">CADENCE</div>
                      <div className="font-bold text-emerald-300 tabular-nums">
                        {dev.readings.cadenceRpm !== undefined ? `${dev.readings.cadenceRpm} rpm` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 text-[10px]">HEART RATE</div>
                      <div className="font-bold text-rose-300 tabular-nums">
                        {dev.readings.heartRateBpm !== undefined ? `${dev.readings.heartRateBpm} bpm` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 text-[10px]">SPEED</div>
                      <div className="font-bold text-slate-200 tabular-nums">
                        {dev.readings.speedKmh !== undefined ? `${dev.readings.speedKmh} km/h` : '—'}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Sensor Role Priority & PowerMatch */}
        <div className="p-5 rounded-2xl bg-[#0e1628] border border-slate-800 space-y-4">
          <div>
            <h2 className="font-semibold text-white">Prioritas Sumber Sensor</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Pilih perangkat utama untuk tiap metrik jika kamu menghubungkan beberapa sensor sekaligus.
            </p>
          </div>

          <div className="space-y-3">
            {ROLE_LABELS.map(({ role, label, capFilter }) => {
              const eligible = devices.filter((d) =>
                d.capabilities.some((c) => capFilter.includes(c)),
              );
              return (
                <div key={role} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <label className="text-xs font-medium text-slate-300">{label}</label>
                  <select
                    value={assignments[role] ?? ''}
                    onChange={(e) => assignSensorRole(role, e.target.value || null)}
                    className="sm:w-60 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-cyan-500"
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

          <div className="pt-4 border-t border-slate-800 flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-white">PowerMatch (ERG Correction)</div>
              <div className="text-xs text-slate-400">
                Sesuaikan target ERG trainer secara otomatis berdasarkan bacaan Power Meter eksternal (crank/pedal).
              </div>
            </div>
            <button
              onClick={() => void updateProfile({ powerMatchEnabled: !profile.powerMatchEnabled })}
              className={`w-12 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                profile.powerMatchEnabled ? 'bg-cyan-500' : 'bg-slate-700'
              }`}
            >
              <div
                className={`w-5 h-5 rounded-full bg-white transition-transform ${
                  profile.powerMatchEnabled ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* BLE Diagnostics Log */}
      <div className="p-4 rounded-2xl bg-[#0e1628] border border-slate-800 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-300 flex items-center gap-2">
            <Terminal className="w-3.5 h-3.5 text-cyan-400" />
            BLE Diagnostics Log
          </span>
          <span className="text-[11px] font-mono text-slate-500">
            Origin: {typeof window !== 'undefined' ? window.location.origin : ''} (Secure:{' '}
            {typeof window !== 'undefined' && window.isSecureContext ? 'Yes' : 'No'})
          </span>
        </div>
        <div className="p-3 rounded-xl bg-slate-950/90 border border-slate-800/80 font-mono text-[11px] text-slate-400 max-h-36 overflow-y-auto space-y-1">
          {bleLogs.length === 0 ? (
            <div className="text-slate-600">
              Belum ada log BLE. Klik Scan & Pair untuk melihat status pemindaian dan GATT services perangkat.
            </div>
          ) : (
            bleLogs.map((line, i) => (
              <div key={i} className={line.includes('Error') ? 'text-rose-400' : 'text-slate-300'}>
                {line}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
