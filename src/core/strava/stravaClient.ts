import type { ActivityRecord, StravaConnectionConfig } from '../../types/cycling';
import { exportActivityToFit } from '../export/fit';
import { inspectActivityGps } from '../export/gpsEnricher';

export interface StravaTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  expires_in?: number;
  athlete?: {
    id: number;
    firstname?: string;
    lastname?: string;
    username?: string;
    profile_medium?: string;
    profile?: string;
  };
}

export interface StravaUploadStatusResponse {
  id: number | string;
  id_str?: string;
  external_id?: string;
  error: string | null;
  status: string;
  activity_id: number | null;
}

export interface StravaDesktopBridge {
  getCallbackUrl: () => Promise<string>;
  startOAuth: (clientId: string) => Promise<{ code: string; scope?: string }>;
  exchangeToken: (params: {
    clientId: string;
    clientSecret: string;
    code: string;
  }) => Promise<StravaTokenResponse>;
  refreshToken: (params: {
    clientId: string;
    clientSecret: string;
    refreshToken: string;
  }) => Promise<StravaTokenResponse>;
  uploadFit: (params: {
    accessToken: string;
    fitBase64: string;
    filename: string;
    name: string;
    description: string;
    externalId: string;
    activityType: 'virtualride' | 'ride';
    trainer: boolean;
  }) => Promise<StravaUploadStatusResponse>;
  pollUpload: (params: {
    accessToken: string;
    uploadId: string;
  }) => Promise<StravaUploadStatusResponse>;
}

declare global {
  interface Window {
    trainingBikeDesktop?: {
      isElectron: boolean;
      platform: string;
      onBleDeviceList: (cb: (devices: Array<{ deviceId: string; deviceName: string }>) => void) => () => void;
      selectBleDevice: (deviceId: string) => void;
      cancelBleSelection: () => void;
      strava?: StravaDesktopBridge;
      intervals?: import('../integrations/intervalsClient').IntervalsDesktopBridge;
    };
  }
}

export function hasElectronStravaBridge(): boolean {
  return typeof window !== 'undefined' && Boolean(window.trainingBikeDesktop?.strava);
}

/**
 * Build the official Strava OAuth2 authorization URL requesting `activity:write,read`.
 */
export function buildStravaAuthorizeUrl(clientId: string, redirectUri: string): string {
  const params = new URLSearchParams({
    client_id: clientId.trim(),
    redirect_uri: redirectUri,
    response_type: 'code',
    approval_prompt: 'force',
    scope: 'activity:write,read',
  });
  return `https://www.strava.com/oauth/authorize?${params.toString()}`;
}

/**
 * Return true if the Strava access token is missing or within 5 minutes of expiry.
 */
export function isStravaTokenExpired(expiresAtSec: number, nowSec = Math.floor(Date.now() / 1000)): boolean {
  if (!expiresAtSec || expiresAtSec <= 0) return true;
  return nowSec >= expiresAtSec - 300;
}

/**
 * Format a clean telemetry summary for Strava's activity description.
 */
export function buildStravaUploadDescription(activity: ActivityRecord): string {
  const s = activity.summary;
  const parts = [
    `Recorded with TrainingBike 3D (${activity.mode.toUpperCase()})`,
    `Power: Avg ${s.avgPowerW} W · NP ${s.normalizedPowerW} W · Max ${s.maxPowerW} W`,
  ];
  if (s.avgHrBpm > 0) {
    parts.push(`Heart Rate: Avg ${s.avgHrBpm} bpm · Max ${s.maxHrBpm} bpm`);
  }
  if (s.avgCadenceRpm > 0) {
    parts.push(`Cadence: Avg ${s.avgCadenceRpm} rpm · Max ${s.maxCadenceRpm} rpm`);
  }
  parts.push(
    `TSS ${s.tss} · IF ${s.intensityFactor} · Work ${s.totalWorkKj} kJ · Gain +${s.elevationGainM} m`,
  );
  if (activity.workoutName) {
    parts.push(`Workout: ${activity.workoutName}`);
  } else if (activity.routeName) {
    parts.push(`Route: ${activity.routeName}`);
  }
  return parts.join('\n');
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(bin);
}

/**
 * Determine whether the Strava proxy path is reachable in local Vite Web Dev mode.
 */
