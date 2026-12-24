import {
  collectedIdentityHash,
  hasCollectedIdentity,
  normalizeCollectedIdentity,
  serialDiverges,
} from './collected-identity.js';

describe('collected identity normalisation', () => {
  it('trims strings, uppercases MAC and treats blank as absent', () => {
    expect(
      normalizeCollectedIdentity({
        manufacturer: '  Speco Technologies ',
        manufacturerSource: 'INFERRED_FROM_MODEL',
        serialNumber: ' ABC-123 ',
        macAddress: 'aa:bb:cc:dd:ee:ff',
        model: 'N8NRL',
        firmware: '   ',
      }),
    ).toEqual({
      manufacturer: 'Speco Technologies',
      manufacturerSource: 'INFERRED_FROM_MODEL',
      serialNumber: 'ABC-123',
      macAddress: 'AA:BB:CC:DD:EE:FF',
      model: 'N8NRL',
      firmware: null,
    });
  });

  it('drops an unknown manufacturer source instead of trusting it', () => {
    expect(
      normalizeCollectedIdentity({ manufacturerSource: 'GUESSED' })
        .manufacturerSource,
    ).toBeNull();
  });

  it('reports no identity when nothing was collected', () => {
    expect(hasCollectedIdentity(normalizeCollectedIdentity({}))).toBe(
      false,
    );
    expect(
      hasCollectedIdentity(
        normalizeCollectedIdentity({ manufacturerSource: 'UNKNOWN' }),
      ),
    ).toBe(false);
    expect(
      hasCollectedIdentity(normalizeCollectedIdentity({ model: 'N8NRL' })),
    ).toBe(true);
  });
});

describe('serial divergence', () => {
  it('only diverges when both serials exist and differ', () => {
    expect(serialDiverges('ABC-1', 'XYZ-9')).toBe(true);
    expect(serialDiverges('ABC-1', 'ABC-1')).toBe(false);
    expect(serialDiverges('ABC-1', null)).toBe(false);
    expect(serialDiverges(null, 'ABC-1')).toBe(false);
    expect(serialDiverges(undefined, undefined)).toBe(false);
  });

  it('treats a case-only difference as the same serial', () => {
    expect(serialDiverges('abc-1', 'ABC-1')).toBe(false);
    expect(serialDiverges(' ABC-1 ', 'abc-1')).toBe(false);
  });
});

describe('identity hash', () => {
  const identity = normalizeCollectedIdentity({
    manufacturer: 'Speco Technologies',
    manufacturerSource: 'INFERRED_FROM_MODEL',
    serialNumber: 'ABC-123',
    macAddress: 'aa:bb:cc:dd:ee:ff',
    model: 'N8NRL',
    firmware: '1.0.0',
  });

  it('is stable for the same set regardless of input casing/whitespace', () => {
    const again = normalizeCollectedIdentity({
      manufacturer: ' Speco Technologies',
      manufacturerSource: 'INFERRED_FROM_MODEL',
      serialNumber: 'ABC-123 ',
      macAddress: 'AA:BB:CC:DD:EE:FF',
      model: 'N8NRL',
      firmware: '1.0.0',
    });
    expect(collectedIdentityHash(again, false, 'ABC-123')).toBe(
      collectedIdentityHash(identity, false, 'ABC-123'),
    );
  });

  it('changes when the set or the divergence state changes', () => {
    const base = collectedIdentityHash(identity, false, 'ABC-123');
    expect(
      collectedIdentityHash(
        { ...identity, firmware: '1.0.1' },
        false,
        'ABC-123',
      ),
    ).not.toBe(base);
    expect(collectedIdentityHash(identity, true, 'XYZ-9')).not.toBe(base);
    // The declared serial only enters the hash when it actually diverges.
    expect(collectedIdentityHash(identity, false, null)).toBe(base);
  });

  it('does not embed the serial or MAC in the hash output', () => {
    const hash = collectedIdentityHash(identity, true, 'XYZ-9');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain('ABC-123');
  });
});
