import { createHash } from 'node:crypto';

/**
 * Collected device identity — facts the equipment (or an adapter/recorder
 * reading it) reported, as opposed to operator-declared inventory values.
 *
 * Policy (Paulo, 2026-12-24):
 *  - Collected serial/MAC persist only inside the organization: snapshot
 *    columns and the evidence ledger. They are never logged and never
 *    exposed outside the tenant.
 *  - A manufacturer inferred from the model catalog persists labelled
 *    `INFERRED_FROM_MODEL`; it is never promoted to an observed fact.
 *  - Serial number is NOT a unique key.
 *  - A collected serial that diverges from the declared one only signals
 *    (evidence + flag). It never overwrites `Device` and never blocks
 *    telemetry.
 */

export const MANUFACTURER_SOURCES = [
  'RECORDER_REPORT',
  'INFERRED_FROM_MODEL',
  'DEVICE_REPORT',
  'UNKNOWN',
] as const;

export type ManufacturerSource = (typeof MANUFACTURER_SOURCES)[number];

/** Serial as equipment reports it: alphanumerics plus `.`, `_`, `-`. */
export const SERIAL_NUMBER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Colon-separated MAC, either case on the wire; stored uppercase. */
export const MAC_ADDRESS_PATTERN =
  /^[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){5}$/;

export const MANUFACTURER_MAX_LENGTH = 120;
export const SERIAL_NUMBER_MAX_LENGTH = 64;

/** Identity fields a gateway may report for one device. All optional. */
export interface CollectedIdentityInput {
  manufacturer?: string | null;
  manufacturerSource?: string | null;
  serialNumber?: string | null;
  macAddress?: string | null;
  model?: string | null;
  firmware?: string | null;
}

/** Normalised identity set: trimmed strings, uppercase MAC, null = absent. */
export interface CollectedIdentity {
  manufacturer: string | null;
  manufacturerSource: ManufacturerSource | null;
  serialNumber: string | null;
  macAddress: string | null;
  model: string | null;
  firmware: string | null;
}

function clean(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

export function normalizeMacAddress(
  value: string | null | undefined,
): string | null {
  const cleaned = clean(value);
  return cleaned === null ? null : cleaned.toUpperCase();
}

export function normalizeManufacturerSource(
  value: string | null | undefined,
): ManufacturerSource | null {
  return (MANUFACTURER_SOURCES as readonly string[]).includes(value ?? '')
    ? (value as ManufacturerSource)
    : null;
}

export function normalizeCollectedIdentity(
  input: CollectedIdentityInput,
): CollectedIdentity {
  return {
    manufacturer: clean(input.manufacturer),
    manufacturerSource: normalizeManufacturerSource(
      input.manufacturerSource,
    ),
    serialNumber: clean(input.serialNumber),
    macAddress: normalizeMacAddress(input.macAddress),
    model: clean(input.model),
    firmware: clean(input.firmware),
  };
}

/** True when at least one identity fact was actually collected. */
export function hasCollectedIdentity(
  identity: CollectedIdentity,
): boolean {
  return (
    identity.manufacturer !== null ||
    identity.serialNumber !== null ||
    identity.macAddress !== null ||
    identity.model !== null ||
    identity.firmware !== null
  );
}

/**
 * Divergence is only meaningful when both sides exist. Comparison is
 * case-insensitive after trimming: operators copy serials from labels in
 * whatever case, equipment reports its own; a case-only difference is the
 * same serial, not a different device.
 */
export function serialDiverges(
  collected: string | null | undefined,
  declared: string | null | undefined,
): boolean {
  const collectedClean = clean(collected);
  const declaredClean = clean(declared);
  if (collectedClean === null || declaredClean === null) {
    return false;
  }
  return collectedClean.toUpperCase() !== declaredClean.toUpperCase();
}

/**
 * Stable hash of the identity set plus divergence state. Used as the
 * evidence dedupe key material so an unchanged identity re-reported every
 * heartbeat does not append a new ledger entry; only a changed set does.
 * The hash itself reveals nothing about the serial/MAC inside it.
 */
export function collectedIdentityHash(
  identity: CollectedIdentity,
  divergence: boolean,
  declaredSerialNumber: string | null,
): string {
  const canonical = JSON.stringify({
    manufacturer: identity.manufacturer,
    manufacturerSource: identity.manufacturerSource,
    serialNumber: identity.serialNumber,
    macAddress: identity.macAddress,
    model: identity.model,
    firmware: identity.firmware,
    serialDivergence: divergence,
    declaredSerialNumber: divergence ? clean(declaredSerialNumber) : null,
  });
  return createHash('sha256').update(canonical).digest('hex');
}

/**
 * DTO input transforms: trim strings and treat empty as absent, so a blank
 * collected field never overwrites a previously collected fact. Non-string
 * values pass through untouched for the validators to reject.
 */
export function trimIdentityInput(value: unknown): unknown {
  if (value === null || value === undefined) {
    // Explicit null is treated as absent: it must not erase a previously
    // collected fact on a partial cycle.
    return undefined;
  }
  if (typeof value !== 'string') {
    return value;
  }
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

export function normalizeMacInput(value: unknown): unknown {
  const trimmed = trimIdentityInput(value);
  return typeof trimmed === 'string' ? trimmed.toUpperCase() : trimmed;
}
