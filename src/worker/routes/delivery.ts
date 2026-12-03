import { get, post, patch, del } from '../router';
import { HttpError, bad, notFound, readJson, validate } from '../lib/http';
import { all, first, run, batch, stmt } from '../lib/db';
import { audit } from '../lib/log';
import { notify } from '../lib/notify';
import { decryptJson, encryptJson } from '../lib/crypto';
import { nowIso, safeJson, uuid } from '../lib/util';
import { applyStatus, loadOrder } from '../lib/orders';
import { inviteMember } from './business';
import { RestDeliveryAdapter } from '../delivery/rest';
import { manualAdapter } from '../delivery/manual';
import type { DeliveryAdapter, DeliveryRequest, RestSupplierSettings } from '../delivery/adapter';
import type { Ctx, Env } from '../env';

const supAad = (b: string, s: string) => `ds:${b}:${s}`;

/* ───────────── drivers ───────────── */
get('/api/drivers', async (ctx) => {
  const rows = await all<any>(ctx.env, `SELECT d.*, b.name branch_name, u.last_login_at,
    (SELECT COUNT(*) FROM driver_assignments a WHERE a.driver_id=d.id AND a.status IN ('assigned','accepted','picked_up','out_for_delivery')) active,
    (SELECT COUNT(*) FROM driver_assignments a WHERE a.driver_id=d.id AND a.status='delivered') delivered
    FROM drivers d LEFT JOIN branches b ON b.id=d.branch_id LEFT JOIN users u ON u.id=d.user_id WHERE d.business_id=? ORDER BY d.status, d.name`, ctx.businessId);
  return { drivers: rows.map((d) => ({ id: d.id, name: d.name, phone: d.phone, email: d.email, vehicle: d.vehicle, availability: d.availability, status: d.status, branchId: d.branch_id, branchName: d.branch_name, hasLogin: !!d.user_id, lastLoginAt: d.last_login_at, active: d.active, delivered: d.delivered })) };
}, { perm: 'delivery.view' });

post('/api/drivers', async (ctx) => {
  const b = await readJson(ctx);
  const v = validate(b, { name: { required: true, max: 120 }, phone: { required: true, max: 30 }, email: { type: 'email' }, vehicle: { max: 120 }, branchId: { max: 40 } });
  if (v.branchId && !(await first(ctx.env, 'SELECT 1 x FROM branches WHERE id=? AND business_id=?', v.branchId, ctx.businessId))) throw bad('invalid_branch');
  if (b.createLogin) {
    if (!v.email) throw new HttpError(422, 'validation_failed', 'E-mail is required for a driver login', { email: 'required' });
    if (ctx.role !== 'owner') throw new HttpError(403, 'forbidden');
    // inviteMember creates the user, membership and the linked driver profile.
    const r: any = await inviteMember(ctx, { email: v.email, name: v.name, role: 'driver', phone: v.phone, branchIds: v.branchId ? [v.branchId] : [] });
    if (v.vehicle) await run(ctx.env, 'UPDATE drivers SET vehicle=? WHERE business_id=? AND email=?', v.vehicle, ctx.businessId, v.email.toLowerCase());
    return r;
  }
  const id = uuid();
  await run(ctx.env, 'INSERT INTO drivers(id,business_id,branch_id,name,phone,email,vehicle,created_at) VALUES(?,?,?,?,?,?,?,?)', id, ctx.businessId, v.branchId ?? null, v.name, v.phone, v.email?.toLowerCase() ?? null, v.vehicle ?? null, nowIso());
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'driver.created', 'driver', id);
  return { ok: true, id };
}, { perm: 'delivery.manage' });

