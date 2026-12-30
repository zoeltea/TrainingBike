import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type {
  BotPelotonDensity,
  CameraAngleMode,
  GraphicsQuality,
  Route,
  WorldTimeOfDay,
} from '../../types/cycling';
import { buildRoad3DVisual, type Road3DVisual } from './routeTo3dSpline';
import { bankAngle } from './kinematics';
import { packAppearance, type RiderProfileAppearance } from '../garage/catalog';
import { createCyclistRig3D, type CyclistRig3D } from './cyclistRig3d';
import { preloadCoreGlbAssets } from './glbAssetLoader';
import { preloadCoreSceneryAssets } from './sceneryAssetLoader';
import { buildEnvironment3D, type Environment3D } from './environment3d';
import {
  createBotPeloton3D,
  type BotPeloton3D,
  type NearbyRiderEntry,
} from './botPeloton3d';
import { createRemoteRiders3D, type RemoteRiders3D } from './remoteRiders3d';
import { useOnlineStore } from '../../store/useOnlineStore';
import { computeRightHandedForwardBasis } from './kinematics';
import { getPowerZoneForWatts } from '../zones';
import { gpsToWorld3D } from './worldOrigin';

export interface World3DLiveTelemetry {
  distanceM: number;
  speedKmh: number;
  cadenceRpm: number;
  powerW: number;
  ftp: number;
  gradePct: number;
  isRunning: boolean;
}

export interface World3DConfig {
  quality: GraphicsQuality;
  timeOfDay: WorldTimeOfDay;
  cameraMode: CameraAngleMode;
  botDensity: BotPelotonDensity;
  appearance?:RiderProfileAppearance;
  jerseyColor: string;
  bikeColor: string;
  riderName?: string;
  weightKg?: number;
}

function expDamp(current: number, target: number, lambda: number, dtSec: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dtSec));
}

function detectSoftwareWebGL(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const name = dbg
      ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? '')
      : String(gl.getParameter(gl.RENDERER) ?? '');
    return /swiftshader|llvmpipe|software|softpipe|mesa offscreen/i.test(name);
  } catch {
    return false;
  }
}

/**
 * High-frame-rate Three.js Virtual Cycling World Engine.
 * Uses time-extrapolated dead reckoning + exponential damping so motion stays
 * 100% continuous and butter-smooth between 1 Hz sensor/store telemetry ticks.
 */
export class World3DEngine {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private cyclist: CyclistRig3D;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private isSoftwareGl = false;
  private contextLost = false;
  private disposed = false;

  private road: Road3DVisual | null = null;
  private env: Environment3D | null = null;
  private bots: BotPeloton3D | null = null;
  private remoteRiders: RemoteRiders3D | null = null;
  private onNearbyRiders?: (entries: NearbyRiderEntry[]) => void;
  private onSceneReady?: (ready: boolean) => void;
  private readyToken = 0;
  private lastNearbyEmitSec = -10;
  private activeRouteId = '';
  private activeRoute: Route | null = null;
  private lastSyncedBatchSeq = -1;
  private lastAppearanceSig = '';
  private lastRiderWorldPos = new THREE.Vector3();
  private hasLastRiderWorldPos = false;

  private config: World3DConfig;
  private telemetry: World3DLiveTelemetry = {
    distanceM: 0,
    speedKmh: 0,
    cadenceRpm: 0,
    powerW: 0,
    ftp: 220,
    gradePct: 0,
    isRunning: false,
  };

  // Continuous dead-reckoned motion & exponentially damped telemetry
  private visualDistanceM = 0;
  private lastTelemetryDistM = 0;
  private lastTelemetryRecvMs = 0;
  private smoothSpeedKmh = 0;
  private smoothCadenceRpm = 0;
  private smoothPowerW = 0;

  private rafId: number | null = null;
  private timerId: number | null = null;
  private lastTimeMs = 0;
  private elapsedSec = 0;
  private cameraPosInitialized = false;
  private riderQuatInitialized = false;

  // Reusable math objects (zero GC allocations per frame)
  private mBasis = new THREE.Matrix4();
  private vRight = new THREE.Vector3();
  private vUp = new THREE.Vector3();
  private vFwd = new THREE.Vector3();
  private targetRiderQuat = new THREE.Quaternion();
  private desiredCamPos = new THREE.Vector3();
  private desiredLookAt = new THREE.Vector3();
  private smoothLookAt = new THREE.Vector3();

