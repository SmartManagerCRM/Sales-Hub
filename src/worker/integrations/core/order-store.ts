import type { Env } from '../../env';
import { all, first, run, stmt, batch } from '../../lib/db';
import { notify } from '../../lib/notify';
import { nowIso, uuid } from '../../lib/util';
import { extractList, normalizeOrder, type NormalizedOrder } from './order-normalizer';
import type { OrderMapping } from './types';

export interface IngestConn { id: string; business_id: string; marketplace_id: string }
export type IngestSource = 'webhook' | 'poll' | 'manual' | 'import';
export interface IngestSummary { received: number; created: number; duplicates: number; updated: number; errors: string[] }

export const phoneKey = (p?: string) => (p ? p.replace(/\D/g, '').replace(/^00/, '').replace(/^0(?=5\d{8}$)/, '966') : '');

interface BranchLink { branch_id: string; external_branch_id: string | null }

export function resolveBranch(links: BranchLink[], ext?: string): string | null {
  if (ext) { const hit = links.find((l) => l.external_branch_id === ext); if (hit) return hit.branch_id; }
  if (links.length === 1 && (!ext || !links.some((l) => l.external_branch_id))) return links[0].branch_id;
  return null;
}

/**
 * Idempotent ingestion. Unique key = connection (marketplace account) + external order id + branch.
 * Re-delivered webhooks and overlapping polls never create duplicates.
 */
