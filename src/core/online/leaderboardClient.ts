import { getApiBaseUrl } from './config';

export interface KomSegmentDTO {
  id: string;
  routeId: string;
  name: string;
  region: string;
  startDistM: number;
  endDistM: number;
  distanceM: number;
  elevationGainM: number;
  avgGradePct: number;
  category: string;
}

export interface KomEffortDTO {
  id: string;
  segmentId: string;
  userId: string;
  displayName?: string;
  jerseyColor?: string;
  activityId: string;
  elapsedSec: number;
  avgPowerW: number;
  avgWkg: number;
  avgHrBpm?: number;
  avgSpeedKmh: number;
  windSpeedKmh: number;
  sensorSource: 'ble_hardware' | 'virtual_simulator';
  isVerified: boolean;
  rejectReason?: string;
  recordedAt: string;
  rank?: number;
}

export async function fetchSegments(routeId?: string): Promise<KomSegmentDTO[]> {
  const qs = routeId ? `?routeId=${encodeURIComponent(routeId)}` : '';
  const res = await fetch(`${getApiBaseUrl()}/api/v1/segments${qs}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { segments?: KomSegmentDTO[] };
  return data.segments ?? [];
}

export async function fetchSegmentLeaderboard(
  segmentId: string,
  options?: { verifiedOnly?: boolean; period?: 'all' | 'month' | 'week'; accessToken?: string },
): Promise<{ segment: KomSegmentDTO; entries: KomEffortDTO[]; komTimeSec?: number; myBest?: KomEffortDTO | null }> {
  const q = new URLSearchParams();
  q.set('verifiedOnly', String(options?.verifiedOnly ?? true));
  if (options?.period && options.period !== 'all') q.set('period', options.period);
  const headers: Record<string, string> = {};
  if (options?.accessToken) {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }
  const res = await fetch(
    `${getApiBaseUrl()}/api/v1/segments/${encodeURIComponent(segmentId)}/leaderboard?${q.toString()}`,
    { cache: 'no-store', headers },
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as {
    segment: KomSegmentDTO;
    entries: KomEffortDTO[];
    komTimeSec?: number;
    myBest?: KomEffortDTO | null;
  };
}

export async function submitSegmentEffort(
  accessToken: string,
  segmentId: string,
  payload: {
    activityId: string;
    elapsedSec: number;
    avgPowerW: number;
    avgWkg: number;
    avgHrBpm?: number;
    avgSpeedKmh: number;
    windSpeedKmh: number;
    avgHeadwindMs: number;
    sensorSource: 'ble_hardware' | 'virtual_simulator';
  },
): Promise<KomEffortDTO> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/v1/segments/${encodeURIComponent(segmentId)}/efforts`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(payload),
    },
  );
  const data = (await res.json().catch(() => ({}))) as KomEffortDTO & { error?: string };
  if (!res.ok) throw new Error(data.error || `Gagal kirim effort (${res.status})`);
  return data;
}
