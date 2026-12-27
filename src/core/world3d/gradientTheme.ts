export interface GradientThemeInfo {
  level: 0 | 1 | 2 | 3 | 4 | 5;
  label: string;
  shortLabel: string;
  hex: string;
  hexNumber: number;
  pulse: boolean;
}

/**
 * 6-level dynamic gradient color system shared across 3D road chevrons,
 * HUD slope indicator, PiP Mini-Map, and elevation charts.
 */
export function getGradientTheme(gradePct: number): GradientThemeInfo {
  if (gradePct < -1.0) {
    return {
      level: 0,
      label: 'Turunan',
      shortLabel: 'DESC',
      hex: '#38bdf8',
      hexNumber: 0x38bdf8,
      pulse: false,
    };
  }
  if (gradePct < 2.0) {
    return {
      level: 1,
      label: 'Datar',
      shortLabel: 'FLAT',
      hex: '#34d399',
      hexNumber: 0x34d399,
      pulse: false,
    };
  }
  if (gradePct < 5.0) {
    return {
      level: 2,
      label: 'Tanjakan Ringan',
      shortLabel: 'CLIMB',
      hex: '#facc15',
      hexNumber: 0xfacc15,
      pulse: false,
    };
  }
  if (gradePct < 8.0) {
    return {
      level: 3,
      label: 'Tanjakan Menengah',
      shortLabel: 'MOD',
      hex: '#f97316',
      hexNumber: 0xf97316,
      pulse: false,
    };
  }
  if (gradePct < 11.0) {
    return {
      level: 4,
      label: 'Tanjakan Curam',
      shortLabel: 'STEEP',
      hex: '#ef4444',
      hexNumber: 0xef4444,
      pulse: true,
    };
  }
  return {
    level: 5,
    label: 'Tanjakan Ekstrem',
    shortLabel: 'EXTREME',
    hex: '#d946ef',
    hexNumber: 0xd946ef,
    pulse: true,
  };
}

function hexToRgb(hex: number): [number, number, number] {
  return [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];
}

/**
 * Smoothly interpolate RGB color (0xRRGGBB) across gradient stops for seamless
 * color transitions along 3D road chevrons and edge strips.
 */
export function interpolateGradientHex(gradePct: number): number {
  const stops: Array<{ g: number; hex: number }> = [
    { g: -4, hex: 0x38bdf8 },
    { g: 0, hex: 0x34d399 },
    { g: 3.5, hex: 0xfacc15 },
    { g: 6.5, hex: 0xf97316 },
    { g: 9.5, hex: 0xef4444 },
    { g: 12.5, hex: 0xd946ef },
  ];

  if (gradePct <= stops[0].g) return stops[0].hex;
  if (gradePct >= stops[stops.length - 1].g) return stops[stops.length - 1].hex;

  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (gradePct >= a.g && gradePct <= b.g) {
      const t = (gradePct - a.g) / (b.g - a.g);
      const [r1, g1, b1] = hexToRgb(a.hex);
      const [r2, g2, b2] = hexToRgb(b.hex);
      const r = Math.round(r1 + (r2 - r1) * t);
      const g = Math.round(g1 + (g2 - g1) * t);
      const bl = Math.round(b1 + (b2 - b1) * t);
      return (r << 16) | (g << 8) | bl;
    }
  }
  return 0x34d399;
}
