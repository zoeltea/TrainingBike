import type { ActivityRecord } from '../../types/cycling';

/**
 * Garmin FIT epoch: 1989-12-31T00:00:00Z in Unix seconds.
 */
const FIT_EPOCH_UNIX_SEC = 631065600;
const DEFAULT_SERIAL_NUMBER = 100001;
const SOFTWARE_VERSION_X100 = 131; // v1.31

const CRC_TABLE = [
  0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401,
  0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400,
];

export function computeFitCrc(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let crc = 0;
  for (let i = start; i < end; i++) {
    const byte = bytes[i];
    let tmp = CRC_TABLE[crc & 0xf];
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ CRC_TABLE[byte & 0xf];

    tmp = CRC_TABLE[crc & 0xf];
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ CRC_TABLE[(byte >> 4) & 0xf];
  }
  return crc;
}

class BinaryWriter {
  private chunks: number[] = [];

  u8(v: number): void {
    this.chunks.push(v & 0xff);
  }

  s16(v: number): void {
    const clamped = Math.max(-32768, Math.min(32767, Math.round(v)));
    this.chunks.push(clamped & 0xff, (clamped >> 8) & 0xff);
  }

  u16(v: number): void {
    const n = v >>> 0;
    this.chunks.push(n & 0xff, (n >> 8) & 0xff);
  }

  u32(v: number): void {
    const n = v >>> 0;
    this.chunks.push(n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >> 24) & 0xff);
  }

  s32(v: number): void {
    const n = v | 0;
    this.chunks.push(n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >> 24) & 0xff);
  }

  ascii(str: string): void {
    for (let i = 0; i < str.length; i++) {
      this.chunks.push(str.charCodeAt(i) & 0xff);
    }
  }

  toUint8Array(): Uint8Array {
    return new Uint8Array(this.chunks);
  }
}

function toFitTimestamp(unixMs: number): number {
  return Math.max(0, Math.floor(unixMs / 1000) - FIT_EPOCH_UNIX_SEC);
}

function toFitLocalTimestamp(unixMs: number): number {
  // FIT local_timestamp = UTC FIT timestamp + local timezone offset in seconds
  const tzOffsetSec = -new Date(unixMs).getTimezoneOffset() * 60;
  return Math.max(0, toFitTimestamp(unixMs) + tzOffsetSec);
}

export function degreesToFitSemicircles(deg: number): number {
  return Math.round(deg * (2147483648 / 180));
}

export function fitSemicirclesToDegrees(semi: number): number {
  return semi * (180 / 2147483648);
}

export interface FitExportOptions {
  /**
   * 'virtual_ride' (default): sport=cycling(2), sub_sport=virtual_activity(58).
   * Recognized natively by Strava & Intervals.icu as Virtual Ride WITH GPS map!
   * 'outdoor_ride': sport=cycling(2), sub_sport=road(7).
   */
  activitySubSport?: 'virtual_ride' | 'outdoor_ride';
}

/**
 * Pure TypeScript Garmin FIT v2.0 binary activity encoder (100% offline, zero dependencies).
 * Encodes FileId (0), DeviceInfo (23), Event (21), Record (20) 1Hz points (with GPS semicircles,
 * enhanced_altitude, enhanced_speed, grade, HR, cadence, power), Lap (19) with start/end GPS,
 * Session (18) with NEC/SWC GPS bounding box + Virtual Ride sub_sport(58), and Activity (34)
 * with local_timestamp, plus valid 14-byte header CRC-16 and trailing file CRC-16.
 */
