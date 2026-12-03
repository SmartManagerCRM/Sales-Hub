import { get, post } from '../router';
import { HttpError, bad, readJson, validate } from '../lib/http';
import { all, first, branchClause } from '../lib/db';
import { audit } from '../lib/log';
import { nowIso, randomToken, safeJson } from '../lib/util';
import { ORDER_STATUSES, PREP_STATUSES, type OrderStatus } from '../../shared/constants';
import { applyStatus, loadOrder } from '../lib/orders';
import { ingestOrder, ingestPayload } from '../integrations/core/order-store';
import { CANONICAL_MAPPING, normalizeOrder } from '../integrations/core/order-normalizer';
import { buildConnector, getConnection } from '../integrations/core/integration-manager';
import { pushStatus, recordPush } from '../integrations/core/status-sync';
import type { Ctx } from '../env';

function filters(ctx: Ctx, skipStatus = false) {
  const q = ctx.url.searchParams;
  let where = 'o.business_id=?';
  const binds: unknown[] = [ctx.businessId];
  const [bc, bb] = branchClause(ctx.branchIds, 'o.branch_id');
  where += bc; binds.push(...bb);
  const status = q.get('status');
  if (!skipStatus && status && status !== 'all') {
    if (status === 'delayed') { where += ` AND o.status IN ('new','accepted','preparing') AND o.expected_ready_at IS NOT NULL AND o.expected_ready_at<?`; binds.push(nowIso()); }
    else if ((ORDER_STATUSES as readonly string[]).includes(status)) { where += ' AND o.status=?'; binds.push(status); }
  }
  for (const [param, col] of [['marketplace', 'o.marketplace_id'], ['branch', 'o.branch_id'], ['delivery', 'o.delivery_method'], ['connection', 'o.connection_id']] as const) {
    const v = q.get(param); if (v) { where += ` AND ${col}=?`; binds.push(v); }
  }
  const from = q.get('from'), to = q.get('to');
  if (from) { where += ' AND o.placed_at>=?'; binds.push(from); }
  if (to) { where += ' AND o.placed_at<?'; binds.push(to); }
  const min = Number(q.get('min')), max = Number(q.get('max'));
  if (q.get('min') && Number.isFinite(min)) { where += ' AND o.total>=?'; binds.push(min); }
  if (q.get('max') && Number.isFinite(max)) { where += ' AND o.total<=?'; binds.push(max); }
  const s = q.get('q')?.trim();
  if (s) { where += ` AND (o.order_number LIKE ? ESCAPE '\\' OR o.customer_name LIKE ? ESCAPE '\\' OR o.customer_phone LIKE ? ESCAPE '\\')`; const like = `%${s.replace(/[%_\\]/g, '\\$&')}%`; binds.push(like, like, like); }
  return { where, binds };
}

const shape = (o: any) => ({
  id: o.id, orderNumber: o.order_number, marketplaceId: o.marketplace_id, connectionId: o.connection_id, branchId: o.branch_id, branchName: o.branch_name,
  status: o.status, deliveryMethod: o.delivery_method, customerName: o.customer_name, customerPhone: o.customer_phone, deliveryAddress: o.delivery_address, deliveryNotes: o.delivery_notes,
  currency: o.currency, subtotal: o.subtotal, total: o.total, commission: o.commission, deliveryFee: o.delivery_fee, discount: o.discount, otherFees: o.other_fees,
  paymentStatus: o.payment_status, paymentMethod: o.payment_method, placedAt: o.placed_at, expectedReadyAt: o.expected_ready_at, completedAt: o.completed_at,
  cancelledReason: o.cancelled_reason, source: o.source, syncState: o.sync_state, syncError: o.sync_error, externalOrderId: o.external_order_id,
  delayed: PREP_STATUSES.includes(o.status) && !!o.expected_ready_at && o.expected_ready_at < nowIso()
});

get('/api/orders', async (ctx) => {
  const { where, binds } = filters(ctx);
  const limit = Math.min(100, Math.max(1, Number(ctx.url.searchParams.get('limit')) || 30));
  const page = Math.max(1, Number(ctx.url.searchParams.get('page')) || 1);
  const rows = await all<any>(ctx.env, `SELECT o.*, b.name branch_name FROM orders o JOIN branches b ON b.id=o.branch_id WHERE ${where} ORDER BY o.placed_at DESC LIMIT ? OFFSET ?`, ...binds, limit, (page - 1) * limit);
  const total = (await first<any>(ctx.env, `SELECT COUNT(*) n FROM orders o WHERE ${where}`, ...binds))?.n ?? 0;
  const ids = rows.map((r) => r.id);
  const items = ids.length ? await all<any>(ctx.env, `SELECT order_id,name,quantity,options_json FROM order_items WHERE business_id=? AND order_id IN (${ids.map(() => '?').join(',')})`, ctx.businessId, ...ids) : [];
  return {
    total, page, limit,
    orders: rows.map((r) => ({ ...shape(r), items: items.filter((i) => i.order_id === r.id).map((i) => ({ name: i.name, quantity: i.quantity, options: safeJson(i.options_json, []) })) }))
  };
}, { perm: 'orders.view' });

