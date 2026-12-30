import type { WindVector } from '../aerodynamics';
import { backgroundTicker } from '../backgroundTicker';
import { getWsUrl } from './config';

export interface OnlineBotSnapshot {
  app?: number[];
  uid: string;
  name: string;
  role: 'pacer' | 'bot';
  wkg: number;
  w: number;
  d: number;
  v: number;
  rpm: number;
  g: number;
  lane: number;
  jersey: string;
  bike: string;
  draft: number;
  tierId: string;
  lat?: number;
  lon?: number;
  ele?: number;
  hdg?: number;
}

export interface OnlineRiderSnapshot {
  app?: number[];
  uid: string;
  name: string;
  role: 'live';
  src: 'ble_hardware' | 'virtual_simulator';
  wkg: number;
  w: number;
  d: number;
  v: number;
  rpm: number;
  g: number;
  lane: number;
  draft: number;
  jersey: string;
  bike: string;
  lat?: number;
  lon?: number;
  ele?: number;
  hdg?: number;
  emote?: string;
}

export interface MapDotEntry {
  uid: string;
  lat: number;
  lon: number;
  jersey: string;
}

export interface LiveTelemetryPayload {
  d: number;
  v: number;
  w: number;
  wkg: number;
  rpm: number;
  g: number;
  lane: number;
  draft: number;
  lat?: number;
  lon?: number;
  ele?: number;
  hdg?: number;
}

export type RealtimeConnState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface RealtimeCallbacks {
  onStateChange?: (state: RealtimeConnState, wasReconnect: boolean) => void;
  onWelcome?: (msg: {
    uid: string;
    room: string;
    totalHumans: number;
    botCount: number;
    totalPackCount: number;
    pacerTargetWkg?: number;
    wind: WindVector;
  }) => void;
  onBatch?: (msg: {
    srvTs: number;
    totalHumans: number;
    botCount: number;
    wind: WindVector;
    keepTogether?: boolean;
    groupAvgSpeedKmh?: number;
    bots: OnlineBotSnapshot[];
    riders: OnlineRiderSnapshot[];
  }) => void;
  onMapDots?: (dots: MapDotEntry[]) => void;
  onKudos?: (fromName: string, fromUid: string) => void;
  onGroupEvent?: (ev: {
    room: string;
    status: string;
    countdownSec?: number;
    startAtMs?: number;
    keepTogether?: boolean;
    userId?: string;
    isReady?: boolean;
  }) => void;
  onNeedFreshToken?: () => Promise<string | null>;
}

const STALE_SOCKET_TIMEOUT_MS = 6500;
const STALE_SOCKET_HIDDEN_TIMEOUT_MS = 16000;
const WATCHDOG_INTERVAL_MS = 2500;
const WATCHDOG_TICKER_CHANNEL = 'realtime-ws-watchdog';

class RealtimeClient {
  private ws: WebSocket | null = null;
  private token = '';
  private roomId = '';
  private joinPayload: Record<string, unknown> | null = null;
  private lastTelemetry: LiveTelemetryPayload | null = null;
  private callbacks: RealtimeCallbacks = {};
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private lastMessageAtMs = 0;
  private attempt = 0;
  private hasConnectedOnce = false;
  private intentionalClose = false;
  private state: RealtimeConnState = 'disconnected';

  getState(): RealtimeConnState {
    return this.state;
  }

  getRoomId(): string {
    return this.roomId;
  }

  updateToken(nextToken: string): void {
    this.token = nextToken;
  }

  private setState(next: RealtimeConnState, wasReconnect = false) {
    if (this.state === next && !wasReconnect) return;
    this.state = next;
    this.callbacks.onStateChange?.(next, wasReconnect);
  }

  updateAppearance(app:number[],jersey?:string,bike?:string) {
    if(!this.joinPayload)return;
    Object.assign(this.joinPayload,{app,jersey,bike});
    if(this.ws?.readyState===WebSocket.OPEN)this.ws.send(JSON.stringify(this.joinPayload));
  }

  connect(params: {
    token: string;
    roomId: string;
    joinProfile: {
      app?: number[];
      name: string;
      jersey: string;
      bike: string;
      weightKg: number;
      src: 'ble_hardware' | 'virtual_simulator';
    };
    callbacks: RealtimeCallbacks;
  }): void {
    this.disconnect();
    this.intentionalClose = false;
    this.hasConnectedOnce = false;
    this.attempt = 0;
    this.token = params.token;
    this.roomId = params.roomId;
    this.joinPayload = { t: 'join', room: params.roomId, ...params.joinProfile };
    this.callbacks = params.callbacks;
    this.startWatchdog();
    this.openSocket();
  }

