import { useEffect, useRef, useState } from 'react';
import * as T from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createCyclistRig3D, type CyclistRig3D } from '../core/world3d/cyclistRig3d';
import { preloadCoreGlbAssets } from '../core/world3d/glbAssetLoader';
import { packAppearance } from '../core/garage/catalog';
import type { RiderProfile } from '../types/cycling';

const VIEWS = ['Samping Kanan', 'Zoom RD & Drivetrain', '3/4 Belakang', 'Depan'] as const;
const MODES = ['Kayuh · 85 RPM', 'Standing Climb', 'Diam'] as const;

export function GaragePreview3D({ profile }: { profile: RiderProfile }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const rider = useRef<CyclistRig3D | null>(null);
  const scene = useRef<T.Scene | null>(null);
  const switchView = useRef<(index: number) => void>(() => {});
  const [mode, setMode] = useState(0);
  const [view, setView] = useState(0);
  const [rigReady, setRigReady] = useState(false);
  const motion = useRef(mode);

  useEffect(() => {
    motion.current = mode;
  }, [mode]);

  useEffect(() => {
    preloadCoreGlbAssets();
    const node = canvas.current!;
    const renderer = new T.WebGLRenderer({ canvas: node, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;

    const room = new T.Scene();
    scene.current = room;

    const env = new RoomEnvironment();
    const generator = new T.PMREMGenerator(renderer);
    const target = generator.fromScene(env, 0.04);
    room.environment = target.texture;
    room.environmentIntensity = 0.92;
    env.dispose();
    generator.dispose();

    const camera = new T.PerspectiveCamera(34, 1, 0.02, 30);
    const controls = new OrbitControls(camera, node);
    controls.enablePan = false;
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.24;
    controls.maxDistance = 6.5;
    controls.maxPolarAngle = Math.PI * 0.52;

    // Studio 3-point lighting with crisp directional shadows across drivetrain & floor
    const keyLight = new T.DirectionalLight(0xfff6ea, 2.3);
    keyLight.position.set(-3.2, 4.4, 2.2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 12;
    const s = 1.8;
    keyLight.shadow.camera.left = -s;
    keyLight.shadow.camera.right = s;
    keyLight.shadow.camera.top = s;
    keyLight.shadow.camera.bottom = -s;
    keyLight.shadow.bias = -0.0004;
    room.add(keyLight);

    const rimLight = new T.DirectionalLight(0xa8d1ff, 2.2);
    rimLight.position.set(2.6, 2.0, -2.0);
    room.add(rimLight);

    const fillLight = new T.HemisphereLight(0xeef6ff, 0x1d222a, 0.85);
    room.add(fillLight);

    // Sleek studio turntable floor disc + Signal Vermilion calibration ring
    const floorGeo = new T.CylinderGeometry(1.48, 1.54, 0.04, 64);
    const floorMat = new T.MeshStandardMaterial({
      color: 0x181c22,
      roughness: 0.72,
      metalness: 0.22,
    });
    const floorDisc = new T.Mesh(floorGeo, floorMat);
    floorDisc.position.y = -0.02;
    floorDisc.receiveShadow = true;
    room.add(floorDisc);

    const ringGeo = new T.RingGeometry(1.41, 1.44, 64);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new T.MeshBasicMaterial({
      color: 0xf05423,
      transparent: true,
      opacity: 0.45,
      side: T.DoubleSide,
    });
    const floorRing = new T.Mesh(ringGeo, ringMat);
    floorRing.position.y = 0.002;
    room.add(floorRing);

    let active = 0;
    switchView.current = (index) => {
      active = index;
      const isDrivetrainZoom = index === 1;
      if (isDrivetrainZoom) {
        // Heroic macro close-up directly framing the Rear Derailleur, spinning pulleys, cassette & chain!
        controls.target.set(-0.04, 0.275, -0.38);
      } else {
        controls.target.set(0, 0.78, 0.02);
      }
      const dist = (isDrivetrainZoom ? 0.66 : 2.95) * Math.max(1, 1.15 / camera.aspect);
      const directions: Array<[number, number, number]> = [
        [-1, 0.06, 0.04],   // Samping Kanan (Drivetrain + Downtube Decal)
        [-1, 0.14, -0.14],  // Zoom RD & Drivetrain
        [-0.78, 0.34, -1],  // 3/4 Belakang (Riding view)
        [0.08, 0.14, 1],    // Depan (Helmet, eyewear, hijab/hair, cockpit/aerobar)
      ];
      const dir = directions[index] ?? directions[0];
      camera.position
        .set(dir[0], dir[1], dir[2])
        .normalize()
        .multiplyScalar(dist)
        .add(controls.target);
      controls.update();
    };

    const observer = new ResizeObserver(() => {
      const { clientWidth: w, clientHeight: h } = node;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      switchView.current(active);
    });
    observer.observe(node);

    let last = performance.now();
    renderer.setAnimationLoop((now) => {
      const dtSec = Math.min(0.06, (now - last) / 1000);
      last = now;
      const still = motion.current === 2;
      const standing = motion.current === 1;
      rider.current?.update({
        dtSec,
        cadenceRpm: still ? 0 : 85,
        speedKmh: still ? 0 : 32,
        powerW: still ? 0 : standing ? 350 : 195,
        ftp: 250,
        gradePct: standing ? 9.8 : 0,
        standing,
        isNight: false,
        zoneColorHex: 0,
      });
      controls.update();
      renderer.render(room, camera);
    });

    return () => {
      observer.disconnect();
      renderer.setAnimationLoop(null);
      controls.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      target.dispose();
      renderer.dispose();
      scene.current = null;
    };
  }, []);

  // Only rebuild the studio rig when visual appearance actually changes
  const visualKey = `${profile.jerseyColor ?? ''}|${profile.bikeColor ?? ''}|${packAppearance(profile).join(',')}`;
  useEffect(() => {
    let cancelled = false;
    const rig = createCyclistRig3D(profile.jerseyColor, profile.bikeColor, profile, false, true, true);
    rider.current = rig;
    scene.current?.add(rig.root);
    if (rig.isReady()) {
      setRigReady(true);
    } else {
      setRigReady(false);
      void rig.ready.then(() => {
        if (!cancelled) setRigReady(true);
      });
    }
    return () => {
      cancelled = true;
      rig.root.removeFromParent();
      rig.dispose();
      rider.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visualKey]);

  return (
    <div className="rounded-xl overflow-hidden border border-white/10 bg-[#12151a]">
      <div className="relative">
        <canvas
          aria-label="Studio sepeda 360 derajat"
          ref={canvas}
          className="block w-full h-[340px] lg:h-[430px] touch-none cursor-grab active:cursor-grabbing"
          style={{ background: 'radial-gradient(ellipse at 50% 48%, #3c444f, #1d2229 60%, #101318)' }}
        />
        <div
          aria-hidden={rigReady}
          className={`pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-[#12151a]/95 transition-opacity duration-200 ${
            rigReady ? 'opacity-0' : 'opacity-100'
          }`}
        >
          <div className="w-6 h-6 border-2 border-[#f05423] border-t-transparent rounded-full animate-spin" />
          <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-400">
            Memuat model 3D…
          </div>
        </div>
        <div className="pointer-events-none absolute top-3 left-3 px-2.5 py-1 rounded-md bg-black/55 border border-white/10 text-[10px] font-mono uppercase tracking-wider text-zinc-300">
          Drag 360° · Scroll Zoom
        </div>
        <div className="pointer-events-none absolute top-3 right-3 flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-black/60 border border-white/10 text-[10px] font-mono uppercase tracking-wider text-zinc-200">
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400" />
          Blender GLB · 100% Modular
        </div>
      </div>
      <div className="p-3 space-y-2 border-t border-white/[0.07]">
        {[VIEWS, MODES].map((options, row) => (
          <div key={row} className="flex flex-wrap gap-1.5">
            {options.map((option, i) => (
              <button
                key={option}
                type="button"
                aria-pressed={(row ? mode : view) === i}
                className="rounded-md px-2.5 py-1.5 text-xs font-medium text-zinc-300 bg-white/[0.03] border border-white/[0.06] hover:border-white/20 aria-pressed:bg-[#f05423]/15 aria-pressed:border-[#f05423]/50 aria-pressed:text-[#ff7b52] transition-colors cursor-pointer"
                onClick={() => {
                  if (row) setMode(i);
                  else {
                    setView(i);
                    switchView.current(i);
                  }
                }}
              >
                {option}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
