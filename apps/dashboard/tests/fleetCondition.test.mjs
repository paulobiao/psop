import assert from 'node:assert/strict';
import test from 'node:test';
import { collectionIssueDetails, collectionIssueDeviceCount, fleetCondition, fleetConditionReasons, fleetSealReasons, managedDeviceState, needsVerificationCount, standaloneFleetIds, uniqueDeviceCount } from '../src/fleetCondition.ts';

const summary = (overrides = {}) => ({
  sites: 1, cameras: 5, gatewayManaged: 4, unverifiedManaged: 0, ceilingManaged: 0,
  collectionIssues: 0, partialCollection: 0, online: 5, degraded: 0,
  offline: 0, neverSeen: 0, unknown: 0, activeAlerts: 0,
  criticalAlerts: 0, warningAlerts: 0, ...overrides,
});

test('managed device without individual evidence is UNKNOWN, never inherited', () => {
  assert.equal(managedDeviceState({ connectivity: null }), 'UNKNOWN');
  assert.equal(managedDeviceState({ connectivity: { state: 'ONLINE' } }), 'ONLINE');
});

test('unverified managed devices block the operational claim', () => {
  const s = summary({ unverifiedManaged: 1 });
  assert.equal(needsVerificationCount(s), 1);
  assert.deepEqual(fleetCondition(s), { label: 'Review recommended', tone: 'warning' });
});

test('collection issues block the operational claim', () => {
  assert.equal(fleetCondition(summary({ collectionIssues: 1 })).tone, 'warning');
});

test('operational only with fresh verified evidence and no alerts', () => {
  assert.deepEqual(fleetCondition(summary()), { label: 'All systems operational', tone: 'healthy' });
  assert.equal(fleetCondition(summary({ offline: 1 })).tone, 'critical');
});

test('direct recorder without managed children still gets a topology node', () => {
  assert.deepEqual(standaloneFleetIds(['speco','cam1','mock'], ['speco','lorex'], ['cam1','porta']), ['mock']);
  assert.deepEqual(standaloneFleetIds(['speco'], ['speco'], []), []);
});

test('never seen blocks operational and is named as a reason', () => {
  const s = summary({ neverSeen: 1 });
  assert.equal(needsVerificationCount(s), 1);
  assert.equal(fleetCondition(s).tone, 'warning');
  assert.deepEqual(fleetConditionReasons(s), ['1 never seen']);
});

test('ceiling devices do not block; collection issues are a visible reason', () => {
  assert.deepEqual(fleetCondition(summary({ ceilingManaged: 1 })), { label: 'All systems operational', tone: 'healthy' });
  assert.deepEqual(fleetConditionReasons(summary({ collectionIssues: 2 })), ['2 collection issues']);
  assert.deepEqual(fleetConditionReasons(summary()), []);
});

test('collection details dedupe per device and seal line stays short', () => {
  // Print case: Speco repeats the same gap 3x, Lorex once -> 2 devices.
  const fleet = [
    { device: { name: 'NVR Speco' }, collection: { state: 'PARTIAL', issues: [
      { code: 'OPTIONAL_ENRICHMENT_UNAVAILABLE' },
      { code: 'OPTIONAL_ENRICHMENT_UNAVAILABLE' },
      { code: 'OPTIONAL_ENRICHMENT_UNAVAILABLE' }] } },
    { device: { name: 'Lorex Home Center' }, collection: { state: 'PARTIAL', issues: [{ code: 'COLLECTION_SOURCE_FAILED' }] } },
    { device: { name: 'PSOP Mock DVR (synthetic)' }, collection: { state: 'COMPLETE', issues: [] } },
  ];
  assert.deepEqual(collectionIssueDetails(fleet), [
    'NVR Speco: optional enrichment unavailable',
    'Lorex Home Center: a collection source failed',
  ]);
  assert.equal(collectionIssueDeviceCount(fleet), 2);
  assert.deepEqual(
    fleetSealReasons(summary({ warningAlerts: 1, unknown: 1, collectionIssues: 2 }), fleet),
    ['1 warning alert', '1 unknown', 'collection incomplete on 2 devices']);
  assert.deepEqual(fleetSealReasons(summary({ collectionIssues: 1 })),
    ['collection incomplete on 1 device']);
});

test('unique device count deduplicates monitored and managed overlap', () => {
  // Print case: 6 monitored rows + 4 managed, 3 cameras in both = 7 unique.
  assert.equal(uniqueDeviceCount(
    ['speco', 'lorex', 'cam1', 'cam2', 'cam3', 'mock'],
    ['cam1', 'cam2', 'cam3', 'porta'],
  ), 7);
});
