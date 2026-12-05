import { get, post, patch, del } from '../router';
import { HttpError, bad, json, notFound, readJson, validate } from '../lib/http';
import { all, first, run } from '../lib/db';
import { hashPassword, verifyPassword } from '../lib/crypto';
import { COOKIE, cookieHeader, createSession, parseCookies, permissionsFor } from '../lib/session';
import { addSeconds, nowIso, randomToken, sha256Hex, uuid } from '../lib/util';
import { rateLimit } from '../lib/ratelimit';
import { emailConfigured, linkEmail, sendEmail } from '../lib/email';
import { autoBindForBusiness } from '../lib/license';
import { audit } from '../lib/log';
import type { Ctx } from '../env';

const PASSWORD_RULE = { required: true, min: 10, max: 200 } as const;
const MAX_FAILS = 5;
const ip = (ctx: Ctx) => ctx.req.headers.get('cf-connecting-ip') ?? 'local';

async function issueToken(ctx: Ctx, userId: string, kind: 'verify' | 'reset' | 'invite', ttlSec: number, businessId?: string) {
  const token = randomToken(32);
  await run(ctx.env, 'INSERT INTO auth_tokens(id,user_id,kind,business_id,expires_at) VALUES(?,?,?,?,?)', await sha256Hex(token), userId, kind, businessId ?? null, addSeconds(nowIso(), ttlSec));
  return token;
}
async function consumeToken(ctx: Ctx, token: string, kind: string) {
  const id = await sha256Hex(token);
  const row = await first<any>(ctx.env, 'SELECT * FROM auth_tokens WHERE id=? AND kind=? AND used_at IS NULL AND expires_at>?', id, kind, nowIso());
  if (!row) throw bad('invalid_or_expired_token');
  await run(ctx.env, 'UPDATE auth_tokens SET used_at=? WHERE id=?', nowIso(), id);
  return row as { user_id: string; business_id: string | null };
}

/** E-mail delivery. Without a provider the link is returned only in development; in production it is not exposed. */
async function deliverLink(ctx: Ctx, to: string, kind: 'verify' | 'reset' | 'invite', token: string, subject: string, intro: string) {
  const path = kind === 'verify' ? 'verify-email' : kind === 'reset' ? 'reset-password' : 'accept-invite';
  const link = `${ctx.url.origin}/${path}?token=${token}`;
  const sent = await sendEmail(ctx.env, to, subject, linkEmail(subject, intro, subject, link));
  if (!sent) console.log(`[mail-disabled] ${kind} link for ${to}: ${link}`);
  return { emailed: sent, devLink: !sent && ctx.env.ENVIRONMENT === 'development' ? link : undefined };
}
export { deliverLink };

async function startSession(ctx: Ctx, user: { id: string }, extra: Record<string, unknown> = {}) {
  const m = await first<{ business_id: string }>(ctx.env, `SELECT business_id FROM business_members WHERE user_id=? AND status='active' ORDER BY created_at LIMIT 1`, user.id);
  const token = await createSession(ctx.env, user.id, m?.business_id ?? null, ctx.req.headers.get('user-agent'));
  await run(ctx.env, 'UPDATE users SET last_login_at=?, failed_logins=0, locked_until=NULL WHERE id=?', nowIso(), user.id);
  return json({ ok: true, ...extra }, 200, { 'set-cookie': cookieHeader(ctx.url, COOKIE, token, 14 * 86400) });
}

const isAdminEmail = (ctx: Ctx, email: string) => !!ctx.env.PLATFORM_ADMIN_EMAIL && ctx.env.PLATFORM_ADMIN_EMAIL.toLowerCase() === email.toLowerCase();

get('/api/auth/config', (ctx) => ({ google: !!(ctx.env.GOOGLE_CLIENT_ID && ctx.env.GOOGLE_CLIENT_SECRET), emailDelivery: emailConfigured(ctx.env), requireVerification: ctx.env.REQUIRE_EMAIL_VERIFICATION === 'true' }), { guard: 'public' });

