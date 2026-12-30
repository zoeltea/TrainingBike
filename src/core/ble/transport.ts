import type { BleDeviceInfo, SensorCapability } from '../../types/cycling';
import { backgroundTicker } from '../backgroundTicker';
import {
  BLE_CHARACTERISTICS,
  BLE_CHARACTERISTICS_UUID_128,
  BLE_SERVICES,
  BLE_SERVICES_UUID_128,
} from './uuids';
import {
  computeCadenceFromCrankDelta,
  computeSpeedFromWheelDelta,
  encodeFecBasicResistance,
  encodeFecTargetPower,
  encodeFecTrackResistance,
  encodeFecWindResistance,
  encodeFtmsRequestControl,
  encodeFtmsSimulationParameters,
  encodeFtmsStartOrResume,
  encodeFtmsTargetPower,
  encodeFtmsTargetResistance,
  encodeWahooResistance,
  encodeWahooSimGrade,
  encodeWahooTargetPower,
  encodeWahooUnlock,
  parseCscMeasurement,
  parseCyclingPowerMeasurement,
  parseFecPacket,
  parseHeartRateMeasurement,
  parseIndoorBikeData,
  type FtmsSimulationParams,
  type RevolutionTrackerState,
} from './parsers';

export interface DeviceReadingEvent {
  deviceId: string;
  powerW?: number;
  cadenceRpm?: number;
  speedKmh?: number;
  heartRateBpm?: number;
  resistanceLevel?: number;
  timestamp: number;
}

export interface BleTransportCallbacks {
  onDeviceUpdated: (device: BleDeviceInfo) => void;
  onDeviceDisconnected: (deviceId: string) => void;
  onReading: (reading: DeviceReadingEvent) => void;
  onLog?: (msg: string) => void;
}

export interface BleConnectOptions {
  /** Bypass BLE advertising service filter to reveal trainers that omit 0x1826 in adv packets */
  acceptAllDevices?: boolean;
}

export interface IBleTransport {
  readonly kind: 'web-bluetooth' | 'capacitor' | 'mock';
  isAvailable(): boolean;
  connectDevice(
    targetService: SensorCapability | 'any',
    wheelCircumferenceMm: number,
    callbacks: BleTransportCallbacks,
    options?: BleConnectOptions,
  ): Promise<BleDeviceInfo>;
  disconnectDevice(deviceId: string): Promise<void>;
  setTargetPower(deviceId: string, watts: number): Promise<void>;
  setSimulationParameters(deviceId: string, params: FtmsSimulationParams): Promise<void>;
  setTargetResistance(deviceId: string, resistancePct: number): Promise<void>;
}

type TrainerControlProtocol = 'ftms' | 'fec' | 'wahoo' | 'none';

/**
 * Web Bluetooth API Transport (Chrome, Edge, Android Chrome, and Electron Desktop).
 * Supports FTMS (0x1826), ANT+ FE-C over BLE (6e40fec1), Wahoo Control, CPS (0x1818), CSC (0x1816), HRS (0x180D).
 */
export class WebBluetoothTransport implements IBleTransport {
  readonly kind = 'web-bluetooth' as const;

  private devices = new Map<
    string,
    {
      btDevice: BluetoothDevice;
      info: BleDeviceInfo;
      controlProtocol: TrainerControlProtocol;
      ftmsControlPoint?: BluetoothRemoteGATTCharacteristic;
      fecTxChar?: BluetoothRemoteGATTCharacteristic;
      wahooControlChar?: BluetoothRemoteGATTCharacteristic;
      maxResistanceLevel: number;
      crankState?: RevolutionTrackerState;
      wheelState?: RevolutionTrackerState;
      wheelCircumferenceMm: number;
      writeQueue: Promise<void>;
    }
  >();

  isAvailable(): boolean {
    return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  }

  async checkAdapterAvailability(): Promise<boolean> {
    if (!this.isAvailable()) return false;
    try {
      if (typeof navigator.bluetooth.getAvailability === 'function') {
        return await navigator.bluetooth.getAvailability();
      }
      return true;
    } catch {
      return true;
    }
  }

