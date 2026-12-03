import type { Env } from '../../env';
import { all, first, run } from '../../lib/db';
import { bump, integrationLog } from '../../lib/log';
import { notify } from '../../lib/notify';
import { addSeconds, nowIso, safeJson } from '../../lib/util';
import { buildConnector, effectiveMapping, definitionConfig, type ConnectionRow } from './integration-manager';
import { ingestPayload, type IngestSummary } from './order-store';
import { runPushJob } from './status-sync';

const MAX_POLLS_PER_TICK = 10;   // free plan: 50 subrequests / invocation
const MAX_JOBS_PER_TICK = 10;
const FAILURES_BEFORE_ERROR = 3;
export const MIN_POLL_SEC = 60;

/** Exponential backoff with cap: interval · 2^failures, max 6 h. */
export const nextDelaySec = (interval: number, failures: number, retryAfter?: number) =>
  Math.max(retryAfter ?? 0, Math.min(interval * 2 ** Math.max(0, failures), 6 * 3600));

export async function syncConnection(env: Env, conn: ConnectionRow, trigger: 'cron' | 'manual'): Promise<{ ok: boolean; summary?: IngestSummary; error?: string }> {
  const now = nowIso();
  if (conn.method === 'manual' || conn.method === 'smart_connector') return { ok: false, error: 'This connection receives orders via webhook or manual entry; there is nothing to poll.' };
  const { connector } = await buildConnector(env, conn);
  if (!connector.capabilities.has('fetchOrders')) {
    // Never pretend: polling is impossible without a configured orders endpoint.
    await run(env, 'UPDATE marketplace_connections SET polling_enabled=0, next_sync_at=NULL WHERE id=?', conn.id);
    return { ok: false, error: 'Order polling is not available: no orders endpoint is configured for this marketplace.' };
  }
  const since = conn.last_success_at ? addSeconds(conn.last_success_at, -120) : undefined; // small overlap; ingestion is idempotent
  const r = await connector.fetchOrders(since);
  await bump(env, 'polls');
  if (!r.ok) {
    const failures = conn.consecutive_failures + 1;
    const expired = !!r.authFailed;
    const status = expired ? 'expired' : failures >= FAILURES_BEFORE_ERROR ? 'error' : conn.status;
    await run(env, `UPDATE marketplace_connections SET last_sync_at=?, error_count=error_count+1, consecutive_failures=?, last_error=?, status=?, next_sync_at=?, test_ok=CASE WHEN ? THEN 0 ELSE test_ok END WHERE id=?`,
      now, failures, r.error.slice(0, 300), status, expired ? null : addSeconds(now, nextDelaySec(conn.poll_interval_sec, failures, r.retryAfterSec)), expired ? 1 : 0, conn.id);
    await integrationLog(env, conn.business_id, conn.id, 'error', expired ? 'auth_expired' : 'poll_failed', r.error);
    if ((expired || failures === FAILURES_BEFORE_ERROR) && conn.status !== status) await notify(env, conn.business_id, 'connection_failed', { connection: conn.name }, '/marketplaces');
    else if (trigger === 'manual' || failures === 1) await notify(env, conn.business_id, 'sync_failed', { order: conn.name }, '/marketplaces');
    return { ok: false, error: r.error };
  }
  const cfg = await definitionConfig(env, conn.marketplace_id);
  const summary = await ingestPayload(env, conn, r.data.orders, { ...effectiveMapping(conn.marketplace_id, cfg), listPath: '' }, 'poll');
  await run(env, `UPDATE marketplace_connections SET last_sync_at=?, last_success_at=?, consecutive_failures=0, last_error=NULL, status='active', next_sync_at=? WHERE id=?`,
    now, now, conn.polling_enabled ? addSeconds(now, conn.poll_interval_sec) : null, conn.id);
  if (summary.errors.length) await integrationLog(env, conn.business_id, conn.id, 'warn', 'ingest_errors', summary.errors.slice(0, 3).join('; '));
  await integrationLog(env, conn.business_id, conn.id, 'info', 'poll_ok', `received ${summary.received}, new ${summary.created}, duplicates ${summary.duplicates}`);
  return { ok: true, summary };
}

