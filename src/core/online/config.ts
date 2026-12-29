const DEFAULT_API_BASE = 'http://localhost:8080';

export function getApiBaseUrl(): string {
  const envUrl = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
  const stored = typeof localStorage !== 'undefined' ? localStorage.getItem('tb_api_base_url')?.trim() : undefined;
  const chosen = stored || envUrl || DEFAULT_API_BASE;
  return chosen.replace(/\/+$/, '');
}

export function setCustomApiBaseUrl(url: string | null): void {
  if (typeof localStorage === 'undefined') return;
  if (!url || !url.trim()) {
    localStorage.removeItem('tb_api_base_url');
  } else {
    localStorage.setItem('tb_api_base_url', url.trim().replace(/\/+$/, ''));
  }
}

export function getWsUrl(token: string, roomId: string): string {
  const base = getApiBaseUrl();
  const wsBase = base.startsWith('https://')
    ? base.replace(/^https:\/\//, 'wss://')
    : base.replace(/^http:\/\//, 'ws://');
  const q = new URLSearchParams({ token, room: roomId });
  return `${wsBase}/ws/ride?${q.toString()}`;
}
