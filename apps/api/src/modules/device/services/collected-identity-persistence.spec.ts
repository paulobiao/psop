import { LocalTelemetryService } from './local-telemetry.service.js';
import { RecorderObservationService } from './recorder-observation.service.js';

/**
 * Collected identity persistence: absent fields stay `undefined` in the
 * upsert update so Prisma preserves the previously collected fact instead
 * of erasing it on a partial cycle; MAC is stored uppercase.
 */
describe('collected identity snapshot persistence', () => {
  it('direct telemetry upsert carries identity and preserves absent fields', async () => {
    const upsert = jest.fn().mockResolvedValue({});
    const service = new LocalTelemetryService(
      { get: () => 'true' } as never,
      { deviceTelemetrySnapshot: { upsert } } as never,
    );

    await service.upsertSnapshot('recorder-1', {
      timestamp: 1_788_537_600,
      status: 'online',
      manufacturer: 'Speco Technologies',
      manufacturerSource: 'INFERRED_FROM_MODEL',
      serialNumber: 'COLLECTED-1',
      macAddress: 'aa:bb:cc:dd:ee:ff',
    });
    const first = upsert.mock.calls[0][0];
    expect(first.update).toMatchObject({
      manufacturer: 'Speco Technologies',
      manufacturerSource: 'INFERRED_FROM_MODEL',
      serialNumber: 'COLLECTED-1',
      macAddress: 'AA:BB:CC:DD:EE:FF',
    });
    expect(first.create).toMatchObject({
      manufacturer: 'Speco Technologies',
      serialNumber: 'COLLECTED-1',
      macAddress: 'AA:BB:CC:DD:EE:FF',
    });

    // Partial cycle without identity: undefined = preserve on update.
    await service.upsertSnapshot('recorder-1', {
      timestamp: 1_788_537_660,
      status: 'online',
    });
    const second = upsert.mock.calls[1][0];
    expect(second.update.manufacturer).toBeUndefined();
    expect(second.update.manufacturerSource).toBeUndefined();
    expect(second.update.serialNumber).toBeUndefined();
    expect(second.update.macAddress).toBeUndefined();
  });

  it('recorder observation upsert carries identity and preserves absent fields', async () => {
    const upsert = jest.fn((args: unknown) => args);
    const prisma = {
      device: {
        findMany: jest.fn().mockResolvedValue([{ id: 'camera-1' }]),
      },
      recorderObservationSnapshot: {
        findFirst: jest.fn().mockResolvedValue(null),
        upsert,
      },
      $transaction: jest.fn().mockResolvedValue([]),
    };
    const service = new RecorderObservationService(prisma as never);
    const recorder = { id: 'recorder-1', siteId: 'site-1' } as never;

    await service.upsertBatch(recorder, 1_788_537_600, [
      {
        deviceId: 'camera-1',
        status: 'online',
        manufacturer: 'Hikvision',
        manufacturerSource: 'INFERRED_FROM_MODEL',
        serialNumber: 'CAM-COLLECTED',
        macAddress: 'aa:bb:cc:dd:ee:01',
      },
    ]);
    const first = upsert.mock.calls[0][0] as {
      update: Record<string, unknown>;
      create: Record<string, unknown>;
    };
    expect(first.update).toMatchObject({
      manufacturer: 'Hikvision',
      manufacturerSource: 'INFERRED_FROM_MODEL',
      serialNumber: 'CAM-COLLECTED',
      macAddress: 'AA:BB:CC:DD:EE:01',
    });
    expect(first.create).toMatchObject({
      serialNumber: 'CAM-COLLECTED',
      macAddress: 'AA:BB:CC:DD:EE:01',
    });

    await service.upsertBatch(recorder, 1_788_537_660, [
      { deviceId: 'camera-1', status: 'online' },
    ]);
    const second = upsert.mock.calls[1][0] as {
      update: Record<string, unknown>;
    };
    expect(second.update.manufacturer).toBeUndefined();
    expect(second.update.serialNumber).toBeUndefined();
    expect(second.update.macAddress).toBeUndefined();
  });
});
