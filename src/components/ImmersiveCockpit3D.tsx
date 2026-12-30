import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Globe,
  Map as MapIcon,
  Maximize,
  Minimize,
  Minus,
  Moon,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SkipBack,
  SkipForward,
  Square,
  Sun,
  Sunrise,
  ThumbsUp,
  TrendingUp,
  Users,
} from 'lucide-react';
import type {
  BotPelotonDensity,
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
import type { NearbyRiderEntry } from '../core/world3d/botPeloton3d';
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
import { LiveAeroHud } from './LiveAeroHud';
import { useOnlineStore } from '../store/useOnlineStore';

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
  junctionName?: string | null;
  onChangeCamera: (mode: CameraAngleMode) => void;
  onChangeTimeOfDay: (t: WorldTimeOfDay) => void;
  onChangeQuality: (q: GraphicsQuality) => void;
  onChangeBotDensity: (d: BotPelotonDensity) => void;
  onChangeSmoothing: (sm: PowerSmoothing) => void;
  onAdjustBias: (delta: number) => void;
  onSkipBlock: (dir: 1 | -1) => void;
  onOpenMap: () => void;
  onUTurn: () => void;
  onChooseJunction: (toNodeId: string) => void;
  onStartRide?: () => void;
  onPauseRide?: () => void;
  onResumeRide?: () => void;
  onFinishRide?: () => void;
}

const CAMERA_OPTIONS: Array<{ id: CameraAngleMode; label: string; keyHint: string }> = [
  { id: 'center', label: 'Center', keyHint: '1' },
  { id: 'high', label: 'High', keyHint: '2' },
  { id: 'chase', label: 'Chase', keyHint: '3' },
  { id: 'aero', label: 'Aero', keyHint: '4' },
  { id: 'low', label: 'Low', keyHint: '5' },
  { id: 'side', label: 'Side', keyHint: '6' },
  { id: 'front', label: 'Front', keyHint: '7' },
  { id: 'pov', label: 'POV', keyHint: '8' },
  { id: 'drone', label: 'Drone', keyHint: '9' },
];

