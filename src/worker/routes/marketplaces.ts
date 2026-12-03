import { get, post, patch, del } from '../router';
import { HttpError, bad, notFound, readJson, validate } from '../lib/http';
import { all, first, run, batch, stmt } from '../lib/db';
import { audit, integrationLog } from '../lib/log';
import { encryptJson } from '../lib/crypto';
import { nowIso, randomToken, safeJson, uuid } from '../lib/util';
import { CONNECTION_METHODS } from '../../shared/constants';
import { buildConnector, directory, getConnection, moduleFor, type ConnectionRow } from '../integrations/core/integration-manager';
import { splitFields, testConnection } from '../integrations/core/connection-validator';
import { credentialPresence, deleteCredentials, saveCredentials, webhookSecretAad } from '../integrations/core/credential-vault';
import { MIN_POLL_SEC, syncConnection } from '../integrations/core/synchronization-engine';
import type { Ctx } from '../env';

const view = async (ctx: Ctx, c: any) => {
  const { connector } = await buildConnector(ctx.env, c, false);
  const branches = await all<any>(ctx.env, `SELECT mb.branch_id, mb.external_branch_id, mb.external_merchant_id, b.name branch_name FROM marketplace_branches mb JOIN branches b ON b.id=mb.branch_id WHERE mb.connection_id=?`, c.id);
  const settings = safeJson<Record<string, string>>(c.settings_json, {});
  return {
    id: c.id, marketplaceId: c.marketplace_id, method: c.method, name: c.name, status: c.status, testOk: !!c.test_ok,
    pollingEnabled: !!c.polling_enabled, pollIntervalSec: c.poll_interval_sec, lastSyncAt: c.last_sync_at, lastSuccessAt: c.last_success_at, lastTestedAt: c.last_tested_at,
    errorCount: c.error_count, consecutiveFailures: c.consecutive_failures, lastError: c.last_error, createdAt: c.created_at,
    settings, // non-secret only
    secretFields: c.method === 'manual' ? [] : await credentialPresence(ctx.env, c.business_id, c.id), // names only, never values
    capabilities: [...connector.capabilities], hasWebhook: !!c.webhook_secret_enc, webhookUrl: c.webhook_secret_enc ? `${ctx.url.origin}/api/webhooks/${c.id}` : null,
    branches, ordersToday: c.orders_today, salesToday: c.sales_today
  };
};

get('/api/marketplaces/directory', async (ctx) => {
  const dir = await directory(ctx.env);
  const conns = await all<any>(ctx.env, `SELECT marketplace_id, status, id FROM marketplace_connections WHERE business_id=?`, ctx.businessId);
  const links = await all<any>(ctx.env, `SELECT c.marketplace_id, COUNT(DISTINCT mb.branch_id) n FROM marketplace_branches mb JOIN marketplace_connections c ON c.id=mb.connection_id WHERE c.business_id=? GROUP BY c.marketplace_id`, ctx.businessId);
  return {
    marketplaces: dir.filter((d) => d.enabled).map((d) => ({
      ...d,
      connections: conns.filter((c) => c.marketplace_id === d.id).length,
      active: conns.filter((c) => c.marketplace_id === d.id && c.status === 'active').length,
      branches: links.find((l) => l.marketplace_id === d.id)?.n ?? 0
    }))
  };
}, { perm: 'marketplaces.view' });

get('/api/connections', async (ctx) => {
  const rows = await all<any>(ctx.env, `SELECT c.*,
    (SELECT COUNT(*) FROM orders o WHERE o.connection_id=c.id AND o.placed_at>=?) orders_today,
    (SELECT COALESCE(SUM(total),0) FROM orders o WHERE o.connection_id=c.id AND o.placed_at>=? AND o.status<>'cancelled') sales_today
    FROM marketplace_connections c WHERE c.business_id=? ORDER BY c.created_at DESC`, new Date().toISOString().slice(0, 10), new Date().toISOString().slice(0, 10), ctx.businessId);
  return { connections: await Promise.all(rows.map((r) => view(ctx, r))) };
}, { perm: 'marketplaces.view' });

