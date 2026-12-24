import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseReport, recorderDraft } from '../src/recorderReport.ts';

const sample = {
  schema: 'psop.inventory.v1', source: 'SPECO_NVR_REPORT', reachable: true,
  observedAtEpoch: 1797811065, recorder: { serial: 'LAB123', model: 'N8NRL',
    manufacturer: 'Speco Technologies', manufacturerSource: 'INFERRED_FROM_MODEL',
    host: '192.0.2.1', password: 'omit-me' },
  channels: [{ channelNumber: 1, online: true }, { channelNumber: 2, online: null }],
  storageState: 'PRESENT', disks: [{ sizeRaw: 100, freeSpaceRaw: 75 }],
  neighbors: [{ name: 'omit-me' }],
};
const read = overrides => parseReport(JSON.stringify({ ...sample, ...overrides }));
test('snapshot keeps unknown connectivity distinct and calculates usage', () => {
  const r = read();
  assert.deepEqual(r.channels.map(c => c.state), ['Online', 'Unknown']);
  assert.equal(r.disks[0].used, '25.0%');
  assert.ok(!JSON.stringify(r).includes('omit-me'));
});
test('only recorder fields reach the form', () => {
  const d = recorderDraft(read(), []);
  assert.equal(d.ipAddress, '192.0.2.1');
  assert.equal(d.manufacturer, '');
  assert.equal(d.gatewayDeviceId, null);
  assert.equal(d.deviceType, 'RECORDER');
  assert.ok(!('channels' in d || 'disks' in d || 'password' in d));
});
test('blocks matching serial and generated external ID', () => {
  for (const d of [{ serialNumber: ' lab123 ', externalId: 'other' }, { externalId: 'nvr-lab123' }])
    assert.equal(recorderDraft(read(), [d]), null);
});
test('missing disk does not invalidate the recorder', () => {
  assert.equal(read({ storageState: 'NOT_INSTALLED', disks: [] }).storage, 'NOT_INSTALLED');
  assert.equal(read({ disks: [{ sizeRaw: 0, freeSpaceRaw: 1 }] }).disks[0].used, 'Unknown');
});
test('rejects malformed, ambiguous or unavailable reports', () => {
  for (const input of [{ source: 'other' }, { schema: 'v2' }, { reachable: false },
    { recorder: {} }, { channels: [sample.channels[0], sample.channels[0]] },
    { disks: null }, { observedAtEpoch: -1 }]) assert.throws(() => read(input));
});

import { discoveredPreview } from '../src/recorderReport.ts';
test('intelbras discovery needs no typed serial and keeps credentials out', () => {
  const report = discoveredPreview({
    schema: 'psop.inventory.v1', source: 'INTELBRAS_CGI_REPORT', reachable: true,
    observedAtEpoch: 1797811065,
    recorder: { serial: 'ABC123456789', model: 'MHDX-0000', manufacturer: 'Intelbras',
      manufacturerSource: 'RECORDER_REPORT', firmware: '4.0', host: '192.168.0.20',
      password: 'omit-me' },
    channels: [{ channelNumber: 1, name: 'Entrada', online: null }],
    storageState: 'REPORTED',
    disks: [{ model: 'ST1000', sizeRaw: '1000', freeSpaceRaw: '250' }],
  });
  assert.equal(report.recorder.manufacturer, 'Intelbras');
  assert.equal(report.channels[0].state, 'Unknown');
  assert.equal(report.disks[0].used, '75.0%');
  const draft = recorderDraft(report, []);
  assert.equal(draft.manufacturer, 'Intelbras');
  assert.equal(draft.serialNumber, 'ABC123456789');
  assert.equal(draft.ipAddress, '192.168.0.20');
  assert.ok(!JSON.stringify(report).includes('omit-me'));
});

import { verifiedPreview } from '../src/recorderReport.ts';
test('discovery checks serial before filling and keeps credentials out', () => {
  const report = verifiedPreview(sample, ' lab123 ');
  assert.equal(report.channels.length, 2);
  assert.ok(!JSON.stringify(report).includes('omit-me'));
  assert.throws(() => verifiedPreview(sample, 'OTHER'));
});
