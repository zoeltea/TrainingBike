import * as THREE from 'three';
import type { GraphicsQuality } from '../../types/cycling';
import type { OnlineBotSnapshot, OnlineRiderSnapshot } from '../online/realtimeClient';
import {bankAngle} from './kinematics';
import {unpackAppearance} from '../garage/catalog';
import { createCyclistRig3D, type CyclistRig3D } from './cyclistRig3d';
import { computeRightHandedForwardBasis } from './kinematics';
import type { Road3DVisual } from './routeTo3dSpline';
import { gpsToWorld3D, headingDegToXZBasis, type WorldOriginSpec } from './worldOrigin';

export interface UnifiedRemoteEntry {
  app?:number[];
  uid: string;
  name: string;
  badge: 'PACER' | 'BOT' | 'LIVE' | 'SIM';
  wkg: number;
  powerW: number;
  distanceM: number;
  speedKmh: number;
  cadenceRpm: number;
  gradePct: number;
  laneOffsetM: number;
  jerseyColor: string;
  bikeColor: string;
  lat?: number;
  lon?: number;
  ele?: number;
  hdg?: number;
  /** Monotonic performance.now() timestamp when position last changed (anchor for dead-reckoning) */
  lastPosChangeMs: number;
  /** Monotonic performance.now() timestamp when rider was last present in a fresh WS batch */
  lastPacketSeenMs: number;
}

export function signedLoopDeltaM(
  targetM: number,
  originM: number,
  totalM: number,
  loopable: boolean,
): number {
  let d = targetM - originM;
  if (loopable && totalM > 1) {
    const half = totalM * 0.5;
    d = (((d + half) % totalM) + totalM) % totalM - half;
  }
  return d;
}

export interface RemotePllStepResult {
  visualDistM: number;
  visualSpeedMs: number;
  hardSnapped: boolean;
}

/**
 * Smooth monotonic Phase-Locked Loop (PLL) for 60 FPS remote cyclist & peloton bot motion.
 * Advances each rider continuously at their smoothed speed between 2-4 Hz WS packets and
 * gently trims phase error without ever slamming brakes, reversing, or surge-stopping.
 */
export function stepRemoteRiderDistancePLL(params: {
  visualDistM: number;
  visualSpeedMs: number;
  serverDistM: number;
  serverSpeedKmh: number;
  elapsedSincePosChangeSec: number;
  dtSec: number;
  totalDistanceM: number;
  loopable: boolean;
}): RemotePllStepResult {
  const {
    visualDistM,
    visualSpeedMs,
    serverDistM,
    serverSpeedKmh,
    elapsedSincePosChangeSec,
    dtSec,
    totalDistanceM,
    loopable,
  } = params;

  const rawSpeedMs = Math.max(0, serverSpeedKmh / 3.6);
  const clampedElapsed = Math.min(2.2, Math.max(0, elapsedSincePosChangeSec));
  const nextSpeedMs =
    visualSpeedMs + (rawSpeedMs - visualSpeedMs) * (1 - Math.exp(-5.0 * dtSec));

  let extrapolatedM = serverDistM + rawSpeedMs * clampedElapsed;
  if (loopable && totalDistanceM > 1) {
    extrapolatedM = ((extrapolatedM % totalDistanceM) + totalDistanceM) % totalDistanceM;
  }

  const phaseErrM = signedLoopDeltaM(extrapolatedM, visualDistM, totalDistanceM, loopable);
  if (Math.abs(phaseErrM) > 45) {
    return {
      visualDistM: extrapolatedM,
      visualSpeedMs: rawSpeedMs,
      hardSnapped: true,
    };
  }

  let nextDistM = visualDistM;
  if (nextSpeedMs > 0.15) {
    const maxBrake = nextSpeedMs * 0.22;
    const maxCatchup = nextSpeedMs * 0.35 + 1.5;
    const corrSpeedMs = Math.max(-maxBrake, Math.min(maxCatchup, phaseErrM * 1.35));
    const effectiveSpeedMs = Math.max(0, nextSpeedMs + corrSpeedMs);
    nextDistM += effectiveSpeedMs * dtSec;
  } else {
    nextDistM += phaseErrM * (1 - Math.exp(-4.0 * dtSec));
  }

  if (loopable && totalDistanceM > 1) {
    nextDistM = ((nextDistM % totalDistanceM) + totalDistanceM) % totalDistanceM;
  }

  return {
    visualDistM: nextDistM,
    visualSpeedMs: nextSpeedMs,
    hardSnapped: false,
  };
}

