import { get, post, patch } from '../router';
import { HttpError, bad, notFound, readJson, validate } from '../lib/http';
import { all, first, run } from '../lib/db';
import { autoBindAll, autoBindForBusiness, bindLicense } from '../lib/license';
import { audit } from '../lib/log';
import { addSeconds, nowIso, randomToken, safeJson, sha256Hex, uuid } from '../lib/util';
import type { DefinitionConfig } from '../integrations/core/types';

const TABLES = ['users', 'businesses', 'branches', 'marketplace_connections', 'orders', 'order_items', 'order_status_history', 'customers', 'products', 'drivers', 'deliveries', 'notifications', 'integration_logs', 'audit_logs', 'synchronization_jobs'];

get('/api/admin/overview', async (ctx) => {
  const res = await ctx.env.DB.batch(TABLES.map((t) => ctx.env.DB.prepare(`SELECT COUNT(*) n FROM ${t}`)));
  const counts = TABLES.map((t, i) => ({ t, n: (res[i].results?.[0] as any)?.n ?? 0 }));
  const day = nowIso().slice(0, 10);
  const [lic, conn, errors, usage, orders24] = await Promise.all([
    all<any>(ctx.env, 'SELECT status, COUNT(*) n FROM licenses GROUP BY status'),
    all<any>(ctx.env, 'SELECT status, COUNT(*) n FROM marketplace_connections GROUP BY status'),
    first<any>(ctx.env, `SELECT COUNT(*) n FROM integration_logs WHERE level='error' AND created_at>?`, addSeconds(nowIso(), -86400)),
    all<any>(ctx.env, 'SELECT day, metric, value FROM usage_counters WHERE day>=? ORDER BY day', addSeconds(nowIso(), -6 * 86400).slice(0, 10)),
    first<any>(ctx.env, `SELECT COUNT(*) n FROM orders WHERE created_at>?`, addSeconds(nowIso(), -86400))
  ]);
  let dbBytes: number | null = null;
  try { dbBytes = (await first<any>(ctx.env, 'SELECT (SELECT page_count FROM pragma_page_count()) * (SELECT page_size FROM pragma_page_size()) b'))?.b ?? null; } catch { /* not exposed everywhere */ }
  const rows = counts.reduce((s, c) => s + c.n, 0);
  return {
    tables: counts, totalRows: rows, dbBytes, licenses: lic, connections: conn, errors24h: errors?.n ?? 0, orders24h: orders24?.n ?? 0, usage, today: day,
    limits: { d1StorageBytes: 5 * 1024 ** 3, d1RowsReadPerDay: 5_000_000, d1RowsWrittenPerDay: 100_000, workerRequestsPerDay: 100_000, cronTriggers: 5 },
    note: 'Exact request and D1 read/write usage is only available in the Cloudflare dashboard (Workers & Pages → Metrics, D1 → Metrics). The counters shown here count background activity inside this app.'
  };
}, { guard: 'platform' });

get('/api/admin/businesses', async (ctx) => ({
  businesses: await all(ctx.env, `SELECT b.id, b.name, b.category, b.city, b.country, b.created_at, u.email owner_email, u.name owner_name, u.last_login_at, l.id license_id, l.status license_status, l.key_hint,
    (SELECT COUNT(*) FROM business_members m WHERE m.business_id=b.id AND m.status='active') users,
    (SELECT COUNT(*) FROM marketplace_connections c WHERE c.business_id=b.id) connections,
    (SELECT COUNT(*) FROM orders o WHERE o.business_id=b.id) orders
    FROM businesses b JOIN users u ON u.id=b.owner_user_id LEFT JOIN licenses l ON l.business_id=b.id ORDER BY b.created_at DESC LIMIT 200`)
}), { guard: 'platform' });

get('/api/admin/licenses', async (ctx) => ({
  licenses: await all(ctx.env, `SELECT l.id, l.key_hint, l.status, l.max_branches, l.max_users, l.max_devices, l.issued_to_email, l.notes, l.activated_at, l.revoked_at, l.created_at, b.name business_name
    FROM licenses l LEFT JOIN businesses b ON b.id=l.business_id ORDER BY l.created_at DESC LIMIT 300`)
}), { guard: 'platform' });