patch('/api/drivers/:id', async (ctx) => {
  const d = await first<any>(ctx.env, 'SELECT * FROM drivers WHERE id=? AND business_id=?', ctx.params.id, ctx.businessId);
  if (!d) throw notFound();
  const v = validate({ name: d.name, phone: d.phone, ...(await readJson(ctx)) }, { name: { required: true, max: 120 }, phone: { required: true, max: 30 }, email: { type: 'email' }, vehicle: { max: 120 }, branchId: { max: 40 }, availability: { enum: ['available', 'busy', 'offline'] as const }, status: { enum: ['active', 'disabled'] as const } });
  await run(ctx.env, 'UPDATE drivers SET name=?,phone=?,email=COALESCE(?,email),vehicle=COALESCE(?,vehicle),branch_id=COALESCE(?,branch_id),availability=COALESCE(?,availability),status=COALESCE(?,status) WHERE id=?',
    v.name, v.phone, v.email ?? null, v.vehicle ?? null, v.branchId ?? null, v.availability ?? null, v.status ?? null, d.id);
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'driver.updated', 'driver', d.id);
  return { ok: true };
}, { perm: 'delivery.manage' });

/* ───────────── assignment (own fleet) ───────────── */
post('/api/orders/:id/assign-driver', async (ctx) => {
  const { driverId } = validate(await readJson(ctx), { driverId: { required: true } });
  const o = await loadOrder(ctx, ctx.params.id);
  if (!['ready', 'assigned'].includes(o.status)) throw new HttpError(409, 'order_not_ready', 'Only ready orders can be assigned');
  const d = await first<any>(ctx.env, `SELECT * FROM drivers WHERE id=? AND business_id=? AND status='active'`, driverId, ctx.businessId);
  if (!d) throw notFound('driver_not_found');
  const now = nowIso();
  const aid = uuid();
  await batch(ctx.env, [
    stmt(ctx.env, `UPDATE driver_assignments SET status='cancelled' WHERE order_id=? AND business_id=? AND status IN ('assigned','accepted','picked_up')`, o.id, ctx.businessId),
    stmt(ctx.env, `UPDATE deliveries SET status='cancelled', updated_at=? WHERE order_id=? AND business_id=? AND status IN ('requested','accepted')`, now, o.id, ctx.businessId),
    stmt(ctx.env, 'INSERT INTO driver_assignments(id,business_id,order_id,driver_id,assigned_at) VALUES(?,?,?,?,?)', aid, ctx.businessId, o.id, d.id, now),
    stmt(ctx.env, `UPDATE orders SET delivery_method='own_driver', updated_at=? WHERE id=?`, now, o.id)
  ]);
  if (o.status === 'ready') await applyStatus(ctx.env, { ...o, delivery_method: 'own_driver' }, 'assigned', { userId: ctx.user!.id, source: 'user' }, { note: `Assigned to ${d.name}` });
  if (d.user_id) await notify(ctx.env, ctx.businessId!, 'driver_assigned', { order: o.order_number, driver: d.name }, '/driver', d.user_id);
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'order.assign_driver', 'order', o.id, d.name);
  return { ok: true, assignmentId: aid };
}, { perm: 'orders.assign' });

post('/api/orders/:id/unassign', async (ctx) => {
  const o = await loadOrder(ctx, ctx.params.id);
  if (o.status !== 'assigned') throw new HttpError(409, 'invalid_state');
  const now = nowIso();
  await batch(ctx.env, [
    stmt(ctx.env, `UPDATE driver_assignments SET status='cancelled' WHERE order_id=? AND business_id=? AND status IN ('assigned','accepted','picked_up')`, o.id, ctx.businessId),
    stmt(ctx.env, `UPDATE deliveries SET status='cancelled', updated_at=? WHERE order_id=? AND business_id=? AND status IN ('requested','accepted')`, now, o.id, ctx.businessId)
  ]);
  await applyStatus(ctx.env, o, 'ready', { userId: ctx.user!.id, source: 'user' }, { note: 'Assignment removed' });
  return { ok: true };
}, { perm: 'orders.assign' });

