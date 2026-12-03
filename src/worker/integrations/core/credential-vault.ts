import type { Env } from '../../env';
import { decryptJson, encryptJson } from '../../lib/crypto';
import { first, run } from '../../lib/db';
import { nowIso, uuid } from '../../lib/util';

const aad = (businessId: string, connectionId: string) => `mc:${businessId}:${connectionId}`;

export async function saveCredentials(env: Env, businessId: string, connectionId: string, creds: Record<string, string>) {
  const { ciphertext, iv } = await encryptJson(env.CREDENTIAL_ENCRYPTION_KEY, creds, aad(businessId, connectionId));
  await run(env, `INSERT INTO marketplace_credentials(id,connection_id,business_id,ciphertext,iv,updated_at) VALUES(?,?,?,?,?,?)
    ON CONFLICT(connection_id) DO UPDATE SET ciphertext=excluded.ciphertext, iv=excluded.iv, updated_at=excluded.updated_at`,
    uuid(), connectionId, businessId, ciphertext, iv, nowIso());
}

export async function loadCredentials(env: Env, businessId: string, connectionId: string): Promise<Record<string, string>> {
  const row = await first<{ ciphertext: string; iv: string }>(env, 'SELECT ciphertext, iv FROM marketplace_credentials WHERE connection_id=? AND business_id=?', connectionId, businessId);
  if (!row) return {};
  return decryptJson(env.CREDENTIAL_ENCRYPTION_KEY, row.ciphertext, row.iv, aad(businessId, connectionId));
}

/** Which secret fields exist — the only thing ever sent to the browser. */
export async function credentialPresence(env: Env, businessId: string, connectionId: string): Promise<string[]> {
  try { return Object.keys(await loadCredentials(env, businessId, connectionId)); } catch { return []; }
}

export async function deleteCredentials(env: Env, connectionId: string) {
  await run(env, 'DELETE FROM marketplace_credentials WHERE connection_id=?', connectionId);
}

export const webhookSecretAad = (businessId: string, connectionId: string) => `wh:${businessId}:${connectionId}`;