function getWebProxyBase(): string {
  return '/strava-api';
}

async function parseJsonOrThrow<T>(res: Response, fallbackLabel: string): Promise<T> {
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const obj = json as { message?: string; error?: string; errors?: Array<{ field?: string; code?: string }> } | null;
    const detail =
      obj?.message ||
      obj?.error ||
      (res.status === 404
        ? 'Strava proxy tidak tersedia di static preview. Gunakan versi Desktop Windows (.exe) atau dev server lokal.'
        : text.slice(0, 180));
    throw new Error(`${fallbackLabel} (HTTP ${res.status}): ${detail}`);
  }
  return json as T;
}

export async function exchangeStravaCode(params: {
  clientId: string;
  clientSecret: string;
  code: string;
}): Promise<StravaTokenResponse> {
  if (hasElectronStravaBridge()) {
    return window.trainingBikeDesktop!.strava!.exchangeToken(params);
  }

  const body = new URLSearchParams({
    client_id: params.clientId.trim(),
    client_secret: params.clientSecret.trim(),
    code: params.code.trim(),
    grant_type: 'authorization_code',
  });
  const res = await fetch(`${getWebProxyBase()}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  return parseJsonOrThrow<StravaTokenResponse>(res, 'Gagal menukar kode OAuth Strava');
}

export async function refreshStravaToken(params: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}): Promise<StravaTokenResponse> {
  if (hasElectronStravaBridge()) {
    return window.trainingBikeDesktop!.strava!.refreshToken(params);
  }

  const body = new URLSearchParams({
    client_id: params.clientId.trim(),
    client_secret: params.clientSecret.trim(),
    refresh_token: params.refreshToken.trim(),
    grant_type: 'refresh_token',
  });
  const res = await fetch(`${getWebProxyBase()}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  return parseJsonOrThrow<StravaTokenResponse>(res, 'Gagal refresh token Strava');
}

export async function ensureFreshStravaConfig(
  config: StravaConnectionConfig,
): Promise<{ config: StravaConnectionConfig; refreshed: boolean }> {
  if (!config.accessToken || !config.refreshToken) {
    throw new Error('Akun Strava belum terhubung. Hubungkan terlebih dahulu di menu Profil.');
  }
  if (!isStravaTokenExpired(config.expiresAt)) {
    return { config, refreshed: false };
  }
  if (!config.clientId || !config.clientSecret) {
    throw new Error('Token Strava kedaluwarsa & Client ID/Secret kosong. Hubungkan ulang di Profil.');
  }
  const tok = await refreshStravaToken({
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    refreshToken: config.refreshToken,
  });
  return {
    refreshed: true,
    config: {
      ...config,
      accessToken: tok.access_token,
      refreshToken: tok.refresh_token || config.refreshToken,
      expiresAt: tok.expires_at,
    },
  };
}

export interface StravaUploadResult {
  uploadId: string;
  activityId: string;
  stravaUrl: string;
  updatedConfig: StravaConnectionConfig;
  tokenRefreshed: boolean;
}

/**
 * Full end-to-end Strava .FIT upload pipeline:
 * 1. Auto-refresh OAuth2 access token if within 5 min of expiry
 * 2. Encode ActivityRecord to Garmin .FIT v2.0 binary (with GPS + Power + HR + Cadence)
 * 3. Multipart POST to `/api/v3/uploads` (`data_type=fit`, `trainer=1`, `activity_type=virtualride`)
 * 4. Poll `/api/v3/uploads/{id}` until Strava finishes async processing and returns `activity_id`
 */
export async function uploadActivityRecordToStrava(
  activity: ActivityRecord,
  rawConfig: StravaConnectionConfig,
  onStage?: (stage: string) => void,
): Promise<StravaUploadResult> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Sedang offline — sambungkan internet lalu coba upload ke Strava lagi.');
  }

  onStage?.('Memeriksa token Strava...');
  const { config, refreshed } = await ensureFreshStravaConfig(rawConfig);

  onStage?.('Menyiapkan file biner .FIT...');
  const gpsStatus = inspectActivityGps(activity);
  const fitBytes = exportActivityToFit(activity);
  const slug = activity.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 48) || 'trainingbike_ride';
  const filename = `${slug}_${activity.startedAt}.fit`;
  const description = buildStravaUploadDescription(activity);
  const activityType: 'virtualride' | 'ride' = config.uploadAsVirtualRide ? 'virtualride' : 'ride';
  const externalId = `trainingbike_${activity.id}`;
  // CRITICAL: Strava suppresses the GPS map whenever trainer=1 is passed!
  // Only set trainer=true when the activity genuinely has no GPS route coordinates.
  const isStationaryTrainer = !gpsStatus.hasGps;

  onStage?.('Mengunggah ke Strava...');
  let uploadResp: StravaUploadStatusResponse;

  if (hasElectronStravaBridge()) {
    uploadResp = await window.trainingBikeDesktop!.strava!.uploadFit({
      accessToken: config.accessToken,
      fitBase64: uint8ArrayToBase64(fitBytes),
      filename,
      name: activity.title,
      description,
      externalId,
      activityType,
      trainer: isStationaryTrainer,
    });
  } else {
    const form = new FormData();
    const fitCopy = new Uint8Array(fitBytes);
    form.append('file', new Blob([fitCopy.buffer], { type: 'application/octet-stream' }), filename);
    form.append('data_type', 'fit');
    form.append('name', activity.title);
    form.append('description', description);
    form.append('external_id', externalId);
    form.append('trainer', isStationaryTrainer ? '1' : '0');
    form.append('activity_type', activityType);

    const res = await fetch(`${getWebProxyBase()}/api/v3/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.accessToken}` },
      body: form,
    });
    uploadResp = await parseJsonOrThrow<StravaUploadStatusResponse>(res, 'Gagal mengunggah ke Strava');
  }

  const uploadId = String(uploadResp.id_str ?? uploadResp.id);
  if (uploadResp.error) {
    // Handle Strava "duplicate of activity <id>" cleanly so user still gets the link!
    const dupMatch = uploadResp.error.match(/duplicate of activity (\d+)/i);
    if (dupMatch) {
      const existingId = dupMatch[1];
      return {
        uploadId,
        activityId: existingId,
        stravaUrl: `https://www.strava.com/activities/${existingId}`,
        updatedConfig: config,
        tokenRefreshed: refreshed,
      };
    }
    throw new Error(`Strava menolak file: ${uploadResp.error}`);
  }

  let current = uploadResp;
  for (let attempt = 0; attempt < 15 && !current.activity_id; attempt++) {
    onStage?.(`Memproses di Strava (${attempt + 1}/15)...`);
    await new Promise((resolve) => setTimeout(resolve, 1500));

    if (hasElectronStravaBridge()) {
      current = await window.trainingBikeDesktop!.strava!.pollUpload({
        accessToken: config.accessToken,
        uploadId,
      });
    } else {
      const pollRes = await fetch(`${getWebProxyBase()}/api/v3/uploads/${uploadId}`, {
        headers: { Authorization: `Bearer ${config.accessToken}` },
      });
      current = await parseJsonOrThrow<StravaUploadStatusResponse>(pollRes, 'Gagal cek status upload Strava');
    }

    if (current.error) {
      const dupMatch = current.error.match(/duplicate of activity (\d+)/i);
      if (dupMatch) {
        const existingId = dupMatch[1];
        return {
          uploadId,
          activityId: existingId,
          stravaUrl: `https://www.strava.com/activities/${existingId}`,
          updatedConfig: config,
          tokenRefreshed: refreshed,
        };
      }
      throw new Error(`Strava gagal memproses aktivitas: ${current.error}`);
    }
  }

  if (!current.activity_id) {
    throw new Error(
      `Upload diterima Strava (ID ${uploadId}) namun masih diproses di antrean Strava. Cek akun Strava kamu beberapa saat lagi.`,
    );
  }

  const activityId = String(current.activity_id);
  return {
    uploadId,
    activityId,
    stravaUrl: `https://www.strava.com/activities/${activityId}`,
    updatedConfig: config,
    tokenRefreshed: refreshed,
  };
}

export function formatAthleteName(athlete?: StravaTokenResponse['athlete']): string {
  if (!athlete) return 'Strava Athlete';
  const full = `${athlete.firstname ?? ''} ${athlete.lastname ?? ''}`.trim();
  return full || athlete.username || `Athlete #${athlete.id}`;
}