/* ───────────── driver PWA API ───────────── */
async function myDriver(ctx: Ctx) {
  const d = await first<any>(ctx.env, `SELECT * FROM drivers WHERE user_id=? AND business_id=? AND status='active'`, ctx.user!.id, ctx.businessId);
  if (!d) throw new HttpError(403, 'not_a_driver');
  return d;
}
get('/api/driver/me', async (ctx) => { const d = await myDriver(ctx); return { id: d.id, name: d.name, availability: d.availability, vehicle: d.vehicle }; }, { perm: 'driver.app' });
patch('/api/driver/availability', async (ctx) => {
  const d = await myDriver(ctx);
  const v = validate(await readJson(ctx), { availability: { required: true, enum: ['available', 'offline'] as const } });
  await run(ctx.env, 'UPDATE drivers SET availability=? WHERE id=?', v.availability, d.id);
  return { ok: true };
}, { perm: 'driver.app' });

const ACTIVE = ['assigned', 'accepted', 'picked_up', 'out_for_delivery'];
get('/api/driver/assignments', async (ctx) => {
  const d = await myDriver(ctx);
  const history = ctx.url.searchParams.get('scope') === 'history';
  const rows = await all<any>(ctx.env, `SELECT a.id, a.status, a.assigned_at, a.delivered_at, o.id order_id, o.order_number, o.total, o.currency, o.payment_status, o.payment_method, o.customer_name, o.customer_phone, o.delivery_address, o.delivery_notes,
      b.name branch_name, b.address branch_address, b.phone branch_phone, (SELECT COUNT(*) FROM order_items i WHERE i.order_id=o.id) item_count
    FROM driver_assignments a JOIN orders o ON o.id=a.order_id JOIN branches b ON b.id=o.branch_id
    WHERE a.driver_id=? AND a.business_id=? AND a.status ${history ? `IN ('delivered','declined')` : `IN (${ACTIVE.map(() => '?').join(',')})`}
    ORDER BY a.assigned_at DESC LIMIT ${history ? 50 : 30}`, d.id, ctx.businessId, ...(history ? [] : ACTIVE));
  return {
    assignments: rows.map((r) => ({
      id: r.id, status: r.status, assignedAt: r.assigned_at, deliveredAt: r.delivered_at, orderNumber: r.order_number, itemCount: r.item_count, pickup: { name: r.branch_name, address: r.branch_address, phone: r.branch_phone },
      // customer details are exposed only while the delivery is active (data minimisation)
      ...(history ? {} : { total: r.total, currency: r.currency, payment: r.payment_status === 'paid' ? 'paid' : 'collect', customerName: r.customer_name, customerPhone: r.customer_phone, deliveryAddress: r.delivery_address, instructions: r.delivery_notes })
    }))
  };
}, { perm: 'driver.app' });

post('/api/driver/assignments/:id/:action', async (ctx) => {
  const d = await myDriver(ctx);
  const a = await first<any>(ctx.env, 'SELECT * FROM driver_assignments WHERE id=? AND driver_id=? AND business_id=?', ctx.params.id, d.id, ctx.businessId);
  if (!a) throw notFound();
  const o = await first<any>(ctx.env, 'SELECT * FROM orders WHERE id=? AND business_id=?', a.order_id, ctx.businessId);
  const act = ctx.params.action, now = nowIso();
  const actor = { userId: ctx.user!.id, source: 'driver' as const };
  const need = (s: string) => { if (a.status !== s) throw new HttpError(409, 'invalid_state', `Assignment is ${a.status}`); };
  if (act === 'accept') { need('assigned'); await run(ctx.env, `UPDATE driver_assignments SET status='accepted', accepted_at=? WHERE id=?`, now, a.id); await run(ctx.env, `UPDATE drivers SET availability='busy' WHERE id=?`, d.id); }
  else if (act === 'decline') {
    need('assigned');
    await run(ctx.env, `UPDATE driver_assignments SET status='declined' WHERE id=?`, a.id);
    if (o.status === 'assigned') await applyStatus(ctx.env, o, 'ready', actor, { note: `Declined by ${d.name}` });
    await notify(ctx.env, ctx.businessId!, 'driver_declined', { order: o.order_number, driver: d.name }, `/orders?open=${o.id}`);
  }
  else if (act === 'pickup') { need('accepted'); await run(ctx.env, `UPDATE driver_assignments SET status='picked_up', picked_up_at=? WHERE id=?`, now, a.id); }
  else if (act === 'out') { need('picked_up'); await run(ctx.env, `UPDATE driver_assignments SET status='out_for_delivery', out_at=? WHERE id=?`, now, a.id); await applyStatus(ctx.env, o, 'out_for_delivery', actor); }
  else if (act === 'deliver') {
    need('out_for_delivery');
    await run(ctx.env, `UPDATE driver_assignments SET status='delivered', delivered_at=? WHERE id=?`, now, a.id);
    await applyStatus(ctx.env, o, 'completed', actor);
    await notify(ctx.env, ctx.businessId!, 'delivery_completed', { order: o.order_number, driver: d.name }, `/orders?open=${o.id}`);
    const more = await first(ctx.env, `SELECT 1 x FROM driver_assignments WHERE driver_id=? AND status IN ('accepted','picked_up','out_for_delivery') LIMIT 1`, d.id);
    if (!more) await run(ctx.env, `UPDATE drivers SET availability='available' WHERE id=?`, d.id);
  } else throw bad('invalid_action');
  return { ok: true };
}, { perm: 'driver.app' });