const genKey = () => 'SMH-' + Array.from({ length: 4 }, () => randomToken(4).replace(/[^A-Za-z0-9]/g, 'X').slice(0, 4).toUpperCase().padEnd(4, 'X')).join('-');

post('/api/admin/licenses', async (ctx) => {
  const raw = await readJson(ctx);
  const v = validate(raw, { maxBranches: { type: 'number', min: 1, max: 1000 }, maxUsers: { type: 'number', min: 1, max: 1000 }, maxDevices: { type: 'number', min: 1, max: 1000 }, issuedToEmail: { type: 'email' }, notes: { max: 300 }, count: { type: 'number', min: 1, max: 20 } });
  const keys: string[] = []; const bound: string[] = [];
  const targetBiz: string | undefined = raw.businessId ? String(raw.businessId) : undefined;
  if (targetBiz && (!(await first(ctx.env, 'SELECT 1 x FROM businesses WHERE id=?', targetBiz)) || (v.count ?? 1) !== 1)) throw bad('invalid_business');
  for (let i = 0; i < (v.count ?? 1); i++) {
    const key = genKey();
    await run(ctx.env, 'INSERT INTO licenses(id,key_hash,key_hint,status,max_branches,max_users,max_devices,issued_to_email,notes,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
      uuid(), await sha256Hex(key), key.slice(-4), 'unused', v.maxBranches ?? 3, v.maxUsers ?? 10, v.maxDevices ?? 10, v.issuedToEmail?.toLowerCase() ?? null, v.notes ?? null, nowIso());
    keys.push(key);
    const row = await first<any>(ctx.env, 'SELECT id FROM licenses WHERE key_hash=?', await sha256Hex(key));
    // Direct assignment, or activation for an existing account that registered with the e-mail the key was issued to.
    if (targetBiz) { if (await bindLicense(ctx.env, row.id, targetBiz, ctx.user!.id)) bound.push(targetBiz); }
    else if (v.issuedToEmail) {
      const biz = await first<any>(ctx.env, `SELECT b.id FROM businesses b JOIN users u ON u.id=b.owner_user_id WHERE (lower(u.email)=? OR lower(b.email)=?) AND NOT EXISTS (SELECT 1 FROM licenses l WHERE l.business_id=b.id) LIMIT 1`, v.issuedToEmail.toLowerCase(), v.issuedToEmail.toLowerCase());
      if (biz && (await bindLicense(ctx.env, row.id, biz.id, ctx.user!.id))) bound.push(biz.id);
    }
  }
  await audit(ctx.env, null, ctx.user!.id, 'admin.license.issued', 'license', undefined, `${keys.length} key(s)`);
  return { ok: true, keys, activated: bound.length }; // plaintext keys are shown once; only hashes are stored
}, { guard: 'platform' });

patch('/api/admin/licenses/:id', async (ctx) => {
  const l = await first<any>(ctx.env, 'SELECT * FROM licenses WHERE id=?', ctx.params.id);
  if (!l) throw notFound();
  const b = await readJson(ctx);
  const v = validate(b, { status: { enum: ['active', 'revoked'] as const }, maxBranches: { type: 'number', min: 1, max: 1000 }, maxUsers: { type: 'number', min: 1, max: 1000 }, maxDevices: { type: 'number', min: 1, max: 1000 } });
  let status = l.status;
  if (v.status === 'revoked') status = 'revoked';
  if (v.status === 'active') status = l.business_id ? 'active' : 'unused';
  await run(ctx.env, 'UPDATE licenses SET status=?, revoked_at=?, max_branches=COALESCE(?,max_branches), max_users=COALESCE(?,max_users), max_devices=COALESCE(?,max_devices) WHERE id=?',
    status, status === 'revoked' ? nowIso() : null, v.maxBranches ?? null, v.maxUsers ?? null, v.maxDevices ?? null, l.id);
  if (b.unbind && l.status !== 'revoked') await run(ctx.env, `UPDATE licenses SET business_id=NULL, status='unused', activated_at=NULL WHERE id=?`, l.id);
  await audit(ctx.env, l.business_id, ctx.user!.id, 'admin.license.updated', 'license', l.id, status);
  return { ok: true };
}, { guard: 'platform' });

