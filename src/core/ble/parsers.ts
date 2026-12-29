import { FTMS_OPCODES } from './uuids';

export interface ParsedIndoorBikeData {
  speedKmh?: number;
  avgSpeedKmh?: number;
  cadenceRpm?: number;
  avgCadenceRpm?: number;
  totalDistanceM?: number;
  resistanceLevel?: number;
  powerW?: number;
  avgPowerW?: number;
  heartRateBpm?: number;
  elapsedSec?: number;
}

/**
 * Parse FTMS Indoor Bike Data characteristic (0x2AD2) according to Bluetooth SIG FTMS v1.0 Table 4.9.
 */
export function parseIndoorBikeData(view: DataView): ParsedIndoorBikeData {
  if (view.byteLength < 2) return {};
  const flags = view.getUint16(0, true);
  let offset = 2;
  const result: ParsedIndoorBikeData = {};

  // Bit 0: More Data (INVERTED! 0 = Instantaneous Speed IS present)
  if ((flags & 0x0001) === 0 && offset + 2 <= view.byteLength) {
    result.speedKmh = Number((view.getUint16(offset, true) * 0.01).toFixed(2));
    offset += 2;
  }

  // Bit 1: Average Speed present
  if ((flags & 0x0002) !== 0 && offset + 2 <= view.byteLength) {
    result.avgSpeedKmh = Number((view.getUint16(offset, true) * 0.01).toFixed(2));
    offset += 2;
  }

  // Bit 2: Instantaneous Cadence present (resolution 0.5 RPM)
  if ((flags & 0x0004) !== 0 && offset + 2 <= view.byteLength) {
    result.cadenceRpm = Math.round(view.getUint16(offset, true) * 0.5);
    offset += 2;
  }

  // Bit 3: Average Cadence present (resolution 0.5 RPM)
  if ((flags & 0x0008) !== 0 && offset + 2 <= view.byteLength) {
    result.avgCadenceRpm = Math.round(view.getUint16(offset, true) * 0.5);
    offset += 2;
  }

  // Bit 4: Total Distance present (UINT24, meters)
  if ((flags & 0x0010) !== 0 && offset + 3 <= view.byteLength) {
    const b0 = view.getUint8(offset);
    const b1 = view.getUint8(offset + 1);
    const b2 = view.getUint8(offset + 2);
    result.totalDistanceM = b0 | (b1 << 8) | (b2 << 16);
    offset += 3;
  }

  // Bit 5: Resistance Level present (SINT16)
  if ((flags & 0x0020) !== 0 && offset + 2 <= view.byteLength) {
    result.resistanceLevel = view.getInt16(offset, true);
    offset += 2;
  }

  // Bit 6: Instantaneous Power present (SINT16, Watts)
  if ((flags & 0x0040) !== 0 && offset + 2 <= view.byteLength) {
    result.powerW = Math.max(0, view.getInt16(offset, true));
    offset += 2;
  }

  // Bit 7: Average Power present (SINT16, Watts)
  if ((flags & 0x0080) !== 0 && offset + 2 <= view.byteLength) {
    result.avgPowerW = Math.max(0, view.getInt16(offset, true));
    offset += 2;
  }

  // Bit 8: Expended Energy present (UINT16 + UINT16 + UINT8 = 5 bytes)
  if ((flags & 0x0100) !== 0 && offset + 5 <= view.byteLength) {
    offset += 5;
  }

  // Bit 9: Heart Rate present (UINT8, BPM)
  if ((flags & 0x0200) !== 0 && offset + 1 <= view.byteLength) {
    result.heartRateBpm = view.getUint8(offset);
    offset += 1;
  }

  // Bit 10: Metabolic Equivalent present (UINT8)
  if ((flags & 0x0400) !== 0 && offset + 1 <= view.byteLength) {
    offset += 1;
  }

  // Bit 11: Elapsed Time present (UINT16, seconds)
  if ((flags & 0x0800) !== 0 && offset + 2 <= view.byteLength) {
    result.elapsedSec = view.getUint16(offset, true);
    offset += 2;
  }

  return result;
}

export interface ParsedCyclingPowerData {
  powerW: number;
  pedalPowerBalancePct?: number;
  cumulativeWheelRevs?: number;
  lastWheelEventTime?: number; // 1/2048 s units
  cumulativeCrankRevs?: number;
  lastCrankEventTime?: number; // 1/1024 s units
}

/**
 * Parse Cycling Power Measurement characteristic (0x2A63) per Bluetooth SIG CPS v1.1.
 */
