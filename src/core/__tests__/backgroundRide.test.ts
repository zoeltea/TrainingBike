import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackgroundTicker, computeElapsedWholeSeconds } from '../backgroundTicker';
import { useAppStore } from '../../store/useAppStore';
import { sensorManager } from '../ble/sensorManager';
import { PRESET_ROUTES } from '../routes/presets';

describe('Background / Minimized Ride Continuity', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-30T10:00:00.000Z'));
  });

  afterEach(async () => {
    useAppStore.getState().discardRide();
    const devs = sensorManager.getSnapshot().devices;
    for (const d of devs) {
      await sensorManager.disconnect(d.id);
    }
    vi.useRealTimers();
  });

  it('computeElapsedWholeSeconds handles normal 1s ticks, jitter, multi-second minimize catch-up, and max cap', () => {
    // Sub-second duplicate call is ignored
    expect(computeElapsedWholeSeconds(10_000, 10_400)).toEqual({
      steps: 0,
      nextAnchorMs: 10_000,
    });

    // Slight OS timer early wakeup (980ms) counts cleanly as 1s with drift-free anchor
    expect(computeElapsedWholeSeconds(10_000, 10_980)).toEqual({
      steps: 1,
      nextAnchorMs: 11_000,
    });

    // 45 seconds minimized / throttled catches up all 45 whole seconds accurately
    expect(computeElapsedWholeSeconds(10_000, 55_320)).toEqual({
      steps: 45,
      nextAnchorMs: 55_000,
    });

    // Extreme laptop hibernation (2 hours) is safely capped and re-anchored to now
    expect(computeElapsedWholeSeconds(10_000, 10_000 + 7_200_000, 600)).toEqual({
      steps: 600,
      nextAnchorMs: 10_000 + 7_200_000,
    });
  });

  it('BackgroundTicker runs multiple independent channels and stops cleanly', () => {
    const ticker = new BackgroundTicker();
    const hitsA: number[] = [];
    const hitsB: number[] = [];

    ticker.start('chan-a', 500, (t) => hitsA.push(t));
    ticker.start('chan-b', 1000, (t) => hitsB.push(t));

    vi.advanceTimersByTime(2100);
    expect(hitsA.length).toBe(4);
    expect(hitsB.length).toBe(2);

    ticker.stop('chan-a');
    vi.advanceTimersByTime(1000);
    expect(hitsA.length).toBe(4);
    expect(hitsB.length).toBe(3);

    ticker.stopAll();
    vi.advanceTimersByTime(2000);
    expect(hitsB.length).toBe(3);
  });

  it('keeps advancing cyclist distance and elapsed time when minimized/throttled with simulator power active', async () => {
    const store = useAppStore.getState();
    // Ensure a route is available in store
    if (store.routes.length === 0 && PRESET_ROUTES.length > 0) {
      useAppStore.setState({
        routes: PRESET_ROUTES,
        selectedRouteId: PRESET_ROUTES[0].id,
      });
    }

    await useAppStore.getState().connectSimulator();
    useAppStore.getState().setSimulatorEffort(200, 90);
    useAppStore.getState().startRide();

    // Let 3 normal seconds pass
    vi.advanceTimersByTime(3000);
    const beforeMinimize = useAppStore.getState();
    expect(beforeMinimize.rideStatus).toBe('running');
    expect(beforeMinimize.telemetry.elapsedSec).toBe(4); // initial frame + 3 ticks
    expect(beforeMinimize.telemetry.speedKmh).toBeGreaterThan(15);
    const distBefore = beforeMinimize.telemetry.distanceM;

    // Simulate OS/Browser freezing timer callbacks for 30 seconds (like minimized standby),
    // then waking up 30 seconds later on wall clock!
    vi.setSystemTime(Date.now() + 30_000);
    // Next single tick fires after wakeup
    vi.advanceTimersByTime(1000);

    const afterWake = useAppStore.getState();
    expect(afterWake.telemetry.elapsedSec).toBe(35); // 4 + 31s real wall-clock
    expect(afterWake.telemetry.distanceM).toBeGreaterThan(distBefore + 180);
    expect(afterWake.recordedPoints.length).toBe(35);

    // Ensure recorded point timestamps are strictly increasing across the catch-up window
    for (let i = 1; i < afterWake.recordedPoints.length; i++) {
      expect(afterWake.recordedPoints[i].elapsedSec).toBe(
        afterWake.recordedPoints[i - 1].elapsedSec + 1,
      );
      expect(afterWake.recordedPoints[i].timestamp).toBeGreaterThanOrEqual(
        afterWake.recordedPoints[i - 1].timestamp,
      );
    }

    // Verify Pause + 20s wait + Resume does NOT falsely advance distance/time during pause!
    const distAtPause = afterWake.telemetry.distanceM;
    const elapsedAtPause = afterWake.telemetry.elapsedSec;
    useAppStore.getState().pauseRide();
    vi.setSystemTime(Date.now() + 20_000);
    vi.advanceTimersByTime(5000);
    expect(useAppStore.getState().telemetry.elapsedSec).toBe(elapsedAtPause);
    expect(useAppStore.getState().telemetry.distanceM).toBe(distAtPause);

    useAppStore.getState().resumeRide();
    vi.advanceTimersByTime(2000);
    expect(useAppStore.getState().telemetry.elapsedSec).toBe(elapsedAtPause + 2);
    expect(useAppStore.getState().telemetry.distanceM).toBeGreaterThan(distAtPause + 5);
  });
});
