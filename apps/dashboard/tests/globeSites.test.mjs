import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGlobeSites, resolveSiteLocation, sitesFromOverview, summaryForSite } from '../src/globeSites.ts';

const site = (overrides = {}) => ({
  id: 's1', organizationId: 'o1', name: 'Deerfield Beach Lab', code: 'DFB-01',
  timezone: null, address: null, status: 'ACTIVE', createdAt: '', updatedAt: '', deletedAt: null,
  ...overrides,
});
const fleetItem = (id, state, siteId = 's1', issues = []) => ({
  device: { id, name: id, siteId, siteCode: 'DFB-01', siteName: 'Deerfield Beach Lab' },
  connectivity: { state }, collection: { state: 'COMPLETE', issues },
});
const overview = (overrides = {}) => ({
  generatedAt: '', summary: {}, fleet: [], gatewayManaged: [], activeAlerts: [],
  ...overrides,
});

test('known city gets a marker, unknown place is honestly location not set', () => {
  assert.equal(resolveSiteLocation(site()).label, 'Deerfield Beach, Florida');
  assert.equal(resolveSiteLocation(site({ name: 'Loja Centro', address: 'São Paulo, SP' })).label, 'São Paulo, Brazil');
  assert.equal(resolveSiteLocation(site({ name: 'Warehouse 9', address: null })), null);
});

test('globe site state comes from real evidence, ceiling does not block', () => {
  const managed = [{
    device: { id: 'porta', siteId: 's1', verificationCeiling: 'CLOSED_ECOSYSTEM' },
    monitoring: { individualVerification: 'NOT_VERIFIED' }, connectivity: null,
  }];
  const [globe] = buildGlobeSites([site()], overview({
    fleet: [fleetItem('speco', 'ONLINE')], gatewayManaged: managed,
  }));
  assert.equal(globe.devices, 2);
  assert.equal(globe.label, 'All systems operational');
  assert.equal(globe.tone, 'healthy');
});

test('alert and unknown make the site need review, never false green', () => {
  const [globe] = buildGlobeSites([site()], overview({
    fleet: [fleetItem('mock', 'UNKNOWN')],
    activeAlerts: [{ siteCode: 'DFB-01', severity: 'WARNING' }],
  }));
  assert.equal(globe.label, 'Review recommended');
  assert.equal(globe.alerts, 1);
  assert.match(globe.detail, /1 device · 1 alert/);
});

test('site with no devices says so instead of operational', () => {
  const [globe] = buildGlobeSites([site({ name: 'Lisboa Escritório', code: 'LIS-01' })], overview());
  assert.equal(globe.label, 'No devices yet');
  assert.equal(globe.location.label, 'Lisbon, Portugal');
});

test('sites derive from fleet and summary scopes to one site', () => {
  const ov = overview({ fleet: [fleetItem('a', 'ONLINE'), fleetItem('b', 'OFFLINE', 's2')] });
  assert.deepEqual(sitesFromOverview(ov).map((s) => s.id), ['s1', 's2']);
  const summary = summaryForSite(site(), ov);
  assert.equal(summary.online, 1);
  assert.equal(summary.offline, 0);
});
