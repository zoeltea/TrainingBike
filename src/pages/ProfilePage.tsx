import { useEffect, useState } from 'react';
import { Database, Heart, Save, User, Zap } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { getHrZones, getPowerZones } from '../core/zones';
import type { PowerSmoothing, RiderProfile } from '../types/cycling';

export function ProfilePage() {
  const profile = useAppStore((s) => s.profile);
  const workouts = useAppStore((s) => s.workouts);
  const routes = useAppStore((s) => s.routes);
  const activities = useAppStore((s) => s.activities);
  const updateProfile = useAppStore((s) => s.updateProfile);

  const [form, setForm] = useState<RiderProfile>(profile);

  useEffect(() => {
    setForm(profile);
  }, [profile]);

  const powerZones = getPowerZones(form.ftp);
  const hrZones = getHrZones(form.maxHr);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await updateProfile({
      name: form.name.trim() || 'Rider',
      ftp: Math.max(50, Math.min(600, Math.round(form.ftp))),
      weightKg: Math.max(30, Math.min(200, Number(form.weightKg))),
      bikeWeightKg: Math.max(4, Math.min(30, Number(form.bikeWeightKg))),
      maxHr: Math.max(120, Math.min(230, Math.round(form.maxHr))),
      restingHr: Math.max(35, Math.min(120, Math.round(form.restingHr))),
      wheelCircumferenceMm: Math.max(1500, Math.min(2500, Math.round(form.wheelCircumferenceMm))),
      cda: Math.max(0.18, Math.min(0.6, Number(form.cda))),
      crr: Math.max(0.002, Math.min(0.015, Number(form.crr))),
      defaultSmoothing: form.defaultSmoothing,
      trainerDifficulty: Math.max(0, Math.min(100, Math.round(form.trainerDifficulty))),
      audioCuesEnabled: form.audioCuesEnabled,
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white tracking-tight">Profil Pengendara & Zona Latihan</h1>
        <p className="text-sm text-slate-400 mt-0.5">
          Parameter FTP, berat badan, dan fisika sepeda digunakan untuk target ERG Mode, simulasi kecepatan SIM Mode, serta kalkulasi TSS/IF.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Rider Form */}
        <form
          onSubmit={(e) => void handleSave(e)}
          className="p-5 rounded-2xl bg-[#0e1628] border border-slate-800 space-y-4"
        >
          <div className="flex items-center gap-2 font-semibold text-white">
            <User className="w-4 h-4 text-cyan-400" /> Data Fisik & Preferensi
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
            <div className="sm:col-span-2">
              <label className="block text-slate-400 mb-1">Nama Pengendara</label>
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white focus:outline-none focus:border-cyan-500"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1">FTP (Watts)</label>
              <input
                type="number"
                min={50}
                max={600}
                value={form.ftp}
                onChange={(e) => setForm({ ...form, ftp: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm font-bold text-cyan-300 tabular-nums"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1">FTP / Weight</label>
              <div className="px-3 py-2 rounded-xl bg-slate-900/60 border border-slate-800 text-sm font-bold text-emerald-300 tabular-nums">
                {(form.ftp / Math.max(35, form.weightKg)).toFixed(2)} W/kg
              </div>
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Berat Badan (kg)</label>
              <input
                type="number"
                step="0.5"
                min={35}
                max={180}
                value={form.weightKg}
                onChange={(e) => setForm({ ...form, weightKg: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white tabular-nums"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Berat Sepeda (kg)</label>
              <input
                type="number"
                step="0.1"
                min={4}
                max={25}
                value={form.bikeWeightKg}
                onChange={(e) => setForm({ ...form, bikeWeightKg: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white tabular-nums"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Max Heart Rate (BPM)</label>
              <input
                type="number"
                min={120}
                max={225}
                value={form.maxHr}
                onChange={(e) => setForm({ ...form, maxHr: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-rose-300 tabular-nums"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Resting HR (BPM)</label>
              <input
                type="number"
                min={35}
                max={110}
                value={form.restingHr}
                onChange={(e) => setForm({ ...form, restingHr: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white tabular-nums"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Keliling Ban (mm — untuk CSC Speed)</label>
              <input
                type="number"
                min={1500}
                max={2500}
                value={form.wheelCircumferenceMm}
                onChange={(e) => setForm({ ...form, wheelCircumferenceMm: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white tabular-nums"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Default Power Smoothing</label>
              <select
                value={form.defaultSmoothing}
                onChange={(e) =>
                  setForm({ ...form, defaultSmoothing: e.target.value as PowerSmoothing })
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
              >
                <option value="1s">Instant (1s)</option>
                <option value="3s">3-Second Average (Recommended)</option>
                <option value="10s">10-Second Average</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Drag Area CdA (m²)</label>
              <input
                type="number"
                step="0.01"
                min={0.18}
                max={0.6}
                value={form.cda}
                onChange={(e) => setForm({ ...form, cda: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white tabular-nums"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Rolling Resistance (Crr)</label>
              <input
                type="number"
                step="0.0005"
                min={0.002}
                max={0.015}
                value={form.crr}
                onChange={(e) => setForm({ ...form, crr: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white tabular-nums"
              />
            </div>
          </div>

          <button
            type="submit"
            className="w-full px-4 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Save className="w-4 h-4" /> Simpan Profil Offline
          </button>
        </form>

        {/* Zones & Offline DB Summary */}
        <div className="space-y-5">
          <div className="p-5 rounded-2xl bg-[#0e1628] border border-slate-800 space-y-3">
            <div className="font-semibold text-white text-sm flex items-center gap-2">
              <Zap className="w-4 h-4 text-cyan-400" /> Coggan Power Zones (FTP {form.ftp} W)
            </div>
            <div className="space-y-1.5 text-xs">
              {powerZones.map((z) => (
                <div
                  key={z.zone}
                  className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-slate-900/90 border border-slate-800/80"
                >
                  <span className="flex items-center gap-2.5">
                    <span
                      className="w-2.5 h-2.5 rounded-full"
                      style={{ backgroundColor: z.color }}
                    />
                    <strong className="text-white">{z.shortName}</strong>
                    <span className="text-slate-400">{z.name}</span>
                  </span>
                  <span className="font-mono text-slate-200 tabular-nums">
                    {z.zone === 7 ? `> ${z.minVal} W` : `${z.minVal} – ${z.maxVal} W`}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-[#0e1628] border border-slate-800 space-y-3">
            <div className="font-semibold text-white text-sm flex items-center gap-2">
              <Heart className="w-4 h-4 text-rose-400" /> Heart Rate Zones (Max {form.maxHr} BPM)
            </div>
            <div className="space-y-1.5 text-xs">
              {hrZones.map((z) => (
                <div
                  key={z.zone}
                  className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-slate-900/90 border border-slate-800/80"
                >
                  <span className="flex items-center gap-2.5">
                    <span
                      className="w-2.5 h-2.5 rounded-full"
                      style={{ backgroundColor: z.color }}
                    />
                    <strong className="text-white">{z.shortName}</strong>
                    <span className="text-slate-400">{z.name}</span>
                  </span>
                  <span className="font-mono text-slate-200 tabular-nums">
                    {z.minVal} – {z.maxVal} BPM
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-slate-900/80 border border-slate-800 flex items-center justify-between text-xs">
            <div className="flex items-center gap-2.5 text-slate-300">
              <Database className="w-4 h-4 text-emerald-400" />
              <span>Penyimpanan Offline Lokal (IndexedDB)</span>
            </div>
            <div className="text-slate-400 tabular-nums">
              {workouts.length} Workouts • {routes.length} Routes • {activities.length} Rides
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
