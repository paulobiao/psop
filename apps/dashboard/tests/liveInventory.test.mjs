import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readInventory } from '../src/liveInventory.ts';

function item(fields = {}) {
  return { device: { id: 'r', siteId: 's', deviceType: 'RECORDER', monitoringMode: 'DIRECT' },
    connectivity: { state: 'ONLINE', ageSeconds: 5, offlineAfterSeconds: 120 },
    telemetry: { reportedStatus: 'online', isoTime: new Date(1700000000000).toISOString(),
      details: { recorderInventory: { schema: 'psop.recorder.v1', observedAtEpoch: 1700000000,
        channels: [{ channelNumber: 2, online: null }], disks: [{ sizeRaw: 100, freeSpaceRaw: 25 }],
        ...fields } } } };
}
const read = value => readInventory(value, 'r', 's');
test('distinguishes unavailable queries and confirmed empty lists', () => {
  assert.equal(read(item({ disks: null })).disks, undefined);
  assert.deepEqual(read(item({ disks: [] })).disks, []);
  assert.equal(read(item()).disks[0].used, '75.0% used');
  assert.equal(read(item()).channels[0].state, 'Unknown');
});
test('rejects duplicate channels, wrong site and inconsistent timestamps', () => {
  assert.throws(() => read(item({ channels: [{ channelNumber: 1 }, { channelNumber: 1 }] })));
  assert.throws(() => readInventory(item(), 'r', 'different'));
  assert.throws(() => read(item({ observedAtEpoch: 1 })));
});
test('marks stale and hides unreachable or legacy inventory', () => {
  const old = item();
  old.connectivity.ageSeconds = 130;
  assert.equal(read(old).stale, true);
  old.telemetry.reportedStatus = 'unreachable';
  assert.equal(read(old), null);
  assert.equal(read({ ...item(), telemetry: null }), null);
});
