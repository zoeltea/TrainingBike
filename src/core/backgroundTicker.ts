/**
 * Background-resilient ticker & keep-alive manager for TrainingBike.
 *
 * Why this exists:
 * Chromium / Chrome / Edge aggressively throttle or freeze main-thread `setInterval`
 * and completely suspend `requestAnimationFrame` when a browser window is minimized,
 * occluded by another window, or put in background standby.
 *
 * Solution:
 * 1. Dedicated Web Worker timer thread (`new Worker(Blob)`) — exempt from main-thread
 *    `rAF` pause and Intensive Wake-Up Throttling (1/min cap), keeping 1 Hz ride physics,
 *    2 Hz Virtual Simulator telemetry, and WebSocket broadcasts alive while minimized.
 * 2. Web Locks API (`navigator.locks`) while a ride is active — prevents Chromium
 *    Page Freezing / Tab Sleeping / Memory Saver from suspending the active ride tab.
 * 3. Optional Screen Wake Lock (`navigator.wakeLock`) — keeps screen/OS awake during workouts.
 * 4. Wall-clock whole-second catch-up helper (`computeElapsedWholeSeconds`) so even if
 *    the OS enters hardware sleep, resuming immediately integrates all elapsed seconds.
 */

export interface ElapsedStepsResult {
  steps: number;
  nextAnchorMs: number;
}

/**
 * Computes exact whole seconds elapsed since `lastTickAtMs` without clock drift.
 * Caps catch-up steps per single wakeup so long OS hibernations never freeze the UI thread.
 */
export function computeElapsedWholeSeconds(
  lastTickAtMs: number,
  nowMs: number,
  maxCatchupSec = 600,
): ElapsedStepsResult {
  if (!Number.isFinite(lastTickAtMs) || lastTickAtMs <= 0) {
    return { steps: 1, nextAnchorMs: nowMs };
  }
  const diffMs = nowMs - lastTickAtMs;
  if (diffMs < 950) {
    return { steps: 0, nextAnchorMs: lastTickAtMs };
  }
  const wholeSec = Math.max(1, Math.floor((diffMs + 50) / 1000));
  if (wholeSec > maxCatchupSec) {
    // Re-anchor to current wall clock after extreme sleep/hibernation so future ticks don't backlog forever
    return { steps: maxCatchupSec, nextAnchorMs: nowMs };
  }
  return {
    steps: wholeSec,
    nextAnchorMs: lastTickAtMs + wholeSec * 1000,
  };
}

type TickCallback = (nowMs: number) => void;

const WORKER_SCRIPT = `
const timers = new Map();
self.onmessage = function(ev) {
  const msg = ev.data || {};
  if (msg.cmd === 'start' && msg.id) {
    if (timers.has(msg.id)) {
      clearInterval(timers.get(msg.id));
    }
    const ms = Math.max(50, Number(msg.intervalMs) || 1000);
    const handle = setInterval(function() {
      self.postMessage({ id: msg.id, now: Date.now() });
    }, ms);
    timers.set(msg.id, handle);
  } else if (msg.cmd === 'stop' && msg.id) {
    if (timers.has(msg.id)) {
      clearInterval(timers.get(msg.id));
      timers.delete(msg.id);
    }
  } else if (msg.cmd === 'stopAll') {
    timers.forEach(function(h) { clearInterval(h); });
    timers.clear();
  }
};
`;

interface WakeLockSentinelLike {
  released?: boolean;
  release: () => Promise<void>;
}

export class BackgroundTicker {
  private worker: Worker | null = null;
  private workerUrl: string | null = null;
  private workerFailed = false;
  private callbacks = new Map<string, TickCallback>();
  private channelIntervals = new Map<string, number>();
  private fallbackTimers = new Map<string, ReturnType<typeof setInterval>>();

  private startFallbackTimer(id: string, intervalMs: number): void {
    const existing = this.fallbackTimers.get(id);
    if (existing) clearInterval(existing);
    const handle = setInterval(() => {
      const fn = this.callbacks.get(id);
      if (fn) fn(Date.now());
    }, intervalMs);
    this.fallbackTimers.set(id, handle);
  }