post('/api/auth/register', async (ctx) => {
  await rateLimit(ctx.env, `reg:${ip(ctx)}`, 10, 3600);
  const b = await readJson(ctx);
  const v = validate(b, { name: { required: true, max: 120 }, email: { required: true, type: 'email', max: 200 }, password: PASSWORD_RULE, confirm: { required: true } });
  if (v.password !== v.confirm) throw new HttpError(422, 'validation_failed', 'Passwords do not match', { confirm: 'mismatch' });
  const email = v.email.toLowerCase();
  const existing = await first<any>(ctx.env, 'SELECT id, status FROM users WHERE email=?', email);
  if (existing && existing.status !== 'invited') throw new HttpError(409, 'email_taken');
  const id = existing?.id ?? uuid();
  const hash = await hashPassword(v.password);
  if (existing) await run(ctx.env, `UPDATE users SET name=?, password_hash=?, status='active' WHERE id=?`, v.name, hash, id);
  else await run(ctx.env, 'INSERT INTO users(id,email,name,password_hash,email_verified,locale,is_platform_admin,created_at) VALUES(?,?,?,?,?,?,?,?)',
    id, email, v.name, hash, 0, String(b.locale === 'ar' ? 'ar' : 'en'), isAdminEmail(ctx, email) ? 1 : 0, nowIso());
  const token = await issueToken(ctx, id, 'verify', 48 * 3600);
  const mail = await deliverLink(ctx, email, 'verify', token, 'Verify your e-mail', 'Confirm your e-mail address to finish setting up SmartManager Marketplace Hub.');
  return startSession(ctx, { id }, { verification: mail });
}, { guard: 'public' });

post('/api/auth/login', async (ctx) => {
  const b = await readJson(ctx);
  const v = validate(b, { email: { required: true, type: 'email' }, password: { required: true, max: 200 } });
  const email = v.email.toLowerCase();
  await rateLimit(ctx.env, `login:${ip(ctx)}`, 30, 600);
  const u = await first<any>(ctx.env, 'SELECT * FROM users WHERE email=?', email);
  const generic = new HttpError(401, 'invalid_credentials');
  if (!u) { await hashPassword(v.password); throw generic; } // equalise timing
  if (u.locked_until && u.locked_until > nowIso()) throw new HttpError(423, 'account_locked');
  if (u.status !== 'active') throw generic;
  if (!(await verifyPassword(v.password, u.password_hash))) {
    const fails = u.failed_logins + 1;
    await run(ctx.env, 'UPDATE users SET failed_logins=?, locked_until=? WHERE id=?', fails, fails >= MAX_FAILS ? addSeconds(nowIso(), 900) : null, u.id);
    throw generic;
  }
  if (ctx.env.REQUIRE_EMAIL_VERIFICATION === 'true' && !u.email_verified) throw new HttpError(403, 'email_not_verified');
  if (isAdminEmail(ctx, email) && !u.is_platform_admin) await run(ctx.env, 'UPDATE users SET is_platform_admin=1 WHERE id=?', u.id);
  return startSession(ctx, u);
}, { guard: 'public' });

post('/api/auth/logout', async (ctx) => {
  if (ctx.sessionId) await run(ctx.env, 'UPDATE sessions SET revoked_at=? WHERE id=?', nowIso(), ctx.sessionId);
  return json({ ok: true }, 200, { 'set-cookie': cookieHeader(ctx.url, COOKIE, '', 0) });
}, { guard: 'public' });

get('/api/auth/me', async (ctx) => {
  if (!ctx.user) return json({ user: null });
  let business = null, license = null;
  if (ctx.businessId && ctx.role === 'owner' && !(await first(ctx.env, 'SELECT 1 x FROM licenses WHERE business_id=?', ctx.businessId))) await autoBindForBusiness(ctx.env, ctx.businessId);
  if (ctx.businessId) {
    business = await first<any>(ctx.env, 'SELECT id,name,category,country,city,phone,email,cr_number,vat_number,address,timezone,currency,settings_json FROM businesses WHERE id=?', ctx.businessId);
    license = await first<any>(ctx.env, 'SELECT status,key_hint,max_branches,max_users,max_devices,activated_at FROM licenses WHERE business_id=?', ctx.businessId);
  }
  const driver = ctx.role === 'driver' ? await first<any>(ctx.env, 'SELECT id,name,availability FROM drivers WHERE user_id=? AND business_id=?', ctx.user.id, ctx.businessId) : null;
  return { user: ctx.user, business, license, role: ctx.role ?? null, permissions: permissionsFor(ctx.role), driver };
}, { guard: 'public' });

post('/api/auth/verify', async (ctx) => {
  const { token } = await readJson(ctx);
  const t = await consumeToken(ctx, String(token ?? ''), 'verify');
  await run(ctx.env, 'UPDATE users SET email_verified=1 WHERE id=?', t.user_id);
  return { ok: true };
}, { guard: 'public' });

