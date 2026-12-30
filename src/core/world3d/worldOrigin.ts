/**
 * Canonical Bandung Raya World Coordinate System (Single Source of Truth).
 * Every road segment, DEM terrain chunk, baked GLB building, utility pole, flora instance,
 * and open-world multiplayer rider shares this exact metric coordinate frame anchored at
 * Gedung Sate (center of Bandung Raya).
 */
export interface WorldOriginSpec {
  lat: number;
  lon: number;
  baseEleM: number;
  eleScale: number;
  cosLat: number;
}

const ORIGIN_LAT = -6.902481;
const ORIGIN_LON = 107.61881;

export const BANDUNG_WORLD_ORIGIN: WorldOriginSpec = {
  lat: ORIGIN_LAT,
  lon: ORIGIN_LON,
  baseEleM: 700.0,
  eleScale: 1.25,
  cosLat: Math.cos((ORIGIN_LAT * Math.PI) / 180),
};

export const BANDUNG_CHUNK_SIZE_M = 1000;

export const BANDUNG_WORLD_BBOX = {
  minLat: -7.22,
  maxLat: -6.66,
  minLon: 107.36,
  maxLon: 107.9,
};

export function isGpsInBandungRaya(lat: number, lon: number): boolean {
  return (
    lat >= BANDUNG_WORLD_BBOX.minLat &&
    lat <= BANDUNG_WORLD_BBOX.maxLat &&
    lon >= BANDUNG_WORLD_BBOX.minLon &&
    lon <= BANDUNG_WORLD_BBOX.maxLon
  );
}

/**
 * Project real WGS84 (lat, lon, eleM) into canonical 3D world meters:
 * +X = East, +Y = Elevation above baseEleM * eleScale, -Z = North.
 */
export function gpsToWorld3D(
  lat: number,
  lon: number,
  eleM: number,
  origin: WorldOriginSpec = BANDUNG_WORLD_ORIGIN,
): { x: number; y: number; z: number } {
  return {
    x: (lon - origin.lon) * 111320 * origin.cosLat,
    y: (eleM - origin.baseEleM) * origin.eleScale,
    z: -(lat - origin.lat) * 111320,
  };
}

/** Inverse projection from canonical world XZ meters back to WGS84 (lat, lon). */
export function world3DToGps(
  x: number,
  z: number,
  origin: WorldOriginSpec = BANDUNG_WORLD_ORIGIN,
): { lat: number; lon: number } {
  return {
    lat: origin.lat - z / 111320,
    lon: origin.lon + x / (111320 * origin.cosLat),
  };
}

/** Chunk grid integer coordinates for canonical world XZ meters. */
export function worldXZToChunkCoords(
  x: number,
  z: number,
  chunkSizeM = BANDUNG_CHUNK_SIZE_M,
): { gx: number; gz: number; key: string } {
  const gx = Math.floor(x / chunkSizeM);
  const gz = Math.floor(z / chunkSizeM);
  return { gx, gz, key: `${gx}_${gz}` };
}

/**
 * Convert compass heading degrees (0 = North/-Z, 90 = East/+X, 180 = South/+Z, 270 = West/-X)
 * into horizontal unit forward (fx, fz) and right (rx, rz = tangent x worldUp) vectors.
 */
export function headingDegToXZBasis(headingDeg: number): {
  fx: number;
  fz: number;
  rx: number;
  rz: number;
} {
  const rad = (headingDeg * Math.PI) / 180;
  const fx = Math.sin(rad);
  const fz = -Math.cos(rad);
  // right = forward x (0, 1, 0) = (-fz, 0, fx)
  return { fx, fz, rx: -fz, rz: fx };
}

/** Fast Haversine distance in meters between two WGS84 coordinates. */
export function haversineDistanceM(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat * 0.5) * Math.sin(dLat * 0.5) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon * 0.5) *
      Math.sin(dLon * 0.5);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}
