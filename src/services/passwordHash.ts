// Password hashing helper.
// Uses the native Web Crypto PBKDF2 (fast, runs outside the UI thread work of JS crypto).
// Falls back to node-forge only when Web Crypto is not available.
// Output format is identical to forge.pkcs5.pbkdf2 + forge.util.encode64:
//   base64( PBKDF2-SHA256(utf8(password), utf8(salt), iterations, 32 bytes) )

// node-forge is loaded only when Web Crypto is missing, so it stays out of the main bundle.
const forgeFallback = async (
  password: string,
  salt: string,
  iterations: number
): Promise<string> => {
  const mod: any = await import('node-forge');
  const forge = mod.default ?? mod;
  return forge.util.encode64(
    forge.pkcs5.pbkdf2(password, salt, iterations, 32, forge.md.sha256.create())
  );
};

const toBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(
      null,
      Array.from(bytes.subarray(i, i + chunk)) as unknown as number[]
    );
  }
  return btoa(binary);
};

export const derivePasswordHash = async (
  password: string,
  salt: string,
  iterations: number
): Promise<string> => {
  const subtle = typeof crypto !== 'undefined' ? crypto.subtle : undefined;
  if (!subtle) return forgeFallback(password, salt, iterations);

  try {
    const encoder = new TextEncoder();
    const keyMaterial = await subtle.importKey(
      'raw',
      encoder.encode(password),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const bits = await subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: encoder.encode(salt),
        iterations,
        hash: 'SHA-256',
      },
      keyMaterial,
      32 * 8
    );
    return toBase64(new Uint8Array(bits));
  } catch (error) {
    console.error('Web Crypto PBKDF2 failed, using node-forge fallback:', error);
    return forgeFallback(password, salt, iterations);
  }
};
