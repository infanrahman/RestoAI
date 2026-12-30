import { describe, expect, it } from 'vitest';
import { generateSyncToken, normalizeSyncToken, verifySyncToken } from './syncAuth';

describe('syncAuth', () => {
  it('generates grouped tokens from the unambiguous alphabet', () => {
    const token = generateSyncToken();
    expect(token).toMatch(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
    expect(generateSyncToken()).not.toBe(token);
  });

  it('normalises separators, whitespace and case', () => {
    expect(normalizeSyncToken(' k7qm-3xrp 9twa ')).toBe('K7QM3XRP9TWA');
    expect(normalizeSyncToken(undefined)).toBe('');
    expect(normalizeSyncToken(123456)).toBe('');
  });

  it('accepts the correct token in any formatting', () => {
    expect(verifySyncToken('K7QM-3XRP-9TWA', 'K7QM-3XRP-9TWA')).toBe(true);
    expect(verifySyncToken('k7qm3xrp9twa', 'K7QM-3XRP-9TWA')).toBe(true);
  });

  it('rejects wrong, missing or differently sized tokens', () => {
    expect(verifySyncToken('K7QM-3XRP-9TWB', 'K7QM-3XRP-9TWA')).toBe(false);
    expect(verifySyncToken('K7QM', 'K7QM-3XRP-9TWA')).toBe(false);
    expect(verifySyncToken('', 'K7QM-3XRP-9TWA')).toBe(false);
    expect(verifySyncToken(undefined, 'K7QM-3XRP-9TWA')).toBe(false);
    expect(verifySyncToken('anything', '')).toBe(false);
  });
});