get('/api/orders/counts', async (ctx) => {
  const { where, binds } = filters(ctx, true);
  const rows = await all<any>(ctx.env, `SELECT o.status, COUNT(*) n FROM orders o WHERE ${where} GROUP BY o.status`, ...binds);
  const delayed = (await first<any>(ctx.env, `SELECT COUNT(*) n FROM orders o WHERE ${where} AND o.status IN ('new','accepted','preparing') AND o.expected_ready_at IS NOT NULL AND o.expected_ready_at<?`, ...binds, nowIso()))?.n ?? 0;
  const counts: Record<string, number> = { all: 0, delayed };
  for (const r of rows) { counts[r.status] = r.n; counts.all += r.n; }
  return { counts };
}, { perm: 'orders.view' });

get('/api/orders/:id', async (ctx) => {
  const o = await loadOrder(ctx, ctx.params.id);
  const [branch, items, history, assignment, delivery, conn] = await Promise.all([
    first<any>(ctx.env, 'SELECT name,address FROM branches WHERE id=?', o.branch_id),
    all<any>(ctx.env, 'SELECT * FROM order_items WHERE order_id=? AND business_id=?', o.id, ctx.businessId),
    all<any>(ctx.env, `SELECT h.*, u.name actor_name FROM order_status_history h LEFT JOIN users u ON u.id=h.actor_user_id WHERE h.order_id=? AND h.business_id=? ORDER BY h.created_at, h.rowid`, o.id, ctx.businessId),
    first<any>(ctx.env, `SELECT a.*, d.name driver_name, d.phone driver_phone FROM driver_assignments a JOIN drivers d ON d.id=a.driver_id WHERE a.order_id=? AND a.business_id=? AND a.status NOT IN ('declined','cancelled') ORDER BY a.assigned_at DESC LIMIT 1`, o.id, ctx.businessId),
    first<any>(ctx.env, `SELECT dl.*, s.name supplier_name FROM deliveries dl JOIN delivery_suppliers s ON s.id=dl.supplier_id WHERE dl.order_id=? AND dl.business_id=? AND dl.status<>'cancelled' ORDER BY dl.created_at DESC LIMIT 1`, o.id, ctx.businessId),
    getConnection(ctx.env, ctx.businessId!, o.connection_id)
  ]);
  const caps = conn ? [...(await buildConnector(ctx.env, conn, false)).connector.capabilities] : [];
  return {
    order: { ...shape({ ...o, branch_name: branch?.name }), branchAddress: branch?.address },
    items: items.map((i) => ({ id: i.id, name: i.name, sku: i.sku, quantity: i.quantity, unitPrice: i.unit_price, total: i.total, options: safeJson(i.options_json, []), notes: i.notes })),
    history: history.map((h) => ({ id: h.id, from: h.from_status, to: h.to_status, source: h.source, actor: h.actor_name, note: h.note, syncStatus: h.sync_status, syncError: h.sync_error, at: h.created_at })),
    assignment: assignment ? { id: assignment.id, status: assignment.status, driverId: assignment.driver_id, driverName: assignment.driver_name, driverPhone: assignment.driver_phone, assignedAt: assignment.assigned_at } : null,
    delivery: delivery ? { id: delivery.id, supplierName: delivery.supplier_name, status: delivery.status, fee: delivery.fee, trackingUrl: delivery.tracking_url, error: delivery.error } : null,
    connection: conn ? { id: conn.id, name: conn.name, method: conn.method, capabilities: caps } : null
  };
}, { perm: 'orders.view' });

post('/api/orders/:id/status', async (ctx) => {
  const v = validate(await readJson(ctx), { to: { required: true, enum: ORDER_STATUSES }, reason: { max: 300 } });
  const o = await loadOrder(ctx, ctx.params.id);
  // Assignment steps carry delivery data and have dedicated endpoints.
  if (v.to === 'assigned') throw bad('use_assign_endpoint');
  if (v.to === 'cancelled' && !v.reason) throw new HttpError(422, 'validation_failed', 'A reason is required', { reason: 'required' });
  const res = await applyStatus(ctx.env, o, v.to as OrderStatus, { userId: ctx.user!.id, source: 'user' }, { reason: v.reason });
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'order.status', 'order', o.id, `${o.status}→${v.to} sync:${res.state}`);
  return { ok: true, sync: res };
}, { perm: 'orders.update' });

