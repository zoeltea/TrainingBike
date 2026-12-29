import type { WindVector } from '../aerodynamics';
import { getApiBaseUrl } from './config';

export interface PelotonTierInfo {
  tierId: string;
  name: string;
  roomId: string;
  routeId: string;
  routeName: string;
  targetWkg: number;
  zoneLabel: string;
  estFlatKmh: string;
  beaconColor: string;
  botCount: number;
  humanCount: number;
  totalPackCount: number;
  leadDistanceM: number;
  currentSpeedKmh: number;
  wind: WindVector;
}

export interface JoinPelotonResponse {
  peloton: PelotonTierInfo;
  spawnDistM: number;
  matchSpeedKmh: number;
  roomId: string;
  wind: WindVector;
}

export async function fetchOnlinePelotons(): Promise<PelotonTierInfo[]> {
  const res = await fetch(`${getApiBaseUrl()}/api/v1/pelotons`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { pelotons?: PelotonTierInfo[] };
  return data.pelotons ?? [];
}

export async function joinOnlinePeloton(
  accessToken: string,
  tierId: string,
): Promise<JoinPelotonResponse> {
  const res = await fetch(`${getApiBaseUrl()}/api/v1/pelotons/${encodeURIComponent(tierId)}/join`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = (await res.json().catch(() => ({}))) as JoinPelotonResponse & { error?: string };
  if (!res.ok) throw new Error(data.error || `Gagal gabung peloton (${res.status})`);
  return data;
}
