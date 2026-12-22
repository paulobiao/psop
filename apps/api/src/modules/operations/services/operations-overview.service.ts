import { Injectable } from '@nestjs/common';
import { AlertService } from '../../alert/services/alert.service.js';
import { DeviceConnectivityEventsService } from '../../device/services/device-connectivity-events.service.js';
import { EdgeAgentRuntimeService } from '../../device/services/edge-agent-runtime.service.js';
import { DeviceTelemetryService } from '../../device/services/device-telemetry.service.js';
import { DeviceService } from '../../device/services/device.service.js';

@Injectable()
export class OperationsOverviewService {
  constructor(
    private readonly telemetryService: DeviceTelemetryService,
    private readonly deviceService: DeviceService,
    private readonly alertService: AlertService,
    private readonly connectivityEventsService: DeviceConnectivityEventsService,
    private readonly edgeAgentRuntimeService: EdgeAgentRuntimeService,
  ) {}

  async getOverview(organizationId: string) {
    const generatedAt = new Date();

    const [
      fleet,
      inventory,
      activeAlerts,
      recentEvents,
      recentIncidents,
      incidentAnalytics,
      edgeAgentRuntimes,
    ] = await Promise.all([
      this.telemetryService.findFleet(organizationId),
      this.deviceService.findAll(organizationId),
      this.alertService.findActive(organizationId),
      this.connectivityEventsService.findRecent(
        20,
        organizationId,
      ),
      this.alertService.findRecentConnectivityIncidents(
        organizationId,
        50,
      ),
      this.alertService.getConnectivityIncidentAnalytics(
        organizationId,
        generatedAt,
      ),
      this.edgeAgentRuntimeService.findByOrganization(
        organizationId,
      ),
    ]);

    const criticalAlerts = activeAlerts.filter(
      (alert) => alert.severity === 'CRITICAL',
    );

    const warningAlerts = activeAlerts.filter(
      (alert) => alert.severity === 'WARNING',
    );

    const siteIds = new Set(
      fleet.devices.map(
        (item) => item.device.siteId,
      ),
    );

    const devicesById = new Map(
      inventory.map((device) => [
        device.id,
        device,
      ]),
    );

    const fleetByDeviceId = new Map(
      fleet.devices.map((item) => [
        item.device.id,
        item,
      ]),
    );

    const gatewayManaged = inventory.flatMap(
      (device) => {
        if (
          device.monitoringMode !== 'VIA_GATEWAY' ||
          !device.gatewayDeviceId
        ) {
          return [];
        }

        const gateway = devicesById.get(
          device.gatewayDeviceId,
        );

        const gatewaySnapshot =
          fleetByDeviceId.get(
            device.gatewayDeviceId,
          );

        if (!gateway || !gatewaySnapshot) {
          return [];
        }

        const deviceSnapshot =
          fleetByDeviceId.get(
            device.id,
          );

        const recorderVerified =
          deviceSnapshot?.monitoring
            .individualVerification ===
          'RECORDER_VERIFIED';

        return [
          {
            device: {
              id: device.id,
              name: device.name,
              externalId: device.externalId,
              deviceType: device.deviceType,
              administrativeStatus:
                device.status,
              verificationCeiling:
                device.verificationCeiling,
              ceilingReason:
                device.ceilingReason,
              siteId:
                gatewaySnapshot.device.siteId,
              siteCode:
                gatewaySnapshot.device.siteCode,
              siteName:
                gatewaySnapshot.device.siteName,
            },
            monitoring: recorderVerified
              ? {
                  source:
                    'RECORDER_OBSERVED' as const,
                  individualVerification:
                    'RECORDER_VERIFIED' as const,
                }
              : {
                  source:
                    'GATEWAY_DERIVED' as const,
                  individualVerification:
                    'NOT_VERIFIED' as const,
                },
            connectivity:
              recorderVerified
                ? deviceSnapshot?.connectivity ??
                  null
                : null,
            health:
              recorderVerified
                ? deviceSnapshot?.health ?? null
                : null,
            collection:
              recorderVerified
                ? deviceSnapshot?.collection ?? null
                : null,
            capabilities:
              recorderVerified
                ? deviceSnapshot?.capabilities ?? null
                : null,
            telemetry:
              recorderVerified
                ? deviceSnapshot?.telemetry ??
                  null
                : null,
            gateway: {
              id: gateway.id,
              name: gateway.name,
              externalId: gateway.externalId,
              deviceType: gateway.deviceType,
              connectivity:
                gatewaySnapshot.connectivity,
            },
          },
        ];
      },
    );

    const edgeAgents = edgeAgentRuntimes.map(
      (runtime) => {
        const reportAgeSeconds = Math.max(
          0,
          Math.floor(
            (
              generatedAt.getTime() -
              runtime.reportedAt.getTime()
            ) / 1000,
          ),
        );

        const freshAfterSeconds = Math.max(
          1,
          runtime.device
            .expectedHeartbeatInterval,
        ) * 2;

        const fleetSnapshot =
          fleetByDeviceId.get(runtime.deviceId);

        return {
          device: {
            id: runtime.device.id,
            name: runtime.device.name,
            externalId:
              runtime.device.externalId,
            deviceType:
              runtime.device.deviceType,
            siteId:
              runtime.device.siteId,
            siteCode:
              runtime.device.site.code,
            siteName:
              runtime.device.site.name,
          },
          runtime: {
            agentVersion:
              runtime.agentVersion,
            runtimeStartedAt:
              runtime.runtimeStartedAt,
            uptimeSeconds:
              runtime.uptimeSeconds,
            deliveryState:
              runtime.deliveryState,
            previousDeliveryState:
              runtime.previousDeliveryState,
            pendingBufferCount:
              runtime.pendingBufferCount,
            lastSuccessfulDeliveryAt:
              runtime.lastSuccessfulDeliveryAt,
            lastDeliveryError:
              runtime.lastDeliveryError,
            lastDeliveryErrorAt:
              runtime.lastDeliveryErrorAt,
          },
          report: {
            receivedAt:
              runtime.reportedAt,
            ageSeconds:
              reportAgeSeconds,
            freshness:
              reportAgeSeconds <= freshAfterSeconds
                ? 'REPORTING'
                : 'STALE',
          },
          connectivity:
            fleetSnapshot?.connectivity ?? null,
        };
      },
    );

    return {
      generatedAt: generatedAt.toISOString(),
      summary: {
        sites: siteIds.size,
        cameras: fleet.summary.total,
        gatewayManaged:
          gatewayManaged.length,
        // A declared verification ceiling (closed ecosystem, no open
        // protocol path) is disclosed separately and never counted as
        // needing verification: demanding impossible evidence forever
        // would train the operator to ignore the alert.
        unverifiedManaged: gatewayManaged.filter(
          (item) =>
            item.monitoring.individualVerification ===
              'NOT_VERIFIED' &&
            item.device.verificationCeiling ===
              'NONE',
        ).length,
        ceilingManaged: gatewayManaged.filter(
          (item) =>
            item.device.verificationCeiling !==
            'NONE',
        ).length,
        online: fleet.summary.online,
        degraded: fleet.summary.degraded,
        offline: fleet.summary.offline,
        neverSeen: fleet.summary.neverSeen,
        unknown: fleet.summary.unknown,
        // Diagnostics only — collection quality never opens incidents.
        collectionIssues: fleet.summary.collectionIssues,
        partialCollection: fleet.summary.partialCollection,
        activeAlerts: activeAlerts.length,
        criticalAlerts: criticalAlerts.length,
        warningAlerts: warningAlerts.length,
      },
      fleet: fleet.devices,
      gatewayManaged,
      edgeAgents,
      incidentAnalytics,
      activeAlerts: activeAlerts.map((alert) => ({
        id: alert.id,
        deviceId: alert.deviceId,
        deviceName: alert.device.name,
        externalId: alert.device.externalId,
        siteCode: alert.device.site.code,
        siteName: alert.device.site.name,
        type: alert.type,
        status: alert.status,
        severity: alert.severity,
        title: alert.title,
        message: alert.message,
        connectivityState:
          alert.connectivityState,
        context: alert.context,
        openedAt: alert.openedAt,
        lastDetectedAt: alert.lastDetectedAt,
      })),
      recentEvents,
      recentIncidents: recentIncidents.map((alert) => {
        const endedAt = alert.resolvedAt;
        const durationEnd = endedAt ?? generatedAt;

        return {
          id: alert.id,
          deviceId: alert.deviceId,
          deviceName: alert.device.name,
          externalId: alert.device.externalId,
          deviceType: alert.device.deviceType,
          siteId: alert.device.site.id,
          siteCode: alert.device.site.code,
          siteName: alert.device.site.name,
          status: alert.status,
          severity: alert.severity,
          title: alert.title,
          message: alert.message,
          terminalConnectivityState:
            alert.connectivityState,
          context: alert.context,
          monitoringSource:
            alert.device.monitoringMode ===
            'VIA_GATEWAY'
              ? 'VIA_GATEWAY' as const
              : 'DIRECT' as const,
          startedAt: alert.openedAt,
          endedAt,
          lastDetectedAt: alert.lastDetectedAt,
          durationSeconds: Math.max(
            0,
            Math.floor(
              (
                durationEnd.getTime() -
                alert.openedAt.getTime()
              ) / 1000,
            ),
          ),
        };
      }),
    };
  }
}
