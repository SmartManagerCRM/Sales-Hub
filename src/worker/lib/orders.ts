import type { Ctx, Env } from '../env';
import { TRANSITIONS, type OrderStatus } from '../../shared/constants';
import { HttpError, notFound } from './http';
import { first, run, batch, stmt } from './db';
import { nowIso, uuid } from './util';
import { pushStatus, recordPush, type PushResult } from '../integrations/core/status-sync';

/** Load an order of the caller's business (and branch scope). Tenant isolation lives here. */
export async function loadOrder(ctx: Ctx, id: string) {
  const o = await first<any>(ctx.env, 'SELECT * FROM orders WHERE id=? AND business_id=?', id, ctx.businessId);
  if (!o) throw notFound();
  if (ctx.branchIds && !ctx.branchIds.includes(o.branch_id)) throw notFound();
  return o;
}

export interface Actor { userId?: string; source: 'user' | 'driver' | 'system' | 'supplier' }

/**
 * Transition an order. Local state changes immediately; propagation to the marketplace is attempted only if the
 * connector supports it, and its true outcome (synced / pending / failed / not supported) is recorded and shown.
 */
export async function applyStatus(env: Env, order: any, to: OrderStatus, actor: Actor, opts: { reason?: string; note?: string } = {}): Promise<PushResult> {
  const from = order.status as OrderStatus;
  if (!TRANSITIONS[from]?.includes(to)) throw new HttpError(409, 'invalid_transition', `Cannot move an order from ${from} to ${to}`);
  const now = nowIso(), histId = uuid();
  await batch(env, [
    stmt(env, `UPDATE orders SET status=?, updated_at=?, completed_at=CASE WHEN ?='completed' THEN ? ELSE completed_at END,
      cancelled_reason=CASE WHEN ?='cancelled' THEN ? ELSE cancelled_reason END WHERE id=? AND business_id=? AND status=?`, to, now, to, now, to, opts.reason ?? null, order.id, order.business_id, from),
    stmt(env, `INSERT INTO order_status_history(id,order_id,business_id,from_status,to_status,actor_user_id,source,note,sync_status,created_at) VALUES(?,?,?,?,?,?,?,?,'pending',?)`,
      histId, order.id, order.business_id, from, to, actor.userId ?? null, actor.source, opts.note ?? opts.reason ?? null, now)
  ]);
  let res: PushResult;
  try { res = await pushStatus(env, order, from, to, opts.reason); }
  catch (e) { res = { state: 'failed', error: (e as Error).message.slice(0, 200) }; }
  await recordPush(env, order.id, histId, res, 1);
  return res;
}

export { run };
