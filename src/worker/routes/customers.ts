import { get, del } from '../router';
import { HttpError, notFound } from '../lib/http';
import { all, first, run, batch, stmt, branchClause } from '../lib/db';
import { audit } from '../lib/log';

get('/api/customers', async (ctx) => {
  const q = ctx.url.searchParams.get('q')?.trim();
  const page = Math.max(1, Number(ctx.url.searchParams.get('page')) || 1);
  const [bc, bb] = branchClause(ctx.branchIds, 'o.branch_id');
  const like = q ? `%${q.replace(/[%_\\]/g, '\\$&')}%` : null;
  const rows = await all<any>(ctx.env, `SELECT c.id, c.name, c.phone, c.anonymized_at, COUNT(o.id) orders,
      COALESCE(SUM(CASE WHEN o.status<>'cancelled' THEN o.total END),0) spent, MAX(o.placed_at) last_order, MIN(o.placed_at) first_order
    FROM customers c JOIN orders o ON o.customer_id=c.id${bc}
    WHERE c.business_id=? ${like ? `AND (c.name LIKE ? ESCAPE '\\' OR c.phone LIKE ? ESCAPE '\\')` : ''}
    GROUP BY c.id ORDER BY last_order DESC LIMIT 30 OFFSET ?`, ...bb, ctx.businessId, ...(like ? [like, like] : []), (page - 1) * 30);
  return { customers: rows.map((r) => ({ id: r.id, name: r.name, phone: r.phone, anonymized: !!r.anonymized_at, orders: r.orders, spent: r.spent, lastOrderAt: r.last_order, firstOrderAt: r.first_order })), page };
}, { perm: 'customers.view' });

get('/api/customers/:id', async (ctx) => {
  const c = await first<any>(ctx.env, 'SELECT id,name,phone,anonymized_at FROM customers WHERE id=? AND business_id=?', ctx.params.id, ctx.businessId);
  if (!c) throw notFound();
  const [bc, bb] = branchClause(ctx.branchIds, 'branch_id');
  const orders = await all<any>(ctx.env, `SELECT id,order_number,marketplace_id,status,total,currency,placed_at FROM orders WHERE customer_id=? AND business_id=?${bc} ORDER BY placed_at DESC LIMIT 50`, c.id, ctx.businessId, ...bb);
  return { customer: { id: c.id, name: c.name, phone: c.phone, anonymized: !!c.anonymized_at }, orders: orders.map((o) => ({ id: o.id, orderNumber: o.order_number, marketplaceId: o.marketplace_id, status: o.status, total: o.total, currency: o.currency, placedAt: o.placed_at })) };
}, { perm: 'customers.view' });

/** Privacy erasure: remove personal data now, keep order financials for reporting. */
del('/api/customers/:id', async (ctx) => {
  const c = await first<any>(ctx.env, 'SELECT id FROM customers WHERE id=? AND business_id=?', ctx.params.id, ctx.businessId);
  if (!c) throw notFound();
  await batch(ctx.env, [
    stmt(ctx.env, `UPDATE orders SET customer_name=NULL, customer_phone=NULL, delivery_address=NULL, delivery_notes=NULL, raw_json=NULL WHERE customer_id=? AND business_id=?`, c.id, ctx.businessId),
    stmt(ctx.env, `UPDATE customers SET name=NULL, phone=NULL, phone_key='anon:'||id, anonymized_at=? WHERE id=?`, new Date().toISOString(), c.id)
  ]);
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'customer.erased', 'customer', c.id);
  return { ok: true };
}, { perm: 'settings.manage' });
export { HttpError, run };
