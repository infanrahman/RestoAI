import { describe, it, expect } from 'vitest';
import { buildSyncQrPayload, normalizeSyncHostUrl, parseSyncQrPayload } from './syncQr';

describe('syncQr pairing helper', () => {
  it('builds and parses a standard JSON pairing QR payload from LAN IP', () => {
    const payload = buildSyncQrPayload('192.168.1.109', 'AB12CD34');
    expect(payload).toContain('http://192.168.1.109:4500');
    expect(parseSyncQrPayload(payload)).toEqual({
      url: 'http://192.168.1.109:4500',
      pin: 'AB12CD34',
    });
  });

  it('preserves explicit port and trims trailing slashes', () => {
    expect(normalizeSyncHostUrl('http://192.168.1.109:4500///')).toBe('http://192.168.1.109:4500');
    expect(normalizeSyncHostUrl('10.0.0.5:4600')).toBe('http://10.0.0.5:4600');
  });

  it('parses URI pairing payloads and token/host aliases', () => {
    expect(
      parseSyncQrPayload('billing-sync://pair?url=http%3A%2F%2F192.168.1.109%3A4500&pin=XYZ999')
    ).toEqual({
      url: 'http://192.168.1.109:4500',
      pin: 'XYZ999',
    });

    expect(
      parseSyncQrPayload(JSON.stringify({ app: 'billing-sync', host: '192.168.1.50', token: 'PIN123' }))
    ).toEqual({
      url: 'http://192.168.1.50:4500',
      pin: 'PIN123',
    });
  });

  it('rejects invalid, empty, wrong-app, or unsafe-scheme QR payloads', () => {
    expect(parseSyncQrPayload('')).toBeNull();
    expect(parseSyncQrPayload('https://example.com')).toBeNull();
    expect(parseSyncQrPayload(JSON.stringify({ app: 'other-app', url: 'http://1.2.3.4:4500', pin: '1234' }))).toBeNull();
    expect(parseSyncQrPayload(JSON.stringify({ app: 'billing-sync', url: 'javascript:alert(1)', pin: '1234' }))).toBeNull();
    expect(parseSyncQrPayload(JSON.stringify({ app: 'billing-sync', url: 'http://1.2.3.4:4500', pin: '' }))).toBeNull();
  });
});