/* ───────────── external delivery suppliers ───────────── */
async function adapterFor(env: Env, businessId: string, sup: any): Promise<{ adapter: DeliveryAdapter; rest?: RestDeliveryAdapter; configured: boolean }> {
  if (sup.kind === 'manual') return { adapter: manualAdapter, configured: true };
  const c = await first<any>(env, 'SELECT * FROM delivery_connections WHERE supplier_id=? AND business_id=?', sup.id, businessId);
  if (!c) { const rest = new RestDeliveryAdapter({}); return { adapter: rest, rest, configured: false }; }
  const key = c.ciphertext ? (await decryptJson<{ apiKey: string }>(env.CREDENTIAL_ENCRYPTION_KEY, c.ciphertext, c.iv, supAad(businessId, sup.id))).apiKey : undefined;
  const rest = new RestDeliveryAdapter(safeJson<RestSupplierSettings>(c.settings_json, {}), key);
  return { adapter: rest, rest, configured: true };
}

get('/api/suppliers', async (ctx) => {
  const rows = await all<any>(ctx.env, `SELECT s.*, c.settings_json, c.test_ok, c.last_tested_at, c.last_error, (c.ciphertext IS NOT NULL) has_key,
    (SELECT COUNT(*) FROM deliveries d WHERE d.supplier_id=s.id) requests, (SELECT COUNT(*) FROM deliveries d WHERE d.supplier_id=s.id AND d.status IN ('requested','accepted','picked_up')) active
    FROM delivery_suppliers s LEFT JOIN delivery_connections c ON c.supplier_id=s.id WHERE s.business_id=? ORDER BY s.name`, ctx.businessId);
  const out = [];
  for (const s of rows) {
    const { adapter } = await adapterFor(ctx.env, ctx.businessId!, s);
    out.push({ id: s.id, name: s.name, kind: s.kind, phone: s.contact_phone, notes: s.notes, status: s.status, preferredBranchIds: safeJson(s.preferred_branch_ids_json, []), zones: safeJson(s.zones_json, []),
      settings: s.settings_json ? safeJson(s.settings_json, {}) : null, hasKey: !!s.has_key, testOk: !!s.test_ok, lastTestedAt: s.last_tested_at, lastError: s.last_error, requests: s.requests, active: s.active, capabilities: [...adapter.capabilities] });
  }
  return { suppliers: out };
}, { perm: 'delivery.view' });