/** Assign a free license to a specific business (e.g. when the customer registered with a different e-mail). */
post('/api/admin/licenses/:id/assign', async (ctx) => {
  const { businessId } = validate(await readJson(ctx), { businessId: { required: true } });
  const l = await first<any>(ctx.env, 'SELECT * FROM licenses WHERE id=?', ctx.params.id);
  if (!l) throw notFound();
  if (l.status === 'revoked') throw new HttpError(409, 'license_revoked');
  if (l.business_id) throw new HttpError(409, 'license_in_use');
  if (!(await first(ctx.env, 'SELECT 1 x FROM businesses WHERE id=?', businessId))) throw notFound('business_not_found');
  if (!(await bindLicense(ctx.env, l.id, businessId, ctx.user!.id))) throw new HttpError(409, 'business_already_licensed');
  return { ok: true };
}, { guard: 'platform' });

/** Activate every free license whose e-mail matches an unlicensed business. */
post('/api/admin/licenses/sync', async (ctx) => ({ ok: true, activated: await autoBindAll(ctx.env) }), { guard: 'platform' });

get('/api/admin/connections', async (ctx) => ({
  connections: await all(ctx.env, `SELECT c.id, c.marketplace_id, c.method, c.status, c.test_ok, c.error_count, c.consecutive_failures, c.last_error, c.last_success_at, c.polling_enabled, b.name business_name
    FROM marketplace_connections c JOIN businesses b ON b.id=c.business_id ORDER BY (c.status IN ('error','expired')) DESC, c.created_at DESC LIMIT 300`)
}), { guard: 'platform' });

get('/api/admin/errors', async (ctx) => ({
  errors: await all(ctx.env, `SELECT l.id, l.level, l.event, l.message, l.created_at, l.connection_id, b.name business_name FROM integration_logs l LEFT JOIN businesses b ON b.id=l.business_id
    WHERE l.level IN ('error','warn') ORDER BY l.created_at DESC LIMIT 100`)
}), { guard: 'platform' });