  async connectDevice(
    targetService: SensorCapability | 'any',
    wheelCircumferenceMm: number,
    callbacks: BleTransportCallbacks,
    options?: BleConnectOptions,
  ): Promise<BleDeviceInfo> {
    if (!this.isAvailable()) {
      throw new Error(
        'Web Bluetooth tidak tersedia di browser ini. Gunakan Chrome/Edge, aplikasi Desktop, atau aktifkan Virtual Trainer Simulator.',
      );
    }

    const optionalServices: BluetoothServiceUUID[] = [
      BLE_SERVICES.FTMS,
      BLE_SERVICES.CPS,
      BLE_SERVICES.CSC,
      BLE_SERVICES.HRS,
      BLE_SERVICES.BATTERY,
      BLE_SERVICES.FEC_OVER_BLE,
      BLE_SERVICES.WAHOO_CONTROL_SERVICE,
    ];

    // Many smart trainers omit 0x1826 in their advertisement packet (advertising only 0x1818, FE-C, or name).
    // Broadening filters or using acceptAllDevices ensures they are always discovered on Windows.
    const requestOptions: RequestDeviceOptions = options?.acceptAllDevices
      ? {
          acceptAllDevices: true,
          optionalServices,
        }
      : {
          filters:
            targetService === 'ftms'
              ? [
                  { services: [BLE_SERVICES.FTMS] },
                  { services: [BLE_SERVICES.FEC_OVER_BLE] },
                  { services: [BLE_SERVICES.CPS] },
                  { services: [BLE_SERVICES.WAHOO_CONTROL_SERVICE] },
                ]
              : targetService === 'cps'
                ? [{ services: [BLE_SERVICES.CPS] }, { services: [BLE_SERVICES.FTMS] }]
                : targetService === 'csc'
                  ? [{ services: [BLE_SERVICES.CSC] }]
                  : targetService === 'hrs'
                    ? [{ services: [BLE_SERVICES.HRS] }]
                    : [
                        { services: [BLE_SERVICES.FTMS] },
                        { services: [BLE_SERVICES.FEC_OVER_BLE] },
                        { services: [BLE_SERVICES.CPS] },
                        { services: [BLE_SERVICES.CSC] },
                        { services: [BLE_SERVICES.HRS] },
                        { services: [BLE_SERVICES.WAHOO_CONTROL_SERVICE] },
                      ],
          optionalServices,
        };

    callbacks.onLog?.(
      options?.acceptAllDevices
        ? 'Memindai SEMUA perangkat BLE (mode kompatibilitas)...'
        : `Memindai perangkat BLE (${targetService.toUpperCase()})...`,
    );

    const btDevice = await navigator.bluetooth.requestDevice(requestOptions);

    if (!btDevice.gatt) {
      throw new Error('Perangkat Bluetooth tidak mendukung GATT.');
    }

    callbacks.onLog?.(`Menghubungkan GATT ke "${btDevice.name || btDevice.id}"...`);
    const server = await btDevice.gatt.connect();
    const capabilities: SensorCapability[] = [];

    const info: BleDeviceInfo = {
      id: btDevice.id,
      name: btDevice.name || 'BLE Cycling Sensor',
      transport: 'web-bluetooth',
      capabilities,
      connected: true,
      lastSeenAt: Date.now(),
      readings: {},
    };

    const record: {
      btDevice: BluetoothDevice;
      info: BleDeviceInfo;
      controlProtocol: TrainerControlProtocol;
      ftmsControlPoint?: BluetoothRemoteGATTCharacteristic;
      fecTxChar?: BluetoothRemoteGATTCharacteristic;
      wahooControlChar?: BluetoothRemoteGATTCharacteristic;
      maxResistanceLevel: number;
      crankState?: RevolutionTrackerState;
      wheelState?: RevolutionTrackerState;
      wheelCircumferenceMm: number;
      writeQueue: Promise<void>;
    } = {
      btDevice,
      info,
      controlProtocol: 'none',
      maxResistanceLevel: 100,
      wheelCircumferenceMm,
      writeQueue: Promise.resolve(),
    };
    this.devices.set(btDevice.id, record);

    btDevice.addEventListener('gattserverdisconnected', () => {
      record.info.connected = false;
      this.devices.delete(btDevice.id);
      callbacks.onDeviceDisconnected(btDevice.id);
      callbacks.onLog?.(`Terputus: ${record.info.name}`);
    });

    // Log all discovered primary services for easy diagnostics
    try {
      const allSvcs = await server.getPrimaryServices();
      const uuids = allSvcs.map((s) => s.uuid.slice(0, 8)).join(', ');
      callbacks.onLog?.(`Services ditemukan di ${info.name}: [${uuids}]`);
    } catch {
      // Some platforms disallow getPrimaryServices() without explicit service UUIDs
    }

    // 1. FTMS (0x1826 — Standard Smart Trainer)
    try {
      const ftmsService = await server.getPrimaryService(BLE_SERVICES.FTMS);
      capabilities.push('ftms');
      callbacks.onLog?.(`FTMS (0x1826) aktif di ${info.name}`);

      try {
        const rangeChar = await ftmsService.getCharacteristic(BLE_CHARACTERISTICS.SUPPORTED_RESISTANCE_RANGE);
        const rangeView = await rangeChar.readValue();
        if (rangeView.byteLength >= 4) {
          const maxRaw = rangeView.getInt16(2, true);
          if (maxRaw > 0) record.maxResistanceLevel = Math.min(255, maxRaw);
        }
      } catch {
        // Optional characteristic
      }

      try {
        const bikeChar = await ftmsService.getCharacteristic(BLE_CHARACTERISTICS.INDOOR_BIKE_DATA);
        await bikeChar.startNotifications();
        bikeChar.addEventListener('characteristicvaluechanged', (ev: Event) => {
          const target = ev.target as BluetoothRemoteGATTCharacteristic;
          if (!target.value) return;
          const parsed = parseIndoorBikeData(target.value);
          const now = Date.now();
          record.info.lastSeenAt = now;
          record.info.readings = { ...record.info.readings, ...parsed };
          callbacks.onReading({
            deviceId: btDevice.id,
            powerW: parsed.powerW,
            cadenceRpm: parsed.cadenceRpm,
            speedKmh: parsed.speedKmh,
            heartRateBpm: parsed.heartRateBpm,
            resistanceLevel: parsed.resistanceLevel,
            timestamp: now,
          });
        });
      } catch (err) {
        callbacks.onLog?.(`FTMS Indoor Bike Data tidak tersedia: ${String(err)}`);
      }

      try {
        const cp = await ftmsService.getCharacteristic(BLE_CHARACTERISTICS.FTMS_CONTROL_POINT);
        record.ftmsControlPoint = cp;
        record.controlProtocol = 'ftms';
        try {
          await cp.startNotifications();
        } catch {
          // Some trainers don't require enabling indications before Request Control
        }
        await this.enqueueWrite(btDevice.id, cp, encodeFtmsRequestControl());
        await this.enqueueWrite(btDevice.id, cp, encodeFtmsStartOrResume());
        callbacks.onLog?.(`Kontrol FTMS berhasil diambil alih untuk ${info.name}`);
      } catch (err) {
        callbacks.onLog?.(`FTMS Control Point warning: ${String(err)}`);
      }
    } catch {
      // FTMS not present
    }

    // 2. ANT+ FE-C over BLE (6e40fec1 — Tacx, ThinkRider, Magene, Cycplus, Elite)
    try {
      const fecService = await server.getPrimaryService(BLE_SERVICES.FEC_OVER_BLE);
      if (!capabilities.includes('ftms')) capabilities.push('ftms');
      callbacks.onLog?.(`ANT+ FE-C over BLE aktif di ${info.name}`);

      try {
        const rx = await fecService.getCharacteristic(BLE_CHARACTERISTICS.FEC_RX_NOTIFY);
        await rx.startNotifications();
        rx.addEventListener('characteristicvaluechanged', (ev: Event) => {
          const target = ev.target as BluetoothRemoteGATTCharacteristic;
          if (!target.value) return;
          const parsed = parseFecPacket(target.value);
          if (parsed.powerW === undefined && parsed.cadenceRpm === undefined && parsed.speedKmh === undefined) {
            return;
          }
          const now = Date.now();
          record.info.lastSeenAt = now;
          record.info.readings = { ...record.info.readings, ...parsed };
          callbacks.onReading({
            deviceId: btDevice.id,
            powerW: parsed.powerW,
            cadenceRpm: parsed.cadenceRpm,
            speedKmh: parsed.speedKmh,
            timestamp: now,
          });
        });
      } catch {
        // Optional RX
      }

      try {
        const tx = await fecService.getCharacteristic(BLE_CHARACTERISTICS.FEC_TX_WRITE);
        record.fecTxChar = tx;
        if (record.controlProtocol === 'none') {
          record.controlProtocol = 'fec';
          callbacks.onLog?.(`Menggunakan kontrol FE-C over BLE untuk ${info.name}`);
        }
      } catch {
        // Optional TX
      }
    } catch {
      // FE-C over BLE not present
    }

    // 3. CPS (0x1818 — Power Meter & Wahoo KICKR Control fallback)
    try {
      const cpsService = await server.getPrimaryService(BLE_SERVICES.CPS);
      capabilities.push('cps');
      callbacks.onLog?.(`Cycling Power Service (0x1818) aktif di ${info.name}`);

      const cpChar = await cpsService.getCharacteristic(BLE_CHARACTERISTICS.CYCLING_POWER_MEASUREMENT);
      await cpChar.startNotifications();
      cpChar.addEventListener('characteristicvaluechanged', (ev: Event) => {
        const target = ev.target as BluetoothRemoteGATTCharacteristic;
        if (!target.value) return;
        const parsed = parseCyclingPowerMeasurement(target.value);
        const now = Date.now();
        let cadenceRpm: number | undefined;
        let speedKmh: number | undefined;

        if (parsed.cumulativeCrankRevs !== undefined && parsed.lastCrankEventTime !== undefined) {
          const calc = computeCadenceFromCrankDelta(
            record.crankState,
            parsed.cumulativeCrankRevs,
            parsed.lastCrankEventTime,
            now,
          );
          record.crankState = calc.nextState;
          cadenceRpm = calc.rpm;
        }
        if (parsed.cumulativeWheelRevs !== undefined && parsed.lastWheelEventTime !== undefined) {
          const calc = computeSpeedFromWheelDelta(
            record.wheelState,
            parsed.cumulativeWheelRevs,
            parsed.lastWheelEventTime,
            record.wheelCircumferenceMm,
            now,
            2048,
          );
          record.wheelState = calc.nextState;
          speedKmh = calc.speedKmh;
        }

        record.info.lastSeenAt = now;
        record.info.readings.powerW = parsed.powerW;
        if (cadenceRpm !== undefined) record.info.readings.cadenceRpm = cadenceRpm;
        if (speedKmh !== undefined) record.info.readings.speedKmh = speedKmh;

        callbacks.onReading({
          deviceId: btDevice.id,
          powerW: parsed.powerW,
          cadenceRpm,
          speedKmh,
          timestamp: now,
        });
      });

      // Fallback: Wahoo KICKR proprietary control characteristic inside CPS
      if (record.controlProtocol === 'none') {
        try {
          const wahooChar = await cpsService.getCharacteristic(BLE_CHARACTERISTICS.WAHOO_TRAINER_CONTROL);
          record.wahooControlChar = wahooChar;
          record.controlProtocol = 'wahoo';
          if (!capabilities.includes('ftms')) capabilities.push('ftms');
          await this.enqueueWrite(btDevice.id, wahooChar, encodeWahooUnlock());
          callbacks.onLog?.(`Kontrol Wahoo KICKR berhasil di-unlock untuk ${info.name}`);
        } catch {
          // Not a Wahoo proprietary trainer
        }
      }
    } catch {
      // CPS not present
    }

    // 4. CSC (0x1816 — Speed / Cadence)
    try {
      const cscService = await server.getPrimaryService(BLE_SERVICES.CSC);
      capabilities.push('csc');
      callbacks.onLog?.(`Speed/Cadence Service (0x1816) aktif di ${info.name}`);
      const cscChar = await cscService.getCharacteristic(BLE_CHARACTERISTICS.CSC_MEASUREMENT);
      await cscChar.startNotifications();
      cscChar.addEventListener('characteristicvaluechanged', (ev: Event) => {
        const target = ev.target as BluetoothRemoteGATTCharacteristic;
        if (!target.value) return;
        const parsed = parseCscMeasurement(target.value);
        const now = Date.now();
        let cadenceRpm: number | undefined;
        let speedKmh: number | undefined;

        if (parsed.cumulativeCrankRevs !== undefined && parsed.lastCrankEventTime !== undefined) {
          const calc = computeCadenceFromCrankDelta(
            record.crankState,
            parsed.cumulativeCrankRevs,
            parsed.lastCrankEventTime,
            now,
          );
          record.crankState = calc.nextState;
          cadenceRpm = calc.rpm;
        }
        if (parsed.cumulativeWheelRevs !== undefined && parsed.lastWheelEventTime !== undefined) {
          const calc = computeSpeedFromWheelDelta(
            record.wheelState,
            parsed.cumulativeWheelRevs,
            parsed.lastWheelEventTime,
            record.wheelCircumferenceMm,
            now,
            1024,
          );
          record.wheelState = calc.nextState;
          speedKmh = calc.speedKmh;
        }

        record.info.lastSeenAt = now;
        if (cadenceRpm !== undefined) record.info.readings.cadenceRpm = cadenceRpm;
        if (speedKmh !== undefined) record.info.readings.speedKmh = speedKmh;

        callbacks.onReading({
          deviceId: btDevice.id,
          cadenceRpm,
          speedKmh,
          timestamp: now,
        });
      });
    } catch {
      // CSC not present
    }

    // 5. HRS (0x180D — Heart Rate)
    try {
      const hrsService = await server.getPrimaryService(BLE_SERVICES.HRS);
      capabilities.push('hrs');
      callbacks.onLog?.(`Heart Rate Service (0x180D) aktif di ${info.name}`);
      const hrChar = await hrsService.getCharacteristic(BLE_CHARACTERISTICS.HEART_RATE_MEASUREMENT);
      await hrChar.startNotifications();
      hrChar.addEventListener('characteristicvaluechanged', (ev: Event) => {
        const target = ev.target as BluetoothRemoteGATTCharacteristic;
        if (!target.value) return;
        const parsed = parseHeartRateMeasurement(target.value);
        const now = Date.now();
        record.info.lastSeenAt = now;
        record.info.readings.heartRateBpm = parsed.heartRateBpm;
        callbacks.onReading({
          deviceId: btDevice.id,
          heartRateBpm: parsed.heartRateBpm,
          timestamp: now,
        });
      });
    } catch {
      // HRS not present
    }

    // Optional Battery Read
    try {
      const batService = await server.getPrimaryService(BLE_SERVICES.BATTERY);
      const batChar = await batService.getCharacteristic(BLE_CHARACTERISTICS.BATTERY_LEVEL);
      const batView = await batChar.readValue();
      if (batView.byteLength >= 1) {
        record.info.batteryLevel = batView.getUint8(0);
      }
    } catch {
      // Optional
    }

    if (capabilities.length === 0) {
      btDevice.gatt.disconnect();
      throw new Error(
        `Perangkat "${info.name}" terhubung namun tidak menyediakan profil sepeda (FTMS, FE-C, CPS, CSC, atau HRS).`,
      );
    }

    callbacks.onDeviceUpdated({ ...record.info });
    return { ...record.info };
  }

