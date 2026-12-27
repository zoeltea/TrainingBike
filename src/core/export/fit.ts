import type { ActivityRecord } from '../../types/cycling';

/**
 * Garmin FIT epoch: 1989-12-31T00:00:00Z in Unix seconds.
 */
const FIT_EPOCH_UNIX_SEC = 631065600;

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

function degreesToFitSemicircles(deg: number): number {
  return Math.round(deg * (2147483648 / 180));
}

/**
 * Pure TypeScript Garmin FIT v2.0 binary activity encoder (100% offline, zero dependencies).
 * Encodes FileId (0), Event (21), Record (20) 1Hz points (including GPS semicircles when present),
 * Lap (19), Session (18), and Activity (34) with valid 14-byte header CRC and trailing file CRC-16.
 */
export function exportActivityToFit(activity: ActivityRecord): Uint8Array {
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

  const startFitTs = toFitTimestamp(activity.startedAt);
  const endFitTs = toFitTimestamp(activity.endedAt || activity.startedAt + activity.summary.durationSec * 1000);

  // 1. File ID Message (Global 0, Local 0)
  // type=4 (activity), manufacturer=255 (development), product=1, time_created
  writeDef(0, 0, [
    [0, 1, 0x00], // type (enum)
    [1, 2, 0x84], // manufacturer (uint16)
    [2, 2, 0x84], // product (uint16)
    [4, 4, 0x86], // time_created (uint32)
  ]);
  data.u8(0x00);
  data.u8(4); // activity
  data.u16(255); // development
  data.u16(1);
  data.u32(startFitTs);

  // 2. Event Message (Global 21, Local 1) — Timer Start
  writeDef(1, 21, [
    [253, 4, 0x86], // timestamp
    [0, 1, 0x00], // event (0 = timer)
    [1, 1, 0x00], // event_type (0 = start, 4 = stop_all)
  ]);
  data.u8(0x01);
  data.u32(startFitTs);
  data.u8(0);
  data.u8(0);

  const hasGps = activity.points.some(
    (p) => typeof p.lat === 'number' && typeof p.lon === 'number' && Number.isFinite(p.lat) && Number.isFinite(p.lon),
  );

  // 3. Record Messages (Global 20, Local 2)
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
  ];
  writeDef(2, 20, recordFields);

  for (const p of activity.points) {
    data.u8(0x02);
    data.u32(toFitTimestamp(p.timestamp));
    if (hasGps) {
      if (typeof p.lat === 'number' && typeof p.lon === 'number' && Number.isFinite(p.lat) && Number.isFinite(p.lon)) {
        data.s32(degreesToFitSemicircles(p.lat));
        data.s32(degreesToFitSemicircles(p.lon));
      } else {
        data.s32(0x7fffffff); // FIT sint32 invalid sentinel
        data.s32(0x7fffffff);
      }
    }
    const altEncoded = Math.max(0, Math.min(65534, Math.round((p.elevationM + 500) * 5)));
    data.u16(altEncoded);
    data.u8(p.heartRateBpm > 0 ? Math.min(254, Math.round(p.heartRateBpm)) : 0xff);
    data.u8(p.cadenceRpm > 0 ? Math.min(254, Math.round(p.cadenceRpm)) : 0xff);
    data.u32(Math.max(0, Math.round(p.distanceM * 100)));
    const speedMs1000 = Math.max(0, Math.min(65534, Math.round((p.speedKmh / 3.6) * 1000)));
    data.u16(speedMs1000);
    data.u16(Math.max(0, Math.min(65534, Math.round(p.powerW))));
  }

  // Event Timer Stop
  data.u8(0x01);
  data.u32(endFitTs);
  data.u8(0);
  data.u8(4); // stop_all

  const elapsedMs = Math.max(1000, activity.summary.durationSec * 1000);
  const distCm = Math.max(0, Math.round(activity.summary.distanceM * 100));

  // 4. Lap Message (Global 19, Local 3)
  writeDef(3, 19, [
    [253, 4, 0x86], // timestamp
    [2, 4, 0x86], // start_time
    [7, 4, 0x86], // total_elapsed_time (s * 1000)
    [8, 4, 0x86], // total_timer_time (s * 1000)
    [9, 4, 0x86], // total_distance (m * 100)
    [15, 1, 0x02], // avg_heart_rate
    [16, 1, 0x02], // max_heart_rate
    [17, 1, 0x02], // avg_cadence
    [19, 2, 0x84], // avg_power
    [20, 2, 0x84], // max_power
    [21, 2, 0x84], // total_ascent (m)
  ]);
  data.u8(0x03);
  data.u32(endFitTs);
  data.u32(startFitTs);
  data.u32(elapsedMs);
  data.u32(elapsedMs);
  data.u32(distCm);
  data.u8(activity.summary.avgHrBpm > 0 ? Math.min(254, activity.summary.avgHrBpm) : 0xff);
  data.u8(activity.summary.maxHrBpm > 0 ? Math.min(254, activity.summary.maxHrBpm) : 0xff);
  data.u8(activity.summary.avgCadenceRpm > 0 ? Math.min(254, activity.summary.avgCadenceRpm) : 0xff);
  data.u16(Math.min(65534, activity.summary.avgPowerW));
  data.u16(Math.min(65534, activity.summary.maxPowerW));
  data.u16(Math.min(65534, activity.summary.elevationGainM));

  // 5. Session Message (Global 18, Local 4)
  writeDef(4, 18, [
    [253, 4, 0x86], // timestamp
    [2, 4, 0x86], // start_time
    [5, 1, 0x00], // sport (2 = cycling)
    [6, 1, 0x00], // sub_sport (6 = indoor_cycling)
    [7, 4, 0x86], // total_elapsed_time (s * 1000)
    [8, 4, 0x86], // total_timer_time (s * 1000)
    [9, 4, 0x86], // total_distance (m * 100)
    [16, 1, 0x02], // avg_heart_rate
    [17, 1, 0x02], // max_heart_rate
    [18, 1, 0x02], // avg_cadence
    [20, 2, 0x84], // avg_power
    [21, 2, 0x84], // max_power
    [22, 2, 0x84], // total_ascent (m)
    [34, 2, 0x84], // normalized_power (W)
    [35, 2, 0x84], // training_stress_score (TSS * 10)
    [36, 2, 0x84], // intensity_factor (IF * 1000)
  ]);
  data.u8(0x04);
  data.u32(endFitTs);
  data.u32(startFitTs);
  data.u8(2); // cycling
  data.u8(hasGps ? 58 : 6); // 58 = virtual_activity (shows map on Strava!), 6 = indoor_cycling
  data.u32(elapsedMs);
  data.u32(elapsedMs);
  data.u32(distCm);
  data.u8(activity.summary.avgHrBpm > 0 ? Math.min(254, activity.summary.avgHrBpm) : 0xff);
  data.u8(activity.summary.maxHrBpm > 0 ? Math.min(254, activity.summary.maxHrBpm) : 0xff);
  data.u8(activity.summary.avgCadenceRpm > 0 ? Math.min(254, activity.summary.avgCadenceRpm) : 0xff);
  data.u16(Math.min(65534, activity.summary.avgPowerW));
  data.u16(Math.min(65534, activity.summary.maxPowerW));
  data.u16(Math.min(65534, activity.summary.elevationGainM));
  data.u16(Math.min(65534, activity.summary.normalizedPowerW));
  data.u16(Math.min(65534, Math.round(activity.summary.tss * 10)));
  data.u16(Math.min(65534, Math.round(activity.summary.intensityFactor * 1000)));

  // 6. Activity Message (Global 34, Local 5)
  writeDef(5, 34, [
    [253, 4, 0x86], // timestamp
    [0, 4, 0x86], // total_timer_time (s * 1000)
    [1, 2, 0x84], // num_sessions
    [2, 1, 0x00], // type (0 = manual)
    [3, 1, 0x00], // event (26 = activity)
    [4, 1, 0x00], // event_type (1 = stop)
  ]);
  data.u8(0x05);
  data.u32(endFitTs);
  data.u32(elapsedMs);
  data.u16(1);
  data.u8(0);
  data.u8(26);
  data.u8(1);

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
