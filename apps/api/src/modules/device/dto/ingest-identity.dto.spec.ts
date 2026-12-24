import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { IngestDeviceTelemetryDto } from './ingest-device-telemetry.dto.js';
import { IngestRecorderObservationsDto } from './ingest-recorder-observations.dto.js';

/** Mirrors the global ValidationPipe (whitelist + transform). */
async function validateDto<T extends object>(
  cls: new () => T,
  payload: Record<string, unknown>,
) {
  const dto = plainToInstance(cls, payload);
  const errors = await validate(dto, { whitelist: true });
  return { dto, errors };
}

const telemetryBase = { timestamp: 1_788_537_600, status: 'online' };
const cameraId = 'cb9c5211-febe-4923-baad-411c23dc874d';

describe('direct telemetry collected identity DTO', () => {
  it('accepts collected identity and normalises the MAC to uppercase', async () => {
    const { dto, errors } = await validateDto(IngestDeviceTelemetryDto, {
      ...telemetryBase,
      manufacturer: ' Speco Technologies ',
      manufacturerSource: 'INFERRED_FROM_MODEL',
      serialNumber: 'ABC-123_x.1',
      macAddress: 'aa:bb:cc:dd:ee:ff',
    });
    expect(errors).toHaveLength(0);
    expect(dto.manufacturer).toBe('Speco Technologies');
    expect(dto.manufacturerSource).toBe('INFERRED_FROM_MODEL');
    expect(dto.serialNumber).toBe('ABC-123_x.1');
    expect(dto.macAddress).toBe('AA:BB:CC:DD:EE:FF');
  });

  it('treats blank identity fields as absent', async () => {
    const { dto, errors } = await validateDto(IngestDeviceTelemetryDto, {
      ...telemetryBase,
      manufacturer: '  ',
      serialNumber: '',
      macAddress: ' ',
    });
    expect(errors).toHaveLength(0);
    expect(dto.manufacturer).toBeUndefined();
    expect(dto.serialNumber).toBeUndefined();
    expect(dto.macAddress).toBeUndefined();
  });

  it('treats explicit null identity as absent, not as an erase', async () => {
    const { dto, errors } = await validateDto(IngestDeviceTelemetryDto, {
      ...telemetryBase,
      manufacturer: null,
      manufacturerSource: null,
      serialNumber: null,
      macAddress: null,
    });
    expect(errors).toHaveLength(0);
    expect(dto.manufacturer).toBeUndefined();
    expect(dto.manufacturerSource).toBeUndefined();
    expect(dto.serialNumber).toBeUndefined();
    expect(dto.macAddress).toBeUndefined();
  });

  it.each([
    ['manufacturerSource', 'GUESSED'],
    ['manufacturer', 'x'.repeat(121)],
    ['serialNumber', '-starts-with-dash'],
    ['serialNumber', 'has space'],
    ['serialNumber', 'has/slash'],
    ['serialNumber', 'x'.repeat(65)],
    ['macAddress', 'AA-BB-CC-DD-EE-FF'],
    ['macAddress', 'AA:BB:CC:DD:EE'],
    ['macAddress', 'GG:BB:CC:DD:EE:FF'],
    ['macAddress', 'AABBCCDDEEFF'],
  ])('rejects malformed %s', async (field, value) => {
    const { errors } = await validateDto(IngestDeviceTelemetryDto, {
      ...telemetryBase,
      [field]: value,
    });
    expect(errors.map((error) => error.property)).toContain(field);
  });
});

