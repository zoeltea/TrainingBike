import type { ReactNode } from 'react';
import {
  Bike, Bluetooth,
  CalendarRange,
  Dumbbell,
  Gauge,
  Globe,
  History,
  Mountain,
  User,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useAppStore, type AppTab } from '../store/useAppStore';
import { useOnlineStore } from '../store/useOnlineStore';
import { ElectronBlePickerModal } from './ElectronBlePickerModal';

const NAV_ITEMS: Array<{ id: AppTab; label: string; mobileLabel: string; icon: typeof Gauge }> = [
  { id: 'ride', label: 'Cockpit', mobileLabel: 'Ride', icon: Gauge },
  { id: 'online', label: 'Peloton / Online', mobileLabel: 'Live', icon: Globe },
  { id: 'plans', label: 'Plans', mobileLabel: 'Plans', icon: CalendarRange },
  { id: 'workouts', label: 'Workouts', mobileLabel: 'Workout', icon: Dumbbell },
  { id: 'routes', label: 'SIM Routes', mobileLabel: 'Routes', icon: Mountain },
  { id: 'sensors', label: 'Sensors', mobileLabel: 'BLE', icon: Bluetooth },
  { id: 'history', label: 'History', mobileLabel: 'History', icon: History },
  { id: 'garage', label: 'Garage', mobileLabel: 'Garage', icon: Bike },
  { id: 'profile', label: 'Profile', mobileLabel: 'Profile', icon: User },
];

