import * as THREE from 'three';
import type { BotPelotonDensity, GraphicsQuality } from '../../types/cycling';
import { solveSpeedMs } from '../physics';
import { getPowerZoneForWatts } from '../zones';
import {bankAngle} from './kinematics';
import {botAppearance} from '../garage/catalog';
import { createCyclistRig3D, type CyclistRig3D } from './cyclistRig3d';
import { computeRightHandedForwardBasis, type RoadFrame3D } from './kinematics';
import type { Road3DVisual } from './routeTo3dSpline';

export type BotRole = 'pacer' | 'rider' | 'oncoming';

export interface BotCyclistProfile {
  id: string;
  name: string;
  role: BotRole;
  targetWkg: number;
  weightKg: number;
  baseCadenceRpm: number;
  jerseyColor: string;
  bikeColor: string;
  preferredLaneM: number; // + right lane (same dir), - left lane (oncoming)
  initialOffsetM: number;
}

export interface BotCyclistState {
  profile: BotCyclistProfile;
  distanceM: number;
  laneOffsetM: number;
  speedKmh: number;
  powerW: number;
  cadenceRpm: number;
  /** Smoothly interpolated world-space yaw/orientation seed */
  effortPhase: number;
  active: boolean;
}

export interface NearbyRiderEntry {
  id: string;
  name: string;
  role: BotRole | 'player';
  isPlayer: boolean;
  deltaM: number; // + ahead of player, - behind player
  gapSec: number; // signed seconds gap at current speed
  wPerKg: number;
  jerseyColor: string;
}

/**
 * Curated offline AI roster: RoboPacers + Bandung/Indonesian & International peloton + oncoming riders.
 */
export const BOT_ROSTER: BotCyclistProfile[] = [
  // 1. RoboPacer matched to moderate endurance/tempo climb (great visual rabbit right ahead!)
  {
    id: 'bot-pacer-25',
    name: 'PACER 2.5',
    role: 'pacer',
    targetWkg: 2.5,
    weightKg: 68,
    baseCadenceRpm: 86,
    jerseyColor: '#eab308',
    bikeColor: '#181b20',
    preferredLaneM: 0.45,
    initialOffsetM: 14,
  },
  // 2. Fellow rider slightly ahead on the right
  {
    id: 'bot-rina',
    name: 'Rina K.',
    role: 'rider',
    targetWkg: 2.15,
    weightKg: 58,
    baseCadenceRpm: 88,
    jerseyColor: '#06b6d4',
    bikeColor: '#1f2937',
    preferredLaneM: 2.05,
    initialOffsetM: 28,
  },
  // 3. Oncoming descender in opposite (left) lane!
  {
    id: 'bot-hendra-oncoming',
    name: 'Hendra T.',
    role: 'oncoming',
    targetWkg: 2.4,
    weightKg: 72,
    baseCadenceRpm: 84,
    jerseyColor: '#10b981',
    bikeColor: '#111827',
    preferredLaneM: -1.45,
    initialOffsetM: 88,
  },
  // 4. Rider drafting slightly behind player
  {
    id: 'bot-budi',
    name: 'Budi S.',
    role: 'rider',
    targetWkg: 2.75,
    weightKg: 71,
    baseCadenceRpm: 85,
    jerseyColor: '#3b82f6',
    bikeColor: '#1e293b',
    preferredLaneM: 0.35,
    initialOffsetM: -14,
  },
  // --- Medium (8 bots total) ---
  {
    id: 'bot-pacer-32',
    name: 'PACER 3.2',
    role: 'pacer',
    targetWkg: 3.2,
    weightKg: 66,
    baseCadenceRpm: 91,
    jerseyColor: '#ef4444',
    bikeColor: '#111317',
    preferredLaneM: 1.95,
    initialOffsetM: 52,
  },
  {
    id: 'bot-nadia',
    name: 'Nadia L.',
    role: 'rider',
    targetWkg: 1.85,
    weightKg: 55,
    baseCadenceRpm: 82,
    jerseyColor: '#ec4899',
    bikeColor: '#27272a',
    preferredLaneM: 2.25,
    initialOffsetM: 76,
  },
  {
    id: 'bot-andi',
    name: 'Andi P.',
    role: 'rider',
    targetWkg: 2.95,
    weightKg: 74,
    baseCadenceRpm: 87,
    jerseyColor: '#8b5cf6',
    bikeColor: '#18181b',
    preferredLaneM: 0.25,
    initialOffsetM: -32,
  },
  {
    id: 'bot-kenji-oncoming',
    name: 'Kenji T.',
    role: 'oncoming',
    targetWkg: 2.8,
    weightKg: 65,
    baseCadenceRpm: 88,
    jerseyColor: '#f97316',
    bikeColor: '#1e293b',
    preferredLaneM: -1.75,
    initialOffsetM: 165,
  },
  // --- Peloton (14 bots total) ---
  {
    id: 'bot-pacer-18',
    name: 'PACER 1.8',
    role: 'pacer',
    targetWkg: 1.8,
    weightKg: 70,
    baseCadenceRpm: 80,
    jerseyColor: '#22c55e',
    bikeColor: '#181b20',
    preferredLaneM: 2.15,
    initialOffsetM: -24,
  },
  {
    id: 'bot-fajar',
    name: 'Fajar M.',
    role: 'rider',
    targetWkg: 3.55,
    weightKg: 67,
    baseCadenceRpm: 93,
    jerseyColor: '#14b8a6',
    bikeColor: '#0f172a',
    preferredLaneM: 0.55,
    initialOffsetM: 102,
  },
  {
    id: 'bot-dina',
    name: 'Dina W.',
    role: 'rider',
    targetWkg: 2.35,
    weightKg: 57,
    baseCadenceRpm: 89,
    jerseyColor: '#f59e0b',
    bikeColor: '#1f2937',
    preferredLaneM: 1.75,
    initialOffsetM: 40,
  },
  {
    id: 'bot-surya',
    name: 'Surya R.',
    role: 'rider',
    targetWkg: 2.65,
    weightKg: 73,
    baseCadenceRpm: 84,
    jerseyColor: '#6366f1',
    bikeColor: '#18181b',
    preferredLaneM: 2.35,
    initialOffsetM: 128,
  },
  {
    id: 'bot-elena',
    name: 'Elena V.',
    role: 'rider',
    targetWkg: 3.1,
    weightKg: 60,
    baseCadenceRpm: 92,
    jerseyColor: '#0ea5e9',
    bikeColor: '#111827',
    preferredLaneM: 0.4,
    initialOffsetM: 64,
  },
  {
    id: 'bot-marcus-oncoming',
    name: 'Marcus B.',
    role: 'oncoming',
    targetWkg: 3.0,
    weightKg: 76,
    baseCadenceRpm: 86,
    jerseyColor: '#a855f7',
    bikeColor: '#1e293b',
    preferredLaneM: -1.25,
    initialOffsetM: 220,
  },
];

