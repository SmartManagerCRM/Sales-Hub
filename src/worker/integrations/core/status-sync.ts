import type { Env } from '../../env';
import { first, run } from '../../lib/db';
import { integrationLog } from '../../lib/log';
import { notify } from '../../lib/notify';
import { addSeconds, nowIso, uuid } from '../../lib/util';
import type { OrderStatus } from '../../../shared/constants';
import { buildConnector, getConnection } from './integration-manager';

export type SyncState = 'not_applicable' | 'synced' | 'pending' | 'failed' | 'not_supported';
export interface PushResult { state: SyncState; error?: string; retryAfterSec?: number }
const MAX_ATTEMPTS = 5;
export const backoffSec = (attempt: number) => Math.min(60 * 2 ** attempt, 6 * 3600);

/**
 * Push one status change to the originating marketplace — only if its connector really supports it.
 * Never reports 'synced' unless the marketplace accepted the call.
 */
export async function pushStatus(env: Env, order: { id: string; business_id: string; connection_id: string; external_order_id: string; source: string }, from: string | null, to: OrderStatus, reason = ''): Promise<PushResult> {
  const conn = await getConnection(env, order.business_id, order.connection_id);
  if (!conn || conn.method === 'manual' || order.source === 'manual' || order.source === 'import') return { state: 'not_applicable' };
  const { connector } = await buildConnector(env, conn);
  let r;
  if (to === 'accepted' && connector.capabilities.has('acceptOrder')) r = await connector.acceptOrder(order.external_order_id);
  else if (to === 'cancelled' && from === 'new' && connector.capabilities.has('rejectOrder')) r = await connector.rejectOrder(order.external_order_id, reason || 'Rejected by merchant');
  else if (connector.capabilities.has('updateOrderStatus')) r = await connector.updateOrderStatus(order.external_order_id, to);
  else return { state: 'not_supported', error: 'This marketplace connection does not support pushing status changes; the change is local only.' };
  if (r.ok) return { state: 'synced' };
  if (r.unsupported) return { state: 'not_supported', error: r.error };
  await integrationLog(env, order.business_id, conn.id, 'error', 'push_status_failed', `${order.external_order_id} → ${to}: ${r.error}`);
  return { state: r.retryable ? 'pending' : 'failed', error: r.error, retryAfterSec: r.retryAfterSec };
}

export async function recordPush(env: Env, orderId: string, historyId: string, res: PushResult, attempts: number) {
  await run(env, 'UPDATE order_status_history SET sync_status=?, sync_error=? WHERE id=?', res.state, res.error ?? null, historyId);
  await run(env, 'UPDATE orders SET sync_state=?, sync_error=?, updated_at=? WHERE id=?', res.state, res.error ?? null, nowIso(), orderId);
  if (res.state === 'pending') {
    if (attempts >= MAX_ATTEMPTS) return recordPush(env, orderId, historyId, { state: 'failed', error: `${res.error} (gave up after ${attempts} attempts)` }, attempts);
    const o = await first<{ business_id: string; connection_id: string }>(env, 'SELECT business_id, connection_id FROM orders WHERE id=?', orderId);
    if (o) await run(env, `INSERT INTO synchronization_jobs(id,business_id,connection_id,kind,payload_json,status,attempts,run_at,created_at) VALUES(?,?,?,?,?,?,?,?,?)`,
      uuid(), o.business_id, o.connection_id, 'push_status', JSON.stringify({ orderId, historyId }), 'queued', attempts, addSeconds(nowIso(), Math.max(res.retryAfterSec ?? 0, backoffSec(attempts))), nowIso());
  } else if (res.state === 'failed') {
    const o = await first<{ business_id: string; order_number: string; id: string }>(env, 'SELECT business_id, order_number, id FROM orders WHERE id=?', orderId);
    if (o) await notify(env, o.business_id, 'sync_failed', { order: o.order_number }, `/orders?open=${o.id}`);
  }
}

/** Job runner for queued push retries. */
export async function runPushJob(env: Env, job: { id: string; payload_json: string; attempts: number }) {
  const { orderId, historyId } = JSON.parse(job.payload_json) as { orderId: string; historyId: string };
  const order = await first<any>(env, 'SELECT * FROM orders WHERE id=?', orderId);
  const hist = await first<any>(env, 'SELECT * FROM order_status_history WHERE id=?', historyId);
  if (!order || !hist || hist.sync_status !== 'pending') { await run(env, `UPDATE synchronization_jobs SET status='done', finished_at=? WHERE id=?`, nowIso(), job.id); return; }
  const attempts = job.attempts + 1;
  const res = await pushStatus(env, order, hist.from_status, hist.to_status, order.cancelled_reason ?? '');
  await run(env, `UPDATE synchronization_jobs SET status=?, attempts=?, finished_at=?, error=? WHERE id=?`, res.state === 'pending' ? 'failed' : 'done', attempts, nowIso(), res.error ?? null, job.id);
  await recordPush(env, orderId, historyId, res, attempts);
}
