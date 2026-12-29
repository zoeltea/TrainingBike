import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Flag,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trophy,
  Users,
  Wind,
} from 'lucide-react';
import { resolvePowerSensorSource, useAppStore } from '../store/useAppStore';
import { useOnlineStore } from '../store/useOnlineStore';
import { WIND_PRESETS, type WindPreset } from '../core/aerodynamics';
import { formatDuration } from '../core/analytics';
import { RouteMapView } from '../components/RouteMapView';
import { ElevationChart } from '../components/ElevationChart';

export function OnlineHubPage() {
  const profile = useAppStore((s) => s.profile);
  const routes = useAppStore((s) => s.routes);
  const devices = useAppStore((s) => s.devices);
  const assignments = useAppStore((s) => s.assignments);
  const launchOnlineRide = useAppStore((s) => s.launchOnlineRide);
  const registerEphemeralRoute = useAppStore((s) => s.registerEphemeralRoute);
  const showToast = useAppStore((s) => s.showToast);

  const sessionMode = useOnlineStore((s) => s.sessionMode);
  const pelotons = useOnlineStore((s) => s.pelotons);
  const publicGroups = useOnlineStore((s) => s.publicGroups);
  const activeGroup = useOnlineStore((s) => s.activeGroup);
  const groupCountdownSec = useOnlineStore((s) => s.groupCountdownSec);
  const segments = useOnlineStore((s) => s.segments);
  const activeLeaderboardSegId = useOnlineStore((s) => s.activeLeaderboardSegId);
  const leaderboardEntries = useOnlineStore((s) => s.leaderboardEntries);
  const leaderboardVerifiedOnly = useOnlineStore((s) => s.leaderboardVerifiedOnly);
  const wind = useOnlineStore((s) => s.wind);
  const offlineWindPreset = useOnlineStore((s) => s.offlineWindPreset);
  const offlineWindSpeedKmh = useOnlineStore((s) => s.offlineWindSpeedKmh);
  const offlineWindFromDeg = useOnlineStore((s) => s.offlineWindFromDeg);
  const user = useOnlineStore((s) => s.user);
  const wsState = useOnlineStore((s) => s.wsState);

  const refreshPelotons = useOnlineStore((s) => s.refreshPelotons);
  const joinPelotonRoom = useOnlineStore((s) => s.joinPelotonRoom);
  const refreshPublicGroups = useOnlineStore((s) => s.refreshPublicGroups);
  const createNewGroup = useOnlineStore((s) => s.createNewGroup);
  const joinGroupByCode = useOnlineStore((s) => s.joinGroupByCode);
  const toggleGroupReady = useOnlineStore((s) => s.toggleGroupReady);
  const startActiveGroup = useOnlineStore((s) => s.startActiveGroup);
  const leaveActiveGroup = useOnlineStore((s) => s.leaveActiveGroup);
  const refreshSegments = useOnlineStore((s) => s.refreshSegments);
  const loadLeaderboard = useOnlineStore((s) => s.loadLeaderboard);
  const setOfflineWind = useOnlineStore((s) => s.setOfflineWind);

  const [subTab, setSubTab] = useState<'peloton' | 'groups' | 'kom' | 'wind'>('peloton');
  const [groupTitle, setGroupTitle] = useState('Gowes Bareng Bandung');
  const [groupRouteId, setGroupRouteId] = useState(routes[0]?.id ?? 'preset-rshs-lembang');
  const [groupVis, setGroupVis] = useState<'private' | 'public'>('public');
  const [keepTogether, setKeepTogether] = useState(true);
  const [groupWindKmh, setGroupWindKmh] = useState(12);
  const [joinCodeInput, setJoinCodeInput] = useState('');

  const sensorSource = resolvePowerSensorSource(devices, assignments);

  useEffect(() => {
    if (sessionMode === 'online') {
      void refreshPelotons();
      void refreshPublicGroups();
      void refreshSegments();
    }
  }, [sessionMode, refreshPelotons, refreshPublicGroups, refreshSegments]);

  const handleJoinPeloton = async (tierId: string) => {
    if (sessionMode !== 'online') {
      showToast('Masuk Mode Online terlebih dahulu untuk bergabung ke peloton live.', 'info');
      return;
    }
    const res = await joinPelotonRoom(tierId, profile, sensorSource);
    if (!res) {
      showToast('Gagal terhubung ke room peloton.', 'error');
      return;
    }
    launchOnlineRide({
      routeId: res.routeId,
      startDistanceM: res.spawnDistM,
      initialSpeedKmh: res.matchSpeedKmh,
      speedMatchAssistSec: 5,
      autoStart: true,
    });
    showToast(
      `Teleport ke Peloton di km ${(res.spawnDistM / 1000).toFixed(2)} (${res.matchSpeedKmh.toFixed(1)} km/h + 5d speed assist)!`,
      'success',
    );
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    const route = routes.find((r) => r.id === groupRouteId) ?? routes[0];
    if (!route) return;
    try {
      const g = await createNewGroup(
        {
          title: groupTitle,
          route,
          visibility: groupVis,
          keepTogether,
          windSpeedKmh: groupWindKmh,
          windFromDeg: 45,
        },
        profile,
        sensorSource,
      );
      if (g) {
        if (g.routeSnapshot?.points?.length) registerEphemeralRoute(g.routeSnapshot);
        showToast(`Group Ride dibuat! Kode Room: ${g.roomCode}`, 'success');
        void refreshPublicGroups();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal membuat Group Ride.', 'error');
    }
  };

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCodeInput.trim()) return;
    try {
      const g = await joinGroupByCode(joinCodeInput, profile, sensorSource);
      if (g) {
        if (g.routeSnapshot?.points?.length) registerEphemeralRoute(g.routeSnapshot);
        showToast(`Berhasil gabung ke "${g.title}" (${g.roomCode})!`, 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Kode room tidak ditemukan.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold uppercase tracking-wide text-[#f4f4f2]">
            Peloton, Group Ride &amp; KOM
          </h1>
          <p className="text-xs text-[#8c919a] mt-0.5">
            {sessionMode === 'online'
              ? `Terhubung sebagai ${user?.displayName ?? 'Rider'} · Status WS: ${wsState}`
              : 'Mode Offline aktif — pengaturan Angin Lokal tetap dapat digunakan di tab Fisika Angin.'}
          </p>
        </div>

        <div className="inline-flex rounded-xl bg-[#131518] p-1 border border-white/10 text-xs font-medium flex-wrap">
          {(
            [
              { id: 'peloton', label: '7 Tier Peloton', icon: Users },
              { id: 'groups', label: 'Group Ride', icon: Flag },
              { id: 'kom', label: 'KOM Leaderboard', icon: Trophy },
              { id: 'wind', label: 'Angin & Draft', icon: Wind },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setSubTab(t.id)}
                className={`px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 cursor-pointer ${
                  subTab === t.id ? 'bg-[#f05423] text-[#f4f4f2]' : 'text-[#8c919a] hover:text-[#f4f4f2]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" /> {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Sub-tab: 7 Tier RoboPacer Pelotons */}
      {subTab === 'peloton' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-[#8c919a]">
              Setiap peloton selalu memiliki <span className="text-[#f4f4f2] font-semibold">minimal 8 bot permanen</span> (1 RoboPacer Leader + 7 Pengiring). Rider online yang masuk langsung ditambahkan (<span className="font-mono text-[#f4f4f2]">8 + N rider</span>).
            </p>
            <button
              onClick={() => void refreshPelotons()}
              className="px-3 py-1.5 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/10 text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </button>
          </div>

          {pelotons.length === 0 ? (
            <div className="p-6 rounded-xl bg-[#131518] border border-white/10 text-center text-xs text-[#8c919a]">
              {sessionMode === 'online'
                ? 'Memuat daftar 7 tier peloton dari server...'
                : 'Peloton Online hanya tersedia saat kamu masuk dalam Mode Online.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {pelotons.map((p) => (
                <div
                  key={p.tierId}
                  className="p-4 rounded-xl bg-[#131518] border border-white/10 flex flex-col justify-between gap-4 hover:border-white/25 transition-colors"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="px-2.5 py-1 rounded-full text-[11px] font-mono font-bold"
                        style={{
                          backgroundColor: `${p.beaconColor}25`,
                          color: p.beaconColor,
                          border: `1px solid ${p.beaconColor}66`,
                        }}
                      >
                        {p.targetWkg.toFixed(1)} W/kg
                      </span>
                      <span className="text-[11px] font-mono text-[#8c919a]">
                        {p.currentSpeedKmh.toFixed(1)} km/h
                      </span>
                    </div>
                    <div>
                      <h3 className="font-semibold text-[#f4f4f2] text-base">{p.name}</h3>
                      <div className="text-[11px] text-[#8c919a]">{p.zoneLabel} · {p.routeName}</div>
                    </div>
                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/[0.06] font-mono text-xs">
                      <div>
                        <div className="text-[10px] text-[#6c727c]">BOT</div>
                        <div className="text-[#f4f4f2] font-bold">{p.botCount}</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-[#6c727c]">LIVE</div>
                        <div className="text-emerald-400 font-bold">+{p.humanCount}</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-[#6c727c]">TOTAL</div>
                        <div className="text-[#f05423] font-bold">{p.totalPackCount}</div>
                      </div>
                    </div>
                    <div className="text-[10px] font-mono text-[#8c919a] flex items-center gap-1.5">
                      <Wind className="w-3 h-3 text-sky-400" />
                      Angin: {p.wind.gustKmh.toFixed(1)} km/h ({Math.round(p.wind.fromDeg)}°)
                    </div>
                  </div>
                  <button
                    onClick={() => void handleJoinPeloton(p.tierId)}
                    className="w-full py-2.5 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" /> Gabung Peloton ({p.totalPackCount} rider)
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Sub-tab: Group Ride Rooms */}
      {subTab === 'groups' && (
        <div className="space-y-4">
          {activeGroup ? (
            <div className="p-5 rounded-xl bg-[#131518] border border-sky-500/40 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[10px] font-mono uppercase tracking-wider text-sky-300">
                    Lobby Group Ride · Kode Room: <span className="text-base font-bold text-[#f4f4f2] ml-1">{activeGroup.roomCode}</span>
                  </div>
                  <h2 className="text-lg font-bold text-[#f4f4f2] mt-0.5">{activeGroup.title}</h2>
                  <p className="text-xs text-[#8c919a]">
                    Rute: {activeGroup.routeSnapshot?.name || activeGroup.routeId} · Angin {activeGroup.windSpeedKmh} km/h
                    {activeGroup.keepTogether ? ' · Keep Together ON' : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={toggleGroupReady}
                    className={`px-3 py-2 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                      activeGroup.members.find((m) => m.userId === user?.id)?.isReady
                        ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                        : 'bg-[#1f2329] border-white/15 text-[#c7cbd1]'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {activeGroup.members.find((m) => m.userId === user?.id)?.isReady ? 'Siap ✓' : 'Tandai Siap'}
                  </button>
                  {activeGroup.hostUserId === user?.id && (
                    <button
                      onClick={() => void startActiveGroup()}
                      className="px-4 py-2 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] text-xs font-semibold cursor-pointer"
                    >
                      Mulai Countdown 5d
                    </button>
                  )}
                  <button
                    onClick={() => {
                      const snap = activeGroup.routeSnapshot?.points?.length ? activeGroup.routeSnapshot : undefined;
                      launchOnlineRide({ route: snap, routeId: activeGroup.routeId, autoStart: false });
                    }}
                    className="px-4 py-2 rounded-lg bg-[#1f2329] border border-white/15 text-[#f4f4f2] text-xs font-medium cursor-pointer"
                  >
                    Masuk 3D Cockpit
                  </button>
                  <button
                    onClick={leaveActiveGroup}
                    className="px-3 py-2 rounded-lg bg-rose-500/15 text-rose-300 text-xs cursor-pointer"
                  >
                    Keluar
                  </button>
                </div>
              </div>
              {groupCountdownSec !== null && (
                <div className="p-4 rounded-xl bg-[#f05423]/20 border border-[#f05423] text-center font-display text-4xl font-bold">
                  START DALAM {groupCountdownSec}...
                </div>
              )}
              {activeGroup.routeSnapshot?.points?.length ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <RouteMapView route={activeGroup.routeSnapshot} height={170} compact isOnline />
                  <ElevationChart route={activeGroup.routeSnapshot} height={170} compact />
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {activeGroup.members.map((m) => (
                  <span
                    key={m.userId}
                    className={`px-3 py-1 rounded-full bg-[#0c0d0f] border text-xs inline-flex items-center gap-2 ${
                      m.isReady ? 'border-emerald-400/50 text-emerald-200' : 'border-white/10 text-[#c7cbd1]'
                    }`}
                  >
                    <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: m.jerseyColor }} />
                    {m.displayName} {m.isReady ? '✓' : ''}
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <form
                onSubmit={(e) => void handleCreateGroup(e)}
                className="p-5 rounded-xl bg-[#131518] border border-white/10 space-y-3 text-xs"
              >
                <h2 className="font-semibold text-[#f4f4f2] text-sm inline-flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-[#f05423]" /> Buat Group Ride Baru
                </h2>
                <input
                  value={groupTitle}
                  onChange={(e) => setGroupTitle(e.target.value)}
                  placeholder="Nama Sesi Gowes Bareng"
                  className="w-full px-3 py-2 rounded-lg bg-[#0c0d0f] border border-white/10 text-[#f4f4f2]"
                />
                <select
                  value={groupRouteId}
                  onChange={(e) => setGroupRouteId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0c0d0f] border border-white/10 text-[#f4f4f2]"
                >
                  {routes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({(r.totalDistanceM / 1000).toFixed(1)} km)
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={groupVis}
                    onChange={(e) => setGroupVis(e.target.value as 'private' | 'public')}
                    className="px-3 py-2 rounded-lg bg-[#0c0d0f] border border-white/10 text-[#f4f4f2]"
                  >
                    <option value="public">Publik</option>
                    <option value="private">Private (Kode 6 Huruf)</option>
                  </select>
                  <input
                    type="number"
                    min={0}
                    max={40}
                    value={groupWindKmh}
                    onChange={(e) => setGroupWindKmh(Number(e.target.value))}
                    className="px-3 py-2 rounded-lg bg-[#0c0d0f] border border-white/10 text-[#f4f4f2]"
                    title="Kecepatan angin sesi (km/h)"
                  />
                </div>
                <label className="flex items-center gap-2 text-[#c7cbd1]">
                  <input
                    type="checkbox"
                    checked={keepTogether}
                    onChange={(e) => setKeepTogether(e.target.checked)}
                  />
                  Keep Everyone Together (rubber-banding halus peloton)
                </label>
                <button
                  type="submit"
                  disabled={sessionMode !== 'online'}
                  className="w-full py-2.5 rounded-lg bg-[#f05423] hover:bg-[#ff6434] disabled:opacity-40 text-[#f4f4f2] font-semibold cursor-pointer"
                >
                  Buat Room &amp; Dapatkan Kode
                </button>
              </form>

              <div className="p-5 rounded-xl bg-[#131518] border border-white/10 space-y-4 text-xs">
                <form onSubmit={(e) => void handleJoinByCode(e)} className="space-y-2">
                  <h2 className="font-semibold text-[#f4f4f2] text-sm">Gabung via Kode 6 Karakter</h2>
                  <div className="flex gap-2">
                    <input
                      value={joinCodeInput}
                      onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                      maxLength={6}
                      placeholder="BDG482"
                      className="flex-1 px-3 py-2 rounded-lg bg-[#0c0d0f] border border-white/10 text-[#f4f4f2] font-mono uppercase tracking-widest"
                    />
                    <button
                      type="submit"
                      disabled={sessionMode !== 'online'}
                      className="px-4 py-2 rounded-lg bg-[#f05423] disabled:opacity-40 text-[#f4f4f2] font-semibold cursor-pointer"
                    >
                      Gabung
                    </button>
                  </div>
                </form>

                <div className="pt-3 border-t border-white/[0.08] space-y-2">
                  <div className="flex items-center justify-between text-[#8c919a]">
                    <span>Group Ride Publik Aktif</span>
                    <button onClick={() => void refreshPublicGroups()} className="hover:text-[#f4f4f2] cursor-pointer">
                      Refresh
                    </button>
                  </div>
                  {publicGroups.length === 0 ? (
                    <div className="text-[#6c727c]">Belum ada Group Ride publik aktif.</div>
                  ) : (
                    publicGroups.map((g) => (
                      <div key={g.id} className="p-2.5 rounded-lg bg-[#0c0d0f] border border-white/10 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-[#f4f4f2]">{g.title}</div>
                          <div className="text-[10px] text-[#8c919a] font-mono">
                            {g.roomCode} · {g.members.length} rider · Angin {g.windSpeedKmh} km/h
                          </div>
                        </div>
                        <button
                          onClick={async () => {
                            const joined = await joinGroupByCode(g.roomCode, profile, sensorSource);
                            if (joined?.routeSnapshot?.points?.length) registerEphemeralRoute(joined.routeSnapshot);
                          }}
                          className="px-3 py-1.5 rounded bg-[#1f2329] hover:bg-[#2a2f38] text-[#f4f4f2] cursor-pointer"
                        >
                          Gabung
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Sub-tab: KOM Leaderboard */}
      {subTab === 'kom' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
          <div className="space-y-2">
            {segments.map((seg) => (
              <button
                key={seg.id}
                onClick={() => void loadLeaderboard(seg.id, leaderboardVerifiedOnly)}
                className={`w-full text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                  activeLeaderboardSegId === seg.id
                    ? 'bg-[#1a1d22] border-[#f05423]'
                    : 'bg-[#131518] border-white/10 hover:border-white/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#f4f4f2]">{seg.name}</span>
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 font-mono text-[10px]">
                    {seg.category}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-[#8c919a] mt-1">
                  {(seg.distanceM / 1000).toFixed(2)} km · +{seg.elevationGainM}m · Avg {seg.avgGradePct}%
                </div>
              </button>
            ))}
          </div>

          <div className="lg:col-span-2 p-5 rounded-xl bg-[#131518] border border-white/10 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-[#f4f4f2] text-sm inline-flex items-center gap-1.5">
                <Trophy className="w-4 h-4 text-amber-400" /> Peringkat KOM/QOM
              </h2>
              <button
                onClick={() =>
                  activeLeaderboardSegId &&
                  void loadLeaderboard(activeLeaderboardSegId, !leaderboardVerifiedOnly)
                }
                className={`px-2.5 py-1 rounded-lg border font-mono text-[10px] inline-flex items-center gap-1 cursor-pointer ${
                  leaderboardVerifiedOnly
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-[#1a1d22] border-white/10 text-[#c7cbd1]'
                }`}
              >
                <ShieldCheck className="w-3 h-3" />
                {leaderboardVerifiedOnly ? 'Verified Hardware Only' : 'All incl. Simulator'}
              </button>
            </div>

            {leaderboardEntries.length === 0 ? (
              <div className="py-10 text-center text-[#8c919a]">
                Belum ada catatan waktu resmi pada segmen ini. Jadilah pemegang KOM pertama!
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {leaderboardEntries.map((e) => (
                  <div key={e.id} className="py-2.5 flex items-center justify-between gap-3 font-mono">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-6 text-center font-bold text-[#f05423]">#{e.rank}</span>
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: e.jerseyColor || '#06b6d4' }} />
                      <span className="text-[#f4f4f2] font-sans font-medium truncate">
                        {e.displayName || 'Rider'}
                      </span>
                      {e.sensorSource === 'virtual_simulator' && (
                        <span className="px-1.5 py-0.5 rounded bg-white/10 text-[9px] text-[#8c919a]">SIM</span>
                      )}
                    </div>
                    <div className="flex items-center gap-4 tabular-nums">
                      <span className="text-[#8c919a]">{e.avgWkg.toFixed(2)} W/kg</span>
                      <span className="text-[#f4f4f2] font-bold">{formatDuration(e.elapsedSec)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sub-tab: Wind & Drafting Physics Settings */}
      {subTab === 'wind' && (
        <div className="p-5 rounded-xl bg-[#131518] border border-white/10 space-y-4 text-xs">
          <div>
            <h2 className="font-semibold text-[#f4f4f2] text-sm inline-flex items-center gap-2">
              <Wind className="w-4 h-4 text-sky-400" /> Pengaturan Fisika Angin (Headwind / Tailwind / Crosswind)
            </h2>
            <p className="text-[#8c919a] mt-1">
              Saat Online, kecepatan &amp; arah angin dikendalikan sinkron oleh server per rute/peloton. Saat Offline, kamu dapat mengatur preset atau angin custom di bawah ini:
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {WIND_PRESETS.map((wp) => (
              <button
                key={wp.id}
                onClick={() => setOfflineWind(wp.id as WindPreset, wp.speedKmh, offlineWindFromDeg)}
                className={`px-3 py-2 rounded-lg border cursor-pointer ${
                  offlineWindPreset === wp.id
                    ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                    : 'bg-[#0c0d0f] border-white/10 text-[#c7cbd1]'
                }`}
              >
                {wp.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <label className="space-y-1">
              <div className="flex justify-between text-[#8c919a]">
                <span>Kecepatan Angin Custom</span>
                <span className="font-mono text-[#f4f4f2]">{offlineWindSpeedKmh} km/h</span>
              </div>
              <input
                type="range"
                min={0}
                max={40}
                step={1}
                value={offlineWindSpeedKmh}
                onChange={(e) => setOfflineWind('custom', Number(e.target.value), offlineWindFromDeg)}
                className="w-full accent-sky-400"
              />
            </label>
            <label className="space-y-1">
              <div className="flex justify-between text-[#8c919a]">
                <span>Arah Asal Angin (Kompas)</span>
                <span className="font-mono text-[#f4f4f2]">{offlineWindFromDeg}°</span>
              </div>
              <input
                type="range"
                min={0}
                max={355}
                step={5}
                value={offlineWindFromDeg}
                onChange={(e) => setOfflineWind('custom', offlineWindSpeedKmh, Number(e.target.value))}
                className="w-full accent-sky-400"
              />
            </label>
          </div>
          <div className="p-3 rounded-lg bg-[#0c0d0f] border border-white/[0.08] font-mono text-[11px] text-[#c7cbd1]">
            Aktif saat ini: <span className="text-sky-300">{wind.gustKmh.toFixed(1)} km/h</span> dari{' '}
            <span className="text-[#f4f4f2]">{Math.round(wind.fromDeg)}°</span> · Potongan Drafting di peloton padat hingga{' '}
            <span className="text-emerald-400">45%</span> (posisi paling depan: <span className="text-[#f05423]">0% — membelah angin</span>).
          </div>
        </div>
      )}
    </div>
  );
}