export function parseCyclingPowerMeasurement(view: DataView): ParsedCyclingPowerData {
  if (view.byteLength < 4) return { powerW: 0 };
  const flags = view.getUint16(0, true);
  const powerW = Math.max(0, view.getInt16(2, true));
  let offset = 4;

  const result: ParsedCyclingPowerData = { powerW };

  // Bit 0: Pedal Power Balance Present (UINT8, resolution 0.5%)
  if ((flags & 0x0001) !== 0 && offset + 1 <= view.byteLength) {
    result.pedalPowerBalancePct = view.getUint8(offset) * 0.5;
    offset += 1;
  }

  // Bit 1: Pedal Power Balance Reference (flag only, no field)

  // Bit 2: Accumulated Torque Present (UINT16)
  if ((flags & 0x0004) !== 0 && offset + 2 <= view.byteLength) {
    offset += 2;
  }

  // Bit 3: Accumulated Torque Source (flag only, no field)

  // Bit 4: Wheel Revolution Data Present (UINT32 revs + UINT16 event time @ 1/2048 s)
  if ((flags & 0x0010) !== 0 && offset + 6 <= view.byteLength) {
    result.cumulativeWheelRevs = view.getUint32(offset, true);
    result.lastWheelEventTime = view.getUint16(offset + 4, true);
    offset += 6;
  }

  // Bit 5: Crank Revolution Data Present (UINT16 revs + UINT16 event time @ 1/1024 s)
  if ((flags & 0x0020) !== 0 && offset + 4 <= view.byteLength) {
    result.cumulativeCrankRevs = view.getUint16(offset, true);
    result.lastCrankEventTime = view.getUint16(offset + 2, true);
    offset += 4;
  }

  return result;
}

export interface ParsedCscData {
  cumulativeWheelRevs?: number;
  lastWheelEventTime?: number; // 1/1024 s
  cumulativeCrankRevs?: number;
  lastCrankEventTime?: number; // 1/1024 s
}

/**
 * Parse Cycling Speed & Cadence Measurement characteristic (0x2A5B) per Bluetooth SIG CSCS v1.0.
 */
export function parseCscMeasurement(view: DataView): ParsedCscData {
  if (view.byteLength < 1) return {};
  const flags = view.getUint8(0);
  let offset = 1;
  const result: ParsedCscData = {};

  // Bit 0: Wheel Revolution Data Present (UINT32 + UINT16)
  if ((flags & 0x01) !== 0 && offset + 6 <= view.byteLength) {
    result.cumulativeWheelRevs = view.getUint32(offset, true);
    result.lastWheelEventTime = view.getUint16(offset + 4, true);
    offset += 6;
  }

  // Bit 1: Crank Revolution Data Present (UINT16 + UINT16)
  if ((flags & 0x02) !== 0 && offset + 4 <= view.byteLength) {
    result.cumulativeCrankRevs = view.getUint16(offset, true);
    result.lastCrankEventTime = view.getUint16(offset + 2, true);
    offset += 4;
  }

  return result;
}

export interface RevolutionTrackerState {
  lastRevs: number;
  lastTime: number;
  lastUpdateMs: number;
  lastComputedValue: number;
}

/**
 * Compute cadence (RPM) from successive 16-bit crank revolution counters & 1/1024 s timestamps.
 * Handles 16-bit wraparound cleanly and decays to 0 after 3 seconds of no movement.
 */
export function computeCadenceFromCrankDelta(
  prev: RevolutionTrackerState | undefined,
  revs: number,
  eventTime1024: number,
  nowMs: number,
): { rpm: number; nextState: RevolutionTrackerState } {
  if (!prev) {
    return {
      rpm: 0,
      nextState: { lastRevs: revs, lastTime: eventTime1024, lastUpdateMs: nowMs, lastComputedValue: 0 },
    };
  }

  const dRevs = (revs - prev.lastRevs + 65536) & 0xffff;
  const dTimeTicks = (eventTime1024 - prev.lastTime + 65536) & 0xffff;

  if (dRevs === 0 || dTimeTicks === 0) {
    const stale = nowMs - prev.lastUpdateMs > 3000;
    const rpm = stale ? 0 : prev.lastComputedValue;
    return {
      rpm,
      nextState: { ...prev, lastComputedValue: rpm },
    };
  }

  const dTimeSec = dTimeTicks / 1024;
  const rawRpm = (dRevs / dTimeSec) * 60;
  // Filter absurd sensor glitches (> 220 RPM)
  const rpm = rawRpm > 220 ? prev.lastComputedValue : Math.round(rawRpm);

  return {
    rpm,
    nextState: {
      lastRevs: revs,
      lastTime: eventTime1024,
      lastUpdateMs: nowMs,
      lastComputedValue: rpm,
    },
  };
}

