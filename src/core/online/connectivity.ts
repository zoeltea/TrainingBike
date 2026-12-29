import { getApiBaseUrl } from './config';

export type ConnectivityStatus = 'checking' | 'online' | 'offline';

export interface ServerHealthSnapshot {
  status: ConnectivityStatus;
  latencyMs: number | null;
  onlineRidersCount: number;
  googleOAuthEnabled: boolean;
  pelotonTiers: number;
  botsPerPeloton: number;
  checkedAtMs: number;
  error?: string;
}

/**
 * 2-layer connectivity probe:
 *  Layer 1: navigator.onLine (instant)
 *  Layer 2: GET {API_BASE_URL}/api/v1/healthz with 2.5s timeout
 */
export async function probeServerConnectivity(timeoutMs = 2500): Promise<ServerHealthSnapshot> {
  const now = Date.now();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      status: 'offline',
      latencyMs: null,
      onlineRidersCount: 0,
      googleOAuthEnabled: false,
      pelotonTiers: 7,
      botsPerPeloton: 8,
      checkedAtMs: now,
      error: 'Perangkat tidak terhubung ke internet.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();

  try {
    const res = await fetch(`${getApiBaseUrl()}/api/v1/healthz`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    if (!res.ok) {
      return {
        status: 'offline',
        latencyMs: null,
        onlineRidersCount: 0,
        googleOAuthEnabled: false,
        pelotonTiers: 7,
        botsPerPeloton: 8,
        checkedAtMs: Date.now(),
        error: `Server merespons HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as {
      status?: string;
      onlineRidersCount?: number;
      googleOAuthEnabled?: boolean;
      pelotonTiers?: number;
      botsPerPeloton?: number;
    };
    if (data.status !== 'ok') {
      return {
        status: 'offline',
        latencyMs: null,
        onlineRidersCount: 0,
        googleOAuthEnabled: false,
        pelotonTiers: 7,
        botsPerPeloton: 8,
        checkedAtMs: Date.now(),
        error: 'Database server belum siap.',
      };
    }
    return {
      status: 'online',
      latencyMs,
      onlineRidersCount: Number(data.onlineRidersCount ?? 0),
      googleOAuthEnabled: Boolean(data.googleOAuthEnabled),
      pelotonTiers: Number(data.pelotonTiers ?? 7),
      botsPerPeloton: Number(data.botsPerPeloton ?? 8),
      checkedAtMs: Date.now(),
    };
  } catch (err) {
    const aborted = err instanceof Error && err.name === 'AbortError';
    return {
      status: 'offline',
      latencyMs: null,
      onlineRidersCount: 0,
      googleOAuthEnabled: false,
      pelotonTiers: 7,
      botsPerPeloton: 8,
      checkedAtMs: Date.now(),
      error: aborted
        ? 'Koneksi ke server melebihi batas waktu (timeout).'
        : 'Server online tidak dapat dijangkau.',
    };
  } finally {
    clearTimeout(timer);
  }
}