post('/api/auth/resend-verification', async (ctx) => {
  await rateLimit(ctx.env, `resend:${ctx.user!.id}`, 5, 3600);
  if (ctx.user!.emailVerified) return { ok: true };
  const token = await issueToken(ctx, ctx.user!.id, 'verify', 48 * 3600);
  return { ok: true, verification: await deliverLink(ctx, ctx.user!.email, 'verify', token, 'Verify your e-mail', 'Confirm your e-mail address.') };
}, { guard: 'user' });

post('/api/auth/forgot', async (ctx) => {
  await rateLimit(ctx.env, `forgot:${ip(ctx)}`, 8, 3600);
  const { email } = validate(await readJson(ctx), { email: { required: true, type: 'email' } });
  const u = await first<any>(ctx.env, `SELECT id,email FROM users WHERE email=? AND status='active'`, email.toLowerCase());
  let dev: string | undefined;
  if (u) {
    const token = await issueToken(ctx, u.id, 'reset', 3600);
    dev = (await deliverLink(ctx, u.email, 'reset', token, 'Reset your password', 'Use the button below to choose a new password. The link expires in one hour.')).devLink;
  }
  return { ok: true, devLink: dev }; // identical response whether or not the account exists
}, { guard: 'public' });

post('/api/auth/reset', async (ctx) => {
  const b = await readJson(ctx);
  const v = validate(b, { token: { required: true }, password: PASSWORD_RULE });
  const t = await consumeToken(ctx, v.token, 'reset');
  await run(ctx.env, 'UPDATE users SET password_hash=?, failed_logins=0, locked_until=NULL WHERE id=?', await hashPassword(v.password), t.user_id);
  await run(ctx.env, 'UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL', nowIso(), t.user_id); // sign out everywhere
  return { ok: true };
}, { guard: 'public' });

post('/api/auth/accept-invite', async (ctx) => {
  const b = await readJson(ctx);
  const v = validate(b, { token: { required: true }, name: { max: 120 }, password: PASSWORD_RULE });
  const t = await consumeToken(ctx, v.token, 'invite');
  await run(ctx.env, `UPDATE users SET password_hash=?, name=COALESCE(?,name), status='active', email_verified=1 WHERE id=?`, await hashPassword(v.password), v.name ?? null, t.user_id);
  await run(ctx.env, `UPDATE business_members SET status='active' WHERE user_id=? AND business_id=?`, t.user_id, t.business_id);
  return startSession(ctx, { id: t.user_id });
}, { guard: 'public' });

/* ── Google OAuth (authorization-code flow, server-side) ── */
get('/api/auth/google/start', async (ctx) => {
  if (!ctx.env.GOOGLE_CLIENT_ID) throw new HttpError(501, 'google_not_configured');
  const state = randomToken(24);
  const q = new URLSearchParams({ client_id: ctx.env.GOOGLE_CLIENT_ID, redirect_uri: `${ctx.url.origin}/api/auth/google/callback`, response_type: 'code', scope: 'openid email profile', state, prompt: 'select_account' });
  return new Response(null, { status: 302, headers: { location: `https://accounts.google.com/o/oauth2/v2/auth?${q}`, 'set-cookie': cookieHeader(ctx.url, 'smh_oauth', state, 600) } });
}, { guard: 'public' });

