import type { ZoneDefinition } from '../types/cycling';

export const POWER_ZONE_SPECS = [
  { zone: 1, name: 'Active Recovery', shortName: 'Z1', minPct: 0, maxPct: 0.55, color: '#94a3b8', bgClass: 'bg-slate-400' },
  { zone: 2, name: 'Endurance', shortName: 'Z2', minPct: 0.55, maxPct: 0.75, color: '#38bdf8', bgClass: 'bg-sky-400' },
  { zone: 3, name: 'Tempo', shortName: 'Z3', minPct: 0.75, maxPct: 0.90, color: '#34d399', bgClass: 'bg-emerald-400' },
  { zone: 4, name: 'Lactate Threshold', shortName: 'Z4', minPct: 0.90, maxPct: 1.05, color: '#facc15', bgClass: 'bg-yellow-400' },
  { zone: 5, name: 'VO2 Max', shortName: 'Z5', minPct: 1.05, maxPct: 1.20, color: '#fb923c', bgClass: 'bg-orange-400' },
  { zone: 6, name: 'Anaerobic Capacity', shortName: 'Z6', minPct: 1.20, maxPct: 1.50, color: '#f87171', bgClass: 'bg-red-400' },
  { zone: 7, name: 'Neuromuscular', shortName: 'Z7', minPct: 1.50, maxPct: 3.00, color: '#e879f9', bgClass: 'bg-fuchsia-400' },
] as const;

export const HR_ZONE_SPECS = [
  { zone: 1, name: 'Recovery', shortName: 'Z1', minPct: 0, maxPct: 0.60, color: '#94a3b8', bgClass: 'bg-slate-400' },
  { zone: 2, name: 'Aerobic Base', shortName: 'Z2', minPct: 0.60, maxPct: 0.70, color: '#38bdf8', bgClass: 'bg-sky-400' },
  { zone: 3, name: 'Aerobic Tempo', shortName: 'Z3', minPct: 0.70, maxPct: 0.80, color: '#34d399', bgClass: 'bg-emerald-400' },
  { zone: 4, name: 'Sub-Threshold', shortName: 'Z4', minPct: 0.80, maxPct: 0.90, color: '#fb923c', bgClass: 'bg-orange-400' },
  { zone: 5, name: 'VO2 Max / Peak', shortName: 'Z5', minPct: 0.90, maxPct: 1.10, color: '#f43f5e', bgClass: 'bg-rose-500' },
] as const;

export function getPowerZones(ftp: number): ZoneDefinition[] {
  const safeFtp = Math.max(50, ftp);
  return POWER_ZONE_SPECS.map((spec) => ({
    ...spec,
    minVal: Math.round(spec.minPct * safeFtp),
    maxVal: spec.zone === 7 ? 9999 : Math.round(spec.maxPct * safeFtp),
  }));
}

export function getHrZones(maxHr: number): ZoneDefinition[] {
  const safeMax = Math.max(120, maxHr);
  return HR_ZONE_SPECS.map((spec) => ({
    ...spec,
    minVal: Math.round(spec.minPct * safeMax),
    maxVal: spec.zone === 5 ? safeMax : Math.round(spec.maxPct * safeMax),
  }));
}

export function getPowerZoneForWatts(watts: number, ftp: number): ZoneDefinition {
  const zones = getPowerZones(ftp);
  const ratio = watts / Math.max(50, ftp);
  for (let i = 0; i < zones.length; i++) {
    if (ratio < zones[i].maxPct || i === zones.length - 1) {
      return zones[i];
    }
  }
  return zones[0];
}

export function getPowerZoneColorByRatio(ftpRatio: number): string {
  for (let i = 0; i < POWER_ZONE_SPECS.length; i++) {
    if (ftpRatio < POWER_ZONE_SPECS[i].maxPct || i === POWER_ZONE_SPECS.length - 1) {
      return POWER_ZONE_SPECS[i].color;
    }
  }
  return POWER_ZONE_SPECS[0].color;
}

export function getHrZoneForBpm(bpm: number, maxHr: number): ZoneDefinition {
  const zones = getHrZones(maxHr);
  const ratio = bpm / Math.max(120, maxHr);
  for (let i = 0; i < zones.length; i++) {
    if (ratio < zones[i].maxPct || i === zones.length - 1) {
      return zones[i];
    }
  }
  return zones[0];
}
