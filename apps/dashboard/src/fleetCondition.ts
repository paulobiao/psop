import type { ConnectivityState, GatewayManagedDevice, OperationsSummary } from './types';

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
