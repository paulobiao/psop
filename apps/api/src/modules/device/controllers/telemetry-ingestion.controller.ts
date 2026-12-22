import { IngestStreamEvidenceDto } from '../dto/ingest-stream-evidence.dto.js';
import {
  Body,
  Controller,
  Headers,
  Ip,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { isUUID } from 'class-validator';
import { RateLimiter } from '../../../common/rate-limiter.js';
import {
  Public,
} from '../../auth/decorators/public.decorator.js';
import {
  IngestDeviceTelemetryDto,
} from '../dto/ingest-device-telemetry.dto.js';
import {
  IngestRecorderObservationsDto,
} from '../dto/ingest-recorder-observations.dto.js';
import {
  DeviceTelemetryIngestionService,
} from '../services/device-telemetry-ingestion.service.js';

// Collectors report every ~30s (2/min/device). These ceilings are far
// above legitimate cadence, including bursts and several devices behind
// one NAT/gateway IP, and only cut flood or key-guessing traffic.
const INGEST_WINDOW_MS = 60 * 1000;
const INGEST_MAX_PER_DEVICE = 120;
const INGEST_MAX_PER_IP = 600;

@Controller({
  path: 'telemetry',
  version: '1',
})
export class TelemetryIngestionController {
  private readonly limiter = new RateLimiter();

  constructor(
    private readonly ingestion:
      DeviceTelemetryIngestionService,
  ) {}

  private limit(deviceId: string, ip: string | undefined) {
    this.limiter.hitOrThrow(
      `ingest:device:${deviceId}`,
      INGEST_MAX_PER_DEVICE,
      INGEST_WINDOW_MS,
    );
    this.limiter.hitOrThrow(
      `ingest:ip:${ip ?? 'unknown'}`,
      INGEST_MAX_PER_IP,
      INGEST_WINDOW_MS,
    );
  }

  @Public()
  @Post('ingest')
  ingestTelemetry(
    @Headers('x-device-id')
    deviceId: string | undefined,
    @Headers('x-device-key')
    deviceKey: string | undefined,
    @Body()
    input: IngestDeviceTelemetryDto,
    @Ip() ip: string,
  ) {
    if (!deviceId || !isUUID(deviceId) || !deviceKey) {
      throw new UnauthorizedException(
        'Device credentials required',
      );
    }

    this.limit(deviceId, ip);
    return this.ingestion.ingest(
      deviceId,
      deviceKey,
      input,
    );
  }

  @Public()
  @Post('stream-evidence')
  ingestStreamEvidence(
    @Headers('x-device-id') observerDeviceId: string | undefined,
    @Headers('x-device-key') deviceKey: string | undefined,
    @Body() input: IngestStreamEvidenceDto,
    @Ip() ip: string,
  ) {
    if (!observerDeviceId || !isUUID(observerDeviceId) || !deviceKey) {
      throw new UnauthorizedException('Device credentials required');
    }
    this.limit(observerDeviceId, ip);
    return this.ingestion.ingestStreamEvidence(observerDeviceId, deviceKey, input);
  }

  @Public()
  @Post('recorder-observations')
  ingestRecorderObservations(
    @Headers('x-device-id')
    recorderDeviceId: string | undefined,
    @Headers('x-device-key')
    deviceKey: string | undefined,
    @Body()
    input: IngestRecorderObservationsDto,
    @Ip() ip: string,
  ) {
    if (
      !recorderDeviceId ||
      !isUUID(recorderDeviceId) ||
      !deviceKey
    ) {
      throw new UnauthorizedException(
        'Recorder credentials required',
      );
    }

    this.limit(recorderDeviceId, ip);
    return this.ingestion.ingestRecorderObservations(
      recorderDeviceId,
      deviceKey,
      input,
    );
  }

}