/**
 * Compute speed (km/h) from successive 32-bit wheel revolution counters & event timestamps.
 * @param timeResolutionHz 1024 for CSC (0x2A5B), 2048 for CPS (0x2A63)
 */
export function computeSpeedFromWheelDelta(
  prev: RevolutionTrackerState | undefined,
  revs: number,
  eventTime: number,
  wheelCircumferenceMm: number,
  nowMs: number,
  timeResolutionHz = 1024,
): { speedKmh: number; nextState: RevolutionTrackerState } {
  if (!prev) {
    return {
      speedKmh: 0,
      nextState: { lastRevs: revs, lastTime: eventTime, lastUpdateMs: nowMs, lastComputedValue: 0 },
    };
  }

  const dRevs = (revs - prev.lastRevs) >>> 0;
  const dTimeTicks = (eventTime - prev.lastTime + 65536) & 0xffff;

  if (dRevs === 0 || dTimeTicks === 0) {
    const stale = nowMs - prev.lastUpdateMs > 3000;
    const speedKmh = stale ? 0 : prev.lastComputedValue;
    return {
      speedKmh,
      nextState: { ...prev, lastComputedValue: speedKmh },
    };
  }

  const dTimeSec = dTimeTicks / timeResolutionHz;
  const distanceM = dRevs * (wheelCircumferenceMm / 1000);
  const rawKmh = (distanceM / dTimeSec) * 3.6;
  const speedKmh = rawKmh > 130 ? prev.lastComputedValue : Number(rawKmh.toFixed(1));

  return {
    speedKmh,
    nextState: {
      lastRevs: revs,
      lastTime: eventTime,
      lastUpdateMs: nowMs,
      lastComputedValue: speedKmh,
    },
  };
}

export interface ParsedHeartRateData {
  heartRateBpm: number;
  rrIntervalsMs: number[];
}

/**
 * Parse Heart Rate Measurement characteristic (0x2A37) per Bluetooth SIG HRS v1.0.
 */
export function parseHeartRateMeasurement(view: DataView): ParsedHeartRateData {
  if (view.byteLength < 2) return { heartRateBpm: 0, rrIntervalsMs: [] };
  const flags = view.getUint8(0);
  const is16Bit = (flags & 0x01) !== 0;
  let offset = 1;

  let heartRateBpm = 0;
  if (is16Bit && offset + 2 <= view.byteLength) {
    heartRateBpm = view.getUint16(offset, true);
    offset += 2;
  } else if (!is16Bit && offset + 1 <= view.byteLength) {
    heartRateBpm = view.getUint8(offset);
    offset += 1;
  }

  // Bit 3: Energy Expended status
  if ((flags & 0x08) !== 0 && offset + 2 <= view.byteLength) {
    offset += 2;
  }

  // Bit 4: RR-Interval values (1/1024 s)
  const rrIntervalsMs: number[] = [];
  if ((flags & 0x10) !== 0) {
    while (offset + 2 <= view.byteLength) {
      const rr = view.getUint16(offset, true);
      rrIntervalsMs.push(Math.round((rr / 1024) * 1000));
      offset += 2;
    }
  }

  return { heartRateBpm, rrIntervalsMs };
}

/**
 * FTMS Control Point (0x2AD9) Binary Command Encoders
 */
export function encodeFtmsRequestControl(): Uint8Array {
  return new Uint8Array([FTMS_OPCODES.REQUEST_CONTROL]);
}

export function encodeFtmsReset(): Uint8Array {
  return new Uint8Array([FTMS_OPCODES.RESET]);
}

export function encodeFtmsStartOrResume(): Uint8Array {
  return new Uint8Array([FTMS_OPCODES.START_OR_RESUME]);
}

export function encodeFtmsStopOrPause(pause: boolean): Uint8Array {
  return new Uint8Array([FTMS_OPCODES.STOP_OR_PAUSE, pause ? 0x02 : 0x01]);
}

/**
 * Encode FTMS Set Target Power (ERG Mode, OpCode 0x05).
 * Parameter: SINT16 LE, 1 Watt resolution.
 */
