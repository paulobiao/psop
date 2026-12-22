import type { IngestStreamEvidenceDto } from '../dto/ingest-stream-evidence.dto.js';
import { validateStreamEvidence } from '../domain/stream-evidence.js';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service.js';
import type { IngestDeviceTelemetryDto } from '../dto/ingest-device-telemetry.dto.js';
import type { IngestRecorderObservationsDto } from '../dto/ingest-recorder-observations.dto.js';
import { DeviceRepository } from '../repositories/device.repository.js';
import {
  deviceIngestionKeyPrefix,
  generateDeviceIngestionKey,
  hashDeviceIngestionKey,
  verifyDeviceIngestionKey,
} from '../security/device-ingestion-key.js';
import { DeviceConnectivityEventsService } from './device-connectivity-events.service.js';
import { DeviceEvidenceService } from './device-evidence.service.js';
import { EdgeAgentRuntimeService } from './edge-agent-runtime.service.js';
import { DeviceTelemetryService } from './device-telemetry.service.js';
import { LocalTelemetryService } from './local-telemetry.service.js';
import { RecorderObservationService } from './recorder-observation.service.js';

@Injectable()
export class DeviceTelemetryIngestionService {
  private readonly logger = new Logger(
    DeviceTelemetryIngestionService.name,
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly deviceRepository: DeviceRepository,
    private readonly localTelemetry: LocalTelemetryService,
    private readonly connectivityEvents: DeviceConnectivityEventsService,
    private readonly edgeAgentRuntime: EdgeAgentRuntimeService,
    private readonly telemetry: DeviceTelemetryService,
    private readonly recorderObservations: RecorderObservationService,
    private readonly evidence: DeviceEvidenceService,
  ) {}

  async getKeyStatus(organizationId: string, deviceId: string) {
    const device = await this.deviceRepository.findByIdWithSite(
      deviceId,
      organizationId,
    );

    if (!device) {
      throw new NotFoundException('Device not found');
    }

    if (
      !['CAMERA', 'RECORDER', 'GATEWAY'].includes(
        device.deviceType,
      ) ||
      device.monitoringMode !== 'DIRECT'
    ) {
      throw new BadRequestException(
        'Ingestion credentials are available only for directly monitored cameras, recorders and gateways',
      );
    }

    const credential = await this.prisma.deviceIngestionCredential.findUnique({
      where: {
        deviceId,
      },
      select: {
        keyPrefix: true,
        rotatedAt: true,
      },
    });

    return {
      enabled: this.localTelemetry.isEnabled(),
      configured: Boolean(credential),
      keyPrefix: credential?.keyPrefix ?? null,
      rotatedAt: credential?.rotatedAt.toISOString() ?? null,
    };
  }

  async rotateKey(organizationId: string, deviceId: string) {
    this.localTelemetry.assertEnabled();

    const device = await this.deviceRepository.findByIdWithSite(
      deviceId,
      organizationId,
    );

    if (!device) {
      throw new NotFoundException('Device not found');
    }

    if (
      !['CAMERA', 'RECORDER', 'GATEWAY'].includes(
        device.deviceType,
      ) ||
      device.monitoringMode !== 'DIRECT'
    ) {
      throw new BadRequestException(
        'Ingestion credentials are available only for directly monitored cameras, recorders and gateways',
      );
    }

    const deviceKey = generateDeviceIngestionKey();
    const rotatedAt = new Date();
    const keyPrefix = deviceIngestionKeyPrefix(deviceKey);

    await this.prisma.deviceIngestionCredential.upsert({
      where: { deviceId },
      update: {
        keyHash: hashDeviceIngestionKey(deviceKey),
        keyPrefix,
        rotatedAt,
      },
      create: {
        deviceId,
        keyHash: hashDeviceIngestionKey(deviceKey),
        keyPrefix,
        rotatedAt,
      },
    });

    return {
      enabled: this.localTelemetry.isEnabled(),
      configured: true,
      deviceId,
      externalId: device.externalId,
      deviceKey,
      keyPrefix,
      rotatedAt: rotatedAt.toISOString(),
    };
  }

  async ingest(
    deviceId: string,
    deviceKey: string,
    input: IngestDeviceTelemetryDto,
  ) {
    this.localTelemetry.assertEnabled();

    const nowSeconds = Math.floor(Date.now() / 1000);

    this.edgeAgentRuntime.validateInput(input);

    if (input.timestamp > nowSeconds + 300) {
      throw new BadRequestException(
        'Telemetry timestamp is too far in the future',
      );
    }

    const device = await this.prisma.device.findFirst({
      where: {
        id: deviceId,
        deletedAt: null,
        site: { deletedAt: null },
      },
      include: {
        site: true,
        ingestionCredential: true,
      },
    });

    if (
      !device ||
      !['CAMERA', 'RECORDER', 'GATEWAY'].includes(
        device.deviceType,
      ) ||
      device.monitoringMode !== 'DIRECT' ||
      device.status !== 'ACTIVE' ||
      !device.ingestionCredential ||
      !verifyDeviceIngestionKey(deviceKey, device.ingestionCredential.keyHash)
    ) {
      throw new UnauthorizedException('Invalid device credentials');
    }

    // Anti-replay, mirroring recorder observations: a snapshot at or
    // before the current observedAt must not regress device state. The
    // payload is ignored idempotently (a gateway retrying its pending
    // queue gets the current state back, not an error loop), and no
    // evidence/delivery record is written for the stale copy; the
    // original record is already in the ledger under its sourceEventKey.
    const currentSnapshot =
      await this.prisma.deviceTelemetrySnapshot.findUnique({
        where: { deviceId: device.id },
        select: { observedAt: true },
      });

    if (
      currentSnapshot &&
      input.timestamp * 1000 <=
        currentSnapshot.observedAt.getTime()
    ) {
      this.logger.warn(
        `Ignored stale telemetry replay for device ${device.id}: ` +
          `timestamp ${input.timestamp} <= current observedAt ` +
          `${currentSnapshot.observedAt.toISOString()}`,
      );
      return this.telemetry.findByDeviceId(
        device.id,
        device.site.organizationId,
      );
    }

    await this.localTelemetry.upsertSnapshot(device.id, input);

    await this.evidence.recordDirectTelemetry(device, input);

    await this.edgeAgentRuntime.recordSuccessfulDelivery(
      device.id,
      input,
    );

    await this.connectivityEvents.evaluateFleet(device.site.organizationId);

    return this.telemetry.findByDeviceId(device.id, device.site.organizationId);
  }

