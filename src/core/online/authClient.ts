import type { AuthMetaRecord, RiderProfile } from '../../types/cycling';
import { db } from '../../db/database';
import { getApiBaseUrl } from './config';

export interface OnlineUser {
  id: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  avatarUrl?: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresInSec: number;
}

export interface AuthResponse {
  user: OnlineUser;
  profile?: Partial<RiderProfile>;
  tokens: TokenPair;
}

function detectPlatform(): 'electron' | 'android' | 'web' {
  if (typeof window === 'undefined') return 'web';
  const w = window as {
    trainingBikeDesktop?: unknown;
    Capacitor?: { isNativePlatform?: () => boolean };
  };
  if (w.trainingBikeDesktop) return 'electron';
  if (w.Capacitor?.isNativePlatform?.()) return 'android';
  return 'web';
}

function getDeviceLabel(): string {
  const plat = detectPlatform();
  if (plat === 'electron') return 'TrainingBike Desktop';
  if (plat === 'android') return 'TrainingBike Android';
  return 'TrainingBike Web';
}

function toBase64Url(bytes: Uint8Array): string {
  let str = '';
  for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function generatePkce(): Promise<{ verifier: string; challenge: string }> {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  const verifier = toBase64Url(raw);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = toBase64Url(new Uint8Array(digest));
  return { verifier, challenge };
}

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${getApiBaseUrl()}${path}`, {
    credentials: 'include',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(body.error || `HTTP ${res.status}`);
  }
  return body;
}

export async function registerOnlineAccount(
  email: string,
  password: string,
  displayName: string,
): Promise<AuthResponse> {
  const resp = await apiJson<AuthResponse>('/api/v1/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password, displayName, deviceLabel: getDeviceLabel() }),
  });
  await saveAuthMeta(resp.user, resp.tokens.refreshToken);
  return resp;
}

export async function loginOnlineAccount(email: string, password: string): Promise<AuthResponse> {
  const resp = await apiJson<AuthResponse>('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password, deviceLabel: getDeviceLabel() }),
  });
  await saveAuthMeta(resp.user, resp.tokens.refreshToken);
  return resp;
}

export async function refreshOnlineSession(refreshToken?: string): Promise<{ user: OnlineUser; tokens: TokenPair }> {
  const resp = await apiJson<{ user: OnlineUser; tokens: TokenPair }>('/api/v1/auth/refresh', {
    method: 'POST',
    body: JSON.stringify({ refreshToken: refreshToken || '', deviceLabel: getDeviceLabel() }),
  });
  await saveAuthMeta(resp.user, resp.tokens.refreshToken);
  return resp;
}

interface ElectronAuthBridge {
  getCallbackUrl: () => Promise<string>;
  startGoogleOAuth: (startUrl: string) => Promise<{ authCode?: string }>;
  saveRefreshToken: (token: string) => Promise<{ encrypted: boolean; ok: boolean }>;
  loadRefreshToken: () => Promise<string | null>;
  clearRefreshToken: () => Promise<{ ok: boolean }>;
}

function getElectronAuthBridge(): ElectronAuthBridge | null {
  if (typeof window === 'undefined') return null;
  const desktop = (window as { trainingBikeDesktop?: { auth?: ElectronAuthBridge } }).trainingBikeDesktop;
  return desktop?.auth ?? null;
}

export async function logoutOnlineSession(refreshToken?: string): Promise<void> {
  await fetch(`${getApiBaseUrl()}/api/v1/auth/logout`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: refreshToken || '' }),
  }).catch(() => undefined);
  const bridge = getElectronAuthBridge();
  if (bridge) {
    await bridge.clearRefreshToken().catch(() => undefined);
  }
  await db.authMeta.delete('current').catch(() => undefined);
}

/**
 * Starts Google OAuth 2.0 + PKCE.
 * - On Electron Desktop: opens system browser + captures loopback callback + returns AuthResponse directly.
 * - On Android Capacitor: passes platform=android (com.trainingbike.app://auth/callback).
 * - On Web PWA: performs standard browser redirect (completes via finishGoogleOAuthIfPresent).
 */
export async function startGoogleOAuthRedirect(): Promise<AuthResponse | null> {
  const { verifier, challenge } = await generatePkce();
  const bridge = getElectronAuthBridge();
  const platform = detectPlatform();

  if (bridge) {
    const callbackUrl = await bridge.getCallbackUrl();
    const startUrl = `${getApiBaseUrl()}/api/v1/auth/google/start?platform=electron&code_challenge=${encodeURIComponent(challenge)}&return_url=${encodeURIComponent(callbackUrl)}`;
    const result = await bridge.startGoogleOAuth(startUrl);
    if (!result?.authCode) {
      throw new Error('Kode otorisasi Google tidak diterima.');
    }
    const resp = await apiJson<AuthResponse>('/api/v1/auth/oauth/exchange', {
      method: 'POST',
      body: JSON.stringify({ authCode: result.authCode, codeVerifier: verifier, deviceLabel: getDeviceLabel() }),
    });
    await saveAuthMeta(resp.user, resp.tokens.refreshToken);
    return resp;
  }

  if (typeof sessionStorage !== 'undefined') {
    sessionStorage.setItem('tb_google_pkce_verifier', verifier);
  }
  const returnUrl =
    platform === 'android'
      ? 'com.trainingbike.app://auth/callback'
      : window.location.origin + window.location.pathname;
  const startUrl = `${getApiBaseUrl()}/api/v1/auth/google/start?platform=${platform}&code_challenge=${encodeURIComponent(challenge)}&return_url=${encodeURIComponent(returnUrl)}`;
  window.location.href = startUrl;
  return null;
}

export async function finishGoogleOAuthIfPresent(): Promise<AuthResponse | null> {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const authCode = params.get('auth_code');
  if (!authCode) return null;

  const verifier = sessionStorage.getItem('tb_google_pkce_verifier') || '';
  sessionStorage.removeItem('tb_google_pkce_verifier');
  // Strip auth_code from URL cleanly
  params.delete('auth_code');
  const nextQuery = params.toString();
  window.history.replaceState({}, '', `${window.location.pathname}${nextQuery ? '?' + nextQuery : ''}`);

  if (!verifier) {
    throw new Error('PKCE verifier tidak ditemukan. Ulangi Login Google.');
  }

  const resp = await apiJson<AuthResponse>('/api/v1/auth/oauth/exchange', {
    method: 'POST',
    body: JSON.stringify({ authCode, codeVerifier: verifier, deviceLabel: getDeviceLabel() }),
  });
  await saveAuthMeta(resp.user, resp.tokens.refreshToken);
  return resp;
}

export async function getSavedAuthMeta(): Promise<AuthMetaRecord | null> {
  const meta = (await db.authMeta.get('current')) ?? null;
  if (!meta) return null;
  const bridge = getElectronAuthBridge();
  if (bridge && !meta.refreshToken) {
    const encryptedToken = await bridge.loadRefreshToken().catch(() => null);
    if (encryptedToken) {
      return { ...meta, refreshToken: encryptedToken };
    }
  }
  return meta;
}

async function saveAuthMeta(user: OnlineUser, refreshToken: string): Promise<void> {
  const existing = await db.authMeta.get('current');
  const bridge = getElectronAuthBridge();
  const platform = detectPlatform();
  let storedInVault = false;
  if (bridge) {
    const res = await bridge.saveRefreshToken(refreshToken).catch(() => ({ encrypted: false, ok: false }));
    storedInVault = res.encrypted;
  }
  const isHttpsWeb = platform === 'web' && typeof window !== 'undefined' && window.location.protocol === 'https:';
  await db.authMeta.put({
    key: 'current',
    userId: user.id,
    email: user.email,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    refreshToken: storedInVault || isHttpsWeb ? undefined : refreshToken,
    lastSyncedAtMs: existing?.userId === user.id ? existing.lastSyncedAtMs : 0,
    updatedAt: Date.now(),
  });
}