function BrandMark() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="2" y="2" width="20" height="20" rx="3" stroke="#f4f4f2" strokeWidth="1.5" strokeOpacity="0.22" />
      <path d="M5.5 16.5L10.5 7.5L14 13.5L16.5 9.5L18.5 16.5" stroke="#f05423" strokeWidth="2.2" strokeLinecap="square" strokeLinejoin="miter" />
    </svg>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const isOnline = useAppStore((s) => s.isOnline);
  const devices = useAppStore((s) => s.devices);
  const rideStatus = useAppStore((s) => s.rideStatus);
  const lastCommandLabel = useAppStore((s) => s.lastCommandLabel);
  const toast = useAppStore((s) => s.toast);
  const clearToast = useAppStore((s) => s.clearToast);
  const showToast = useAppStore((s) => s.showToast);

  const sessionMode = useOnlineStore((s) => s.sessionMode);
  const onlineUser = useOnlineStore((s) => s.user);
  const wsState = useOnlineStore((s) => s.wsState);
  const backToGate = useOnlineStore((s) => s.backToGate);

  const handleSwitchMode = () => {
    if (rideStatus !== 'idle') {
      showToast('Selesaikan atau hentikan sesi bersepeda sebelum berpindah mode.', 'info');
      return;
    }
    backToGate();
  };

  const connectedCount = devices.filter((d) => d.connected).length;

  return (
    <div className="min-h-screen bg-[#0c0d0f] text-[#f4f4f2] flex flex-col md:flex-row">
      {/* Desktop Left Navigation Rail */}
      <aside className="hidden md:flex md:w-56 md:flex-col md:fixed md:inset-y-0 bg-[#111316] border-r border-white/[0.07] z-30">
        <div className="px-5 py-5 flex items-center gap-3 border-b border-white/[0.07]">
          <BrandMark />
          <div className="min-w-0">
            <div className="font-display font-bold uppercase tracking-[0.06em] text-[#f4f4f2] text-lg leading-none">
              TrainingBike
            </div>
            <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-[#8c919a] mt-1">
              Indoor Studio
            </div>
          </div>
        </div>

        <nav className="flex-1 px-2.5 py-4 space-y-0.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`relative w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-[13px] font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#1b1e23] text-[#f4f4f2]'
                    : 'text-[#8c919a] hover:text-[#f4f4f2] hover:bg-white/[0.03]'
                }`}
              >
                {active && (
                  <span className="absolute left-0 top-2 bottom-2 w-[2.5px] bg-[#f05423] rounded-r" />
                )}
                <span className="flex items-center gap-2.5">
                  <Icon className={`w-4 h-4 ${active ? 'text-[#f05423]' : 'text-[#6c727c]'}`} />
                  {item.label}
                </span>
                {item.id === 'sensors' && connectedCount > 0 && (
                  <span className="font-mono text-[11px] font-medium text-[#f4f4f2] tabular-nums">
                    {connectedCount}
                  </span>
                )}
                {item.id === 'ride' && rideStatus !== 'idle' && (
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#f05423]">
                    {rideStatus === 'running' ? 'REC' : 'HOLD'}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Minimal Unboxed Studio Footer */}
        <div className="px-5 py-4 border-t border-white/[0.07] space-y-2 text-[11px] font-mono">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[#8c919a]">
              <Bluetooth className="w-3.5 h-3.5" />
              BLE
            </span>
            <span className={connectedCount > 0 ? 'text-[#f4f4f2]' : 'text-[#6c727c]'}>
              {connectedCount > 0 ? `${connectedCount} aktif` : 'Standby'}
            </span>
          </div>

          <button
            type="button"
            onClick={handleSwitchMode}
            title={rideStatus !== 'idle' ? 'Terkunci saat sesi aktif' : 'Klik untuk kembali ke pilihan Offline / Online'}
            className="w-full flex items-center justify-between hover:text-[#f4f4f2] transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-1.5 text-[#8c919a]">
              {sessionMode === 'online' ? (
                <Wifi className={`w-3.5 h-3.5 ${wsState === 'reconnecting' ? 'text-amber-400' : 'text-emerald-400'}`} />
              ) : isOnline ? (
                <WifiOff className="w-3.5 h-3.5 text-[#8c919a]" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-amber-400" />
              )}
              Mode
            </span>
            <span className={sessionMode === 'online' ? 'text-emerald-300 truncate max-w-[115px]' : 'text-amber-300'}>
              {sessionMode === 'online' ? onlineUser?.displayName || 'Online' : 'Offline'}
            </span>
          </button>

          {lastCommandLabel !== 'Idle' && (
            <div className="pt-2 border-t border-white/[0.06] text-[10px] text-[#8c919a] truncate">
              <span className="text-[#f05423]">FTMS</span> · {lastCommandLabel}
            </div>
          )}
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="md:hidden sticky top-0 z-30 flex items-center justify-between px-4 py-3 bg-[#111316] border-b border-white/[0.07]">
        <div className="flex items-center gap-2.5">
          <BrandMark />
          <span className="font-display font-bold uppercase tracking-[0.06em] text-[#f4f4f2] text-base">
            TrainingBike
          </span>
        </div>
        <div className="flex items-center gap-3 text-[11px] font-mono text-[#8c919a]">
          <button
            onClick={() => setActiveTab('sensors')}
            className="flex items-center gap-1.5 hover:text-[#f4f4f2] cursor-pointer"
          >
            <Bluetooth className={`w-3.5 h-3.5 ${connectedCount > 0 ? 'text-[#f05423]' : ''}`} />
            <span>{connectedCount}</span>
          </button>
          <span className="text-white/15">·</span>
          <span className={isOnline ? 'text-[#8c919a]' : 'text-amber-400'}>
            {isOnline ? 'Local' : 'Offline'}
          </span>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 md:pl-56 pb-20 md:pb-8 min-w-0">
        <div className="max-w-7xl mx-auto px-3.5 sm:px-6 py-4 sm:py-6 min-w-0">{children}</div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-[#111316] border-t border-white/[0.08] px-1 py-1.5 grid grid-flow-col auto-cols-[minmax(52px,1fr)] overflow-x-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-medium whitespace-nowrap transition-colors ${
                active ? 'text-[#f05423]' : 'text-[#8c919a]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate max-w-full">{item.mobileLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Electron Windows BLE Device Picker Modal */}
      <ElectronBlePickerModal />

      {/* Global Toast */}
      {toast && (
        <div className="fixed top-4 right-4 z-50 max-w-sm">
          <div
            onClick={clearToast}
            className={`cursor-pointer px-4 py-3 rounded-lg border text-xs font-medium shadow-2xl ${
              toast.type === 'success'
                ? 'bg-[#15171b] border-emerald-500/40 text-[#f4f4f2]'
                : toast.type === 'error'
                  ? 'bg-[#15171b] border-rose-500/50 text-rose-200'
                  : 'bg-[#15171b] border-white/15 text-[#f4f4f2]'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  toast.type === 'success'
                    ? 'bg-emerald-400'
                    : toast.type === 'error'
                      ? 'bg-rose-400'
                      : 'bg-[#f05423]'
                }`}
              />
              <span>{toast.message}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