const SUP = { name: { required: true, max: 120 }, kind: { enum: ['manual', 'rest_api'] as const }, contact_phone: { max: 30 }, notes: { max: 500 } };
post('/api/suppliers', async (ctx) => {
  const b = await readJson(ctx);
  const v = validate(b, SUP);
  const id = uuid();
  await run(ctx.env, 'INSERT INTO delivery_suppliers(id,business_id,name,kind,contact_phone,notes,preferred_branch_ids_json,zones_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)', id, ctx.businessId, v.name, v.kind ?? 'manual', v.contact_phone ?? null, v.notes ?? null,
    JSON.stringify(Array.isArray(b.preferredBranchIds) ? b.preferredBranchIds.map(String) : []), JSON.stringify(Array.isArray(b.zones) ? b.zones.map((z: unknown) => String(z).slice(0, 80)) : []), nowIso());
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'supplier.created', 'supplier', id);
  return { ok: true, id };
}, { perm: 'delivery.manage' });

patch('/api/suppliers/:id', async (ctx) => {
  const s = await first<any>(ctx.env, 'SELECT * FROM delivery_suppliers WHERE id=? AND business_id=?', ctx.params.id, ctx.businessId);
  if (!s) throw notFound();
  const b = await readJson(ctx);
  const v = validate({ name: s.name, ...b }, { ...SUP, status: { enum: ['active', 'disabled'] as const } });
  await run(ctx.env, 'UPDATE delivery_suppliers SET name=?, contact_phone=COALESCE(?,contact_phone), notes=COALESCE(?,notes), status=COALESCE(?,status), preferred_branch_ids_json=?, zones_json=? WHERE id=?',
    v.name, v.contact_phone ?? null, v.notes ?? null, v.status ?? null,
    Array.isArray(b.preferredBranchIds) ? JSON.stringify(b.preferredBranchIds.map(String)) : s.preferred_branch_ids_json, Array.isArray(b.zones) ? JSON.stringify(b.zones.map((z: unknown) => String(z).slice(0, 80))) : s.zones_json, s.id);
  return { ok: true };
}, { perm: 'delivery.manage' });

del('/api/suppliers/:id', async (ctx) => {
  const s = await first(ctx.env, 'SELECT id FROM delivery_suppliers WHERE id=? AND business_id=?', ctx.params.id, ctx.businessId);
  if (!s) throw notFound();
  const used = await first(ctx.env, 'SELECT 1 x FROM deliveries WHERE supplier_id=? LIMIT 1', ctx.params.id);
  if (used) await run(ctx.env, `UPDATE delivery_suppliers SET status='disabled' WHERE id=?`, ctx.params.id);
  else await run(ctx.env, 'DELETE FROM delivery_suppliers WHERE id=?', ctx.params.id);
  return { ok: true, disabled: !!used };
}, { perm: 'delivery.manage' });

/** Save the API configuration (documentation-derived settings + encrypted key). The key is never returned. */
post('/api/suppliers/:id/connection', async (ctx) => {
  const s = await first<any>(ctx.env, 'SELECT * FROM delivery_suppliers WHERE id=? AND business_id=?', ctx.params.id, ctx.businessId);
  if (!s) throw notFound();
  if (s.kind !== 'rest_api') throw bad('supplier_is_manual');
  const b = await readJson(ctx);
  const settings: RestSupplierSettings = { baseUrl: String(b.settings?.baseUrl ?? '').trim(), auth: b.settings?.auth, endpoints: b.settings?.endpoints, response: b.settings?.response };
  const { assertSafeUrl } = await import('../integrations/core/http-client');
  try { assertSafeUrl(settings.baseUrl ?? '', 'Base URL'); } catch (e) { throw new HttpError(422, 'validation_failed', (e as Error).message, { baseUrl: 'invalid' }); }
  const existing = await first<any>(ctx.env, 'SELECT * FROM delivery_connections WHERE supplier_id=?', s.id);
  let enc = existing ? { ciphertext: existing.ciphertext, iv: existing.iv } : { ciphertext: null as string | null, iv: null as string | null };
  if (b.apiKey) enc = await encryptJson(ctx.env.CREDENTIAL_ENCRYPTION_KEY, { apiKey: String(b.apiKey).slice(0, 2000) }, supAad(ctx.businessId!, s.id));
  await run(ctx.env, `INSERT INTO delivery_connections(id,business_id,supplier_id,settings_json,ciphertext,iv,test_ok) VALUES(?,?,?,?,?,?,0)
    ON CONFLICT(supplier_id) DO UPDATE SET settings_json=excluded.settings_json, ciphertext=excluded.ciphertext, iv=excluded.iv, test_ok=0, last_error=NULL`, uuid(), ctx.businessId, s.id, JSON.stringify(settings), enc.ciphertext, enc.iv);
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'supplier.connection_saved', 'supplier', s.id);
  return { ok: true };
}, { perm: 'delivery.manage' });