  async disconnectDevice(deviceId: string): Promise<void> {
    const rec = this.devices.get(deviceId);
    if (!rec) return;
    if (rec.btDevice.gatt?.connected) {
      rec.btDevice.gatt.disconnect();
    }
    this.devices.delete(deviceId);
  }

  private enqueueWrite(
    deviceId: string,
    char: BluetoothRemoteGATTCharacteristic,
    payload: Uint8Array,
    withoutResponse = false,
  ): Promise<void> {
    const rec = this.devices.get(deviceId);
    if (!rec) return Promise.resolve();

    rec.writeQueue = rec.writeQueue
      .catch(() => undefined)
      .then(async () => {
        const buf = payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength) as ArrayBuffer;
        if (withoutResponse && typeof char.writeValueWithoutResponse === 'function') {
          await char.writeValueWithoutResponse(buf);
        } else if (typeof char.writeValueWithResponse === 'function') {
          await char.writeValueWithResponse(buf);
        } else {
          await char.writeValue(buf);
        }
      });

    return rec.writeQueue;
  }

  async setTargetPower(deviceId: string, watts: number): Promise<void> {
    const rec = this.devices.get(deviceId);
    if (!rec) return;
    if (rec.controlProtocol === 'ftms' && rec.ftmsControlPoint) {
      await this.enqueueWrite(deviceId, rec.ftmsControlPoint, encodeFtmsTargetPower(watts));
    } else if (rec.controlProtocol === 'fec' && rec.fecTxChar) {
      await this.enqueueWrite(deviceId, rec.fecTxChar, encodeFecTargetPower(watts), true);
    } else if (rec.controlProtocol === 'wahoo' && rec.wahooControlChar) {
      await this.enqueueWrite(deviceId, rec.wahooControlChar, encodeWahooTargetPower(watts));
    }
  }

  async setSimulationParameters(deviceId: string, params: FtmsSimulationParams): Promise<void> {
    const rec = this.devices.get(deviceId);
    if (!rec) return;
    if (rec.controlProtocol === 'ftms' && rec.ftmsControlPoint) {
      await this.enqueueWrite(deviceId, rec.ftmsControlPoint, encodeFtmsSimulationParameters(params));
    } else if (rec.controlProtocol === 'fec' && rec.fecTxChar) {
      if (params.windSpeedMs !== undefined || params.cw !== undefined) {
        const draftRatio = Math.max(0, Math.min(0.45, 1 - (params.cw ?? 0.51) / 0.51));
        await this.enqueueWrite(
          deviceId,
          rec.fecTxChar,
          encodeFecWindResistance(params.cw ?? 0.51, (params.windSpeedMs ?? 0) * 3.6, draftRatio),
          false,
        );
      }
      await this.enqueueWrite(
        deviceId,
        rec.fecTxChar,
        encodeFecTrackResistance(params.gradePct, params.crr ?? 0.004),
        true,
      );
    } else if (rec.controlProtocol === 'wahoo' && rec.wahooControlChar) {
      await this.enqueueWrite(deviceId, rec.wahooControlChar, encodeWahooSimGrade(params.gradePct));
    }
  }

  async setTargetResistance(deviceId: string, resistancePct: number): Promise<void> {
    const rec = this.devices.get(deviceId);
    if (!rec) return;
    if (rec.controlProtocol === 'ftms' && rec.ftmsControlPoint) {
      await this.enqueueWrite(
        deviceId,
        rec.ftmsControlPoint,
        encodeFtmsTargetResistance(resistancePct, rec.maxResistanceLevel),
      );
    } else if (rec.controlProtocol === 'fec' && rec.fecTxChar) {
      await this.enqueueWrite(deviceId, rec.fecTxChar, encodeFecBasicResistance(resistancePct), true);
    } else if (rec.controlProtocol === 'wahoo' && rec.wahooControlChar) {
      await this.enqueueWrite(deviceId, rec.wahooControlChar, encodeWahooResistance(resistancePct));
    }
  }
}

