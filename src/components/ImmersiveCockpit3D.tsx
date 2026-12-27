import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  Flame,
  Gauge,
  Globe,
  Heart,
  Maximize,
  Minimize,
  Minus,
  Moon,
  Plus,
  RotateCcw,
  SkipBack,
  SkipForward,
  Sun,
  Sunrise,
  TrendingUp,
  Zap,
} from 'lucide-react';
import type {
  CameraAngleMode,
  GraphicsQuality,
  LiveTelemetry,
  PowerSmoothing,
  RideMode,
  RiderProfile,
  Route,
  TelemetryPoint,
  Workout,
  WorldTimeOfDay,
} from '../types/cycling';
import type { WorkoutPlaybackSnapshot } from '../core/workout/engine';
import type { RouteState } from '../core/physics';
import type { JunctionChoice } from '../core/routes/openMapGraph';
import { getGradientTheme } from '../core/world3d/gradientTheme';
import { getHrZoneForBpm, getPowerZoneForWatts } from '../core/zones';
import { formatDuration } from '../core/analytics';
import { CyclistScene3D } from './CyclistScene3D';
import { RouteMapView } from './RouteMapView';
import { ElevationChart } from './ElevationChart';
import { WorkoutChart } from './WorkoutChart';

interface ImmersiveCockpit3DProps {
  profile: RiderProfile;
  rideMode: RideMode;
  rideStatus: 'idle' | 'running' | 'paused';
  activeRoute: Route;
  routeState: RouteState;
  activeWorkout?: Workout;
  workoutSnap: WorkoutPlaybackSnapshot | null;
  workoutElapsedSec: number;
  intensityBiasPct: number;
  telemetry: LiveTelemetry;
  recordedPoints: TelemetryPoint[];
  powerSmoothing: PowerSmoothing;
  isOnline: boolean;
  cameraMode: CameraAngleMode;
  junctionChoices: JunctionChoice[];
  remainingToJunctionM: number | null;
  onChangeCamera: (mode: CameraAngleMode) => void;
  onChangeTimeOfDay: (t: WorldTimeOfDay) => void;
  onChangeQuality: (q: GraphicsQuality) => void;
  onChangeSmoothing: (sm: PowerSmoothing) => void;
  onAdjustBias: (delta: number) => void;
  onSkipBlock: (dir: 1 | -1) => void;
  onOpenMap: () => void;
  onUTurn: () => void;
  onChooseJunction: (toNodeId: string) => void;
}

const CAMERA_OPTIONS: Array<{ id: CameraAngleMode; label: string; keyHint: string }> = [
  { id: 'chase', label: 'Chase', keyHint: '1' },
  { id: 'aero', label: 'Aero', keyHint: '2' },
  { id: 'side', label: 'Side', keyHint: '3' },
  { id: 'pov', label: 'POV', keyHint: '4' },
];

