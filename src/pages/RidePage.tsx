import { useMemo, useState } from 'react';
import {
  Bluetooth,
  Box,
  Compass,
  Cpu,
  Globe,
  LayoutGrid,
  Minus,
  Mountain,
  Pause,
  Play,
  Plus,
  RotateCcw,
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
import { getGradientTheme } from '../core/world3d/gradientTheme';
import { getUpcomingFreeRideJunction } from '../core/routes/openMapGraph';
import { WorkoutChart } from '../components/WorkoutChart';
import { ElevationChart } from '../components/ElevationChart';
import { RouteMapView } from '../components/RouteMapView';
import { LiveTelemetryChart } from '../components/LiveTelemetryChart';
import { ImmersiveCockpit3D } from '../components/ImmersiveCockpit3D';
import { OpenMapModal } from '../components/OpenMapModal';
import type { PowerSmoothing, RideMode } from '../types/cycling';

export function RidePage() {
  const profile = useAppStore((s) => s.profile);
  const workouts = useAppStore((s) => s.workouts);
  const routes = useAppStore((s) => s.routes);
  const devices = useAppStore((s) => s.devices);
  const isOnline = useAppStore((s) => s.isOnline);
  const rideMode = useAppStore((s) => s.rideMode);
  const rideStatus = useAppStore((s) => s.rideStatus);
  const cockpitView = useAppStore((s) => s.cockpitView);
  const cameraMode = useAppStore((s) => s.cameraMode);
  const selectedWorkoutId = useAppStore((s) => s.selectedWorkoutId);
  const selectedRouteId = useAppStore((s) => s.selectedRouteId);
  const freeRideRoute = useAppStore((s) => s.freeRideRoute);
  const freeRideMeta = useAppStore((s) => s.freeRideMeta);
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
  const setCockpitView = useAppStore((s) => s.setCockpitView);
  const setCameraMode = useAppStore((s) => s.setCameraMode);
  const setSelectedWorkoutId = useAppStore((s) => s.setSelectedWorkoutId);
  const setSelectedRouteId = useAppStore((s) => s.setSelectedRouteId);
  const startFreeRideFromNode = useAppStore((s) => s.startFreeRideFromNode);
  const chooseFreeRideJunction = useAppStore((s) => s.chooseFreeRideJunction);
  const triggerUTurn = useAppStore((s) => s.triggerUTurn);
  const rerouteOnlinePin = useAppStore((s) => s.rerouteOnlinePin);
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

  const [openMapVisible, setOpenMapVisible] = useState(false);

  const activeWorkout = workouts.find((w) => w.id === selectedWorkoutId) ?? workouts[0];
  const simRoute = routes.find((r) => r.id === selectedRouteId) ?? routes[0];
  const activeRoute = rideMode === 'freeride' && freeRideRoute ? freeRideRoute : simRoute;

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

  const routeState = useMemo(
    () => (activeRoute ? getRouteStateAtDistance(activeRoute, telemetry.distanceM) : null),
    [activeRoute, telemetry.distanceM],
  );

  const upcomingJunction = useMemo(() => {
    if (rideMode !== 'freeride' || !freeRideMeta) return null;
    return getUpcomingFreeRideJunction(
      freeRideMeta,
      telemetry.distanceM,
      routeState?.headingDeg ?? 0,
    );
  }, [rideMode, freeRideMeta, telemetry.distanceM, routeState?.headingDeg]);

  const junctionChoices = upcomingJunction?.choices ?? [];
  const remainingToJunctionM = upcomingJunction?.remainingM ?? null;
  const upcomingJunctionName = upcomingJunction?.nodeName ?? null;

  const gradeTheme = getGradientTheme(routeState?.gradePct ?? telemetry.gradePct);

  return (
    <div className="space-y-4">
      {/* Architectural Top Command Bar */}
      <div className="p-3 rounded-xl bg-[#131518] border border-white/[0.08] flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {/* Ride Mode Segmented Control */}
          <div className="grid grid-cols-2 sm:inline-flex w-full sm:w-auto rounded-lg bg-[#0c0d0f] p-0.5 border border-white/[0.07]">
            {(
              [
                { id: 'sim', label: 'SIM Route', icon: Mountain },
                { id: 'freeride', label: 'Free Ride', icon: Compass },
                { id: 'erg', label: 'ERG Workout', icon: Zap },
                { id: 'resistance', label: 'Resistance', icon: Sliders },
              ] as Array<{ id: RideMode; label: string; icon: typeof Zap }>
            ).map((m) => {
              const Icon = m.icon;
              const active = rideMode === m.id;
              return (
                <button
                  key={m.id}
                  onClick={() => setRideMode(m.id)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center justify-center sm:justify-start gap-1.5 transition-colors cursor-pointer ${
                    active ? 'bg-[#1f2329] text-[#f4f4f2]' : 'text-[#8c919a] hover:text-[#f4f4f2]'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#f05423]' : ''}`} />
                  {m.label}
                </button>
              );
            })}
          </div>

          {/* 3D World vs Classic View */}
          <div className="inline-flex rounded-lg bg-[#0c0d0f] p-0.5 border border-white/[0.07] text-xs">
            <button
              onClick={() => setCockpitView('3d')}
              className={`px-2.5 py-1.5 rounded-md font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                cockpitView === '3d' ? 'bg-[#1f2329] text-[#f4f4f2]' : 'text-[#8c919a] hover:text-[#f4f4f2]'
              }`}
            >
              <Box className={`w-3.5 h-3.5 ${cockpitView === '3d' ? 'text-[#f05423]' : ''}`} /> 3D World
            </button>
            <button
              onClick={() => setCockpitView('classic')}
              className={`px-2.5 py-1.5 rounded-md font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                cockpitView === 'classic' ? 'bg-[#1f2329] text-[#f4f4f2]' : 'text-[#8c919a] hover:text-[#f4f4f2]'
              }`}
            >
              <LayoutGrid className={`w-3.5 h-3.5 ${cockpitView === 'classic' ? 'text-[#f05423]' : ''}`} /> Classic
            </button>
          </div>

          {/* Context Picker */}
          {rideMode === 'erg' && activeWorkout && (
            <select
              value={activeWorkout.id}
              onChange={(e) => setSelectedWorkoutId(e.target.value)}
              className="px-3 py-1.5 rounded-lg bg-[#1a1d22] border border-white/10 text-xs text-[#f4f4f2] w-full sm:w-auto sm:max-w-[220px] focus:outline-none focus:border-[#f05423]"
            >
              {workouts.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.isPreset ? '' : '★ '}
                  {w.name}
                </option>
              ))}
            </select>
          )}

          {rideMode === 'sim' && simRoute && (
            <select
              value={simRoute.id}
              onChange={(e) => setSelectedRouteId(e.target.value)}
              className="px-3 py-1.5 rounded-lg bg-[#1a1d22] border border-white/10 text-xs text-[#f4f4f2] w-full sm:w-auto sm:max-w-[235px] focus:outline-none focus:border-[#f05423]"
            >
              {routes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({(r.totalDistanceM / 1000).toFixed(1)} km)
                </option>
              ))}
            </select>
          )}

          {rideMode === 'freeride' && (
            <button
              onClick={() => setOpenMapVisible(true)}
              className="px-3 py-1.5 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/10 text-xs font-medium text-[#f4f4f2] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5 text-[#f05423]" /> Buka Open Map
            </button>
          )}
        </div>

        {/* Session Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => void updateProfile({ audioCuesEnabled: !profile.audioCuesEnabled })}
            className="p-2 rounded-lg bg-[#1a1d22] border border-white/[0.08] text-[#c7cbd1] hover:text-[#f4f4f2] cursor-pointer"
            title={profile.audioCuesEnabled ? 'Audio Cue Aktif' : 'Audio Cue Nonaktif'}
          >
            {profile.audioCuesEnabled ? (
              <Volume2 className="w-4 h-4" />
            ) : (
              <VolumeX className="w-4 h-4 text-[#6c727c]" />
            )}
          </button>

          {rideStatus === 'idle' && (
            <button
              onClick={startRide}
              className="px-4 py-2 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] font-semibold text-xs whitespace-nowrap shrink-0 inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" /> Mulai Latihan
            </button>
          )}

          {rideStatus === 'running' && (
            <>
              <button
                onClick={pauseRide}
                className="px-3.5 py-2 rounded-lg bg-[#1f2329] hover:bg-[#292e36] border border-white/10 text-[#f4f4f2] font-semibold text-xs whitespace-nowrap shrink-0 inline-flex items-center gap-2 cursor-pointer"
              >
                <Pause className="w-3.5 h-3.5 fill-current" /> Pause
              </button>
              <button
                onClick={() => void finishAndSaveRide()}
                className="px-3.5 py-2 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] font-semibold text-xs whitespace-nowrap shrink-0 inline-flex items-center gap-2 cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" /> Selesai &amp; Simpan
              </button>
            </>
          )}

          {rideStatus === 'paused' && (
            <>
              <button
                onClick={resumeRide}
                className="px-3.5 py-2 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] font-semibold text-xs whitespace-nowrap shrink-0 inline-flex items-center gap-2 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" /> Lanjutkan
              </button>
              <button
                onClick={() => void finishAndSaveRide()}
                className="px-3.5 py-2 rounded-lg bg-[#1f2329] hover:bg-[#292e36] border border-white/10 text-[#f4f4f2] font-semibold text-xs whitespace-nowrap shrink-0 inline-flex items-center gap-2 cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" /> Simpan
              </button>
              <button
                onClick={discardRide}
                className="p-2 rounded-lg bg-[#1a1d22] border border-rose-500/30 text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                title="Batalkan & Buang Sesi"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Sensor Connection Notice (Clean Hairline Banner) */}
      {!hasConnectedDevice && (
        <div className="px-4 py-2.5 rounded-xl bg-[#131518] border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 text-[#c7cbd1]">
            <Bluetooth className="w-4 h-4 text-[#f05423] shrink-0" />
            <span>
              Belum ada Smart Trainer atau sensor BLE terhubung. Hubungkan Bluetooth atau aktifkan Virtual Simulator untuk uji coba 3D offline.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => void connectSimulator()}
              className="px-3 py-1.5 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Cpu className="w-3.5 h-3.5" /> Aktifkan Simulator
            </button>
            <button
              onClick={() => setActiveTab('sensors')}
              className="px-3 py-1.5 rounded-lg bg-[#1f2329] hover:bg-[#292e36] border border-white/10 text-[#f4f4f2] font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              Pair BLE
            </button>
          </div>
        </div>
      )}

      {/* === IMMERSIVE 3D WORLD VIEW === */}
      {cockpitView === '3d' && (!activeRoute || !routeState) && (
        <div className="p-10 rounded-xl bg-[#131518] border border-dashed border-white/15 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-[#1a1d22] border border-white/10 flex items-center justify-center mx-auto">
            <Mountain className="w-6 h-6 text-[#f05423]" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="text-base font-semibold text-[#f4f4f2]">Belum Ada Rute SIM Terpilih</h3>
            <p className="text-xs text-[#8c919a]">
              Daftar Simulasi Rute saat ini masih kosong. Buat rute baru di tab Simulasi Rute, atau langsung gowes dengan Free Ride Open Map.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              onClick={() => setActiveTab('routes')}
              className="px-4 py-2 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Mountain className="w-3.5 h-3.5" /> Buka Simulasi Rute
            </button>
            <button
              onClick={() => {
                setRideMode('freeride');
                setOpenMapVisible(true);
              }}
              className="px-3.5 py-2 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/10 text-[#f4f4f2] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5 text-[#f05423]" /> Buka Free Ride Open Map
            </button>
          </div>
        </div>
      )}

      {cockpitView === '3d' && activeRoute && routeState && (
        <ImmersiveCockpit3D
          profile={profile}
          rideMode={rideMode}
          rideStatus={rideStatus}
          activeRoute={activeRoute}
          routeState={routeState}
          activeWorkout={activeWorkout}
          workoutSnap={workoutSnap}
          workoutElapsedSec={workoutElapsedSec}
          intensityBiasPct={intensityBiasPct}
          telemetry={telemetry}
          recordedPoints={recordedPoints}
          powerSmoothing={powerSmoothing}
          isOnline={isOnline}
          cameraMode={cameraMode}
          junctionChoices={junctionChoices}
          remainingToJunctionM={remainingToJunctionM}
          junctionName={upcomingJunctionName}
          onChangeCamera={setCameraMode}
          onChangeTimeOfDay={(worldTimeOfDay) => void updateProfile({ worldTimeOfDay })}
          onChangeQuality={(graphicsQuality) => void updateProfile({ graphicsQuality })}
          onChangeBotDensity={(botDensity) => void updateProfile({ botDensity })}
          onChangeSmoothing={setPowerSmoothing}
          onAdjustBias={adjustIntensityBias}
          onSkipBlock={skipWorkoutBlock}
          onOpenMap={() => setOpenMapVisible(true)}
          onUTurn={triggerUTurn}
          onChooseJunction={(toId) =>
            chooseFreeRideJunction(toId, upcomingJunction?.nodeId, upcomingJunction?.distanceM)
          }
          onStartRide={startRide}
          onPauseRide={pauseRide}
          onResumeRide={resumeRide}
          onFinishRide={() => void finishAndSaveRide()}
        />
      )}

      {/* === CLASSIC TELEMETRY VIEW === */}
      {cockpitView === 'classic' && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            {/* Primary Power Instrument */}
            <div className="col-span-2 rounded-xl bg-[#131518] border border-white/[0.08] overflow-hidden">
              <div className="h-[3px]" style={{ backgroundColor: powerZone.color }} />
              <div className="p-4">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#8c919a]">
                    Power · <span style={{ color: powerZone.color }}>{powerZone.shortName}</span>
                  </span>
                  <div className="inline-flex rounded bg-[#0c0d0f] p-0.5 border border-white/[0.06] font-mono text-[10px]">
                    {(['1s', '3s', '10s'] as PowerSmoothing[]).map((sm) => (
                      <button
                        key={sm}
                        onClick={() => setPowerSmoothing(sm)}
                        className={`px-1.5 py-0.5 rounded-sm cursor-pointer ${
                          powerSmoothing === sm
                            ? 'bg-[#262a31] text-[#f4f4f2]'
                            : 'text-[#6c727c] hover:text-[#c7cbd1]'
                        }`}
                      >
                        {sm}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mt-2.5 flex items-baseline justify-between gap-2">
                  <div>
                    <span className="font-display text-5xl sm:text-6xl font-bold text-[#f4f4f2] tabular-nums leading-none">
                      {displayedPower}
                    </span>
                    <span className="text-xs font-mono text-[#8c919a] ml-1.5">W</span>
                  </div>
                  <div className="text-right font-mono">
                    <div className="text-sm text-[#f4f4f2] tabular-nums">{wPerKg} W/kg</div>
                    {rideMode === 'erg' && workoutSnap && !workoutSnap.isFreeRide && (
                      <div className="text-xs text-amber-400 tabular-nums mt-0.5">
                        TGT {workoutSnap.targetPowerW} W
                      </div>
                    )}
                    {rideMode === 'resistance' && (
                      <div className="text-xs text-[#f05423] tabular-nums mt-0.5">
                        RES {manualResistancePct}%
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="p-3.5 sm:p-4 rounded-xl bg-[#131518] border border-white/[0.08] flex flex-col justify-between min-w-0">
              <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#8c919a]">Cadence</div>
              <div className="mt-2">
                <span className="font-display text-4xl sm:text-5xl font-bold text-[#f4f4f2] tabular-nums leading-none">
                  {telemetry.cadenceRpm}
                </span>
                <span className="text-xs font-mono text-[#8c919a] ml-1">RPM</span>
              </div>
              <div className="text-[11px] font-mono text-[#6c727c] mt-1 truncate">
                {workoutSnap?.currentSegment?.cadenceTarget
                  ? `TGT ${workoutSnap.currentSegment.cadenceTarget} RPM`
                  : 'Live RPM'}
              </div>
            </div>

            <div className="p-3.5 sm:p-4 rounded-xl bg-[#131518] border border-white/[0.08] flex flex-col justify-between min-w-0">
              <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#8c919a] flex items-center justify-between gap-1">
                <span className="truncate">Heart Rate</span>
                {telemetry.heartRateBpm > 0 && (
                  <span style={{ color: hrZone.color }}>{hrZone.shortName}</span>
                )}
              </div>
              <div className="mt-2">
                <span className="font-display text-4xl sm:text-5xl font-bold text-[#f4f4f2] tabular-nums leading-none">
                  {telemetry.heartRateBpm > 0 ? telemetry.heartRateBpm : '—'}
                </span>
                <span className="text-xs font-mono text-[#8c919a] ml-1">BPM</span>
              </div>
              <div className="text-[11px] font-mono text-[#6c727c] mt-1 truncate">
                {telemetry.heartRateBpm > 0 ? hrZone.name : 'No HRM'}
              </div>
            </div>

            <div className="p-3.5 sm:p-4 rounded-xl bg-[#131518] border border-white/[0.08] flex flex-col justify-between min-w-0">
              <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#8c919a]">Speed</div>
              <div className="mt-2">
                <span className="font-display text-4xl sm:text-5xl font-bold text-[#f4f4f2] tabular-nums leading-none">
                  {telemetry.speedKmh.toFixed(1)}
                </span>
                <span className="text-xs font-mono text-[#8c919a] ml-1">km/h</span>
              </div>
              <div className="text-xs font-mono text-[#c7cbd1] tabular-nums mt-1">
                {(telemetry.distanceM / 1000).toFixed(2)} km
              </div>
            </div>

            <div className="rounded-xl bg-[#131518] border border-white/[0.08] overflow-hidden flex flex-col justify-between min-w-0">
              <div
                className="h-[3px]"
                style={{
                  backgroundColor:
                    rideMode === 'sim' || rideMode === 'freeride' ? gradeTheme.hex : 'rgba(255,255,255,0.08)',
                }}
              />
              <div className="p-3.5 sm:p-4 flex-1 flex flex-col justify-between">
                <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#8c919a] flex items-center justify-between gap-1">
                  <span>Elapsed</span>
                  {(rideMode === 'sim' || rideMode === 'freeride') && (
                    <span className="tabular-nums font-semibold" style={{ color: gradeTheme.hex }}>
                      {telemetry.gradePct >= 0 ? '+' : ''}
                      {telemetry.gradePct.toFixed(1)}%
                    </span>
                  )}
                </div>
                <div className="mt-2 font-display text-3xl sm:text-4xl font-bold text-[#f4f4f2] tabular-nums leading-none">
                  {formatDuration(telemetry.elapsedSec)}
                </div>
                <div className="text-[11px] font-mono text-[#8c919a] tabular-nums mt-1 truncate">
                  {rideMode === 'sim' || rideMode === 'freeride'
                    ? `${Math.round(telemetry.elevationM)}m · +${Math.round(telemetry.elevationGainM)}m`
                    : workoutSnap
                      ? `Sisa ${formatDuration(workoutSnap.remainingTotalSec)}`
                      : 'Manual'}
                </div>
              </div>
            </div>
          </div>

          {rideMode === 'erg' && activeWorkout && workoutSnap && (
            <div className="p-4 rounded-xl bg-[#131518] border border-white/[0.08] space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#f05423]">
                    {workoutSnap.completed
                      ? 'Workout Selesai'
                      : workoutSnap.isFreeRide
                        ? 'Free Ride'
                        : 'ERG Active'}
                  </div>
                  <div className="text-base font-semibold text-[#f4f4f2] mt-0.5">
                    {workoutSnap.currentSegment?.label ?? activeWorkout.name}
                  </div>
                  {workoutSnap.currentSegment?.cueText && (
                    <p className="text-xs text-[#8c919a] mt-0.5">{workoutSnap.currentSegment.cueText}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  {workoutSnap.currentSegment && (
                    <div className="text-right pr-3 border-r border-white/[0.08]">
                      <div className="text-[10px] font-mono uppercase tracking-wider text-[#8c919a]">
                        Sisa Blok
                      </div>
                      <div className="font-display text-2xl font-bold text-[#f4f4f2] tabular-nums leading-none">
                        {formatDuration(workoutSnap.segmentRemainingSec)}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center gap-1 bg-[#0c0d0f] border border-white/[0.08] rounded-lg p-1 font-mono text-xs">
                    <button onClick={() => adjustIntensityBias(-5)} className="px-2 py-1 rounded hover:bg-white/5 text-[#c7cbd1] cursor-pointer">-5%</button>
                    <button onClick={() => adjustIntensityBias(-1)} className="p-1.5 rounded hover:bg-white/5 text-[#c7cbd1] cursor-pointer"><Minus className="w-3.5 h-3.5" /></button>
                    <span className="px-2 font-semibold text-[#f05423] tabular-nums min-w-[48px] text-center">{intensityBiasPct}%</span>
                    <button onClick={() => adjustIntensityBias(1)} className="p-1.5 rounded hover:bg-white/5 text-[#c7cbd1] cursor-pointer"><Plus className="w-3.5 h-3.5" /></button>
                    <button onClick={() => adjustIntensityBias(5)} className="px-2 py-1 rounded hover:bg-white/5 text-[#c7cbd1] cursor-pointer">+5%</button>
                  </div>

                  <div className="flex items-center gap-1">
                    <button onClick={() => skipWorkoutBlock(-1)} className="p-2 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/[0.08] text-[#c7cbd1] cursor-pointer"><SkipBack className="w-4 h-4" /></button>
                    <button onClick={() => skipWorkoutBlock(1)} className="p-2 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/[0.08] text-[#c7cbd1] cursor-pointer"><SkipForward className="w-4 h-4" /></button>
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
            </div>
          )}

          {(rideMode === 'sim' || rideMode === 'freeride') && activeRoute && routeState && (
            <div className="p-4 rounded-xl bg-[#131518] border border-white/[0.08] space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#8c919a]">
                    {rideMode === 'freeride' ? 'Free Ride Open Map' : 'SIM Route'} ·{' '}
                    <span style={{ color: gradeTheme.hex }}>
                      {routeState.gradePct >= 0 ? '+' : ''}
                      {routeState.gradePct.toFixed(1)}% {gradeTheme.label}
                    </span>
                  </div>
                  <div className="text-base font-semibold text-[#f4f4f2] mt-0.5">{activeRoute.name}</div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={triggerUTurn}
                    className="px-3 py-1.5 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/[0.08] text-xs font-medium text-[#f4f4f2] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> U-Turn
                  </button>
                  <button
                    onClick={() => setOpenMapVisible(true)}
                    className="px-3 py-1.5 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/[0.08] text-xs font-medium text-[#f4f4f2] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Globe className="w-3.5 h-3.5 text-[#f05423]" /> Open Map
                  </button>
                </div>
              </div>

              <RouteMapView
                route={activeRoute}
                currentDistanceM={telemetry.distanceM}
                height={320}
                isOnline={isOnline}
              />
              <ElevationChart route={activeRoute} currentDistanceM={telemetry.distanceM} height={148} />
            </div>
          )}
        </>
      )}

      {/* Trainer Difficulty (SIM/FreeRide) */}
      {(rideMode === 'sim' || rideMode === 'freeride') && (
        <div className="px-4 py-3 rounded-xl bg-[#131518] border border-white/[0.08] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="text-[#8c919a]">
            Rute Aktif · <span className="text-[#f4f4f2] font-medium">{activeRoute?.name}</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-[#8c919a] font-mono">
              Trainer Difficulty{' '}
              <span className="text-[#f4f4f2] tabular-nums">{profile.trainerDifficulty}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={profile.trainerDifficulty}
              onChange={(e) => void updateProfile({ trainerDifficulty: Number(e.target.value) })}
              className="w-32"
            />
          </div>
        </div>
      )}

      {/* Manual Resistance Control */}
      {rideMode === 'resistance' && (
        <div className="p-4 rounded-xl bg-[#131518] border border-white/[0.08] space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-semibold text-[#f4f4f2] text-sm">Manual Resistance</h2>
              <p className="text-xs text-[#8c919a]">Atur beban resistansi trainer secara langsung (0%–100%).</p>
            </div>
            <div className="font-display text-3xl font-bold text-[#f05423] tabular-nums">
              {manualResistancePct}%
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button onClick={() => setManualResistancePct(manualResistancePct - 5)} className="px-3 py-1.5 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/[0.08] text-[#f4f4f2] font-mono text-xs cursor-pointer">-5%</button>
            <input type="range" min={0} max={100} value={manualResistancePct} onChange={(e) => setManualResistancePct(Number(e.target.value))} className="flex-1" />
            <button onClick={() => setManualResistancePct(manualResistancePct + 5)} className="px-3 py-1.5 rounded-lg bg-[#1a1d22] hover:bg-[#23272f] border border-white/[0.08] text-[#f4f4f2] font-mono text-xs cursor-pointer">+5%</button>
          </div>
        </div>
      )}

      {/* Virtual Simulator Live Controls */}
      {hasSimulator && (
        <div className="px-4 py-3 rounded-xl bg-[#131518] border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-[#f4f4f2] font-medium">
            <Cpu className="w-4 h-4 text-[#f05423]" />
            Virtual Trainer Simulator
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-5 font-mono w-full sm:w-auto">
            <div className="flex items-center gap-2.5">
              <span className="text-[#8c919a] whitespace-nowrap">
                Effort <span className="text-[#f4f4f2] tabular-nums">{simEffortW} W</span>
              </span>
              <input
                type="range"
                min={0}
                max={450}
                step={5}
                value={simEffortW}
                onChange={(e) => setSimulatorEffort(Number(e.target.value), simCadenceRpm)}
                className="flex-1 sm:flex-none sm:w-32"
              />
            </div>
            <div className="flex items-center gap-2.5">
              <span className="text-[#8c919a] whitespace-nowrap">
                Cadence <span className="text-[#f4f4f2] tabular-nums">{simCadenceRpm} RPM</span>
              </span>
              <input
                type="range"
                min={0}
                max={125}
                step={1}
                value={simCadenceRpm}
                onChange={(e) => setSimulatorEffort(simEffortW, Number(e.target.value))}
                className="flex-1 sm:flex-none sm:w-28"
              />
            </div>
          </div>
        </div>
      )}

      {/* Rolling Live Telemetry Stream */}
      <div className="p-4 rounded-xl bg-[#131518] border border-white/[0.08]">
        <LiveTelemetryChart points={recordedPoints} windowSec={180} height={132} />
      </div>

      {/* Interactive Open Map Modal */}
      <OpenMapModal
        open={openMapVisible}
        onClose={() => setOpenMapVisible(false)}
        isOnline={isOnline}
        activeRoute={activeRoute}
        currentDistanceM={telemetry.distanceM}
        onSelectOfflineHub={(startId, destId) => startFreeRideFromNode(startId, destId)}
        onClickOnlineDestination={(lat, lon, label) => rerouteOnlinePin(lat, lon, label)}
      />
    </div>
  );
}
