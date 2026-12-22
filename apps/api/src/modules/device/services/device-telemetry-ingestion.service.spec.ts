import { DeviceTelemetryIngestionService } from './device-telemetry-ingestion.service.js';
import { hashDeviceIngestionKey } from '../security/device-ingestion-key.js';

function setup(currentObservedAt: Date | null) {
  const device = {
    id: 'device-1',
    deviceType: 'RECORDER',
    monitoringMode: 'DIRECT',
    status: 'ACTIVE',
    site: { organizationId: 'tenant' },
    ingestionCredential: {
      keyHash: hashDeviceIngestionKey('unit-test-key'),
    },
  };
  const prisma = {
    device: {
      findFirst: jest.fn().mockResolvedValue(device),
    },
    deviceTelemetrySnapshot: {
      findUnique: jest
        .fn()
        .mockResolvedValue(
          currentObservedAt
            ? { observedAt: currentObservedAt }
            : null,
        ),
    },
  };
  const local = {
    assertEnabled: jest.fn(),
    upsertSnapshot: jest.fn().mockResolvedValue({}),
  };
  const connectivity = {
    evaluateFleet: jest.fn().mockResolvedValue(undefined),
  };
  const edge = {
    validateInput: jest.fn(),
    recordSuccessfulDelivery: jest
      .fn()
      .mockResolvedValue(undefined),
  };
  const telemetry = {
    findByDeviceId: jest
      .fn()
      .mockResolvedValue({ deviceId: 'device-1' }),
  };
  const evidence = {
    recordDirectTelemetry: jest
      .fn()
      .mockResolvedValue({ count: 1 }),
  };
  const service = new DeviceTelemetryIngestionService(
    prisma as never,
    {} as never,
    local as never,
    connectivity as never,
    edge as never,
    telemetry as never,
    {} as never,
    evidence as never,
  );
  return { service, local, connectivity, edge, evidence };
}

const input = (timestamp: number) =>
  ({ timestamp, status: 'online' }) as never;

describe('direct telemetry anti-replay', () => {
  it('ignores a snapshot older than the current observedAt', async () => {
    const { service, local, evidence, edge } = setup(
      new Date(2_000_000),
    );
    await expect(
      service.ingest('device-1', 'unit-test-key', input(1_000)),
    ).resolves.toEqual({ deviceId: 'device-1' });
    expect(local.upsertSnapshot).not.toHaveBeenCalled();
    expect(evidence.recordDirectTelemetry).not.toHaveBeenCalled();
    expect(edge.recordSuccessfulDelivery).not.toHaveBeenCalled();
  });

  it('ignores an equal-timestamp replay (idempotent retry)', async () => {
    const { service, local } = setup(new Date(2_000_000));
    await service.ingest(
      'device-1',
      'unit-test-key',
      input(2_000),
    );
    expect(local.upsertSnapshot).not.toHaveBeenCalled();
  });

  it('accepts a newer snapshot', async () => {
    const { service, local, evidence } = setup(
      new Date(2_000_000),
    );
    await service.ingest(
      'device-1',
      'unit-test-key',
      input(3_000),
    );
    expect(local.upsertSnapshot).toHaveBeenCalledTimes(1);
    expect(evidence.recordDirectTelemetry).toHaveBeenCalledTimes(1);
  });

  it('accepts the first snapshot when none exists', async () => {
    const { service, local } = setup(null);
    await service.ingest(
      'device-1',
      'unit-test-key',
      input(1_000),
    );
    expect(local.upsertSnapshot).toHaveBeenCalledTimes(1);
  });
});