export function exportActivityToFit(activity: ActivityRecord, options: FitExportOptions = {}): Uint8Array {
  const data = new BinaryWriter();

  const writeDef = (
    localMsg: number,
    globalMsgNum: number,
    fields: Array<[fieldDefNum: number, size: number, baseType: number]>,
  ) => {
    data.u8(0x40 | (localMsg & 0x0f)); // Definition message header
    data.u8(0); // reserved
    data.u8(0); // little-endian architecture
    data.u16(globalMsgNum);
    data.u8(fields.length);
    for (const [fNum, size, baseType] of fields) {
      data.u8(fNum);
      data.u8(size);
      data.u8(baseType);
    }
  };

  // Collect valid GPS points & compute exact geographic bounds (NEC / SWC) for Strava map rendering
  let firstLat: number | null = null;
  let firstLon: number | null = null;
  let lastLat: number | null = null;
  let lastLon: number | null = null;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  let gpsCount = 0;
  let totalDescentM = 0;

  for (let i = 0; i < activity.points.length; i++) {
    const p = activity.points[i];
    if (i > 0) {
      const dEle = p.elevationM - activity.points[i - 1].elevationM;
      if (dEle < 0) totalDescentM += -dEle;
    }
    if (
      typeof p.lat === 'number' &&
      typeof p.lon === 'number' &&
      Number.isFinite(p.lat) &&
      Number.isFinite(p.lon) &&
      Math.abs(p.lat) <= 90 &&
      Math.abs(p.lon) <= 180 &&
      !(p.lat === 0 && p.lon === 0)
    ) {
      gpsCount++;
      if (firstLat === null) {
        firstLat = p.lat;
        firstLon = p.lon;
      }
      lastLat = p.lat;
      lastLon = p.lon;
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lon < minLon) minLon = p.lon;
      if (p.lon > maxLon) maxLon = p.lon;
    }
  }

  const hasGps = gpsCount >= 2 && firstLat !== null && firstLon !== null && lastLat !== null && lastLon !== null;
  const subSportCode = hasGps
    ? options.activitySubSport === 'outdoor_ride'
      ? 7 // road
      : 58 // virtual_activity (Strava Virtual Ride with GPS map!)
    : 6; // indoor_cycling

  // Ensure strictly monotonic FIT timestamps across all records and session bounds
  const firstPointMs = activity.points[0]?.timestamp ?? activity.startedAt;
  const startUnixMs = Math.min(activity.startedAt, firstPointMs);
  const startFitTs = toFitTimestamp(startUnixMs);

  const recordFitTimestamps: number[] = [];
  let prevRecTs = startFitTs - 1;
  for (const p of activity.points) {
    let ts = toFitTimestamp(p.timestamp);
    if (ts <= prevRecTs) ts = prevRecTs + 1;
    recordFitTimestamps.push(ts);
    prevRecTs = ts;
  }

  const rawEndUnixMs = activity.endedAt || startUnixMs + Math.max(1, activity.summary.durationSec) * 1000;
  const endFitTs = Math.max(toFitTimestamp(rawEndUnixMs), prevRecTs, startFitTs + 1);
  const endUnixMs = (endFitTs + FIT_EPOCH_UNIX_SEC) * 1000;

  // 1. File ID Message (Global 0, Local 0)
  // type=4 (activity), manufacturer=255 (development), product=1, serial_number, time_created
  writeDef(0, 0, [
    [0, 1, 0x00], // type (enum)
    [1, 2, 0x84], // manufacturer (uint16)
    [2, 2, 0x84], // product (uint16)
    [3, 4, 0x8c], // serial_number (uint32z)
    [4, 4, 0x86], // time_created (uint32)
  ]);
  data.u8(0x00);
  data.u8(4); // activity
  data.u16(255); // development
  data.u16(1);
  data.u32(DEFAULT_SERIAL_NUMBER);
  data.u32(startFitTs);

  // 2. Device Info Message (Global 23, Local 6) — Primary Creator Device
  writeDef(6, 23, [
    [253, 4, 0x86], // timestamp
    [0, 1, 0x02], // device_index (0 = creator)
    [2, 2, 0x84], // manufacturer (255 = development)
    [3, 4, 0x8c], // serial_number (uint32z)
    [4, 2, 0x84], // product
    [5, 2, 0x84], // software_version (x100)
    [25, 1, 0x00], // source_type (5 = local)
  ]);
  data.u8(0x06);
  data.u32(startFitTs);
  data.u8(0);
  data.u16(255);
  data.u32(DEFAULT_SERIAL_NUMBER);
  data.u16(1);
  data.u16(SOFTWARE_VERSION_X100);
  data.u8(5); // local

  // 3. Event Message (Global 21, Local 1) — Timer Start
  writeDef(1, 21, [
    [253, 4, 0x86], // timestamp
    [0, 1, 0x00], // event (0 = timer)
    [1, 1, 0x00], // event_type (0 = start, 4 = stop_all)
  ]);
  data.u8(0x01);
  data.u32(startFitTs);
  data.u8(0);
  data.u8(0);

  // 4. Record Messages (Global 20, Local 2)
  const recordFields: Array<[number, number, number]> = [
    [253, 4, 0x86], // timestamp (s since FIT epoch)
    ...(hasGps
      ? ([
          [0, 4, 0x85], // position_lat (sint32 semicircles)
          [1, 4, 0x85], // position_long (sint32 semicircles)
        ] as Array<[number, number, number]>)
      : []),
    [2, 2, 0x84], // altitude: (alt_m + 500) * 5
    [3, 1, 0x02], // heart_rate (bpm, 0xFF invalid)
    [4, 1, 0x02], // cadence (rpm, 0xFF invalid)
    [5, 4, 0x86], // distance (m * 100)
    [6, 2, 0x84], // speed (m/s * 1000)
    [7, 2, 0x84], // power (watts)
    [9, 2, 0x83], // grade (% * 100, sint16)
    [73, 4, 0x86], // enhanced_speed (m/s * 1000, uint32)
    [78, 4, 0x86], // enhanced_altitude ((alt_m + 500) * 5, uint32)
  ];
  writeDef(2, 20, recordFields);

  for (let i = 0; i < activity.points.length; i++) {
    const p = activity.points[i];
    data.u8(0x02);
    data.u32(recordFitTimestamps[i]);
    if (hasGps) {
      if (
        typeof p.lat === 'number' &&
        typeof p.lon === 'number' &&
        Number.isFinite(p.lat) &&
        Number.isFinite(p.lon)
      ) {
        data.s32(degreesToFitSemicircles(p.lat));
        data.s32(degreesToFitSemicircles(p.lon));
      } else {
        data.s32(0x7fffffff); // FIT sint32 invalid sentinel
        data.s32(0x7fffffff);
      }
    }
    const altRaw = Math.max(0, Math.round((p.elevationM + 500) * 5));
    const alt16 = Math.min(65534, altRaw);
    const speedMs1000 = Math.max(0, Math.round((p.speedKmh / 3.6) * 1000));
    const speed16 = Math.min(65534, speedMs1000);
    const gradeRaw = Number.isFinite(p.gradePct)
      ? Math.max(-10000, Math.min(10000, Math.round(p.gradePct * 100)))
      : 0x7fff;

    data.u16(alt16);
    data.u8(p.heartRateBpm > 0 ? Math.min(254, Math.round(p.heartRateBpm)) : 0xff);
    data.u8(p.cadenceRpm > 0 ? Math.min(254, Math.round(p.cadenceRpm)) : 0xff);
    data.u32(Math.max(0, Math.round(p.distanceM * 100)));
    data.u16(speed16);
    data.u16(Math.max(0, Math.min(65534, Math.round(p.powerW))));
    data.s16(gradeRaw);
    data.u32(speedMs1000);
    data.u32(altRaw);
  }

  // Event Timer Stop
  data.u8(0x01);
  data.u32(endFitTs);
  data.u8(0);
  data.u8(4); // stop_all

  const elapsedMs = Math.max(1000, (endFitTs - startFitTs) * 1000, activity.summary.durationSec * 1000);
  const timerMs = Math.max(1000, activity.summary.durationSec * 1000);
  const distCm = Math.max(0, Math.round(activity.summary.distanceM * 100));
  const totalCalories = Math.max(0, Math.min(65534, Math.round(activity.summary.totalWorkKj * 1.05)));
  const avgSpeed1000 = Math.max(0, Math.min(65534, Math.round((activity.summary.avgSpeedKmh / 3.6) * 1000)));
  const maxSpeed1000 = Math.max(0, Math.min(65534, Math.round((activity.summary.maxSpeedKmh / 3.6) * 1000)));
  const ascentM = Math.max(0, Math.min(65534, Math.round(activity.summary.elevationGainM)));
  const descentM = Math.max(0, Math.min(65534, Math.round(totalDescentM)));
  const totalWorkJ = Math.max(0, Math.round(activity.summary.totalWorkKj * 1000));

  // 5. Lap Message (Global 19, Local 3)
  const lapFields: Array<[number, number, number]> = [
    [253, 4, 0x86], // timestamp
    [0, 1, 0x00], // event (9 = lap)
    [1, 1, 0x00], // event_type (1 = stop)
    [2, 4, 0x86], // start_time
    ...(hasGps
      ? ([
          [3, 4, 0x85], // start_position_lat
          [4, 4, 0x85], // start_position_long
          [5, 4, 0x85], // end_position_lat
          [6, 4, 0x85], // end_position_long
        ] as Array<[number, number, number]>)
      : []),
    [7, 4, 0x86], // total_elapsed_time (s * 1000)
    [8, 4, 0x86], // total_timer_time (s * 1000)
    [9, 4, 0x86], // total_distance (m * 100)
    [11, 2, 0x84], // total_calories (kcal)
    [13, 2, 0x84], // avg_speed (m/s * 1000)
    [14, 2, 0x84], // max_speed (m/s * 1000)
    [15, 1, 0x02], // avg_heart_rate
    [16, 1, 0x02], // max_heart_rate
    [17, 1, 0x02], // avg_cadence
    [18, 1, 0x02], // max_cadence
    [19, 2, 0x84], // avg_power
    [20, 2, 0x84], // max_power
    [21, 2, 0x84], // total_ascent (m)
    [22, 2, 0x84], // total_descent (m)
    [24, 1, 0x00], // lap_trigger (7 = session_end)
    [25, 1, 0x00], // sport (2 = cycling)
    [39, 1, 0x00], // sub_sport (58 = virtual_activity, 6 = indoor_cycling)
  ];
  writeDef(3, 19, lapFields);
  data.u8(0x03);
  data.u32(endFitTs);
  data.u8(9); // lap
  data.u8(1); // stop
  data.u32(startFitTs);
  if (hasGps) {
    data.s32(degreesToFitSemicircles(firstLat!));
    data.s32(degreesToFitSemicircles(firstLon!));
    data.s32(degreesToFitSemicircles(lastLat!));
    data.s32(degreesToFitSemicircles(lastLon!));
  }
  data.u32(elapsedMs);
  data.u32(timerMs);
  data.u32(distCm);
  data.u16(totalCalories);
  data.u16(avgSpeed1000);
  data.u16(maxSpeed1000);
  data.u8(activity.summary.avgHrBpm > 0 ? Math.min(254, activity.summary.avgHrBpm) : 0xff);
  data.u8(activity.summary.maxHrBpm > 0 ? Math.min(254, activity.summary.maxHrBpm) : 0xff);
  data.u8(activity.summary.avgCadenceRpm > 0 ? Math.min(254, activity.summary.avgCadenceRpm) : 0xff);
  data.u8(activity.summary.maxCadenceRpm > 0 ? Math.min(254, activity.summary.maxCadenceRpm) : 0xff);
  data.u16(Math.min(65534, activity.summary.avgPowerW));
  data.u16(Math.min(65534, activity.summary.maxPowerW));
  data.u16(ascentM);
  data.u16(descentM);
  data.u8(7); // session_end
  data.u8(2); // cycling
  data.u8(subSportCode);

  // 6. Session Message (Global 18, Local 4)
  const sessionFields: Array<[number, number, number]> = [
    [253, 4, 0x86], // timestamp
    [0, 1, 0x00], // event (9 = session)
    [1, 1, 0x00], // event_type (1 = stop)
    [2, 4, 0x86], // start_time
    ...(hasGps
      ? ([
          [3, 4, 0x85], // start_position_lat
          [4, 4, 0x85], // start_position_long
        ] as Array<[number, number, number]>)
      : []),
    [5, 1, 0x00], // sport (2 = cycling)
    [6, 1, 0x00], // sub_sport (58 = virtual_activity, 7 = road, 6 = indoor_cycling)
    [7, 4, 0x86], // total_elapsed_time (s * 1000)
    [8, 4, 0x86], // total_timer_time (s * 1000)
    [9, 4, 0x86], // total_distance (m * 100)
    [11, 2, 0x84], // total_calories (kcal)
    [14, 2, 0x84], // avg_speed (m/s * 1000)
    [15, 2, 0x84], // max_speed (m/s * 1000)
    [16, 1, 0x02], // avg_heart_rate
    [17, 1, 0x02], // max_heart_rate
    [18, 1, 0x02], // avg_cadence
    [19, 1, 0x02], // max_cadence
    [20, 2, 0x84], // avg_power
    [21, 2, 0x84], // max_power
    [22, 2, 0x84], // total_ascent (m)
    [23, 2, 0x84], // total_descent (m)
    [25, 2, 0x84], // first_lap_index (0)
    [26, 2, 0x84], // num_laps (1)
    [28, 1, 0x00], // trigger (0 = activity_end)
    ...(hasGps
      ? ([
          [29, 4, 0x85], // nec_lat (North-East Corner lat bounding box)
          [30, 4, 0x85], // nec_long
          [31, 4, 0x85], // swc_lat (South-West Corner lat bounding box)
          [32, 4, 0x85], // swc_long
        ] as Array<[number, number, number]>)
      : []),
    [34, 2, 0x84], // normalized_power (W)
    [35, 2, 0x84], // training_stress_score (TSS * 10)
    [36, 2, 0x84], // intensity_factor (IF * 1000)
    [48, 4, 0x86], // total_work (Joules)
  ];
  writeDef(4, 18, sessionFields);
  data.u8(0x04);
  data.u32(endFitTs);
  data.u8(9); // session
  data.u8(1); // stop
  data.u32(startFitTs);
  if (hasGps) {
    data.s32(degreesToFitSemicircles(firstLat!));
    data.s32(degreesToFitSemicircles(firstLon!));
  }
  data.u8(2); // cycling
  data.u8(subSportCode);
  data.u32(elapsedMs);
  data.u32(timerMs);
  data.u32(distCm);
  data.u16(totalCalories);
  data.u16(avgSpeed1000);
  data.u16(maxSpeed1000);
  data.u8(activity.summary.avgHrBpm > 0 ? Math.min(254, activity.summary.avgHrBpm) : 0xff);
  data.u8(activity.summary.maxHrBpm > 0 ? Math.min(254, activity.summary.maxHrBpm) : 0xff);
  data.u8(activity.summary.avgCadenceRpm > 0 ? Math.min(254, activity.summary.avgCadenceRpm) : 0xff);
  data.u8(activity.summary.maxCadenceRpm > 0 ? Math.min(254, activity.summary.maxCadenceRpm) : 0xff);
  data.u16(Math.min(65534, activity.summary.avgPowerW));
  data.u16(Math.min(65534, activity.summary.maxPowerW));
  data.u16(ascentM);
  data.u16(descentM);
  data.u16(0); // first_lap_index
  data.u16(1); // num_laps
  data.u8(0); // trigger = activity_end
  if (hasGps) {
    data.s32(degreesToFitSemicircles(maxLat)); // nec_lat
    data.s32(degreesToFitSemicircles(maxLon)); // nec_long
    data.s32(degreesToFitSemicircles(minLat)); // swc_lat
    data.s32(degreesToFitSemicircles(minLon)); // swc_long
  }
  data.u16(Math.min(65534, activity.summary.normalizedPowerW));
  data.u16(Math.min(65534, Math.round(activity.summary.tss * 10)));
  data.u16(Math.min(65534, Math.round(activity.summary.intensityFactor * 1000)));
  data.u32(totalWorkJ);

  // 7. Activity Message (Global 34, Local 5)
  writeDef(5, 34, [
    [253, 4, 0x86], // timestamp
    [0, 4, 0x86], // total_timer_time (s * 1000)
    [1, 2, 0x84], // num_sessions
    [2, 1, 0x00], // type (0 = manual)
    [3, 1, 0x00], // event (26 = activity)
    [4, 1, 0x00], // event_type (1 = stop)
    [5, 4, 0x86], // local_timestamp (local timezone)
  ]);
  data.u8(0x05);
  data.u32(endFitTs);
  data.u32(timerMs);
  data.u16(1);
  data.u8(0);
  data.u8(26);
  data.u8(1);
  data.u32(toFitLocalTimestamp(endUnixMs));

  const bodyBytes = data.toUint8Array();

  // Assemble 14-byte FIT v2.0 Header + Data + 2-byte CRC
  const header = new BinaryWriter();
  header.u8(14); // header size
  header.u8(0x20); // protocol version 2.0
  header.u16(2140); // profile version 21.40
  header.u32(bodyBytes.length);
  header.ascii('.FIT');
  const headerFirst12 = header.toUint8Array();
  const headerCrc = computeFitCrc(headerFirst12);

  const fileBytes = new Uint8Array(14 + bodyBytes.length + 2);
  fileBytes.set(headerFirst12, 0);
  fileBytes[12] = headerCrc & 0xff;
  fileBytes[13] = (headerCrc >> 8) & 0xff;
  fileBytes.set(bodyBytes, 14);

  const fileCrc = computeFitCrc(fileBytes, 0, 14 + bodyBytes.length);
  fileBytes[14 + bodyBytes.length] = fileCrc & 0xff;
  fileBytes[14 + bodyBytes.length + 1] = (fileCrc >> 8) & 0xff;

  return fileBytes;
}
