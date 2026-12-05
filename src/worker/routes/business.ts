import { get, post, patch, del } from '../router';
import { HttpError, bad, notFound, readJson, validate } from '../lib/http';
import { all, first, run, batch, stmt } from '../lib/db';
import { autoBindForBusiness } from '../lib/license';
import { audit } from '../lib/log';
import { nowIso, safeJson, sha256Hex, uuid, randomToken } from '../lib/util';
import { BUSINESS_CATEGORIES, ROLES } from '../../shared/constants';
import { deliverLink } from './auth';
import type { Ctx } from '../env';

const normKey = (k: string) => k.trim().toUpperCase().replace(/\s+/g, '');

async function activeCountries(ctx: Ctx) {
  const row = await first<{ value_json: string }>(ctx.env, `SELECT value_json FROM platform_settings WHERE key='countries'`);
  const cur = await first<{ value_json: string }>(ctx.env, `SELECT value_json FROM platform_settings WHERE key='currencies'`);
  return {
    countries: safeJson<any[]>(row?.value_json, []).filter((c) => c.enabled),
    currencies: safeJson<any[]>(cur?.value_json, []).filter((c) => c.enabled)
  };
}
get('/api/meta', async (ctx) => ({ ...(await activeCountries(ctx)), categories: BUSINESS_CATEGORIES }), { guard: 'public' });

const BIZ = {
  name: { required: true, max: 160 }, category: { required: true, enum: BUSINESS_CATEGORIES }, country: { required: true, max: 2, min: 2 },
  city: { required: true, max: 100 }, phone: { required: true, max: 30, pattern: /^[+\d][\d\s\-()]{6,}$/ }, email: { required: true, type: 'email', max: 200 },
  cr_number: { max: 40 }, vat_number: { max: 40 }, address: { required: true, max: 300 }, timezone: { required: true, max: 60 }, currency: { required: true, max: 3, min: 3 }
} as const;

function checkTz(tz: string) { try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { throw new HttpError(422, 'validation_failed', 'invalid time zone', { timezone: 'invalid' }); } }

post('/api/business', async (ctx) => {
  const owned = await first(ctx.env, 'SELECT id FROM businesses WHERE owner_user_id=?', ctx.user!.id);
  if (owned) throw new HttpError(409, 'business_exists');
  const v = validate({ country: 'SA', timezone: 'Asia/Riyadh', currency: 'SAR', ...(await readJson(ctx)) }, BIZ);
  checkTz(v.timezone);
  const meta = await activeCountries(ctx);
  if (!meta.countries.some((c) => c.code === v.country.toUpperCase())) throw new HttpError(422, 'validation_failed', 'country not enabled', { country: 'invalid' });
  if (!meta.currencies.some((c) => c.code === v.currency.toUpperCase())) throw new HttpError(422, 'validation_failed', 'currency not enabled', { currency: 'invalid' });
  const id = uuid(), now = nowIso();
  await batch(ctx.env, [
    stmt(ctx.env, 'INSERT INTO businesses(id,name,category,country,city,phone,email,cr_number,vat_number,address,timezone,currency,owner_user_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, v.name, v.category, v.country.toUpperCase(), v.city, v.phone, v.email.toLowerCase(), v.cr_number ?? null, v.vat_number ?? null, v.address, v.timezone, v.currency.toUpperCase(), ctx.user!.id, now),
    stmt(ctx.env, 'INSERT INTO business_members(id,business_id,user_id,role_id,status,created_at) VALUES(?,?,?,?,?,?)', uuid(), id, ctx.user!.id, 'owner', 'active', now),
    stmt(ctx.env, 'UPDATE sessions SET business_id=? WHERE id=?', id, ctx.sessionId)
  ]);
  await audit(ctx.env, id, ctx.user!.id, 'business.created', 'business', id);
  await autoBindForBusiness(ctx.env, id); // a license issued to this e-mail activates immediately
  return { ok: true, id };
}, { guard: 'user' });

get('/api/business', async (ctx) => first(ctx.env, 'SELECT * FROM businesses WHERE id=?', ctx.businessId), { license: false });

patch('/api/business', async (ctx) => {
  const b = await readJson(ctx);
  const v = validate({ ...b }, { ...BIZ, name: { max: 160 }, category: { enum: BUSINESS_CATEGORIES }, country: { max: 2 }, city: { max: 100 }, phone: BIZ.phone, email: { type: 'email' }, address: { max: 300 }, timezone: { max: 60 }, currency: { max: 3 } } as any);
  if (v.timezone) checkTz(v.timezone);
  await run(ctx.env, `UPDATE businesses SET name=COALESCE(?,name),category=COALESCE(?,category),city=COALESCE(?,city),phone=COALESCE(?,phone),email=COALESCE(?,email),
    cr_number=COALESCE(?,cr_number),vat_number=COALESCE(?,vat_number),address=COALESCE(?,address),timezone=COALESCE(?,timezone),currency=COALESCE(?,currency) WHERE id=?`,
    v.name ?? null, v.category ?? null, v.city ?? null, v.phone ?? null, v.email?.toLowerCase() ?? null, v.cr_number ?? null, v.vat_number ?? null, v.address ?? null, v.timezone ?? null, v.currency?.toUpperCase() ?? null, ctx.businessId);
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'business.updated');
  return { ok: true };
}, { perm: 'settings.manage', license: false });