export function getBotCountForDensity(
  density: BotPelotonDensity,
  quality: GraphicsQuality = 'medium',
  isSoftwareGl = false,
): number {
  if (density === 'off') return 0;
  const requested = density === 'light' ? 4 : density === 'peloton' ? 14 : 8;
  if (isSoftwareGl) return Math.min(requested, 4);
  if (quality === 'low') return Math.min(requested, 5);
  return requested;
}

/**
 * Pure initialization of bot states positioned organically ahead, behind, and oncoming relative to player.
 */
export function createInitialBotStates(
  playerDistanceM: number,
  totalDistanceM: number,
  loopable: boolean,
  count: number,
): BotCyclistState[] {
  const safeTotal = Math.max(200, totalDistanceM);
  const clampedCount = Math.max(0, Math.min(BOT_ROSTER.length, count));

  return BOT_ROSTER.slice(0, clampedCount).map((profile, idx) => {
    let dist = playerDistanceM + profile.initialOffsetM;
    if (loopable) {
      dist = ((dist % safeTotal) + safeTotal) % safeTotal;
    } else {
      // Keep bots strictly inside valid route bounds when starting near 0m
      if (dist < 4) dist = Math.min(safeTotal - 20, playerDistanceM + 18 + idx * 14);
      if (dist > safeTotal - 10) dist = Math.max(10, safeTotal - 20 - idx * 12);
    }

    const basePower = Math.round(profile.targetWkg * profile.weightKg);
    return {
      profile,
      distanceM: dist,
      laneOffsetM: profile.preferredLaneM,
      speedKmh: profile.role === 'oncoming' ? 32 : 24,
      powerW: basePower,
      cadenceRpm: profile.baseCadenceRpm,
      effortPhase: idx * 1.37,
      active: true,
    };
  });
}

