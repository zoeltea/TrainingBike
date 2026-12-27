import { useEffect, useRef } from 'react';
import type {
  CameraAngleMode,
  GraphicsQuality,
  Route,
  WorldTimeOfDay,
} from '../types/cycling';
import { World3DEngine } from '../core/world3d/world3dEngine';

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
  jerseyColor: string;
  bikeColor: string;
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
  jerseyColor,
  bikeColor,
}: CyclistScene3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<World3DEngine | null>(null);

  // Mount Three.js engine once
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const engine = new World3DEngine(canvas, route, {
      quality,
      timeOfDay,
      cameraMode,
      jerseyColor,
      bikeColor,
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
    // Intentionally initialize WebGL once per mount; route/config/telemetry updates flow via refs below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reload 3D spline when route changes or extends (e.g. Free Ride junction / U-turn / reroute)
  useEffect(() => {
    engineRef.current?.loadRoute(route);
  }, [route]);

  // Sync graphics quality, lighting time-of-day, camera angle, and colors
  useEffect(() => {
    engineRef.current?.updateConfig({
      quality,
      timeOfDay,
      cameraMode,
      jerseyColor,
      bikeColor,
    });
  }, [quality, timeOfDay, cameraMode, jerseyColor, bikeColor]);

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
    </div>
  );
}
