import {
  Bluetooth,
  Cpu,
  Flame,
  Gauge,
  Heart,
  Minus,
  Mountain,
  Pause,
  Play,
  Plus,
  SkipBack,
  SkipForward,
  Sliders,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { formatDuration } from '../core/analytics';
import { evaluateWorkoutAtTime, flattenWorkoutBlocks } from '../core/workout/engine';
import { getRouteStateAtDistance } from '../core/physics';
import { getHrZoneForBpm, getPowerZoneForWatts } from '../core/zones';
import { WorkoutChart } from '../components/WorkoutChart';
import { ElevationChart } from '../components/ElevationChart';
import { RouteMapView } from '../components/RouteMapView';
import { LiveTelemetryChart } from '../components/LiveTelemetryChart';
import type { PowerSmoothing, RideMode } from '../types/cycling';

export function RidePage() {
  const profile = useAppStore((s) => s.profile);
  const workouts = useAppStore((s) => s.workouts);
  const routes = useAppStore((s) => s.routes);
  const devices = useAppStore((s) => s.devices);
  const isOnline = useAppStore((s) => s.isOnline);
  const rideMode = useAppStore((s) => s.rideMode);
  const rideStatus = useAppStore((s) => s.rideStatus);
  const selectedWorkoutId = useAppStore((s) => s.selectedWorkoutId);
  const selectedRouteId = useAppStore((s) => s.selectedRouteId);
  const intensityBiasPct = useAppStore((s) => s.intensityBiasPct);
  const manualResistancePct = useAppStore((s) => s.manualResistancePct);
  const powerSmoothing = useAppStore((s) => s.powerSmoothing);
  const workoutElapsedSec = useAppStore((s) => s.workoutElapsedSec);
  const telemetry = useAppStore((s) => s.telemetry);
  const recordedPoints = useAppStore((s) => s.recordedPoints);
  const simEffortW = useAppStore((s) => s.simEffortW);
  const simCadenceRpm = useAppStore((s) => s.simCadenceRpm);

  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const setRideMode = useAppStore((s) => s.setRideMode);
  const setSelectedWorkoutId = useAppStore((s) => s.setSelectedWorkoutId);
  const setSelectedRouteId = useAppStore((s) => s.setSelectedRouteId);
  const setPowerSmoothing = useAppStore((s) => s.setPowerSmoothing);
  const adjustIntensityBias = useAppStore((s) => s.adjustIntensityBias);
  const setManualResistancePct = useAppStore((s) => s.setManualResistancePct);
  const skipWorkoutBlock = useAppStore((s) => s.skipWorkoutBlock);
  const startRide = useAppStore((s) => s.startRide);
  const pauseRide = useAppStore((s) => s.pauseRide);
  const resumeRide = useAppStore((s) => s.resumeRide);
  const finishAndSaveRide = useAppStore((s) => s.finishAndSaveRide);
  const discardRide = useAppStore((s) => s.discardRide);
  const connectSimulator = useAppStore((s) => s.connectSimulator);
  const setSimulatorEffort = useAppStore((s) => s.setSimulatorEffort);
  const updateProfile = useAppStore((s) => s.updateProfile);

  const activeWorkout = workouts.find((w) => w.id === selectedWorkoutId) ?? workouts[0];
  const activeRoute = routes.find((r) => r.id === selectedRouteId) ?? routes[0];
  const hasConnectedDevice = devices.some((d) => d.connected);
  const hasSimulator = devices.some((d) => d.transport === 'mock' && d.connected);

  const displayedPower =
    powerSmoothing === '1s'
      ? telemetry.powerInstantW
      : powerSmoothing === '10s'
        ? telemetry.power10sW
        : telemetry.power3sW;

  const powerZone = getPowerZoneForWatts(displayedPower, profile.ftp);
  const hrZone = getHrZoneForBpm(telemetry.heartRateBpm, profile.maxHr);
  const wPerKg = (displayedPower / Math.max(35, profile.weightKg)).toFixed(2);

  const workoutSegments = activeWorkout ? flattenWorkoutBlocks(activeWorkout.blocks) : [];
  const workoutSnap =
    rideMode === 'erg' && activeWorkout
      ? evaluateWorkoutAtTime(workoutSegments, workoutElapsedSec, profile.ftp, intensityBiasPct)
      : null;

  const routeState =
    rideMode === 'sim' && activeRoute
      ? getRouteStateAtDistance(activeRoute, telemetry.distanceM)
      : null;

  return (
    <div className="space-y-4">
      {/* Top Control Bar: Mode Switcher + Target Picker + Session Controls */}
      <div className="p-4 rounded-2xl bg-[#0e1628] border border-slate-800 flex flex-col xl:flex-row xl:items-center justify-between gap-3.5">
        {/* Mode tabs */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-slate-950 p-1 border border-slate-800">
            {(
              [
                { id: 'erg', label: 'ERG Workout', icon: Zap },
                { id: 'sim', label: 'SIM Route', icon: Mountain },
                { id: 'resistance', label: 'Resistance', icon: Sliders },
              ] as Array<{ id: RideMode; label: string; icon: typeof Zap }>
            ).map((m) => {
              const Icon = m.icon;
              const active = rideMode === m.id;
              return (
                <button
                  key={m.id}
                  onClick={() => setRideMode(m.id)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    active
                      ? 'bg-cyan-500 text-slate-950'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {m.label}
                </button>
              );
            })}
          </div>

          {/* Selector for Workout or Route */}
          {rideMode === 'erg' && activeWorkout && (
            <select
              value={activeWorkout.id}
              onChange={(e) => setSelectedWorkoutId(e.target.value)}
              className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white max-w-xs focus:outline-none focus:border-cyan-500"
            >
              {workouts.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.isPreset ? '' : '★ '}
                  {w.name}
                </option>
              ))}
            </select>
          )}

          {rideMode === 'sim' && activeRoute && (
            <select
              value={activeRoute.id}
              onChange={(e) => setSelectedRouteId(e.target.value)}
              className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white max-w-xs focus:outline-none focus:border-cyan-500"
            >
              {routes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({(r.totalDistanceM / 1000).toFixed(1)} km)
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Ride Start / Pause / Finish Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => void updateProfile({ audioCuesEnabled: !profile.audioCuesEnabled })}
            className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-cyan-300 cursor-pointer"
            title={profile.audioCuesEnabled ? 'Audio Cue Aktif' : 'Audio Cue Nonaktif'}
          >
            {profile.audioCuesEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4 text-slate-500" />}
          </button>

          {rideStatus === 'idle' && (
            <button
              onClick={startRide}
              className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-sm inline-flex items-center gap-2 shadow-lg shadow-emerald-500/20 cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" /> Mulai Latihan
            </button>
          )}

          {rideStatus === 'running' && (
            <>
              <button
                onClick={pauseRide}
                className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
              >
                <Pause className="w-4 h-4 fill-current" /> Pause
              </button>
              <button
                onClick={() => void finishAndSaveRide()}
                className="px-4 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" /> Selesai & Simpan
              </button>
            </>
          )}

          {rideStatus === 'paused' && (
            <>
              <button
                onClick={resumeRide}
                className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" /> Lanjutkan
              </button>
              <button
                onClick={() => void finishAndSaveRide()}
                className="px-4 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" /> Simpan
              </button>
              <button
                onClick={discardRide}
                className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 hover:bg-rose-500/25 cursor-pointer"
                title="Batalkan & Buang Sesi"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Quick Sensor Prompt if nothing connected yet */}
      {!hasConnectedDevice && (
        <div className="px-4 py-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 text-amber-200">
            <Bluetooth className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              Belum ada Smart Trainer atau sensor BLE yang terhubung. Hubungkan hardware Bluetooth atau aktifkan Virtual Simulator untuk uji coba offline.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => void connectSimulator()}
              className="px-3 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-slate-950 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Cpu className="w-3.5 h-3.5" /> Aktifkan Simulator
            </button>
            <button
              onClick={() => setActiveTab('sensors')}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-semibold cursor-pointer"
            >
              Pair BLE
            </button>
          </div>
        </div>
      )}

      {/* Primary Telemetry HUD Tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        {/* POWER HERO TILE */}
        <div
          className="col-span-2 p-4 rounded-2xl bg-[#0e1628] border-2 relative overflow-hidden"
          style={{ borderColor: `${powerZone.color}66` }}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5" style={{ color: powerZone.color }} />
              Power
            </span>
            <div className="flex items-center gap-1">
              {(['1s', '3s', '10s'] as PowerSmoothing[]).map((sm) => (
                <button
                  key={sm}
                  onClick={() => setPowerSmoothing(sm)}
                  className={`px-1.5 py-0.5 text-[10px] rounded font-semibold cursor-pointer ${
                    powerSmoothing === sm
                      ? 'bg-slate-700 text-white'
                      : 'text-slate-500 hover:text-slate-300'
                  }`}
                >
                  {sm}
                </button>
              ))}
              <span
                className="ml-1 px-2 py-0.5 text-[10px] font-bold rounded-full text-slate-950"
                style={{ backgroundColor: powerZone.color }}
              >
                {powerZone.shortName}
              </span>
            </div>
          </div>

          <div className="mt-2 flex items-baseline justify-between gap-2">
            <div>
              <span className="text-5xl font-black tracking-tight text-white tabular-nums">
                {displayedPower}
              </span>
              <span className="text-sm font-semibold text-slate-400 ml-1.5">W</span>
            </div>
            <div className="text-right">
              <div className="text-sm font-bold text-slate-200 tabular-nums">{wPerKg} W/kg</div>
              {rideMode === 'erg' && workoutSnap && !workoutSnap.isFreeRide && (
                <div className="text-xs font-semibold text-amber-300 tabular-nums">
                  Target: {workoutSnap.targetPowerW} W
                </div>
              )}
              {rideMode === 'resistance' && (
                <div className="text-xs font-semibold text-cyan-300 tabular-nums">
                  Resistance: {manualResistancePct}%
                </div>
              )}
            </div>
          </div>
        </div>

        {/* CADENCE TILE */}
        <div className="p-4 rounded-2xl bg-[#0e1628] border border-slate-800 flex flex-col justify-between">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Gauge className="w-3.5 h-3.5 text-emerald-400" />
            Cadence
          </div>
          <div className="mt-2">
            <span className="text-4xl font-black text-emerald-300 tabular-nums">
              {telemetry.cadenceRpm}
            </span>
            <span className="text-xs text-slate-400 ml-1">RPM</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {workoutSnap?.currentSegment?.cadenceTarget
              ? `Target ${workoutSnap.currentSegment.cadenceTarget} RPM`
              : 'Live RPM'}
          </div>
        </div>

        {/* HEART RATE TILE */}
        <div className="p-4 rounded-2xl bg-[#0e1628] border border-slate-800 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Heart className="w-3.5 h-3.5 text-rose-400" />
              HR
            </span>
            {telemetry.heartRateBpm > 0 && (
              <span
                className="px-1.5 py-0.5 text-[10px] font-bold rounded text-slate-950"
                style={{ backgroundColor: hrZone.color }}
              >
                {hrZone.shortName}
              </span>
            )}
          </div>
          <div className="mt-2">
            <span className="text-4xl font-black text-rose-300 tabular-nums">
              {telemetry.heartRateBpm > 0 ? telemetry.heartRateBpm : '—'}
            </span>
            <span className="text-xs text-slate-400 ml-1">BPM</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {telemetry.heartRateBpm > 0 ? hrZone.name : 'No HRM'}
          </div>
        </div>

        {/* SPEED & DISTANCE TILE */}
        <div className="p-4 rounded-2xl bg-[#0e1628] border border-slate-800 flex flex-col justify-between">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Speed / Dist
          </div>
          <div className="mt-2">
            <span className="text-3xl font-black text-white tabular-nums">
              {telemetry.speedKmh.toFixed(1)}
            </span>
            <span className="text-xs text-slate-400 ml-1">km/h</span>
          </div>
          <div className="text-xs font-semibold text-cyan-300 tabular-nums mt-1">
            {(telemetry.distanceM / 1000).toFixed(2)} km
          </div>
        </div>

        {/* ELAPSED TIME & GRADE/ELEVATION TILE */}
        <div className="p-4 rounded-2xl bg-[#0e1628] border border-slate-800 flex flex-col justify-between">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center justify-between">
            <span>Elapsed</span>
            {rideMode === 'sim' && (
              <span
                className={`font-bold tabular-nums ${
                  telemetry.gradePct >= 6
                    ? 'text-rose-400'
                    : telemetry.gradePct >= 3
                      ? 'text-amber-300'
                      : telemetry.gradePct < 0
                        ? 'text-sky-400'
                        : 'text-emerald-400'
                }`}
              >
                {telemetry.gradePct >= 0 ? '+' : ''}
                {telemetry.gradePct.toFixed(1)}%
              </span>
            )}
          </div>
          <div className="mt-2 text-3xl font-black text-white tabular-nums">
            {formatDuration(telemetry.elapsedSec)}
          </div>
          <div className="text-[11px] text-slate-400 tabular-nums mt-1">
            {rideMode === 'sim'
              ? `Elev ${Math.round(telemetry.elevationM)}m (+${Math.round(telemetry.elevationGainM)}m)`
              : workoutSnap
                ? `Sisa ${formatDuration(workoutSnap.remainingTotalSec)}`
                : 'Manual Session'}
          </div>
        </div>
      </div>

      {/* Mode-Specific Interactive Section */}
      {rideMode === 'erg' && activeWorkout && workoutSnap && (
        <div className="p-4 rounded-2xl bg-[#0e1628] border border-slate-800 space-y-4">
          {/* Active Segment HUD */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300 text-[11px] font-bold uppercase">
                  {workoutSnap.completed
                    ? 'Workout Selesai'
                    : workoutSnap.isFreeRide
                      ? 'Free Ride'
                      : 'ERG Active'}
                </span>
                <span className="text-sm font-bold text-white">
                  {workoutSnap.currentSegment?.label ?? activeWorkout.name}
                </span>
              </div>
              {workoutSnap.currentSegment?.cueText && (
                <p className="text-xs text-cyan-200/90 mt-1 flex items-center gap-1.5">
                  <Flame className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  {workoutSnap.currentSegment.cueText}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {/* Segment countdown */}
              {workoutSnap.currentSegment && (
                <div className="px-3.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-right">
                  <div className="text-[10px] text-slate-400 uppercase">Sisa Blok</div>
                  <div className="text-lg font-black text-cyan-300 tabular-nums leading-tight">
                    {formatDuration(workoutSnap.segmentRemainingSec)}
                  </div>
                </div>
              )}

              {/* Intensity Bias Controls */}
              <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-xl p-1">
                <button
                  onClick={() => adjustIntensityBias(-5)}
                  className="px-2 py-1 rounded-lg hover:bg-slate-800 text-xs font-bold text-slate-300 cursor-pointer"
                  title="-5% Intensitas"
                >
                  -5%
                </button>
                <button
                  onClick={() => adjustIntensityBias(-1)}
                  className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 cursor-pointer"
                  title="-1% Intensitas"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="px-2 text-xs font-bold text-amber-300 tabular-nums min-w-[48px] text-center">
                  {intensityBiasPct}%
                </span>
                <button
                  onClick={() => adjustIntensityBias(1)}
                  className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 cursor-pointer"
                  title="+1% Intensitas"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => adjustIntensityBias(5)}
                  className="px-2 py-1 rounded-lg hover:bg-slate-800 text-xs font-bold text-slate-300 cursor-pointer"
                  title="+5% Intensitas"
                >
                  +5%
                </button>
              </div>

              {/* Skip Block Controls */}
              <div className="flex items-center gap-1">
                <button
                  onClick={() => skipWorkoutBlock(-1)}
                  className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 cursor-pointer"
                  title="Blok sebelumnya"
                >
                  <SkipBack className="w-4 h-4" />
                </button>
                <button
                  onClick={() => skipWorkoutBlock(1)}
                  className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 cursor-pointer"
                  title="Lewati ke blok berikutnya"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          <WorkoutChart
            blocks={activeWorkout.blocks}
            ftp={profile.ftp}
            elapsedSec={workoutElapsedSec}
            recordedPoints={recordedPoints}
            intensityBiasPct={intensityBiasPct}
            height={175}
          />

          {workoutSnap.nextSegment && (
            <div className="text-xs text-slate-400 flex items-center justify-between">
              <span>
                Berikutnya: <strong className="text-slate-200">{workoutSnap.nextSegment.label}</strong> (
                {formatDuration(workoutSnap.nextSegment.durationSec)})
              </span>
              <span>FTP Referensi: {profile.ftp} W</span>
            </div>
          )}
        </div>
      )}

      {rideMode === 'sim' && activeRoute && routeState && (
        <div className="p-4 rounded-2xl bg-[#0e1628] border border-slate-800 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[11px] font-bold uppercase">
                  SIM Mode
                </span>
                <span className="text-sm font-bold text-white">{activeRoute.name}</span>
                {activeRoute.loopable && (
                  <span className="text-xs text-slate-400">• Lap {routeState.lapNumber}</span>
                )}
              </div>
              <div className="text-xs text-slate-400 mt-1 flex flex-wrap gap-4">
                <span>
                  Progress: <strong className="text-white tabular-nums">{routeState.progressPct.toFixed(1)}%</strong>
                </span>
                <span>
                  Gradien Sekarang:{' '}
                  <strong className="text-amber-300 tabular-nums">
                    {routeState.gradePct >= 0 ? '+' : ''}
                    {routeState.gradePct.toFixed(1)}%
                  </strong>
                </span>
                <span>
                  150m ke Depan:{' '}
                  <strong className="text-cyan-300 tabular-nums">
                    {routeState.upcomingGradePct >= 0 ? '+' : ''}
                    {routeState.upcomingGradePct.toFixed(1)}%
                  </strong>
                </span>
              </div>
            </div>

            {/* Trainer Difficulty Slider */}
            <div className="flex items-center gap-3 bg-slate-900 border border-slate-800 rounded-xl px-3.5 py-2 text-xs">
              <span className="text-slate-400 whitespace-nowrap">
                Trainer Difficulty:{' '}
                <strong className="text-cyan-300 tabular-nums">{profile.trainerDifficulty}%</strong>
              </span>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={profile.trainerDifficulty}
                onChange={(e) => void updateProfile({ trainerDifficulty: Number(e.target.value) })}
                className="w-28 accent-cyan-400"
              />
            </div>
          </div>

          <RouteMapView
            route={activeRoute}
            currentDistanceM={telemetry.distanceM}
            height={320}
            isOnline={isOnline}
          />

          <ElevationChart route={activeRoute} currentDistanceM={telemetry.distanceM} height={160} />
        </div>
      )}

      {rideMode === 'resistance' && (
        <div className="p-5 rounded-2xl bg-[#0e1628] border border-slate-800 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-semibold text-white">Manual Resistance Mode</h2>
              <p className="text-xs text-slate-400">
                Atur beban resistansi trainer secara langsung (0%–100%) tanpa kuncian target watt ERG.
              </p>
            </div>
            <div className="text-3xl font-black text-cyan-300 tabular-nums">{manualResistancePct}%</div>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => setManualResistancePct(manualResistancePct - 5)}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-sm cursor-pointer"
            >
              -5%
            </button>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={manualResistancePct}
              onChange={(e) => setManualResistancePct(Number(e.target.value))}
              className="flex-1 accent-cyan-400 h-2"
            />
            <button
              onClick={() => setManualResistancePct(manualResistancePct + 5)}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-sm cursor-pointer"
            >
              +5%
            </button>
          </div>
        </div>
      )}

      {/* Virtual Simulator Live Controls (shown whenever Virtual Simulator is active) */}
      {hasSimulator && (
        <div className="p-4 rounded-2xl bg-indigo-950/30 border border-indigo-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs">
          <div className="flex items-center gap-2 text-indigo-200 font-semibold">
            <Cpu className="w-4 h-4 text-indigo-400" />
            Virtual Trainer Controls (Offline Testing)
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <div className="flex items-center gap-2.5">
              <span className="text-slate-300">
                SIM Effort: <strong className="text-cyan-300 tabular-nums">{simEffortW} W</strong>
              </span>
              <input
                type="range"
                min={0}
                max={450}
                step={5}
                value={simEffortW}
                onChange={(e) => setSimulatorEffort(Number(e.target.value), simCadenceRpm)}
                className="w-32 accent-indigo-400"
              />
            </div>
            <div className="flex items-center gap-2.5">
              <span className="text-slate-300">
                Cadence: <strong className="text-emerald-300 tabular-nums">{simCadenceRpm} RPM</strong>
              </span>
              <input
                type="range"
                min={0}
                max={125}
                step={1}
                value={simCadenceRpm}
                onChange={(e) => setSimulatorEffort(simEffortW, Number(e.target.value))}
                className="w-28 accent-emerald-400"
              />
            </div>
          </div>
        </div>
      )}

      {/* Rolling Live Telemetry Graph */}
      <div className="p-4 rounded-2xl bg-[#0e1628] border border-slate-800">
        <LiveTelemetryChart points={recordedPoints} windowSec={180} height={140} />
      </div>
    </div>
  );
}