function signedLoopDelta(targetM: number, originM: number, totalM: number, loopable: boolean): number {
  let d = targetM - originM;
  if (loopable && totalM > 1) {
    const half = totalM * 0.5;
    d = ((d + half) % totalM + totalM) % totalM - half;
  }
  return d;
}

/**
 * Pure simulation step for all AI bots:
 * - Real cycling physics (solveSpeedMs) responsive to exact local road gradient
 * - Smooth lateral passing offset so bots never clip through the player
 * - Smart off-camera recycling so the road stays continuously lively across long climbs
 */
export function stepBotStates(
  bots: BotCyclistState[],
  params: {
    dtSec: number;
    elapsedSec: number;
    playerDistanceM: number;
    playerLaneM: number;
    totalDistanceM: number;
    loopable: boolean;
    sampleGradeAt: (distM: number) => number;
  },
): void {
  const { dtSec, elapsedSec, playerDistanceM, playerLaneM, totalDistanceM, loopable, sampleGradeAt } = params;
  const safeTotal = Math.max(200, totalDistanceM);

  for (let i = 0; i < bots.length; i++) {
    const bot = bots[i];
    const p = bot.profile;

    // 1. Live road grade (inverted for oncoming riders moving toward decreasing distance!)
    const rawGrade = sampleGradeAt(bot.distanceM);
    const effectiveGrade = p.role === 'oncoming' ? -rawGrade : rawGrade;

    // 2. Natural human effort undulation (Pacers hold steady ±2%; fellow riders vary ±11%)
    const wave =
      p.role === 'pacer'
        ? 1 + Math.sin(elapsedSec * 0.22 + bot.effortPhase) * 0.02
        : 1 +
          Math.sin(elapsedSec * 0.16 + bot.effortPhase) * 0.08 +
          Math.cos(elapsedSec * 0.41 + bot.effortPhase * 1.7) * 0.04;
    // Slight uphill grit boost (real cyclists push a bit harder on climbs)
    const climbBoost = effectiveGrade > 3 ? 1 + Math.min(0.14, (effectiveGrade - 3) * 0.018) : 1;
    const powerW = Math.max(70, Math.round(p.targetWkg * p.weightKg * wave * climbBoost));

    const speedMs = solveSpeedMs({
      powerW,
      gradePct: effectiveGrade,
      riderWeightKg: p.weightKg,
      bikeWeightKg: 8.2,
      cda: 0.31,
      crr: 0.004,
    });
    const speedKmh = Math.max(7, Math.min(62, speedMs * 3.6));

    // Realistic cadence adaptation on steeper climbs
    const climbCadenceDrop = effectiveGrade > 4 ? Math.min(14, (effectiveGrade - 4) * 1.8) : 0;
    const cadenceRpm = Math.round(
      Math.max(64, p.baseCadenceRpm - climbCadenceDrop + Math.sin(elapsedSec * 0.6 + bot.effortPhase) * 2.5),
    );

    bot.powerW = powerW;
    bot.speedKmh = speedKmh;
    bot.cadenceRpm = cadenceRpm;

    // 3. Advance distance monotonically
    const dir = p.role === 'oncoming' ? -1 : 1;
    bot.distanceM += dir * (speedKmh / 3.6) * dtSec;

    if (loopable) {
      bot.distanceM = ((bot.distanceM % safeTotal) + safeTotal) % safeTotal;
    }

    // 4. Smart off-camera recycling so the peloton always stays active near the player!
    const delta = signedLoopDelta(bot.distanceM, playerDistanceM, safeTotal, loopable);
    if (p.role === 'oncoming') {
      // Once oncoming rider passes well behind camera (-45m) or hits route start, respawn ahead (+170..235m)
      if (delta < -42 || (!loopable && bot.distanceM <= 5)) {
        const respawnAhead = 165 + ((i * 37) % 75);
        const nextDist = playerDistanceM + respawnAhead;
        if (loopable) {
          bot.distanceM = ((nextDist % safeTotal) + safeTotal) % safeTotal;
        } else if (nextDist < safeTotal - 10) {
          bot.distanceM = nextDist;
        } else {
          // Near end of non-loop route: hold discreetly off-route
          bot.active = false;
          continue;
        }
      }
      bot.active = true;
    } else {
      // Same-direction riders & pacers: recycle smoothly outside [-85m, +235m] window
      if (delta < -85) {
        const nextDist = playerDistanceM + 155 + ((i * 29) % 75);
        if (loopable) {
          bot.distanceM = ((nextDist % safeTotal) + safeTotal) % safeTotal;
        } else if (nextDist < safeTotal - 10) {
          bot.distanceM = nextDist;
        }
      } else if (delta > 235) {
        const nextDist = playerDistanceM - 52 - ((i * 19) % 28);
        if (loopable) {
          bot.distanceM = ((nextDist % safeTotal) + safeTotal) % safeTotal;
        } else if (nextDist > 5) {
          bot.distanceM = nextDist;
        }
      }

      if (!loopable) {
        bot.distanceM = Math.max(0, Math.min(safeTotal, bot.distanceM));
      }
      bot.active = true;
    }

    // 5. Smooth lateral lane steering (gentle natural weave + clean overtaking margin around player!)
    let targetLane = p.preferredLaneM + Math.sin(elapsedSec * 0.25 + bot.effortPhase) * 0.18;
    if (p.role !== 'oncoming') {
      // Keep inside right cycling lane [+0.20m .. +2.55m]
      targetLane = Math.max(0.2, Math.min(2.55, targetLane));
      // If within ±7m longitudinally of player and too close laterally, steer cleanly around player!
      if (Math.abs(delta) < 7.5 && Math.abs(targetLane - playerLaneM) < 0.95) {
        targetLane = playerLaneM > 1.35 ? Math.max(0.25, playerLaneM - 1.05) : Math.min(2.45, playerLaneM + 1.05);
      }
    } else {
      // Oncoming riders stay safely in opposite (left) lane [-2.4m .. -0.95m]
      targetLane = Math.max(-2.4, Math.min(-0.95, targetLane));
    }
    const laneAlpha = 1 - Math.exp(-3.2 * dtSec);
    bot.laneOffsetM += (targetLane - bot.laneOffsetM) * laneAlpha;
  }
}

