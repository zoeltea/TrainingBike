import { useEffect } from 'react';
import {
  Globe,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Users,
  Wifi,
  WifiOff,
  Wind,
} from 'lucide-react';
import { useOnlineStore } from '../store/useOnlineStore';
import { useAppStore } from '../store/useAppStore';

export function ModeSelectorScreen() {
  const profile = useAppStore((s) => s.profile);
  const connectivity = useOnlineStore((s) => s.connectivity);
  const savedAuthMeta = useOnlineStore((s) => s.savedAuthMeta);
  const authBusy = useOnlineStore((s) => s.authBusy);
  const recheckConnectivity = useOnlineStore((s) => s.recheckConnectivity);
  const enterOfflineMode = useOnlineStore((s) => s.enterOfflineMode);
  const openOnlineEntry = useOnlineStore((s) => s.openOnlineEntry);
  const quickResumeOnline = useOnlineStore((s) => s.quickResumeOnline);
  const logoutToGate = useOnlineStore((s) => s.logoutToGate);

  const isChecking = connectivity.status === 'checking';
  const isServerOnline = connectivity.status === 'online';
  const isOffline = connectivity.status === 'offline';

  // Auto-recheck when browser fires online/offline network event
  useEffect(() => {
    const onNetChange = () => void recheckConnectivity();
    window.addEventListener('online', onNetChange);
    window.addEventListener('offline', onNetChange);
    return () => {
      window.removeEventListener('online', onNetChange);
      window.removeEventListener('offline', onNetChange);
    };
  }, [recheckConnectivity]);

  return (
    <div className="min-h-screen bg-[#0c0d0f] text-[#f4f4f2] flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-4xl space-y-6">
        {/* Header */}
        <div className="text-center space-y-2.5">
          <div className="inline-flex items-center gap-2.5 px-3 py-1 rounded-full bg-[#15181c] border border-white/10 text-[11px] font-mono uppercase tracking-[0.14em] text-[#8c919a]">
            <span className="w-2 h-2 rounded-full bg-[#f05423]" />
            TrainingBike Studio
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold uppercase tracking-wide text-[#f4f4f2]">
            Pilih Mode Bersepeda
          </h1>
          <p className="text-sm text-[#8c919a] max-w-xl mx-auto">
            Pilih <span className="text-[#f4f4f2] font-medium">Mode Offline</span> untuk langsung gowes secara lokal tanpa login, atau{' '}
            <span className="text-[#f4f4f2] font-medium">Mode Online</span> untuk bergabung ke peloton RoboPacer, angin dinamis, Group Ride &amp; KOM Leaderboard.
          </p>
        </div>

        {/* Strict Offline Banner when no internet or server unreachable */}
        {isOffline && (
          <div
            role="alert"
            className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start gap-3">
              <WifiOff className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs sm:text-sm">
                <div className="font-semibold text-amber-200">
                  Kamu sedang offline — Mode Online dinonaktifkan
                </div>
                <p className="text-amber-200/80 text-xs mt-0.5">
                  {connectivity.error || 'Tidak ada koneksi internet atau server tidak dapat dijangkau.'}{' '}
                  Silakan lanjutkan menggunakan <span className="font-semibold text-[#f4f4f2]">Mode Offline</span>.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void recheckConnectivity()}
              className="px-3 py-1.5 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-amber-400/30 text-amber-200 text-xs font-medium inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Cek Ulang
            </button>
          </div>
        )}

        {/* 2 Mode Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Card 1: OFFLINE MODE */}
          <div
            className={`p-6 rounded-2xl bg-[#131518] border flex flex-col justify-between gap-5 transition-colors ${
              isOffline ? 'border-[#f05423]/70 ring-1 ring-[#f05423]/30' : 'border-white/10 hover:border-white/25'
            }`}
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="w-11 h-11 rounded-xl bg-[#1d2026] border border-white/10 flex items-center justify-center">
                  <HardDrive className="w-5 h-5 text-[#f4f4f2]" />
                </div>
                <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-mono uppercase tracking-wider text-emerald-300">
                  Selalu Tersedia
                </span>
              </div>
              <div>
                <h2 className="text-xl font-bold text-[#f4f4f2]">Mode Offline</h2>
                <p className="text-xs text-[#8c919a] mt-1 leading-relaxed">
                  Langsung masuk ke Dashboard tanpa akun atau internet. Semua fitur utama berjalan 100% lokal di perangkatmu.
                </p>
              </div>
              <ul className="space-y-2 text-xs text-[#c7cbd1]">
                <li className="flex items-center gap-2">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  Sensor BLE (ThinkRider, HRM, Power Meter) &amp; ERG/SIM
                </li>
                <li className="flex items-center gap-2">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  Dunia 3D, AI Bot Peloton &amp; pengaturan angin lokal
                </li>
                <li className="flex items-center gap-2">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  Elevasi SRTM DEM Bandung Raya 100% offline &amp; Riwayat lokal
                </li>
              </ul>
            </div>

            <button
              type="button"
              onClick={enterOfflineMode}
              className={`w-full py-3 rounded-xl font-semibold text-sm transition-colors cursor-pointer ${
                isOffline
                  ? 'bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2]'
                  : 'bg-[#1f2329] hover:bg-[#2a2f38] border border-white/15 text-[#f4f4f2]'
              }`}
            >
              Masuk Mode Offline
            </button>
          </div>

          {/* Card 2: ONLINE MODE */}
          <div
            className={`p-6 rounded-2xl bg-[#131518] border flex flex-col justify-between gap-5 transition-colors ${
              isServerOnline
                ? 'border-sky-500/40 hover:border-sky-400/70'
                : 'border-white/[0.06] opacity-75'
            }`}
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="w-11 h-11 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center">
                  <Globe className={`w-5 h-5 ${isServerOnline ? 'text-sky-300' : 'text-[#6c727c]'}`} />
                </div>

                {isChecking && (
                  <span className="px-2.5 py-1 rounded-full bg-white/5 border border-white/10 text-[10px] font-mono text-[#c7cbd1] inline-flex items-center gap-1.5">
                    <Loader2 className="w-3 h-3 animate-spin" /> Cek Server...
                  </span>
                )}
                {isServerOnline && (
                  <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-mono text-emerald-300 inline-flex items-center gap-1.5">
                    <Wifi className="w-3 h-3" /> {connectivity.latencyMs} ms · {connectivity.onlineRidersCount} live
                  </span>
                )}
                {isOffline && (
                  <span className="px-2.5 py-1 rounded-full bg-rose-500/15 border border-rose-500/30 text-[10px] font-mono uppercase tracking-wider text-rose-300 inline-flex items-center gap-1">
                    <WifiOff className="w-3 h-3" /> Offline
                  </span>
                )}
              </div>

              <div>
                <h2 className="text-xl font-bold text-[#f4f4f2]">Mode Online (Login)</h2>
                <p className="text-xs text-[#8c919a] mt-1 leading-relaxed">
                  Gowes bersama pesepeda lain secara real-time, ikut peloton RoboPacer, Group Ride, dan sinkronisasi data ke server pribadi.
                </p>
              </div>

              <ul className="space-y-2 text-xs text-[#c7cbd1]">
                <li className="flex items-center gap-2">
                  <Users className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  7 Tier Peloton (1.0 – 4.0 W/kg, min. 8 bot + rider asli)
                </li>
                <li className="flex items-center gap-2">
                  <Wind className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  Fisika Drafting Peloton (potongan angin s.d. 45%) &amp; Headwind/Tailwind
                </li>
                <li className="flex items-center gap-2">
                  <Globe className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  Group Ride (kode 6 huruf), Cloud Sync &amp; Leaderboard KOM
                </li>
              </ul>
            </div>

            <div className="space-y-2">
              {isServerOnline && savedAuthMeta?.refreshToken ? (
                <>
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => void quickResumeOnline(profile)}
                    className="w-full py-3 rounded-xl bg-[#f05423] hover:bg-[#ff6434] disabled:opacity-60 text-[#f4f4f2] font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {authBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                    Lanjutkan sebagai {savedAuthMeta.displayName}
                  </button>
                  <button
                    type="button"
                    onClick={() => void logoutToGate()}
                    className="w-full py-1.5 text-[11px] text-[#8c919a] hover:text-[#f4f4f2] cursor-pointer"
                  >
                    Ganti akun / Logout
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={!isServerOnline || isChecking}
                  onClick={() => void openOnlineEntry()}
                  className={`w-full py-3 rounded-xl font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors ${
                    isServerOnline
                      ? 'bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] cursor-pointer'
                      : 'bg-[#1a1d22] border border-white/10 text-[#6c727c] cursor-not-allowed'
                  }`}
                >
                  {isChecking && <Loader2 className="w-4 h-4 animate-spin" />}
                  {isOffline
                    ? 'Online Tidak Tersedia (Offline)'
                    : isChecking
                      ? 'Memeriksa Koneksi...'
                      : 'Login / Daftar Mode Online'}
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-center gap-3 text-[11px] font-mono text-[#6c727c]">
          <span>Kamu selalu bisa berpindah mode dari sidebar selama tidak sedang merekam sesi.</span>
          {isServerOnline && (
            <button
              type="button"
              onClick={() => void recheckConnectivity()}
              className="text-[#8c919a] hover:text-[#f4f4f2] inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" /> Ping
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
