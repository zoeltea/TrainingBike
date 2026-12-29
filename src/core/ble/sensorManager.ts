import type {
  BleDeviceInfo,
  SensorAssignments,
  SensorCapability,
  SensorRole,
} from '../../types/cycling';
import type { FtmsSimulationParams } from './parsers';
import {
  CapacitorBleTransport,
  MockTrainerTransport,
  WebBluetoothTransport,
  type BleConnectOptions,
  type BleTransportCallbacks,
  type DeviceReadingEvent,
  type IBleTransport,
} from './transport';

export interface MergedSensorData {
  powerW: number;
  cadenceRpm: number;
  speedKmh: number;
  heartRateBpm: number;
  lastPowerAt: number;
  lastCadenceAt: number;
  lastHrAt: number;
}

type ManagerListener = (state: {
  devices: BleDeviceInfo[];
  assignments: SensorAssignments;
  merged: MergedSensorData;
  lastCommandLabel: string;
  bleLogs: string[];
}) => void;

/**
 * Coordinates all BLE transports (Web Bluetooth, Capacitor Native BLE, Virtual Simulator),
 * routes incoming telemetry by sensor role priority, and throttles FTMS control commands.
 */
export class SensorManager {
  private webTransport = new WebBluetoothTransport();
  private capacitorTransport = new CapacitorBleTransport();
  readonly mockTransport = new MockTrainerTransport();

  private devices = new Map<string, BleDeviceInfo>();
  private deviceTransports = new Map<string, IBleTransport>();
  private assignments: SensorAssignments = {
    power: null,
    cadence: null,
    speed: null,
    heartRate: null,
    controllable: null,
  };

  private merged: MergedSensorData = {
    powerW: 0,
    cadenceRpm: 0,
    speedKmh: 0,
    heartRateBpm: 0,
    lastPowerAt: 0,
    lastCadenceAt: 0,
    lastHrAt: 0,
  };

  private listeners = new Set<ManagerListener>();
  private lastCommandLabel = 'Idle';
  private lastControlSentAt = 0;
  private lastSentSignature = '';
  private bleLogs: string[] = [];

  // PowerMatch state (when an external Power Meter is paired alongside a Smart Trainer)
  private powerMatchOffsetW = 0;

  pushLog(message: string): void {
    const time = new Date().toLocaleTimeString('id-ID', { hour12: false });
    this.bleLogs = [`[${time}] ${message}`, ...this.bleLogs].slice(0, 40);
    this.emit();
  }

  async checkBluetoothAdapter(): Promise<boolean> {
    if (this.capacitorTransport.isAvailable()) return true;
    return this.webTransport.checkAdapterAvailability();
  }

  getPreferredNativeTransport(): IBleTransport {
    if (this.capacitorTransport.isAvailable()) {
      return this.capacitorTransport;
    }
    return this.webTransport;
  }

  getPlatformCapabilities(): { webBluetooth: boolean; capacitorBle: boolean } {
    return {
      webBluetooth: this.webTransport.isAvailable(),
      capacitorBle: this.capacitorTransport.isAvailable(),
    };
  }