/**
 * Capacitor Native BLE Transport bridge for Android APK builds (@capacitor-community/bluetooth-le).
 */
interface CapacitorBleClientLike {
  initialize(): Promise<void>;
  requestDevice(options: { services?: string[]; optionalServices?: string[] }): Promise<{ deviceId: string; name?: string }>;
  connect(deviceId: string, onDisconnect?: (deviceId: string) => void): Promise<void>;
  disconnect(deviceId: string): Promise<void>;
  getServices(deviceId: string): Promise<Array<{ uuid: string }>>;
  startNotifications(deviceId: string, service: string, characteristic: string, callback: (value: DataView) => void): Promise<void>;
  write(deviceId: string, service: string, characteristic: string, value: DataView): Promise<void>;
}

export class CapacitorBleTransport implements IBleTransport {
  readonly kind = 'capacitor' as const;

  private client: CapacitorBleClientLike | null = null;
  private connectedDevices = new Map<
    string,
    {
      info: BleDeviceInfo;
      crankState?: RevolutionTrackerState;
      wheelState?: RevolutionTrackerState;
      wheelCircumferenceMm: number;
    }
  >();

  isAvailable(): boolean {
    if (typeof window === 'undefined') return false;
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    return Boolean(cap?.isNativePlatform?.());
  }