async function loadOwned(ctx: Ctx): Promise<ConnectionRow> {
  const c = await getConnection(ctx.env, ctx.businessId!, ctx.params.id);
  if (!c) throw notFound();
  return c;
}
async function validBranches(ctx: Ctx, list: any): Promise<{ branchId: string; externalBranchId?: string; externalMerchantId?: string }[]> {
  if (!Array.isArray(list) || !list.length) throw new HttpError(422, 'validation_failed', 'At least one branch is required', { branches: 'required' });
  const out = list.slice(0, 50).map((x: any) => ({ branchId: String(x.branchId ?? ''), externalBranchId: x.externalBranchId ? String(x.externalBranchId).slice(0, 80) : undefined, externalMerchantId: x.externalMerchantId ? String(x.externalMerchantId).slice(0, 80) : undefined }));
  const ids = [...new Set(out.map((o) => o.branchId))];
  const found = await all(ctx.env, `SELECT id FROM branches WHERE business_id=? AND status='active' AND id IN (${ids.map(() => '?').join(',')})`, ctx.businessId, ...ids);
  if (found.length !== ids.length) throw bad('invalid_branch');
  return out;
}

post('/api/connections', async (ctx) => {
  const b = await readJson(ctx);
  const v = validate(b, { marketplaceId: { required: true, max: 40 }, method: { required: true, enum: CONNECTION_METHODS }, name: { max: 120 } });
  const def = (await directory(ctx.env)).find((d) => d.id === v.marketplaceId && d.enabled);
  if (!def) throw notFound('marketplace_not_found');
  if (!moduleFor(v.marketplaceId).methods.some((m) => m.method === v.method)) throw bad('method_not_supported');
  const mod = moduleFor(v.marketplaceId).methods.find((m) => m.method === 'smart_connector');
  if (v.method === 'smart_connector' && !(mod && 'mechanisms' in mod && mod.mechanisms.some((m) => m.status === 'available')))
    throw new HttpError(422, 'smart_connector_unavailable', 'No smart-connector mechanism is currently available for this marketplace.');
  const branches = await validBranches(ctx, b.branches);
  const { settings, secrets, errors } = splitFields(v.marketplaceId, v.method, b.fields ?? {});
  if (Object.keys(errors).length) throw new HttpError(422, 'validation_failed', 'Invalid connection fields', errors);

  const id = uuid(), now = nowIso();
  const hasWebhook = v.method !== 'manual';
  const webhookSecret = hasWebhook ? randomToken(32) : null;
  const enc = webhookSecret ? await encryptJson(ctx.env.CREDENTIAL_ENCRYPTION_KEY, { s: webhookSecret }, webhookSecretAad(ctx.businessId!, id)) : null;
  const status = v.method === 'manual' ? 'active' : v.method === 'smart_connector' ? 'pending' : 'draft';
  await batch(ctx.env, [
    stmt(ctx.env, `INSERT INTO marketplace_connections(id,business_id,marketplace_id,method,name,status,settings_json,webhook_secret_enc,test_ok,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)`,
      id, ctx.businessId, v.marketplaceId, v.method, v.name ?? def.name, status, JSON.stringify(settings), enc ? `${enc.ciphertext}.${enc.iv}` : null, 0, now),
    ...branches.map((br) => stmt(ctx.env, 'INSERT OR IGNORE INTO marketplace_branches(id,connection_id,business_id,branch_id,external_branch_id,external_merchant_id) VALUES(?,?,?,?,?,?)', uuid(), id, ctx.businessId, br.branchId, br.externalBranchId ?? null, br.externalMerchantId ?? null))
  ]);
  if (Object.keys(secrets).length) await saveCredentials(ctx.env, ctx.businessId!, id, secrets);
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'connection.created', 'connection', id, `${v.marketplaceId}/${v.method}`);
  // The webhook secret is returned exactly once.
  return { ok: true, id, webhookSecret, webhookUrl: hasWebhook ? `${ctx.url.origin}/api/webhooks/${id}` : null };
}, { perm: 'marketplaces.manage' });