post('/api/suppliers/:id/test', async (ctx) => {
  const s = await first<any>(ctx.env, 'SELECT * FROM delivery_suppliers WHERE id=? AND business_id=?', ctx.params.id, ctx.businessId);
  if (!s) throw notFound();
  const { rest } = await adapterFor(ctx.env, ctx.businessId!, s);
  if (!rest) throw bad('supplier_is_manual');
  const r = await rest.test();
  await run(ctx.env, 'UPDATE delivery_connections SET test_ok=?, last_tested_at=?, last_error=? WHERE supplier_id=?', r.ok ? 1 : 0, nowIso(), r.ok ? null : r.error.slice(0, 300), s.id);
  return r.ok ? { ok: true, message: r.data.message } : { ok: false, unsupported: r.unsupported, message: r.error };
}, { perm: 'delivery.manage' });

const reqFor = async (ctx: Ctx, o: any): Promise<DeliveryRequest> => {
  const br = await first<any>(ctx.env, 'SELECT name,address,phone FROM branches WHERE id=?', o.branch_id);
  return { orderNumber: o.order_number, pickup: { name: br.name, address: br.address, phone: br.phone }, dropoff: { name: o.customer_name, phone: o.customer_phone, address: o.delivery_address }, notes: o.delivery_notes, total: o.total, currency: o.currency };
};

post('/api/orders/:id/quote', async (ctx) => {
  const { supplierId } = validate(await readJson(ctx), { supplierId: { required: true } });
  const o = await loadOrder(ctx, ctx.params.id);
  const s = await first<any>(ctx.env, 'SELECT * FROM delivery_suppliers WHERE id=? AND business_id=?', supplierId, ctx.businessId);
  if (!s) throw notFound();
  const { adapter } = await adapterFor(ctx.env, ctx.businessId!, s);
  const r = await adapter.getDeliveryQuote(await reqFor(ctx, o));
  return r.ok ? { ok: true, fee: r.data.fee } : { ok: false, unsupported: r.unsupported, message: r.error };
}, { perm: 'orders.assign' });

post('/api/orders/:id/assign-supplier', async (ctx) => {
  const { supplierId } = validate(await readJson(ctx), { supplierId: { required: true } });
  const o = await loadOrder(ctx, ctx.params.id);
  if (!['ready', 'assigned'].includes(o.status)) throw new HttpError(409, 'order_not_ready');
  const s = await first<any>(ctx.env, `SELECT * FROM delivery_suppliers WHERE id=? AND business_id=? AND status='active'`, supplierId, ctx.businessId);
  if (!s) throw notFound('supplier_not_found');
  const { adapter, configured } = await adapterFor(ctx.env, ctx.businessId!, s);
  if (!configured || !adapter.capabilities.has('createDelivery')) throw new HttpError(422, 'supplier_unsupported', 'This supplier has no create-delivery capability configured; use a manual supplier.');
  const r = await adapter.createDelivery(await reqFor(ctx, o));
  if (!r.ok) throw new HttpError(502, 'supplier_request_failed', r.error); // nothing is recorded as dispatched
  const now = nowIso(), id = uuid();
  await batch(ctx.env, [
    stmt(ctx.env, `UPDATE driver_assignments SET status='cancelled' WHERE order_id=? AND business_id=? AND status IN ('assigned','accepted','picked_up')`, o.id, ctx.businessId),
    stmt(ctx.env, `UPDATE deliveries SET status='cancelled', updated_at=? WHERE order_id=? AND business_id=? AND status IN ('requested','accepted')`, now, o.id, ctx.businessId),
    stmt(ctx.env, 'INSERT INTO deliveries(id,business_id,order_id,supplier_id,external_delivery_id,status,fee,tracking_url,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)', id, ctx.businessId, o.id, s.id, r.data.externalId, 'requested', r.data.fee ?? null, r.data.trackingUrl ?? null, now, now),
    stmt(ctx.env, `UPDATE orders SET delivery_method='supplier', updated_at=? WHERE id=?`, now, o.id)
  ]);
  if (o.status === 'ready') await applyStatus(ctx.env, o, 'assigned', { userId: ctx.user!.id, source: 'user' }, { note: `Delivery requested from ${s.name}` });
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'order.assign_supplier', 'order', o.id, s.name);
  return { ok: true, deliveryId: id, fee: r.data.fee ?? null };
}, { perm: 'orders.assign' });

