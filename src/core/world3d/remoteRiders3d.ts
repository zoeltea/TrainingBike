import * as THREE from 'three';
import type { GraphicsQuality } from '../../types/cycling';
import type { OnlineBotSnapshot, OnlineRiderSnapshot } from '../online/realtimeClient';
import { createCyclistRig3D, type CyclistRig3D } from './cyclistRig3d';
import { computeRightHandedForwardBasis } from './kinematics';
import type { Road3DVisual } from './routeTo3dSpline';

export interface UnifiedRemoteEntry {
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
  lastUpdateMs: number;
}

interface PooledRemoteActor {
  uid: string;
  badge: UnifiedRemoteEntry['badge'];
  rig: CyclistRig3D;
  beacon: THREE.Mesh;
  label: THREE.Sprite;
  labelCanvas: HTMLCanvasElement;
  labelTex: THREE.CanvasTexture;
  lastLabelKey: string;
  visualDistM: number;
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

export interface RemoteRiders3D {
  group: THREE.Group;
  syncFromServer: (bots: OnlineBotSnapshot[], humans: OnlineRiderSnapshot[], selfUid?: string) => void;
  update: (params: {
    dtSec: number;
    road: Road3DVisual;
    playerDistanceM: number;
    isNight: boolean;
    windHeadwindMs: number;
    windCrosswindMs: number;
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

  function ensureActorPool() {
    while (actors.length < maxPool) {
      const rig = createCyclistRig3D('#06b6d4', '#1f2937');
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
      const labelMat = new THREE.SpriteMaterial({ map: labelTex, transparent: true, depthTest: false });
      const label = new THREE.Sprite(labelMat);
      label.scale.set(2.1, 0.55, 1);
      label.position.set(0, 2.35, 0);
      rig.root.add(label);

      group.add(rig.root);
      actors.push({
        uid: '',
        badge: 'BOT',
        rig,
        beacon,
        label,
        labelCanvas,
        labelTex,
        lastLabelKey: '',
        visualDistM: 0,
        laneM: 1.0,
        quatReady: false,
        active: false,
      });
    }
  }

  ensureActorPool();

  return {
    group,

    syncFromServer(bots, humans, selfUid) {
      const now = performance.now();
      const seen = new Set<string>();

      for (const b of bots) {
        seen.add(b.uid);
        entries.set(b.uid, {
          uid: b.uid,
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
          lastUpdateMs: now,
        });
      }

      for (const h of humans) {
        if (selfUid && h.uid === selfUid) continue;
        seen.add(h.uid);
        entries.set(h.uid, {
          uid: h.uid,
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
          lastUpdateMs: now,
        });
      }

      // Immediately clear if stream intentionally disconnected (both empty) or prune stale > 8s
      if (bots.length === 0 && humans.length === 0) {
        for (const [k, v] of entries) {
          if (now - v.lastUpdateMs > 8000) {
            entries.delete(k);
          }
        }
      } else {
        for (const [k, v] of entries) {
          if (!seen.has(k) && now - v.lastUpdateMs > 8000) {
            entries.delete(k);
          }
        }
      }
    },

    update({ dtSec, road, playerDistanceM, isNight, windHeadwindMs, windCrosswindMs }) {
      const now = performance.now();
      for (const [k, v] of entries) {
        if (now - v.lastUpdateMs > 8000) {
          entries.delete(k);
        }
      }
      const sorted = Array.from(entries.values())
        .sort((a, b) => {
          // Prioritize RoboPacer leader, then nearest riders to player
          if (a.badge === 'PACER' && b.badge !== 'PACER') return -1;
          if (b.badge === 'PACER' && a.badge !== 'PACER') return 1;
          return Math.abs(a.distanceM - playerDistanceM) - Math.abs(b.distanceM - playerDistanceM);
        })
        .slice(0, maxPool);

      const usedActors = new Set<number>();
      for (let i = 0; i < actors.length; i++) {
        actors[i].active = false;
      }

      for (const e of sorted) {
        let idx = actors.findIndex((a) => a.uid === e.uid);
        if (idx === -1) {
          idx = actors.findIndex((_, i) => !usedActors.has(i));
          if (idx === -1) break;
          actors[idx].uid = e.uid;
          actors[idx].visualDistM = e.distanceM;
          actors[idx].laneM = e.laneOffsetM;
          actors[idx].quatReady = false;
          actors[idx].rig.setColors(e.jerseyColor, e.bikeColor);
        }
        usedActors.add(idx);
        const actor = actors[idx];
        actor.active = true;
        actor.badge = e.badge;

        // Dead-reckoning + smooth damping
        const elapsedSinceMs = Math.min(2.0, (now - e.lastUpdateMs) / 1000);
        const predictedM = e.distanceM + (e.speedKmh / 3.6) * elapsedSinceMs;
        if (Math.abs(predictedM - actor.visualDistM) > 40) {
          actor.visualDistM = predictedM;
          actor.quatReady = false;
        } else {
          actor.visualDistM += (predictedM - actor.visualDistM) * (1 - Math.exp(-5.0 * dtSec));
        }
        actor.laneM += (e.laneOffsetM - actor.laneM) * (1 - Math.exp(-6.0 * dtSec));

        const frame = road.sampleFrame(actor.visualDistM);
        actor.rig.root.visible = true;
        actor.rig.root.position.set(
          frame.position.x + frame.right.x * actor.laneM,
          frame.position.y + frame.right.y * actor.laneM,
          frame.position.z + frame.right.z * actor.laneM,
        );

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

        // 2-tier LOD + smooth opacity fade-out when packets go stale (4s..8s on disconnect)
        const ageMs = now - e.lastUpdateMs;
        const fadeAlpha = ageMs <= 4000 ? 1 : Math.max(0, 1 - (ageMs - 4000) / 4000);
        const distToPlayer = Math.abs(actor.visualDistM - playerDistanceM);
        actor.label.visible = fadeAlpha > 0.05 && (distToPlayer < 95 || e.badge === 'PACER');
        (actor.label.material as THREE.SpriteMaterial).opacity = fadeAlpha;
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

        actor.rig.update({
          dtSec,
          cadenceRpm: e.cadenceRpm,
          speedKmh: e.speedKmh,
          powerW: e.powerW,
          ftp: 220,
          gradePct: e.gradePct,
          zoneColorHex: parseInt(e.jerseyColor.replace('#', '') || '06b6d4', 16),
          isNight,
        });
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