export async function ingestOrder(env: Env, conn: IngestConn, o: NormalizedOrder, source: IngestSource, links: BranchLink[], rawJson: string | null, currency: string):
  Promise<{ result: 'created' | 'duplicate' | 'updated' | 'error'; orderId?: string; error?: string }> {
  const branchId = resolveBranch(links, o.externalBranchId);
  if (!branchId) return { result: 'error', error: `Order ${o.externalId}: branch ${o.externalBranchId ? `"${o.externalBranchId}"` : '(none)'} is not mapped to a branch on this connection` };

  const existing = await first<{ id: string; status: string; order_number: string }>(env,
    'SELECT id,status,order_number FROM orders WHERE connection_id=? AND external_order_id=? AND branch_id=?', conn.id, o.externalId, branchId);
  if (existing) {
    // The marketplace is authoritative for cancellations/completions only; local operational progress is never overwritten.
    if ((o.status === 'cancelled' || o.status === 'completed') && existing.status !== o.status && !['cancelled', 'completed'].includes(existing.status)) {
      const now = nowIso();
      await batch(env, [
        stmt(env, `UPDATE orders SET status=?, updated_at=?, completed_at=CASE WHEN ?='completed' THEN ? ELSE completed_at END, cancelled_reason=CASE WHEN ?='cancelled' THEN 'Cancelled by marketplace' ELSE cancelled_reason END WHERE id=?`, o.status, now, o.status, now, o.status, existing.id),
        stmt(env, `INSERT INTO order_status_history(id,order_id,business_id,from_status,to_status,source,note,sync_status,created_at) VALUES(?,?,?,?,?,?,?,?,?)`, uuid(), existing.id, conn.business_id, existing.status, o.status, 'marketplace', 'Reported by marketplace', 'not_applicable', now)
      ]);
      if (o.status === 'cancelled') await notify(env, conn.business_id, 'order_cancelled', { order: existing.order_number }, `/orders?open=${existing.id}`);
      return { result: 'updated', orderId: existing.id };
    }
    return { result: 'duplicate', orderId: existing.id };
  }

  const id = uuid(), now = nowIso();
  const pk = phoneKey(o.customerPhone);
  const stmts: D1PreparedStatement[] = [];
  if (pk) {
    stmts.push(stmt(env, `INSERT INTO customers(id,business_id,name,phone,phone_key) VALUES(?,?,?,?,?)
      ON CONFLICT(business_id,phone_key) DO UPDATE SET name=COALESCE(excluded.name,customers.name), phone=excluded.phone, anonymized_at=NULL`, uuid(), conn.business_id, o.customerName ?? null, o.customerPhone, pk));
  }
  stmts.push(stmt(env, `INSERT INTO orders(id,business_id,connection_id,marketplace_id,branch_id,external_order_id,order_number,status,delivery_method,customer_id,customer_name,customer_phone,
      delivery_address,delivery_notes,currency,subtotal,total,commission,delivery_fee,discount,other_fees,payment_status,payment_method,placed_at,expected_ready_at,source,sync_state,raw_json,created_at,updated_at,completed_at,cancelled_reason)
    VALUES(${['?','?','?','?','?','?','?','?','?', pk ? '(SELECT id FROM customers WHERE business_id=? AND phone_key=?)' : 'NULL', ...Array(22).fill('?')].join(',')})`,
    id, conn.business_id, conn.id, conn.marketplace_id, branchId, o.externalId, o.orderNumber, o.status, o.deliveryMethod,
    ...(pk ? [conn.business_id, pk] : []),
    o.customerName ?? null, o.customerPhone ?? null, o.address ?? null, o.notes ?? null, o.currency ?? currency, o.subtotal, o.total,
    o.commission ?? null, o.deliveryFee ?? null, o.discount ?? null, o.otherFees ?? null, o.paymentStatus, o.paymentMethod ?? null,
    o.placedAt, o.expectedReadyAt ?? null, source, 'not_applicable', rawJson, now, now,
    o.status === 'completed' ? now : null, o.status === 'cancelled' ? 'Cancelled by marketplace' : null));
  for (const it of o.items) {
    stmts.push(stmt(env, 'INSERT INTO order_items(id,order_id,business_id,name,sku,external_product_id,quantity,unit_price,total,options_json,notes) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      uuid(), id, conn.business_id, it.name, it.sku ?? null, it.externalProductId ?? null, it.quantity, it.unitPrice, it.total, JSON.stringify(it.options), it.notes ?? null));
  }
  stmts.push(stmt(env, 'INSERT INTO order_status_history(id,order_id,business_id,from_status,to_status,source,note,sync_status,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
    uuid(), id, conn.business_id, null, o.status, source === 'manual' || source === 'import' ? 'user' : 'marketplace', 'Order received', 'not_applicable', now));
  try {
    await batch(env, stmts);
  } catch (e) {
    if (/UNIQUE/i.test((e as Error).message)) return { result: 'duplicate' }; // concurrent delivery of the same order
    return { result: 'error', error: `Order ${o.externalId}: ${(e as Error).message}` };
  }
  if (o.status === 'new') await notify(env, conn.business_id, 'order_new', { order: o.orderNumber, total: o.total.toFixed(2), currency: o.currency ?? currency }, `/orders?open=${id}`);
  return { result: 'created', orderId: id };
}

export async function ingestPayload(env: Env, conn: IngestConn, payload: unknown, mapping: OrderMapping, source: IngestSource): Promise<IngestSummary> {
  const sum: IngestSummary = { received: 0, created: 0, duplicates: 0, updated: 0, errors: [] };
  const raws = extractList(payload, mapping.listPath).slice(0, 200);
  const links = await all<BranchLink>(env, 'SELECT branch_id, external_branch_id FROM marketplace_branches WHERE connection_id=?', conn.id);
  const biz = await first<{ currency: string }>(env, 'SELECT currency FROM businesses WHERE id=?', conn.business_id);
  for (const raw of raws) {
    sum.received++;
    const n = normalizeOrder(raw, mapping, { currency: biz?.currency ?? 'SAR' });
    if (!n.ok) { sum.errors.push(n.error); continue; }
    const r = await ingestOrder(env, conn, n.order, source, links, JSON.stringify(raw).slice(0, 20_000), biz?.currency ?? 'SAR');
    if (r.result === 'created') sum.created++; else if (r.result === 'duplicate') sum.duplicates++; else if (r.result === 'updated') sum.updated++;
    else sum.errors.push(r.error ?? 'unknown error');
  }
  return sum;
}
export { run };
