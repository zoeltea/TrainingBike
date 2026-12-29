import { BANDUNG_OPEN_NODES, type BandungRegion, type OpenMapNode } from './bandungNetworkData';
import type { SavedLocation } from '../../types/cycling';

const REGION_KEYWORDS: Array<{ region: BandungRegion; keywords: string[] }> = [
  {
    region: 'timur',
    keywords: [
      'surapati core',
      'bukit moko',
      'moko',
      'puncak bintang',
      'cimenyan',
      'padasuka',
      'cartil',
      'caringin tilu',
      'pasir impun',
      'pasirimpun',
      'sindanglaya',
      'mandalajati',
      'antapani',
      'arcamanik',
      'ujungberung',
      'ujung berung',
      'cinambo',
      'gedebage',
      'panyileukan',
      'cibiru',
      'cilengkrang',
      'cileunyi',
      'jatinangor',
      'rancaekek',
      'cicalengka',
      'cibeunying kidul',
      'cicaheum',
      'kiaracondong',
      'manglayang',
      'al jabbar',
      'sumedang',
    ],
  },
  {
    region: 'utara',
    keywords: [
      'lembang',
      'tangkuban',
      'kawah ratu',
      'cikole',
      'orchid forest',
      'maribaya',
      'cibodas',
      'parongpong',
      'cisarua',
      'dusun bambu',
      'punclut',
      'ciumbuleuit',
      'setiabudi',
      'ledeng',
      'dago pakar',
      'dago giri',
      'dago atas',
      'ciburial',
      'tebing keraton',
      'sersan bajuri',
      'cihideung',
      'farm house',
      'farmhouse',
      'floating market',
      'ciater',
    ],
  },
  {
    region: 'selatan',
    keywords: [
      'soreang',
      'ciwidey',
      'banjaran',
      'baleendah',
      'dayeuhkolot',
      'bojongsoang',
      'telkom university',
      'katapang',
      'kopo',
      'cibaduyut',
      'moh toha',
      'moh. toha',
      'buah batu',
      'buahbatu',
      'pangalengan',
      'majalaya',
      'ciparay',
      'margahayu',
      'margaasih',
      'rancabali',
      'patenggang',
      'kawah putih',
      'cangkuang',
      'arjasari',
      'pameungpeuk',
      'pacet',
      'jalak harupat',
    ],
  },
  {
    region: 'barat',
    keywords: [
      'cimahi',
      'padalarang',
      'parahyangan',
      'kbp',
      'batujajar',
      'cipatat',
      'ngamprah',
      'cililin',
      'cihanjuang',
      'sarijadi',
      'polban',
      'cibereum',
      'cibeureum',
      'leuwigajah',
      'baros',
      'pasteur',
      'sukasari',
      'cirata',
      'saguling',
      'bandung barat',
    ],
  },
  {
    region: 'pusat',
    keywords: [
      'sumur bandung',
      'bandung wetan',
      'cibeunying kaler',
      'coblong',
      'cicendo',
      'andir',
      'astanaanyar',
      'regol',
      'lengkong',
      'batununggal',
      'braga',
      'alun-alun bandung',
      'gasibu',
      'gedung sate',
      'asia afrika',
      'stasiun bandung',
      'kosambi',
      'laswi',
      'tegallega',
      'hasan sadikin',
      'paris van java',
      'pvj',
    ],
  },
];

export const BANDUNG_REGION_LABELS: Record<BandungRegion, string> = {
  utara: 'Bandung Utara',
  pusat: 'Bandung Pusat',
  timur: 'Bandung Timur',
  selatan: 'Bandung Selatan',
  barat: 'Bandung Barat',
};

/**
 * Automatically classify a searched Bandung Raya location into one of the 5 regions
 * (`utara`, `pusat`, `timur`, `selatan`, `barat`) using administrative district / area keywords
 * plus accurate geographic sector boundaries for Bandung Raya.
 */
