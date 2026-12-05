import type { Env } from '../env';
import { all, first, run } from './db';
import { audit } from './log';
import { nowIso } from './util';

/** Bind a license to a business. Returns false when the license is no longer free. */
export async function bindLicense(env: Env, licenseId: string, businessId: string, actorUserId: string | null): Promise<boolean> {
  if (await first(env, 'SELECT 1 x FROM licenses WHERE business_id=?', businessId)) return false;
  const r = await run(env, `UPDATE licenses SET business_id=?, status='active', activated_at=? WHERE id=? AND business_id IS NULL AND status<>'revoked'`, businessId, nowIso(), licenseId);
  if (!r.meta.changes) return false;
  await audit(env, businessId, actorUserId, 'license.activated', 'license', licenseId, 'auto-assigned by e-mail');
  return true;
}

/**
 * If an unused license was issued to this business owner's (or the business's) e-mail, activate it.
 * Anti-squatting: when an e-mail provider is configured the owner's address must be verified; without a
 * provider verification is impossible, so the admin's choice of e-mail is trusted.
 */
export async function autoBindForBusiness(env: Env, businessId: string): Promise<boolean> {
  const b = await first<any>(env, `SELECT b.email biz_email, u.id uid, u.email owner_email, u.email_verified FROM businesses b JOIN users u ON u.id=b.owner_user_id WHERE b.id=?`, businessId);
  if (!b) return false;
  if (env.RESEND_API_KEY && !b.email_verified) return false;
  const emails = [...new Set([b.owner_email, b.biz_email].filter(Boolean).map((e: string) => e.toLowerCase()))];
  const lic = await first<any>(env, `SELECT id FROM licenses WHERE business_id IS NULL AND status='unused' AND lower(issued_to_email) IN (${emails.map(() => '?').join(',')}) ORDER BY created_at LIMIT 1`, ...emails);
  return lic ? bindLicense(env, lic.id, businessId, b.uid) : false;
}

/** Admin sweep: activate every free license whose e-mail matches an unlicensed business. Returns the number bound. */
export async function autoBindAll(env: Env): Promise<number> {
  const rows = await all<any>(env, `SELECT b.id FROM businesses b WHERE NOT EXISTS (SELECT 1 FROM licenses l WHERE l.business_id=b.id)`);
  let n = 0;
  for (const r of rows) if (await autoBindForBusiness(env, r.id)) n++;
  return n;
}