  private async ensureClient(): Promise<CapacitorBleClientLike> {
    if (this.client) return this.client;
    const modName = '@capacitor-community/bluetooth-le';
    const mod = (await import(/* @vite-ignore */ modName)) as { BleClient: CapacitorBleClientLike };
    await mod.BleClient.initialize();
    this.client = mod.BleClient;
    return this.client;
  }

  async connectDevice(
    targetService: SensorCapability | 'any',
    wheelCircumferenceMm: number,
    callbacks: BleTransportCallbacks,
    options?: BleConnectOptions,
  ): Promise<BleDeviceInfo> {
    const ble = await this.ensureClient();
    const services = options?.acceptAllDevices
      ? undefined
      : targetService === 'ftms'
        ? [BLE_SERVICES_UUID_128.FTMS, BLE_SERVICES_UUID_128.FEC_OVER_BLE, BLE_SERVICES_UUID_128.CPS]
        : targetService === 'cps'
          ? [BLE_SERVICES_UUID_128.CPS]
          : targetService === 'csc'
            ? [BLE_SERVICES_UUID_128.CSC]
            : targetService === 'hrs'
              ? [BLE_SERVICES_UUID_128.HRS]
              : [
                  BLE_SERVICES_UUID_128.FTMS,
                  BLE_SERVICES_UUID_128.FEC_OVER_BLE,
                  BLE_SERVICES_UUID_128.CPS,
                  BLE_SERVICES_UUID_128.CSC,
                  BLE_SERVICES_UUID_128.HRS,
                ];

    const device = await ble.requestDevice({
      services,
      optionalServices: [
        BLE_SERVICES_UUID_128.FTMS,
        BLE_SERVICES_UUID_128.FEC_OVER_BLE,
        BLE_SERVICES_UUID_128.CPS,
        BLE_SERVICES_UUID_128.CSC,
        BLE_SERVICES_UUID_128.HRS,
      ],
    });

    await ble.connect(device.deviceId, () => {
      this.connectedDevices.delete(device.deviceId);
      callbacks.onDeviceDisconnected(device.deviceId);
    });

    const foundServices = (await ble.getServices(device.deviceId)).map((s) => s.uuid.toLowerCase());
    const capabilities: SensorCapability[] = [];

    const info: BleDeviceInfo = {
      id: device.deviceId,
      name: device.name || 'Android BLE Sensor',
      transport: 'capacitor',
      capabilities,
      connected: true,
      lastSeenAt: Date.now(),
      readings: {},
    };
    const rec: {
      info: BleDeviceInfo;
      crankState?: RevolutionTrackerState;
      wheelState?: RevolutionTrackerState;
      wheelCircumferenceMm: number;
    } = { info, wheelCircumferenceMm };
    this.connectedDevices.set(device.deviceId, rec);

    if (foundServices.some((u) => u.includes('1826'))) {
      capabilities.push('ftms');
      await ble.startNotifications(
        device.deviceId,
        BLE_SERVICES_UUID_128.FTMS,
        BLE_CHARACTERISTICS_UUID_128.INDOOR_BIKE_DATA,
        (view) => {
          const parsed = parseIndoorBikeData(view);
          const now = Date.now();
          info.lastSeenAt = now;
          info.readings = { ...info.readings, ...parsed };
          callbacks.onReading({ deviceId: device.deviceId, ...parsed, timestamp: now });
        },
      );
      await this.writeFtms(device.deviceId, encodeFtmsRequestControl());
      await this.writeFtms(device.deviceId, encodeFtmsStartOrResume());
    }

    if (foundServices.some((u) => u.includes('1818'))) {
      capabilities.push('cps');
      await ble.startNotifications(
        device.deviceId,
        BLE_SERVICES_UUID_128.CPS,
        BLE_CHARACTERISTICS_UUID_128.CYCLING_POWER_MEASUREMENT,
        (view) => {
          const parsed = parseCyclingPowerMeasurement(view);
          const now = Date.now();
          info.lastSeenAt = now;
          info.readings.powerW = parsed.powerW;
          callbacks.onReading({ deviceId: device.deviceId, powerW: parsed.powerW, timestamp: now });
        },
      );
    }

    if (foundServices.some((u) => u.includes('1816'))) {
      capabilities.push('csc');
      await ble.startNotifications(
        device.deviceId,
        BLE_SERVICES_UUID_128.CSC,
        BLE_CHARACTERISTICS_UUID_128.CSC_MEASUREMENT,
        (view) => {
          const parsed = parseCscMeasurement(view);
          const now = Date.now();
          let cadenceRpm: number | undefined;
          let speedKmh: number | undefined;
          if (parsed.cumulativeCrankRevs !== undefined && parsed.lastCrankEventTime !== undefined) {
            const c = computeCadenceFromCrankDelta(
              rec.crankState,
              parsed.cumulativeCrankRevs,
              parsed.lastCrankEventTime,
              now,
            );
            rec.crankState = c.nextState;
            cadenceRpm = c.rpm;
          }
          if (parsed.cumulativeWheelRevs !== undefined && parsed.lastWheelEventTime !== undefined) {
            const s = computeSpeedFromWheelDelta(
              rec.wheelState,
              parsed.cumulativeWheelRevs,
              parsed.lastWheelEventTime,
              rec.wheelCircumferenceMm,
              now,
              1024,
            );
            rec.wheelState = s.nextState;
            speedKmh = s.speedKmh;
          }
          info.lastSeenAt = now;
          callbacks.onReading({ deviceId: device.deviceId, cadenceRpm, speedKmh, timestamp: now });
        },
      );
    }

    if (foundServices.some((u) => u.includes('180d'))) {
      capabilities.push('hrs');
      await ble.startNotifications(
        device.deviceId,
        BLE_SERVICES_UUID_128.HRS,
        BLE_CHARACTERISTICS_UUID_128.HEART_RATE_MEASUREMENT,
        (view) => {
          const parsed = parseHeartRateMeasurement(view);
          const now = Date.now();
          info.lastSeenAt = now;
          info.readings.heartRateBpm = parsed.heartRateBpm;
          callbacks.onReading({ deviceId: device.deviceId, heartRateBpm: parsed.heartRateBpm, timestamp: now });
        },
      );
    }

    callbacks.onDeviceUpdated({ ...info });
    return { ...info };
  }

