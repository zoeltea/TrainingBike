import { useEffect, useRef, useState } from 'react';
import type {
  BotPelotonDensity,
  CameraAngleMode,
  GraphicsQuality,
  Route,
  WorldTimeOfDay,
} from '../types/cycling';
import { World3DEngine } from '../core/world3d/world3dEngine';
import type { NearbyRiderEntry } from '../core/world3d/botPeloton3d';

interface CyclistScene3DProps {
  route: Route;
  distanceM: number;
  speedKmh: number;
  cadenceRpm: number;
  powerW: number;
  ftp: number;
  gradePct: number;
  isRunning: boolean;
  quality: GraphicsQuality;
  timeOfDay: WorldTimeOfDay;
  cameraMode: CameraAngleMode;
  botDensity: BotPelotonDensity;
  appearance?:import('../core/garage/catalog').RiderProfileAppearance;
  jerseyColor: string;
  bikeColor: string;
  riderName?: string;
  weightKg?: number;
  onNearbyRiders?: (entries: NearbyRiderEntry[]) => void;
}

export function CyclistScene3D({
  route,
  distanceM,
  speedKmh,
  cadenceRpm,
  powerW,
  ftp,
  gradePct,
  isRunning,
  quality,
  timeOfDay,
  cameraMode,
  botDensity,
  appearance,
  jerseyColor,
  bikeColor,
  riderName,
  weightKg,
  onNearbyRiders,
}: CyclistScene3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<World3DEngine | null>(null);
  const nearbyCallbackRef = useRef(onNearbyRiders);
  nearbyCallbackRef.current = onNearbyRiders;
  const [sceneReady, setSceneReady] = useState(false);

  // Mount Three.js engine once
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const engine = new World3DEngine(
      canvas,
      route,
      {
        quality,
        timeOfDay,
        cameraMode,
        botDensity,
        appearance,
        jerseyColor,
        bikeColor,
        riderName,
        weightKg,
      },
      (entries) => nearbyCallbackRef.current?.(entries),
      (ready) => setSceneReady(ready),
    );
    engine.updateTelemetry({
      distanceM,
      speedKmh,
      cadenceRpm,
      powerW,
      ftp,
      gradePct,
      isRunning,
    });
    engineRef.current = engine;

    const handleResize = () => {
      const rect = container.getBoundingClientRect();
      engine.resize(rect.width, rect.height);
    };
    handleResize();

    const ro = new ResizeObserver(handleResize);
    ro.observe(container);

    return () => {
      ro.disconnect();
      engine.dispose();
      engineRef.current = null;
    };
    // Re-initialize only when World3DEngine class updates (Vite HMR); runtime props & appearance sync via updateConfig below!
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [World3DEngine]);

  // Reload 3D spline when route changes or extends (e.g. Free Ride junction / U-turn / reroute)
  useEffect(() => {
    engineRef.current?.loadRoute(route);
  }, [route]);

  // Sync graphics quality, lighting time-of-day, camera angle, bot density, appearance, and colors
  useEffect(() => {
    engineRef.current?.updateConfig({
      quality,
      timeOfDay,
      cameraMode,
      botDensity,
      appearance,
      jerseyColor,
      bikeColor,
      riderName,
      weightKg,
    });
  }, [quality, timeOfDay, cameraMode, botDensity, appearance, jerseyColor, bikeColor, riderName, weightKg]);

  // Feed live telemetry smoothly into 60 FPS loop
  useEffect(() => {
    engineRef.current?.updateTelemetry({
      distanceM,
      speedKmh,
      cadenceRpm,
      powerW,
      ftp,
      gradePct,
      isRunning,
    });
  }, [distanceM, speedKmh, cadenceRpm, powerW, ftp, gradePct, isRunning]);

  return (
    <div ref={containerRef} className="w-full h-full relative bg-[#0c0d0f]">
      <canvas ref={canvasRef} className="w-full h-full block" />
      <div
        aria-hidden={sceneReady}
        className={`pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#0c0d0f] transition-opacity duration-300 ${
          sceneReady ? 'opacity-0' : 'opacity-100'
        }`}
      >
        <div className="w-7 h-7 border-2 border-[#f05423] border-t-transparent rounded-full animate-spin" />
        <div className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#8c919a]">
          Menyiapkan dunia 3D…
        </div>
      </div>
    </div>
  );
}