export function ImmersiveCockpit3D({
  profile,
  rideMode,
  rideStatus,
  activeRoute,
  routeState,
  activeWorkout,
  workoutSnap,
  workoutElapsedSec,
  intensityBiasPct,
  telemetry,
  recordedPoints,
  powerSmoothing,
  isOnline,
  cameraMode,
  junctionChoices,
  remainingToJunctionM,
  onChangeCamera,
  onChangeTimeOfDay,
  onChangeQuality,
  onChangeSmoothing,
  onAdjustBias,
  onSkipBlock,
  onOpenMap,
  onUTurn,
  onChooseJunction,
}: ImmersiveCockpit3DProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const quality: GraphicsQuality = profile.graphicsQuality ?? 'medium';
  const timeOfDay: WorldTimeOfDay = profile.worldTimeOfDay ?? 'morning';
  const jerseyColor = profile.jerseyColor ?? '#06b6d4';
  const bikeColor = profile.bikeColor ?? '#e2e8f0';

  const displayedPower =
    powerSmoothing === '1s'
      ? telemetry.powerInstantW
      : powerSmoothing === '10s'
        ? telemetry.power10sW
        : telemetry.power3sW;

  const powerZone = getPowerZoneForWatts(displayedPower, profile.ftp);
  const hrZone = getHrZoneForBpm(telemetry.heartRateBpm, profile.maxHr);
  const wPerKg = (displayedPower / Math.max(35, profile.weightKg)).toFixed(2);

  const liveGrade = rideMode === 'resistance' ? 0 : routeState.gradePct;
  const gradeTheme = getGradientTheme(liveGrade);
  const upcomingTheme = getGradientTheme(routeState.upcomingGradePct);
  const showJunctions =
    rideMode === 'freeride' &&
    junctionChoices.length > 0 &&
    (remainingToJunctionM === null || remainingToJunctionM <= 350);

  // Keyboard shortcuts: 1-4 for cameras, ArrowLeft/Up/Right for Free Ride junctions
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.key === '1') onChangeCamera('chase');
      else if (e.key === '2') onChangeCamera('aero');
      else if (e.key === '3') onChangeCamera('side');
      else if (e.key === '4') onChangeCamera('pov');
      else if (showJunctions) {
        if (e.key === 'ArrowLeft') {
          const left = junctionChoices.find((c) => c.turnDirection === 'left') ?? junctionChoices[0];
          if (left) onChooseJunction(left.toNodeId);
        } else if (e.key === 'ArrowUp') {
          const straight = junctionChoices.find((c) => c.turnDirection === 'straight') ?? junctionChoices[0];
          if (straight) onChooseJunction(straight.toNodeId);
        } else if (e.key === 'ArrowRight') {
          const right =
            junctionChoices.find((c) => c.turnDirection === 'right') ??
            junctionChoices[junctionChoices.length - 1];
          if (right) onChooseJunction(right.toNodeId);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onChangeCamera, showJunctions, junctionChoices, onChooseJunction]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    if (!stageRef.current) return;
    if (!document.fullscreenElement) {
      await stageRef.current.requestFullscreen().catch(() => undefined);
    } else {
      await document.exitFullscreen().catch(() => undefined);
    }
  };

  // Visual tilt angle for slope arrow icon (-25deg to +35deg)
  const slopeAngleDeg = Math.max(-25, Math.min(35, -liveGrade * 2.6));

  return (
    <div
      ref={stageRef}
      className={`relative w-full rounded-2xl overflow-hidden border border-slate-800 bg-[#090d16] shadow-2xl ${
        isFullscreen ? 'h-screen rounded-none border-0' : 'h-[560px] lg:h-[620px]'
      }`}
    >
      {/* 60 FPS Three.js 3D Virtual World */}
      <CyclistScene3D
        route={activeRoute}
        distanceM={telemetry.distanceM}
        speedKmh={telemetry.speedKmh}
        cadenceRpm={telemetry.cadenceRpm}
        powerW={displayedPower}
        ftp={profile.ftp}
        gradePct={liveGrade}
        isRunning={rideStatus === 'running'}
        quality={quality}
        timeOfDay={timeOfDay}
        cameraMode={cameraMode}
        jerseyColor={jerseyColor}
        bikeColor={bikeColor}
      />

      {/* TOP-LEFT GLASS TELEMETRY HUD */}
      <div className="absolute top-3 left-3 z-20 w-64 sm:w-72 rounded-2xl bg-slate-950/75 backdrop-blur-md border border-white/10 p-3.5 space-y-2.5 shadow-xl">
        {/* Power Row */}
        <div className="flex items-start justify-between">
          <div>
            <div className="flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5" style={{ color: powerZone.color }} />
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Power
              </span>
              <span
                className="px-1.5 py-0.5 text-[9px] font-black rounded text-slate-950"
                style={{ backgroundColor: powerZone.color }}
              >
                {powerZone.shortName}
              </span>
            </div>
            <div className="flex items-baseline gap-1 mt-0.5">
              <span className="text-4xl font-black text-white tabular-nums leading-none">
                {displayedPower}
              </span>
              <span className="text-xs font-semibold text-slate-400">W</span>
            </div>
          </div>

          <div className="text-right space-y-1">
            <div className="inline-flex rounded bg-slate-900/90 p-0.5 text-[9px]">
              {(['1s', '3s', '10s'] as PowerSmoothing[]).map((sm) => (
                <button
                  key={sm}
                  onClick={() => onChangeSmoothing(sm)}
                  className={`px-1 py-0.5 rounded font-bold cursor-pointer ${
                    powerSmoothing === sm ? 'bg-slate-700 text-white' : 'text-slate-500'
                  }`}
                >
                  {sm}
                </button>
              ))}
            </div>
            <div className="text-xs font-bold text-slate-200 tabular-nums">{wPerKg} W/kg</div>
            {rideMode === 'erg' && workoutSnap && !workoutSnap.isFreeRide && (
              <div className="text-[11px] font-bold text-amber-300 tabular-nums">
                Target {workoutSnap.targetPowerW} W
              </div>
            )}
          </div>
        </div>

        {/* Cadence / HR / Speed Grid */}
        <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/10 text-center">
          <div>
            <div className="text-[9px] text-slate-400 flex items-center justify-center gap-1">
              <Gauge className="w-3 h-3 text-emerald-400" /> RPM
            </div>
            <div className="text-lg font-black text-emerald-300 tabular-nums">
              {telemetry.cadenceRpm}
            </div>
          </div>
          <div>
            <div className="text-[9px] text-slate-400 flex items-center justify-center gap-1">
              <Heart className="w-3 h-3 text-rose-400" /> BPM
            </div>
            <div className="text-lg font-black text-rose-300 tabular-nums flex items-center justify-center gap-1">
              {telemetry.heartRateBpm > 0 ? telemetry.heartRateBpm : '—'}
              {telemetry.heartRateBpm > 0 && (
                <span
                  className="text-[8px] px-1 rounded text-slate-950 font-black"
                  style={{ backgroundColor: hrZone.color }}
                >
                  {hrZone.shortName}
                </span>
              )}
            </div>
          </div>
          <div>
            <div className="text-[9px] text-slate-400">KM/H</div>
            <div className="text-lg font-black text-white tabular-nums">
              {telemetry.speedKmh.toFixed(1)}
            </div>
          </div>
        </div>

        {/* Distance / Elevation / Time Row */}
        <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/10 text-[11px] tabular-nums">
          <div>
            <span className="text-[9px] text-slate-500 block">DIST</span>
            <strong className="text-cyan-300">{(telemetry.distanceM / 1000).toFixed(2)} km</strong>
          </div>
          <div>
            <span className="text-[9px] text-slate-500 block">ELEV</span>
            <strong className="text-emerald-300">
              {Math.round(routeState.elevationM)}m
            </strong>
          </div>
          <div>
            <span className="text-[9px] text-slate-500 block">TIME</span>
            <strong className="text-white">{formatDuration(telemetry.elapsedSec)}</strong>
          </div>
        </div>
      </div>

      {/* TOP-CENTER DYNAMIC 6-LEVEL GRADIENT INDICATOR & WORKOUT CUE */}
      <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-2 pointer-events-none">
        <div
          className={`px-4 py-2 rounded-2xl bg-slate-950/80 backdrop-blur-md border-2 shadow-xl flex items-center gap-3 transition-colors ${
            gradeTheme.pulse ? 'animate-pulse' : ''
          }`}
          style={{ borderColor: gradeTheme.hex }}
        >
          <div
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            style={{ backgroundColor: `${gradeTheme.hex}26`, color: gradeTheme.hex }}
          >
            <TrendingUp
              className="w-5 h-5 transition-transform duration-300"
              style={{ transform: `rotate(${slopeAngleDeg}deg)` }}
            />
          </div>
          <div>
            <div className="flex items-baseline gap-2">
              <span
                className="text-2xl font-black tabular-nums leading-none"
                style={{ color: gradeTheme.hex }}
              >
                {liveGrade >= 0 ? '+' : ''}
                {liveGrade.toFixed(1)}%
              </span>
              <span
                className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded text-slate-950"
                style={{ backgroundColor: gradeTheme.hex }}
              >
                {gradeTheme.label}
              </span>
            </div>
            <div className="text-[10px] text-slate-300 mt-0.5 flex items-center gap-2 tabular-nums">
              <span>
                150m depan:{' '}
                <strong style={{ color: upcomingTheme.hex }}>
                  {routeState.upcomingGradePct >= 0 ? '+' : ''}
                  {routeState.upcomingGradePct.toFixed(1)}%
                </strong>
              </span>
              <span>•</span>
              <span>Gain +{Math.round(telemetry.elevationGainM)}m</span>
            </div>
          </div>
        </div>

        {/* Active ERG Workout HUD Pill */}
        {rideMode === 'erg' && workoutSnap && workoutSnap.currentSegment && (
          <div className="px-3.5 py-1.5 rounded-xl bg-slate-950/80 backdrop-blur border border-cyan-500/35 text-xs flex items-center gap-3 pointer-events-auto shadow-lg">
            <span className="font-bold text-cyan-300">{workoutSnap.currentSegment.label}</span>
            <span className="font-mono font-black text-white tabular-nums">
              {formatDuration(workoutSnap.segmentRemainingSec)}
            </span>
            <div className="flex items-center gap-1 border-l border-slate-700 pl-2">
              <button
                onClick={() => onAdjustBias(-5)}
                className="p-1 rounded hover:bg-slate-800 text-slate-300 cursor-pointer"
                title="-5% Intensitas"
              >
                <Minus className="w-3 h-3" />
              </button>
              <span className="text-[11px] font-bold text-amber-300 tabular-nums">
                {intensityBiasPct}%
              </span>
              <button
                onClick={() => onAdjustBias(5)}
                className="p-1 rounded hover:bg-slate-800 text-slate-300 cursor-pointer"
                title="+5% Intensitas"
              >
                <Plus className="w-3 h-3" />
              </button>
              <button
                onClick={() => onSkipBlock(-1)}
                className="p-1 rounded hover:bg-slate-800 text-slate-300 cursor-pointer"
              >
                <SkipBack className="w-3 h-3" />
              </button>
              <button
                onClick={() => onSkipBlock(1)}
                className="p-1 rounded hover:bg-slate-800 text-slate-300 cursor-pointer"
              >
                <SkipForward className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}

        {rideMode === 'erg' && workoutSnap?.currentSegment?.cueText && (
          <div className="px-3 py-1 rounded-lg bg-slate-950/75 text-[11px] text-amber-200 flex items-center gap-1.5">
            <Flame className="w-3.5 h-3.5 text-amber-400" />
            {workoutSnap.currentSegment.cueText}
          </div>
        )}
      </div>

      {/* TOP-RIGHT PIP MINI-MAP + FREE RIDE OPEN MAP & U-TURN */}
      <div className="hidden md:flex flex-col gap-2 absolute top-3 right-3 z-20 w-64">
        <RouteMapView
          route={activeRoute}
          currentDistanceM={telemetry.distanceM}
          height={165}
          variant="pip"
          isOnline={isOnline}
          onExpandClick={onOpenMap}
        />

        <div className="flex items-center gap-1.5">
          <button
            onClick={onOpenMap}
            className="flex-1 px-2.5 py-1.5 rounded-xl bg-slate-950/85 hover:bg-slate-900 border border-cyan-500/35 text-[11px] font-semibold text-cyan-300 inline-flex items-center justify-center gap-1.5 backdrop-blur cursor-pointer"
          >
            <Globe className="w-3.5 h-3.5" /> Open Map
          </button>
          <button
            onClick={onUTurn}
            className="px-2.5 py-1.5 rounded-xl bg-slate-950/85 hover:bg-slate-900 border border-amber-500/35 text-[11px] font-semibold text-amber-300 inline-flex items-center gap-1 backdrop-blur cursor-pointer"
            title="Putar balik 180° di tempat"
          >
            <RotateCcw className="w-3.5 h-3.5" /> U-Turn
          </button>
        </div>
      </div>

      {/* FREE RIDE TURN-BY-TURN JUNCTION CHOICES OVERLAY */}
      {showJunctions && (
        <div className="absolute bottom-28 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-2">
          <div className="px-3 py-1 rounded-full bg-slate-950/90 border border-cyan-500/40 text-[11px] font-semibold text-cyan-200 shadow-lg">
            Persimpangan Jalan {remainingToJunctionM !== null ? `(${remainingToJunctionM}m lagi)` : ''} — Pilih Arah (← / ↑ / →)
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {junctionChoices.map((ch) => {
              const gTheme = getGradientTheme(ch.avgGradePct);
              const DirIcon =
                ch.turnDirection === 'left'
                  ? ArrowLeft
                  : ch.turnDirection === 'right'
                    ? ArrowRight
                    : ArrowUp;
              return (
                <button
                  key={ch.edgeId}
                  onClick={() => onChooseJunction(ch.toNodeId)}
                  className="px-3.5 py-2 rounded-xl bg-slate-950/90 hover:bg-cyan-500/20 border border-cyan-500/40 text-left backdrop-blur-md shadow-xl transition-transform hover:scale-105 cursor-pointer flex items-center gap-2.5"
                >
                  <div className="w-7 h-7 rounded-lg bg-cyan-500 text-slate-950 flex items-center justify-center shrink-0">
                    <DirIcon className="w-4 h-4 stroke-[2.5]" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-white leading-tight">{ch.toNodeName}</div>
                    <div className="text-[10px] text-slate-300 flex items-center gap-2">
                      <span>{(ch.distanceM / 1000).toFixed(1)} km</span>
                      <span className="font-bold" style={{ color: gTheme.hex }}>
                        avg {ch.avgGradePct >= 0 ? '+' : ''}
                        {ch.avgGradePct}%
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* BOTTOM GLASS CONTROLS + MINI ELEVATION / WORKOUT STRIP */}
      <div className="absolute bottom-3 left-3 right-3 z-20 flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* 4 Camera Angles */}
          <div className="inline-flex items-center gap-1 rounded-xl bg-slate-950/80 backdrop-blur border border-white/10 p-1 text-[11px]">
            <Camera className="w-3.5 h-3.5 text-cyan-400 mx-1.5" />
            {CAMERA_OPTIONS.map((cam) => (
              <button
                key={cam.id}
                onClick={() => onChangeCamera(cam.id)}
                className={`px-2 py-1 rounded-lg font-semibold cursor-pointer ${
                  cameraMode === cam.id ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
                title={`Kamera ${cam.label} (Tombol ${cam.keyHint})`}
              >
                {cam.label}
              </button>
            ))}
          </div>

          {/* Time-of-Day + Graphics Quality + Fullscreen */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex rounded-xl bg-slate-950/80 backdrop-blur border border-white/10 p-1 text-[11px]">
              {(
                [
                  { id: 'morning', icon: Sun, label: 'Pagi' },
                  { id: 'sunset', icon: Sunrise, label: 'Senja' },
                  { id: 'night', icon: Moon, label: 'Malam' },
                ] as Array<{ id: WorldTimeOfDay; icon: typeof Sun; label: string }>
              ).map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    onClick={() => onChangeTimeOfDay(t.id)}
                    className={`px-2 py-1 rounded-lg font-semibold inline-flex items-center gap-1 cursor-pointer ${
                      timeOfDay === t.id ? 'bg-amber-400 text-slate-950' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <Icon className="w-3 h-3" /> {t.label}
                  </button>
                );
              })}
            </div>

            <div className="inline-flex rounded-xl bg-slate-950/80 backdrop-blur border border-white/10 p-1 text-[10px]">
              {(['low', 'medium', 'high'] as GraphicsQuality[]).map((q) => (
                <button
                  key={q}
                  onClick={() => onChangeQuality(q)}
                  className={`px-2 py-1 rounded-lg font-bold uppercase cursor-pointer ${
                    quality === q ? 'bg-slate-700 text-cyan-300' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {q}
                </button>
              ))}
            </div>

            <button
              onClick={() => void toggleFullscreen()}
              className="p-2 rounded-xl bg-slate-950/80 hover:bg-slate-900 backdrop-blur border border-white/10 text-slate-200 cursor-pointer"
              title="Layar Penuh"
            >
              {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Bottom Compact Profile Strip */}
        <div className="rounded-xl bg-slate-950/75 backdrop-blur-md border border-white/10 p-1.5">
          {rideMode === 'erg' && activeWorkout ? (
            <WorkoutChart
              blocks={activeWorkout.blocks}
              ftp={profile.ftp}
              elapsedSec={workoutElapsedSec}
              recordedPoints={recordedPoints}
              intensityBiasPct={intensityBiasPct}
              height={72}
            />
          ) : (
            <ElevationChart route={activeRoute} currentDistanceM={telemetry.distanceM} height={72} />
          )}
        </div>
      </div>
    </div>
  );
}