  private async writeFtms(deviceId: string, bytes: Uint8Array): Promise<void> {
    if (!this.client) return;
    await this.client.write(
      deviceId,
      BLE_SERVICES_UUID_128.FTMS,
      BLE_CHARACTERISTICS_UUID_128.FTMS_CONTROL_POINT,
      new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    );
  }

  async disconnectDevice(deviceId: string): Promise<void> {
    if (this.client) {
      await this.client.disconnect(deviceId);
    }
    this.connectedDevices.delete(deviceId);
  }

  async setTargetPower(deviceId: string, watts: number): Promise<void> {
    await this.writeFtms(deviceId, encodeFtmsTargetPower(watts));
  }

  async setSimulationParameters(deviceId: string, params: FtmsSimulationParams): Promise<void> {
    await this.writeFtms(deviceId, encodeFtmsSimulationParameters(params));
  }

  async setTargetResistance(deviceId: string, resistancePct: number): Promise<void> {
    await this.writeFtms(deviceId, encodeFtmsTargetResistance(resistancePct));
  }
}

/**
 * Virtual Smart Trainer + HR + Cadence Simulator (100% offline testing without physical BLE hardware).
 */
export class MockTrainerTransport implements IBleTransport {
  readonly kind = 'mock' as const;
  static readonly DEVICE_ID = 'mock-virtual-trainer';
  private static readonly TICKER_CHANNEL = 'mock-virtual-trainer-2hz';

