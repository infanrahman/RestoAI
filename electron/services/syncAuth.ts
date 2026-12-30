import { randomBytes, timingSafeEqual, createHash } from 'crypto';
import fs from 'fs';
import path from 'path';

/** Header clients must send on /api/sync/pull and /api/sync/push. */
export const SYNC_TOKEN_HEADER = 'x-sync-token';

// Unambiguous alphabet (no 0/O, 1/I/L) so the token is easy to type on a tablet.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const TOKEN_LENGTH = 12;

/** Generate a random pairing token, e.g. "K7QM-3XRP-9TWA". */
export function generateSyncToken(): string {
  const bytes = randomBytes(TOKEN_LENGTH);
  let out = '';
  for (let i = 0; i < TOKEN_LENGTH; i++) {
    out += ALPHABET[bytes[i] % ALPHABET.length];
    if (i % 4 === 3 && i < TOKEN_LENGTH - 1) out += '-';
  }
  return out;
}

/** Normalise user input: strip separators/whitespace and uppercase. */
export function normalizeSyncToken(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

/**
 * Constant-time comparison of a presented token against the expected one.
 * Both sides are hashed first so lengths always match and no length info leaks.
 */
export function verifySyncToken(presented: unknown, expected: string): boolean {
  const a = normalizeSyncToken(presented);
  const b = normalizeSyncToken(expected);
  if (!a || !b) return false;
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** Load the persisted token from `<dir>/sync-token.json`, creating one if missing. */
export function loadOrCreateSyncToken(dir: string): string {
  const file = path.join(dir, 'sync-token.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof parsed?.token === 'string' && normalizeSyncToken(parsed.token).length >= 8) {
      return parsed.token;
    }
  } catch {
    // Missing or unreadable file: fall through and create a new token.
  }
  return saveSyncToken(dir, generateSyncToken());
}

export function saveSyncToken(dir: string, token: string): string {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'sync-token.json'), JSON.stringify({ token, createdAt: new Date().toISOString() }), {
    encoding: 'utf8',
    mode: 0o600,
  });
  return token;
}
