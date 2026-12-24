import {
  registerDecorator,
  type ValidationOptions,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';
import {
  MAC_ADDRESS_PATTERN,
  MANUFACTURER_MAX_LENGTH,
  MANUFACTURER_SOURCES,
  SERIAL_NUMBER_MAX_LENGTH,
  SERIAL_NUMBER_PATTERN,
} from '../domain/collected-identity.js';

/**
 * Shape validation for `details.recorderInventory` (schema
 * `psop.recorder.v1`) inside the otherwise free-form telemetry `details`
 * object. Only this key is validated; every other `details` key keeps its
 * existing free-form behaviour.
 *
 * The gateway projection emits `null` for "source did not deliver this"
 * (whole `channels`/`disks` lists and individual fields), so null is
 * accepted wherever a field is optional. Unknown keys are tolerated for
 * forward compatibility; known keys must be correctly typed and bounded.
 * A malformed inventory is rejected with 400 instead of being persisted
 * into the snapshot as trusted collected identity.
 */

const MAX_CHANNELS = 128;
const MAX_DISKS = 32;
const MAX_INDEX = 65_535;
const TEXT_MAX_LENGTH = 120;
const SHORT_TEXT_MAX_LENGTH = 64;

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' && value !== null && !Array.isArray(value)
  );
}

/** Optional field: absent/null is fine, otherwise the check must pass. */
function optional(
  value: unknown,
  check: (value: unknown) => boolean,
): boolean {
  return value === undefined || value === null || check(value);
}

function isBoundedText(maxLength: number) {
  return (value: unknown): boolean =>
    typeof value === 'string' && value.length <= maxLength;
}

function isSerialNumber(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    value.length <= SERIAL_NUMBER_MAX_LENGTH &&
    SERIAL_NUMBER_PATTERN.test(value)
  );
}

function isMacAddress(value: unknown): boolean {
  return typeof value === 'string' && MAC_ADDRESS_PATTERN.test(value);
}

function isManufacturerSource(value: unknown): boolean {
  return (MANUFACTURER_SOURCES as readonly unknown[]).includes(value);
}

function isIndex(min: number) {
  return (value: unknown): boolean =>
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= min &&
    value <= MAX_INDEX;
}

function isNonNegativeNumber(value: unknown): boolean {
  return (
    typeof value === 'number' && Number.isFinite(value) && value >= 0
  );
}

function isValidChannel(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return (
    optional(value.serialNumber, isSerialNumber) &&
    optional(value.macAddress, isMacAddress) &&
    optional(value.manufacturer, isBoundedText(MANUFACTURER_MAX_LENGTH)) &&
    optional(value.manufacturerSource, isManufacturerSource) &&
    optional(value.model, isBoundedText(TEXT_MAX_LENGTH)) &&
    optional(value.firmware, isBoundedText(TEXT_MAX_LENGTH)) &&
    optional(value.channelNumber, isIndex(1)) &&
    optional(value.poeIndex, isIndex(1)) &&
    optional(value.online, (v) => typeof v === 'boolean') &&
    optional(
      value.recordingAvailability,
      isBoundedText(SHORT_TEXT_MAX_LENGTH),
    )
  );
}

function isValidDisk(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return (
    optional(value.serialNumber, isSerialNumber) &&
    optional(value.macAddress, isMacAddress) &&
    optional(value.manufacturer, isBoundedText(MANUFACTURER_MAX_LENGTH)) &&
    optional(value.manufacturerSource, isManufacturerSource) &&
    optional(value.model, isBoundedText(TEXT_MAX_LENGTH)) &&
    optional(value.slotIndex, isIndex(0)) &&
    optional(value.interfaceType, isBoundedText(SHORT_TEXT_MAX_LENGTH)) &&
    optional(value.status, isBoundedText(SHORT_TEXT_MAX_LENGTH)) &&
    optional(value.sizeRaw, isNonNegativeNumber) &&
    optional(value.freeSpaceRaw, isNonNegativeNumber)
  );
}

function isValidRowList(
  value: unknown,
  maxLength: number,
  isValidRow: (row: unknown) => boolean,
): boolean {
  // The projection emits null when the source list was unavailable.
  if (value === undefined || value === null) {
    return true;
  }
  return (
    Array.isArray(value) &&
    value.length <= maxLength &&
    value.every(isValidRow)
  );
}

export function isValidRecorderInventory(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  if (value.schema !== 'psop.recorder.v1') {
    return false;
  }
  if (
    !optional(
      value.observedAtEpoch,
      (v) =>
        typeof v === 'number' && Number.isSafeInteger(v) && v > 0,
    )
  ) {
    return false;
  }
  return (
    isValidRowList(value.channels, MAX_CHANNELS, isValidChannel) &&
    isValidRowList(value.disks, MAX_DISKS, isValidDisk)
  );
}

@ValidatorConstraint({ name: 'recorderInventoryDetails', async: false })
export class RecorderInventoryDetailsConstraint
  implements ValidatorConstraintInterface
{
  validate(details: unknown): boolean {
    if (details === undefined || details === null) {
      return true;
    }
    if (!isRecord(details)) {
      return false;
    }
    const inventory = details.recorderInventory;
    if (inventory === undefined || inventory === null) {
      return true;
    }
    return isValidRecorderInventory(inventory);
  }

  defaultMessage(): string {
    return 'details.recorderInventory must match the psop.recorder.v1 shape';
  }
}

/** Validates `details.recorderInventory` when present; other keys stay free. */
export function IsRecorderInventoryDetails(
  validationOptions?: ValidationOptions,
) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isRecorderInventoryDetails',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [],
      validator: RecorderInventoryDetailsConstraint,
    });
  };
}
