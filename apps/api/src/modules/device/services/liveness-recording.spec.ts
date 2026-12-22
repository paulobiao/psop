import { ConfigService } from '@nestjs/config';
import { DeviceHealthService } from './device-health.service';
import { DeviceEvidenceService } from './device-evidence.service';

const health = new DeviceHealthService({
  get: () => undefined,
} as unknown as ConfigService);
const base = {
  hasTelemetry: true,
  timestampSeconds: 1_000,
  expectedHeartbeatIntervalSeconds: 60,
  reportedStatus: 'online',
  temperatureC: null,
  storageUsedPct: null,
  nowSeconds: 1_030,
};
const codes = (r: { connectivity: { reasons: { code: string }[] } }) =>
  r.connectivity.reasons.map((x) => x.code);

describe('collector liveness', () => {
  it('live collector reporting unreachable -> OFFLINE now, not after the heartbeat window', () => {
    const r = health.evaluate({
      ...base,
      reportedStatus: 'unreachable',
      collectorReportsUnreachable: true,
    });
    expect(r.connectivity.linkState).toBe('OFFLINE');
    expect(codes(r)).toEqual(['RECORDER_UNREACHABLE']);
  });

  it('silent collector -> UNKNOWN (collector stopped), not OFFLINE', () => {
    const r = health.evaluate({
      ...base,
      nowSeconds: 1_200,
      collectorReportsUnreachable: true,
    });
    expect(r.connectivity.linkState).toBe('UNKNOWN');
    expect(codes(r)).toEqual(['COLLECTOR_SILENT']);
  });

  it('collectors without the contract keep the old rule (silence -> OFFLINE)', () => {
    const r = health.evaluate({ ...base, nowSeconds: 1_200 });
    expect(r.connectivity.linkState).toBe('OFFLINE');
    expect(codes(r)).toEqual(['HEARTBEAT_OVERDUE']);
  });

  it('a recorder-observed channel that stopped recording degrades health', () => {
    const r = health.evaluate({
      ...base,
      isRecorderObserved: true,
      capabilities: {
        storage: { supported: false, present: false, state: 'NOT_APPLICABLE' },
        recording: { state: 'ABNORMAL' },
      },
    });
    expect(r.connectivity.linkState).toBe('ONLINE');
    expect(r.health.state).toBe('DEGRADED');
    expect(r.health.reasons.map((x) => x.code)).toEqual(['RECORDING_ABNORMAL']);
  });
});

it('keeps disk and channel reports without certifying playback', async () => {
  const createMany = jest.fn().mockResolvedValue({ count: 1 });
  const service = new DeviceEvidenceService(
    { evidenceRecord: { createMany } } as never,
    {} as never,
  );
  for (const [timestamp, diskFreeRaw] of [[100, 500], [101, 470], [102, 470]]) {
    await service.recordDirectTelemetry(
      { id: 'r', deviceType: 'RECORDER' },
      { timestamp, status: 'online', details: { diskFreeRaw } } as never,
    );
  }
  await service.recordRecorderObservations('r', 102, [
    { deviceId: 'c', recordingStatus: 'AVAILABLE' } as never,
  ]);
  const rows = createMany.mock.calls.flatMap(([batch]) => batch.data);
  expect(rows).toHaveLength(4);
  expect(rows.some((row) => row.level === 'E7_RECORDING_PROVEN')).toBe(false);
  expect(rows[3]).toMatchObject({
    subject: 'recorder.channel',
    payload: { recordingStatus: 'AVAILABLE' },
    confidence: 'OBSERVED',
  });
});

it.each(['IDENTITY_UNVERIFIED', 'IDENTITY_MISMATCH'])(
  'keeps %s distinct from online and offline',
  (code) => {
    const result = health.evaluate({ ...base, reportedStatus: code.toLowerCase() });
    expect(result.connectivity.linkState).toBe('UNKNOWN');
    expect(result.connectivity.state).toBe('UNKNOWN');
    expect(codes(result)).toEqual([code]);
  },
);
