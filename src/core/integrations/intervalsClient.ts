import type { ActivityRecord, IntervalsConnectionConfig } from '../../types/cycling';
import { exportActivityToFit } from '../export/fit';
import { buildStravaUploadDescription, uint8ArrayToBase64 } from '../strava/stravaClient';

export interface IntervalsAthleteResponse {
  id: string;
  name?: string;
  firstname?: string;
  lastname?: string;
  profile_medium?: string;
  icu_weight?: number;
}

export interface IntervalsUploadResponse {
  id?: string;
  icu_athlete_id?: string;
  name?: string;
  type?: string;
  distance?: number;
  moving_time?: number;
  activities?: Array<{ id?: string }>;
}

export interface IntervalsDesktopBridge {
  testConnection: (params: {
    apiKey: string;
    athleteId: string;
  }) => Promise<IntervalsAthleteResponse>;
  uploadFit: (params: {
    apiKey: string;
    athleteId: string;
    fitBase64: string;
    filename: string;
    name: string;
    description: string;
    externalId: string;
  }) => Promise<IntervalsUploadResponse>;
}

export function hasElectronIntervalsBridge(): boolean {
  return typeof window !== 'undefined' && Boolean(window.trainingBikeDesktop?.intervals);
}

/**
 * Build the official HTTP Basic Auth header for Intervals.icu Personal API Key:
 * Username is the literal string `API_KEY`, password is the user's personal API key.
 */
export function buildIntervalsAuthHeader(apiKey: string): string {
  const token = `API_KEY:${apiKey.trim()}`;
  const b64 =
    typeof btoa === 'function'
      ? btoa(token)
      : Buffer.from(token, 'utf-8').toString('base64');
  return `Basic ${b64}`;
}

export function normalizeIntervalsAthleteId(athleteId?: string): string {
  const clean = (athleteId || '').trim();
  return clean || '0';
}

export function buildIntervalsActivityUrl(activityId: string): string {
  return `https://intervals.icu/activities/${encodeURIComponent(activityId)}`;
}

export function extractIntervalsActivityId(resp: IntervalsUploadResponse): string | null {
  if (resp.id) return String(resp.id);
  if (Array.isArray(resp.activities) && resp.activities[0]?.id) {
    return String(resp.activities[0].id);
  }
  return null;
}

export function formatIntervalsAthleteName(athlete?: IntervalsAthleteResponse): string {
  if (!athlete) return 'Intervals.icu Athlete';
  const full = athlete.name?.trim() || `${athlete.firstname ?? ''} ${athlete.lastname ?? ''}`.trim();
  return full || `Athlete ${athlete.id}`;
}

async function parseIntervalsJson<T>(res: Response, label: string): Promise<T> {
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const obj = json as { error?: string; message?: string; status?: number } | null;
    const detail =
      obj?.error ||
      obj?.message ||
      (res.status === 401 || res.status === 403
        ? 'API Key tidak valid atau Athlete ID salah. Periksa ulang di intervals.icu/settings → Developer Settings.'
        : text.slice(0, 180));
    throw new Error(`${label} (HTTP ${res.status}): ${detail}`);
  }
  return (json ?? {}) as T;
}

/**
 * Validate an Intervals.icu API Key and retrieve the athlete's profile (name & canonical ID).
 */
export async function testIntervalsConnection(params: {
  apiKey: string;
  athleteId?: string;
}): Promise<IntervalsAthleteResponse> {
  const cleanKey = params.apiKey.trim();
  const aid = normalizeIntervalsAthleteId(params.athleteId);
  if (!cleanKey) {
    throw new Error('Masukkan Personal API Key Intervals.icu terlebih dahulu.');
  }

  if (hasElectronIntervalsBridge()) {
    return window.trainingBikeDesktop!.intervals!.testConnection({
      apiKey: cleanKey,
      athleteId: aid,
    });
  }

  const res = await fetch(`/intervals-api/api/v1/athlete/${encodeURIComponent(aid)}`, {
    method: 'GET',
    headers: {
      Authorization: buildIntervalsAuthHeader(cleanKey),
      Accept: 'application/json',
    },
  });
  return parseIntervalsJson<IntervalsAthleteResponse>(res, 'Gagal verifikasi Intervals.icu');
}

export interface IntervalsUploadResult {
  activityId: string;
  intervalsUrl: string;
}

/**
 * Encode an ActivityRecord to Garmin .FIT v2.0 (with GPS map, Power, HR, Cadence, Elevation)
 * and upload directly to Intervals.icu official API v1 (`POST /api/v1/athlete/{id}/activities`).
 */
export async function uploadActivityRecordToIntervals(
  activity: ActivityRecord,
  config: IntervalsConnectionConfig,
  onStage?: (stage: string) => void,
): Promise<IntervalsUploadResult> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Sedang offline — sambungkan internet lalu coba upload ke Intervals.icu lagi.');
  }
  const cleanKey = config.apiKey?.trim();
  if (!cleanKey) {
    throw new Error('Intervals.icu belum terhubung. Masukkan API Key di tab Profil terlebih dahulu.');
  }

  const aid = normalizeIntervalsAthleteId(config.athleteId);

  onStage?.('Menyiapkan file .FIT...');
  const fitBytes = exportActivityToFit(activity);
  const slug =
    activity.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 48) || 'trainingbike_ride';
  const filename = `${slug}_${activity.startedAt}.fit`;
  const description = buildStravaUploadDescription(activity);
  const externalId = `trainingbike_${activity.id}`;

  onStage?.('Mengunggah ke Intervals.icu...');
  let resp: IntervalsUploadResponse;

  if (hasElectronIntervalsBridge()) {
    resp = await window.trainingBikeDesktop!.intervals!.uploadFit({
      apiKey: cleanKey,
      athleteId: aid,
      fitBase64: uint8ArrayToBase64(fitBytes),
      filename,
      name: activity.title,
      description,
      externalId,
    });
  } else {
    const qs = new URLSearchParams({
      name: activity.title,
      description,
      external_id: externalId,
    });
    const form = new FormData();
    const fitCopy = new Uint8Array(fitBytes);
    form.append('file', new Blob([fitCopy.buffer], { type: 'application/octet-stream' }), filename);

    const res = await fetch(
      `/intervals-api/api/v1/athlete/${encodeURIComponent(aid)}/activities?${qs.toString()}`,
      {
        method: 'POST',
        headers: {
          Authorization: buildIntervalsAuthHeader(cleanKey),
          Accept: 'application/json',
        },
        body: form,
      },
    );
    resp = await parseIntervalsJson<IntervalsUploadResponse>(res, 'Gagal mengunggah ke Intervals.icu');
  }

  const activityId = extractIntervalsActivityId(resp);
  if (!activityId) {
    throw new Error('File diterima Intervals.icu namun ID aktivitas tidak dikembalikan. Cek dashboard Intervals.icu kamu.');
  }

  return {
    activityId,
    intervalsUrl: buildIntervalsActivityUrl(activityId),
  };
}
