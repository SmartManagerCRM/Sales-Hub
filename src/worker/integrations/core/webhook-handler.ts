import type { Ctx } from '../../env';
import { HttpError, json } from '../../lib/http';
import { first, run } from '../../lib/db';
import { decryptJson } from '../../lib/crypto';
import { rateLimit } from '../../lib/ratelimit';
import { bump, integrationLog } from '../../lib/log';
import { hmacSha256Hex, nowIso, timingSafeEqual } from '../../lib/util';
import { definitionConfig, effectiveMapping, type ConnectionRow } from './integration-manager';
import { webhookSecretAad } from './credential-vault';
import { ingestPayload } from './order-store';

/**
 * POST /api/webhooks/:connectionId
 * Auth: `X-SMH-Signature: sha256=<hex HMAC of the raw body>` (or a static token header when the sender cannot sign).
 * Idempotent: redelivery of the same order never creates a second record.
 */
export async function handleWebhook(ctx: Ctx): Promise<Response> {
  const { env, req } = ctx;
  const id = ctx.params.id;
  await rateLimit(env, `wh:${id}`, 600, 60);
  const conn = await first<ConnectionRow>(env, 'SELECT * FROM marketplace_connections WHERE id=?', id);
  // Uniform response for unknown / unusable connections: do not leak existence.
  if (!conn || conn.method === 'manual' || !conn.webhook_secret_enc || ['draft', 'paused'].includes(conn.status)) throw new HttpError(404, 'not_found');
  const raw = await req.text();
  if (raw.length > 512_000) throw new HttpError(413, 'payload_too_large');

  const cfg = await definitionConfig(env, conn.marketplace_id);
  const secret = (await decryptJson<{ s: string }>(env.CREDENTIAL_ENCRYPTION_KEY, conn.webhook_secret_enc.split('.')[0], conn.webhook_secret_enc.split('.')[1], webhookSecretAad(conn.business_id, conn.id))).s;
  const sigHeader = (cfg.webhook?.signatureHeader ?? 'x-smh-signature').toLowerCase();
  const tokenHeader = (cfg.webhook?.tokenHeader ?? 'x-smh-token').toLowerCase();
  const sig = (req.headers.get(sigHeader) ?? '').replace(/^sha256=/i, '');
  const tok = req.headers.get(tokenHeader) ?? '';
  const sigOk = !!sig && timingSafeEqual(sig.toLowerCase(), await hmacSha256Hex(secret, raw));
  const tokOk = !!tok && timingSafeEqual(tok, secret);
  if (!sigOk && !tokOk) {
    await integrationLog(env, conn.business_id, conn.id, 'warn', 'webhook_rejected', 'Invalid or missing signature');
    throw new HttpError(401, 'invalid_signature');
  }
  let payload: unknown;
  try { payload = JSON.parse(raw); } catch { throw new HttpError(400, 'invalid_json'); }

  await bump(env, 'webhooks');
  const summary = await ingestPayload(env, conn, payload, effectiveMapping(conn.marketplace_id, cfg), 'webhook');
  const now = nowIso();
  // An authentic signed delivery is real proof of connectivity: only now is a webhook connection "active".
  await run(env, `UPDATE marketplace_connections SET last_sync_at=?, last_success_at=CASE WHEN ?=0 THEN ? ELSE last_success_at END, test_ok=1,
    status=CASE WHEN status IN ('pending','error','expired') THEN 'active' ELSE status END, consecutive_failures=0, last_error=CASE WHEN ?=0 THEN NULL ELSE last_error END WHERE id=?`,
    now, summary.errors.length ? 1 : 0, now, summary.errors.length ? 1 : 0, conn.id);
  if (summary.errors.length) {
    await integrationLog(env, conn.business_id, conn.id, 'warn', 'webhook_ingest_errors', summary.errors.slice(0, 3).join('; '));
    await run(env, 'UPDATE marketplace_connections SET error_count=error_count+1, last_error=? WHERE id=?', summary.errors[0].slice(0, 300), conn.id);
  }
  return json({ ok: summary.errors.length === 0, ...summary }, summary.errors.length && !summary.created && !summary.duplicates ? 422 : 200);
}
