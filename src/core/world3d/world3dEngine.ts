import * as THREE from 'three';
import type {
  CameraAngleMode,
  GraphicsQuality,
  Route,
  WorldTimeOfDay,
} from '../../types/cycling';
import { buildRoad3DVisual, type Road3DVisual } from './routeTo3dSpline';
import { createCyclistRig3D, type CyclistRig3D } from './cyclistRig3d';
import { buildEnvironment3D, type Environment3D } from './environment3d';
import { getPowerZoneForWatts } from '../zones';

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
  jerseyColor: string;
  bikeColor: string;
}

/**
 * Self-contained 60 FPS Three.js Virtual Cycling World Engine.
 * Runs outside React's render loop for rock-steady frame times and clean WebGL disposal.
 */
export class World3DEngine {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private cyclist: CyclistRig3D;

  private road: Road3DVisual | null = null;
  private env: Environment3D | null = null;
  private activeRouteId = '';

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

  // Smooth 60Hz interpolated visual distance between 1Hz telemetry ticks
  private visualDistanceM = 0;
  private rafId: number | null = null;
  private lastTimeMs = 0;
  private elapsedSec = 0;
  private cameraPosInitialized = false;

  // Reusable math objects (zero GC allocations per frame)
  private mBasis = new THREE.Matrix4();
  private vRight = new THREE.Vector3();
  private vUp = new THREE.Vector3();
  private vFwd = new THREE.Vector3();
  private desiredCamPos = new THREE.Vector3();
  private desiredLookAt = new THREE.Vector3();
  private smoothLookAt = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement, initialRoute: Route, config: World3DConfig) {
    this.config = { ...config };

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: config.quality !== 'low',
      powerPreference: 'high-performance',
    });
    this.renderer.shadowMap.enabled = config.quality !== 'low';
    this.renderer.shadowMap.type =
      config.quality === 'high' ? THREE.PCFSoftShadowMap : THREE.BasicShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.2, 1400);

    this.cyclist = createCyclistRig3D(config.jerseyColor, config.bikeColor);
    this.scene.add(this.cyclist.root);

    this.loadRoute(initialRoute);
    this.applyQuality(config.quality);
    this.startLoop();
  }

  loadRoute(route: Route): void {
    const sig = `${route.id}:${route.points.length}:${route.totalDistanceM}`;
    if (sig === this.activeRouteId) return;
    this.activeRouteId = sig;

    if (this.road) {
      this.scene.remove(this.road.group);
      this.road.dispose();
    }
    if (this.env) {
      this.scene.remove(this.env.group);
      this.env.dispose();
    }

    this.road = buildRoad3DVisual(route);
    this.scene.add(this.road.group);

    this.env = buildEnvironment3D(route, this.road, this.config.quality);
    this.scene.add(this.env.group);
    this.env.applyTimeOfDay(this.scene, this.config.timeOfDay, this.config.quality);

    this.visualDistanceM = this.telemetry.distanceM;
    this.cameraPosInitialized = false;
  }

  updateTelemetry(next: World3DLiveTelemetry): void {
    // Re-sync visual distance if jumped (reset, new route, U-turn, reroute)
    if (Math.abs(next.distanceM - this.visualDistanceM) > 35 || !next.isRunning) {
      this.visualDistanceM = next.distanceM;
    }
    this.telemetry = { ...next };
  }

  updateConfig(patch: Partial<World3DConfig>): void {
    const prevQuality = this.config.quality;
    const prevTime = this.config.timeOfDay;
    this.config = { ...this.config, ...patch };

    if (patch.jerseyColor || patch.bikeColor) {
      this.cyclist.setColors(this.config.jerseyColor, this.config.bikeColor);
    }
    if (patch.quality && patch.quality !== prevQuality) {
      this.applyQuality(this.config.quality);
    }
    if ((patch.timeOfDay && patch.timeOfDay !== prevTime) || (patch.quality && patch.quality !== prevQuality)) {
      this.env?.applyTimeOfDay(this.scene, this.config.timeOfDay, this.config.quality);
    }
  }

  private applyQuality(q: GraphicsQuality): void {
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const targetRatio = q === 'low' ? 1 : q === 'medium' ? Math.min(dpr, 1.5) : Math.min(dpr, 2);
    this.renderer.setPixelRatio(targetRatio);
    this.renderer.shadowMap.enabled = q !== 'low';
  }

  resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  private startLoop(): void {
    this.lastTimeMs = performance.now();
    const tick = (nowMs: number) => {
      this.rafId = requestAnimationFrame(tick);
      const dtSec = Math.min(0.08, Math.max(0.001, (nowMs - this.lastTimeMs) / 1000));
      this.lastTimeMs = nowMs;
      this.elapsedSec += dtSec;
      this.renderFrame(dtSec);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private renderFrame(dtSec: number): void {
    if (!this.road || !this.env) return;

    // Smoothly advance visual distance at 60 FPS matching live speed & pulling gently toward exact telemetry distance
    if (this.telemetry.isRunning) {
      this.visualDistanceM += (this.telemetry.speedKmh / 3.6) * dtSec;
      this.visualDistanceM += (this.telemetry.distanceM - this.visualDistanceM) * Math.min(1, dtSec * 2.5);
    } else {
      this.visualDistanceM = this.telemetry.distanceM;
    }

    const frame = this.road.sampleFrame(this.visualDistanceM);
    const laneOffset = 1.35; // Ride cleanly in right lane

    const riderX = frame.position.x + frame.right.x * laneOffset;
    const riderY = frame.position.y + frame.right.y * laneOffset;
    const riderZ = frame.position.z + frame.right.z * laneOffset;

    this.cyclist.root.position.set(riderX, riderY, riderZ);

    // Orient bike flush to road tangent (+Z forward) and up vector (+Y up)
    this.vRight.set(frame.right.x, frame.right.y, frame.right.z);
    this.vUp.set(frame.up.x, frame.up.y, frame.up.z);
    this.vFwd.set(frame.tangent.x, frame.tangent.y, frame.tangent.z);
    this.mBasis.makeBasis(this.vRight, this.vUp, this.vFwd);
    this.cyclist.root.quaternion.setFromRotationMatrix(this.mBasis);

    const zone = getPowerZoneForWatts(this.telemetry.powerW, this.telemetry.ftp);
    const zoneHex = parseInt(zone.color.replace('#', ''), 16);

    this.cyclist.update({
      dtSec,
      cadenceRpm: this.telemetry.cadenceRpm,
      speedKmh: this.telemetry.speedKmh,
      powerW: this.telemetry.powerW,
      ftp: this.telemetry.ftp,
      gradePct: frame.gradePct,
      zoneColorHex: zoneHex,
      isNight: this.config.timeOfDay === 'night',
    });

    // Update animated road gradient chevrons & moving horizon/sun
    this.road.updateChevrons(this.visualDistanceM, this.elapsedSec);
    this.env.updateCenter(riderX, riderY, riderZ);

    // Compute target camera position & look-at based on selected angle
    const mode = this.config.cameraMode;
    if (mode === 'pov') {
      // First-person cockpit from just above handlebar
      this.desiredCamPos.set(
        riderX + frame.tangent.x * 0.55 + frame.up.x * 1.48,
        riderY + frame.tangent.y * 0.55 + frame.up.y * 1.48,
        riderZ + frame.tangent.z * 0.55 + frame.up.z * 1.48,
      );
      this.desiredLookAt.set(
        riderX + frame.tangent.x * 18 + frame.up.x * 1.1,
        riderY + frame.tangent.y * 18 + frame.up.y * 1.1,
        riderZ + frame.tangent.z * 18 + frame.up.z * 1.1,
      );
    } else if (mode === 'side') {
      // Side profile camera showing IK leg cadence & incline angle
      this.desiredCamPos.set(
        riderX + frame.right.x * 4.4 + frame.tangent.x * 0.8 + frame.up.x * 1.5,
        riderY + frame.right.y * 4.4 + frame.tangent.y * 0.8 + frame.up.y * 1.5,
        riderZ + frame.right.z * 4.4 + frame.tangent.z * 0.8 + frame.up.z * 1.5,
      );
      this.desiredLookAt.set(riderX, riderY + 1.0, riderZ);
    } else if (mode === 'aero') {
      // Low close chase cam for speed sensation
      this.desiredCamPos.set(
        riderX - frame.tangent.x * 3.1 + frame.right.x * 0.5 + frame.up.x * 1.45,
        riderY - frame.tangent.y * 3.1 + frame.right.y * 0.5 + frame.up.y * 1.45,
        riderZ - frame.tangent.z * 3.1 + frame.right.z * 0.5 + frame.up.z * 1.45,
      );
      this.desiredLookAt.set(
        riderX + frame.tangent.x * 11 + frame.up.x * 1.1,
        riderY + frame.tangent.y * 11 + frame.up.y * 1.1,
        riderZ + frame.tangent.z * 11 + frame.up.z * 11 * 0 + frame.up.z * 1.1,
      );
    } else {
      // Classic Zwift-style elevated third-person Chase Cam
      this.desiredCamPos.set(
        riderX - frame.tangent.x * 5.2 + frame.up.x * 2.55,
        riderY - frame.tangent.y * 5.2 + frame.up.y * 2.55,
        riderZ - frame.tangent.z * 5.2 + frame.up.z * 2.55,
      );
      this.desiredLookAt.set(
        riderX + frame.tangent.x * 10 + frame.up.x * 1.25,
        riderY + frame.tangent.y * 10 + frame.up.y * 1.25,
        riderZ + frame.tangent.z * 10 + frame.up.z * 1.25,
      );
    }

    if (!this.cameraPosInitialized || mode === 'pov') {
      this.camera.position.copy(this.desiredCamPos);
      this.smoothLookAt.copy(this.desiredLookAt);
      this.cameraPosInitialized = true;
    } else {
      const damping = Math.min(1, dtSec * 6.5);
      this.camera.position.lerp(this.desiredCamPos, damping);
      this.smoothLookAt.lerp(this.desiredLookAt, damping);
    }

    this.camera.lookAt(this.smoothLookAt);
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.road?.dispose();
    this.env?.dispose();
    this.cyclist.dispose();
    this.renderer.dispose();
  }
}
