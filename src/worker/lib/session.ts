import type { Ctx, Env } from '../env';
import { ROLE_PERMISSIONS, type Role } from '../../shared/constants';
import { first, run } from './db';
import { addSeconds, nowIso, randomToken, safeJson, sha256Hex } from './util';

export const COOKIE = 'smh_session';
const SESSION_TTL = 14 * 24 * 3600;

export const parseCookies = (h: string | null) =>
  Object.fromEntries((h ?? '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));

export function cookieHeader(url: URL, name: string, value: string, maxAge: number, sameSite: 'Lax' | 'Strict' = 'Lax') {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAge}${url.protocol === 'https:' ? '; Secure' : ''}`;
}

export async function createSession(env: Env, userId: string, businessId: string | null, ua: string | null) {
  const token = randomToken(32);
  const id = await sha256Hex(token);
  const now = nowIso();
  await run(env, 'INSERT INTO sessions(id,user_id,business_id,user_agent,created_at,last_seen_at,expires_at) VALUES(?,?,?,?,?,?,?)',
    id, userId, businessId, (ua ?? '').slice(0, 200), now, now, addSeconds(now, SESSION_TTL));
  // keep at most 10 live sessions per user (device management); revoke the oldest
  await run(env, `UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL AND id NOT IN
    (SELECT id FROM sessions WHERE user_id=? AND revoked_at IS NULL ORDER BY last_seen_at DESC LIMIT 10)`, now, userId, userId);
  return token;
}

/** One JOIN resolves session, user, membership and licence — a single D1 read per API request. */
export async function loadSession(ctx: Ctx): Promise<void> {
  const token = parseCookies(ctx.req.headers.get('cookie'))[COOKIE];
  if (!token) return;
  const id = await sha256Hex(token);
  const row = await first<any>(ctx.env, `
    SELECT s.id sid, s.business_id, s.expires_at, s.last_seen_at, u.id uid, u.email, u.name, u.locale, u.is_platform_admin, u.email_verified, u.status ustatus,
           m.role_id, m.branch_ids_json, m.status mstatus, l.status license_status
    FROM sessions s JOIN users u ON u.id = s.user_id
    LEFT JOIN business_members m ON m.user_id = u.id AND m.business_id = s.business_id
    LEFT JOIN licenses l ON l.business_id = s.business_id
    WHERE s.id = ? AND s.revoked_at IS NULL`, id);
  if (!row || row.ustatus !== 'active' || row.expires_at < nowIso()) return;
  ctx.sessionId = row.sid;
  ctx.user = { id: row.uid, email: row.email, name: row.name, locale: row.locale, isPlatformAdmin: !!row.is_platform_admin, emailVerified: !!row.email_verified };
  if (row.business_id && row.role_id && row.mstatus === 'active') {
    ctx.businessId = row.business_id;
    ctx.role = row.role_id as Role;
    ctx.branchIds = row.branch_ids_json ? safeJson<string[] | null>(row.branch_ids_json, null) : null;
    (ctx as any).licenseActive = row.license_status === 'active';
    (ctx as any).licenseStatus = row.license_status ?? 'none';
  }
  // sliding expiry, written at most hourly
  if (new Date(row.last_seen_at).getTime() < Date.now() - 3600_000) {
    const now = nowIso();
    ctx.waitUntil(run(ctx.env, 'UPDATE sessions SET last_seen_at=?, expires_at=? WHERE id=?', now, addSeconds(now, SESSION_TTL), id));
  }
}

export const permissionsFor = (role?: Role) => (role ? ROLE_PERMISSIONS[role] : []);
