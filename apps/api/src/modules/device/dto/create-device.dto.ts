import {
  IsIn,
  IsInt,
  IsIP,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateDeviceDto {
  @IsUUID()
  siteId!: string;

  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsString()
  @IsNotEmpty()
  externalId!: string;

  @IsIn([
    'CAMERA',
    'RECORDER',
    'GATEWAY',
    'ACCESS_CONTROLLER',
    'SENSOR',
    'INTERCOM',
    'NETWORK_SWITCH',
  ])
  deviceType!:
    | 'CAMERA'
    | 'RECORDER'
    | 'GATEWAY'
    | 'ACCESS_CONTROLLER'
    | 'SENSOR'
    | 'INTERCOM'
    | 'NETWORK_SWITCH';

  @IsOptional()
  @IsIn(['DIRECT', 'VIA_GATEWAY', 'INVENTORY_ONLY'])
  monitoringMode?: 'DIRECT' | 'VIA_GATEWAY' | 'INVENTORY_ONLY';

  @IsOptional()
  @IsUUID()
  gatewayDeviceId?: string | null;

  @IsOptional()
  @IsIn(['NONE', 'CLOSED_ECOSYSTEM'])
  verificationCeiling?: 'NONE' | 'CLOSED_ECOSYSTEM';

  @IsOptional()
  @IsString()
  @MaxLength(240)
  ceilingReason?: string | null;

  @IsOptional()
  @IsString()
  manufacturer?: string;

  @IsOptional()
  @IsString()
  model?: string;

  @IsOptional()
  @IsString()
  firmwareVersion?: string;

  @IsOptional()
  @IsIP()
  ipAddress?: string;

  @IsOptional()
  @IsString()
  serialNumber?: string;

  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE', 'MAINTENANCE', 'DECOMMISSIONED'])
  status?: 'ACTIVE' | 'INACTIVE' | 'MAINTENANCE' | 'DECOMMISSIONED';

  @IsOptional()
  @IsInt()
  @Min(5)
  expectedHeartbeatInterval?: number;
}
