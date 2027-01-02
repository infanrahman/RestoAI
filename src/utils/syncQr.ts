export interface SyncQrCredentials {
  url: string;
  pin: string;
}

const SYNC_QR_APP_ID = 'billing-sync';

export function normalizeSyncHostUrl(rawUrl: string, defaultPort = 4500): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';

  // Reject unsafe schemes explicitly
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    return '';
  }

  let candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    if (!parsed.hostname) return '';
    if (!parsed.port && !/^https?:\/\//i.test(trimmed)) {
      parsed.port = String(defaultPort);
    }
    candidate = `${parsed.protocol}//${parsed.host}`;
  } catch {
    return '';
  }

  return candidate.replace(/\/+$/, '');
}

export function buildSyncQrPayload(lanIpOrUrl: string, pin: string, port = 4500): string {
  const url = normalizeSyncHostUrl(lanIpOrUrl, port);
  const trimmedPin = pin.trim();
  if (!url || !trimmedPin) return '';
  return JSON.stringify({
    app: SYNC_QR_APP_ID,
    url,
    pin: trimmedPin,
  });
}

export function parseSyncQrPayload(raw: string): SyncQrCredentials | null {
  const text = (raw || '').trim();
  if (!text) return null;

  // 1. JSON format: {"app":"billing-sync","url":"http://192.168.1.109:4500","pin":"..."}
  if (text.startsWith('{')) {
    try {
      const obj = JSON.parse(text) as Record<string, unknown>;
      if (obj.app && obj.app !== SYNC_QR_APP_ID) return null;
      const rawUrl = typeof obj.url === 'string' ? obj.url : typeof obj.host === 'string' ? obj.host : '';
      const rawPin = typeof obj.pin === 'string' ? obj.pin : typeof obj.token === 'string' ? obj.token : '';
      const url = normalizeSyncHostUrl(rawUrl);
      const pin = rawPin.trim();
      if (!url || !pin) return null;
      return { url, pin };
    } catch {
      return null;
    }
  }

  // 2. URI format: billing-sync://pair?url=http://192.168.1.109:4500&pin=...
  if (/^billing-sync:\/\//i.test(text)) {
    try {
      const parsed = new URL(text);
      const rawUrl = parsed.searchParams.get('url') || parsed.searchParams.get('host') || '';
      const rawPin = parsed.searchParams.get('pin') || parsed.searchParams.get('token') || '';
      const url = normalizeSyncHostUrl(rawUrl);
      const pin = rawPin.trim();
      if (!url || !pin) return null;
      return { url, pin };
    } catch {
      return null;
    }
  }

  return null;
}
