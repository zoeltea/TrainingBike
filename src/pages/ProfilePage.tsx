import { useEffect, useState } from 'react';
import {
  Box,
  CheckCircle2,
  Database,
  ExternalLink,
  Heart,
  Link2,
  Loader2,
  Save,
  Unlink,
  UploadCloud,
  User,
  Zap,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { getHrZones, getPowerZones } from '../core/zones';
import { hasElectronStravaBridge } from '../core/strava/stravaClient';
import type {
  CockpitViewMode,
  GraphicsQuality,
  PowerSmoothing,
  RiderProfile,
  WorldTimeOfDay,
} from '../types/cycling';

// Curated pro-peloton kit & carbon frame swatches
const JERSEY_SWATCHES = ['#f05423', '#1d4d38', '#2563eb', '#d97706', '#9f1239', '#64748b', '#f4f4f2'];
const BIKE_SWATCHES = ['#1b1d22', '#2c323b', '#f4f4f2', '#f05423', '#1d4d38', '#78350f'];

export function ProfilePage() {
  const profile = useAppStore((s) => s.profile);
  const workouts = useAppStore((s) => s.workouts);
  const routes = useAppStore((s) => s.routes);
  const activities = useAppStore((s) => s.activities);
  const updateProfile = useAppStore((s) => s.updateProfile);
  const saveStravaSettings = useAppStore((s) => s.saveStravaSettings);
  const connectStrava = useAppStore((s) => s.connectStrava);
  const disconnectStrava = useAppStore((s) => s.disconnectStrava);
  const stravaConnecting = useAppStore((s) => s.stravaConnecting);

  const [form, setForm] = useState<RiderProfile>(profile);
  const [stravaClientId, setStravaClientId] = useState(profile.strava?.clientId ?? '');
  const [stravaClientSecret, setStravaClientSecret] = useState(profile.strava?.clientSecret ?? '');
  const [callbackHint, setCallbackHint] = useState('localhost');

  useEffect(() => {
    setForm(profile);
    if (profile.strava?.clientId !== undefined) setStravaClientId(profile.strava.clientId);
    if (profile.strava?.clientSecret !== undefined) setStravaClientSecret(profile.strava.clientSecret);
  }, [profile]);

  useEffect(() => {
    if (hasElectronStravaBridge()) {
      void window.trainingBikeDesktop!.strava!.getCallbackUrl().then((u) => setCallbackHint(u));
    } else if (typeof window !== 'undefined') {
      setCallbackHint(`${window.location.origin}${window.location.pathname}?strava_callback=1`);
    }
  }, []);

  const stravaConnected = Boolean(profile.strava?.accessToken && profile.strava?.refreshToken);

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
      cockpitView: form.cockpitView ?? '3d',
      graphicsQuality: form.graphicsQuality ?? 'medium',
      worldTimeOfDay: form.worldTimeOfDay ?? 'morning',
      jerseyColor: form.jerseyColor ?? '#f05423',
      bikeColor: form.bikeColor ?? '#1b1d22',
    });
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-white/[0.08] pb-4">
        <div className="text-[11px] font-mono uppercase tracking-[0.16em] text-[#f05423]">
          Biometrics &amp; Studio Calibration
        </div>
        <h1 className="font-display text-3xl font-bold uppercase tracking-tight text-[#f4f4f2] mt-0.5">
          Profil &amp; Zona Latihan
        </h1>
        <p className="text-xs text-[#8c919a] mt-1">
          Parameter FTP, berat badan, dan fisika sepeda digunakan untuk target ERG Mode, simulasi SIM Mode, serta kalkulasi TSS/IF.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Rider Form */}
        <form
          onSubmit={(e) => void handleSave(e)}
          className="p-5 rounded-xl bg-[#131518] border border-white/[0.08] space-y-5"
        >
          <div className="flex items-center gap-2 font-semibold text-[#f4f4f2] text-sm">
            <User className="w-4 h-4 text-[#f05423]" /> Data Fisik &amp; Preferensi
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
            <div className="sm:col-span-2">
              <label className="block text-[#8c919a] mb-1">Nama Pengendara</label>
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-sm text-[#f4f4f2] focus:outline-none focus:border-[#f05423]"
              />
            </div>

            <div>
              <label className="block text-[#8c919a] mb-1">FTP (Watts)</label>
              <input
                type="number"
                min={50}
                max={600}
                value={form.ftp}
                onChange={(e) => setForm({ ...form, ftp: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-sm font-mono font-semibold text-[#f05423] tabular-nums"
              />
            </div>

            <div>
              <label className="block text-[#8c919a] mb-1">Power-to-Weight</label>
              <div className="px-3 py-2 rounded-lg bg-[#0c0d0f] border border-white/[0.07] text-sm font-mono text-[#f4f4f2] tabular-nums">
                {(form.ftp / Math.max(35, form.weightKg)).toFixed(2)} W/kg
              </div>
            </div>

            <div>
              <label className="block text-[#8c919a] mb-1">Berat Badan (kg)</label>
              <input
                type="number"
                step="0.5"
                min={35}
                max={180}
                value={form.weightKg}
                onChange={(e) => setForm({ ...form, weightKg: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-sm font-mono text-[#f4f4f2] tabular-nums"
              />
            </div>

            <div>
              <label className="block text-[#8c919a] mb-1">Berat Sepeda (kg)</label>
              <input
                type="number"
                step="0.1"
                min={4}
                max={25}
                value={form.bikeWeightKg}
                onChange={(e) => setForm({ ...form, bikeWeightKg: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-sm font-mono text-[#f4f4f2] tabular-nums"
              />
            </div>

            <div>
              <label className="block text-[#8c919a] mb-1">Max Heart Rate (BPM)</label>
              <input
                type="number"
                min={120}
                max={225}
                value={form.maxHr}
                onChange={(e) => setForm({ ...form, maxHr: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-sm font-mono text-[#f4f4f2] tabular-nums"
              />
            </div>

            <div>
              <label className="block text-[#8c919a] mb-1">Resting HR (BPM)</label>
              <input
                type="number"
                min={35}
                max={110}
                value={form.restingHr}
                onChange={(e) => setForm({ ...form, restingHr: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-sm font-mono text-[#f4f4f2] tabular-nums"
              />
            </div>

            <div>
              <label className="block text-[#8c919a] mb-1">Keliling Ban (mm)</label>
              <input
                type="number"
                min={1500}
                max={2500}
                value={form.wheelCircumferenceMm}
                onChange={(e) => setForm({ ...form, wheelCircumferenceMm: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-sm font-mono text-[#f4f4f2] tabular-nums"
              />
            </div>

            <div>
              <label className="block text-[#8c919a] mb-1">Power Smoothing</label>
              <select
                value={form.defaultSmoothing}
                onChange={(e) =>
                  setForm({ ...form, defaultSmoothing: e.target.value as PowerSmoothing })
                }
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-sm text-[#f4f4f2]"
              >
                <option value="1s">Instant (1s)</option>
                <option value="3s">3-Second Average</option>
                <option value="10s">10-Second Average</option>
              </select>
            </div>

            <div>
              <label className="block text-[#8c919a] mb-1">Drag Area CdA (m²)</label>
              <input
                type="number"
                step="0.01"
                min={0.18}
                max={0.6}
                value={form.cda}
                onChange={(e) => setForm({ ...form, cda: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-sm font-mono text-[#f4f4f2] tabular-nums"
              />
            </div>

            <div>
              <label className="block text-[#8c919a] mb-1">Rolling Resistance (Crr)</label>
              <input
                type="number"
                step="0.0005"
                min={0.002}
                max={0.015}
                value={form.crr}
                onChange={(e) => setForm({ ...form, crr: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-sm font-mono text-[#f4f4f2] tabular-nums"
              />
            </div>
          </div>

          {/* 3D Kit & Graphics Settings */}
          <div className="pt-4 border-t border-white/[0.08] space-y-3">
            <div className="text-xs font-semibold text-[#f4f4f2] flex items-center gap-1.5">
              <Box className="w-4 h-4 text-[#f05423]" /> Atelier Kit 3D &amp; Grafis
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[#8c919a] mb-1.5">Aksen Jersey 3D</label>
                <div className="flex flex-wrap items-center gap-2">
                  {JERSEY_SWATCHES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setForm({ ...form, jerseyColor: c })}
                      className={`w-6 h-6 rounded-full border-2 cursor-pointer transition-transform ${
                        (form.jerseyColor ?? '#f05423') === c ? 'border-[#f4f4f2] scale-110' : 'border-white/15'
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[#8c919a] mb-1.5">Warna Frame Carbon 3D</label>
                <div className="flex flex-wrap items-center gap-2">
                  {BIKE_SWATCHES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setForm({ ...form, bikeColor: c })}
                      className={`w-6 h-6 rounded-full border-2 cursor-pointer transition-transform ${
                        (form.bikeColor ?? '#1b1d22') === c ? 'border-[#f05423] scale-110' : 'border-white/15'
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[#8c919a] mb-1">Cockpit Default</label>
                <select
                  value={form.cockpitView ?? '3d'}
                  onChange={(e) => setForm({ ...form, cockpitView: e.target.value as CockpitViewMode })}
                  className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-xs text-[#f4f4f2]"
                >
                  <option value="3d">3D Virtual World + PiP Map</option>
                  <option value="classic">Classic Telemetry Dashboard</option>
                </select>
              </div>

              <div>
                <label className="block text-[#8c919a] mb-1">Kualitas Grafis 3D</label>
                <select
                  value={form.graphicsQuality ?? 'medium'}
                  onChange={(e) => setForm({ ...form, graphicsQuality: e.target.value as GraphicsQuality })}
                  className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-xs text-[#f4f4f2]"
                >
                  <option value="low">Low (Hemat Daya / Mobile)</option>
                  <option value="medium">Medium (Seimbang)</option>
                  <option value="high">High (Detail Penuh &amp; Soft Shadows)</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[#8c919a] mb-1">Suasana Waktu 3D Default</label>
                <select
                  value={form.worldTimeOfDay ?? 'morning'}
                  onChange={(e) => setForm({ ...form, worldTimeOfDay: e.target.value as WorldTimeOfDay })}
                  className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-xs text-[#f4f4f2]"
                >
                  <option value="morning">Pagi Cerah Dataran Tinggi</option>
                  <option value="sunset">Golden Hour / Senja</option>
                  <option value="night">Malam (+ Lampu Depan Sepeda)</option>
                </select>
              </div>
            </div>
          </div>

          <button
            type="submit"
            className="w-full px-4 py-2.5 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" /> Simpan Profil Offline
          </button>
        </form>

        {/* Zones & Storage Summary */}
        <div className="space-y-5">
          <div className="p-5 rounded-xl bg-[#131518] border border-white/[0.08] space-y-3">
            <div className="font-semibold text-[#f4f4f2] text-sm flex items-center gap-2">
              <Zap className="w-4 h-4 text-[#f05423]" /> Coggan Power Zones · FTP {form.ftp} W
            </div>
            <div className="divide-y divide-white/[0.06] text-xs">
              {powerZones.map((z) => (
                <div key={z.zone} className="flex items-center justify-between py-2">
                  <span className="flex items-center gap-2.5">
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: z.color }} />
                    <span className="font-mono font-semibold text-[#f4f4f2] w-6">{z.shortName}</span>
                    <span className="text-[#8c919a]">{z.name}</span>
                  </span>
                  <span className="font-mono text-[#f4f4f2] tabular-nums">
                    {z.zone === 7 ? `> ${z.minVal} W` : `${z.minVal} – ${z.maxVal} W`}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="p-5 rounded-xl bg-[#131518] border border-white/[0.08] space-y-3">
            <div className="font-semibold text-[#f4f4f2] text-sm flex items-center gap-2">
              <Heart className="w-4 h-4 text-rose-400" /> Heart Rate Zones · Max {form.maxHr} BPM
            </div>
            <div className="divide-y divide-white/[0.06] text-xs">
              {hrZones.map((z) => (
                <div key={z.zone} className="flex items-center justify-between py-2">
                  <span className="flex items-center gap-2.5">
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: z.color }} />
                    <span className="font-mono font-semibold text-[#f4f4f2] w-6">{z.shortName}</span>
                    <span className="text-[#8c919a]">{z.name}</span>
                  </span>
                  <span className="font-mono text-[#f4f4f2] tabular-nums">
                    {z.minVal} – {z.maxVal} BPM
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="px-4 py-3 rounded-xl bg-[#131518] border border-white/[0.08] flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
            <span className="flex items-center gap-2 text-[#8c919a]">
              <Database className="w-3.5 h-3.5 text-[#f05423]" />
              IndexedDB Offline
            </span>
            <span className="text-[#f4f4f2] tabular-nums">
              {workouts.length} workouts · {routes.length} routes · {activities.length} rides
            </span>
          </div>

          {/* STRAVA DIRECT UPLOAD INTEGRATION */}
          <div className="p-5 rounded-xl bg-[#131518] border border-[#fc4c02]/35 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="font-semibold text-[#f4f4f2] text-sm flex items-center gap-2">
                  <UploadCloud className="w-4 h-4 text-[#fc4c02]" /> Integrasi Strava (Upload .FIT Langsung)
                </div>
                <p className="text-[11px] text-[#8c919a] mt-1">
                  Hubungkan akun Strava via OAuth2 untuk mengunggah hasil latihan (Power, HR, Cadence, &amp; peta GPS RSHS–Lembang) langsung dari menu Riwayat atau otomatis saat sesi selesai.
                </p>
              </div>
              {stravaConnected && (
                <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[10px] font-mono font-semibold shrink-0 inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" /> Terhubung
                </span>
              )}
            </div>

            {stravaConnected && profile.strava ? (
              <div className="p-3.5 rounded-lg bg-[#0c0d0f] border border-white/[0.08] space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {profile.strava.athleteAvatarUrl ? (
                      <img
                        src={profile.strava.athleteAvatarUrl}
                        alt={profile.strava.athleteName}
                        className="w-9 h-9 rounded-full border border-[#fc4c02]/60 object-cover"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-[#fc4c02]/20 text-[#fc4c02] flex items-center justify-center font-bold text-xs">
                        ST
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#f4f4f2] truncate">
                        {profile.strava.athleteName || 'Strava Athlete'}
                      </div>
                      <div className="text-[10px] font-mono text-[#8c919a]">
                        Athlete ID: {profile.strava.athleteId ?? '—'} · Token auto-refresh aktif
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void disconnectStrava()}
                    className="px-2.5 py-1.5 rounded-lg bg-[#1a1d22] hover:bg-rose-500/15 border border-white/10 text-rose-400 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Unlink className="w-3 h-3" /> Putuskan
                  </button>
                </div>

                <div className="pt-2.5 border-t border-white/[0.07] space-y-2 text-xs">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="text-[#c7cbd1]">Auto-upload ke Strava saat klik &ldquo;Selesai &amp; Simpan&rdquo;</span>
                    <input
                      type="checkbox"
                      checked={Boolean(profile.strava.autoUploadOnSave)}
                      onChange={(e) => void saveStravaSettings({ autoUploadOnSave: e.target.checked })}
                      className="accent-[#fc4c02] w-4 h-4 cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="text-[#c7cbd1]">Tandai sebagai Virtual Ride (tampilkan peta rute 3D)</span>
                    <input
                      type="checkbox"
                      checked={profile.strava.uploadAsVirtualRide !== false}
                      onChange={(e) => void saveStravaSettings({ uploadAsVirtualRide: e.target.checked })}
                      className="accent-[#fc4c02] w-4 h-4 cursor-pointer"
                    />
                  </label>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="p-3 rounded-lg bg-[#0c0d0f] border border-white/[0.07] text-[11px] text-[#9ca3af] space-y-1.5 leading-relaxed">
                  <div className="font-semibold text-[#f4f4f2]">Cara Cepat Mendapatkan Strava API Key (Gratis, 1 Menit):</div>
                  <ol className="list-decimal list-inside space-y-0.5">
                    <li>
                      Buka{' '}
                      <a
                        href="https://www.strava.com/settings/api"
                        target="_blank"
                        rel="noreferrer"
                        className="text-[#fc4c02] hover:underline inline-flex items-center gap-0.5 font-medium"
                      >
                        strava.com/settings/api <ExternalLink className="w-3 h-3" />
                      </a>{' '}
                      lalu buat aplikasi pribadi (misal nama: <code className="text-[#f4f4f2]">TrainingBike</code>).
                    </li>
                    <li>
                      Isi <strong>Authorization Callback Domain</strong> dengan{' '}
                      <code className="px-1 py-0.5 rounded bg-[#1a1d22] text-[#f4f4f2]">localhost</code>.
                    </li>
                    <li>
                      Salin <strong>Client ID</strong> dan <strong>Client Secret</strong> ke kolom di bawah (disimpan lokal di perangkatmu saja), lalu klik <strong>Hubungkan Strava</strong>.
                    </li>
                  </ol>
                  <div className="text-[10px] font-mono text-[#6c727c] pt-1 truncate" title={callbackHint}>
                    Redirect URI: {callbackHint}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-[#8c919a] mb-1">Strava Client ID</label>
                    <input
                      type="text"
                      value={stravaClientId}
                      onChange={(e) => setStravaClientId(e.target.value)}
                      placeholder="Contoh: 123456"
                      className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-xs font-mono text-[#f4f4f2] focus:outline-none focus:border-[#fc4c02]"
                    />
                  </div>
                  <div>
                    <label className="block text-[#8c919a] mb-1">Strava Client Secret</label>
                    <input
                      type="password"
                      value={stravaClientSecret}
                      onChange={(e) => setStravaClientSecret(e.target.value)}
                      placeholder="40 karakter hex secret..."
                      className="w-full px-3 py-2 rounded-lg bg-[#1a1d22] border border-white/10 text-xs font-mono text-[#f4f4f2] focus:outline-none focus:border-[#fc4c02]"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  disabled={stravaConnecting || !stravaClientId.trim() || !stravaClientSecret.trim()}
                  onClick={() => void connectStrava(stravaClientId, stravaClientSecret)}
                  className="w-full px-4 py-2.5 rounded-lg bg-[#fc4c02] hover:bg-[#ff5e1a] disabled:opacity-50 text-white font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  {stravaConnecting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" /> Menunggu Otorisasi di Browser...
                    </>
                  ) : (
                    <>
                      <Link2 className="w-3.5 h-3.5" /> Hubungkan Akun Strava (OAuth2)
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