export function encodeFtmsTargetPower(watts: number): Uint8Array {
  const clamped = Math.max(0, Math.min(2000, Math.round(watts)));
  const buf = new ArrayBuffer(3);
  const view = new DataView(buf);
  view.setUint8(0, FTMS_OPCODES.SET_TARGET_POWER);
  view.setInt16(1, clamped, true);
  return new Uint8Array(buf);
}

/**
 * Encode FTMS Set Target Resistance Level (OpCode 0x04).
 * Parameter: UINT8, 0.1 unitless resolution (0..100% mapped to 0..100 or trainer's supported range).
 */
export function encodeFtmsTargetResistance(levelPct: number, maxSupportedLevel = 100): Uint8Array {
  const clampedPct = Math.max(0, Math.min(100, levelPct));
  const scaled = Math.max(0, Math.min(255, Math.round((clampedPct / 100) * maxSupportedLevel)));
  return new Uint8Array([FTMS_OPCODES.SET_TARGET_RESISTANCE_LEVEL, scaled]);
}

export interface FtmsSimulationParams {
  windSpeedMs?: number; // m/s (default 0)
  gradePct: number; // % (clamped -20% to +25%)
  crr?: number; // rolling resistance coefficient (default 0.004)
  cw?: number; // wind resistance coefficient kg/m (default 0.51)
}

/**
 * Encode FTMS Set Indoor Bike Simulation Parameters (SIM Mode, OpCode 0x11).
 * 7 bytes total:
 *  - [0]    OpCode 0x11
 *  - [1..2] Wind Speed: SINT16 LE (0.001 m/s)
 *  - [3..4] Grade: SINT16 LE (0.01 %)
 *  - [5]    Crr: UINT8 (0.0001)
 *  - [6]    Cw: UINT8 (0.01 kg/m)
 */
export function encodeFtmsSimulationParameters(params: FtmsSimulationParams): Uint8Array {
  const windRaw = Math.max(-32768, Math.min(32767, Math.round((params.windSpeedMs ?? 0) * 1000)));
  const gradeClamped = Math.max(-20, Math.min(25, params.gradePct));
  const gradeRaw = Math.round(gradeClamped * 100);
  const crrRaw = Math.max(0, Math.min(255, Math.round((params.crr ?? 0.004) * 10000)));
  const cwRaw = Math.max(0, Math.min(255, Math.round((params.cw ?? 0.51) * 100)));

  const buf = new ArrayBuffer(7);
  const view = new DataView(buf);
  view.setUint8(0, FTMS_OPCODES.SET_INDOOR_BIKE_SIMULATION);
  view.setInt16(1, windRaw, true);
  view.setInt16(3, gradeRaw, true);
  view.setUint8(5, crrRaw);
  view.setUint8(6, cwRaw);
  return new Uint8Array(buf);
}

export interface FtmsControlResponse {
  requestOpCode: number;
  resultCode: number;
  success: boolean;
}

export function parseFtmsControlResponse(view: DataView): FtmsControlResponse | null {
  if (view.byteLength < 3) return null;
  if (view.getUint8(0) !== FTMS_OPCODES.RESPONSE_CODE) return null;
  const requestOpCode = view.getUint8(1);
  const resultCode = view.getUint8(2);
  return {
    requestOpCode,
    resultCode,
    success: resultCode === 0x01,
  };
}

/**
 * ANT+ FE-C over BLE (Service 6e40fec1-b5a3-f393-e0a9-e50e24dcca9e)
 * Used by Tacx, ThinkRider, Magene, Cycplus, Elite, and Xplova smart trainers.
 */
function buildFecFrame(pageBytes: number[]): Uint8Array {
  const frame = new Uint8Array(13);
  frame[0] = 0xa4; // ANT sync
  frame[1] = 0x09; // length (1 channel + 8 payload)
  frame[2] = 0x4f; // acknowledged data message ID
  frame[3] = 0x05; // channel
  for (let i = 0; i < 8; i++) {
    frame[4 + i] = pageBytes[i] ?? 0xff;
  }
  let checksum = 0;
  for (let i = 0; i < 12; i++) {
    checksum ^= frame[i];
  }
  frame[12] = checksum;
  return frame;
}

/** FE-C Page 49 (0x31): Target Power (ERG Mode), 0.25 W resolution */
export function encodeFecTargetPower(watts: number): Uint8Array {
  const raw = Math.max(0, Math.min(4000, Math.round(watts * 4)));
  return buildFecFrame([0x31, 0xff, 0xff, 0xff, 0xff, 0xff, raw & 0xff, (raw >> 8) & 0xff]);
}