const D_STATUS = ['requested', 'accepted', 'picked_up', 'delivered', 'failed', 'cancelled'] as const;
async function setDeliveryStatus(ctx: Ctx, dl: any, status: (typeof D_STATUS)[number], source: 'user' | 'supplier') {
  if (dl.status === status) return;
  if (['delivered', 'cancelled', 'failed'].includes(dl.status)) throw new HttpError(409, 'delivery_closed');
  const o = await first<any>(ctx.env, 'SELECT * FROM orders WHERE id=? AND business_id=?', dl.order_id, ctx.businessId);
  await run(ctx.env, 'UPDATE deliveries SET status=?, updated_at=? WHERE id=?', status, nowIso(), dl.id);
  const actor = { userId: source === 'user' ? ctx.user?.id : undefined, source };
  if (status === 'picked_up' && o.status === 'assigned') await applyStatus(ctx.env, o, 'out_for_delivery', actor);
  if (status === 'delivered') {
    if (o.status === 'assigned') await applyStatus(ctx.env, o, 'out_for_delivery', actor);
    const fresh = await first<any>(ctx.env, 'SELECT * FROM orders WHERE id=?', o.id);
    await applyStatus(ctx.env, fresh, 'completed', actor);
    await notify(ctx.env, ctx.businessId!, 'delivery_completed', { order: o.order_number, driver: dl.supplier_name ?? '' }, `/orders?open=${o.id}`);
  }
  if ((status === 'failed' || status === 'cancelled') && ['assigned', 'out_for_delivery'].includes(o.status)) {
    if (o.status === 'out_for_delivery') await applyStatus(ctx.env, o, 'cancelled', actor, { reason: `Delivery ${status}` });
    else await applyStatus(ctx.env, o, 'ready', actor, { note: `Delivery ${status}` });
  }
  if (source === 'supplier') await notify(ctx.env, ctx.businessId!, 'supplier_update', { order: o.order_number, status }, `/orders?open=${o.id}`);
}

post('/api/deliveries/:id/status', async (ctx) => {
  const v = validate(await readJson(ctx), { status: { required: true, enum: D_STATUS } });
  const dl = await first<any>(ctx.env, 'SELECT d.*, s.name supplier_name FROM deliveries d JOIN delivery_suppliers s ON s.id=d.supplier_id WHERE d.id=? AND d.business_id=?', ctx.params.id, ctx.businessId);
  if (!dl) throw notFound();
  await setDeliveryStatus(ctx, dl, v.status, 'user');
  return { ok: true };
}, { perm: 'delivery.manage' });