  subscribe(listener: ManagerListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot() {
    return {
      devices: Array.from(this.devices.values()).map((d) => ({ ...d, readings: { ...d.readings } })),
      assignments: { ...this.assignments },
      merged: { ...this.merged },
      lastCommandLabel: this.lastCommandLabel,
      bleLogs: [...this.bleLogs],
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  private createCallbacks(): BleTransportCallbacks {
    return {
      onDeviceUpdated: (device) => {
        this.devices.set(device.id, device);
        this.autoAssignRoles(device);
        this.emit();
      },
      onDeviceDisconnected: (deviceId) => {
        this.devices.delete(deviceId);
        this.deviceTransports.delete(deviceId);
        this.clearAssignmentsFor(deviceId);
        this.emit();
      },
      onReading: (reading) => {
        this.handleReading(reading);
      },
      onLog: (msg) => {
        this.pushLog(msg);
      },
    };
  }

  async connectBle(
    targetService: SensorCapability | 'any',
    wheelCircumferenceMm: number,
    options?: BleConnectOptions,
  ): Promise<BleDeviceInfo> {
    const transport = this.getPreferredNativeTransport();
    const info = await transport.connectDevice(
      targetService,
      wheelCircumferenceMm,
      this.createCallbacks(),
      options,
    );
    this.deviceTransports.set(info.id, transport);
    this.devices.set(info.id, info);
    this.autoAssignRoles(info);
    this.emit();
    return info;
  }

  async connectSimulator(wheelCircumferenceMm = 2105): Promise<BleDeviceInfo> {
    const info = await this.mockTransport.connectDevice('any', wheelCircumferenceMm, this.createCallbacks());
    this.deviceTransports.set(info.id, this.mockTransport);
    this.devices.set(info.id, info);
    this.autoAssignRoles(info);
    this.emit();
    return info;
  }

  async disconnect(deviceId: string): Promise<void> {
    const transport = this.deviceTransports.get(deviceId);
    if (transport) {
      await transport.disconnectDevice(deviceId);
    }
    this.devices.delete(deviceId);
    this.deviceTransports.delete(deviceId);
    this.clearAssignmentsFor(deviceId);
    this.emit();
  }

  assignRole(role: SensorRole, deviceId: string | null): void {
    this.assignments[role] = deviceId;
    this.powerMatchOffsetW = 0;
    this.emit();
  }

  private autoAssignRoles(device: BleDeviceInfo): void {
    const has = (c: SensorCapability) => device.capabilities.includes(c);

    if (has('ftms') && !this.assignments.controllable) {
      this.assignments.controllable = device.id;
    }
    // Prefer dedicated power meter (CPS without FTMS) over trainer if already connected, or fill empty
    if ((has('cps') || has('ftms')) && !this.assignments.power) {
      this.assignments.power = device.id;
    }
    if ((has('csc') || has('cps') || has('ftms')) && !this.assignments.cadence) {
      this.assignments.cadence = device.id;
    }
    if ((has('csc') || has('ftms')) && !this.assignments.speed) {
      this.assignments.speed = device.id;
    }
    if (has('hrs') && !this.assignments.heartRate) {
      this.assignments.heartRate = device.id;
    }
  }

  private clearAssignmentsFor(deviceId: string): void {
    (Object.keys(this.assignments) as SensorRole[]).forEach((role) => {
      if (this.assignments[role] === deviceId) {
        this.assignments[role] = null;
      }
    });
    // Re-assign from remaining connected devices if possible
    for (const dev of this.devices.values()) {
      this.autoAssignRoles(dev);
    }
  }

  private handleReading(reading: DeviceReadingEvent): void {
    const dev = this.devices.get(reading.deviceId);
    if (dev) {
      dev.lastSeenAt = reading.timestamp;
      dev.readings = {
        ...dev.readings,
        ...(reading.powerW !== undefined ? { powerW: reading.powerW } : {}),
        ...(reading.cadenceRpm !== undefined ? { cadenceRpm: reading.cadenceRpm } : {}),
        ...(reading.speedKmh !== undefined ? { speedKmh: reading.speedKmh } : {}),
        ...(reading.heartRateBpm !== undefined ? { heartRateBpm: reading.heartRateBpm } : {}),
        ...(reading.resistanceLevel !== undefined ? { resistanceLevel: reading.resistanceLevel } : {}),
      };
    }

    if (reading.powerW !== undefined && this.assignments.power === reading.deviceId) {
      this.merged.powerW = reading.powerW;
      this.merged.lastPowerAt = reading.timestamp;
    }
    if (reading.cadenceRpm !== undefined && this.assignments.cadence === reading.deviceId) {
      this.merged.cadenceRpm = reading.cadenceRpm;
      this.merged.lastCadenceAt = reading.timestamp;
    }
    if (reading.speedKmh !== undefined && this.assignments.speed === reading.deviceId) {
      this.merged.speedKmh = reading.speedKmh;
    }
    if (reading.heartRateBpm !== undefined && this.assignments.heartRate === reading.deviceId) {
      this.merged.heartRateBpm = reading.heartRateBpm;
      this.merged.lastHrAt = reading.timestamp;
    }

    this.emit();
  }

  /**
   * Send ERG Target Power (Watts) to the assigned controllable smart trainer.
   * Supports optional PowerMatch correction when an external Power Meter is the Power Source.
   */
  async sendErgTargetPower(
    targetWatts: number,
    options?: { force?: boolean; powerMatchEnabled?: boolean },
  ): Promise<void> {
    const trainerId = this.assignments.controllable;
    if (!trainerId) return;
    const transport = this.deviceTransports.get(trainerId);
    if (!transport) return;

    let adjustedTarget = Math.max(0, Math.round(targetWatts));

    // PowerMatch: compare external power meter vs trainer's internal power reading
    if (
      options?.powerMatchEnabled &&
      this.assignments.power &&
      this.assignments.power !== trainerId
    ) {
      const trainerPower = this.devices.get(trainerId)?.readings.powerW;
      const meterPower = this.merged.powerW;
      if (trainerPower !== undefined && meterPower > 30 && trainerPower > 30) {
        const diff = trainerPower - meterPower;
        // Gently adapt offset, clamped to [-60W, +60W]
        this.powerMatchOffsetW = Math.max(
          -60,
          Math.min(60, this.powerMatchOffsetW * 0.8 + diff * 0.2),
        );
        adjustedTarget = Math.max(0, Math.round(targetWatts + this.powerMatchOffsetW));
      }
    }

    const sig = `erg:${adjustedTarget}`;
    const now = Date.now();
    if (!options?.force && sig === this.lastSentSignature && now - this.lastControlSentAt < 2500) {
      return;
    }
    if (!options?.force && now - this.lastControlSentAt < 450) {
      return;
    }

    this.lastSentSignature = sig;
    this.lastControlSentAt = now;
    this.lastCommandLabel = `ERG ${adjustedTarget} W`;
    await transport.setTargetPower(trainerId, adjustedTarget);
    this.emit();
  }

  /**
   * Send SIM Mode gradient & road physics parameters to the assigned controllable trainer.
   */
  async sendSimParameters(
    params: FtmsSimulationParams,
    options?: { force?: boolean },
  ): Promise<void> {
    const trainerId = this.assignments.controllable;
    if (!trainerId) return;
    const transport = this.deviceTransports.get(trainerId);
    if (!transport) return;

    const roundedGrade = Number(params.gradePct.toFixed(1));
    const roundedWind = Number((params.windSpeedMs ?? 0).toFixed(1));
    const roundedCw = Number((params.cw ?? 0.51).toFixed(2));
    const sig = `sim:${roundedGrade}:${roundedWind}:${roundedCw}`;
    const now = Date.now();
    if (!options?.force && sig === this.lastSentSignature && now - this.lastControlSentAt < 2000) {
      return;
    }
    if (!options?.force && now - this.lastControlSentAt < 650) {
      return;
    }

    this.lastSentSignature = sig;
    this.lastControlSentAt = now;
    const windSuffix = Math.abs(roundedWind) >= 0.3 ? ` · W${roundedWind > 0 ? '+' : ''}${roundedWind.toFixed(1)}` : '';
    this.lastCommandLabel = `SIM ${roundedGrade >= 0 ? '+' : ''}${roundedGrade.toFixed(1)}%${windSuffix}`;
    await transport.setSimulationParameters(trainerId, {
      ...params,
      gradePct: roundedGrade,
      windSpeedMs: roundedWind,
      cw: roundedCw,
    });
    this.emit();
  }

  /**
   * Send Manual Resistance percentage (0–100%) to the assigned controllable trainer.
   */
  async sendResistanceLevel(resistancePct: number, options?: { force?: boolean }): Promise<void> {
    const trainerId = this.assignments.controllable;
    if (!trainerId) return;
    const transport = this.deviceTransports.get(trainerId);
    if (!transport) return;

    const clamped = Math.max(0, Math.min(100, Math.round(resistancePct)));
    const sig = `res:${clamped}`;
    const now = Date.now();
    if (!options?.force && sig === this.lastSentSignature && now - this.lastControlSentAt < 1500) {
      return;
    }

    this.lastSentSignature = sig;
    this.lastControlSentAt = now;
    this.lastCommandLabel = `RES ${clamped}%`;
    await transport.setTargetResistance(trainerId, clamped);
    this.emit();
  }
}

export const sensorManager = new SensorManager();