interface PooledRemoteActor {
  appearanceKey?: string;
  shadowEnabled: boolean;
  uid: string;
  badge: UnifiedRemoteEntry['badge'];
  rig: CyclistRig3D;
  beacon: THREE.Mesh;
  label: THREE.Sprite;
  labelCanvas: HTMLCanvasElement;
  labelTex: THREE.CanvasTexture;
  lastLabelKey: string;
  visualDistM: number;
  visualSpeedMs: number;
  visualX: number;
  visualY: number;
  visualZ: number;
  gpsPosReady: boolean;
  laneM: number;
  quatReady: boolean;
  active: boolean;
}

function drawBadgeSprite(
  canvas: HTMLCanvasElement,
  tex: THREE.CanvasTexture,
  name: string,
  badge: UnifiedRemoteEntry['badge'],
  wkg: number,
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = badge === 'PACER' ? 'rgba(15,23,42,0.92)' : 'rgba(12,13,15,0.82)';
  ctx.beginPath();
  ctx.roundRect(8, 8, canvas.width - 16, canvas.height - 16, 14);
  ctx.fill();

  const accent =
    badge === 'PACER'
      ? '#eab308'
      : badge === 'LIVE'
        ? '#10b981'
        : badge === 'SIM'
          ? '#94a3b8'
          : '#38bdf8';

  ctx.strokeStyle = accent;
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = accent;
  ctx.font = 'bold 20px monospace';
  ctx.fillText(badge, 24, 38);

  ctx.fillStyle = '#f4f4f2';
  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.fillText(name.slice(0, 14), 104, 38);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '19px monospace';
  ctx.fillText(`${wkg.toFixed(1)} W/kg`, 24, 66);

  tex.needsUpdate = true;
}

export interface OpenWorldGpsContext {
  enabled: boolean;
  origin: WorldOriginSpec;
  playerX: number;
  playerY: number;
  playerZ: number;
  playerElevationM: number;
}

export interface RemoteRiders3D {
  group: THREE.Group;
  syncFromServer: (
    bots: OnlineBotSnapshot[],
    humans: OnlineRiderSnapshot[],
    selfUid?: string,
    batchPerfMs?: number,
  ) => void;
  update: (params: {
    dtSec: number;
    road: Road3DVisual;
    playerDistanceM: number;
    isNight: boolean;
    windHeadwindMs: number;
    windCrosswindMs: number;
    openWorldGps?: OpenWorldGpsContext | null;
  }) => void;
  setQuality: (q: GraphicsQuality) => void;
  getDraftCandidates: () => Array<{ id: string; distanceM: number; laneOffsetM: number; speedKmh: number }>;
  dispose: () => void;
}

const POOL_SIZE_MAP: Record<GraphicsQuality, number> = {
  low: 16,
  medium: 30,
  high: 44, // 8 permanent bots + up to 36 human riders simultaneously!
};