post('/api/orders/:id/retry-sync', async (ctx) => {
  const o = await loadOrder(ctx, ctx.params.id);
  const h = await first<any>(ctx.env, `SELECT * FROM order_status_history WHERE order_id=? AND sync_status IN ('failed','pending','not_supported') ORDER BY created_at DESC, rowid DESC LIMIT 1`, o.id);
  if (!h) throw new HttpError(409, 'nothing_to_retry');
  const res = await pushStatus(ctx.env, o, h.from_status, h.to_status, o.cancelled_reason ?? '');
  await recordPush(ctx.env, o.id, h.id, res, 5); // user-initiated: single attempt, no automatic re-queue loop
  return { ok: res.state === 'synced', sync: res };
}, { perm: 'orders.update' });

/* ── manual order entry & CSV/JSON import (the fallback for marketplaces without API access) ── */
post('/api/orders/manual', async (ctx) => {
  const b = await readJson(ctx);
  const v = validate(b, { connectionId: { required: true }, branchId: { required: true }, customerName: { max: 120 }, customerPhone: { max: 30 }, address: { max: 300 }, notes: { max: 300 },
    externalId: { max: 60 }, total: { type: 'number', min: 0, max: 1_000_000 }, expectedMinutes: { type: 'number', min: 1, max: 600 }, deliveryMethod: { enum: ['marketplace', 'pickup'] as const } });
  const conn = await getConnection(ctx.env, ctx.businessId!, v.connectionId);
  if (!conn || conn.status === 'paused') throw bad('invalid_connection');
  const link = await first(ctx.env, 'SELECT 1 x FROM marketplace_branches WHERE connection_id=? AND branch_id=?', conn.id, v.branchId);
  if (!link) throw bad('branch_not_linked');
  if (ctx.branchIds && !ctx.branchIds.includes(v.branchId)) throw new HttpError(403, 'forbidden');
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 100).map((i: any) => ({ name: String(i.name ?? '').slice(0, 160), quantity: Number(i.quantity) || 1, unit_price: Number(i.unitPrice) || 0 })).filter((i: any) => i.name);
  if (!items.length) throw new HttpError(422, 'validation_failed', 'At least one item is required', { items: 'required' });
  const biz = await first<any>(ctx.env, 'SELECT currency FROM businesses WHERE id=?', ctx.businessId);
  const sum = items.reduce((s: number, i: any) => s + i.quantity * i.unit_price, 0);
  const ext = v.externalId ?? `MAN-${Date.now().toString(36).toUpperCase()}-${randomToken(3)}`;
  const n = normalizeOrder({
    id: ext, number: ext, status: 'new', created_at: nowIso(), total: v.total ?? sum, subtotal: sum, customer: { name: v.customerName, phone: v.customerPhone }, delivery_address: v.address, notes: v.notes, branch_id: undefined,
    delivery_method: v.deliveryMethod, expected_ready_at: new Date(Date.now() + (v.expectedMinutes ?? 20) * 60000).toISOString(), items
  }, CANONICAL_MAPPING, { currency: biz.currency });
  if (!n.ok) throw bad(n.error);
  const r = await ingestOrder(ctx.env, conn, n.order, 'manual', [{ branch_id: v.branchId, external_branch_id: null }], null, biz.currency);
  if (r.result === 'error') throw bad('ingest_failed', r.error);
  if (r.result === 'duplicate') throw new HttpError(409, 'duplicate_order');
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'order.manual', 'order', r.orderId);
  return { ok: true, id: r.orderId };
}, { perm: 'orders.update' });

post('/api/orders/import', async (ctx) => {
  const b = await readJson(ctx, 1_000_000);
  const conn = await getConnection(ctx.env, ctx.businessId!, String(b.connectionId ?? ''));
  if (!conn) throw bad('invalid_connection');
  if (!Array.isArray(b.orders) || !b.orders.length) throw bad('no_orders');
  const links = await all<any>(ctx.env, 'SELECT branch_id FROM marketplace_branches WHERE connection_id=?', conn.id);
  // Imported rows may name a branch by id; otherwise the connection's single branch is used. Idempotent on (connection, order id, branch).
  const sum = await ingestPayload(ctx.env, conn, b.orders.slice(0, 200).map((o: any) => ({ ...o, branch_id: links.some((l) => l.branch_id === o.branch_id) ? undefined : o.branch_id })), { ...CANONICAL_MAPPING, listPath: '' }, 'import');
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'order.import', 'connection', conn.id, `${sum.created} created`);
  return { ok: true, ...sum };
}, { perm: 'orders.update' });
