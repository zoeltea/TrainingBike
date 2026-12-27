import type { Route, RoutePoint } from '../../types/cycling';
import { buildRouteMetrics } from '../physics';
import { RSHS_LEMBANG_LANDMARKS, RSHS_LEMBANG_POINTS } from './rshsLembangData';

/**
 * Helper to procedurally generate smooth, realistic route elevation points from grade segments.
 * Each segment: [lengthMeters, targetGradePct]
 */
function generateRoutePoints(segments: Array<[number, number]>, startElevationM = 50): RoutePoint[] {
  const points: RoutePoint[] = [];
  const stepM = 100;
  let distM = 0;
  let eleM = startElevationM;
  let prevGrade = segments[0]?.[1] ?? 0;

  points.push({
    distanceM: 0,
    elevationM: Number(eleM.toFixed(1)),
    gradePct: Number(prevGrade.toFixed(1)),
  });

  for (const [segLenM, targetGrade] of segments) {
    const steps = Math.max(1, Math.round(segLenM / stepM));
    const actualStepM = segLenM / steps;
    for (let s = 1; s <= steps; s++) {
      // Smooth transition across first 25% of segment
      const blend = Math.min(1, s / Math.max(1, Math.min(3, steps)));
      const grade = prevGrade + (targetGrade - prevGrade) * blend;
      distM += actualStepM;
      eleM += (grade / 100) * actualStepM;
      points.push({
        distanceM: Math.round(distM),
        elevationM: Number(eleM.toFixed(1)),
        gradePct: Number(grade.toFixed(1)),
      });
    }
    prevGrade = targetGrade;
  }

  return points;
}

export const PRESET_ROUTES: Route[] = [
  buildRouteMetrics({
    id: 'preset-rshs-lembang',
    name: 'RS Hasan Sadikin → Lembang (Bandung)',
    description:
      'Rute tanjakan legendaris Bandung nyata (Jl. Pasteur → Sukajadi → PVJ → Setiabudi → UPI → Terminal Ledeng → Farm House → Alun-Alun Lembang). Data GPS & elevasi nyata tersimpan 100% offline!',
    isPreset: true,
    loopable: false,
    points: RSHS_LEMBANG_POINTS,
    landmarks: RSHS_LEMBANG_LANDMARKS,
    createdAt: 1734999999000,
  }),

  buildRouteMetrics({
    id: 'preset-flat-tempo-loop',
    name: 'Coastal Flat Tempo Loop',
    description: 'Lintasan datar berkecepatan tinggi dengan sedikit gelombang halus — ideal untuk latihan Zone 2, Tempo, atau uji stabilitas power.',
    isPreset: true,
    loopable: true,
    points: generateRoutePoints(
      [
        [3000, 0.0],
        [1500, 0.8],
        [1500, -0.8],
        [4000, 0.2],
        [1200, 1.5],
        [1800, -1.0],
        [3500, 0.0],
        [1500, 1.0],
        [2000, -0.75],
      ],
      18,
    ),
    createdAt: 1735000000000,
  }),

  buildRouteMetrics({
    id: 'preset-rolling-hills',
    name: 'Bandung Rolling Hills',
    description: 'Perbukitan naik-turun dinamis (gradien 3%–7%) yang melatih perubahan ritme dan perpindahan gigi di SIM Mode.',
    isPreset: true,
    loopable: true,
    points: generateRoutePoints(
      [
        [2000, 0.5],
        [1800, 4.2],
        [1200, -3.5],
        [1500, 1.0],
        [2200, 5.5],
        [800, 2.0],
        [2000, -4.5],
        [1500, 0.5],
        [1600, 6.8],
        [2400, -5.0],
        [2000, 3.0],
        [1500, -2.5],
        [1500, 0.0],
      ],
      680,
    ),
    createdAt: 1735000001000,
  }),

  buildRouteMetrics({
    id: 'preset-alpine-climb',
    name: 'Tangkuban Alpine Climb',
    description: 'Tanjakan panjang kategori HC sejauh 14 km dengan gradien rata-rata ~6.5% dan puncak mencapai 10.5%.',
    isPreset: true,
    loopable: false,
    points: generateRoutePoints(
      [
        [1500, 1.5],
        [2000, 4.5],
        [2000, 6.2],
        [1000, 3.5],
        [2000, 7.8],
        [1500, 9.2],
        [800, 5.0],
        [1700, 10.5],
        [1000, 7.5],
        [500, 2.0],
      ],
      750,
    ),
    createdAt: 1735000002000,
  }),

  buildRouteMetrics({
    id: 'preset-puncheur-circuit',
    name: 'Puncheur Classics Circuit',
    description: 'Sirkuit balap bergaya klasik Eropa dengan 3 tanjakan pendek curam (8%–11%) untuk melatih ledakan daya anaerobik.',
    isPreset: true,
    loopable: true,
    points: generateRoutePoints(
      [
        [2500, 0.0],
        [900, 8.5],
        [1400, -4.5],
        [2200, 0.5],
        [700, 10.8],
        [1600, -4.8],
        [2500, 0.0],
        [1100, 7.5],
        [1800, -4.2],
        [1300, -0.5],
      ],
      120,
    ),
    createdAt: 1735000003000,
  }),
];