export function createRemoteRiders3D(quality: GraphicsQuality): RemoteRiders3D {
  const group = new THREE.Group();
  let currentQuality: GraphicsQuality = quality;
  let maxPool = POOL_SIZE_MAP[quality] ?? 30;
  const entries = new Map<string, UnifiedRemoteEntry>();
  const actors: PooledRemoteActor[] = [];

  // Shared lightweight beacon column geometry for RoboPacer leader
  const beaconGeo = new THREE.CylinderGeometry(0.18, 0.35, 6.0, 8, 1, true);
  const beaconMat = new THREE.MeshBasicMaterial({
    color: 0xeab308,
    transparent: true,
    opacity: 0.24,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  // Reusable math objects (zero GC)
  const vRight = new THREE.Vector3();
  const vUp = new THREE.Vector3();
  const vFwd = new THREE.Vector3();
  const mBasis = new THREE.Matrix4();
  const targetQuat = new THREE.Quaternion();

  // Lightweight 3D wind streak lines around camera/rider
  const STREAK_COUNT = 28;
  const streakPositions = new Float32Array(STREAK_COUNT * 6);
  const streakGeo = new THREE.BufferGeometry();
  streakGeo.setAttribute('position', new THREE.BufferAttribute(streakPositions, 3));
  const streakMat = new THREE.LineBasicMaterial({
    color: 0xe2e8f0,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
  });
  const windStreaks = new THREE.LineSegments(streakGeo, streakMat);
  group.add(windStreaks);
  const streakSeeds = Array.from({ length: STREAK_COUNT }, () => ({
    x: (Math.random() - 0.5) * 18,
    y: 0.6 + Math.random() * 4.5,
    z: (Math.random() - 0.5) * 28,
  }));

  let frameTick = 0;

  function ensureActorPool() {
    while (actors.length < maxPool) {
      const rig = createCyclistRig3D('#06b6d4', '#1f2937', {}, false, true, false);
      rig.root.visible = false;

      const beacon = new THREE.Mesh(beaconGeo, beaconMat.clone());
      beacon.position.y = 3.2;
      beacon.visible = false;
      rig.root.add(beacon);

      const labelCanvas = document.createElement('canvas');
      labelCanvas.width = 320;
      labelCanvas.height = 84;
      const labelTex = new THREE.CanvasTexture(labelCanvas);
      labelTex.colorSpace = THREE.SRGBColorSpace;
      const labelMat = new THREE.SpriteMaterial({
        map: labelTex,
        transparent: true,
        depthTest: true,
        depthWrite: false,
      });
      const label = new THREE.Sprite(labelMat);
      label.scale.set(1.5, 0.39, 1);
      label.position.set(0, 2.24, 0);
      rig.root.add(label);

      group.add(rig.root);
      actors.push({
        shadowEnabled: false,
        uid: '',
        badge: 'BOT',
        rig,
        beacon,
        label,
        labelCanvas,
        labelTex,
        lastLabelKey: '',
        visualDistM: 0,
        visualSpeedMs: 0,
        visualX: 0,
        visualY: 0,
        visualZ: 0,
        gpsPosReady: false,
        laneM: 1.0,
        quatReady: false,
        active: false,
      });
    }
  }

  ensureActorPool();

  return {
    group,

    syncFromServer(bots, humans, selfUid, batchPerfMs) {
      const recvMs = batchPerfMs ?? performance.now();
      const seen = new Set<string>();

      if (bots.length === 0 && humans.length === 0) {
        entries.clear();
        return;
      }

      for (const b of bots) {
        seen.add(b.uid);
        const prev = entries.get(b.uid);
        const gpsMoved =
          b.lat !== undefined &&
          b.lon !== undefined &&
          (!prev || prev.lat === undefined || Math.abs(b.lat - prev.lat) > 1e-6 || Math.abs(b.lon - prev.lon!) > 1e-6);
        const posChanged = !prev || Math.abs(b.d - prev.distanceM) > 0.005 || gpsMoved || b.v < 0.5;
        entries.set(b.uid, {
          uid: b.uid, app:b.app,
          name: b.name,
          badge: b.role === 'pacer' ? 'PACER' : 'BOT',
          wkg: b.wkg,
          powerW: b.w,
          distanceM: b.d,
          speedKmh: b.v,
          cadenceRpm: b.rpm,
          gradePct: b.g,
          laneOffsetM: b.lane,
          jerseyColor: b.jersey,
          bikeColor: b.bike,
          lat: b.lat,
          lon: b.lon,
          ele: b.ele,
          hdg: b.hdg,
          lastPosChangeMs: posChanged ? recvMs : prev.lastPosChangeMs,
          lastPacketSeenMs: recvMs,
        });
      }

      for (const h of humans) {
        if (selfUid && h.uid === selfUid) continue;
        seen.add(h.uid);
        const prev = entries.get(h.uid);
        // Human clients send telemetry at ~1 Hz while Hub broadcasts at 4 Hz:
        // preserve lastPosChangeMs when distance & GPS haven't changed yet so dead-reckoning stays continuous!
        const gpsMoved =
          h.lat !== undefined &&
          h.lon !== undefined &&
          (!prev || prev.lat === undefined || Math.abs(h.lat - prev.lat) > 1e-6 || Math.abs(h.lon - prev.lon!) > 1e-6);
        const posChanged = !prev || Math.abs(h.d - prev.distanceM) > 0.005 || gpsMoved || h.v < 0.5;
        entries.set(h.uid, {
          uid: h.uid, app:h.app,
          name: h.name,
          badge: h.src === 'virtual_simulator' ? 'SIM' : 'LIVE',
          wkg: h.wkg,
          powerW: h.w,
          distanceM: h.d,
          speedKmh: h.v,
          cadenceRpm: h.rpm,
          gradePct: h.g,
          laneOffsetM: h.lane,
          jerseyColor: h.jersey,
          bikeColor: h.bike,
          lat: h.lat,
          lon: h.lon,
          ele: h.ele,
          hdg: h.hdg,
          lastPosChangeMs: posChanged ? recvMs : prev.lastPosChangeMs,
          lastPacketSeenMs: recvMs,
        });
      }

      for (const [k, v] of entries) {
        if (!seen.has(k) && recvMs - v.lastPacketSeenMs > 8000) {
          entries.delete(k);
        }
      }
    },

    update({ dtSec, road, playerDistanceM, isNight, windHeadwindMs, windCrosswindMs, openWorldGps }) {
      const now = performance.now();
      for (const [k, v] of entries) {
        if (now - v.lastPacketSeenMs > 8000) {
          entries.delete(k);
        }
      }
      const useGpsMode = Boolean(openWorldGps?.enabled);
      const distMetricForSort = (e: UnifiedRemoteEntry): number => {
        if (useGpsMode && openWorldGps && e.lat !== undefined && e.lon !== undefined) {
          const p = gpsToWorld3D(e.lat, e.lon, e.ele ?? openWorldGps.playerElevationM, openWorldGps.origin);
          return Math.hypot(p.x - openWorldGps.playerX, p.z - openWorldGps.playerZ);
        }
        return Math.abs(signedLoopDeltaM(e.distanceM, playerDistanceM, road.totalDistanceM, road.loopable));
      };

      const sorted = Array.from(entries.values())
        .sort((a, b) => {
          // Prioritize RoboPacer leader, then nearest riders to player (real GPS distance in open-world!)
          if (a.badge === 'PACER' && b.badge !== 'PACER') return -1;
          if (b.badge === 'PACER' && a.badge !== 'PACER') return 1;
          return distMetricForSort(a) - distMetricForSort(b);
        })
        .slice(0, maxPool);

      const usedActors = new Set<number>();
      for (let i = 0; i < actors.length; i++) {
        actors[i].active = false;
      }

      const shownLabels: Array<{ x: number; z: number; dist: number; lane: number }> = [];
      let shownBotLabels = 0;
      frameTick++;

      // 100% Blender Modular GLB for every online peloton rider (shared GPU geometry!)
      // Shadow casting is limited to nearby high-quality riders to keep 60 FPS locked even at 44 riders.
      const allowRemoteShadow = currentQuality === 'high';

      for (const e of sorted) {
        let idx = actors.findIndex((a) => a.uid === e.uid);
        if (idx === -1) {
          idx = actors.findIndex((_, i) => !usedActors.has(i));
          if (idx === -1) break;
          actors[idx].uid = e.uid;
          actors[idx].visualDistM = e.distanceM;
          actors[idx].visualSpeedMs = Math.max(0, e.speedKmh / 3.6);
          actors[idx].gpsPosReady = false;
          actors[idx].laneM = e.laneOffsetM;
          actors[idx].quatReady = false;
          actors[idx].shadowEnabled = false;
        }
        usedActors.add(idx);
        const actor = actors[idx];
        const rawDistToPlayer = distMetricForSort(e);
        const wantShadow = allowRemoteShadow && rawDistToPlayer <= 26;
        const key = [e.jerseyColor, e.bikeColor, e.app].join('|');
        if (actor.appearanceKey !== key) {
          actor.rig.root.removeFromParent();
          actor.rig.dispose();
          actor.rig = createCyclistRig3D(
            e.jerseyColor,
            e.bikeColor,
            unpackAppearance(e.app, e.bikeColor),
            false,
            true,
            wantShadow,
          );
          actor.rig.root.add(actor.label, actor.beacon);
          group.add(actor.rig.root);
          actor.quatReady = false;
          actor.shadowEnabled = wantShadow;
          actor.appearanceKey = key;
        } else if (actor.shadowEnabled !== wantShadow) {
          actor.shadowEnabled = wantShadow;
          actor.rig.root.traverse((obj) => {
            if ((obj as THREE.Mesh).isMesh && obj !== actor.beacon) {
              obj.castShadow = wantShadow;
            }
          });
        }
        actor.active = true;
        actor.badge = e.badge;
        actor.laneM += (e.laneOffsetM - actor.laneM) * (1 - Math.exp(-3.5 * dtSec));

        let distToPlayer = rawDistToPlayer;
        let bankRad = 0;

        if (useGpsMode && openWorldGps && e.lat !== undefined && e.lon !== undefined) {
          // Open-World Real GPS 3D Projection + 2D Vector Dead-Reckoning (works regardless of start hub!)
          const hdg = e.hdg ?? 0;
          const basis2d = headingDegToXZBasis(hdg);
          const rawSpeedMs = Math.max(0, e.speedKmh / 3.6);
          actor.visualSpeedMs += (rawSpeedMs - actor.visualSpeedMs) * (1 - Math.exp(-5.0 * dtSec));
          const elapsedSec = Math.min(2.2, Math.max(0, (now - e.lastPosChangeMs) / 1000));
          const baseWorld = gpsToWorld3D(
            e.lat,
            e.lon,
            e.ele ?? openWorldGps.playerElevationM,
            openWorldGps.origin,
          );
          const extraM = rawSpeedMs * elapsedSec;
          const targetX = baseWorld.x + basis2d.fx * extraM + basis2d.rx * actor.laneM;
          const targetZ = baseWorld.z + basis2d.fz * extraM + basis2d.rz * actor.laneM;
          const gradeSlope = (e.gradePct || 0) / 100;
          const targetY = baseWorld.y + extraM * gradeSlope * openWorldGps.origin.eleScale;

          if (
            !actor.gpsPosReady ||
            Math.hypot(targetX - actor.visualX, targetZ - actor.visualZ) > 45
          ) {
            actor.visualX = targetX;
            actor.visualY = targetY;
            actor.visualZ = targetZ;
            actor.gpsPosReady = true;
            actor.quatReady = false;
          } else {
            const alpha = 1 - Math.exp(-8.5 * dtSec);
            actor.visualX += (targetX - actor.visualX) * alpha;
            actor.visualY += (targetY - actor.visualY) * alpha;
            actor.visualZ += (targetZ - actor.visualZ) * alpha;
          }

          actor.rig.root.visible = true;
          actor.rig.root.position.set(actor.visualX, actor.visualY, actor.visualZ);

          // Orthonormal right-handed 3D basis from real compass heading + grade slope
          const slopeY = Math.max(-0.28, Math.min(0.28, gradeSlope * openWorldGps.origin.eleScale));
          const tLen = Math.hypot(basis2d.fx, slopeY, basis2d.fz) || 1;
          const tangent = { x: basis2d.fx / tLen, y: slopeY / tLen, z: basis2d.fz / tLen };
          const right = { x: basis2d.rx, y: 0, z: basis2d.rz };
          const up = {
            x: right.y * tangent.z - right.z * tangent.y,
            y: right.z * tangent.x - right.x * tangent.z,
            z: right.x * tangent.y - right.y * tangent.x,
          };
          const basis = computeRightHandedForwardBasis({
            position: { x: actor.visualX, y: actor.visualY, z: actor.visualZ },
            tangent,
            right,
            up,
            gradePct: e.gradePct,
            elevationM: e.ele ?? openWorldGps.playerElevationM,
          });
          vRight.set(basis.xAxis.x, basis.xAxis.y, basis.xAxis.z);
          vUp.set(basis.yAxis.x, basis.yAxis.y, basis.yAxis.z);
          vFwd.set(basis.zAxis.x, basis.zAxis.y, basis.zAxis.z);
          mBasis.makeBasis(vRight, vUp, vFwd);
          targetQuat.setFromRotationMatrix(mBasis);
          if (!actor.quatReady) {
            actor.rig.root.quaternion.copy(targetQuat);
            actor.quatReady = true;
          } else {
            actor.rig.root.quaternion.slerp(targetQuat, 1 - Math.exp(-10 * dtSec));
          }
          distToPlayer = Math.hypot(
            actor.visualX - openWorldGps.playerX,
            actor.visualZ - openWorldGps.playerZ,
          );
        } else {
          // Fixed-Route 1D Phase-Locked Loop (Peloton / Group Ride / Fixed World Route)
          const pll = stepRemoteRiderDistancePLL({
            visualDistM: actor.visualDistM,
            visualSpeedMs: actor.visualSpeedMs,
            serverDistM: e.distanceM,
            serverSpeedKmh: e.speedKmh,
            elapsedSincePosChangeSec: (now - e.lastPosChangeMs) / 1000,
            dtSec,
            totalDistanceM: road.totalDistanceM,
            loopable: road.loopable,
          });
          actor.visualDistM = pll.visualDistM;
          actor.visualSpeedMs = pll.visualSpeedMs;
          if (pll.hardSnapped) {
            actor.quatReady = false;
          }

          const frame = road.sampleFrame(actor.visualDistM);
          actor.visualX = frame.position.x + frame.right.x * actor.laneM;
          actor.visualY = frame.position.y + frame.right.y * actor.laneM;
          actor.visualZ = frame.position.z + frame.right.z * actor.laneM;
          actor.rig.root.visible = true;
          actor.rig.root.position.set(actor.visualX, actor.visualY, actor.visualZ);

          const basis = computeRightHandedForwardBasis(frame);
          vRight.set(basis.xAxis.x, basis.xAxis.y, basis.xAxis.z);
          vUp.set(basis.yAxis.x, basis.yAxis.y, basis.yAxis.z);
          vFwd.set(basis.zAxis.x, basis.zAxis.y, basis.zAxis.z);
          mBasis.makeBasis(vRight, vUp, vFwd);
          targetQuat.setFromRotationMatrix(mBasis);
          if (!actor.quatReady) {
            actor.rig.root.quaternion.copy(targetQuat);
            actor.quatReady = true;
          } else {
            actor.rig.root.quaternion.slerp(targetQuat, 1 - Math.exp(-10 * dtSec));
          }
          distToPlayer = Math.abs(
            signedLoopDeltaM(actor.visualDistM, playerDistanceM, road.totalDistanceM, road.loopable),
          );
          bankRad = bankAngle(
            road.sampleFrame(actor.visualDistM - 5).tangent,
            road.sampleFrame(actor.visualDistM + 5).tangent,
            e.speedKmh,
          );
        }

        // 2-tier LOD + smooth opacity fade-out when packets go stale (4s..8s on disconnect)
        const ageMs = now - e.lastPacketSeenMs;
        const fadeAlpha = ageMs <= 4000 ? 1 : Math.max(0, 1 - (ageMs - 4000) / 4000);

        // Anti-overlap nameplate policy: always show RoboPacer (elevated above pack),
        // show LIVE humans cleanly, and limit escort bot pills to nearest 3 within 24m without collision
        let showLabel = false;
        if (fadeAlpha > 0.05) {
          if (e.badge === 'PACER') {
            showLabel = distToPlayer < 95;
            actor.label.scale.set(1.72, 0.44, 1);
            actor.label.position.set(0, 2.52, 0);
          } else if (e.badge === 'LIVE' || e.badge === 'SIM') {
            const collides =
              distToPlayer > 14 &&
              shownLabels.some((s) => Math.hypot(actor.visualX - s.x, actor.visualZ - s.z) < 3.2);
            showLabel = distToPlayer < 75 && !collides;
            actor.label.scale.set(1.5, 0.39, 1);
            actor.label.position.set(0, 2.24, 0);
          } else {
            const collides = shownLabels.some(
              (s) => Math.hypot(actor.visualX - s.x, actor.visualZ - s.z) < 4.2,
            );
            showLabel = distToPlayer < 26 && shownBotLabels < 3 && !collides;
            actor.label.scale.set(1.32, 0.34, 1);
            actor.label.position.set(0, actor.laneM > 1.15 ? 2.22 : 2.02, 0);
            if (showLabel) shownBotLabels++;
          }
        }
        if (showLabel) {
          shownLabels.push({ x: actor.visualX, z: actor.visualZ, dist: actor.visualDistM, lane: actor.laneM });
        }

        actor.label.visible = showLabel;
        (actor.label.material as THREE.SpriteMaterial).opacity = fadeAlpha * 0.94;
        if (actor.label.visible) {
          const lKey = `${e.name}:${e.badge}:${e.wkg.toFixed(1)}`;
          if (actor.lastLabelKey !== lKey) {
            actor.lastLabelKey = lKey;
            drawBadgeSprite(actor.labelCanvas, actor.labelTex, e.name, e.badge, e.wkg);
          }
        }

        actor.beacon.visible = e.badge === 'PACER' && fadeAlpha > 0.05;
        if (actor.beacon.visible) {
          const bm = actor.beacon.material as THREE.MeshBasicMaterial;
          bm.color.set(e.jerseyColor);
          bm.opacity = 0.24 * fadeAlpha;
        }

        // Update skeletal animation at 60Hz when close (<=48m) and 30Hz when far (>48m) for steady FPS
        if (distToPlayer <= 48 || ((frameTick + idx) & 1) === 0) {
          const animDt = distToPlayer <= 48 ? dtSec : dtSec * 2;
          actor.rig.update({
            bank: bankRad,
            dtSec: animDt,
            cadenceRpm: e.cadenceRpm,
            speedKmh: actor.visualSpeedMs * 3.6,
            powerW: e.powerW,
            ftp: 220,
            gradePct: e.gradePct,
            zoneColorHex: parseInt(e.jerseyColor.replace('#', '') || '06b6d4', 16),
            isNight,
          });
        }
      }

      for (const a of actors) {
        if (!a.active) {
          a.rig.root.visible = false;
        }
      }

      // Animate lightweight 3D wind streaks when wind >= 1.5 m/s (~5.4 km/h)
      const windMag = Math.hypot(windHeadwindMs, windCrosswindMs);
      if (windMag >= 1.5) {
        streakMat.opacity = Math.min(0.42, (windMag - 1.2) * 0.055);
        const pf = road.sampleFrame(playerDistanceM);
        const posAttr = streakGeo.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < STREAK_COUNT; i++) {
          const sd = streakSeeds[i];
          sd.z -= (windHeadwindMs * 2.2 + 4) * dtSec;
          sd.x -= windCrosswindMs * 2.2 * dtSec;
          if (sd.z < -12) sd.z = 16;
          if (sd.z > 18) sd.z = -10;
          if (sd.x < -10) sd.x = 10;
          if (sd.x > 10) sd.x = -10;

          const baseX = pf.position.x + pf.right.x * sd.x + pf.tangent.x * sd.z + pf.up.x * sd.y;
          const baseY = pf.position.y + pf.right.y * sd.x + pf.tangent.y * sd.z + pf.up.y * sd.y;
          const baseZ = pf.position.z + pf.right.z * sd.x + pf.tangent.z * sd.z + pf.up.z * sd.y;
          const len = 0.8 + windMag * 0.14;
          const dirX = pf.tangent.x * (windHeadwindMs / (windMag + 0.01)) + pf.right.x * (windCrosswindMs / (windMag + 0.01));
          const dirZ = pf.tangent.z * (windHeadwindMs / (windMag + 0.01)) + pf.right.z * (windCrosswindMs / (windMag + 0.01));
          const idx = i * 6;
          streakPositions[idx] = baseX;
          streakPositions[idx + 1] = baseY;
          streakPositions[idx + 2] = baseZ;
          streakPositions[idx + 3] = baseX - dirX * len;
          streakPositions[idx + 4] = baseY;
          streakPositions[idx + 5] = baseZ - dirZ * len;
        }
        posAttr.needsUpdate = true;
      } else {
        streakMat.opacity = 0;
      }
    },

    setQuality(q) {
      currentQuality = q;
      maxPool = POOL_SIZE_MAP[q] ?? 30;
      ensureActorPool();
    },

    getDraftCandidates() {
      return Array.from(entries.values()).map((e) => ({
        id: e.uid,
        distanceM: e.distanceM,
        laneOffsetM: e.laneOffsetM,
        speedKmh: e.speedKmh,
      }));
    },

    dispose() {
      for (const a of actors) {
        a.rig.dispose();
        (a.beacon.material as THREE.Material).dispose();
        a.labelTex.dispose();
        (a.label.material as THREE.Material).dispose();
      }
      beaconGeo.dispose();
      beaconMat.dispose();
      streakGeo.dispose();
      streakMat.dispose();
    },
  };
}