/* ── business settings (retention, notifications) ── */
get('/api/settings', async (ctx) => {
  const b = await first<any>(ctx.env, 'SELECT settings_json FROM businesses WHERE id=?', ctx.businessId);
  const u = await first<any>(ctx.env, 'SELECT settings_json FROM user_settings WHERE user_id=? AND business_id=?', ctx.user!.id, ctx.businessId);
  return { business: { customerRetentionDays: 90, defaultPrepMinutes: 20, ...safeJson<any>(b?.settings_json, {}) }, user: { notifyBrowser: true, ...safeJson<any>(u?.settings_json, {}) } };
});
patch('/api/settings', async (ctx) => {
  const b = await readJson(ctx);
  if (b.business) {
    const v = validate(b.business, { customerRetentionDays: { type: 'number', min: 7, max: 3650 }, defaultPrepMinutes: { type: 'number', min: 1, max: 600 } });
    const cur = safeJson<any>((await first<any>(ctx.env, 'SELECT settings_json FROM businesses WHERE id=?', ctx.businessId))?.settings_json, {});
    const next = { ...cur, ...Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined)) };
    if (ctx.role !== 'owner') throw new HttpError(403, 'forbidden');
    await run(ctx.env, 'UPDATE businesses SET settings_json=? WHERE id=?', JSON.stringify(next), ctx.businessId);
  }
  if (b.user) {
    await run(ctx.env, `INSERT INTO user_settings(user_id,business_id,settings_json) VALUES(?,?,?) ON CONFLICT(user_id,business_id) DO UPDATE SET settings_json=excluded.settings_json`,
      ctx.user!.id, ctx.businessId, JSON.stringify({ notifyBrowser: !!b.user.notifyBrowser }));
  }
  return { ok: true };
});

/* ── licence ── */
async function licenseInfo(ctx: Ctx) {
  const lic = await first<any>(ctx.env, 'SELECT id,status,key_hint,max_branches,max_users,max_devices,activated_at,revoked_at FROM licenses WHERE business_id=?', ctx.businessId);
  const used = {
    branches: (await first<any>(ctx.env, `SELECT COUNT(*) n FROM branches WHERE business_id=? AND status='active'`, ctx.businessId))?.n ?? 0,
    users: (await first<any>(ctx.env, `SELECT COUNT(*) n FROM business_members WHERE business_id=? AND status IN ('active','invited')`, ctx.businessId))?.n ?? 0
  };
  return { license: lic, used };
}
get('/api/license', licenseInfo, { license: false, perm: 'license.view' });

post('/api/license/activate', async (ctx) => {
  const { key } = validate(await readJson(ctx), { key: { required: true, max: 80 } });
  const hash = await sha256Hex(normKey(key));
  const lic = await first<any>(ctx.env, 'SELECT * FROM licenses WHERE key_hash=?', hash);
  if (!lic) throw new HttpError(404, 'license_invalid');
  if (lic.status === 'revoked') throw new HttpError(403, 'license_revoked');
  if (lic.business_id === ctx.businessId) return { ok: true };
  if (lic.business_id) throw new HttpError(409, 'license_in_use');
  const existing = await first<any>(ctx.env, 'SELECT id FROM licenses WHERE business_id=?', ctx.businessId);
  if (existing) throw new HttpError(409, 'business_already_licensed');
  await run(ctx.env, `UPDATE licenses SET business_id=?, status='active', activated_at=? WHERE id=? AND business_id IS NULL`, ctx.businessId, nowIso(), lic.id);
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'license.activated', 'license', lic.id);
  return { ok: true };
}, { perm: 'settings.manage', license: false });