  private active = false;
  private lastEmitMs = 0;
  private controlMode: 'erg' | 'sim' | 'resistance' = 'sim';
  private targetErgW = 160;
  private simGradePct = 0;
  private resistancePct = 35;

  private baseEffortW = 185;
  private baseCadenceRpm = 88;
  private currentPowerW = 180;
  private currentHrBpm = 115;
  private currentCadenceRpm = 88;
  private isPedaling = true;

  private info: BleDeviceInfo | null = null;

  isAvailable(): boolean {
    return true;
  }

  setVirtualEffort(watts: number, cadenceRpm?: number): void {
    this.baseEffortW = Math.max(0, Math.min(900, Math.round(watts)));
    if (cadenceRpm !== undefined) {
      this.baseCadenceRpm = Math.max(0, Math.min(140, Math.round(cadenceRpm)));
    }
    this.isPedaling = this.baseEffortW > 0;
  }

  getVirtualEffort(): { effortW: number; cadenceRpm: number } {
    return { effortW: this.baseEffortW, cadenceRpm: this.baseCadenceRpm };
  }

  async connectDevice(
    _targetService: SensorCapability | 'any',
    _wheelCircumferenceMm: number,
    callbacks: BleTransportCallbacks,
  ): Promise<BleDeviceInfo> {
    this.stopTimer();

    const info: BleDeviceInfo = {
      id: MockTrainerTransport.DEVICE_ID,
      name: 'Virtual Smart Trainer (Simulator)',
      transport: 'mock',
      capabilities: ['ftms', 'cps', 'csc', 'hrs'],
      connected: true,
      batteryLevel: 100,
      lastSeenAt: Date.now(),
      readings: {},
    };
    this.info = info;
    this.active = true;
    this.lastEmitMs = Date.now();
    callbacks.onDeviceUpdated({ ...info });

    const emitSample = (now: number) => {
      if (!this.active || !this.info) return;
      const dtSec = Math.min(2.5, Math.max(0.2, (now - this.lastEmitMs) / 1000));
      this.lastEmitMs = now;
      const jitter = (Math.random() - 0.5) * 6;

      let desiredPower = 0;
      if (this.isPedaling) {
        if (this.controlMode === 'erg' && this.targetErgW > 0) {
          desiredPower = this.targetErgW + jitter;
        } else if (this.controlMode === 'resistance') {
          desiredPower = this.resistancePct * 3.8 + this.baseCadenceRpm * 0.6 + jitter;
        } else {
          const gradeBoost = Math.max(-25, Math.min(60, this.simGradePct * 5.5));
          desiredPower = Math.max(40, this.baseEffortW + gradeBoost + jitter);
        }
      }

      const powerAlpha = 1 - Math.exp(-1.2 * dtSec);
      const cadAlpha = 1 - Math.exp(-0.85 * dtSec);
      const hrAlpha = 1 - Math.exp(-0.08 * dtSec);

      this.currentPowerW = Math.max(0, this.currentPowerW + (desiredPower - this.currentPowerW) * powerAlpha);
      const targetCad = this.isPedaling
        ? Math.max(55, Math.min(125, this.baseCadenceRpm - Math.max(0, this.simGradePct) * 1.1 + (Math.random() - 0.5) * 3))
        : 0;
      this.currentCadenceRpm = Math.max(0, this.currentCadenceRpm + (targetCad - this.currentCadenceRpm) * cadAlpha);

      const targetHr = 68 + Math.min(115, this.currentPowerW * 0.38);
      this.currentHrBpm = this.currentHrBpm + (targetHr - this.currentHrBpm) * hrAlpha;

      const powerW = Math.round(this.currentPowerW);
      const cadenceRpm = Math.round(this.currentCadenceRpm);
      const heartRateBpm = Math.round(this.currentHrBpm);
      const approxSpeedKmh =
        powerW > 0
          ? Number(Math.max(6, Math.min(55, 16 + powerW * 0.09 - this.simGradePct * 1.4)).toFixed(1))
          : 0;

      this.info.lastSeenAt = now;
      this.info.readings = {
        powerW,
        cadenceRpm,
        speedKmh: approxSpeedKmh,
        heartRateBpm,
        resistanceLevel: this.resistancePct,
      };

      callbacks.onReading({
        deviceId: this.info.id,
        powerW,
        cadenceRpm,
        speedKmh: approxSpeedKmh,
        heartRateBpm,
        resistanceLevel: this.resistancePct,
        timestamp: now,
      });
    };

    // Emit immediate baseline sample so startRide() has live power right away
    emitSample(Date.now());
    // Drive simulator from dedicated Web Worker ticker so minimizing browser never stalls power/cadence!
    backgroundTicker.start(MockTrainerTransport.TICKER_CHANNEL, 500, emitSample);

    return { ...info };
  }

  private stopTimer(): void {
    this.active = false;
    backgroundTicker.stop(MockTrainerTransport.TICKER_CHANNEL);
  }

  async disconnectDevice(deviceId: string): Promise<void> {
    if (deviceId === MockTrainerTransport.DEVICE_ID) {
      this.stopTimer();
      this.info = null;
    }
  }

  async setTargetPower(_deviceId: string, watts: number): Promise<void> {
    this.controlMode = 'erg';
    this.targetErgW = Math.max(0, watts);
  }

  async setSimulationParameters(_deviceId: string, params: FtmsSimulationParams): Promise<void> {
    this.controlMode = 'sim';
    this.simGradePct = params.gradePct;
  }

  async setTargetResistance(_deviceId: string, resistancePct: number): Promise<void> {
    this.controlMode = 'resistance';
    this.resistancePct = Math.max(0, Math.min(100, resistancePct));
  }
}
