import type { Route } from '../../types/cycling';
import { getApiBaseUrl } from './config';

export interface GroupRideMemberDTO {
  groupId: string;
  userId: string;
  displayName: string;
  jerseyColor: string;
  isReady: boolean;
  joinedAt: string;
}

export interface GroupRideDTO {
  id: string;
  roomCode: string;
  hostUserId: string;
  hostName: string;
  title: string;
  routeId: string;
  routeSnapshot: Route;
  visibility: 'private' | 'public';
  keepTogether: boolean;
  includePacer: boolean;
  pacerTierId?: string;
  windSpeedKmh: number;
  windFromDeg: number;
  status: 'lobby' | 'countdown' | 'active' | 'finished';
  maxRiders: number;
  createdAt: string;
  members: GroupRideMemberDTO[];
}

export async function listPublicGroupRides(): Promise<GroupRideDTO[]> {
  const res = await fetch(`${getApiBaseUrl()}/api/v1/groups`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { groups?: GroupRideDTO[] };
  return data.groups ?? [];
}

export async function createGroupRide(
  accessToken: string,
  payload: {
    title: string;
    routeId: string;
    routeSnapshot: Route;
    visibility: 'private' | 'public';
    keepTogether: boolean;
    includePacer?: boolean;
    pacerTierId?: string;
    windSpeedKmh: number;
    windFromDeg: number;
  },
): Promise<GroupRideDTO> {
  const res = await fetch(`${getApiBaseUrl()}/api/v1/groups`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as GroupRideDTO & { error?: string };
  if (!res.ok) throw new Error(data.error || `Gagal membuat Group Ride (${res.status})`);
  return data;
}

export async function joinGroupRideByCode(
  accessToken: string,
  code: string,
): Promise<GroupRideDTO> {
  const res = await fetch(`${getApiBaseUrl()}/api/v1/groups/${encodeURIComponent(code.trim().toUpperCase())}/join`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = (await res.json().catch(() => ({}))) as GroupRideDTO & { error?: string };
  if (!res.ok) throw new Error(data.error || `Kode room tidak ditemukan (${res.status})`);
  return data;
}

export async function startGroupRideByCode(accessToken: string, code: string): Promise<void> {
  const res = await fetch(`${getApiBaseUrl()}/api/v1/groups/${encodeURIComponent(code.trim().toUpperCase())}/start`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `Gagal memulai Group Ride (${res.status})`);
  }
}