get('/api/auth/google/callback', async (ctx) => {
  const fail = (code: string) => new Response(null, { status: 302, headers: { location: `/login?error=${code}` } });
  const { GOOGLE_CLIENT_ID: cid, GOOGLE_CLIENT_SECRET: sec } = ctx.env;
  if (!cid || !sec) return fail('google_not_configured');
  const state = ctx.url.searchParams.get('state'), code = ctx.url.searchParams.get('code');
  const cookieState = parseCookies(ctx.req.headers.get('cookie')).smh_oauth;
  if (!state || !code || !cookieState || state !== cookieState) return fail('oauth_state');
  const tr = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: cid, client_secret: sec, redirect_uri: `${ctx.url.origin}/api/auth/google/callback`, grant_type: 'authorization_code' }) });
  if (!tr.ok) return fail('oauth_exchange');
  const tok = (await tr.json()) as { id_token?: string };
  // The id_token is received directly from Google's token endpoint over TLS, so its claims are trusted (OIDC core §3.1.3.7).
  let claims: any;
  try { claims = JSON.parse(atob((tok.id_token ?? '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch { return fail('oauth_token'); }
  if (claims.aud !== cid || !['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss) || !claims.email_verified || !claims.email) return fail('oauth_claims');
  const email = String(claims.email).toLowerCase();
  let u = await first<any>(ctx.env, 'SELECT * FROM users WHERE google_sub=? OR email=?', claims.sub, email);
  if (u && u.status === 'disabled') return fail('disabled');
  if (!u) {
    const id = uuid();
    await run(ctx.env, 'INSERT INTO users(id,email,name,google_sub,email_verified,is_platform_admin,created_at) VALUES(?,?,?,?,1,?,?)', id, email, claims.name ?? email, claims.sub, isAdminEmail(ctx, email) ? 1 : 0, nowIso());
    u = { id };
  } else {
    await run(ctx.env, `UPDATE users SET google_sub=COALESCE(google_sub,?), email_verified=1, status='active' WHERE id=?`, claims.sub, u.id);
  }
  const res = await startSession(ctx, u);
  const headers = new Headers({ location: '/' });
  headers.append('set-cookie', res.headers.get('set-cookie')!);
  headers.append('set-cookie', cookieHeader(ctx.url, 'smh_oauth', '', 0));
  return new Response(null, { status: 302, headers });
}, { guard: 'public' });

/* ── account: profile, password, device sessions ── */
patch('/api/account/profile', async (ctx) => {
  const b = await readJson(ctx);
  const v = validate(b, { name: { max: 120 }, locale: { enum: ['en', 'ar'] as const } });
  await run(ctx.env, 'UPDATE users SET name=COALESCE(?,name), locale=COALESCE(?,locale) WHERE id=?', v.name ?? null, v.locale ?? null, ctx.user!.id);
  return { ok: true };
}, { guard: 'user' });

post('/api/account/password', async (ctx) => {
  const v = validate(await readJson(ctx), { current: { required: true }, password: PASSWORD_RULE });
  const u = await first<any>(ctx.env, 'SELECT password_hash FROM users WHERE id=?', ctx.user!.id);
  if (!(await verifyPassword(v.current, u?.password_hash))) throw new HttpError(403, 'wrong_password');
  await run(ctx.env, 'UPDATE users SET password_hash=? WHERE id=?', await hashPassword(v.password), ctx.user!.id);
  await run(ctx.env, 'UPDATE sessions SET revoked_at=? WHERE user_id=? AND id<>? AND revoked_at IS NULL', nowIso(), ctx.user!.id, ctx.sessionId);
  await audit(ctx.env, ctx.businessId ?? null, ctx.user!.id, 'password.changed');
  return { ok: true };
}, { guard: 'user' });

get('/api/account/sessions', async (ctx) => {
  const rows = await all<any>(ctx.env, 'SELECT id,user_agent,created_at,last_seen_at FROM sessions WHERE user_id=? AND revoked_at IS NULL AND expires_at>? ORDER BY last_seen_at DESC', ctx.user!.id, nowIso());
  return { sessions: rows.map((r) => ({ ...r, id: r.id.slice(0, 16), current: r.id === ctx.sessionId })) };
}, { guard: 'user' });

del('/api/account/sessions/:id', async (ctx) => {
  const r = await run(ctx.env, `UPDATE sessions SET revoked_at=? WHERE user_id=? AND id LIKE ? AND revoked_at IS NULL AND id<>?`, nowIso(), ctx.user!.id, ctx.params.id.replace(/[^a-f0-9]/g, '') + '%', ctx.sessionId);
  if (!r.meta.changes) throw notFound();
  return { ok: true };
}, { guard: 'user' });

/* ── business selector ── */
get('/api/account/businesses', async (ctx) => ({
  current: ctx.businessId ?? null,
  businesses: await all(ctx.env, `SELECT b.id, b.name, m.role_id role FROM business_members m JOIN businesses b ON b.id=m.business_id WHERE m.user_id=? AND m.status='active' ORDER BY b.name`, ctx.user!.id)
}), { guard: 'user' });

post('/api/account/switch-business', async (ctx) => {
  const { businessId } = validate(await readJson(ctx), { businessId: { required: true } });
  const m = await first(ctx.env, `SELECT 1 x FROM business_members WHERE user_id=? AND business_id=? AND status='active'`, ctx.user!.id, businessId);
  if (!m) throw notFound();
  await run(ctx.env, 'UPDATE sessions SET business_id=? WHERE id=?', businessId, ctx.sessionId);
  return { ok: true };
}, { guard: 'user' });