  private onContextLostBound: (e: Event) => void;
  private onContextRestoredBound: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    initialRoute: Route,
    config: World3DConfig,
    onNearbyRiders?: (entries: NearbyRiderEntry[]) => void,
    onSceneReady?: (ready: boolean) => void,
  ) {
    this.canvas = canvas;
    this.config = { ...config };
    this.onNearbyRiders = onNearbyRiders;
    this.onSceneReady = onSceneReady;
    this.lastTelemetryRecvMs = performance.now();
    void preloadCoreGlbAssets();
    void preloadCoreSceneryAssets();

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: config.quality !== 'low',
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.isSoftwareGl = detectSoftwareWebGL(this.renderer);

    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.91;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl && config.quality !== 'low';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.2, 1750);

    // Calibrated PMREM IBL for realistic clearcoat carbon, galvanized steel guardrail & visor highlights
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const roomEnv = new RoomEnvironment();
      this.envRenderTarget = pmrem.fromScene(roomEnv, 0.04);
      this.scene.environment = this.envRenderTarget.texture;
      this.scene.environmentIntensity =
        config.timeOfDay === 'night' ? 0.16 : config.timeOfDay === 'sunset' ? 0.36 : 0.46;
      roomEnv.dispose();
      pmrem.dispose();
    } catch {
      // Fallback safely if PMREM is unavailable in a restricted context
    }

    this.cyclist = createCyclistRig3D(config.jerseyColor, config.bikeColor, config.appearance, false, true, true);
    this.lastAppearanceSig = this.computeAppearanceSig(config);
    this.scene.add(this.cyclist.root);

    this.onContextLostBound = (e: Event) => {
      e.preventDefault();
      this.contextLost = true;
    };
    this.onContextRestoredBound = () => {
      this.contextLost = false;
      this.cameraPosInitialized = false;
    };
    this.canvas.addEventListener('webglcontextlost', this.onContextLostBound, false);
    this.canvas.addEventListener('webglcontextrestored', this.onContextRestoredBound, false);

    this.loadRoute(initialRoute);
    this.applyQuality(config.quality);

    if (!this.isSoftwareGl) {
      try {
        this.renderer.compile(this.scene, this.camera);
      } catch {
        // Ignore shader pre-compile warnings on restricted contexts
      }
    }

    this.startLoop();
  }

  loadRoute(route: Route): void {
    const sig = `${route.id}:${route.points.length}:${route.totalDistanceM}`;
    if (sig === this.activeRouteId) return;
    const prevRoute = this.activeRoute;
    const prevEnvCanonical = Boolean(this.env?.isCanonicalBandung);
    const sameAnchor =
      prevRoute !== null &&
      prevRoute.id === route.id &&
      prevRoute.points[0]?.lat !== undefined &&
      prevRoute.points[0]?.lat === route.points[0]?.lat &&
      prevRoute.points[0]?.lon === route.points[0]?.lon &&
      this.telemetry.distanceM > 5;

    this.activeRouteId = sig;
    this.activeRoute = route;

    if (this.road) {
      this.scene.remove(this.road.group);
      this.road.dispose();
    }
    if (this.bots) {
      this.scene.remove(this.bots.group);
      this.bots.dispose();
    }

    const maxAnisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy() || 1);
    this.road = buildRoad3DVisual(route, maxAnisotropy);
    this.scene.add(this.road.group);

    // OPEN-WORLD PERFORMANCE: When moving between ANY two Bandung Raya routes (e.g. turning at
    // Simpang 3/4, U-Turn, or picking a new destination in Open Map), KEEP the Canonical World
    // Chunk Streamer & sky/lights 100% alive — ZERO world rebuild & ZERO blink!
    const reuseCanonicalEnv = prevEnvCanonical && Boolean(this.road.isCanonicalBandung) && this.env !== null;
    if (!reuseCanonicalEnv) {
      if (this.env) {
        this.scene.remove(this.env.group);
        this.env.dispose();
      }
      this.env = buildEnvironment3D(route, this.road, this.isSoftwareGl ? 'low' : this.config.quality);
      this.scene.add(this.env.group);
      this.env.applyTimeOfDay(this.scene, this.config.timeOfDay, this.config.quality);
    }

    const initialBotDensity =
      useOnlineStore.getState().sessionMode === 'online' ? 'off' : this.config.botDensity;
    this.bots = createBotPeloton3D(
      this.road,
      initialBotDensity,
      this.config.quality,
      this.isSoftwareGl,
      this.telemetry.distanceM,
    );
    this.scene.add(this.bots.group);

    if (!this.remoteRiders) {
      this.remoteRiders = createRemoteRiders3D(this.isSoftwareGl ? 'low' : this.config.quality);
      this.scene.add(this.remoteRiders.group);
    }

    if (!sameAnchor) {
      this.visualDistanceM = this.telemetry.distanceM;
      this.lastTelemetryDistM = this.telemetry.distanceM;
      this.lastTelemetryRecvMs = performance.now();
      this.cameraPosInitialized = false;
      this.riderQuatInitialized = false;
      this.hasLastRiderWorldPos = false;
      if (!reuseCanonicalEnv) {
        this.notifyReadyWhenLoaded();
      }
    }
    this.lastNearbyEmitSec = -10;
    this.lastSyncedBatchSeq = -1;
  }

  private notifyReadyWhenLoaded(): void {
    const cyclistReady = this.cyclist.isReady();
    const envReady = this.env ? this.env.isReady() : true;
    const botsReady = this.bots ? this.bots.isReady() : true;
    if (cyclistReady && envReady && botsReady) {
      this.onSceneReady?.(true);
      return;
    }
    this.onSceneReady?.(false);
    const token = ++this.readyToken;
    const maxWait = new Promise<void>((res) => setTimeout(res, 2200));
    void Promise.race([
      Promise.all([
        this.cyclist.ready,
        this.env?.ready ?? Promise.resolve(),
        this.bots?.ready() ?? Promise.resolve(),
      ]).then(() => undefined),
      maxWait,
    ]).then(() => {
      if (!this.disposed && token === this.readyToken) {
        this.onSceneReady?.(true);
      }
    });
  }

  updateTelemetry(next: World3DLiveTelemetry): void {
    const nowMs = performance.now();
    const wasRunning = this.telemetry.isRunning;

    // Reset dead-reckoning anchor whenever telemetry distance updates or ride starts
    if (next.distanceM !== this.lastTelemetryDistM || (!wasRunning && next.isRunning)) {
      this.lastTelemetryDistM = next.distanceM;
      this.lastTelemetryRecvMs = nowMs;
    }

    // Hard resync on intentional discontinuity (reset, new route, U-turn, reroute)
    // OR when returning from a minimized/background tab where telemetry kept advancing while rAF was paused.
    const distDelta = Math.abs(next.distanceM - this.visualDistanceM);
    if (distDelta > 18 || !next.isRunning) {
      this.visualDistanceM = next.distanceM;
      this.lastTelemetryDistM = next.distanceM;
      this.lastTelemetryRecvMs = nowMs;
      if (distDelta > 35) {
        this.cameraPosInitialized = false;
        this.riderQuatInitialized = false;
        this.bots?.resetAroundPlayer(this.visualDistanceM);
      }
      if (!next.isRunning) {
        this.smoothSpeedKmh = next.speedKmh;
        this.smoothCadenceRpm = next.cadenceRpm;
        this.smoothPowerW = next.powerW;
      }
    }

    this.telemetry = { ...next };
  }

  private computeAppearanceSig(cfg: World3DConfig): string {
    const packed = cfg.appearance ? packAppearance(cfg.appearance).join(',') : '';
    return `${cfg.jerseyColor}|${cfg.bikeColor}|${packed}`;
  }

  updateConfig(patch: Partial<World3DConfig>): void {
    const prevQuality = this.config.quality;
    const prevTime = this.config.timeOfDay;
    const prevBots = this.config.botDensity;
    this.config = { ...this.config, ...patch };

    const nextSig = this.computeAppearanceSig(this.config);
    if (nextSig !== this.lastAppearanceSig) {
      this.lastAppearanceSig = nextSig;
      const prevPos = this.cyclist.root.position.clone();
      const prevQuat = this.cyclist.root.quaternion.clone();
      this.scene.remove(this.cyclist.root);
      this.cyclist.dispose();
      this.cyclist = createCyclistRig3D(
        this.config.jerseyColor,
        this.config.bikeColor,
        this.config.appearance,
        false,
        true,
        true,
      );
      this.cyclist.root.position.copy(prevPos);
      this.cyclist.root.quaternion.copy(prevQuat);
      this.scene.add(this.cyclist.root);
    }
    if (patch.quality && patch.quality !== prevQuality) {
      this.applyQuality(this.config.quality);
      this.remoteRiders?.setQuality(this.isSoftwareGl ? 'low' : this.config.quality);
      if (this.env?.isCanonicalBandung && !this.isSoftwareGl) {
        this.env.setQuality(this.config.quality);
      } else if (this.activeRoute && this.road && !this.isSoftwareGl) {
        if (this.env) {
          this.scene.remove(this.env.group);
          this.env.dispose();
        }
        this.env = buildEnvironment3D(this.activeRoute, this.road, this.config.quality);
        this.scene.add(this.env.group);
        this.env.applyTimeOfDay(this.scene, this.config.timeOfDay, this.config.quality);
      }
    }
    if (
      (patch.botDensity && patch.botDensity !== prevBots) ||
      (patch.quality && patch.quality !== prevQuality)
    ) {
      const effectiveBotDensity =
        useOnlineStore.getState().sessionMode === 'online' ? 'off' : this.config.botDensity;
      this.bots?.setDensity(
        effectiveBotDensity,
        this.config.quality,
        this.isSoftwareGl,
        this.visualDistanceM,
      );
      this.lastNearbyEmitSec = -10;
    }
    if (
      (patch.timeOfDay && patch.timeOfDay !== prevTime) ||
      (patch.quality && patch.quality !== prevQuality)
    ) {
      this.env?.applyTimeOfDay(this.scene, this.config.timeOfDay, this.config.quality);
      if (this.scene.environment) {
        this.scene.environmentIntensity =
          this.config.timeOfDay === 'night' ? 0.16 : this.config.timeOfDay === 'sunset' ? 0.36 : 0.46;
      }
    }
  }

  private applyQuality(q: GraphicsQuality): void {
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const targetRatio = this.isSoftwareGl
      ? 1
      : q === 'low'
        ? 1
        : q === 'medium'
          ? Math.min(dpr, 1.5)
          : Math.min(dpr, 2);
    this.renderer.setPixelRatio(targetRatio);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl && q !== 'low';
  }

  resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  private scheduleAfterSoftwareDraw(cb: () => void): void {
    const gl = this.renderer.getContext();
    if (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (sync) {
        gl.flush();
        const poll = () => {
          if (this.disposed) {
            gl.deleteSync(sync);
            return;
          }
          if (gl.clientWaitSync(sync, 0, 0) === gl.TIMEOUT_EXPIRED) {
            this.timerId = window.setTimeout(poll, 16);
          } else {
            gl.deleteSync(sync);
            cb();
          }
        };
        this.timerId = window.setTimeout(poll, 16);
        return;
      }
    }
    this.timerId = window.setTimeout(cb, 33);
  }

  private startLoop(): void {
    this.lastTimeMs = performance.now();

    const scheduleNext = () => {
      if (this.disposed) return;
      if (this.isSoftwareGl) {
        this.scheduleAfterSoftwareDraw(() => {
          if (!this.disposed) this.rafId = requestAnimationFrame(tick);
        });
      } else {
        this.rafId = requestAnimationFrame(tick);
      }
    };

    const tick = (nowMs: number) => {
      if (this.disposed) return;
      const dtSec = Math.min(0.05, Math.max(0.001, (nowMs - this.lastTimeMs) / 1000));
      this.lastTimeMs = nowMs;
      this.elapsedSec += dtSec;

      if (!this.contextLost) {
        this.renderFrame(dtSec, nowMs);
      }
      scheduleNext();
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private renderFrame(dtSec: number, nowMs: number): void {
    if (!this.road || !this.env) return;

    // 1. Exponentially smooth live speed, cadence & power so transitions never snap
    this.smoothSpeedKmh = expDamp(this.smoothSpeedKmh, this.telemetry.speedKmh, 5.2, dtSec);
    this.smoothCadenceRpm = expDamp(this.smoothCadenceRpm, this.telemetry.cadenceRpm, 6.2, dtSec);
    this.smoothPowerW = expDamp(this.smoothPowerW, this.telemetry.powerW, 5.5, dtSec);

    // 2. Continuous monotonic dead-reckoning between 1Hz telemetry ticks (eliminates move-stop stutter!)
    if (this.telemetry.isRunning) {
      const smoothSpeedMs = Math.max(0, this.smoothSpeedKmh / 3.6);
      const rawSpeedMs = Math.max(0, this.telemetry.speedKmh / 3.6);
      const elapsedSinceTickSec = Math.min(1.45, Math.max(0, (nowMs - this.lastTelemetryRecvMs) / 1000));
      const extrapolatedTargetM = this.telemetry.distanceM + rawSpeedMs * elapsedSinceTickSec;

      const phaseErrM = extrapolatedTargetM - this.visualDistanceM;
      if (Math.abs(phaseErrM) > 18) {
        // Immediate snap after returning from minimized/background tab so 3D rider never lags behind GPS/Mini-Map
        this.visualDistanceM = extrapolatedTargetM;
      } else {
        // Gently steer velocity to close small phase error without ever halting or reversing
        const maxBrake = smoothSpeedMs * 0.35;
        const maxCatchup = smoothSpeedMs * 0.45 + 1.4;
        const corrSpeedMs = Math.max(-maxBrake, Math.min(maxCatchup, phaseErrM * 1.8));
        const effectiveSpeedMs = smoothSpeedMs > 0.03 ? Math.max(0, smoothSpeedMs + corrSpeedMs) : 0;

        this.visualDistanceM += effectiveSpeedMs * dtSec;
      }
    } else {
      this.visualDistanceM = this.telemetry.distanceM;
    }

    const frame = this.road.sampleFrame(this.visualDistanceM);
    // Positioned naturally in right cycling lane so guardrail (left), holographic chevron (center), and ochre cliffs (right) frame the shot!
    const laneOffset = 1.12;

    const riderX = frame.position.x + frame.right.x * laneOffset;
    const riderY = frame.position.y + frame.right.y * laneOffset;
    const riderZ = frame.position.z + frame.right.z * laneOffset;

    // Detect intentional world-space teleport (e.g. crossing lap seam on loopable synthetic route)
    // so camera & bike snap cleanly instead of flying kilometers across the sky!
    if (this.hasLastRiderWorldPos) {
      const jumpDist = Math.hypot(
        riderX - this.lastRiderWorldPos.x,
        riderY - this.lastRiderWorldPos.y,
        riderZ - this.lastRiderWorldPos.z,
      );
      if (jumpDist > 35) {
        this.cameraPosInitialized = false;
        this.riderQuatInitialized = false;
      }
    }
    this.lastRiderWorldPos.set(riderX, riderY, riderZ);
    this.hasLastRiderWorldPos = true;

    this.cyclist.root.position.set(riderX, riderY, riderZ);

    // Strictly right-handed rotation basis (det = +1) smoothly slerped for silky cornering
    const basis = computeRightHandedForwardBasis(frame);
    this.vRight.set(basis.xAxis.x, basis.xAxis.y, basis.xAxis.z);
    this.vUp.set(basis.yAxis.x, basis.yAxis.y, basis.yAxis.z);
    this.vFwd.set(basis.zAxis.x, basis.zAxis.y, basis.zAxis.z);
    this.mBasis.makeBasis(this.vRight, this.vUp, this.vFwd);
    this.targetRiderQuat.setFromRotationMatrix(this.mBasis);

    if (!this.riderQuatInitialized) {
      this.cyclist.root.quaternion.copy(this.targetRiderQuat);
      this.riderQuatInitialized = true;
    } else {
      const quatAlpha = 1 - Math.exp(-12 * dtSec);
      this.cyclist.root.quaternion.slerp(this.targetRiderQuat, quatAlpha);
    }

    const zone = getPowerZoneForWatts(this.smoothPowerW, this.telemetry.ftp);
    const zoneHex = parseInt(zone.color.replace('#', ''), 16);

    this.cyclist.update({
      bank:bankAngle(this.road.sampleFrame(this.visualDistanceM-5).tangent,this.road.sampleFrame(this.visualDistanceM+5).tangent,this.smoothSpeedKmh),
      dtSec,
      cadenceRpm: this.smoothCadenceRpm,
      speedKmh: this.smoothSpeedKmh,
      powerW: this.smoothPowerW,
      ftp: this.telemetry.ftp,
      gradePct: frame.gradePct,
      zoneColorHex: zoneHex,
      isNight: this.config.timeOfDay === 'night',
    });

    this.road.updateChevrons(this.visualDistanceM, this.elapsedSec);
    this.env.updateCenter(riderX, riderY, riderZ);

    // In Online Mode, 100% of bots come directly from the Go server (WORLD_BOT_COUNT=1500 / RoboPacer).
    // Local client-side bots (`this.bots`) are strictly DISABLED in Online Mode and ONLY used in Offline Mode!
    const onlineState = useOnlineStore.getState();
    const isOnlineMode = onlineState.sessionMode === 'online';
    const inOnlineRoom = isOnlineMode && Boolean(onlineState.activeRoomId);
    const isOpenWorldRoom =
      inOnlineRoom &&
      Boolean(onlineState.activeRoomId?.startsWith('world:')) &&
      Boolean(this.road.isCanonicalBandung);
    const hasLiveFeed =
      inOnlineRoom &&
      onlineState.wsState === 'connected' &&
      (onlineState.onlineBots.length > 0 || onlineState.onlineRiders.length > 0);
    const openWorldOrigin = isOpenWorldRoom ? this.road.worldOrigin : undefined;

    if (this.remoteRiders) {
      if (hasLiveFeed) {
        // CRITICAL: Only sync when a genuinely NEW WebSocket batch arrived!
        // Calling syncFromServer at 60 FPS with stale arrays previously overwrote lastUpdateMs
        // every 16ms, disabling dead-reckoning and causing surge-brake-surge jerky peloton motion!
        if (onlineState.lastBatchSeq !== this.lastSyncedBatchSeq) {
          this.lastSyncedBatchSeq = onlineState.lastBatchSeq;
          this.remoteRiders.syncFromServer(
            onlineState.onlineBots,
            onlineState.onlineRiders,
            onlineState.user?.id,
            onlineState.lastBatchRecvPerfMs || nowMs,
          );
        }
      } else if (!inOnlineRoom && this.lastSyncedBatchSeq !== -1) {
        this.lastSyncedBatchSeq = -1;
        this.remoteRiders.syncFromServer([], [], undefined, nowMs);
      }
      // Note: while inOnlineRoom && wsState === 'reconnecting', we do NOT wipe entries immediately;
      // remoteRiders.update() smoothly dead-reckons & fades out stale riders (4s..8s) until reconnect!
      this.remoteRiders.update({
        dtSec,
        road: this.road,
        playerDistanceM: this.visualDistanceM,
        isNight: this.config.timeOfDay === 'night',
        windHeadwindMs: onlineState.liveAero.headwindMs,
        windCrosswindMs: onlineState.liveAero.crosswindMs,
        openWorldGps: openWorldOrigin
          ? {
              enabled: true,
              origin: openWorldOrigin,
              playerX: riderX,
              playerY: riderY,
              playerZ: riderZ,
              playerElevationM: frame.elevationM,
            }
          : null,
      });
    }

    const showLocalBots = !isOnlineMode;
    if (this.bots) {
      this.bots.group.visible = showLocalBots;
      if (showLocalBots) {
        this.bots.update({
          dtSec,
          elapsedSec: this.elapsedSec,
          playerDistanceM: this.visualDistanceM,
          playerLaneM: laneOffset,
          isNight: this.config.timeOfDay === 'night',
          road: this.road,
        });
      }
    }

    // Emit nearby riders snapshot at ~2 Hz for HUD leaderboard without React churn
    if (this.onNearbyRiders && this.elapsedSec - this.lastNearbyEmitSec >= 0.45) {
      this.lastNearbyEmitSec = this.elapsedSec;
      if (isOnlineMode) {
        const totalM = this.road.totalDistanceM;
        const isLoop = this.road.loopable;
        const wrapDelta = (targetM: number) => {
          let d = targetM - this.visualDistanceM;
          if (isLoop && totalM > 1) {
            const half = totalM * 0.5;
            d = (((d + half) % totalM) + totalM) % totalM - half;
          }
          return d;
        };
        const computeSignedDeltaM = (
          targetDistM: number,
          lat?: number,
          lon?: number,
          ele?: number,
        ): number => {
          if (openWorldOrigin && lat !== undefined && lon !== undefined && (lat !== 0 || lon !== 0)) {
            const wp = gpsToWorld3D(lat, lon, ele ?? frame.elevationM, openWorldOrigin);
            const dx = wp.x - riderX;
            const dz = wp.z - riderZ;
            const horizDist = Math.hypot(dx, dz);
            const along = dx * frame.tangent.x + dz * frame.tangent.z;
            return along >= 0 ? horizDist : -horizDist;
          }
          return wrapDelta(targetDistM);
        };
        const merged: NearbyRiderEntry[] = [
          {
            id: 'player',
            name: this.config.riderName || 'You',
            role: 'player' as const,
            isPlayer: true,
            deltaM: 0,
            gapSec: 0,
            wPerKg: this.smoothPowerW / Math.max(35, this.config.weightKg ?? 70),
            jerseyColor: this.config.jerseyColor,
          },
          ...(hasLiveFeed
            ? [
                ...onlineState.onlineBots.map((b) => {
                  const dm = computeSignedDeltaM(b.d, b.lat, b.lon, b.ele);
                  return {
                    id: b.uid,
                    name: b.name,
                    role: (b.role === 'pacer' ? 'pacer' : 'rider') as NearbyRiderEntry['role'],
                    isPlayer: false,
                    deltaM: Math.round(dm),
                    gapSec: Number((dm / Math.max(2, this.smoothSpeedKmh / 3.6)).toFixed(1)),
                    wPerKg: b.wkg,
                    jerseyColor: b.jersey,
                  };
                }),
                ...onlineState.onlineRiders
                  .filter((r) => r.uid !== onlineState.user?.id)
                  .map((r) => {
                    const dm = computeSignedDeltaM(r.d, r.lat, r.lon, r.ele);
                    return {
                      id: r.uid,
                      name: r.name,
                      role: 'rider' as NearbyRiderEntry['role'],
                      isPlayer: false,
                      deltaM: Math.round(dm),
                      gapSec: Number((dm / Math.max(2, this.smoothSpeedKmh / 3.6)).toFixed(1)),
                      wPerKg: r.wkg,
                      jerseyColor: r.jersey,
                    };
                  }),
              ]
            : []),
        ]
          .sort((a, b) => Math.abs(a.deltaM) - Math.abs(b.deltaM))
          .slice(0, 12)
          .sort((a, b) => b.deltaM - a.deltaM);
        this.onNearbyRiders(merged);
      } else if (this.bots) {
        const nearby = this.bots.getNearbyRiders({
          name: this.config.riderName || 'You',
          distanceM: this.visualDistanceM,
          speedKmh: this.smoothSpeedKmh,
          powerW: this.smoothPowerW,
          weightKg: this.config.weightKg ?? 70,
          jerseyColor: this.config.jerseyColor,
        });
        this.onNearbyRiders(nearby);
      }
    }

    // 3. Smooth frame-rate-independent dynamic FOV & camera tracking
    const mode = this.config.cameraMode;
    const targetFov =
      mode === 'pov'
        ? 60 + Math.min(3.5, this.smoothSpeedKmh * 0.06)
        : mode === 'low'
          ? 54 + Math.min(4.5, this.smoothSpeedKmh * 0.07)
          : mode === 'aero'
            ? 52 + Math.min(4.2, this.smoothSpeedKmh * 0.065)
            : mode === 'center'
              ? 48 + Math.min(3.2, this.smoothSpeedKmh * 0.045)
              : mode === 'drone'
                ? 45 + Math.min(2.0, this.smoothSpeedKmh * 0.03)
                : 46 + Math.min(3.0, this.smoothSpeedKmh * 0.045);

    if (Math.abs(this.camera.fov - targetFov) > 0.03) {
      this.camera.fov = expDamp(this.camera.fov, targetFov, 4.2, dtSec);
      this.camera.updateProjectionMatrix();
    }

    if (mode === 'pov') {
      this.desiredCamPos.set(
        riderX + frame.tangent.x * 0.54 + frame.up.x * 1.44,
        riderY + frame.tangent.y * 0.54 + frame.up.y * 1.44,
        riderZ + frame.tangent.z * 0.54 + frame.up.z * 1.44,
      );
      this.desiredLookAt.set(
        riderX + frame.tangent.x * 24 + frame.up.x * 1.12,
        riderY + frame.tangent.y * 24 + frame.up.y * 1.12,
        riderZ + frame.tangent.z * 24 + frame.up.z * 1.12,
      );
    } else if (mode === 'center') {
      // Elevated symmetrical dead-center rear view directly behind the rider so road ahead is wide open
      this.desiredCamPos.set(
        riderX - frame.tangent.x * 3.45 + frame.up.x * 2.15,
        riderY - frame.tangent.y * 3.45 + frame.up.y * 2.15,
        riderZ - frame.tangent.z * 3.45 + frame.up.z * 2.15,
      );
      this.desiredLookAt.set(
        riderX + frame.tangent.x * 20 + frame.up.x * 1.15,
        riderY + frame.tangent.y * 20 + frame.up.y * 1.15,
        riderZ + frame.tangent.z * 20 + frame.up.z * 1.15,
      );
    } else if (mode === 'high') {
      // High rear broadcast peloton view for reading upcoming climbs & sweeping curves
      this.desiredCamPos.set(
        riderX - frame.tangent.x * 5.2 + frame.up.x * 3.25,
        riderY - frame.tangent.y * 5.2 + frame.up.y * 3.25,
        riderZ - frame.tangent.z * 5.2 + frame.up.z * 3.25,
      );
      this.desiredLookAt.set(
        riderX + frame.tangent.x * 26 + frame.up.x * 1.05,
        riderY + frame.tangent.y * 26 + frame.up.y * 1.05,
        riderZ + frame.tangent.z * 26 + frame.up.z * 1.05,
      );
    } else if (mode === 'low') {
      // Dramatic low rear-wheel & drivetrain pro angle
      this.desiredCamPos.set(
        riderX - frame.tangent.x * 1.95 + frame.right.x * 0.56 + frame.up.x * 0.58,
        riderY - frame.tangent.y * 1.95 + frame.right.y * 0.56 + frame.up.y * 0.58,
        riderZ - frame.tangent.z * 1.95 + frame.right.z * 0.56 + frame.up.z * 0.58,
      );
      this.desiredLookAt.set(
        riderX + frame.tangent.x * 10 - frame.right.x * 0.08 + frame.up.x * 0.96,
        riderY + frame.tangent.y * 10 - frame.right.y * 0.08 + frame.up.y * 0.96,
        riderZ + frame.tangent.z * 10 - frame.right.z * 0.08 + frame.up.z * 0.96,
      );
    } else if (mode === 'side') {
      this.desiredCamPos.set(
        riderX + frame.right.x * 3.55 + frame.tangent.x * 0.35 + frame.up.x * 1.32,
        riderY + frame.right.y * 3.55 + frame.tangent.y * 0.35 + frame.up.y * 1.32,
        riderZ + frame.right.z * 3.55 + frame.tangent.z * 0.35 + frame.up.z * 1.32,
      );
      this.desiredLookAt.set(
        riderX + frame.up.x * 0.94,
        riderY + frame.up.y * 0.94,
        riderZ + frame.up.z * 0.94,
      );
    } else if (mode === 'front') {
      // Broadcast moto front-facing camera looking back at the rider
      this.desiredCamPos.set(
        riderX + frame.tangent.x * 3.35 + frame.right.x * 0.38 + frame.up.x * 1.38,
        riderY + frame.tangent.y * 3.35 + frame.right.y * 0.38 + frame.up.y * 1.38,
        riderZ + frame.tangent.z * 3.35 + frame.right.z * 0.38 + frame.up.z * 1.38,
      );
      this.desiredLookAt.set(
        riderX - frame.tangent.x * 1.5 + frame.up.x * 1.08,
        riderY - frame.tangent.y * 1.5 + frame.up.y * 1.08,
        riderZ - frame.tangent.z * 1.5 + frame.up.z * 1.08,
      );
    } else if (mode === 'drone') {
      // Sweeping elevated helicopter/drone aerial angle centered behind the road with rider locked dead-center
      const sway = Math.sin(this.elapsedSec * 0.22) * 1.8;
      this.desiredCamPos.set(
        riderX - frame.tangent.x * 8.6 + frame.right.x * sway + frame.up.x * 7.2,
        riderY - frame.tangent.y * 8.6 + frame.right.y * sway + frame.up.y * 7.2,
        riderZ - frame.tangent.z * 8.6 + frame.right.z * sway + frame.up.z * 7.2,
      );
      this.desiredLookAt.set(
        riderX + frame.up.x * 0.95,
        riderY + frame.up.y * 0.95,
        riderZ + frame.up.z * 0.95,
      );
    } else if (mode === 'aero') {
      this.desiredCamPos.set(
        riderX - frame.tangent.x * 2.55 + frame.right.x * 0.68 + frame.up.x * 1.24,
        riderY - frame.tangent.y * 2.55 + frame.right.y * 0.68 + frame.up.y * 1.24,
        riderZ - frame.tangent.z * 2.55 + frame.right.z * 0.68 + frame.up.z * 1.24,
      );
      this.desiredLookAt.set(
        riderX + frame.tangent.x * 13 + frame.up.x * 1.02,
        riderY + frame.tangent.y * 13 + frame.up.y * 1.02,
        riderZ + frame.tangent.z * 13 + frame.up.z * 1.02,
      );
    } else {
      const intro = 1 - THREE.MathUtils.smoothstep(this.visualDistanceM, 920, 1000);
      const chaseDistance = 2.95 + 2.15 * intro;
      const chaseHeight = 1.48 + 0.43 * intro;
      const aimHeight = 1.12 - 0.84 * intro;
      this.desiredCamPos.set(
        riderX - frame.tangent.x * chaseDistance - frame.right.x * 0.62 + frame.up.x * chaseHeight,
        riderY - frame.tangent.y * chaseDistance - frame.right.y * 0.62 + frame.up.y * chaseHeight,
        riderZ - frame.tangent.z * chaseDistance - frame.right.z * 0.62 + frame.up.z * chaseHeight,
      );
      this.desiredLookAt.set(
        riderX + frame.tangent.x * 16.5 + frame.right.x * 0.48 + frame.up.x * aimHeight,
        riderY + frame.tangent.y * 16.5 + frame.right.y * 0.48 + frame.up.y * aimHeight,
        riderZ + frame.tangent.z * 16.5 + frame.right.z * 0.48 + frame.up.z * aimHeight,
      );
    }

    if (!this.cameraPosInitialized || mode === 'pov') {
      this.camera.position.copy(this.desiredCamPos);
      this.smoothLookAt.copy(this.desiredLookAt);
      this.cameraPosInitialized = true;
    } else {
      const posLambda = mode === 'drone' ? 14.0 : 8.5;
      const lookLambda = mode === 'drone' ? 28.0 : 10.5;
      const posAlpha = 1 - Math.exp(-posLambda * dtSec);
      const lookAlpha = 1 - Math.exp(-lookLambda * dtSec);
      this.camera.position.lerp(this.desiredCamPos, posAlpha);
      this.smoothLookAt.lerp(this.desiredLookAt, lookAlpha);
    }

    this.camera.lookAt(this.smoothLookAt);
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    this.canvas.removeEventListener('webglcontextlost', this.onContextLostBound);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestoredBound);
    this.road?.dispose();
    this.env?.dispose();
    this.bots?.dispose();
    this.remoteRiders?.dispose();
    this.cyclist.dispose();
    this.envRenderTarget?.dispose();
    this.renderer.dispose();
  }
}
