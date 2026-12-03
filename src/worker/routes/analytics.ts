import { get } from '../router';
import { all, first, branchClause } from '../lib/db';
import { resolveRange } from '../lib/time';
import { nowIso } from '../lib/util';
import { can } from '../../shared/constants';
import { HttpError } from '../lib/http';
import type { Ctx } from '../env';

async function scope(ctx: Ctx) {
  const biz = await first<any>(ctx.env, 'SELECT timezone,currency FROM businesses WHERE id=?', ctx.businessId);
  const q = ctx.url.searchParams;
  const range = resolveRange(q.get('range') ?? 'today', biz.timezone, q.get('from'), q.get('to'));
  const [bc, bb] = branchClause(ctx.branchIds, 'o.branch_id');
  let where = `o.business_id=? AND o.placed_at>=? AND o.placed_at<?${bc}`;
  const binds: unknown[] = [ctx.businessId, range.from, range.to, ...bb];
  const branch = q.get('branch'); if (branch) { where += ' AND o.branch_id=?'; binds.push(branch); }
  const mp = q.get('marketplace'); if (mp) { where += ' AND o.marketplace_id=?'; binds.push(mp); }
  return { range, where, binds, currency: biz.currency, tz: biz.timezone };
}
const offsetMod = (m: number) => `${m >= 0 ? '+' : '-'}${Math.abs(m)} minutes`;

get('/api/analytics/overview', async (ctx) => {
  const { range, where, binds, currency } = await scope(ctx);
  const now = nowIso();
  const k = (await first<any>(ctx.env, `SELECT COUNT(*) orders,
      COALESCE(SUM(CASE WHEN o.status<>'cancelled' THEN o.total END),0) sales,
      SUM(o.status='new') n_new, SUM(o.status IN ('accepted','preparing')) n_prep, SUM(o.status IN ('ready','assigned')) n_ready, SUM(o.status='out_for_delivery') n_out,
      SUM(o.status='completed') n_done, SUM(o.status='cancelled') n_cancel,
      SUM(o.status IN ('new','accepted','preparing') AND o.expected_ready_at IS NOT NULL AND o.expected_ready_at<?) n_delayed,
      COALESCE(AVG(CASE WHEN o.status<>'cancelled' THEN o.total END),0) aov
    FROM orders o WHERE ${where}`, now, ...binds)) ?? {};
  const daily = await all<any>(ctx.env, `SELECT date(o.placed_at, ?) day, COUNT(*) orders, COALESCE(SUM(CASE WHEN o.status<>'cancelled' THEN o.total END),0) sales
    FROM orders o WHERE ${where} GROUP BY day ORDER BY day`, offsetMod(range.offsetMinutes), ...binds);
  const byMp = await all<any>(ctx.env, `SELECT o.marketplace_id, COUNT(*) orders, COALESCE(SUM(CASE WHEN o.status<>'cancelled' THEN o.total END),0) sales FROM orders o WHERE ${where} GROUP BY o.marketplace_id ORDER BY orders DESC`, ...binds);
  const status = await all<any>(ctx.env, `SELECT o.status, COUNT(*) n FROM orders o WHERE ${where} GROUP BY o.status`, ...binds);
  const top = await all<any>(ctx.env, `SELECT i.name, SUM(i.quantity) qty, SUM(i.total) revenue FROM order_items i JOIN orders o ON o.id=i.order_id WHERE ${where} AND o.status<>'cancelled' GROUP BY i.name ORDER BY qty DESC LIMIT 8`, ...binds);
  const [bc, bb] = branchClause(ctx.branchIds, 'mb.branch_id');
  const cards = await all<any>(ctx.env, `SELECT c.id, c.marketplace_id, c.name, c.method, c.status, c.last_success_at, c.last_sync_at, c.error_count, c.test_ok,
      (SELECT COUNT(DISTINCT mb.branch_id) FROM marketplace_branches mb WHERE mb.connection_id=c.id${bc}) branches,
      (SELECT COUNT(*) FROM orders o WHERE o.connection_id=c.id AND o.placed_at>=? AND o.placed_at<?) orders,
      (SELECT COALESCE(SUM(o.total),0) FROM orders o WHERE o.connection_id=c.id AND o.placed_at>=? AND o.placed_at<? AND o.status<>'cancelled') sales
    FROM marketplace_connections c WHERE c.business_id=? ORDER BY c.created_at`, ...bb, range.from, range.to, range.from, range.to, ctx.businessId);
  const hasConnections = (cards.length ?? 0) > 0;
  const prep = await first<any>(ctx.env, `SELECT AVG((julianday(h.created_at)-julianday(o.placed_at))*1440) m, COUNT(*) n FROM order_status_history h JOIN orders o ON o.id=h.order_id WHERE ${where} AND h.to_status='ready'`, ...binds);
  const del = await first<any>(ctx.env, `SELECT AVG((julianday(h2.created_at)-julianday(h1.created_at))*1440) m, COUNT(*) n FROM order_status_history h1 JOIN order_status_history h2 ON h2.order_id=h1.order_id AND h2.to_status='completed' JOIN orders o ON o.id=h1.order_id WHERE ${where} AND h1.to_status='out_for_delivery'`, ...binds);
  return {
    range, currency, hasConnections,
    kpis: { orders: k.orders ?? 0, sales: k.sales ?? 0, new: k.n_new ?? 0, preparing: k.n_prep ?? 0, ready: (k.n_ready ?? 0) + (k.n_out ?? 0), completed: k.n_done ?? 0, cancelled: k.n_cancel ?? 0, delayed: k.n_delayed ?? 0, avgOrderValue: k.aov ?? 0 },
    daily, byMarketplace: byMp, statusDistribution: status, topProducts: top,
    marketplaceCards: cards.map((c) => ({ id: c.id, marketplaceId: c.marketplace_id, name: c.name, method: c.method, status: c.status, lastSuccessAt: c.last_success_at, errorCount: c.error_count, verified: !!c.test_ok, branches: c.branches, orders: c.orders, sales: c.sales })),
    deliveryPerformance: { avgPrepMinutes: prep?.n ? prep.m : null, prepSamples: prep?.n ?? 0, avgDeliveryMinutes: del?.n ? del.m : null, deliverySamples: del?.n ?? 0 }
  };
}, { perm: 'analytics.view' });

