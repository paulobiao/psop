import { test } from 'node:test';
import assert from 'node:assert/strict';
import { identityFieldText, identitySourceLabel, maskIdentifier, ceilingLabel } from '../src/identity.ts';

const field = (value, confidence) => ({ value, confidence, source: null, observerDeviceId: null, observedAt: null });

test('inferred manufacturer is never labelled as collected fact', () => {
  assert.equal(identitySourceLabel(field('Speco Technologies', 'INFERRED')), 'inferred from model — not verified');
  assert.equal(identitySourceLabel(field('Speco Technologies', 'OBSERVED'), 'INFERRED_FROM_MODEL'), 'inferred from model — not verified');
});

test('collected and declared provenance stay distinct', () => {
  assert.equal(identityFieldText(field('ABC123', 'OBSERVED')), 'ABC123 · collected from equipment');
  assert.equal(identityFieldText(field('ABC123', 'DECLARED')), 'ABC123 · declared by operator');
  assert.equal(identityFieldText(field(null, null)), 'Not reported');
});

test('identifiers are masked on summary surfaces', () => {
  assert.equal(maskIdentifier('SN12345678'), '••••5678');
  assert.equal(maskIdentifier('AB12'), '••••');
  assert.equal(maskIdentifier(null), '—');
});

test('ceiling label only appears for declared ceilings', () => {
  assert.equal(ceilingLabel('NONE', 'reason'), null);
  assert.equal(ceilingLabel('CLOSED_ECOSYSTEM', null), 'Verification ceiling · closed ecosystem, no open protocol');
  assert.match(ceilingLabel('CLOSED_ECOSYSTEM', 'Closed station'), /Closed station/);
});