  /**
   * Called immediately when browser fires `offline` so we don't wait 60s for a half-open TCP timeout.
   * Keeps roomId, joinPayload, and lastTelemetry intact so the rider stays on track and auto-rejoins.
   */
  handleBrowserOffline(): void {
    if (this.intentionalClose || !this.roomId) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const cur = this.ws;
    this.ws = null;
    if (cur) {
      cur.onclose = null;
      cur.onerror = null;
      cur.onmessage = null;
      try {
        cur.close(4000, 'offline');
      } catch {
        // Ignore already-closed socket
      }
    }
    this.setState('reconnecting');
  }

  /**
   * Called immediately when browser fires `online` — cancels any backoff sleep and reconnects now!
   */
  triggerImmediateReconnect(): void {
    if (this.intentionalClose || !this.roomId || !this.token) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN && Date.now() - this.lastMessageAtMs < STALE_SOCKET_TIMEOUT_MS) {
      return;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.attempt = 0;
    this.setState('reconnecting');

    const reopen = () => {
      if (this.intentionalClose) return;
      this.openSocket();
    };
    if (this.callbacks.onNeedFreshToken) {
      void this.callbacks
        .onNeedFreshToken()
        .then((fresh) => {
          if (fresh) this.token = fresh;
          reopen();
        })
        .catch(() => reopen());
    } else {
      reopen();
    }
  }