  private ensureWorker(): Worker | null {
    if (this.worker) return this.worker;
    if (this.workerFailed) return null;

    if (
      typeof Worker === 'undefined' ||
      typeof Blob === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      this.workerFailed = true;
      return null;
    }

    try {
      const blob = new Blob([WORKER_SCRIPT], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      const w = new Worker(url);
      w.onmessage = (ev: MessageEvent<{ id?: string; now?: number }>) => {
        const id = ev.data?.id;
        if (!id) return;
        const cb = this.callbacks.get(id);
        if (cb) {
          cb(typeof ev.data?.now === 'number' ? ev.data.now : Date.now());
        }
      };
      w.onerror = () => {
        // Gracefully migrate all active channels to main-thread fallback if worker is blocked/crashes
        this.teardownWorker();
        this.workerFailed = true;
        for (const [id, ms] of this.channelIntervals.entries()) {
          if (this.callbacks.has(id) && !this.fallbackTimers.has(id)) {
            this.startFallbackTimer(id, ms);
          }
        }
      };
      this.worker = w;
      this.workerUrl = url;
      return w;
    } catch {
      this.workerFailed = true;
      return null;
    }
  }

  private teardownWorker(): void {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // Ignore termination error
      }
      this.worker = null;
    }
    if (this.workerUrl) {
      try {
        URL.revokeObjectURL(this.workerUrl);
      } catch {
        // Ignore revoke error
      }
      this.workerUrl = null;
    }
  }

  isUsingWorker(): boolean {
    return this.worker !== null;
  }

  start(id: string, intervalMs: number, cb: TickCallback): void {
    this.stop(id);
    const safeMs = Math.max(50, Math.round(intervalMs));
    this.callbacks.set(id, cb);
    this.channelIntervals.set(id, safeMs);

    const worker = this.ensureWorker();
    if (worker) {
      worker.postMessage({ cmd: 'start', id, intervalMs: safeMs });
    } else {
      this.startFallbackTimer(id, safeMs);
    }
  }

  stop(id: string): void {
    this.callbacks.delete(id);
    this.channelIntervals.delete(id);
    if (this.worker) {
      this.worker.postMessage({ cmd: 'stop', id });
    }
    const fb = this.fallbackTimers.get(id);
    if (fb) {
      clearInterval(fb);
      this.fallbackTimers.delete(id);
    }
  }

  stopAll(): void {
    this.callbacks.clear();
    this.channelIntervals.clear();
    if (this.worker) {
      this.worker.postMessage({ cmd: 'stopAll' });
    }
    for (const fb of this.fallbackTimers.values()) {
      clearInterval(fb);
    }
    this.fallbackTimers.clear();
  }

  /**
   * Holds a Web Lock (prevents Chrome/Edge Page Freezing & Tab Sleeping while minimized)
   * and requests a Screen Wake Lock while visible so rides never pause during standby.
   * Returns an idempotent cleanup function to call when the ride ends or is discarded.
   */
  acquireRideKeepAlive(): () => void {
    let released = false;
    let releaseWebLock: (() => void) | null = null;
    let wakeLockSentinel: WakeLockSentinelLike | null = null;

    // 1. Web Locks API: exempts active ride tab from Chromium background freezing/discarding
    const nav = typeof navigator !== 'undefined' ? navigator : undefined;
    const locksApi = nav && 'locks' in nav ? (nav as Navigator & { locks?: LockManager }).locks : undefined;
    if (locksApi && typeof locksApi.request === 'function') {
      try {
        void locksApi
          .request('trainingbike-active-ride-keepalive', { mode: 'shared' }, () => {
            if (released) return Promise.resolve();
            return new Promise<void>((resolve) => {
              releaseWebLock = resolve;
            });
          })
          .catch(() => undefined);
      } catch {
        // Ignore if locks API rejects in restricted context
      }
    }

    // 2. Screen Wake Lock API: prevents laptop/phone display sleep while cycling
    const wakeLockApi =
      nav && 'wakeLock' in nav
        ? (nav as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> } }).wakeLock
        : undefined;

    const requestWakeLock = () => {
      if (released || !wakeLockApi || typeof wakeLockApi.request !== 'function') return;
      if (typeof document !== 'undefined' && document.hidden) return;
      void wakeLockApi
        .request('screen')
        .then((sentinel) => {
          if (released) {
            void sentinel.release().catch(() => undefined);
            return;
          }
          wakeLockSentinel = sentinel;
        })
        .catch(() => undefined);
    };

    requestWakeLock();

    const onVisChange = () => {
      if (!released && typeof document !== 'undefined' && !document.hidden) {
        if (!wakeLockSentinel || wakeLockSentinel.released) {
          requestWakeLock();
        }
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisChange);
    }

    return () => {
      if (released) return;
      released = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisChange);
      }
      if (releaseWebLock) {
        const fn = releaseWebLock;
        releaseWebLock = null;
        fn();
      }
      if (wakeLockSentinel) {
        const s = wakeLockSentinel;
        wakeLockSentinel = null;
        void s.release().catch(() => undefined);
      }
    };
  }
}

export const backgroundTicker = new BackgroundTicker();