export async function runScheduled(env: Env) {
  const now = nowIso();
  await bump(env, 'cron_runs');
  // 1) due polls (webhooks are preferred; polling is only for connections that opt in and have an orders endpoint)
  const due = await all<ConnectionRow>(env, `SELECT * FROM marketplace_connections WHERE status IN ('active','pending','error') AND polling_enabled=1 AND test_ok=1
    AND method IN ('api','client_credentials') AND (next_sync_at IS NULL OR next_sync_at<=?) ORDER BY next_sync_at LIMIT ?`, now, MAX_POLLS_PER_TICK);
  for (const c of due) {
    try { await syncConnection(env, c, 'cron'); } catch (e) { await integrationLog(env, c.business_id, c.id, 'error', 'poll_exception', (e as Error).message); }
  }
  // 2) retry queue for status pushes
  const jobs = await all<any>(env, `SELECT * FROM synchronization_jobs WHERE status='queued' AND kind='push_status' AND run_at<=? ORDER BY run_at LIMIT ?`, now, MAX_JOBS_PER_TICK);
  for (const j of jobs) {
    await run(env, `UPDATE synchronization_jobs SET status='running', started_at=? WHERE id=? AND status='queued'`, now, j.id);
    try { await runPushJob(env, j); } catch (e) { await run(env, `UPDATE synchronization_jobs SET status='dead', error=? WHERE id=?`, (e as Error).message.slice(0, 300), j.id); }
  }
  // 3) delayed-order detection (one notification per order)
  const late = await all<any>(env, `SELECT id, business_id, order_number FROM orders WHERE status IN ('new','accepted','preparing') AND expected_ready_at IS NOT NULL AND expected_ready_at<? AND delay_notified=0 LIMIT 50`, now);
  for (const o of late) {
    await run(env, 'UPDATE orders SET delay_notified=1 WHERE id=?', o.id);
    await notify(env, o.business_id, 'order_delayed', { order: o.order_number }, `/orders?open=${o.id}`);
  }
  // 4) nightly housekeeping at 03:00 UTC
  const d = new Date();
  if (d.getUTCHours() === 3 && d.getUTCMinutes() < 5) await housekeeping(env);
}

/** Data retention + cleanup of ephemeral rows (keeps D1 storage inside the free allowance). */
export async function housekeeping(env: Env) {
  const now = new Date();
  const iso = (days: number) => new Date(now.getTime() - days * 86400_000).toISOString();
  await run(env, 'DELETE FROM sessions WHERE expires_at<? OR revoked_at<?', now.toISOString(), iso(7));
  await run(env, 'DELETE FROM auth_tokens WHERE expires_at<?', iso(2));
  await run(env, 'DELETE FROM rate_limits WHERE window_start<?', Math.floor(now.getTime() / 1000) - 86400);
  await run(env, `DELETE FROM integration_logs WHERE created_at<? AND level='info'`, iso(14));
  await run(env, 'DELETE FROM integration_logs WHERE created_at<?', iso(60));
  await run(env, 'DELETE FROM notifications WHERE created_at<?', iso(60));
  await run(env, `DELETE FROM synchronization_jobs WHERE created_at<? AND status IN ('done','failed','dead')`, iso(14));
  await run(env, 'DELETE FROM usage_counters WHERE day<?', iso(90).slice(0, 10));
  // privacy: per-business retention of customer PII (default 90 days after the order)
  const biz = await all<{ id: string; settings_json: string }>(env, 'SELECT id, settings_json FROM businesses');
  for (const b of biz) {
    const days = Math.max(7, Number(safeJson<any>(b.settings_json, {}).customerRetentionDays ?? 90));
    const cutoff = iso(days);
    await run(env, `UPDATE orders SET customer_name=NULL, customer_phone=NULL, delivery_address=NULL, delivery_notes=NULL, raw_json=NULL
      WHERE business_id=? AND placed_at<? AND status IN ('completed','cancelled') AND (customer_phone IS NOT NULL OR raw_json IS NOT NULL OR delivery_address IS NOT NULL)`, b.id, cutoff);
    await run(env, `UPDATE customers SET name=NULL, phone=NULL, phone_key='anon:'||id, anonymized_at=? WHERE business_id=? AND anonymized_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id=customers.id AND o.placed_at>=?)`, now.toISOString(), b.id, cutoff);
  }
}
export { first };
