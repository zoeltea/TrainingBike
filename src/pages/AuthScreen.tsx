import { useState } from 'react';
import { ArrowLeft, Loader2, LogIn, UserPlus } from 'lucide-react';
import { useOnlineStore } from '../store/useOnlineStore';
import { useAppStore } from '../store/useAppStore';
import { startGoogleOAuthRedirect } from '../core/online/authClient';

export function AuthScreen() {
  const profile = useAppStore((s) => s.profile);
  const connectivity = useOnlineStore((s) => s.connectivity);
  const authBusy = useOnlineStore((s) => s.authBusy);
  const authError = useOnlineStore((s) => s.authError);
  const backToGate = useOnlineStore((s) => s.backToGate);
  const completeAuthSession = useOnlineStore((s) => s.completeAuthSession);
  const loginWithEmail = useOnlineStore((s) => s.loginWithEmail);
  const registerWithEmail = useOnlineStore((s) => s.registerWithEmail);
  const enterOfflineMode = useOnlineStore((s) => s.enterOfflineMode);

  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [googleError, setGoogleError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (tab === 'login') {
      void loginWithEmail(email, password, profile);
    } else {
      void registerWithEmail(email, password, displayName, profile);
    }
  };

  const handleGoogle = async () => {
    setGoogleError(null);
    if (!connectivity.googleOAuthEnabled) {
      setGoogleError(
        'Login Google siap digunakan setelah GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET diisi di server.',
      );
      return;
    }
    try {
      const desktopResp = await startGoogleOAuthRedirect();
      if (desktopResp) {
        await completeAuthSession(desktopResp, profile);
      }
    } catch (err) {
      setGoogleError(err instanceof Error ? err.message : 'Gagal membuka Login Google.');
    }
  };

  return (
    <div className="min-h-screen bg-[#0c0d0f] text-[#f4f4f2] flex items-center justify-center p-4">
      <div className="w-full max-w-md p-6 rounded-2xl bg-[#131518] border border-white/10 space-y-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={backToGate}
            className="text-xs text-[#8c919a] hover:text-[#f4f4f2] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Kembali
          </button>
          <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-400">
            ● Server {connectivity.latencyMs ?? '—'} ms
          </span>
        </div>

        <div>
          <h1 className="font-display text-2xl font-bold uppercase tracking-wide">
            {tab === 'login' ? 'Masuk Mode Online' : 'Daftar Akun Pesepeda'}
          </h1>
          <p className="text-xs text-[#8c919a] mt-1">
            Satu akun untuk sinkronisasi riwayat, 7 tier peloton RoboPacer, Group Ride, dan KOM Leaderboard.
          </p>
        </div>

        {/* Mode tabs */}
        <div className="grid grid-cols-2 rounded-lg bg-[#0c0d0f] p-1 border border-white/[0.08] text-xs font-medium">
          <button
            type="button"
            onClick={() => setTab('login')}
            className={`py-2 rounded-md inline-flex items-center justify-center gap-1.5 cursor-pointer ${
              tab === 'login' ? 'bg-[#1f2329] text-[#f4f4f2]' : 'text-[#8c919a]'
            }`}
          >
            <LogIn className="w-3.5 h-3.5" /> Login
          </button>
          <button
            type="button"
            onClick={() => setTab('register')}
            className={`py-2 rounded-md inline-flex items-center justify-center gap-1.5 cursor-pointer ${
              tab === 'register' ? 'bg-[#1f2329] text-[#f4f4f2]' : 'text-[#8c919a]'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" /> Daftar
          </button>
        </div>

        {/* Google OAuth Button */}
        <button
          type="button"
          onClick={() => void handleGoogle()}
          className={`w-full py-2.5 px-4 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-2.5 transition-colors cursor-pointer ${
            connectivity.googleOAuthEnabled
              ? 'bg-[#f4f4f2] hover:bg-white text-[#111316] border-transparent'
              : 'bg-[#1a1d22] hover:bg-[#23272f] text-[#c7cbd1] border-white/15'
          }`}
        >
          <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#EA4335" d="M12 10.2v3.9h5.4c-.2 1.2-1.5 3.6-5.4 3.6-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.2 14.6 2.2 12 2.2 6.6 2.2 2.2 6.6 2.2 12s4.4 9.8 9.8 9.8c5.7 0 9.4-4 9.4-9.6 0-.6-.1-1.1-.2-1.6H12z" />
          </svg>
          {connectivity.googleOAuthEnabled ? 'Lanjutkan dengan Google' : 'Login dengan Google (Perlu Config OAuth)'}
        </button>

        {googleError && (
          <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200">
            {googleError}
          </div>
        )}

        <div className="relative flex items-center py-0.5">
          <div className="flex-grow border-t border-white/10" />
          <span className="shrink-0 mx-3 text-[10px] font-mono uppercase text-[#6c727c]">atau email</span>
          <div className="flex-grow border-t border-white/10" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          {tab === 'register' && (
            <div>
              <label className="block text-[#8c919a] mb-1">Nama Tampilan Pesepeda</label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="mis. Arya Bandung"
                className="w-full px-3 py-2.5 rounded-lg bg-[#0c0d0f] border border-white/10 text-[#f4f4f2] focus:outline-none focus:border-[#f05423]"
              />
            </div>
          )}
          <div>
            <label className="block text-[#8c919a] mb-1">Email</label>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="nama@email.com"
              className="w-full px-3 py-2.5 rounded-lg bg-[#0c0d0f] border border-white/10 text-[#f4f4f2] focus:outline-none focus:border-[#f05423]"
            />
          </div>
          <div>
            <label className="block text-[#8c919a] mb-1">Password</label>
            <input
              type="password"
              required
              minLength={8}
              autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimal 8 karakter"
              className="w-full px-3 py-2.5 rounded-lg bg-[#0c0d0f] border border-white/10 text-[#f4f4f2] focus:outline-none focus:border-[#f05423]"
            />
          </div>

          {authError && (
            <div role="alert" className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/40 text-rose-200">
              {authError}
            </div>
          )}

          <button
            type="submit"
            disabled={authBusy}
            className="w-full py-2.5 rounded-xl bg-[#f05423] hover:bg-[#ff6434] disabled:opacity-60 text-[#f4f4f2] font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            {authBusy && <Loader2 className="w-4 h-4 animate-spin" />}
            {tab === 'login' ? 'Masuk' : 'Buat Akun & Mulai'}
          </button>
        </form>

        <div className="pt-2 border-t border-white/[0.08] text-center">
          <button
            type="button"
            onClick={enterOfflineMode}
            className="text-[11px] text-[#8c919a] hover:text-[#f4f4f2] cursor-pointer"
          >
            Lanjutkan saja dalam Mode Offline →
          </button>
        </div>
      </div>
    </div>
  );
}
