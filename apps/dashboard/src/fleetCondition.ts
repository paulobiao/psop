import type { ConnectivityState, FleetDevice, GatewayManagedDevice, OperationsSummary } from './types';

/**
 * A managed device without individual evidence has no connectivity state of
 * its own. It must never inherit its gateway/recorder state: absence of
 * evidence is UNKNOWN, not ONLINE.
 */
export function managedDeviceState(
  device: Pick<GatewayManagedDevice, 'connectivity'>,
): ConnectivityState {
  return device.connectivity?.state ?? 'UNKNOWN';
}

export function needsVerificationCount(summary: OperationsSummary): number {
  return summary.unknown + summary.neverSeen + summary.unverifiedManaged;
}

export type FleetConditionTone = 'critical' | 'warning' | 'healthy';

export function fleetCondition(summary: OperationsSummary): {
  label: string;
  tone: FleetConditionTone;
} {
  if (summary.offline > 0 || summary.criticalAlerts > 0) {
    return { label: 'Attention required', tone: 'critical' };
  }
  if (
    summary.degraded > 0 ||
    summary.warningAlerts > 0 ||
    needsVerificationCount(summary) > 0 ||
    summary.collectionIssues > 0
  ) {
    return { label: 'Review recommended', tone: 'warning' };
  }
  return { label: 'All systems operational', tone: 'healthy' };
}

/** Fleet devices that are neither a topology gateway nor a managed child
 * (e.g. a freshly registered DIRECT recorder) still need their own node. */
export function standaloneFleetIds(fleetIds: string[], gatewayIds: string[], managedIds: string[]): string[] {
  const shown = new Set([...gatewayIds, ...managedIds]);
  return fleetIds.filter(id => !shown.has(id));
}

/** Human-readable reasons behind the fleet seal, so seal, cards and
 * topology always tell the same story. Ceiling devices never block. */
export function fleetConditionReasons(summary: OperationsSummary): string[] {
  const reasons: string[] = [];
  if (summary.offline > 0) reasons.push(`${summary.offline} offline`);
  if (summary.criticalAlerts > 0) reasons.push(`${summary.criticalAlerts} critical alerts`);
  if (summary.degraded > 0) reasons.push(`${summary.degraded} degraded`);
  if (summary.warningAlerts > 0) reasons.push(`${summary.warningAlerts} warning alerts`);
  if (summary.neverSeen > 0) reasons.push(`${summary.neverSeen} never seen`);
  if (summary.unknown > 0) reasons.push(`${summary.unknown} unknown`);
  if (summary.unverifiedManaged > 0) reasons.push(`${summary.unverifiedManaged} unverified`);
  if (summary.collectionIssues > 0) reasons.push(`${summary.collectionIssues} collection issues`);
  return reasons;
}

const collectionIssueLabel = (code: string): string =>
  code === 'OPTIONAL_ENRICHMENT_UNAVAILABLE' ? 'optional enrichment unavailable'
  : code === 'COLLECTION_SOURCE_FAILED' ? 'a collection source failed'
  : code.toLowerCase().replaceAll('_', ' ');

/** Per-device collection gaps, named, so the seal never hides behind a count. */
export function collectionIssueDetails(fleet: Pick<FleetDevice, 'device' | 'collection'>[]): string[] {
  return fleet.flatMap(item => (item.collection?.issues ?? []).map(issue =>
    `${item.device.name}: ${collectionIssueLabel(issue.code)}`));
}

/** Seal reasons with collection gaps expanded per device when known. */
export function fleetSealReasons(summary: OperationsSummary, fleet: Pick<FleetDevice, 'device' | 'collection'>[] = []): string[] {
  const details = collectionIssueDetails(fleet);
  return fleetConditionReasons(summary).flatMap(reason =>
    reason.endsWith('collection issues') && details.length > 0
      ? [`collection incomplete (${details.join('; ')})`]
      : [reason]);
}

/** Monitored rows and gateway-managed overlap; topology shows unique devices. */
export function uniqueDeviceCount(fleetIds: string[], managedIds: string[]): number {
  return new Set([...fleetIds, ...managedIds]).size;
}