/**
 * Build a Zwift-style "Riders Nearby" leaderboard centered on the player
 * (same-direction bots + player sorted by position along the road).
 */
export function buildNearbyRiderEntries(
  bots: BotCyclistState[],
  player: {
    name: string;
    distanceM: number;
    speedKmh: number;
    powerW: number;
    weightKg: number;
    jerseyColor: string;
  },
  totalDistanceM: number,
  loopable: boolean,
  maxBots = 5,
): NearbyRiderEntry[] {
  const refSpeedMs = Math.max(3.5, player.speedKmh / 3.6);
  const sameDirEntries: NearbyRiderEntry[] = bots
    .filter((b) => b.active && b.profile.role !== 'oncoming')
    .map((b) => {
      const deltaM = signedLoopDelta(b.distanceM, player.distanceM, totalDistanceM, loopable);
      return {
        id: b.profile.id,
        name: b.profile.name,
        role: b.profile.role,
        isPlayer: false,
        deltaM: Math.round(deltaM),
        gapSec: Math.round(deltaM / refSpeedMs),
        wPerKg: Number((b.powerW / Math.max(40, b.profile.weightKg)).toFixed(1)),
        jerseyColor: b.profile.jerseyColor,
      };
    })
    .sort((a, b) => Math.abs(a.deltaM) - Math.abs(b.deltaM))
    .slice(0, maxBots);

  const playerEntry: NearbyRiderEntry = {
    id: 'player',
    name: player.name || 'You',
    role: 'player',
    isPlayer: true,
    deltaM: 0,
    gapSec: 0,
    wPerKg: Number((player.powerW / Math.max(35, player.weightKg)).toFixed(1)),
    jerseyColor: player.jerseyColor,
  };

  // Sort top-to-bottom: furthest ahead (+deltaM) down to behind (-deltaM)
  return [...sameDirEntries, playerEntry].sort((a, b) => b.deltaM - a.deltaM);
}

/**
 * Create a crisp floating 3D nameplate pill Sprite above each AI cyclist.
 */
