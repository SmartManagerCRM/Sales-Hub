import { b64, unb64 } from './util';

/**
 * Credential vault primitives: AES-256-GCM with a key held in a Worker secret (never in D1).
 * `aad` binds the ciphertext to its owner (business + connection), so a ciphertext copied to another
 * row or tenant fails authentication.
 */
async function importKey(keyB64: string | undefined): Promise<CryptoKey> {
  if (!keyB64) throw new Error('CREDENTIAL_ENCRYPTION_KEY is not configured');
  const raw = unb64(keyB64);
  if (raw.length !== 32) throw new Error('CREDENTIAL_ENCRYPTION_KEY must be 32 bytes, base64-encoded');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptJson(keyB64: string | undefined, value: unknown, aad: string) {
  const key = await importKey(keyB64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(value));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) }, key, data);
  return { ciphertext: b64(ct), iv: b64(iv) };
}

export async function decryptJson<T = Record<string, string>>(keyB64: string | undefined, ciphertext: string, iv: string, aad: string): Promise<T> {
  const key = await importKey(keyB64);
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: unb64(iv), additionalData: new TextEncoder().encode(aad) }, key, unb64(ciphertext));
  return JSON.parse(new TextDecoder().decode(pt)) as T;
}

// ── password hashing: PBKDF2-SHA256, 100k iterations (Workers' maximum), per-user salt ──
const ITER = 100_000;
async function pbkdf2(password: string, salt: Uint8Array<ArrayBuffer>, iter: number) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, k, 256));
}
export async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const h = await pbkdf2(password, salt, ITER);
  return `pbkdf2$${ITER}$${b64(salt)}$${b64(h)}`;
}
export async function verifyPassword(password: string, stored: string | null) {
  if (!stored) return false;
  const [scheme, iter, salt, hash] = stored.split('$');
  if (scheme !== 'pbkdf2') return false;
  const h = await pbkdf2(password, unb64(salt), Number(iter));
  const exp = unb64(hash);
  if (h.length !== exp.length) return false;
  let r = 0;
  for (let i = 0; i < h.length; i++) r |= h[i] ^ exp[i];
  return r === 0;
}