get('/api/analytics/reports', async (ctx) => {
  const { range, where, binds, currency } = await scope(ctx);
  const byBranch = await all<any>(ctx.env, `SELECT b.name, COUNT(*) orders, COALESCE(SUM(CASE WHEN o.status<>'cancelled' THEN o.total END),0) sales FROM orders o JOIN branches b ON b.id=o.branch_id WHERE ${where} GROUP BY o.branch_id ORDER BY sales DESC`, ...binds);
  const drivers = await all<any>(ctx.env, `SELECT d.name, COUNT(*) deliveries, AVG((julianday(a.delivered_at)-julianday(a.assigned_at))*1440) avg_minutes
    FROM driver_assignments a JOIN drivers d ON d.id=a.driver_id JOIN orders o ON o.id=a.order_id WHERE ${where} AND a.status='delivered' GROUP BY a.driver_id ORDER BY deliveries DESC`, ...binds);
  const suppliers = await all<any>(ctx.env, `SELECT s.name, COUNT(*) requests, SUM(dl.status='delivered') delivered, SUM(dl.status IN ('failed','cancelled')) failed, COALESCE(SUM(dl.fee),0) fees
    FROM deliveries dl JOIN delivery_suppliers s ON s.id=dl.supplier_id JOIN orders o ON o.id=dl.order_id WHERE ${where} GROUP BY dl.supplier_id ORDER BY requests DESC`, ...binds);
  const cancelled = await all<any>(ctx.env, `SELECT o.marketplace_id, COUNT(*) n FROM orders o WHERE ${where} AND o.status='cancelled' GROUP BY o.marketplace_id`, ...binds);
  let profitability = null;
  if (can(ctx.role!, 'analytics.financial')) {
    const p = await all<any>(ctx.env, `SELECT o.marketplace_id, COUNT(*) orders, SUM(o.total) gross,
        COALESCE(SUM(o.commission),0) commission, COALESCE(SUM(o.delivery_fee),0) delivery, COALESCE(SUM(o.discount),0) discount, COALESCE(SUM(o.other_fees),0) other,
        SUM(o.commission IS NOT NULL) with_commission
      FROM orders o WHERE ${where} AND o.status<>'cancelled' GROUP BY o.marketplace_id`, ...binds);
    profitability = p.map((r) => ({
      marketplaceId: r.marketplace_id, orders: r.orders, gross: r.gross, commission: r.commission, deliveryCharges: r.delivery, discounts: r.discount, otherFees: r.other,
      estimatedNet: r.gross - r.commission - r.delivery - r.discount - r.other, commissionCoverage: r.orders ? r.with_commission / r.orders : 0
    }));
  }
  return { range, currency, byBranch, drivers, suppliers, cancelledByMarketplace: cancelled, profitability };
}, { perm: 'analytics.view' });