function createBotLabelSprite(profile: BotCyclistProfile): {
  sprite: THREE.Sprite;
  texture: THREE.CanvasTexture;
  material: THREE.SpriteMaterial;
} {
  const canvas = document.createElement('canvas');
  canvas.width = 280;
  canvas.height = 68;
  const ctx = canvas.getContext('2d')!;

  const isPacer = profile.role === 'pacer';
  const isOncoming = profile.role === 'oncoming';

  // Sleek dark carbon motorsport pill background
  const r = 16;
  ctx.beginPath();
  ctx.roundRect(6, 8, 268, 52, r);
  ctx.fillStyle = isPacer ? 'rgba(22, 18, 10, 0.88)' : 'rgba(16, 18, 21, 0.82)';
  ctx.fill();
  ctx.lineWidth = isPacer ? 3 : 2;
  ctx.strokeStyle = isPacer ? profile.jerseyColor : 'rgba(255, 255, 255, 0.22)';
  ctx.stroke();

  // Left jersey color accent dot / bar
  ctx.fillStyle = profile.jerseyColor;
  ctx.beginPath();
  ctx.roundRect(16, 19, 8, 30, 4);
  ctx.fill();

  // Rider name
  ctx.fillStyle = '#f4f4f2';
  ctx.font = 'bold 21px system-ui, -apple-system, sans-serif';
  ctx.textBaseline = 'middle';
  const prefix = isPacer ? '⚡ ' : isOncoming ? '↓ ' : '';
  ctx.fillText(`${prefix}${profile.name}`, 34, 34);

  // Right W/kg badge
  const wkgLabel = `${profile.targetWkg.toFixed(1)} W/kg`;
  ctx.font = 'bold 16px ui-monospace, SFMono-Regular, monospace';
  ctx.textAlign = 'right';
  ctx.fillStyle = isPacer ? '#facc15' : '#9ca3af';
  ctx.fillText(wkgLabel, 262, 35);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    opacity: 0.9,
    depthTest: true,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(1.52, 0.37, 1);
  sprite.position.set(0, 2.08, 0);
  return { sprite, texture, material };
}

interface BotVisualInstance {
  state: BotCyclistState;
  rig: CyclistRig3D;
  label: THREE.Sprite;
  labelTex: THREE.CanvasTexture;
  labelMat: THREE.SpriteMaterial;
  pacerBeaconMat?: THREE.MeshBasicMaterial;
  pacerBeaconMesh?: THREE.Mesh;
  quatInit: boolean;
}

export interface BotPeloton3D {
  group: THREE.Group;
  ready: () => Promise<void>;
  isReady: () => boolean;
  setDensity: (
    density: BotPelotonDensity,
    quality: GraphicsQuality,
    isSoftwareGl: boolean,
    playerDistanceM: number,
  ) => void;
  resetAroundPlayer: (playerDistanceM: number) => void;
  update: (params: {
    dtSec: number;
    elapsedSec: number;
    playerDistanceM: number;
    playerLaneM: number;
    isNight: boolean;
    road: Road3DVisual;
  }) => void;
  getNearbyRiders: (player: {
    name: string;
    distanceM: number;
    speedKmh: number;
    powerW: number;
    weightKg: number;
    jerseyColor: string;
  }) => NearbyRiderEntry[];
  dispose: () => void;
}

/**
 * Manages the 3D AI Bot Peloton & Pacer Bots inside Three.js World3DEngine.
 * Full 2-bone IK pedaling, spinning wheels, out-of-saddle climbing, pacer ground beacons,
 * and distance-faded floating 3D nameplates.
 */