  private startWatchdog(): void {
    this.stopWatchdog();
    backgroundTicker.start(WATCHDOG_TICKER_CHANNEL, WATCHDOG_INTERVAL_MS, (nowMs) => {
      if (this.intentionalClose || !this.roomId) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (this.state !== 'reconnecting') this.handleBrowserOffline();
        return;
      }
      const isHidden = typeof document !== 'undefined' && document.hidden;
      const staleThresholdMs = isHidden ? STALE_SOCKET_HIDDEN_TIMEOUT_MS : STALE_SOCKET_TIMEOUT_MS;
      // Detect silent half-open TCP socket (no welcome/batch frame while claiming OPEN)
      if (
        this.ws &&
        this.ws.readyState === WebSocket.OPEN &&
        this.lastMessageAtMs > 0 &&
        nowMs - this.lastMessageAtMs > staleThresholdMs
      ) {
        const stale = this.ws;
        this.ws = null;
        stale.onclose = null;
        try {
          stale.close(4001, 'stale');
        } catch {
          // Ignore
        }
        this.scheduleReconnect();
      }
    });
  }

  private stopWatchdog(): void {
    backgroundTicker.stop(WATCHDOG_TICKER_CHANNEL);
  }

  private openSocket(): void {
    if (this.intentionalClose || !this.token || !this.roomId) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.setState('reconnecting');
      return;
    }

    // Tear down any previous socket safely before opening a fresh one
    if (this.ws) {
      const prev = this.ws;
      this.ws = null;
      prev.onopen = null;
      prev.onmessage = null;
      prev.onclose = null;
      prev.onerror = null;
      try {
        prev.close(1000, 'replace');
      } catch {
        // Ignore
      }
    }

    this.setState(this.hasConnectedOnce || this.attempt > 0 ? 'reconnecting' : 'connecting');

    try {
      const ws = new WebSocket(getWsUrl(this.token, this.roomId));
      this.ws = ws;

      ws.onopen = () => {
        if (this.ws !== ws) return;
        const wasReconnect = this.hasConnectedOnce;
        this.hasConnectedOnce = true;
        this.attempt = 0;
        this.lastMessageAtMs = Date.now();
        this.setState('connected', wasReconnect);
        if (this.joinPayload) {
          ws.send(JSON.stringify(this.joinPayload));
        }
        // Immediately restore exact track position on the server after a mid-ride reconnect!
        if (this.lastTelemetry) {
          ws.send(JSON.stringify({ t: 'tel', ...this.lastTelemetry, ts: Date.now() }));
        }
      };

      ws.onmessage = (ev) => {
        if (this.ws !== ws) return;
        this.lastMessageAtMs = Date.now();
        try {
          const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
          switch (msg.t) {
            case 'welcome':
              this.callbacks.onWelcome?.({
                uid: String(msg.uid),
                room: String(msg.room),
                totalHumans: Number(msg.totalHumans ?? 0),
                botCount: Number(msg.botCount ?? 0),
                totalPackCount: Number(msg.totalPackCount ?? 0),
                pacerTargetWkg: msg.pacerTargetWkg ? Number(msg.pacerTargetWkg) : undefined,
                wind: (msg.wind as WindVector) ?? { speedKmh: 0, fromDeg: 45, gustKmh: 0, preset: 'calm' },
              });
              break;
            case 'batch':
              this.callbacks.onBatch?.({
                srvTs: Number(msg.srvTs ?? Date.now()),
                totalHumans: Number(msg.totalHumans ?? 0),
                botCount: Number(msg.botCount ?? 0),
                wind: (msg.wind as WindVector) ?? { speedKmh: 0, fromDeg: 45, gustKmh: 0, preset: 'calm' },
                keepTogether: Boolean(msg.keepTogether),
                groupAvgSpeedKmh: msg.groupAvgSpeedKmh ? Number(msg.groupAvgSpeedKmh) : undefined,
                bots: (msg.bots as OnlineBotSnapshot[]) ?? [],
                riders: (msg.riders as OnlineRiderSnapshot[]) ?? [],
              });
              break;
            case 'map_dots': {
              const rawDots = (msg.dots as Array<[string, number, number, string]>) ?? [];
              this.callbacks.onMapDots?.(
                rawDots.map(([uid, lat, lon, jersey]) => ({ uid, lat, lon, jersey })),
              );
              break;
            }
            case 'kudos_rx':
              this.callbacks.onKudos?.(String(msg.fromName ?? 'Rider'), String(msg.fromUid ?? ''));
              break;
            case 'group_event':
              this.callbacks.onGroupEvent?.({
                room: String(msg.room ?? ''),
                status: String(msg.status ?? ''),
                countdownSec: msg.countdownSec ? Number(msg.countdownSec) : undefined,
                startAtMs: msg.startAtMs ? Number(msg.startAtMs) : undefined,
                keepTogether: Boolean(msg.keepTogether),
                userId: msg.userId ? String(msg.userId) : undefined,
                isReady: typeof msg.isReady === 'boolean' ? msg.isReady : undefined,
              });
              break;
          }
        } catch {
          // Ignore malformed WS frame
        }
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.ws = null;
        if (!this.intentionalClose) {
          this.scheduleReconnect();
        } else {
          this.setState('disconnected');
        }
      };

      ws.onerror = () => {
        // onclose handles backoff
      };
    } catch {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.intentionalClose || !this.roomId) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    const delayMs = Math.min(10000, 1000 * Math.pow(1.6, this.attempt));
    this.attempt = Math.min(this.attempt + 1, 6);
    this.setState('reconnecting');
    this.reconnectTimer = setTimeout(() => {
      if (this.intentionalClose) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        // Stay calmly in reconnecting state without spamming failed sockets until browser comes back online
        this.scheduleReconnect();
        return;
      }
      if (this.callbacks.onNeedFreshToken) {
        void this.callbacks
          .onNeedFreshToken()
          .then((fresh) => {
            if (fresh) this.token = fresh;
            this.openSocket();
          })
          .catch(() => this.openSocket());
      } else {
        this.openSocket();
      }
    }, delayMs);
  }

  sendTelemetry(payload: LiveTelemetryPayload): void {
    // Always remember latest position so reconnect immediately restores rider on the exact meter
    this.lastTelemetry = payload;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ t: 'tel', ...payload, ts: Date.now() }));
    }
  }

  sendKudos(targetUid: string): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ t: 'kudos', to: targetUid }));
    }
  }

  sendEmote(code: 'wave' | 'fire' | 'climb' | 'draft'): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ t: 'emote', code }));
    }
  }

  sendReady(isReady: boolean): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ t: 'ready', isReady }));
    }
  }

  disconnect(): void {
    this.intentionalClose = true;
    this.stopWatchdog();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      const cur = this.ws;
      this.ws = null;
      cur.onopen = null;
      cur.onmessage = null;
      cur.onclose = null;
      cur.onerror = null;
      try {
        cur.close(1000, 'bye');
      } catch {
        // Ignore close error
      }
    }
    this.roomId = '';
    this.joinPayload = null;
    this.lastTelemetry = null;
    this.lastMessageAtMs = 0;
    this.setState('disconnected');
  }
}

export const realtimeClient = new RealtimeClient();
