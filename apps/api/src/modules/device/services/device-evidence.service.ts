import type { IngestStreamEvidenceDto } from '../dto/ingest-stream-evidence.dto.js';
import {
  STREAM_LEDGER_LEVEL,
  validateStreamEvidence,
} from '../domain/stream-evidence.js';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../../../generated/prisma/client.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { IngestDeviceTelemetryDto } from '../dto/ingest-device-telemetry.dto.js';
import type { RecorderObservedDeviceDto } from '../dto/ingest-recorder-observations.dto.js';
import { DeviceRepository } from '../repositories/device.repository.js';
import {
  collectedIdentityHash,
  hasCollectedIdentity,
  normalizeCollectedIdentity,
  serialDiverges,
  type CollectedIdentity,
} from '../domain/collected-identity.js';

type StreamPayload = Pick<
  IngestStreamEvidenceDto,
  'level' | 'result' | 'reason' | 'attemptId' | 'endpoint' | 'media'
>;
const NVR_ATTEMPT_LEVELS = [
  'E5_RTSP_SESSION_NEGOTIATED',
  'E6_FRAMES_RECEIVED',
];
const STREAM_ORDER: string[] = [
  'E4_STREAM_URI_OBTAINED',
  'E5_RTSP_SESSION_NEGOTIATED',
  'E6_FRAMES_RECEIVED',
];

const EVIDENCE_TTL_MS = 2 * 60 * 1000;