export function createBotPeloton3D(
  road: Road3DVisual,
  initialDensity: BotPelotonDensity,
  quality: GraphicsQuality,
  isSoftwareGl: boolean,
  initialPlayerDistanceM: number,
): BotPeloton3D {
  const group = new THREE.Group();
  let instances: BotVisualInstance[] = [];
  let activeCount = -1;
  let currentRoad = road;

  // Reusable zero-GC math scratch objects
  const mBasis = new THREE.Matrix4();
  const vX = new THREE.Vector3();
  const vY = new THREE.Vector3();
  const vZ = new THREE.Vector3();
  const targetQuat = new THREE.Quaternion();
  const invertedFrame: RoadFrame3D = {
    position: { x: 0, y: 0, z: 0 },
    tangent: { x: 0, y: 0, z: -1 },
    right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: 1, z: 0 },
    gradePct: 0,
    elevationM: 0,
  };

  const clearInstances = () => {
    for (const inst of instances) {
      group.remove(inst.rig.root);
      inst.rig.dispose();
      inst.labelTex.dispose();
      inst.labelMat.dispose();
      if (inst.pacerBeaconMesh) {
        inst.pacerBeaconMesh.geometry.dispose();
      }
      inst.pacerBeaconMat?.dispose();
    }
    instances = [];
  };

  const rebuild = (
    density: BotPelotonDensity,
    q: GraphicsQuality,
    swGl: boolean,
    playerDistM: number,
  ) => {
    const targetCount = getBotCountForDensity(density, q, swGl);
    if (targetCount === activeCount) return;
    activeCount = targetCount;

    clearInstances();
    if (targetCount <= 0) return;

    const states = createInitialBotStates(
      playerDistM,
      currentRoad.totalDistanceM,
      currentRoad.loopable,
      targetCount,
    );

    const allowBotShadows = !swGl && q === 'high';

    for (const st of states) {
      // Every AI bot (pacers, fellow riders, and oncoming cyclists) uses the full Blender Modular GLB!
      const rig = createCyclistRig3D(
        st.profile.jerseyColor,
        st.profile.bikeColor,
        botAppearance(st.profile.name),
        false,
        true,
        allowBotShadows,
      );

      const { sprite, texture, material } = createBotLabelSprite(st.profile);
      rig.root.add(sprite);

      let pacerBeaconMat: THREE.MeshBasicMaterial | undefined;
      let pacerBeaconMesh: THREE.Mesh | undefined;
      if (st.profile.role === 'pacer') {
        pacerBeaconMat = new THREE.MeshBasicMaterial({
          color: new THREE.Color(st.profile.jerseyColor),
          transparent: true,
          opacity: 0.42,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        pacerBeaconMesh = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.78, 36), pacerBeaconMat);
        pacerBeaconMesh.rotation.x = -Math.PI / 2;
        pacerBeaconMesh.position.set(0, 0.025, 0.02);
        rig.root.add(pacerBeaconMesh);
      }

      group.add(rig.root);
      instances.push({
        state: st,
        rig,
        label: sprite,
        labelTex: texture,
        labelMat: material,
        pacerBeaconMat,
        pacerBeaconMesh,
        quatInit: false,
      });
    }
  };

  rebuild(initialDensity, quality, isSoftwareGl, initialPlayerDistanceM);

  const setDensity = (
    density: BotPelotonDensity,
    q: GraphicsQuality,
    swGl: boolean,
    playerDistanceM: number,
  ) => {
    rebuild(density, q, swGl, playerDistanceM);
  };

  const resetAroundPlayer = (playerDistanceM: number) => {
    if (instances.length === 0) return;
    const fresh = createInitialBotStates(
      playerDistanceM,
      currentRoad.totalDistanceM,
      currentRoad.loopable,
      instances.length,
    );
    for (let i = 0; i < instances.length; i++) {
      instances[i].state.distanceM = fresh[i].distanceM;
      instances[i].state.laneOffsetM = fresh[i].laneOffsetM;
      instances[i].state.active = fresh[i].active;
      instances[i].quatInit = false;
    }
  };

  let frameTick = 0;

  const update = (params: {
    dtSec: number;
    elapsedSec: number;
    playerDistanceM: number;
    playerLaneM: number;
    isNight: boolean;
    road: Road3DVisual;
  }) => {
    currentRoad = params.road;
    if (instances.length === 0) return;
    frameTick++;

    const states = instances.map((x) => x.state);
    stepBotStates(states, {
      dtSec: params.dtSec,
      elapsedSec: params.elapsedSec,
      playerDistanceM: params.playerDistanceM,
      playerLaneM: params.playerLaneM,
      totalDistanceM: currentRoad.totalDistanceM,
      loopable: currentRoad.loopable,
      sampleGradeAt: (d) => currentRoad.sampleFrame(d).gradePct,
    });

    for (let i = 0; i < instances.length; i++) {
      const inst = instances[i];
      const st = inst.state;

      const deltaM = signedLoopDelta(
        st.distanceM,
        params.playerDistanceM,
        currentRoad.totalDistanceM,
        currentRoad.loopable,
      );
      const absDist = Math.abs(deltaM);
      const visible = st.active && absDist < 220;
      inst.rig.root.visible = visible;
      if (!visible) continue;

      const frame = currentRoad.sampleFrame(st.distanceM);

      // Position bot cleanly in its right/left lane
      const bx = frame.position.x + frame.right.x * st.laneOffsetM;
      const by = frame.position.y + frame.right.y * st.laneOffsetM;
      const bz = frame.position.z + frame.right.z * st.laneOffsetM;
      inst.rig.root.position.set(bx, by, bz);

      // Orient bot: same direction uses +tangent; oncoming flips tangent & right so det remains +1!
      let basisFrame = frame;
      if (st.profile.role === 'oncoming') {
        invertedFrame.position = frame.position;
        invertedFrame.tangent = {
          x: -frame.tangent.x,
          y: -frame.tangent.y,
          z: -frame.tangent.z,
        };
        invertedFrame.right = {
          x: -frame.right.x,
          y: -frame.right.y,
          z: -frame.right.z,
        };
        invertedFrame.up = frame.up;
        invertedFrame.gradePct = -frame.gradePct;
        invertedFrame.elevationM = frame.elevationM;
        basisFrame = invertedFrame;
      }

      const basis = computeRightHandedForwardBasis(basisFrame);
      vX.set(basis.xAxis.x, basis.xAxis.y, basis.xAxis.z);
      vY.set(basis.yAxis.x, basis.yAxis.y, basis.yAxis.z);
      vZ.set(basis.zAxis.x, basis.zAxis.y, basis.zAxis.z);
      mBasis.makeBasis(vX, vY, vZ);
      targetQuat.setFromRotationMatrix(mBasis);

      if (!inst.quatInit) {
        inst.rig.root.quaternion.copy(targetQuat);
        inst.quatInit = true;
      } else {
        const qAlpha = 1 - Math.exp(-10 * params.dtSec);
        inst.rig.root.quaternion.slerp(targetQuat, qAlpha);
      }

      // Animate legs & wheels for bots within 160m (throttle distant >55m to half-rate for steady 60 FPS)
      if (absDist < 160 && (absDist <= 55 || ((frameTick + i) & 1) === 0)) {
        const animDt = absDist <= 55 ? params.dtSec : params.dtSec * 2;
        const botFtp = Math.round(st.profile.targetWkg * st.profile.weightKg * 1.15);
        const zone = getPowerZoneForWatts(st.powerW, botFtp);
        inst.rig.update({
          bank:bankAngle(currentRoad.sampleFrame(st.distanceM-5).tangent,currentRoad.sampleFrame(st.distanceM+5).tangent,st.speedKmh),
          dtSec: animDt,
          cadenceRpm: st.cadenceRpm,
          speedKmh: st.speedKmh,
          powerW: st.powerW,
          ftp: botFtp,
          gradePct: basisFrame.gradePct,
          zoneColorHex: parseInt(zone.color.replace('#', ''), 16),
          isNight: params.isNight,
        });
      }

      // Subtle pacer ground beacon pulse
      if (inst.pacerBeaconMat) {
        inst.pacerBeaconMat.opacity = 0.28 + 0.18 * Math.sin(params.elapsedSec * 3.5 + i);
      }

      // Distance-attenuated overhead nameplate so nearby riders are crisp and distant horizon stays clean
      if (absDist < 85 && absDist > 2.2) {
        inst.label.visible = true;
        const fade = absDist < 55 ? 0.92 : Math.max(0, (85 - absDist) / 30) * 0.92;
        inst.labelMat.opacity = fade;
        const scale = 0.85 + Math.min(0.65, absDist * 0.011);
        inst.label.scale.set(1.45 * scale, 0.35 * scale, 1);
      } else {
        inst.label.visible = false;
      }
    }
  };

  const getNearbyRiders = (player: {
    name: string;
    distanceM: number;
    speedKmh: number;
    powerW: number;
    weightKg: number;
    jerseyColor: string;
  }) => {
    const states = instances.map((x) => x.state);
    return buildNearbyRiderEntries(
      states,
      player,
      currentRoad.totalDistanceM,
      currentRoad.loopable,
      5,
    );
  };

  const dispose = () => {
    clearInstances();
  };

  const ready = () => Promise.all(instances.map((x) => x.rig.ready)).then(() => undefined);
  const isReady = () => instances.every((x) => x.rig.isReady());

  return {
    group,
    ready,
    isReady,
    setDensity,
    resetAroundPlayer,
    update,
    getNearbyRiders,
    dispose,
  };
}
