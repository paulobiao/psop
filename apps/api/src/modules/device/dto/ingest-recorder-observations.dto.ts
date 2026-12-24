import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  MAC_ADDRESS_PATTERN,
  MANUFACTURER_MAX_LENGTH,
  MANUFACTURER_SOURCES,
  SERIAL_NUMBER_MAX_LENGTH,
  SERIAL_NUMBER_PATTERN,
  normalizeMacInput,
  trimIdentityInput,
  type ManufacturerSource,
} from '../domain/collected-identity.js';

export class RecorderObservedDeviceDto {
  @IsUUID()
  deviceId!: string;

  @IsIn([
    'online',
    'offline',
    'warning',
    'unknown',
  ])
  status!:
    | 'online'
    | 'offline'
    | 'warning'
    | 'unknown';

  @IsOptional()
  @IsString()
  @MaxLength(160)
  channelId?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  channelNumber?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  poePort?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  poePowerW?: number;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  recordingStatus?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  protocol?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  bitrateKbps?: number;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  resolution?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  frameRate?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  model?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  firmware?: string;

  // Collected identity for this channel, as reported by the recorder (or
  // enriched from the camera itself). Same rules as direct telemetry:
  // absent preserves the previously collected fact, an inferred
  // manufacturer stays labelled, serial/MAC never leave the organization
  // and are never logged.
  @IsOptional()
  @Transform(({ value }) => trimIdentityInput(value))
  @IsString()
  @MaxLength(MANUFACTURER_MAX_LENGTH)
  manufacturer?: string;

  @IsOptional()
  @Transform(({ value }) => trimIdentityInput(value))
  @IsIn(MANUFACTURER_SOURCES)
  manufacturerSource?: ManufacturerSource;

  @IsOptional()
  @Transform(({ value }) => trimIdentityInput(value))
  @IsString()
  @MaxLength(SERIAL_NUMBER_MAX_LENGTH)
  @Matches(SERIAL_NUMBER_PATTERN)
  serialNumber?: string;

  @IsOptional()
  @Transform(({ value }) => normalizeMacInput(value))
  @IsString()
  @Matches(MAC_ADDRESS_PATTERN)
  macAddress?: string;
}

export class IngestRecorderObservationsDto {
  @IsInt()
  @Min(0)
  timestamp!: number;

  @ValidateNested({ each: true })
  @Type(() => RecorderObservedDeviceDto)
  @ArrayMinSize(1)
  @ArrayMaxSize(128)
  observations!: RecorderObservedDeviceDto[];
}
