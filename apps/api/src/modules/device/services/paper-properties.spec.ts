/**
 * Randomized property checks for the three properties stated in the PSOP
 * paper (Sec. III, P1-P3), run against the real services. Seeded, so every
 * failure is reproducible; no extra dependency (fast-check is not installed).
 */
import { ConfigService } from '@nestjs/config';
import { DeviceEvidenceService } from './device-evidence.service.js';
import { DeviceHealthService } from './device-health.service.js';

const CASES = 3000;

function rng(seed: number) {
  // mulberry32
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(r: () => number, xs: readonly T[]) =>
  xs[Math.floor(r() * xs.length)];

const RESULTS = [
  'SUCCEEDED',
  'FAILED',
  'UNSUPPORTED',
  'NOT_OBSERVED',
  'UNKNOWN',
] as const;
const E5 = 'E5_RTSP_SESSION_NEGOTIATED';
const E6 = 'E6_FRAMES_RECEIVED';
const T0 = Date.UTC(2026, 11, 1);

type Row = {
  observerDeviceId: string;
  source: string;
  confidence: string;
  observedAt: Date;
  createdAt: Date;
  expiresAt: Date;
  payload: Record<string, unknown>;
};

/** One attempt's rows as the ledger may hold them (partial delivery allowed). */
function attempt(r: () => number): Row[] {
  const access = pick(r, ['NVR_MEDIATED', 'DIRECT'] as const);
  const levels = [E5, E6].filter(() => r() < 0.8);
  return levels
    .map((level, i) => {
      const observedAt = T0 + i * 5000 + Math.floor(r() * 1000);
      const result = pick(r, RESULTS);
      return {
        observerDeviceId: 'recorder-1',
        source: 'ADAPTER',
        confidence: 'OBSERVED',
        observedAt: new Date(observedAt),
        createdAt: new Date(observedAt + 500),
        // expiry is per row: retransmission or clock skew can make them differ
        expiresAt: new Date(observedAt + Math.floor(r() * 120_000)),
        payload: {
          level,
          result,
          reason: result === 'FAILED' ? 'TIMEOUT' : 'NONE',
          attemptId: 'a-1',
          endpoint: {
            access,
            discoveryMethod: 'MANUAL_OPERATOR_INPUT',
            channelNumber: 1,
          },
          ...(level === E6 && result === 'SUCCEEDED'
            ? {
                media: {
                  measurement: 'RTP_VIDEO_PACKETS',
                  count: 100,
                  windowMs: 5000,
                },
              }
            : {}),
        },
      };
    })
    .sort((a, b) => b.observedAt.getTime() - a.observedAt.getTime());
}

function evidenceService(rows: Row[]) {
  const prisma = {
    evidenceRecord: {
      findFirst: jest.fn().mockResolvedValue(rows[0] ?? null),
      findMany: jest.fn().mockResolvedValue(rows),
    },
    device: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  const devices = {
    findByIdWithSite: jest.fn().mockResolvedValue({ id: 'cam', siteId: 's' }),
  };
  return new DeviceEvidenceService(prisma as never, devices as never);
}

async function sigma(rows: Row[], now: number) {
  const spy = jest.spyOn(Date, 'now').mockReturnValue(now);
  try {
    return (await evidenceService(rows).latestStreamMeasurement('cam', 'org'))
      .state;
  } finally {
    spy.mockRestore();
  }
}

const health = new DeviceHealthService(
  new ConfigService({ TELEMETRY_OFFLINE_MULTIPLIER: '2' }),
);

function linkInput(r: () => number, mediated: boolean) {
  return {
    hasTelemetry: true,
    timestampSeconds: 1000,
    expectedHeartbeatIntervalSeconds: pick(r, [10, 30, 60, 300]),
    reportedStatus: pick(r, ['online', 'offline', 'degraded', null]),
    reportedOfflineIsAuthoritative: mediated && r() < 0.5,
    staleTelemetryIsUnknown: mediated,
    isRecorderObserved: mediated,
    temperatureC: r() < 0.5 ? null : Math.floor(r() * 100),
    storageUsedPct: r() < 0.5 ? null : Math.floor(r() * 100),
  };
}

describe('Paper properties P1-P3 (randomized, seeded)', () => {
  it('P1: SUCCEEDED only with fresh, received, successful E5 and E6 of the same attempt', async () => {
    const r = rng(1);
    const violations: unknown[] = [];
    for (let i = 0; i < CASES; i++) {
      const rows = attempt(r);
      const now = T0 + Math.floor(r() * 130_000);
      if ((await sigma(rows, now)) !== 'SUCCEEDED') continue;
      const ok = (level: string) =>
        rows.some(
          (x) =>
            x.payload.level === level &&
            x.payload.result === 'SUCCEEDED' &&
            x.expiresAt.getTime() >= now,
        );
      if (!ok(E5) || !ok(E6))
        violations.push({
          case: i,
          now,
          rows: rows.map((x) => ({ ...x.payload, expiresAt: x.expiresAt })),
        });
    }
    expect(violations.slice(0, 3)).toEqual([]);
  });

  it('P2a: without new observations, stream state only ever moves into EXPIRED', async () => {
    const r = rng(2);
    for (let i = 0; i < CASES / 10; i++) {
      const rows = attempt(r);
      let prev: string | null = null;
      for (let now = T0; now <= T0 + 130_000; now += 5_000) {
        const s = await sigma(rows, now);
        if (prev !== null && s !== prev)
          expect([prev, s]).toEqual([prev, 'EXPIRED']);
        prev = s;
      }
    }
  });

  it('P2b: as evidence ages, a mediated device link only ever moves to UNKNOWN', () => {
    const r = rng(3);
    for (let i = 0; i < CASES; i++) {
      const input = linkInput(r, true);
      let prev: string | null = null;
      for (let age = 0; age <= 1000; age += 7) {
        const s = health.evaluate({ ...input, nowSeconds: 1000 + age })
          .connectivity.linkState;
        if (prev !== null && s !== prev)
          expect([prev, s]).toEqual([prev, 'UNKNOWN']);
        prev = s;
      }
    }
  });

  it('P3: silence of the observer of a mediated device never yields OFFLINE', () => {
    const r = rng(4);
    for (let i = 0; i < CASES; i++) {
      const input = linkInput(r, true);
      const stale =
        1000 +
        input.expectedHeartbeatIntervalSeconds * 2 +
        1 +
        Math.floor(r() * 5000);
      expect(
        health.evaluate({ ...input, nowSeconds: stale }).connectivity.linkState,
      ).toBe('UNKNOWN');
    }
  });

  it('P3 scope (documented limitation): a direct device becomes OFFLINE on silence', () => {
    const r = rng(5);
    for (let i = 0; i < CASES; i++) {
      const input = linkInput(r, false);
      const stale =
        1000 +
        input.expectedHeartbeatIntervalSeconds * 2 +
        1 +
        Math.floor(r() * 5000);
      expect(
        health.evaluate({ ...input, nowSeconds: stale }).connectivity.linkState,
      ).toBe('OFFLINE');
    }
  });
});