@Injectable()
export class DeviceEvidenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly devices: DeviceRepository,
  ) {}

  recordStreamEvidence(
    observerDeviceId: string,
    input: IngestStreamEvidenceDto,
  ) {
    const value = validateStreamEvidence(input);
    return this.prisma.evidenceRecord.createMany({
      data: [
        {
          deviceId: value.deviceId,
          observerDeviceId,
          kind: 'OBSERVATION',
          source: value.source,
          confidence: 'OBSERVED',
          // An unsuccessful attempt is never evidence that the level was attained.
          level:
            value.result === 'SUCCEEDED'
              ? STREAM_LEDGER_LEVEL[value.level]
              : 'E0_UNKNOWN',
          subject: 'video.stream',
          observedAt: new Date(value.observedAt),
          expiresAt: new Date(value.expiresAt),
          sourceEventKey: `stream:${observerDeviceId}:${value.probeId}:${value.deviceId}:${value.level}:${value.sourceEventKey}`,
          payload: this.json(value),
        },
      ],
      skipDuplicates: true,
    });
  }

  async recordDirectTelemetry(
    device: {
      id: string;
      deviceType: string;
      // Declared inventory serial, used only to flag divergence against the
      // collected one. The ingestion caller passes the full device row.
      serialNumber?: string | null;
    },
    input: IngestDeviceTelemetryDto,
  ) {
    const observedAt = new Date(input.timestamp * 1000);
    const expiresAt = new Date(
      observedAt.getTime() + EVIDENCE_TTL_MS,
    );
    const unconfirmed = ['unreachable', 'identity_unverified', 'identity_mismatch']
      .includes(input.status?.trim().toLowerCase() ?? '');
    const source = this.directSource(device.deviceType);
    const records: Prisma.EvidenceRecordCreateManyInput[] = [{
        deviceId: device.id,
        kind: 'OBSERVATION',
        source,
        confidence: 'OBSERVED',
        // An unidentified responder does not establish device reachability.
        level: unconfirmed ? 'E0_UNKNOWN' : 'E1_ENDPOINT_REACHABLE',
        subject: 'device.telemetry',
        observedAt,
        expiresAt,
        sourceEventKey: `device:${device.id}:telemetry:${input.timestamp}`,
        payload: this.json({
          status: input.status ?? null,
          temperatureC: input.temperatureC ?? null,
          bitrateKbps: input.bitrateKbps ?? null,
          storageUsedPct: input.storageUsedPct ?? null,
          uptimeSeconds: input.uptimeSeconds ?? null,
          model: input.model ?? null,
          firmware: input.firmware ?? null,
          collectionState: input.collectionState ?? null,
          collectionIssues: input.collectionIssues ?? null,
          capabilities: input.capabilities ?? null,
          // The current inventory belongs in the snapshot. Avoid duplicating
          // the complete channel list in every immutable heartbeat.
          details: input.details
            ? Object.fromEntries(Object.entries(input.details)
                .filter(([key]) => key !== 'recorderInventory'))
            : null,
          // Collected manufacturer/serial/MAC are not duplicated into every
          // heartbeat payload; they live in the snapshot and in the
          // change-only E2 identity evidence below.
        }),
      }];

    // An unidentified/unreachable responder establishes neither reachability
    // (E1 above) nor identity (E2): do not credit identity it claims.
    if (!unconfirmed) {
      const identity = this.identityRecord({
        deviceId: device.id,
        observerDeviceId: null,
        source,
        observedAt,
        identity: normalizeCollectedIdentity(input),
        declaredSerialNumber: device.serialNumber ?? null,
        keyPrefix: `device:${device.id}:identity`,
      });
      if (identity) {
        records.push(identity);
      }
    }

    return this.prisma.evidenceRecord.createMany({
      data: records,
      skipDuplicates: true,
    });
  }

  /**
   * E2_IDENTITY_OBSERVED for one collected identity set, or null when
   * nothing was collected. The sourceEventKey carries a hash of the whole
   * set (identity + divergence + declared serial), so re-reporting the
   * same identity every heartbeat dedupes via skipDuplicates and only a
   * changed set appends a ledger entry. Identity does not expire on the
   * heartbeat TTL: expiresAt stays null (the snapshot holds the current
   * set; a TTL would strand an unchanged identity as expired evidence
   * that the hash dedupe could never re-emit).
   *
   * Divergence only signals: the declared `Device` row is never
   * overwritten and telemetry is never blocked. An inferred manufacturer
   * keeps its INFERRED_FROM_MODEL label in the payload; confidence stays
   * OBSERVED for the collected set as a whole and the manufacturer is
   * never promoted to fact. Serial/MAC appear only in this payload,
   * inside the organization, and are never logged.
   */
  private identityRecord(args: {
    deviceId: string;
    observerDeviceId: string | null;
    source: 'DEVICE' | 'ADAPTER' | 'GATEWAY' | 'RECORDER';
    observedAt: Date;
    identity: CollectedIdentity;
    declaredSerialNumber: string | null;
    keyPrefix: string;
  }): Prisma.EvidenceRecordCreateManyInput | null {
    if (!hasCollectedIdentity(args.identity)) {
      return null;
    }
    const divergence = serialDiverges(
      args.identity.serialNumber,
      args.declaredSerialNumber,
    );
    const hash = collectedIdentityHash(
      args.identity,
      divergence,
      args.declaredSerialNumber,
    );
    return {
      deviceId: args.deviceId,
      observerDeviceId: args.observerDeviceId,
      kind: 'OBSERVATION',
      source: args.source,
      confidence: 'OBSERVED',
      level: 'E2_IDENTITY_OBSERVED',
      subject: 'device.identity',
      observedAt: args.observedAt,
      expiresAt: null,
      sourceEventKey: `${args.keyPrefix}:${hash}`,
      payload: this.json({
        manufacturer: args.identity.manufacturer,
        manufacturerSource: args.identity.manufacturerSource,
        serialNumber: args.identity.serialNumber,
        macAddress: args.identity.macAddress,
        model: args.identity.model,
        firmware: args.identity.firmware,
        serialDivergence: divergence,
        ...(divergence
          ? { declaredSerialNumber: args.declaredSerialNumber }
          : {}),
      }),
    };
  }

  private directSource(deviceType: string): 'DEVICE' | 'ADAPTER' | 'GATEWAY' {
    if (deviceType === 'RECORDER') {
      return 'ADAPTER';
    }
    if (deviceType === 'GATEWAY') {
      return 'GATEWAY';
    }
    return 'DEVICE';
  }

  async recordRecorderObservations(
    recorderDeviceId: string,
    timestamp: number,
    observations: RecorderObservedDeviceDto[],
  ) {
    const observedAt = new Date(timestamp * 1000);
    const expiresAt = new Date(observedAt.getTime() + EVIDENCE_TTL_MS);

    const identities = observations.map((observation) =>
      normalizeCollectedIdentity(observation),
    );

    // Declared serials are needed only to flag divergence, and only for
    // observations that actually collected a serial. Scoped to children of
    // the authenticated recorder, matching the upsert guard.
    const serialDeviceIds = observations
      .filter((_, index) => identities[index].serialNumber !== null)
      .map((observation) => observation.deviceId);
    const declaredByDeviceId = new Map<string, string | null>();
    if (serialDeviceIds.length > 0) {
      const declared = await this.prisma.device.findMany({
        where: {
          id: { in: serialDeviceIds },
          gatewayDeviceId: recorderDeviceId,
        },
        select: { id: true, serialNumber: true },
      });
      for (const row of declared) {
        declaredByDeviceId.set(row.id, row.serialNumber);
      }
    }

    const records: Prisma.EvidenceRecordCreateManyInput[] =
      observations.map((observation) => {
        // Identity fields are not duplicated into every heartbeat payload;
        // they live in the snapshot and the change-only E2 evidence below.
        const {
          manufacturer: _manufacturer,
          manufacturerSource: _manufacturerSource,
          serialNumber: _serialNumber,
          macAddress: _macAddress,
          ...channelPayload
        } = observation;
        return {
          deviceId: observation.deviceId,
          observerDeviceId: recorderDeviceId,
          kind: 'OBSERVATION' as const,
          source: 'RECORDER' as const,
          // A recorder report alone cannot verify playback or profile discovery.
          confidence: 'OBSERVED' as const,
          level: 'E0_UNKNOWN' as const,
          subject: 'recorder.channel',
          observedAt,
          expiresAt,
          sourceEventKey: `recorder:${recorderDeviceId}:${observation.deviceId}:${timestamp}`,
          payload: this.json(channelPayload),
        };
      });

    observations.forEach((observation, index) => {
      const identity = this.identityRecord({
        deviceId: observation.deviceId,
        observerDeviceId: recorderDeviceId,
        source: 'RECORDER',
        observedAt,
        identity: identities[index],
        declaredSerialNumber:
          declaredByDeviceId.get(observation.deviceId) ?? null,
        keyPrefix:
          `recorder:${recorderDeviceId}:${observation.deviceId}:identity`,
      });
      if (identity) {
        records.push(identity);
      }
    });

    return this.prisma.evidenceRecord.createMany({
      data: records,
      skipDuplicates: true,
    });
  }

  async findByDeviceId(
    deviceId: string,
    organizationId: string,
    limit: number,
  ) {
    const device = await this.devices.findByIdWithSite(
      deviceId,
      organizationId,
    );

    if (!device) {
      throw new NotFoundException('Device not found');
    }

    const records = await this.prisma.evidenceRecord.findMany({
      where: { deviceId },
      orderBy: [{ observedAt: 'desc' }, { createdAt: 'desc' }],
      take: limit,
    });

    const now = Date.now();
    return {
      deviceId,
      generatedAt: new Date(now).toISOString(),
      count: records.length,
      evidence: records.map((record) => ({
        ...record,
        // Retain the original ledger entry for audit while qualifying legacy claims.
        ...(record.level === 'E7_RECORDING_PROVEN' &&
        ['recorder.storage', 'recording.channel'].includes(record.subject)
          ? { level: 'E0_UNKNOWN' as const, legacyLevel: record.level,
              qualification: 'NO_CHANNEL_PLAYBACK_PROOF' }
          : {}),
        freshness:
          record.expiresAt === null
            ? 'UNKNOWN'
            : record.expiresAt.getTime() >= now
              ? 'FRESH'
              : 'STALE',
      })),
    };
  }

  /**
   * Latest stream probe attempt for a device, read-only. States keep
   * "never measured", "expired" and "measurement failed" distinct; none of
   * them is connectivity status and none is recording proof.
   */
  async latestStreamMeasurement(deviceId: string, organizationId: string) {
    const device = await this.devices.findByIdWithSite(
      deviceId,
      organizationId,
    );
    if (!device) {
      throw new NotFoundException('Device not found');
    }
    const now = Date.now();
    const generatedAt = new Date(now).toISOString();
    const order = [
      { observedAt: 'desc' as const },
      { createdAt: 'desc' as const },
    ];
    const latest = await this.prisma.evidenceRecord.findFirst({
      where: { deviceId, subject: 'video.stream' },
      orderBy: order,
    });
    if (!latest) {
      return {
        deviceId,
        generatedAt,
        state: 'NO_MEASUREMENT',
        measurement: null,
      };
    }
    const attemptId = (latest.payload as unknown as StreamPayload).attemptId;
    const records = attemptId
      ? await this.prisma.evidenceRecord.findMany({
          where: {
            deviceId,
            subject: 'video.stream',
            observerDeviceId: latest.observerDeviceId,
            payload: { path: ['attemptId'], equals: attemptId },
          },
          orderBy: order,
          take: 3,
        })
      : [latest];
    const rows = records.map(
      (record) => record.payload as unknown as StreamPayload,
    );
    const stage = (level: string) => {
      const row = rows.find((item) => item.level === level);
      return row ? { result: row.result, reason: row.reason } : null;
    };
    // The attempt's outcome is its first stage that did not succeed.
    const outcome =
      rows
        .slice()
        .sort(
          (a, b) =>
            STREAM_ORDER.indexOf(a.level) - STREAM_ORDER.indexOf(b.level),
        )
        .find(
          (row) => row.result !== 'SUCCEEDED' && row.result !== 'NOT_OBSERVED',
        ) ?? rows[0];
    const media = rows.find((row) => row.media)?.media ?? null;
    const endpoint = rows.find((row) => row.endpoint)?.endpoint;
    // The attempt is only as fresh as its oldest stage (paper P1).
    const expiresAt = Math.min(
      ...records.map((record) => record.expiresAt?.getTime() ?? 0),
    );
    const observer = latest.observerDeviceId
      ? await this.prisma.device.findFirst({
          where: { id: latest.observerDeviceId, siteId: device.siteId },
          select: { id: true, name: true, deviceType: true },
        })
      : null;
    // An NVR-mediated run always emits E5 and E6, a direct run E4-E6; if one
    // has not reached the ledger (partial delivery), the attempt must not read
    // as a success.
    const required =
      endpoint?.access === 'NVR_MEDIATED' ? NVR_ATTEMPT_LEVELS : STREAM_ORDER;
    const complete = required.every((level) =>
      rows.some((row) => row.level === level),
    );
    // Success needs every stage to have succeeded, not merely none to have failed.
    const succeeded = required.every((level) =>
      rows.some((row) => row.level === level && row.result === 'SUCCEEDED'),
    );
    return {
      deviceId,
      generatedAt,
      state:
        expiresAt < now
          ? 'EXPIRED'
          : !complete
            ? 'INCOMPLETE'
            : succeeded
              ? 'SUCCEEDED'
              : 'FAILED',
      measurement: {
        attemptId: attemptId ?? null,
        complete,
        observedAt: latest.observedAt.toISOString(),
        expiresAt: new Date(expiresAt).toISOString(),
        freshness: expiresAt >= now ? 'FRESH' : 'STALE',
        source: latest.source,
        confidence: latest.confidence,
        observer,
        access: endpoint?.access ?? null,
        uriSource: endpoint?.discoveryMethod ?? null,
        channelNumber: endpoint?.channelNumber ?? null,
        result: outcome.result,
        reason: outcome.reason,
        negotiation: stage('E5_RTSP_SESSION_NEGOTIATED'),
        media: { ...stage('E6_FRAMES_RECEIVED'), proof: media },
        // RTP packets are not decoded frames; no recording is implied.
        decodedFrames:
          media?.measurement === 'DECODED_VIDEO_FRAMES'
            ? 'MEASURED'
            : 'NOT_MEASURED',
      },
    };
  }

  private json(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
