import { CloudUpload, X } from 'lucide-react';
import { useOnlineStore } from '../store/useOnlineStore';
import { useAppStore } from '../store/useAppStore';

export function LocalMigrationModal() {
  const counts = useOnlineStore((s) => s.pendingMigrationCounts);
  const resolveLocalMigration = useOnlineStore((s) => s.resolveLocalMigration);
  const profile = useAppStore((s) => s.profile);

  if (!counts || counts.total === 0) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="w-full max-w-md p-6 rounded-2xl bg-[#131518] border border-white/15 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#f05423]/15 border border-[#f05423]/40 flex items-center justify-center">
              <CloudUpload className="w-5 h-5 text-[#f05423]" />
            </div>
            <div>
              <h2 className="font-semibold text-[#f4f4f2] text-sm">Impor Data Lokal ke Akun Cloud?</h2>
              <p className="text-[11px] text-[#8c919a]">Ditemukan data offline yang belum ditautkan ke akun ini.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void resolveLocalMigration(false, profile)}
            className="text-[#8c919a] hover:text-[#f4f4f2] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 rounded-xl bg-[#0c0d0f] border border-white/[0.07] grid grid-cols-5 gap-2 text-center font-mono text-xs">
          <div>
            <div className="text-base font-bold text-[#f4f4f2]">{counts.activities}</div>
            <div className="text-[9px] text-[#8c919a]">Aktivitas</div>
          </div>
          <div>
            <div className="text-base font-bold text-[#f4f4f2]">{counts.routes}</div>
            <div className="text-[9px] text-[#8c919a]">Rute</div>
          </div>
          <div>
            <div className="text-base font-bold text-[#f4f4f2]">{counts.locations}</div>
            <div className="text-[9px] text-[#8c919a]">Lokasi</div>
          </div>
          <div>
            <div className="text-base font-bold text-[#f4f4f2]">{counts.workouts}</div>
            <div className="text-[9px] text-[#8c919a]">Workout</div>
          </div>
          <div>
            <div className="text-base font-bold text-[#f4f4f2]">{counts.plans}</div>
            <div className="text-[9px] text-[#8c919a]">Plan</div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void resolveLocalMigration(false, profile)}
            className="flex-1 py-2.5 rounded-xl bg-[#1a1d22] hover:bg-[#23272f] border border-white/10 text-[#c7cbd1] text-xs font-medium cursor-pointer"
          >
            Biarkan Terpisah
          </button>
          <button
            type="button"
            onClick={() => void resolveLocalMigration(true, profile)}
            className="flex-1 py-2.5 rounded-xl bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] text-xs font-semibold cursor-pointer"
          >
            Gabungkan &amp; Sinkronkan
          </button>
        </div>
      </div>
    </div>
  );
}