/**
 * Restore: re-attach a previously purchased licence to the signed-in user (e.g. registered later via Google).
 * Allowed only when the caller's VERIFIED e-mail matches the licence's registered holder (issued-to, business or owner e-mail).
 */
post('/api/license/restore', async (ctx) => {
  const { key } = validate(await readJson(ctx), { key: { required: true, max: 80 } });
  const lic = await first<any>(ctx.env, 'SELECT * FROM licenses WHERE key_hash=?', await sha256Hex(normKey(key)));
  if (!lic || !lic.business_id) throw new HttpError(404, 'license_invalid');
  if (lic.status === 'revoked') throw new HttpError(403, 'license_revoked');
  if (!ctx.user!.emailVerified) throw new HttpError(403, 'email_not_verified');
  const biz = await first<any>(ctx.env, 'SELECT b.id, b.email, u.email owner_email FROM businesses b JOIN users u ON u.id=b.owner_user_id WHERE b.id=?', lic.business_id);
  const me = ctx.user!.email.toLowerCase();
  const holders = [lic.issued_to_email, biz?.email, biz?.owner_email].filter(Boolean).map((e: string) => e.toLowerCase());
  if (!holders.includes(me)) throw new HttpError(403, 'restore_not_permitted');
  const already = await first(ctx.env, 'SELECT id FROM business_members WHERE business_id=? AND user_id=?', lic.business_id, ctx.user!.id);
  const now = nowIso();
  await batch(ctx.env, [
    already ? stmt(ctx.env, `UPDATE business_members SET role_id='owner', status='active', branch_ids_json=NULL WHERE business_id=? AND user_id=?`, lic.business_id, ctx.user!.id)
      : stmt(ctx.env, 'INSERT INTO business_members(id,business_id,user_id,role_id,status,created_at) VALUES(?,?,?,?,?,?)', uuid(), lic.business_id, ctx.user!.id, 'owner', 'active', now),
    stmt(ctx.env, 'UPDATE businesses SET owner_user_id=? WHERE id=?', ctx.user!.id, lic.business_id),
    stmt(ctx.env, 'UPDATE sessions SET business_id=? WHERE id=?', lic.business_id, ctx.sessionId)
  ]);
  await audit(ctx.env, lic.business_id, ctx.user!.id, 'license.restored', 'license', lic.id);
  return { ok: true };
}, { guard: 'user' });

/* ── team / employees ── */
get('/api/team', async (ctx) => ({
  members: (await all<any>(ctx.env, `SELECT m.id, m.role_id role, m.status, m.branch_ids_json, u.name, u.email, u.last_login_at FROM business_members m JOIN users u ON u.id=m.user_id WHERE m.business_id=? ORDER BY m.created_at`, ctx.businessId))
    .map((m) => ({ ...m, branchIds: safeJson(m.branch_ids_json, null), branch_ids_json: undefined }))
}), { perm: 'team.manage' });