/** FE-C Page 50 (0x32): Wind Resistance (wind speed, drafting factor 0..1, wind coeff kg/m) */
export function encodeFecWindResistance(
  cwKgPerM = 0.51,
  windSpeedKmh = 0,
  draftingFactor = 0,
): Uint8Array {
  const coeffRaw = Math.max(0, Math.min(254, Math.round(cwKgPerM / 0.01)));
  // FE-C wind speed offset +127 km/h (-127..+127 km/h, 1 km/h resolution)
  const windRaw = Math.max(0, Math.min(254, Math.round(windSpeedKmh + 127)));
  // FE-C drafting factor: 1.00 = solo (no draft), 0.55 = max peloton shelter (0.01 resolution)
  const draftRatio = Math.max(0.5, Math.min(1.0, 1 - draftingFactor));
  const draftRaw = Math.round(draftRatio / 0.01);
  return buildFecFrame([0x32, 0xff, 0xff, 0xff, 0xff, coeffRaw, windRaw, draftRaw]);
}

/** FE-C Page 51 (0x33): Track Resistance (SIM Mode), grade -200..+200% at 0.01% resolution */
export function encodeFecTrackResistance(gradePct: number, crr = 0.004): Uint8Array {
  const clampedGrade = Math.max(-25, Math.min(25, gradePct));
  const gradeRaw = Math.round((clampedGrade + 200) / 0.01);
  const crrRaw = Math.max(0, Math.min(254, Math.round(crr / 0.00005)));
  return buildFecFrame([0x33, 0xff, 0xff, 0xff, 0xff, gradeRaw & 0xff, (gradeRaw >> 8) & 0xff, crrRaw]);
}

/** FE-C Page 48 (0x30): Basic Resistance, 0..100% at 0.5% resolution */
export function encodeFecBasicResistance(resistancePct: number): Uint8Array {
  const raw = Math.max(0, Math.min(200, Math.round(resistancePct * 2)));
  return buildFecFrame([0x30, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, raw]);
}

export interface ParsedFecData {
  powerW?: number;
  cadenceRpm?: number;
  speedKmh?: number;
}

/** Parse ANT+ FE-C over BLE RX packet (Page 16 General FE / Page 25 Specific Trainer Data) */
export function parseFecPacket(view: DataView): ParsedFecData {
  if (view.byteLength < 12) return {};
  // Standard ANT+ over BLE frame starts with 0xA4, payload starts at offset 4
  const payloadOffset = view.getUint8(0) === 0xa4 ? 4 : 0;
  if (payloadOffset + 8 > view.byteLength) return {};

  const page = view.getUint8(payloadOffset);
  if (page === 0x19) {
    // Page 25: Specific Trainer Data
    const cadenceRaw = view.getUint8(payloadOffset + 2);
    const powerLow = view.getUint8(payloadOffset + 5);
    const powerHigh = view.getUint8(payloadOffset + 6) & 0x0f;
    const powerRaw = powerLow | (powerHigh << 8);
    return {
      cadenceRpm: cadenceRaw === 0xff ? undefined : cadenceRaw,
      powerW: powerRaw === 0xfff ? undefined : powerRaw,
    };
  }
  if (page === 0x10) {
    // Page 16: General FE Data (speed in 0.001 m/s at bytes 4..5)
    const speedRaw = view.getUint16(payloadOffset + 4, true);
    if (speedRaw !== 0xffff) {
      return { speedKmh: Number((speedRaw * 0.0036).toFixed(1)) };
    }
  }
  return {};
}

/**
 * Wahoo KICKR Proprietary Trainer Control (Characteristic a026e005 inside CPS 0x1818)
 */
export function encodeWahooUnlock(): Uint8Array {
  return new Uint8Array([0x20, 0xee, 0xfc]);
}

export function encodeWahooTargetPower(watts: number): Uint8Array {
  const w = Math.max(0, Math.min(2000, Math.round(watts)));
  return new Uint8Array([0x42, w & 0xff, (w >> 8) & 0xff]);
}

export function encodeWahooSimGrade(gradePct: number): Uint8Array {
  const frac = Math.max(-1, Math.min(1, gradePct / 100));
  const raw = Math.round(((frac + 1) / 2) * 65535);
  return new Uint8Array([0x46, raw & 0xff, (raw >> 8) & 0xff]);
}

export function encodeWahooResistance(resistancePct: number): Uint8Array {
  const frac = Math.max(0, Math.min(1, 1 - resistancePct / 100));
  const raw = Math.round(frac * 16383);
  return new Uint8Array([0x40, raw & 0xff, (raw >> 8) & 0xff]);
}
