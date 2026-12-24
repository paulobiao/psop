import type { ConnectivityState, OperationsOverview, Site } from './types';
import { fleetCondition, managedDeviceState, uniqueDeviceCount } from './fleetCondition.ts';

/**
 * Globe layer data. The backend has no latitude/longitude on sites yet, so a
 * marker is only placed when the site name/address matches a known city.
 * Anything else is honestly "location not set" and gets no marker — PSOP
 * never invents a coordinate. Adding real coordinates later means a
 * latitude/longitude pair on the site record; this module then prefers it.
 */
export interface SiteLocation { lat: number; lon: number; label: string }

const KNOWN_CITIES: Array<{ match: string[]; lat: number; lon: number; label: string }> = [
  { match: ['deerfield beach'], lat: 26.32, lon: -80.10, label: 'Deerfield Beach, Florida' },
  { match: ['fort lauderdale'], lat: 26.12, lon: -80.14, label: 'Fort Lauderdale, Florida' },
  { match: ['miami'], lat: 25.76, lon: -80.19, label: 'Miami, Florida' },
  { match: ['orlando'], lat: 28.54, lon: -81.38, label: 'Orlando, Florida' },
  { match: ['são paulo', 'sao paulo'], lat: -23.55, lon: -46.63, label: 'São Paulo, Brazil' },
  { match: ['rio de janeiro'], lat: -22.91, lon: -43.17, label: 'Rio de Janeiro, Brazil' },
  { match: ['lisboa', 'lisbon'], lat: 38.72, lon: -9.14, label: 'Lisbon, Portugal' },
  { match: ['new york'], lat: 40.71, lon: -74.01, label: 'New York, United States' },
];

export function resolveSiteLocation(site: Pick<Site, 'name' | 'address'>): SiteLocation | null {
  const haystack = `${site.name} ${site.address ?? ''}`.toLowerCase();
  const city = KNOWN_CITIES.find((entry) => entry.match.some((term) => haystack.includes(term)));
  return city ? { lat: city.lat, lon: city.lon, label: city.label } : null;
}

export type GlobeTone = 'critical' | 'warning' | 'healthy' | 'unknown';

export interface GlobeSite {
  id: string;
  name: string;
  code: string;
  location: SiteLocation | null;
  devices: number;
  alerts: number;
  label: string;
  tone: GlobeTone;
  detail: string;
}

const TONE_COLOR: Record<GlobeTone, string> = {
  critical: '#ff6b7a', warning: '#ffc24d', healthy: '#3ddc97', unknown: '#b18cff',
};
export const globeToneColor = (tone: GlobeTone): string => TONE_COLOR[tone];

/** Per-site rollup from the real overview; no state is inherited. */
export function buildGlobeSites(sites: Site[], overview: OperationsOverview): GlobeSite[] {
  return sites.map((site) => {
    const fleet = overview.fleet.filter((item) => item.device.siteId === site.id);
    const managed = overview.gatewayManaged.filter((item) => item.device.siteId === site.id);
    const alerts = overview.activeAlerts.filter((alert) => alert.siteCode === site.code);
    const states: ConnectivityState[] = [
      ...fleet.map((item) => item.connectivity.state),
      ...managed.filter((item) => !fleet.some((f) => f.device.id === item.device.id))
        .map((item) => managedDeviceState(item)),
    ];
    const devices = uniqueDeviceCount(fleet.map((i) => i.device.id), managed.map((i) => i.device.id));
    const unverified = managed.filter((item) => item.monitoring.individualVerification === 'NOT_VERIFIED'
      && item.device.verificationCeiling === 'NONE').length;
    const collectionIssues = fleet.reduce((sum, item) => sum + (item.collection?.issues.length ? 1 : 0), 0);
    const summary = {
      sites: 1, cameras: devices, gatewayManaged: managed.length, unverifiedManaged: unverified,
      ceilingManaged: managed.filter((i) => i.device.verificationCeiling !== 'NONE').length,
      collectionIssues, partialCollection: 0,
      online: states.filter((s) => s === 'ONLINE').length,
      degraded: states.filter((s) => s === 'DEGRADED').length,
      offline: states.filter((s) => s === 'OFFLINE').length,
      neverSeen: states.filter((s) => s === 'NEVER_SEEN').length,
      unknown: states.filter((s) => s === 'UNKNOWN').length
        - managed.filter((i) => i.device.verificationCeiling !== 'NONE'
          && !fleet.some((f) => f.device.id === i.device.id)).length,
      activeAlerts: alerts.length,
      criticalAlerts: alerts.filter((a) => a.severity === 'CRITICAL').length,
      warningAlerts: alerts.filter((a) => a.severity === 'WARNING').length,
    };
    const condition = devices === 0
      ? { label: 'No devices yet', tone: 'unknown' as GlobeTone }
      : fleetCondition(summary);
    const detail = devices === 0 ? 'No devices registered'
      : `${devices} device${devices > 1 ? 's' : ''}${alerts.length ? ` · ${alerts.length} alert${alerts.length > 1 ? 's' : ''}` : ''}`;
    return {
      id: site.id, name: site.name, code: site.code,
      location: resolveSiteLocation(site), devices, alerts: alerts.length,
      label: condition.label, tone: condition.tone as GlobeTone, detail,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/** Sites derived from the fleet when /sites is unavailable, so the globe
 * still opens on real data instead of an empty screen. */
export function sitesFromOverview(overview: OperationsOverview): Site[] {
  const byId = new Map<string, Site>();
  for (const item of [...overview.fleet, ...overview.gatewayManaged]) {
    if (!byId.has(item.device.siteId)) {
      byId.set(item.device.siteId, {
        id: item.device.siteId, organizationId: '', name: item.device.siteName,
        code: item.device.siteCode, timezone: null, address: null, status: 'ACTIVE',
        createdAt: '', updatedAt: '', deletedAt: null,
      });
    }
  }
  return [...byId.values()];
}

/** Summary scoped to one site, for that site's page (layer 2). */
export function summaryForSite(site: Site, overview: OperationsOverview) {
  const fleet = overview.fleet.filter((item) => item.device.siteId === site.id);
  const managed = overview.gatewayManaged.filter((item) => item.device.siteId === site.id);
  const alerts = overview.activeAlerts.filter((alert) => alert.siteCode === site.code);
  const states = fleet.map((item) => item.connectivity.state);
  return {
    sites: 1,
    cameras: uniqueDeviceCount(fleet.map((i) => i.device.id), managed.map((i) => i.device.id)),
    gatewayManaged: managed.length,
    unverifiedManaged: managed.filter((i) => i.monitoring.individualVerification === 'NOT_VERIFIED'
      && i.device.verificationCeiling === 'NONE').length,
    ceilingManaged: managed.filter((i) => i.device.verificationCeiling !== 'NONE').length,
    collectionIssues: fleet.filter((i) => (i.collection?.issues.length ?? 0) > 0).length,
    partialCollection: 0,
    online: states.filter((s) => s === 'ONLINE').length,
    degraded: states.filter((s) => s === 'DEGRADED').length,
    offline: states.filter((s) => s === 'OFFLINE').length,
    neverSeen: states.filter((s) => s === 'NEVER_SEEN').length,
    unknown: states.filter((s) => s === 'UNKNOWN').length
        - managed.filter((i) => i.device.verificationCeiling !== 'NONE'
          && !fleet.some((f) => f.device.id === i.device.id)).length,
    activeAlerts: alerts.length,
    criticalAlerts: alerts.filter((a) => a.severity === 'CRITICAL').length,
    warningAlerts: alerts.filter((a) => a.severity === 'WARNING').length,
  };
}
