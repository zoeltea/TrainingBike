/**
 * Official Bluetooth SIG GATT & Major Smart Trainer Proprietary Service/Characteristic UUIDs.
 */
export const BLE_SERVICES = {
  /** Fitness Machine Service (Standard Smart Trainers) */
  FTMS: 0x1826,
  /** Cycling Power Service (Power Meters & Smart Trainers) */
  CPS: 0x1818,
  /** Cycling Speed and Cadence Service */
  CSC: 0x1816,
  /** Heart Rate Service */
  HRS: 0x180d,
  /** Battery Service (optional read) */
  BATTERY: 0x180f,
  /** Tacx / ANT+ FE-C over BLE (Tacx, ThinkRider, Magene, Cycplus, Elite, Xplova) */
  FEC_OVER_BLE: '6e40fec1-b5a3-f393-e0a9-e50e24dcca9e',
  /** Wahoo KICKR Fitness Equipment Control Service (older Wahoo trainers) */
  WAHOO_CONTROL_SERVICE: 'a026ee01-0a7d-4ab3-97fa-f1500f9feb8b',
} as const;

export const BLE_SERVICES_UUID_128 = {
  FTMS: '00001826-0000-1000-8000-00805f9b34fb',
  CPS: '00001818-0000-1000-8000-00805f9b34fb',
  CSC: '00001816-0000-1000-8000-00805f9b34fb',
  HRS: '0000180d-0000-1000-8000-00805f9b34fb',
  BATTERY: '0000180f-0000-1000-8000-00805f9b34fb',
  FEC_OVER_BLE: '6e40fec1-b5a3-f393-e0a9-e50e24dcca9e',
  WAHOO_CONTROL_SERVICE: 'a026ee01-0a7d-4ab3-97fa-f1500f9feb8b',
} as const;

export const BLE_CHARACTERISTICS = {
  // FTMS (0x1826)
  FTMS_FEATURE: 0x2acc,
  INDOOR_BIKE_DATA: 0x2ad2,
  SUPPORTED_RESISTANCE_RANGE: 0x2ad6,
  SUPPORTED_POWER_RANGE: 0x2ad8,
  FTMS_CONTROL_POINT: 0x2ad9,
  FTMS_STATUS: 0x2ada,

  // CPS (0x1818)
  CYCLING_POWER_MEASUREMENT: 0x2a63,
  // Wahoo KICKR proprietary trainer control characteristic inside CPS (0x1818)
  WAHOO_TRAINER_CONTROL: 'a026e005-0a7d-4ab3-97fa-f1500f9feb8b',

  // ANT+ FE-C over BLE (6e40fec1-...)
  FEC_RX_NOTIFY: '6e40fec2-b5a3-f393-e0a9-e50e24dcca9e',
  FEC_TX_WRITE: '6e40fec3-b5a3-f393-e0a9-e50e24dcca9e',

  // CSC (0x1816)
  CSC_MEASUREMENT: 0x2a5b,

  // HRS (0x180D)
  HEART_RATE_MEASUREMENT: 0x2a37,

  // Battery (0x180F)
  BATTERY_LEVEL: 0x2a19,
} as const;

export const BLE_CHARACTERISTICS_UUID_128 = {
  INDOOR_BIKE_DATA: '00002ad2-0000-1000-8000-00805f9b34fb',
  SUPPORTED_RESISTANCE_RANGE: '00002ad6-0000-1000-8000-00805f9b34fb',
  SUPPORTED_POWER_RANGE: '00002ad8-0000-1000-8000-00805f9b34fb',
  FTMS_CONTROL_POINT: '00002ad9-0000-1000-8000-00805f9b34fb',
  FTMS_STATUS: '00002ada-0000-1000-8000-00805f9b34fb',
  CYCLING_POWER_MEASUREMENT: '00002a63-0000-1000-8000-00805f9b34fb',
  WAHOO_TRAINER_CONTROL: 'a026e005-0a7d-4ab3-97fa-f1500f9feb8b',
  FEC_RX_NOTIFY: '6e40fec2-b5a3-f393-e0a9-e50e24dcca9e',
  FEC_TX_WRITE: '6e40fec3-b5a3-f393-e0a9-e50e24dcca9e',
  CSC_MEASUREMENT: '00002a5b-0000-1000-8000-00805f9b34fb',
  HEART_RATE_MEASUREMENT: '00002a37-0000-1000-8000-00805f9b34fb',
  BATTERY_LEVEL: '00002a19-0000-1000-8000-00805f9b34fb',
} as const;

export const FTMS_OPCODES = {
  REQUEST_CONTROL: 0x00,
  RESET: 0x01,
  SET_TARGET_RESISTANCE_LEVEL: 0x04,
  SET_TARGET_POWER: 0x05,
  START_OR_RESUME: 0x07,
  STOP_OR_PAUSE: 0x08,
  SET_INDOOR_BIKE_SIMULATION: 0x11,
  RESPONSE_CODE: 0x80,
} as const;

export const FTMS_RESULT_CODES = {
  SUCCESS: 0x01,
  OP_CODE_NOT_SUPPORTED: 0x02,
  INVALID_PARAMETER: 0x03,
  OPERATION_FAILED: 0x04,
  CONTROL_NOT_PERMITTED: 0x05,
} as const;