post('/api/connections/:id/test', async (ctx) => {
  const c = await loadOwned(ctx);
  const r = await testConnection(ctx.env, c);
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'connection.tested', 'connection', c.id, r.ok ? 'ok' : 'failed');
  return r;
}, { perm: 'marketplaces.manage' });

post('/api/connections/:id/activate', async (ctx) => {
  const c = await loadOwned(ctx);
  const b = await readJson(ctx);
  if (c.method === 'smart_connector' && !c.test_ok) throw new HttpError(409, 'not_verified', 'Waiting for the first signed webhook; the connection cannot be activated before it is verified.');
  if (c.method !== 'manual' && c.method !== 'smart_connector' && !c.test_ok) throw new HttpError(409, 'not_verified', 'Run a successful connection test before activating.');
  const { connector } = await buildConnector(ctx.env, c, false);
  let polling = 0, interval = c.poll_interval_sec;
  if (b.pollingEnabled && (c.method === 'api' || c.method === 'client_credentials')) {
    if (!connector.capabilities.has('fetchOrders')) throw new HttpError(422, 'polling_unavailable', 'Polling is unavailable: no orders endpoint is configured for this marketplace. Use webhooks or manual entry.');
    interval = Math.max(MIN_POLL_SEC, Math.min(86400, Number(b.pollIntervalSec) || 300));
    polling = 1;
  }
  await run(ctx.env, `UPDATE marketplace_connections SET status='active', polling_enabled=?, poll_interval_sec=?, next_sync_at=?, consecutive_failures=0 WHERE id=?`, polling, interval, polling ? nowIso() : null, c.id);
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'connection.activated', 'connection', c.id);
  return { ok: true };
}, { perm: 'marketplaces.manage' });

patch('/api/connections/:id', async (ctx) => {
  const c = await loadOwned(ctx);
  const b = await readJson(ctx);
  const v = validate(b, { name: { max: 120 }, pollIntervalSec: { type: 'number', min: MIN_POLL_SEC, max: 86400 }, status: { enum: ['active', 'paused'] as const } });
  const stmts = [stmt(ctx.env, 'UPDATE marketplace_connections SET name=COALESCE(?,name), poll_interval_sec=COALESCE(?,poll_interval_sec) WHERE id=?', v.name ?? null, v.pollIntervalSec ?? null, c.id)];
  if (v.status === 'paused') stmts.push(stmt(ctx.env, `UPDATE marketplace_connections SET status='paused', polling_enabled=0 WHERE id=?`, c.id));
  if (v.status === 'active') {
    if (c.method !== 'manual' && !c.test_ok) throw new HttpError(409, 'not_verified');
    stmts.push(stmt(ctx.env, `UPDATE marketplace_connections SET status='active' WHERE id=?`, c.id));
  }
  if ('pollingEnabled' in b) {
    const { connector } = await buildConnector(ctx.env, c, false);
    if (b.pollingEnabled && !connector.capabilities.has('fetchOrders')) throw new HttpError(422, 'polling_unavailable');
    if (b.pollingEnabled && !c.test_ok) throw new HttpError(409, 'not_verified');
    stmts.push(stmt(ctx.env, 'UPDATE marketplace_connections SET polling_enabled=?, next_sync_at=? WHERE id=?', b.pollingEnabled ? 1 : 0, b.pollingEnabled ? nowIso() : null, c.id));
  }
  if (Array.isArray(b.branches)) {
    const brs = await validBranches(ctx, b.branches);
    stmts.push(stmt(ctx.env, 'DELETE FROM marketplace_branches WHERE connection_id=?', c.id));
    for (const br of brs) stmts.push(stmt(ctx.env, 'INSERT OR IGNORE INTO marketplace_branches(id,connection_id,business_id,branch_id,external_branch_id,external_merchant_id) VALUES(?,?,?,?,?,?)', uuid(), c.id, ctx.businessId, br.branchId, br.externalBranchId ?? null, br.externalMerchantId ?? null));
  }
  if (b.fields && c.method !== 'manual') {
    // Updating credentials: blank secret fields keep their stored value. Changing them invalidates the previous test.
    const { settings, secrets, errors } = splitFields(c.marketplace_id, c.method, { ...safeJson(c.settings_json, {}), ...b.fields });
    const existing = await (await import('../integrations/core/credential-vault')).loadCredentials(ctx.env, ctx.businessId!, c.id).catch(() => ({}));
    const merged = { ...existing, ...secrets };
    const missing = Object.entries(errors).filter(([k]) => !(k in merged) && !(k in settings));
    if (missing.length) throw new HttpError(422, 'validation_failed', 'Invalid connection fields', Object.fromEntries(missing));
    stmts.push(stmt(ctx.env, `UPDATE marketplace_connections SET settings_json=?, test_ok=0, status=CASE WHEN status='active' THEN 'pending' ELSE status END, polling_enabled=0 WHERE id=?`, JSON.stringify(settings), c.id));
    await saveCredentials(ctx.env, ctx.businessId!, c.id, merged);
  }
  await batch(ctx.env, stmts);
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'connection.updated', 'connection', c.id);
  return { ok: true };
}, { perm: 'marketplaces.manage' });