export function classifyBandungRegion(
  lat: number,
  lon: number,
  textHint = '',
): BandungRegion {
  const normalized = textHint.toLowerCase();

  // 1. High-confidence administrative / area keyword match (e.g., Surapati Core, Bukit Moko -> timur)
  for (const group of REGION_KEYWORDS) {
    for (const kw of group.keywords) {
      if (normalized.includes(kw)) {
        return group.region;
      }
    }
  }

  // 2. Geographic sector boundaries for Bandung Raya (handles raw coordinates / Google Maps links)
  // South Bandung (south of Soekarno-Hatta / Buah Batu / Kopo line)
  if (lat <= -6.942) {
    // Far-east Gedebage/Cibiru/Cileunyi/Jatinangor stay Timur
    if (lon >= 107.685 && lat >= -6.975) return 'timur';
    return 'selatan';
  }

  // East Bandung (Padasuka, Surapati Core, Cicaheum, Antapani, Cimenyan, Bukit Moko, Ujungberung, Jatinangor)
  if (lon >= 107.645) {
    // Keep Lembang highland northeast (Cikole/Maribaya/Cibodas, north of -6.834) in Utara
    if (lat >= -6.834 && lon <= 107.675) return 'utara';
    return 'timur';
  }

  // West Bandung (Pasteur west, Sarijadi, Cihanjuang, Cimahi, Padalarang, KBP, Batujajar)
  if (lon <= 107.586) {
    // Parongpong / Cisarua north slopes stay Utara
    if (lat >= -6.835 && lon >= 107.555) return 'utara';
    return 'barat';
  }

  // North Bandung (Setiabudi, Ciumbuleuit, Ledeng, Punclut, Dago Pakar, Lembang, Tangkuban Perahu)
  if (lat >= -6.876) {
    return 'utara';
  }

  return 'pusat';
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function toTitleCase(input: string): string {
  return input
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

function isRawCoordinateOrUrl(query: string): boolean {
  const q = query.trim();
  return /^https?:\/\//i.test(q) || /^-?\d+\.\d+\s*,\s*-?\d+\.\d+$/.test(q);
}

export function slugifyLocationId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);
  return `loc_${slug || Date.now()}`;
}

/**
 * Find an existing built-in or saved location matching either the normalized name or within ~120m.
 */
export function findExistingMatchingLocation(
  name: string,
  lat: number,
  lon: number,
  savedLocations: SavedLocation[],
): OpenMapNode | SavedLocation | null {
  const normName = name.trim().toLowerCase();
  const all: Array<OpenMapNode | SavedLocation> = [...BANDUNG_OPEN_NODES, ...savedLocations];

  for (const item of all) {
    const itemShort = item.name.split(' / ')[0].split(' (')[0].trim().toLowerCase();
    if (item.name.toLowerCase() === normName || itemShort === normName) {
      return item;
    }
  }
  for (const item of all) {
    if (haversineMeters(lat, lon, item.lat, item.lon) <= 120) {
      return item;
    }
  }
  return null;
}

/**
 * Build a clean `SavedLocation` object from a geocoded custom search query.
 */
export function buildSavedLocationFromSearch(params: {
  query: string;
  label: string;
  displayName?: string;
  lat: number;
  lon: number;
}): SavedLocation {
  const cleanQuery = params.query.trim();
  const displayName = params.displayName?.trim() || params.label;
  // Prefer the user's clean place name when they typed a readable name (e.g. "surapati core" -> "Surapati Core"),
  // otherwise use Nominatim's label (e.g. when pasting a Google Maps URL or raw coordinates).
  const niceName =
    !isRawCoordinateOrUrl(cleanQuery) && cleanQuery.length >= 3 && cleanQuery.length <= 48
      ? toTitleCase(cleanQuery)
      : params.label.trim() || `${params.lat.toFixed(4)}, ${params.lon.toFixed(4)}`;

  const hint = `${cleanQuery} ${params.label} ${displayName}`;
  const region = classifyBandungRegion(params.lat, params.lon, hint);

  return {
    id: slugifyLocationId(niceName),
    name: niceName,
    region,
    lat: Number(params.lat.toFixed(6)),
    lon: Number(params.lon.toFixed(6)),
    sourceQuery: cleanQuery,
    displayName,
    isCustom: true,
    createdAt: Date.now(),
  };
}