  async ingestStreamEvidence(
    observerDeviceId: string,
    deviceKey: string,
    input: IngestStreamEvidenceDto,
  ) {
    this.localTelemetry.assertEnabled();
    const observer = await this.prisma.device.findFirst({
      where: {
        id: observerDeviceId,
        deletedAt: null,
        site: { deletedAt: null },
      },
      include: { site: true, ingestionCredential: true },
    });
    if (
      !observer ||
      !['CAMERA', 'RECORDER', 'GATEWAY'].includes(observer.deviceType) ||
      observer.monitoringMode !== 'DIRECT' ||
      observer.status !== 'ACTIVE' ||
      !observer.ingestionCredential ||
      !verifyDeviceIngestionKey(deviceKey, observer.ingestionCredential.keyHash)
    ) {
      throw new UnauthorizedException('Invalid device credentials');
    }
    const value = validateStreamEvidence(input);
    const expectedSource =
      observer.deviceType === 'RECORDER'
        ? 'ADAPTER'
        : observer.deviceType === 'GATEWAY'
          ? 'GATEWAY'
          : 'DEVICE';
    if (value.source !== expectedSource) {
      throw new BadRequestException(
        'Stream source does not match authenticated observer',
      );
    }
    // Same-site membership also scopes the target to the authenticated tenant.
    // Recorders/gateways may attest only for their explicitly assigned cameras.
    const target = await this.prisma.device.findFirst({
      where: {
        id: value.deviceId,
        siteId: observer.siteId,
        deletedAt: null,
        site: { deletedAt: null, organizationId: observer.site.organizationId },
        status: 'ACTIVE',
        deviceType: 'CAMERA',
        ...(observer.deviceType === 'CAMERA'
          ? { AND: { id: observer.id }, monitoringMode: 'DIRECT' }
          : { gatewayDeviceId: observer.id, monitoringMode: 'VIA_GATEWAY' }),
      },
    });
    if (!target || target.id !== value.deviceId) {
      throw new BadRequestException(
        'Stream target is not authorized for this observer',
      );
    }
    // The recorder's own last channel report must place this camera on the
    // attested channel; a channel number is never used as a device identity.
    if (value.endpoint?.access === 'NVR_MEDIATED') {
      const channel = await this.prisma.recorderObservationSnapshot.findFirst({
        where: {
          deviceId: target.id,
          recorderDeviceId: observer.id,
          channelNumber: value.endpoint.channelNumber,
        },
      });
      if (!channel) {
        throw new BadRequestException(
          'Stream channel does not match the recorder assignment',
        );
      }
    }
    const stored = await this.evidence.recordStreamEvidence(observer.id, value);
    return { accepted: stored.count };
  }

  async ingestRecorderObservations(
    recorderDeviceId: string,
    deviceKey: string,
    input: IngestRecorderObservationsDto,
  ) {
    this.localTelemetry.assertEnabled();

    const nowSeconds = Math.floor(Date.now() / 1000);

    if (input.timestamp > nowSeconds + 300) {
      throw new BadRequestException(
        'Telemetry timestamp is too far in the future',
      );
    }

    const recorder =
      await this.prisma.device.findFirst({
        where: {
          id: recorderDeviceId,
          deletedAt: null,
          site: {
            deletedAt: null,
          },
        },
        include: {
          site: true,
          ingestionCredential: true,
        },
      });

    if (
      !recorder ||
      recorder.deviceType !== 'RECORDER' ||
      recorder.monitoringMode !== 'DIRECT' ||
      recorder.status !== 'ACTIVE' ||
      !recorder.ingestionCredential ||
      !verifyDeviceIngestionKey(
        deviceKey,
        recorder.ingestionCredential.keyHash,
      )
    ) {
      throw new UnauthorizedException(
        'Invalid recorder credentials',
      );
    }

    const stored =
      await this.recorderObservations.upsertBatch(
        recorder,
        input.timestamp,
        input.observations,
      );

    await this.evidence.recordRecorderObservations(
      recorder.id,
      input.timestamp,
      input.observations,
    );

    await this.connectivityEvents.evaluateFleet(
      recorder.site.organizationId,
    );

    const observations =
      await Promise.all(
        input.observations.map(
          (observation) =>
            this.telemetry.findByDeviceId(
              observation.deviceId,
              recorder.site.organizationId,
            ),
        ),
      );

    return {
      recorderDeviceId: recorder.id,
      ...stored,
      observations,
    };
  }

}