post('/api/connections/:id/sync', async (ctx) => {
  const c = await loadOwned(ctx);
  if (c.status === 'paused' || c.status === 'draft') throw new HttpError(409, 'connection_inactive');
  const r = await syncConnection(ctx.env, c, 'manual');
  return r;
}, { perm: 'marketplaces.manage' });

post('/api/connections/:id/rotate-webhook-secret', async (ctx) => {
  const c = await loadOwned(ctx);
  if (c.method === 'manual') throw bad('no_webhook');
  const secret = randomToken(32);
  const enc = await encryptJson(ctx.env.CREDENTIAL_ENCRYPTION_KEY, { s: secret }, webhookSecretAad(ctx.businessId!, c.id));
  await run(ctx.env, 'UPDATE marketplace_connections SET webhook_secret_enc=? WHERE id=?', `${enc.ciphertext}.${enc.iv}`, c.id);
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'connection.webhook_rotated', 'connection', c.id);
  return { ok: true, webhookSecret: secret, webhookUrl: `${ctx.url.origin}/api/webhooks/${c.id}` };
}, { perm: 'marketplaces.manage' });

get('/api/connections/:id/logs', async (ctx) => {
  const c = await loadOwned(ctx);
  return { logs: await all(ctx.env, 'SELECT level,event,message,created_at FROM integration_logs WHERE connection_id=? ORDER BY created_at DESC LIMIT 50', c.id) };
}, { perm: 'marketplaces.manage' });

del('/api/connections/:id', async (ctx) => {
  const c = await loadOwned(ctx);
  const hasOrders = await first(ctx.env, 'SELECT 1 x FROM orders WHERE connection_id=? LIMIT 1', c.id);
  if (hasOrders) {
    await run(ctx.env, `UPDATE marketplace_connections SET status='paused', polling_enabled=0, test_ok=0, webhook_secret_enc=NULL, next_sync_at=NULL WHERE id=?`, c.id);
    await deleteCredentials(ctx.env, c.id);
  } else await run(ctx.env, 'DELETE FROM marketplace_connections WHERE id=?', c.id);
  try { const { connector } = await buildConnector(ctx.env, c, false); await connector.disconnect(); } catch { /* best effort */ }
  await integrationLog(ctx.env, c.business_id, c.id, 'info', 'disconnected', 'Connection removed by user');
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'connection.removed', 'connection', c.id);
  return { ok: true, retained: !!hasOrders };
}, { perm: 'marketplaces.manage' });
