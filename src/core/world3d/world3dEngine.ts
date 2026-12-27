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
import { computeRightHandedForwardBasis } from './kinematics';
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
      config.quality === 'high' ? THREE.PCFSoftShadowMap : THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.2, 1600);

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

    // Strictly right-handed rotation basis (det = +1) so cyclist local +Z faces FORWARD along +tangent!
    const basis = computeRightHandedForwardBasis(frame);
    this.vRight.set(basis.xAxis.x, basis.xAxis.y, basis.xAxis.z);
    this.vUp.set(basis.yAxis.x, basis.yAxis.y, basis.yAxis.z);
    this.vFwd.set(basis.zAxis.x, basis.zAxis.y, basis.zAxis.z);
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
    const targetFov =
      mode === 'pov'
        ? 62
        : mode === 'aero'
          ? 56 + Math.min(5, this.telemetry.speedKmh * 0.08)
          : 50 + Math.min(3.5, this.telemetry.speedKmh * 0.05);
    if (Math.abs(this.camera.fov - targetFov) > 0.1) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dtSec * 3.5);
      this.camera.updateProjectionMatrix();
    }

    if (mode === 'pov') {
      // First-person cockpit from just above handlebar looking straight down the road
      this.desiredCamPos.set(
        riderX + frame.tangent.x * 0.55 + frame.up.x * 1.46,
        riderY + frame.tangent.y * 0.55 + frame.up.y * 1.46,
        riderZ + frame.tangent.z * 0.55 + frame.up.z * 1.46,
      );
      this.desiredLookAt.set(
        riderX + frame.tangent.x * 22 + frame.up.x * 1.15,
        riderY + frame.tangent.y * 22 + frame.up.y * 1.15,
        riderZ + frame.tangent.z * 22 + frame.up.z * 1.15,
      );
    } else if (mode === 'side') {
      // Right-side drivetrain profile camera showing IK leg cadence & road gradient
      this.desiredCamPos.set(
        riderX + frame.right.x * 3.6 + frame.tangent.x * 0.4 + frame.up.x * 1.35,
        riderY + frame.right.y * 3.6 + frame.tangent.y * 0.4 + frame.up.y * 1.35,
        riderZ + frame.right.z * 3.6 + frame.tangent.z * 0.4 + frame.up.z * 1.35,
      );
      this.desiredLookAt.set(riderX, riderY + 0.95, riderZ);
    } else if (mode === 'aero') {
      // Low dramatic pro-peloton rear-right chase angle
      this.desiredCamPos.set(
        riderX - frame.tangent.x * 2.65 + frame.right.x * 0.72 + frame.up.x * 1.25,
        riderY - frame.tangent.y * 2.65 + frame.right.y * 0.72 + frame.up.y * 1.25,
        riderZ - frame.tangent.z * 2.65 + frame.right.z * 0.72 + frame.up.z * 1.25,
      );
      this.desiredLookAt.set(
        riderX + frame.tangent.x * 12 + frame.up.x * 1.05,
        riderY + frame.tangent.y * 12 + frame.up.y * 1.05,
        riderZ + frame.tangent.z * 12 + frame.up.z * 1.05,
      );
    } else {
      // Cinematic 3/4 rear-left Chase Cam (closely matches mockup framing: hero cyclist + sweeping road & mountains!)
      this.desiredCamPos.set(
        riderX - frame.tangent.x * 3.35 - frame.right.x * 0.58 + frame.up.x * 1.62,
        riderY - frame.tangent.y * 3.35 - frame.right.y * 0.58 + frame.up.y * 1.62,
        riderZ - frame.tangent.z * 3.35 - frame.right.z * 0.58 + frame.up.z * 1.62,
      );
      this.desiredLookAt.set(
        riderX + frame.tangent.x * 14 + frame.right.x * 0.35 + frame.up.x * 1.12,
        riderY + frame.tangent.y * 14 + frame.right.y * 0.35 + frame.up.y * 1.12,
        riderZ + frame.tangent.z * 14 + frame.right.z * 0.35 + frame.up.z * 1.12,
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