const BOT_DENSITY_OPTIONS: Array<{ id: BotPelotonDensity; label: string; title: string }> = [
  { id: 'off', label: 'Off', title: 'Tanpa bot (solo)' },
  { id: 'light', label: '4', title: '4 Pesepeda Bot (Ringan)' },
  { id: 'medium', label: '8', title: '8 Pesepeda Bot + Pacer' },
  { id: 'peloton', label: '14', title: '14 Pesepeda Peloton Ramai' },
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
  junctionName,
  onChangeCamera,
  onChangeTimeOfDay,
  onChangeQuality,
  onChangeBotDensity,
  onChangeSmoothing,
  onAdjustBias,
  onSkipBlock,
  onOpenMap,
  onUTurn,
  onChooseJunction,
  onStartRide,
  onPauseRide,
  onResumeRide,
  onFinishRide,
}: ImmersiveCockpit3DProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [dockExpanded, setDockExpanded] = useState(true);
  const [showMiniMap, setShowMiniMap] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true,
  );
  const [showNearbyPanel, setShowNearbyPanel] = useState(true);
  const [nearbyRiders, setNearbyRiders] = useState<NearbyRiderEntry[]>([]);
  const onlineSessionMode = useOnlineStore((s) => s.sessionMode);
  const sendRideOn = useOnlineStore((s) => s.sendRideOn);

  const quality: GraphicsQuality = profile.graphicsQuality ?? 'medium';
  const timeOfDay: WorldTimeOfDay = profile.worldTimeOfDay ?? 'morning';
  const botDensity: BotPelotonDensity =
    onlineSessionMode === 'online' ? 'off' : (profile.botDensity ?? 'medium');
  const showNearbyToggle = botDensity !== 'off' || onlineSessionMode === 'online';
  const jerseyColor = profile.jerseyColor ?? '#f05423';
  const bikeColor = profile.bikeColor ?? '#1b1d22';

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

  // Dual-mode Fullscreen: instant viewport expansion + native Fullscreen API when allowed
  const enterFullscreen = useCallback(async () => {
    setIsFullscreen(true);
    if (stageRef.current && !document.fullscreenElement && stageRef.current.requestFullscreen) {
      await stageRef.current.requestFullscreen().catch(() => undefined);
    }
  }, []);

  const exitFullscreen = useCallback(async () => {
    setIsFullscreen(false);
    if (document.fullscreenElement && document.exitFullscreen) {
      await document.exitFullscreen().catch(() => undefined);
    }
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (isFullscreen) {
      void exitFullscreen();
    } else {
      void enterFullscreen();
    }
  }, [isFullscreen, enterFullscreen, exitFullscreen]);

  // Sync when user exits native browser fullscreen via browser UI or ESC
  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        setIsFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Lock page scroll behind viewport fullscreen
  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isFullscreen]);

  // Keyboard shortcuts: 1-9 cameras, F fullscreen, ESC exit fullscreen, H toggle HUD, Arrow keys for junctions
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.key === 'Escape' && isFullscreen) {
        void exitFullscreen();
        return;
      }
      if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen();
        return;
      }
      if (e.key === '1') onChangeCamera('center');
      else if (e.key === '2') onChangeCamera('high');
      else if (e.key === '3') onChangeCamera('chase');
      else if (e.key === '4') onChangeCamera('aero');
      else if (e.key === '5') onChangeCamera('low');
      else if (e.key === '6') onChangeCamera('side');
      else if (e.key === '7') onChangeCamera('front');
      else if (e.key === '8') onChangeCamera('pov');
      else if (e.key === '9') onChangeCamera('drone');
      else if (e.key === 'h' || e.key === 'H') setHudVisible((v) => !v);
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
  }, [
    isFullscreen,
    exitFullscreen,
    toggleFullscreen,
    onChangeCamera,
    showJunctions,
    junctionChoices,
    onChooseJunction,
  ]);

  const slopeAngleDeg = Math.max(-24, Math.min(34, -liveGrade * 2.5));

  // Reusable Gradient + ERG Interval block (rendered inside flex/grid slots so it NEVER overlaps Power or Map)
  const renderGradientBlock = (compact = false) => (
    <div className={`flex flex-col ${compact ? 'items-stretch' : 'items-center'} gap-1.5 min-w-0 max-w-full`}>
      <div
        className={`flex items-center gap-2.5 ${
          compact ? 'px-3 py-1.5' : 'px-3.5 py-2'
        } rounded-lg bg-[#101215]/92 border border-white/10 shadow-xl pointer-events-auto max-w-full`}
      >
        <span
          className="w-1 self-stretch rounded-full shrink-0"
          style={{ backgroundColor: gradeTheme.hex }}
        />
        <TrendingUp
          className="w-4 h-4 shrink-0 transition-transform duration-300"
          style={{ color: gradeTheme.hex, transform: `rotate(${slopeAngleDeg}deg)` }}
        />
        <div className="flex items-baseline gap-2 min-w-0">
          <span
            className={`font-display ${compact ? 'text-2xl' : 'text-3xl'} font-bold tabular-nums leading-none shrink-0`}
            style={{ color: gradeTheme.hex }}
          >
            {liveGrade >= 0 ? '+' : ''}
            {liveGrade.toFixed(1)}%
          </span>
          <div className="text-[11px] leading-tight min-w-0">
            <div className="font-medium text-[#f4f4f2] truncate">{gradeTheme.label}</div>
            <div className="text-[10px] font-mono text-[#8c919a] tabular-nums truncate">
              150m:{' '}
              <span style={{ color: upcomingTheme.hex }}>
                {routeState.upcomingGradePct >= 0 ? '+' : ''}
                {routeState.upcomingGradePct.toFixed(1)}%
              </span>
              {' · '}+{Math.round(telemetry.elevationGainM)}m
            </div>
          </div>
        </div>
      </div>

      {/* Real-time Peloton Drafting & Wind Compass HUD */}
      <LiveAeroHud headingDeg={routeState.headingDeg ?? 0} />

      {/* Active ERG Workout Strip */}
      {rideMode === 'erg' && workoutSnap && workoutSnap.currentSegment && (() => {
        const seg = workoutSnap.currentSegment;
        const tgtPct = Math.round((workoutSnap.targetPowerW / Math.max(50, profile.ftp)) * 100);
        const cad = seg.cadenceTarget;
        const cadStyle =
          cad && cad <= 68
            ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
            : cad && cad >= 100
              ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
              : 'bg-white/10 text-[#c7cbd1] border-white/15';
        const cadLabel =
          cad && cad <= 68
            ? `Big Gear ${cad} RPM`
            : cad && cad >= 100
              ? `Fast Pedal ${cad} RPM`
              : cad
                ? `${cad} RPM`
                : null;
        return (
          <div className="px-3 py-1.5 rounded-lg bg-[#101215]/92 border border-white/10 text-xs flex flex-wrap items-center justify-center gap-2 pointer-events-auto shadow-xl max-w-full">
            <span className="font-medium text-[#f4f4f2] truncate max-w-[140px]">
              {seg.label}
            </span>
            {!workoutSnap.isFreeRide && (
              <span className="font-mono text-[11px] text-amber-400 font-semibold tabular-nums">
                {workoutSnap.targetPowerW}W ({tgtPct}%)
              </span>
            )}
            {cadLabel && (
              <span className={`px-1.5 py-0.5 rounded border font-mono text-[10px] ${cadStyle}`}>
                {cadLabel}
              </span>
            )}
            <span className="font-mono font-semibold text-[#f05423] tabular-nums">
              {formatDuration(workoutSnap.segmentRemainingSec)}
            </span>
            <div className="flex items-center gap-0.5 border-l border-white/10 pl-2">
              <button
                onClick={() => onAdjustBias(-5)}
                className="p-1 rounded hover:bg-white/10 text-[#c7cbd1] cursor-pointer"
                title="-5% Intensitas"
              >
                <Minus className="w-3 h-3" />
              </button>
              <span className="text-[11px] font-mono text-[#f4f4f2] tabular-nums min-w-[34px] text-center">
                {intensityBiasPct}%
              </span>
              <button
                onClick={() => onAdjustBias(5)}
                className="p-1 rounded hover:bg-white/10 text-[#c7cbd1] cursor-pointer"
                title="+5% Intensitas"
              >
                <Plus className="w-3 h-3" />
              </button>
              <button
                onClick={() => onSkipBlock(-1)}
                className="p-1 rounded hover:bg-white/10 text-[#c7cbd1] cursor-pointer"
                title="Blok Sebelumnya"
              >
                <SkipBack className="w-3 h-3" />
              </button>
              <button
                onClick={() => onSkipBlock(1)}
                className="p-1 rounded hover:bg-white/10 text-[#c7cbd1] cursor-pointer"
                title="Blok Berikutnya"
              >
                <SkipForward className="w-3 h-3" />
              </button>
            </div>
          </div>
        );
      })()}

      {rideMode === 'erg' && workoutSnap?.currentSegment?.cueText && !compact && (
        <div className="px-3 py-1 rounded bg-[#101215]/90 border border-white/10 text-[11px] text-[#f4f4f2] max-w-full truncate">
          {workoutSnap.currentSegment.cueText}
        </div>
      )}
    </div>
  );

  // Reusable Fullscreen + HUD + Map Quick Action Strip
  const renderTopActions = (showMapButton = true) => (
    <div className="flex flex-wrap items-center justify-end gap-1.5 pointer-events-auto">
      {/* Quick session control while in Fullscreen */}
      {isFullscreen && rideStatus === 'idle' && onStartRide && (
        <button
          onClick={onStartRide}
          className="px-2.5 py-1.5 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-lg"
        >
          <Play className="w-3 h-3 fill-current" /> Mulai
        </button>
      )}
      {isFullscreen && rideStatus === 'running' && onPauseRide && (
        <button
          onClick={onPauseRide}
          className="px-2.5 py-1.5 rounded-lg bg-[#101215]/92 hover:bg-[#1f2329] border border-white/15 text-[#f4f4f2] text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer shadow-lg"
        >
          <Pause className="w-3 h-3 fill-current" /> Pause
        </button>
      )}
      {isFullscreen && rideStatus === 'paused' && onResumeRide && (
        <>
          <button
            onClick={onResumeRide}
            className="px-2.5 py-1.5 rounded-lg bg-[#f05423] hover:bg-[#ff6434] text-[#f4f4f2] text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-lg"
          >
            <Play className="w-3 h-3 fill-current" /> Lanjut
          </button>
          {onFinishRide && (
            <button
              onClick={onFinishRide}
              className="px-2.5 py-1.5 rounded-lg bg-[#101215]/92 hover:bg-[#1f2329] border border-white/15 text-[#f4f4f2] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer shadow-lg"
            >
              <Square className="w-2.5 h-2.5 fill-current" /> Simpan
            </button>
          )}
        </>
      )}

      {showMapButton && hudVisible && showNearbyToggle && (
        <button
          onClick={() => setShowNearbyPanel((v) => !v)}
          className={`px-2 py-1.5 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors shadow-lg ${
            showNearbyPanel
              ? 'bg-[#1a1d22]/94 border-white/15 text-[#f4f4f2]'
              : 'bg-[#101215]/90 border-white/10 text-[#8c919a] hover:text-[#f4f4f2]'
          }`}
          title={showNearbyPanel ? 'Sembunyikan Daftar Pesepeda Sekitar' : 'Tampilkan Pesepeda Sekitar'}
        >
          <Users className="w-3.5 h-3.5 text-[#f05423]" />
          <span className="hidden @[560px]:inline">Riders</span>
        </button>
      )}

      {showMapButton && hudVisible && (
        <button
          onClick={() => setShowMiniMap((v) => !v)}
          className={`px-2 py-1.5 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors shadow-lg ${
            showMiniMap
              ? 'bg-[#1a1d22]/94 border-white/15 text-[#f4f4f2]'
              : 'bg-[#101215]/90 border-white/10 text-[#8c919a] hover:text-[#f4f4f2]'
          }`}
          title={showMiniMap ? 'Sembunyikan Mini-Map' : 'Tampilkan Mini-Map'}
        >
          <MapIcon className="w-3.5 h-3.5 text-[#f05423]" />
          <span className="hidden @[440px]:inline">{showMiniMap ? 'Map' : 'Map'}</span>
        </button>
      )}

      <button
        onClick={() => setHudVisible((v) => !v)}
        className="px-2 py-1.5 rounded-lg bg-[#101215]/90 hover:bg-[#1b1e24] border border-white/12 text-[#c7cbd1] hover:text-[#f4f4f2] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer shadow-lg"
        title={hudVisible ? 'Mode Bersih / Sembunyikan HUD (H)' : 'Tampilkan HUD (H)'}
      >
        {hudVisible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5 text-[#f05423]" />}
        <span className="hidden @[480px]:inline">{hudVisible ? 'HUD' : 'Tampilkan HUD'}</span>
      </button>

      <button
        onClick={toggleFullscreen}
        className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-lg ${
          isFullscreen
            ? 'bg-[#f05423] hover:bg-[#ff6434] border-[#f05423] text-[#f4f4f2]'
            : 'bg-[#101215]/92 hover:bg-[#1f2329] border-white/15 text-[#f4f4f2]'
        }`}
        title={isFullscreen ? 'Keluar Full Screen (F / ESC)' : 'Layar Penuh 3D (F)'}
      >
        {isFullscreen ? <Minimize className="w-3.5 h-3.5" /> : <Maximize className="w-3.5 h-3.5 text-[#f05423]" />}
        <span>{isFullscreen ? 'Keluar' : 'Full Screen'}</span>
      </button>
    </div>
  );

  // Reusable Zwift-style "Riders Nearby" live gap leaderboard (+ Ride On button for online humans)
  const renderNearbyCard = () => {
    if (!showNearbyToggle || !showNearbyPanel || nearbyRiders.length === 0) return null;
    const isOnlineRoom = onlineSessionMode === 'online';
    return (
      <div className="w-full rounded-lg bg-[#101215]/90 border border-white/10 overflow-hidden shadow-xl pointer-events-auto">
        <div className="px-2.5 py-1 border-b border-white/[0.07] flex items-center justify-between text-[9px] font-mono uppercase tracking-[0.12em] text-[#8c919a]">
          <span className="inline-flex items-center gap-1">
            <Users className="w-3 h-3 text-[#f05423]" /> Riders Nearby
          </span>
          <span>{nearbyRiders.length - 1} {isOnlineRoom ? 'riders' : 'bots'}</span>
        </div>
        <div className="divide-y divide-white/[0.05] text-[10px]">
          {nearbyRiders.map((r) => {
            const canRideOn = isOnlineRoom && !r.isPlayer && !r.id.startsWith('bot-');
            return (
              <div
                key={r.id}
                className={`px-2.5 py-1 flex items-center justify-between gap-1.5 ${
                  r.isPlayer ? 'bg-[#f05423]/18 text-[#f4f4f2] font-semibold' : 'text-[#c7cbd1]'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: r.jerseyColor }}
                  />
                  <span className="truncate">
                    {r.role === 'pacer' ? '⚡ ' : ''}
                    {r.isPlayer ? `${r.name} (You)` : r.name}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 font-mono tabular-nums shrink-0 text-[9.5px]">
                  <span className={r.role === 'pacer' ? 'text-amber-400' : 'text-[#8c919a]'}>
                    {r.wPerKg.toFixed(1)}
                  </span>
                  <span
                    className={`min-w-[34px] text-right ${
                      r.isPlayer
                        ? 'text-[#f05423]'
                        : r.deltaM > 0
                          ? 'text-emerald-400'
                          : 'text-sky-400'
                    }`}
                  >
                    {r.isPlayer ? 'NOW' : `${r.deltaM > 0 ? '+' : ''}${r.deltaM}m`}
                  </span>
                  {canRideOn && (
                    <button
                      type="button"
                      onClick={() => sendRideOn(r.id)}
                      className="p-0.5 rounded hover:bg-sky-500/20 text-sky-300 cursor-pointer"
                      title={`Beri Ride On ke ${r.name}`}
                    >
                      <ThumbsUp className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  // Reusable Desktop/Tablet Precision Telemetry Card
  const renderTelemetryCard = () => (
    <div className="w-full rounded-lg bg-[#101215]/92 border border-white/10 overflow-hidden shadow-2xl pointer-events-auto">
      <div className="h-[3px] w-full" style={{ backgroundColor: powerZone.color }} />

      <div className="p-3 space-y-2.5">
        {/* Primary Power Readout */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.14em] text-[#8c919a]">
              <span>Power</span>
              <span style={{ color: powerZone.color }} className="font-semibold">
                {powerZone.shortName}
              </span>
            </div>
            <div className="flex items-baseline gap-1 mt-0.5">
              <span className="font-display text-4xl @[1080px]:text-5xl font-bold text-[#f4f4f2] tabular-nums leading-none">
                {displayedPower}
              </span>
              <span className="text-[11px] font-mono text-[#8c919a]">W</span>
            </div>
          </div>

          <div className="text-right space-y-1 shrink-0">
            <div className="inline-flex rounded bg-[#181b20] p-0.5 text-[9px] font-mono border border-white/[0.06]">
              {(['1s', '3s', '10s'] as PowerSmoothing[]).map((sm) => (
                <button
                  key={sm}
                  onClick={() => onChangeSmoothing(sm)}
                  className={`px-1.5 py-0.5 rounded-sm cursor-pointer transition-colors ${
                    powerSmoothing === sm ? 'bg-[#2a2f38] text-[#f4f4f2]' : 'text-[#6c727c] hover:text-[#c7cbd1]'
                  }`}
                >
                  {sm}
                </button>
              ))}
            </div>
            <div className="text-[11px] font-mono text-[#f4f4f2] tabular-nums">{wPerKg} W/kg</div>
            {rideMode === 'erg' && workoutSnap && !workoutSnap.isFreeRide && (
              <div className="text-[10px] font-mono text-amber-400 tabular-nums">
                TGT {workoutSnap.targetPowerW}W ({Math.round((workoutSnap.targetPowerW / Math.max(50, profile.ftp)) * 100)}%)
              </div>
            )}
          </div>
        </div>

        {/* Secondary Cadence / HR / Speed */}
        <div className="grid grid-cols-3 gap-1.5 pt-2 border-t border-white/[0.08]">
          <div>
            <div className="text-[9px] font-mono uppercase tracking-[0.1em] text-[#8c919a] flex items-center gap-1">
              <span>RPM</span>
              {rideMode === 'erg' && workoutSnap?.currentSegment?.cadenceTarget && (
                <span
                  className={
                    workoutSnap.currentSegment.cadenceTarget <= 68
                      ? 'text-amber-300 font-semibold'
                      : workoutSnap.currentSegment.cadenceTarget >= 100
                        ? 'text-cyan-300 font-semibold'
                        : 'text-[#c7cbd1]'
                  }
                >
                  /{workoutSnap.currentSegment.cadenceTarget}
                </span>
              )}
            </div>
            <div className="font-display text-xl @[1080px]:text-2xl font-bold text-[#f4f4f2] tabular-nums leading-tight">
              {telemetry.cadenceRpm}
            </div>
          </div>
          <div>
            <div className="text-[9px] font-mono uppercase tracking-[0.1em] text-[#8c919a] flex items-center gap-1">
              <span>BPM</span>
              {telemetry.heartRateBpm > 0 && (
                <span style={{ color: hrZone.color }}>{hrZone.shortName}</span>
              )}
            </div>
            <div className="font-display text-xl @[1080px]:text-2xl font-bold text-[#f4f4f2] tabular-nums leading-tight">
              {telemetry.heartRateBpm > 0 ? telemetry.heartRateBpm : '—'}
            </div>
          </div>
          <div>
            <div className="text-[9px] font-mono uppercase tracking-[0.1em] text-[#8c919a]">KM/H</div>
            <div className="font-display text-xl @[1080px]:text-2xl font-bold text-[#f4f4f2] tabular-nums leading-tight">
              {telemetry.speedKmh.toFixed(1)}
            </div>
          </div>
        </div>

        {/* Trip Totals */}
        <div className="grid grid-cols-3 gap-1.5 pt-2 border-t border-white/[0.08] font-mono text-[11px] tabular-nums">
          <div>
            <span className="text-[9px] text-[#6c727c] block">DIST</span>
            <span className="text-[#f4f4f2]">{(telemetry.distanceM / 1000).toFixed(2)}</span>
          </div>
          <div>
            <span className="text-[9px] text-[#6c727c] block">ELEV</span>
            <span className="text-[#f4f4f2]">{Math.round(routeState.elevationM)}m</span>
          </div>
          <div>
            <span className="text-[9px] text-[#6c727c] block">TIME</span>
            <span className="text-[#f4f4f2]">{formatDuration(telemetry.elapsedSec)}</span>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div
      ref={stageRef}
      className={`@container overflow-hidden bg-[#0c0d0f] select-none ${
        isFullscreen
          ? 'fixed inset-0 z-[60] w-screen h-dvh rounded-none border-0'
          : 'relative w-full rounded-xl border border-white/[0.08] h-[480px] sm:h-[550px] lg:h-[630px]'
      }`}
    >
      {/* 60/120 FPS Three.js 3D Virtual World */}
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
        botDensity={botDensity}
        appearance={profile}
        jerseyColor={jerseyColor}
        bikeColor={bikeColor}
        riderName={profile.name}
        weightKg={profile.weightKg}
        onNearbyRiders={setNearbyRiders}
      />

      {/* STRUCTURED NON-OVERLAPPING RESPONSIVE HUD SHELL */}
      <div className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between p-2.5 @[620px]:p-3.5 gap-2 overflow-hidden">
        {/* === TOP HUD ZONE === */}
        {!hudVisible ? (
          /* Minimal floating exit/restore bar when HUD is hidden for pure 3D Cinema view */
          <div className="flex justify-end w-full">{renderTopActions(false)}</div>
        ) : (
          <div className="w-full min-w-0">
            {/* TIER 1: COMPACT (< 620px stage width — mobile & narrow viewports, ZERO overlap) */}
            <div className="flex flex-col gap-1.5 @[620px]:hidden">
              <div className="flex items-center justify-between gap-2">
                <div className="px-2.5 py-1 rounded-lg bg-[#101215]/90 border border-white/10 text-[10px] font-mono text-[#c7cbd1] truncate max-w-[48%] pointer-events-auto">
                  {activeRoute.name}
                </div>
                {renderTopActions(true)}
              </div>

              {/* Compact Unified Power + Gradient Strip */}
              <div className="grid grid-cols-2 gap-1.5 pointer-events-auto">
                {/* Compact Power Cell */}
                <div className="rounded-lg bg-[#101215]/92 border border-white/10 overflow-hidden shadow-lg">
                  <div className="h-[2.5px] w-full" style={{ backgroundColor: powerZone.color }} />
                  <div className="px-2.5 py-1.5">
                    <div className="flex items-baseline justify-between gap-1">
                      <div className="flex items-baseline gap-1">
                        <span className="font-display text-3xl font-bold text-[#f4f4f2] tabular-nums leading-none">
                          {displayedPower}
                        </span>
                        <span className="text-[10px] font-mono text-[#8c919a]">W</span>
                      </div>
                      <span className="text-[10px] font-mono font-semibold" style={{ color: powerZone.color }}>
                        {powerZone.shortName} · {wPerKg}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1 mt-1 pt-1 border-t border-white/[0.07] font-mono text-[10px] text-[#c7cbd1] tabular-nums">
                      <span>{telemetry.cadenceRpm} rpm</span>
                      <span>{telemetry.heartRateBpm > 0 ? `${telemetry.heartRateBpm} bpm` : '—'}</span>
                      <span>{telemetry.speedKmh.toFixed(1)} km/h</span>
                    </div>
                  </div>
                </div>

                {/* Compact Gradient + Trip Cell */}
                <div className="rounded-lg bg-[#101215]/92 border border-white/10 overflow-hidden shadow-lg">
                  <div className="h-[2.5px] w-full" style={{ backgroundColor: gradeTheme.hex }} />
                  <div className="px-2.5 py-1.5">
                    <div className="flex items-baseline justify-between gap-1">
                      <span
                        className="font-display text-3xl font-bold tabular-nums leading-none"
                        style={{ color: gradeTheme.hex }}
                      >
                        {liveGrade >= 0 ? '+' : ''}
                        {liveGrade.toFixed(1)}%
                      </span>
                      <span className="text-[10px] text-[#c7cbd1] truncate">{gradeTheme.label}</span>
                    </div>
                    <div className="flex items-center justify-between gap-1 mt-1 pt-1 border-t border-white/[0.07] font-mono text-[10px] text-[#8c919a] tabular-nums">
                      <span>{(telemetry.distanceM / 1000).toFixed(2)} km</span>
                      <span>+{Math.round(telemetry.elevationGainM)}m</span>
                      <span>{formatDuration(telemetry.elapsedSec)}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Compact ERG strip on mobile if active */}
              {rideMode === 'erg' && workoutSnap && workoutSnap.currentSegment && (
                <div className="px-2.5 py-1 rounded-lg bg-[#101215]/92 border border-white/10 text-[11px] flex items-center justify-between gap-2 pointer-events-auto">
                  <span className="truncate text-[#f4f4f2] font-medium">
                    {workoutSnap.currentSegment.label} ·{' '}
                    <span className="font-mono text-[#f05423]">{formatDuration(workoutSnap.segmentRemainingSec)}</span>
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button onClick={() => onAdjustBias(-5)} className="p-0.5 text-[#c7cbd1] cursor-pointer"><Minus className="w-3 h-3" /></button>
                    <span className="font-mono text-[10px] text-[#f4f4f2]">{intensityBiasPct}%</span>
                    <button onClick={() => onAdjustBias(5)} className="p-0.5 text-[#c7cbd1] cursor-pointer"><Plus className="w-3 h-3" /></button>
                    <button onClick={() => onSkipBlock(1)} className="p-0.5 text-[#c7cbd1] cursor-pointer"><SkipForward className="w-3 h-3" /></button>
                  </div>
                </div>
              )}

              {/* Compact toggleable PiP Map cleanly in flow below telemetry */}
              {showMiniMap && (
                <div className="self-end w-44 pointer-events-auto">
                  <RouteMapView
                    route={activeRoute}
                    currentDistanceM={telemetry.distanceM}
                    height={104}
                    variant="pip"
                    isOnline={isOnline}
                    onExpandClick={onOpenMap}
                  />
                </div>
              )}
            </div>

            {/* TIER 2: MEDIUM (620px – 899px stage width — 2-column layout, ZERO overlap) */}
            <div className="hidden @[620px]:flex @[900px]:hidden items-start justify-between gap-3 w-full min-w-0">
              <div className="w-[228px] shrink-0 flex flex-col gap-2">
                {renderTelemetryCard()}
                {renderGradientBlock(true)}
              </div>

              <div className="flex flex-col items-end gap-2 shrink-0 max-w-[230px]">
                {renderTopActions(true)}
                {showMiniMap && (
                  <div className="w-[208px] pointer-events-auto">
                    <RouteMapView
                      route={activeRoute}
                      currentDistanceM={telemetry.distanceM}
                      height={132}
                      variant="pip"
                      isOnline={isOnline}
                      onExpandClick={onOpenMap}
                    />
                  </div>
                )}
                {!showMiniMap && <div className="w-[208px]">{renderNearbyCard()}</div>}
              </div>
            </div>

            {/* TIER 3: WIDE (>= 900px stage width & Fullscreen — 3-column CSS Grid, ZERO overlap) */}
            <div className="hidden @[900px]:grid grid-cols-[232px_minmax(0,1fr)_224px] @[1120px]:grid-cols-[252px_minmax(0,1fr)_248px] items-start gap-3 w-full min-w-0">
              {/* Col 1: Precision Telemetry */}
              <div className="min-w-0">{renderTelemetryCard()}</div>

              {/* Col 2: Gradient & ERG Interval Bar (strictly bounded inside center grid track) */}
              <div className="min-w-0 justify-self-center max-w-full">{renderGradientBlock(false)}</div>

              {/* Col 3: Fullscreen Actions + Collapsible PiP Mini-Map + Riders Nearby */}
              <div className="min-w-0 flex flex-col items-end gap-2">
                {renderTopActions(true)}
                {showMiniMap && (
                  <div className="w-full pointer-events-auto">
                    <RouteMapView
                      route={activeRoute}
                      currentDistanceM={telemetry.distanceM}
                      height={146}
                      variant="pip"
                      isOnline={isOnline}
                      onExpandClick={onOpenMap}
                    />
                  </div>
                )}
                {renderNearbyCard()}
              </div>
            </div>
          </div>
        )}

        {/* === LOWER ZONE: FREE RIDE JUNCTIONS + COLLAPSIBLE BOTTOM CONTROL DOCK === */}
        {hudVisible && (
          <div className="flex flex-col items-stretch gap-2 mt-auto min-w-0">
            {/* Free Ride Turn-by-Turn Junction Choices (in-flow above dock so zero overlap) */}
            {showJunctions && (
              <div className="flex flex-col items-center gap-1.5 pointer-events-auto">
                <div className="px-3 py-1 rounded bg-[#101215]/94 border border-white/15 text-[11px] font-mono text-[#f4f4f2] text-center max-w-full truncate">
                  {junctionName || 'Persimpangan'}
                  {remainingToJunctionM !== null && remainingToJunctionM > 0
                    ? ` · ${remainingToJunctionM}m`
                    : ''}{' '}
                  · Pilih Arah (← / ↑ / →)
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
                        className={`px-3 py-1.5 rounded-lg bg-[#101215]/94 hover:bg-[#1b1e24] border text-left transition-colors cursor-pointer flex items-center gap-2 shadow-xl ${
                          ch.isPlanned
                            ? 'border-[#f05423] ring-1 ring-[#f05423]/40'
                            : 'border-white/15'
                        }`}
                      >
                        <div
                          className={`w-6 h-6 rounded flex items-center justify-center shrink-0 ${
                            ch.isPlanned
                              ? 'bg-[#f05423] text-[#f4f4f2]'
                              : 'bg-white/10 text-[#f4f4f2]'
                          }`}
                        >
                          <DirIcon className="w-3.5 h-3.5 stroke-[2.2]" />
                        </div>
                        <div>
                          <div className="text-xs font-semibold text-[#f4f4f2] leading-tight flex items-center gap-1.5">
                            <span>{ch.toNodeName}</span>
                            {ch.isPlanned && (
                              <span className="text-[9px] font-mono uppercase px-1 py-0.2 rounded bg-[#f05423]/20 text-[#ff865e]">
                                Aktif
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] font-mono text-[#8c919a] flex items-center gap-1.5">
                            <span className="truncate max-w-[130px]">{ch.roadName}</span>
                            <span>·</span>
                            <span>{(ch.distanceM / 1000).toFixed(1)} km</span>
                            <span>·</span>
                            <span style={{ color: gTheme.hex }}>
                              {ch.avgGradePct >= 0 ? '+' : ''}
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

            {/* Unified Collapsible Bottom Control Dock */}
            <div className="pointer-events-auto min-w-0">
              {!dockExpanded ? (
                <div className="flex justify-center">
                  <button
                    onClick={() => setDockExpanded(true)}
                    className="px-3 py-1 rounded-lg bg-[#101215]/90 border border-white/10 text-[11px] font-mono text-[#c7cbd1] hover:text-[#f4f4f2] inline-flex items-center gap-1.5 cursor-pointer"
                    title="Tampilkan Panel Kontrol"
                  >
                    <ChevronUp className="w-3.5 h-3.5 text-[#f05423]" />
                    Kontrol &amp; Profil
                  </button>
                </div>
              ) : (
                <div className="rounded-lg bg-[#101215]/92 border border-white/10 shadow-2xl overflow-hidden">
                  {/* Responsive Scroll-Safe Control Bar */}
                  <div className="px-2.5 py-1.5 border-b border-white/[0.07] flex items-center justify-between gap-2 text-[11px] overflow-x-auto">
                    {/* Camera Angles */}
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[10px] font-mono uppercase tracking-[0.12em] text-[#6c727c] mr-1 hidden @[640px]:inline">
                        Cam
                      </span>
                      {CAMERA_OPTIONS.map((cam) => (
                        <button
                          key={cam.id}
                          onClick={() => onChangeCamera(cam.id)}
                          className={`px-2 py-1 rounded font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                            cameraMode === cam.id
                              ? 'bg-[#f05423] text-[#f4f4f2]'
                              : 'text-[#8c919a] hover:text-[#f4f4f2] hover:bg-white/[0.05]'
                          }`}
                          title={`Kamera ${cam.label} (${cam.keyHint})`}
                        >
                          {cam.label}
                        </button>
                      ))}
                    </div>

                    {/* Environment + Quality + Route Actions + Dock Toggle */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      <div className="inline-flex items-center gap-0.5 bg-[#181b20] rounded p-0.5 border border-white/[0.06]">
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
                              className={`px-1.5 @[640px]:px-2 py-0.5 rounded-sm inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                                timeOfDay === t.id
                                  ? 'bg-[#2a2f38] text-[#f4f4f2]'
                                  : 'text-[#8c919a] hover:text-[#f4f4f2]'
                              }`}
                              title={t.label}
                            >
                              <Icon className="w-3 h-3" />
                              <span className="hidden @[640px]:inline">{t.label}</span>
                            </button>
                          );
                        })}
                      </div>

                      {/* AI Bot Peloton Density Selector — ONLY shown in Offline Mode (Online Mode uses 100% server bots) */}
                      {onlineSessionMode !== 'online' && (
                        <div className="inline-flex items-center gap-0.5 bg-[#181b20] rounded p-0.5 border border-white/[0.06] font-mono text-[10px]">
                          <Users className="w-3 h-3 text-[#f05423] mx-1 shrink-0" />
                          {BOT_DENSITY_OPTIONS.map((opt) => (
                            <button
                              key={opt.id}
                              onClick={() => onChangeBotDensity(opt.id)}
                              className={`px-1.5 py-0.5 rounded-sm cursor-pointer transition-colors ${
                                botDensity === opt.id
                                  ? 'bg-[#2a2f38] text-[#f4f4f2]'
                                  : 'text-[#6c727c] hover:text-[#c7cbd1]'
                              }`}
                              title={opt.title}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="inline-flex items-center gap-0.5 bg-[#181b20] rounded p-0.5 border border-white/[0.06] font-mono text-[10px]">
                        {(['low', 'medium', 'high'] as GraphicsQuality[]).map((q) => (
                          <button
                            key={q}
                            onClick={() => onChangeQuality(q)}
                            className={`px-1.5 py-0.5 rounded-sm uppercase cursor-pointer transition-colors ${
                              quality === q
                                ? 'bg-[#2a2f38] text-[#f4f4f2]'
                                : 'text-[#6c727c] hover:text-[#c7cbd1]'
                            }`}
                          >
                            {q === 'medium' ? 'Med' : q}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-1 border-l border-white/[0.08] pl-1.5">
                        <button
                          onClick={onOpenMap}
                          className="px-2 py-1 rounded bg-[#181b20] hover:bg-[#23272f] border border-white/[0.08] text-[#c7cbd1] hover:text-[#f4f4f2] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Globe className="w-3 h-3 text-[#f05423]" />
                          <span className="hidden @[500px]:inline">Map</span>
                        </button>
                        <button
                          onClick={onUTurn}
                          className="px-2 py-1 rounded bg-[#181b20] hover:bg-[#23272f] border border-white/[0.08] text-[#c7cbd1] hover:text-[#f4f4f2] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                          title="Putar balik 180°"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span className="hidden @[560px]:inline">U-Turn</span>
                        </button>
                        <button
                          onClick={toggleFullscreen}
                          className="p-1.5 rounded bg-[#181b20] hover:bg-[#23272f] border border-white/[0.08] text-[#c7cbd1] hover:text-[#f4f4f2] cursor-pointer"
                          title={isFullscreen ? 'Keluar Full Screen (F)' : 'Layar Penuh 3D (F)'}
                        >
                          {isFullscreen ? <Minimize className="w-3.5 h-3.5 text-[#f05423]" /> : <Maximize className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          onClick={() => setDockExpanded(false)}
                          className="p-1.5 rounded bg-[#181b20] hover:bg-[#23272f] border border-white/[0.08] text-[#8c919a] hover:text-[#f4f4f2] cursor-pointer"
                          title="Ciutkan Dock"
                        >
                          <ChevronDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Integrated Compact Elevation / Workout Strip */}
                  <div className="p-1.5 bg-[#0c0d0f]/80 hidden @[460px]:block">
                    {rideMode === 'erg' && activeWorkout ? (
                      <WorkoutChart
                        blocks={activeWorkout.blocks}
                        ftp={profile.ftp}
                        elapsedSec={workoutElapsedSec}
                        recordedPoints={recordedPoints}
                        intensityBiasPct={intensityBiasPct}
                        height={60}
                      />
                    ) : (
                      <ElevationChart route={activeRoute} currentDistanceM={telemetry.distanceM} height={60} />
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