export async function inviteMember(ctx: Ctx, b: any) {
  const v = validate(b, { email: { required: true, type: 'email' }, name: { required: true, max: 120 }, role: { required: true, enum: ROLES.filter((r) => r !== 'owner') }, phone: { max: 30 } });
  const lic = await first<any>(ctx.env, 'SELECT max_users FROM licenses WHERE business_id=?', ctx.businessId);
  const count = (await first<any>(ctx.env, `SELECT COUNT(*) n FROM business_members WHERE business_id=? AND status IN ('active','invited')`, ctx.businessId))?.n ?? 0;
  if (count >= (lic?.max_users ?? 1)) throw new HttpError(402, 'user_limit_reached');
  const email = v.email.toLowerCase();
  let user = await first<any>(ctx.env, 'SELECT id,status FROM users WHERE email=?', email);
  if (user && (await first(ctx.env, 'SELECT id FROM business_members WHERE business_id=? AND user_id=?', ctx.businessId, user.id))) throw new HttpError(409, 'already_member');
  const branchIds: string[] | null = Array.isArray(b.branchIds) && b.branchIds.length ? b.branchIds.map(String) : null;
  if (branchIds) {
    const valid = await all(ctx.env, `SELECT id FROM branches WHERE business_id=? AND id IN (${branchIds.map(() => '?').join(',')})`, ctx.businessId, ...branchIds);
    if (valid.length !== branchIds.length) throw bad('invalid_branch');
  }
  const now = nowIso();
  const stmts = [];
  let invite: any = {};
  if (!user) {
    const id = uuid(); user = { id, status: 'invited' };
    stmts.push(stmt(ctx.env, `INSERT INTO users(id,email,name,status,created_at) VALUES(?,?,?,'invited',?)`, id, email, v.name, now));
  }
  const active = user.status === 'active';
  stmts.push(stmt(ctx.env, 'INSERT INTO business_members(id,business_id,user_id,role_id,branch_ids_json,status,created_at) VALUES(?,?,?,?,?,?,?)', uuid(), ctx.businessId, user.id, v.role, branchIds ? JSON.stringify(branchIds) : null, active ? 'active' : 'invited', now));
  if (v.role === 'driver') stmts.push(stmt(ctx.env, `INSERT INTO drivers(id,business_id,user_id,branch_id,name,phone,email,created_at) VALUES(?,?,?,?,?,?,?,?)`, uuid(), ctx.businessId, user.id, branchIds?.[0] ?? null, v.name, v.phone ?? '', email, now));
  await batch(ctx.env, stmts);
  if (!active) {
    const token = randomToken(32);
    await run(ctx.env, 'INSERT INTO auth_tokens(id,user_id,kind,business_id,expires_at) VALUES(?,?,?,?,?)', await sha256Hex(token), user.id, 'invite', ctx.businessId, new Date(Date.now() + 7 * 86400_000).toISOString());
    // The invite link is returned to the owner so it can be shared even when no e-mail provider is configured.
    const link = `${ctx.url.origin}/accept-invite?token=${token}`;
    const mail = await deliverLink(ctx, email, 'invite', token, 'You have been invited to SmartManager Marketplace Hub', `${ctx.user!.name} invited you to join their business.`);
    invite = { inviteLink: link, emailed: mail.emailed };
  }
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'team.invited', 'user', user.id, v.role);
  return { ok: true, ...invite };
}
post('/api/team/invite', async (ctx) => inviteMember(ctx, await readJson(ctx)), { perm: 'team.manage' });

patch('/api/team/:id', async (ctx) => {
  const b = await readJson(ctx);
  const v = validate(b, { role: { enum: ROLES.filter((r) => r !== 'owner') }, status: { enum: ['active', 'disabled'] as const } });
  const m = await first<any>(ctx.env, 'SELECT * FROM business_members WHERE id=? AND business_id=?', ctx.params.id, ctx.businessId);
  if (!m) throw notFound();
  if (m.role_id === 'owner') throw new HttpError(403, 'owner_immutable');
  const branchIds = 'branchIds' in b ? (Array.isArray(b.branchIds) && b.branchIds.length ? JSON.stringify(b.branchIds.map(String)) : null) : m.branch_ids_json;
  await run(ctx.env, 'UPDATE business_members SET role_id=COALESCE(?,role_id), status=CASE WHEN status=\'invited\' THEN status ELSE COALESCE(?,status) END, branch_ids_json=? WHERE id=?', v.role ?? null, v.status ?? null, branchIds, m.id);
  if (v.status === 'disabled') await run(ctx.env, 'UPDATE sessions SET revoked_at=? WHERE user_id=? AND business_id=? AND revoked_at IS NULL', nowIso(), m.user_id, ctx.businessId);
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'team.updated', 'member', m.id);
  return { ok: true };
}, { perm: 'team.manage' });

del('/api/team/:id', async (ctx) => {
  const m = await first<any>(ctx.env, 'SELECT * FROM business_members WHERE id=? AND business_id=?', ctx.params.id, ctx.businessId);
  if (!m) throw notFound();
  if (m.role_id === 'owner') throw new HttpError(403, 'owner_immutable');
  await batch(ctx.env, [
    stmt(ctx.env, 'DELETE FROM business_members WHERE id=?', m.id),
    stmt(ctx.env, `UPDATE drivers SET status='disabled', availability='offline', user_id=NULL WHERE user_id=? AND business_id=?`, m.user_id, ctx.businessId),
    stmt(ctx.env, 'UPDATE sessions SET revoked_at=? WHERE user_id=? AND business_id=? AND revoked_at IS NULL', nowIso(), m.user_id, ctx.businessId)
  ]);
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'team.removed', 'member', m.id);
  return { ok: true };
}, { perm: 'team.manage' });