describe('details.recorderInventory validation', () => {
  const inventory = {
    schema: 'psop.recorder.v1',
    observedAtEpoch: 1_788_537_600,
    channels: [
      {
        channelNumber: 1,
        poeIndex: 1,
        online: true,
        recordingAvailability: 'AVAILABLE',
        manufacturer: 'Hikvision',
        manufacturerSource: 'INFERRED_FROM_MODEL',
        model: 'DS-2CD2123G0-I',
        firmware: null,
        serialNumber: 'CAM123456',
        macAddress: 'aa:bb:cc:dd:ee:01',
      },
      // Projection nulls: source did not deliver these fields.
      {
        channelNumber: 2,
        poeIndex: null,
        online: null,
        recordingAvailability: 'UNKNOWN',
        manufacturer: null,
        manufacturerSource: 'UNKNOWN',
        model: null,
        firmware: null,
      },
    ],
    disks: [
      {
        slotIndex: 1,
        interfaceType: 'SATA',
        status: 'read/write',
        sizeRaw: 1_000_000,
        freeSpaceRaw: 250_000.5,
        manufacturer: 'Seagate',
        manufacturerSource: 'INFERRED_FROM_MODEL',
        model: 'ST1000LM035-1RK172',
        serialNumber: 'WDISK123',
      },
    ],
  };

  it('accepts a well-formed inventory alongside free-form details', async () => {
    const { errors } = await validateDto(IngestDeviceTelemetryDto, {
      ...telemetryBase,
      details: { recorderInventory: inventory, diskCount: 1, anything: [1] },
    });
    expect(errors).toHaveLength(0);
  });

  it('accepts null channel/disk lists and absent inventory', async () => {
    for (const details of [
      { recorderInventory: { schema: 'psop.recorder.v1', channels: null, disks: null } },
      { recorderInventory: null },
      { diskCount: 0 },
      undefined,
    ]) {
      const { errors } = await validateDto(IngestDeviceTelemetryDto, {
        ...telemetryBase,
        details,
      });
      expect(errors).toHaveLength(0);
    }
  });

  it.each([
    ['wrong schema', { ...inventory, schema: 'psop.recorder.v2' }],
    ['missing schema', { channels: [], disks: [] }],
    ['inventory not an object', 'psop.recorder.v1'],
    ['channels not an array', { ...inventory, channels: {} }],
    [
      'too many channels',
      { ...inventory, channels: Array.from({ length: 129 }, () => ({})) },
    ],
    [
      'too many disks',
      { ...inventory, disks: Array.from({ length: 33 }, () => ({})) },
    ],
    ['channel not an object', { ...inventory, channels: ['x'] }],
    [
      'channel serial malformed',
      { ...inventory, channels: [{ serialNumber: 'bad serial!' }] },
    ],
    [
      'channel MAC malformed',
      { ...inventory, channels: [{ macAddress: 'AA-BB-CC-DD-EE-FF' }] },
    ],
    [
      'channel manufacturerSource unknown',
      { ...inventory, channels: [{ manufacturerSource: 'GUESSED' }] },
    ],
    [
      'channelNumber not an integer',
      { ...inventory, channels: [{ channelNumber: 1.5 }] },
    ],
    ['online not boolean', { ...inventory, channels: [{ online: 'yes' }] }],
    [
      'disk size negative',
      { ...inventory, disks: [{ sizeRaw: -1 }] },
    ],
    [
      'disk serial too long',
      { ...inventory, disks: [{ serialNumber: 'x'.repeat(65) }] },
    ],
    [
      'observedAtEpoch not an integer',
      { ...inventory, observedAtEpoch: 'now' },
    ],
  ])('rejects %s', async (_label, recorderInventory) => {
    const { errors } = await validateDto(IngestDeviceTelemetryDto, {
      ...telemetryBase,
      details: { recorderInventory },
    });
    expect(errors.map((error) => error.property)).toContain('details');
  });
});

describe('recorder observations collected identity DTO', () => {
  const base = {
    timestamp: 1_788_537_600,
    observations: [{ deviceId: cameraId, status: 'online' }],
  };

  it('accepts collected identity per observation and normalises MAC', async () => {
    const { dto, errors } = await validateDto(
      IngestRecorderObservationsDto,
      {
        timestamp: base.timestamp,
        observations: [
          {
            deviceId: cameraId,
            status: 'online',
            manufacturer: 'Hikvision',
            manufacturerSource: 'DEVICE_REPORT',
            serialNumber: 'CAM123456',
            macAddress: 'aa:bb:cc:dd:ee:01',
          },
        ],
      },
    );
    expect(errors).toHaveLength(0);
    expect(dto.observations[0].macAddress).toBe('AA:BB:CC:DD:EE:01');
    expect(dto.observations[0].manufacturerSource).toBe('DEVICE_REPORT');
  });

  it.each([
    ['manufacturerSource', 'INFERRED'],
    ['serialNumber', 'bad serial'],
    ['macAddress', 'AA:BB:CC:DD:EE:FF:00'],
    ['manufacturer', 'x'.repeat(121)],
  ])('rejects malformed observation %s', async (field, value) => {
    const { errors } = await validateDto(IngestRecorderObservationsDto, {
      timestamp: base.timestamp,
      observations: [{ deviceId: cameraId, status: 'online', [field]: value }],
    });
    expect(errors.length).toBeGreaterThan(0);
  });
});