/* ── CSV export ── */
const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // neutralise spreadsheet formula injection
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (rows: Record<string, unknown>[]) => {
  if (!rows.length) return '﻿';
  const cols = Object.keys(rows[0]);
  return '﻿' + [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\r\n');
};

get('/api/analytics/export', async (ctx) => {
  const { where, binds, range } = await scope(ctx);
  const type = ctx.url.searchParams.get('type') ?? 'orders';
  let rows: Record<string, unknown>[];
  if (type === 'orders') {
    rows = await all(ctx.env, `SELECT o.order_number, o.marketplace_id marketplace, b.name branch, o.status, o.delivery_method, o.placed_at, o.currency, o.subtotal, o.total, o.commission, o.delivery_fee, o.discount, o.other_fees, o.payment_status
      FROM orders o JOIN branches b ON b.id=o.branch_id WHERE ${where} ORDER BY o.placed_at LIMIT 20000`, ...binds);
  } else if (type === 'marketplaces') {
    rows = await all(ctx.env, `SELECT o.marketplace_id marketplace, COUNT(*) orders, COALESCE(SUM(CASE WHEN o.status<>'cancelled' THEN o.total END),0) sales, SUM(o.status='cancelled') cancelled FROM orders o WHERE ${where} GROUP BY o.marketplace_id`, ...binds);
  } else if (type === 'products') {
    rows = await all(ctx.env, `SELECT i.name product, SUM(i.quantity) quantity, SUM(i.total) revenue FROM order_items i JOIN orders o ON o.id=i.order_id WHERE ${where} AND o.status<>'cancelled' GROUP BY i.name ORDER BY quantity DESC`, ...binds);
  } else if (type === 'profitability') {
    if (!can(ctx.role!, 'analytics.financial')) throw new HttpError(403, 'forbidden');
    rows = (await all<any>(ctx.env, `SELECT o.marketplace_id marketplace, COUNT(*) orders, SUM(o.total) gross, COALESCE(SUM(o.commission),0) commissions, COALESCE(SUM(o.delivery_fee),0) delivery_charges, COALESCE(SUM(o.discount),0) discounts, COALESCE(SUM(o.other_fees),0) other_fees FROM orders o WHERE ${where} AND o.status<>'cancelled' GROUP BY o.marketplace_id`, ...binds))
      .map((r) => ({ ...r, estimated_net_revenue: +(r.gross - r.commissions - r.delivery_charges - r.discounts - r.other_fees).toFixed(2), basis: 'ESTIMATE from fields provided by marketplaces' }));
  } else throw new HttpError(400, 'invalid_type');
  return new Response(toCsv(rows), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${type}-${range.from.slice(0, 10)}.csv"`, 'cache-control': 'no-store' } });
}, { perm: 'analytics.view' });