/* ── marketplace connector definitions ── */
const METHODS = ['GET', 'POST', 'PUT', 'PATCH'];
function cleanConfig(raw: any): DefinitionConfig {
  if (typeof raw !== 'object' || !raw) throw bad('invalid_config');
  const cfg: DefinitionConfig = {};
  if (raw.docsUrl) { if (!/^https:\/\//.test(String(raw.docsUrl))) throw bad('invalid_docs_url'); cfg.docsUrl = String(raw.docsUrl).slice(0, 300); }
  if (raw.endpoints) {
    cfg.endpoints = {};
    for (const [k, e] of Object.entries<any>(raw.endpoints)) {
      if (!['test', 'orders', 'orderDetail', 'accept', 'reject', 'status', 'menu', 'availability'].includes(k) || !e) continue;
      if (!METHODS.includes(e.method) || typeof e.path !== 'string' || !e.path.startsWith('/') || e.path.includes('://')) throw new HttpError(422, 'invalid_endpoint', `Endpoint "${k}" needs a method and a relative path starting with /`);
      (cfg.endpoints as any)[k] = { method: e.method, path: e.path.slice(0, 300), ...(e.bodyTemplate ? { bodyTemplate: String(e.bodyTemplate).slice(0, 2000) } : {}) };
    }
  }
  if (raw.auth) cfg.auth = { header: raw.auth.header ? String(raw.auth.header).slice(0, 60) : undefined, prefix: raw.auth.prefix !== undefined ? String(raw.auth.prefix).slice(0, 20) : undefined, tokenAuth: raw.auth.tokenAuth === 'basic' ? 'basic' : 'body' };
  if (raw.ordersSinceParam) cfg.ordersSinceParam = String(raw.ordersSinceParam).slice(0, 40);
  if (raw.mapping && typeof raw.mapping === 'object') cfg.mapping = raw.mapping;
  if (raw.statusPush && typeof raw.statusPush === 'object') cfg.statusPush = raw.statusPush;
  if (raw.webhook) cfg.webhook = { signatureHeader: raw.webhook.signatureHeader ? String(raw.webhook.signatureHeader).slice(0, 60) : undefined, tokenHeader: raw.webhook.tokenHeader ? String(raw.webhook.tokenHeader).slice(0, 60) : undefined };
  return cfg;
}

get('/api/admin/marketplaces', async (ctx) => ({
  marketplaces: (await all<any>(ctx.env, `SELECT d.*, (SELECT COUNT(*) FROM marketplace_connections c WHERE c.marketplace_id=d.id) connections FROM marketplace_definitions d ORDER BY sort, name`))
    .map((d) => ({ id: d.id, name: d.name, country: d.country, color: d.color, enabled: !!d.enabled, connections: d.connections, config: safeJson(d.config_json, {}) }))
}), { guard: 'platform' });

post('/api/admin/marketplaces', async (ctx) => {
  const v = validate(await readJson(ctx), { id: { required: true, pattern: /^[a-z0-9-]{2,30}$/ }, name: { required: true, max: 80 }, country: { required: true, min: 2, max: 2 }, color: { pattern: /^#[0-9a-fA-F]{6}$/ } });
  if (await first(ctx.env, 'SELECT 1 x FROM marketplace_definitions WHERE id=?', v.id)) throw new HttpError(409, 'exists');
  await run(ctx.env, 'INSERT INTO marketplace_definitions(id,name,country,color,sort) VALUES(?,?,?,?,50)', v.id, v.name, v.country.toUpperCase(), v.color ?? '#16845B');
  await audit(ctx.env, null, ctx.user!.id, 'admin.marketplace.created', 'marketplace', v.id);
  return { ok: true };
}, { guard: 'platform' });

patch('/api/admin/marketplaces/:id', async (ctx) => {
  const d = await first<any>(ctx.env, 'SELECT * FROM marketplace_definitions WHERE id=?', ctx.params.id);
  if (!d) throw notFound();
  const b = await readJson(ctx);
  const v = validate(b, { name: { max: 80 }, color: { pattern: /^#[0-9a-fA-F]{6}$/ }, enabled: { type: 'boolean' } });
  const config = 'config' in b ? JSON.stringify(cleanConfig(b.config)) : d.config_json;
  await run(ctx.env, 'UPDATE marketplace_definitions SET name=COALESCE(?,name), color=COALESCE(?,color), enabled=?, config_json=? WHERE id=?', v.name ?? null, v.color ?? null, 'enabled' in b ? (v.enabled ? 1 : 0) : d.enabled, config, d.id);
  await audit(ctx.env, null, ctx.user!.id, 'admin.marketplace.updated', 'marketplace', d.id);
  return { ok: true };
}, { guard: 'platform' });

/* ── countries & currencies ── */
get('/api/admin/settings', async (ctx) => {
  const rows = await all<any>(ctx.env, `SELECT key, value_json FROM platform_settings`);
  return Object.fromEntries(rows.map((r) => [r.key, safeJson(r.value_json, [])]));
}, { guard: 'platform' });
patch('/api/admin/settings', async (ctx) => {
  const b = await readJson(ctx);
  for (const key of ['countries', 'currencies'] as const) {
    if (!(key in b)) continue;
    if (!Array.isArray(b[key]) || b[key].length > 100) throw bad('invalid_list');
    const list = b[key].map((x: any) => ({ code: String(x.code ?? '').toUpperCase().slice(0, 3), name: String(x.name ?? '').slice(0, 80), enabled: !!x.enabled }));
    if (list.some((x: any) => !/^[A-Z]{2,3}$/.test(x.code) || !x.name)) throw bad('invalid_list');
    await run(ctx.env, 'INSERT INTO platform_settings(key,value_json) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json', key, JSON.stringify(list));
  }
  return { ok: true };
}, { guard: 'platform' });

/** Password-reset link for a user (works even when no e-mail provider is configured). */
post('/api/admin/users/reset-link', async (ctx) => {
  const { email } = validate(await readJson(ctx), { email: { required: true, type: 'email' } });
  const u = await first<any>(ctx.env, 'SELECT id FROM users WHERE email=?', email.toLowerCase());
  if (!u) throw notFound();
  const token = randomToken(32);
  await run(ctx.env, 'INSERT INTO auth_tokens(id,user_id,kind,expires_at) VALUES(?,?,?,?)', await sha256Hex(token), u.id, 'reset', addSeconds(nowIso(), 3600));
  await audit(ctx.env, null, ctx.user!.id, 'admin.reset_link', 'user', u.id);
  return { ok: true, link: `${ctx.url.origin}/reset-password?token=${token}` };
}, { guard: 'platform' });