/** Pull the real status from suppliers whose API exposes it. Never invents a status. */
post('/api/deliveries/:id/refresh', async (ctx) => {
  const dl = await first<any>(ctx.env, 'SELECT d.*, s.name supplier_name, s.kind, s.id sid FROM deliveries d JOIN delivery_suppliers s ON s.id=d.supplier_id WHERE d.id=? AND d.business_id=?', ctx.params.id, ctx.businessId);
  if (!dl) throw notFound();
  if (!dl.external_delivery_id) throw new HttpError(422, 'unsupported', 'This delivery has no external id (manual supplier).');
  const { adapter } = await adapterFor(ctx.env, ctx.businessId!, { id: dl.sid, kind: dl.kind });
  const r = await adapter.getDeliveryStatus(dl.external_delivery_id);
  if (!r.ok) return { ok: false, unsupported: r.unsupported, message: r.error };
  await setDeliveryStatus(ctx, dl, r.data.status, 'supplier');
  return { ok: true, status: r.data.status };
}, { perm: 'delivery.manage' });

post('/api/deliveries/:id/cancel', async (ctx) => {
  const dl = await first<any>(ctx.env, 'SELECT d.*, s.name supplier_name, s.kind, s.id sid FROM deliveries d JOIN delivery_suppliers s ON s.id=d.supplier_id WHERE d.id=? AND d.business_id=?', ctx.params.id, ctx.businessId);
  if (!dl) throw notFound();
  const { adapter } = await adapterFor(ctx.env, ctx.businessId!, { id: dl.sid, kind: dl.kind });
  if (dl.external_delivery_id && adapter.capabilities.has('cancelDelivery')) {
    const r = await adapter.cancelDelivery(dl.external_delivery_id);
    if (!r.ok) throw new HttpError(502, 'supplier_cancel_failed', r.error);
  }
  await setDeliveryStatus(ctx, dl, 'cancelled', 'user');
  return { ok: true };
}, { perm: 'delivery.manage' });

/* ───────────── delivery board ───────────── */
get('/api/delivery/overview', async (ctx) => {
  const ready = await all<any>(ctx.env, `SELECT o.id, o.order_number, o.total, o.currency, o.delivery_address, o.placed_at, o.marketplace_id, b.name branch_name, o.delivery_method
    FROM orders o JOIN branches b ON b.id=o.branch_id WHERE o.business_id=? AND o.status='ready' AND o.delivery_method<>'pickup' ORDER BY o.placed_at LIMIT 50`, ctx.businessId);
  const active = await all<any>(ctx.env, `SELECT o.id order_id, o.order_number, o.status order_status, 'driver' kind, d.name who, a.status, a.assigned_at since, NULL fee, NULL did, NULL tracking
      FROM driver_assignments a JOIN orders o ON o.id=a.order_id JOIN drivers d ON d.id=a.driver_id WHERE a.business_id=? AND a.status IN ('assigned','accepted','picked_up','out_for_delivery')
    UNION ALL
    SELECT o.id, o.order_number, o.status, 'supplier', s.name, dl.status, dl.created_at, dl.fee, dl.id, dl.tracking_url
      FROM deliveries dl JOIN orders o ON o.id=dl.order_id JOIN delivery_suppliers s ON s.id=dl.supplier_id WHERE dl.business_id=? AND dl.status IN ('requested','accepted','picked_up')
    ORDER BY since DESC LIMIT 100`, ctx.businessId, ctx.businessId);
  const [drivers, suppliers] = await Promise.all([
    all<any>(ctx.env, `SELECT id,name,availability,branch_id FROM drivers WHERE business_id=? AND status='active' ORDER BY name`, ctx.businessId),
    all<any>(ctx.env, `SELECT id,name,kind FROM delivery_suppliers WHERE business_id=? AND status='active' ORDER BY name`, ctx.businessId)
  ]);
  return {
    ready: ready.map((r) => ({ id: r.id, orderNumber: r.order_number, total: r.total, currency: r.currency, address: r.delivery_address, placedAt: r.placed_at, marketplaceId: r.marketplace_id, branchName: r.branch_name })),
    active: active.map((a) => ({ orderId: a.order_id, orderNumber: a.order_number, kind: a.kind, who: a.who, status: a.status, since: a.since, fee: a.fee, deliveryId: a.did, trackingUrl: a.tracking })),
    drivers, suppliers
  };
}, { perm: 'delivery.view' });
