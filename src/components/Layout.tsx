import type { ReactNode } from 'react';
import {
  Activity,
  Bluetooth,
  CalendarRange,
  Dumbbell,
  Gauge,
  History,
  Mountain,
  User,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useAppStore, type AppTab } from '../store/useAppStore';
import { ElectronBlePickerModal } from './ElectronBlePickerModal';

const NAV_ITEMS: Array<{ id: AppTab; label: string; icon: typeof Gauge }> = [
  { id: 'ride', label: 'Cockpit', icon: Gauge },
  { id: 'plans', label: 'Plans', icon: CalendarRange },
  { id: 'workouts', label: 'Workouts', icon: Dumbbell },
  { id: 'routes', label: 'SIM Routes', icon: Mountain },
  { id: 'sensors', label: 'Sensors', icon: Bluetooth },
  { id: 'history', label: 'History', icon: History },
  { id: 'profile', label: 'Profile', icon: User },
];

export function Layout({ children }: { children: ReactNode }) {
  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const isOnline = useAppStore((s) => s.isOnline);
  const devices = useAppStore((s) => s.devices);
  const rideStatus = useAppStore((s) => s.rideStatus);
  const lastCommandLabel = useAppStore((s) => s.lastCommandLabel);
  const toast = useAppStore((s) => s.toast);
  const clearToast = useAppStore((s) => s.clearToast);

  const connectedCount = devices.filter((d) => d.connected).length;

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 flex flex-col md:flex-row">
      {/* Desktop Left Sidebar */}
      <aside className="hidden md:flex md:w-60 md:flex-col md:fixed md:inset-y-0 bg-[#0d1424] border-r border-slate-800/80 z-30">
        <div className="px-5 py-5 flex items-center gap-3 border-b border-slate-800/80">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-400 to-blue-600 flex items-center justify-center shadow-lg shadow-cyan-500/20">
            <Activity className="w-5 h-5 text-slate-950 stroke-[2.5]" />
          </div>
          <div>
            <div className="font-bold tracking-tight text-white text-base leading-tight">
              TrainingBike
            </div>
            <div className="text-[11px] text-cyan-400 font-medium">Offline Cycling Studio</div>
          </div>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all cursor-pointer ${
                  active
                    ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 shadow-sm'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60 border border-transparent'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="w-4 h-4" />
                  {item.label}
                </span>
                {item.id === 'sensors' && connectedCount > 0 && (
                  <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                    {connectedCount}
                  </span>
                )}
                {item.id === 'ride' && rideStatus !== 'idle' && (
                  <span
                    className={`w-2 h-2 rounded-full ${
                      rideStatus === 'running' ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800/80 space-y-2.5 text-xs">
          <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-900/90 border border-slate-800">
            <span className="flex items-center gap-2 text-slate-300">
              <Bluetooth className={`w-3.5 h-3.5 ${connectedCount > 0 ? 'text-cyan-400' : 'text-slate-500'}`} />
              BLE Sensors
            </span>
            <span className={connectedCount > 0 ? 'text-emerald-400 font-semibold' : 'text-slate-500'}>
              {connectedCount > 0 ? `${connectedCount} Active` : 'None'}
            </span>
          </div>

          <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-900/90 border border-slate-800">
            <span className="flex items-center gap-2 text-slate-300">
              {isOnline ? (
                <Wifi className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-amber-400" />
              )}
              Storage Mode
            </span>
            <span className={isOnline ? 'text-slate-300' : 'text-amber-300 font-semibold'}>
              {isOnline ? 'Offline-Ready' : 'Offline Mode'}
            </span>
          </div>

          {lastCommandLabel !== 'Idle' && (
            <div className="px-3 py-1.5 rounded-lg bg-cyan-950/40 border border-cyan-800/40 text-cyan-300 font-mono text-[11px] truncate">
              FTMS → {lastCommandLabel}
            </div>
          )}
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="md:hidden sticky top-0 z-30 flex items-center justify-between px-4 py-3 bg-[#0d1424]/95 backdrop-blur border-b border-slate-800/80">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-cyan-400 to-blue-600 flex items-center justify-center">
            <Activity className="w-4 h-4 text-slate-950 stroke-[2.5]" />
          </div>
          <span className="font-bold text-white tracking-tight">TrainingBike</span>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <button
            onClick={() => setActiveTab('sensors')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border ${
              connectedCount > 0
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                : 'bg-slate-800 border-slate-700 text-slate-400'
            }`}
          >
            <Bluetooth className="w-3.5 h-3.5" />
            <span>{connectedCount}</span>
          </button>
          <span
            className={`flex items-center gap-1 px-2.5 py-1 rounded-full border ${
              isOnline
                ? 'bg-slate-800/80 border-slate-700 text-slate-300'
                : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
            }`}
          >
            {isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            {isOnline ? 'Local' : 'Offline'}
          </span>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 md:pl-60 pb-20 md:pb-6">
        <div className="max-w-7xl mx-auto px-3.5 sm:px-6 py-4 sm:py-6">{children}</div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-[#0d1424]/95 backdrop-blur border-t border-slate-800/90 px-1 py-1.5 flex justify-around">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center gap-0.5 px-2 py-1 rounded-lg text-[10px] font-medium transition-colors ${
                active ? 'text-cyan-400' : 'text-slate-400'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span>{item.label}</span>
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
            className={`cursor-pointer px-4 py-3 rounded-xl border shadow-xl text-sm font-medium backdrop-blur-md ${
              toast.type === 'success'
                ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-200'
                : toast.type === 'error'
                  ? 'bg-rose-950/90 border-rose-500/40 text-rose-200'
                  : 'bg-slate-900/95 border-slate-700 text-slate-200'
            }`}
          >
            {toast.message}
          </div>
        </div>
      )}
    </div>
  );
}
