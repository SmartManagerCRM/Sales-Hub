// End-to-end test against a running `wrangler dev` (local D1). Usage: BASE=http://localhost:8787 node scripts/e2e.mjs
import { createHmac, randomUUID } from 'node:crypto';
import { execSync } from 'node:child_process';
const BASE = process.env.BASE ?? 'http://localhost:8787';
const RUN = Math.random().toString(36).slice(2, 8);
let passed = 0, failed = 0;
const ok = (cond, name, extra = '') => { if (cond) { passed++; console.log('  ✓', name); } else { failed++; console.log('  ✗ FAIL', name, extra); } };

function client() {
  let cookie = '';
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(BASE + path, { method, redirect: 'manual', headers: { 'content-type': 'application/json', 'x-requested-with': 'smh', ...(cookie ? { cookie } : {}), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const sc = res.headers.getSetCookie?.() ?? [];
    for (const c of sc) { const [kv] = c.split(';'); if (kv.endsWith('=')) cookie = ''; else cookie = kv; }
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json, headers: res.headers, text };
  };
  return { call, get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b), patch: (p, b = {}) => call('PATCH', p, b), del: (p) => call('DELETE', p) };
}

const sign = (secret, raw) => 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
const PW = 'S3cure-passw0rd!';

async function main() {
  if (BASE.includes('localhost')) { try { execSync('npx wrangler d1 execute DB --local --command "DELETE FROM rate_limits"', { stdio: 'ignore' }); } catch {} }
  const admin = client(), owner = client(), other = client(), staff = client(), driver = client(), anon = client();

  console.log('\n# Security basics');
  let r = await anon.call('POST', '/api/auth/login', { email: 'x@y.com', password: 'abcdefghij' }, { 'x-requested-with': '' });
  ok(r.status === 403 && r.json.error === 'csrf_header', 'POST without CSRF header is rejected');
  r = await anon.call('POST', '/api/auth/login', { email: 'x@y.com', password: 'abcdefghij' }, { origin: 'https://evil.example' });
  ok(r.status === 403 && r.json.error === 'csrf_origin', 'cross-origin POST is rejected');
  r = await anon.get('/api/orders');
  ok(r.status === 401, 'API requires authentication');
  r = await anon.post('/api/auth/register', { name: 'A', email: 'bad', password: 'short', confirm: 'x' });
  ok(r.status === 422, 'registration validates input', JSON.stringify(r.json));
  ok(r.headers.get('x-frame-options') === 'DENY' && r.headers.get('x-content-type-options') === 'nosniff', 'security headers present');

  console.log('\n# Registration, verification, login');
  const ownerEmail = `owner-${RUN}@shop.test`;
  r = await owner.post('/api/auth/register', { name: 'Olivia Owner', email: ownerEmail, password: PW, confirm: PW });
  ok(r.status === 200 && r.json.ok, 'owner registers (email/password)', JSON.stringify(r.json));
  const devLink = r.json.verification?.devLink;
  ok(!!devLink, 'dev verification link is provided when no e-mail provider is configured');
  r = await owner.post('/api/auth/verify', { token: new URL(devLink).searchParams.get('token') });
  ok(r.json.ok, 'e-mail verification token works');
  r = await owner.post('/api/auth/verify', { token: new URL(devLink).searchParams.get('token') });
  ok(r.status === 400, 'verification token is single-use');
  r = await anon.post('/api/auth/register', { name: 'Dup', email: ownerEmail, password: PW, confirm: PW });
  ok(r.status === 409, 'duplicate e-mail rejected');
  r = await owner.get('/api/auth/me');
  ok(r.json.user?.email === ownerEmail && r.json.user.emailVerified && !r.json.business, 'me: verified user without business');
  r = await anon.post('/api/auth/login', { email: ownerEmail, password: 'wrong-password-1' });
  ok(r.status === 401 && r.json.error === 'invalid_credentials', 'wrong password -> generic 401');
  r = await owner.get('/api/branches');
  ok(r.status === 409 && r.json.error === 'no_business', 'business endpoints need a business profile first');

  console.log('\n# Business profile & licence gate');
  r = await owner.post('/api/business', { name: 'Test Kitchen', category: 'restaurant', country: 'SA', city: 'Riyadh', phone: '+966500000000', email: ownerEmail, address: 'King Fahd Rd', timezone: 'Asia/Riyadh', currency: 'SAR' });
  ok(r.json.ok, 'business created', JSON.stringify(r.json));
  r = await owner.post('/api/business', { name: 'Again', category: 'restaurant', country: 'SA', city: 'x', phone: '+966500000000', email: ownerEmail, address: 'x', timezone: 'Asia/Riyadh', currency: 'SAR' });
  ok(r.status === 409, 'one business per owner');
  r = await owner.get('/api/branches');
  ok(r.status === 402 && r.json.error === 'license_required', 'features are blocked until a licence is active');
  r = await owner.post('/api/license/activate', { key: 'SMH-NOPE-NOPE-NOPE-NOPE' });
  ok(r.status === 404 && r.json.error === 'license_invalid', 'invalid licence key rejected');

  console.log('\n# Platform admin & licences');
  r = await admin.post('/api/auth/register', { name: 'Platform Owner', email: 'owner@smartmanager.test', password: PW, confirm: PW });
  if (r.status === 409) r = await admin.post('/api/auth/login', { email: 'owner@smartmanager.test', password: PW });
  ok(r.status === 200, 'platform admin signs in');
  r = await owner.get('/api/admin/overview');
  ok(r.status === 403, 'business users cannot reach the admin API');
  r = await admin.post('/api/admin/licenses', { maxBranches: 2, maxUsers: 4, maxDevices: 5, issuedToEmail: ownerEmail });
  ok(r.json.keys?.length === 1, 'admin issues a licence key');
  const key = r.json.keys[0];
  r = await admin.get('/api/admin/licenses');
  ok(!JSON.stringify(r.json).includes(key), 'licence list never exposes the full key');
  r = await owner.post('/api/license/activate', { key });
  ok(r.json.ok, 'owner activates licence');
  const bizB = await other.post('/api/auth/register', { name: 'Bob', email: `bob-${RUN}@other.test`, password: PW, confirm: PW });
  await other.post('/api/business', { name: 'Other Biz', category: 'cafe', country: 'SA', city: 'Jeddah', phone: '+966511111111', email: `bob-${RUN}@other.test`, address: 'x st', timezone: 'Asia/Riyadh', currency: 'SAR' });
  r = await other.post('/api/license/activate', { key });
  ok(r.status === 409 && r.json.error === 'license_in_use', 'a licence cannot be reused by another business');

  console.log('\n# Branches & limits');
  r = await owner.post('/api/branches', { name: 'Main', address: 'King Fahd Rd 1', city: 'Riyadh', phone: '+966500000001' });
  ok(r.json.ok, 'branch 1 created'); const b1 = r.json.id;
  r = await owner.post('/api/branches', { name: 'Olaya', address: 'Olaya St 2', city: 'Riyadh' });
  ok(r.json.ok, 'branch 2 created'); const b2 = r.json.id;
  r = await owner.post('/api/branches', { name: 'Third', address: 'x', city: 'Riyadh' });
  ok(r.status === 402 && r.json.error === 'branch_limit_reached', 'licence branch limit enforced');

  console.log('\n# Marketplace directory & connections');
  r = await owner.get('/api/marketplaces/directory');
  const hs = r.json.marketplaces.find((m) => m.id === 'hungerstation');
  ok(r.json.marketplaces.length === 5 && hs, 'directory lists HungerStation, Mrsool, Keeta, The Chefz, other');
  ok(hs.methods.some((m) => m.method === 'smart_connector' && m.mechanisms.every((x) => x.status === 'unavailable')), 'HungerStation smart connector reports every mechanism as unavailable (no pretending)');
  ok(!r.json.marketplaces.find((m) => m.id === 'keeta').methods.some((m) => m.method === 'smart_connector'), 'Keeta exposes only the methods it declares');
  r = await owner.post('/api/connections', { marketplaceId: 'hungerstation', method: 'smart_connector', branches: [{ branchId: b1, externalBranchId: 'HS-1' }] });
  ok(r.status === 422 && r.json.error === 'smart_connector_unavailable', 'HungerStation smart connector cannot be created while unavailable');

  // API connection to HungerStation: allowed to save, but must NOT be testable/activatable without an official spec
  r = await owner.post('/api/connections', { marketplaceId: 'hungerstation', method: 'api', branches: [{ branchId: b1, externalBranchId: 'HS-BRANCH-77' }], fields: { baseUrl: 'https://api.hungerstation.example', apiKey: 'sk_live_SUPERSECRETVALUE' } });
  ok(r.json.ok, 'HungerStation API connection saved (draft)', JSON.stringify(r.json)); const hsConn = r.json.id;
  r = await owner.post(`/api/connections/${hsConn}/test`);
  ok(r.json.ok === false && r.json.unsupported === true, 'test reports unsupported: no endpoint spec configured', JSON.stringify(r.json));
  r = await owner.post(`/api/connections/${hsConn}/activate`, {});
  ok(r.status === 409 && r.json.error === 'not_verified', 'unverified connection cannot be activated');
  r = await owner.get('/api/connections');
  ok(!r.text.includes('SUPERSECRETVALUE') && r.json.connections[0].secretFields.includes('apiKey'), 'secrets are never returned to the browser (names only)');
  ok(r.json.connections[0].capabilities.includes('validateConnection') && !r.json.connections[0].capabilities.includes('fetchOrders'), 'capabilities only list operations that are really configured');
  r = await owner.post('/api/connections', { marketplaceId: 'hungerstation', method: 'api', branches: [{ branchId: b1 }], fields: { baseUrl: 'http://localhost/x', apiKey: 'k' } });
  ok(r.status === 422, 'insecure / local base URLs are rejected (SSRF guard)');
  r = await owner.post('/api/connections', { marketplaceId: 'hungerstation', method: 'api', branches: [{ branchId: 'not-a-branch' }], fields: { baseUrl: 'https://api.example.com', apiKey: 'k' } });
  ok(r.status === 400, 'foreign/invalid branch ids rejected');

  // Manual connection (HungerStation fallback)
  r = await owner.post('/api/connections', { marketplaceId: 'hungerstation', method: 'manual', name: 'HungerStation (manual)', branches: [{ branchId: b1, externalBranchId: 'HS-BRANCH-77' }] });
  const manual = r.json.id;
  ok(r.json.ok && !r.json.webhookSecret, 'manual connection created without webhook secret');

  // Aggregator-style webhook connection through the generic marketplace
  r = await owner.post('/api/connections', { marketplaceId: 'custom', method: 'smart_connector', name: 'Aggregator feed', branches: [{ branchId: b1, externalBranchId: 'A1' }, { branchId: b2, externalBranchId: 'A2' }] });
  ok(r.json.ok && r.json.webhookSecret && r.json.webhookUrl, 'webhook connection returns secret once'); const wh = r.json;
  r = await owner.post(`/api/connections/${wh.id}/activate`, {});
  ok(r.status === 409, 'webhook connection stays pending until a signed delivery arrives');
  r = await owner.post(`/api/connections/${wh.id}/test`);
  ok(r.json.pendingWebhook === true && r.json.ok === false, 'test reports "waiting for first webhook", not success');

  console.log('\n# Webhook ingestion (HMAC, idempotency)');
  const orderBody = { orders: [{ id: 'EXT-1001', number: '1001', status: 'pending', created_at: new Date().toISOString(), expected_ready_at: new Date(Date.now() + 20 * 60000).toISOString(), total: 57.5, subtotal: 50, commission: 8.5, delivery_fee: 7.5, currency: 'SAR', payment_status: 'paid', branch_id: 'A1',
    customer: { name: 'Sara Customer', phone: '0555123456' }, delivery_address: 'Al Malqa, Riyadh', items: [{ name: 'Chicken Shawarma', quantity: 2, unit_price: 15, options: [{ name: 'Extra garlic' }] }, { name: 'Fries', quantity: 4, unit_price: 5 }] }] };
  const raw = JSON.stringify(orderBody);
  const wpath = new URL(wh.webhookUrl).pathname;
  r = await anon.call('POST', wpath, raw, { 'x-smh-signature': 'sha256=deadbeef' });
  ok(r.status === 401, 'webhook with bad signature rejected');
  r = await anon.call('POST', wpath, raw);
  ok(r.status === 401, 'webhook without signature rejected');
  r = await anon.call('POST', '/api/webhooks/' + randomUUID(), raw, { 'x-smh-signature': sign('x', raw) });
  ok(r.status === 404, 'unknown webhook id -> 404');
  r = await anon.call('POST', wpath, raw, { 'x-smh-signature': sign(wh.webhookSecret, raw) });
  ok(r.status === 200 && r.json.created === 1, 'signed webhook creates the order', JSON.stringify(r.json));
  r = await anon.call('POST', wpath, raw, { 'x-smh-signature': sign(wh.webhookSecret, raw) });
  ok(r.status === 200 && r.json.created === 0 && r.json.duplicates === 1, 'redelivered webhook creates no duplicate');
  const bad = JSON.stringify({ orders: [{ id: 'EXT-9', branch_id: 'UNKNOWN', total: 1 }] });
  r = await anon.call('POST', wpath, bad, { 'x-smh-signature': sign(wh.webhookSecret, bad) });
  ok(r.status === 422 && r.json.errors.length === 1, 'order for an unmapped branch is rejected with an error');
  r = await owner.get('/api/connections');
  const whView = r.json.connections.find((c) => c.id === wh.id);
  ok(whView.status === 'active' && whView.testOk, 'connection became active only after an authentic delivery');

  r = await owner.get('/api/orders?status=new');
  ok(r.json.total === 1 && r.json.orders[0].orderNumber === '1001', 'order appears in the unified list');
  const o1 = r.json.orders[0];
  ok(o1.marketplaceId === 'custom' && o1.branchName === 'Main' && o1.items.length === 2, 'order carries marketplace, branch and items');
  ok(o1.commission === 8.5 && o1.paymentStatus === 'paid', 'commission and payment status are stored');

  console.log('\n# Order lifecycle & honest sync status');
  r = await owner.post(`/api/orders/${o1.id}/status`, { to: 'ready' });
  ok(r.status === 409 && r.json.error === 'invalid_transition', 'invalid transition rejected');
  r = await owner.post(`/api/orders/${o1.id}/status`, { to: 'accepted' });
  ok(r.json.ok && r.json.sync.state === 'not_supported', 'accept works locally; sync is reported as NOT SUPPORTED (not "synced")', JSON.stringify(r.json));
  for (const s of ['preparing', 'ready']) { r = await owner.post(`/api/orders/${o1.id}/status`, { to: s }); ok(r.json.ok, `status -> ${s}`); }
  r = await owner.get(`/api/orders/${o1.id}`);
  ok(r.json.history.length >= 4 && r.json.history.at(-1).syncStatus === 'not_supported', 'timeline records each step with its sync status');
  ok(r.json.connection.capabilities.every((c) => !['acceptOrder', 'updateOrderStatus'].includes(c)), 'order detail shows connector capabilities truthfully');
  r = await owner.post(`/api/orders/${o1.id}/retry-sync`);
  ok(r.json.ok === false && r.json.sync.state === 'not_supported', 'retry does not fake success');

  console.log('\n# Manual orders & CSV/JSON import');
  r = await owner.post('/api/orders/manual', { connectionId: manual, branchId: b1, customerName: 'Walk-in Khalid', customerPhone: '0501112222', address: 'Olaya', items: [{ name: 'Burger', quantity: 1, unitPrice: 30 }], expectedMinutes: 15 });
  ok(r.json.ok, 'manual order created'); const manualOrder = r.json.id;
  r = await owner.post('/api/orders/manual', { connectionId: manual, branchId: b1, items: [] });
  ok(r.status === 422, 'manual order requires items');
  r = await owner.post('/api/orders/import', { connectionId: manual, orders: [{ id: 'CSV-1', total: 20, items: [{ name: 'Wrap', quantity: 1, unit_price: 20 }] }, { id: 'CSV-1', total: 20, items: [{ name: 'Wrap', quantity: 1, unit_price: 20 }] }] });
  ok(r.json.created === 1 && r.json.duplicates === 1, 'import is idempotent on external order id', JSON.stringify(r.json));
  r = await owner.post(`/api/orders/${manualOrder}/status`, { to: 'accepted' });
  ok(r.json.sync.state === 'not_applicable', 'manual-connection orders have no marketplace to sync');

  console.log('\n# Team, roles, drivers');
  r = await owner.post('/api/team/invite', { email: `staff-${RUN}@shop.test`, name: 'Sam Staff', role: 'staff' });
  ok(r.json.inviteLink, 'staff invite link generated'); const staffTok = new URL(r.json.inviteLink).searchParams.get('token');
  r = await staff.post('/api/auth/accept-invite', { token: staffTok, password: PW });
  ok(r.json.ok, 'staff accepts invite and is signed in');
  r = await staff.get('/api/auth/me');
  ok(r.json.role === 'staff' && !r.json.permissions.includes('marketplaces.manage'), 'staff has limited permissions');
  r = await staff.post('/api/connections', { marketplaceId: 'custom', method: 'manual', branches: [{ branchId: b1 }] });
  ok(r.status === 403, 'staff cannot manage connections');
  r = await staff.get('/api/analytics/overview');
  ok(r.status === 403, 'staff cannot view analytics');
  r = await staff.post('/api/orders/' + manualOrder + '/status', { to: 'preparing' });
  ok(r.json.ok, 'staff can process orders');
  r = await staff.post('/api/team/invite', { email: 'x@y.test', name: 'X', role: 'manager' });
  ok(r.status === 403, 'staff cannot manage team');

  r = await owner.post('/api/drivers', { name: 'Dina Driver', phone: '0507777777', email: `driver-${RUN}@shop.test`, vehicle: 'Toyota Yaris', branchId: b1, createLogin: true });
  ok(r.json.inviteLink, 'driver account invite generated');
  r = await driver.post('/api/auth/accept-invite', { token: new URL(r.json.inviteLink).searchParams.get('token'), password: PW });
  ok(r.json.ok, 'driver accepts invite');
  r = await owner.post('/api/team/invite', { email: 'fifth@y.test', name: 'X', role: 'manager' });
  r = await owner.post('/api/team/invite', { email: 'sixth@y.test', name: 'X', role: 'manager' });
  r = await owner.post('/api/team/invite', { email: 'seventh@y.test', name: 'X', role: 'manager' });
  ok(r.status === 402 && r.json.error === 'user_limit_reached', 'licence user limit enforced');
  r = await driver.get('/api/orders');
  ok(r.status === 403, 'driver cannot list orders');
  r = await driver.get('/api/branches');
  ok(r.status === 403, 'driver cannot view branches');

  console.log('\n# Delivery: own fleet');
  r = await owner.get('/api/drivers');
  const drv = r.json.drivers.find((d) => d.name === 'Dina Driver');
  r = await owner.post(`/api/orders/${manualOrder}/assign-driver`, { driverId: drv.id });
  ok(r.status === 409 && r.json.error === 'order_not_ready', 'only ready orders can be assigned');
  r = await owner.post(`/api/orders/${o1.id}/assign-driver`, { driverId: drv.id });
  ok(r.json.ok, 'ready order assigned to own driver');
  r = await driver.get('/api/driver/assignments');
  ok(r.json.assignments.length === 1 && r.json.assignments[0].customerPhone && r.json.assignments[0].pickup.address === 'King Fahd Rd 1', 'driver sees pickup + customer delivery details');
  const as = r.json.assignments[0].id;
  r = await driver.post(`/api/driver/assignments/${as}/deliver`);
  ok(r.status === 409, 'driver cannot skip workflow steps');
  for (const step of ['accept', 'pickup', 'out', 'deliver']) { r = await driver.post(`/api/driver/assignments/${as}/${step}`); ok(r.json.ok, `driver: ${step}`); }
  r = await owner.get(`/api/orders/${o1.id}`);
  ok(r.json.order.status === 'completed' && r.json.assignment.status === 'delivered', 'order completed through driver workflow');
  r = await driver.get('/api/driver/assignments?scope=history');
  ok(r.json.assignments.length === 1 && !('customerPhone' in r.json.assignments[0]), 'delivery history hides customer PII');
  r = await owner.get('/api/notifications');
  ok(r.json.notifications.some((n) => n.kind === 'order_new') && r.json.notifications.some((n) => n.kind === 'delivery_completed'), 'notifications created for new order and completed delivery');
  r = await driver.get('/api/notifications');
  ok(r.json.notifications.some((n) => n.kind === 'driver_assigned') && !r.json.notifications.some((n) => n.kind === 'order_new'), 'driver only sees notifications addressed to them');

  console.log('\n# Delivery: external suppliers');
  r = await owner.post('/api/suppliers', { name: 'Local Couriers', kind: 'manual', contact_phone: '0509999999' });
  const sup = r.json.id;
  r = await owner.post('/api/suppliers', { name: 'API Courier', kind: 'rest_api' });
  const apiSup = r.json.id;
  r = await owner.post(`/api/suppliers/${apiSup}/test`);
  ok(r.json.ok === false && r.json.unsupported, 'REST supplier without test endpoint cannot be verified');
  r = await owner.post('/api/orders/manual', { connectionId: manual, branchId: b2.length ? b1 : b1, customerName: 'Noura', customerPhone: '0544444444', address: 'Hittin', items: [{ name: 'Salad', quantity: 2, unitPrice: 12 }], expectedMinutes: 10 });
  const o3 = r.json.id;
  for (const s of ['accepted', 'preparing', 'ready']) await owner.post(`/api/orders/${o3}/status`, { to: s });
  r = await owner.post(`/api/orders/${o3}/assign-supplier`, { supplierId: apiSup });
  ok(r.status === 422 && r.json.error === 'supplier_unsupported', 'unconfigured REST supplier cannot receive deliveries');
  r = await owner.post(`/api/orders/${o3}/quote`, { supplierId: sup });
  ok(r.json.ok === false && r.json.unsupported, 'manual supplier gives no fake quote');
  r = await owner.post(`/api/orders/${o3}/assign-supplier`, { supplierId: sup });
  ok(r.json.ok, 'order assigned to manual supplier'); const dlv = r.json.deliveryId;
  r = await owner.post(`/api/deliveries/${dlv}/status`, { status: 'picked_up' });
  r = await owner.get(`/api/orders/${o3}`);
  ok(r.json.order.status === 'out_for_delivery' && r.json.delivery.supplierName === 'Local Couriers', 'supplier pickup moves order out for delivery');
  r = await owner.post(`/api/deliveries/${dlv}/status`, { status: 'delivered' });
  r = await owner.get(`/api/orders/${o3}`);
  ok(r.json.order.status === 'completed', 'supplier delivery completes the order');
  r = await owner.post(`/api/deliveries/${dlv}/refresh`);
  ok(r.status === 422 || r.json.ok === false, 'manual supplier cannot pull status');

  console.log('\n# Tenant isolation');
  r = await other.get(`/api/orders/${o1.id}`);
  ok(r.status === 402 || r.status === 404, 'other business cannot read the order', String(r.status));
  const adminLic = (await admin.get('/api/admin/licenses')).json.licenses;
  const k2 = (await admin.post('/api/admin/licenses', { issuedToEmail: `bob-${RUN}@other.test` })).json.keys[0];
  await other.post('/api/license/activate', { key: k2 });
  r = await other.get(`/api/orders/${o1.id}`);
  ok(r.status === 404, 'with its own licence, other business still gets 404 for foreign order');
  r = await other.get('/api/orders');
  ok(r.json.total === 0, 'other business sees none of the first business orders');
  r = await other.post(`/api/orders/${o1.id}/status`, { to: 'cancelled', reason: 'x' });
  ok(r.status === 404, 'cannot mutate foreign order');
  r = await other.patch(`/api/connections/${wh.id}`, { name: 'hijack' });
  ok(r.status === 404, 'cannot modify foreign connection');
  r = await other.get('/api/customers');
  ok(r.json.customers.length === 0, 'customers are tenant scoped');

  console.log('\n# Analytics, customers, export');
  r = await owner.get('/api/analytics/overview?range=today');
  const k = r.json.kpis;
  ok(k.orders === 4 && k.completed === 2 && k.cancelled === 0, 'KPIs come from real rows', JSON.stringify(k));
  ok(Math.abs(k.sales - (57.5 + 30 + 20 + 24)) < 0.01, 'sales sum matches ingested totals', String(k.sales));
  ok(r.json.byMarketplace.length === 2 && r.json.marketplaceCards.length >= 3, 'per-marketplace + per-connection cards');
  ok(r.json.topProducts[0].name === 'Fries' || r.json.topProducts.length > 0, 'best-selling products reported');
  ok(r.json.deliveryPerformance.prepSamples >= 1, 'delivery performance is measured from history');
  r = await owner.get('/api/analytics/reports?range=30d');
  const prof = r.json.profitability.find((p) => p.marketplaceId === 'custom');
  ok(prof && prof.commission === 8.5 && Math.abs(prof.estimatedNet - (57.5 - 8.5 - 7.5)) < 0.01 && prof.commissionCoverage === 1, 'profitability: estimated net + coverage', JSON.stringify(prof));
  r = await owner.get('/api/analytics/overview?range=custom&from=2020-01-01&to=2020-01-31');
  ok(r.json.kpis.orders === 0, 'custom range filters correctly');
  r = await owner.get('/api/analytics/export?type=orders&range=30d');
  ok(r.headers.get('content-type').startsWith('text/csv') && r.text.includes('1001'), 'CSV export works');
  r = await owner.get('/api/customers');
  ok(r.json.customers.some((c) => c.name === 'Sara Customer' && c.orders === 1), 'customers derived from orders');
  const cust = r.json.customers.find((c) => c.name === 'Sara Customer');
  r = await owner.del(`/api/customers/${cust.id}`);
  ok(r.json.ok, 'privacy erasure endpoint works');
  r = await owner.get(`/api/orders/${o1.id}`);
  ok(r.json.order.customerName === null && r.json.order.customerPhone === null, 'erased customer PII removed from orders');

  console.log('\n# Products');
  r = await owner.post('/api/products', { name: 'Chicken Shawarma', sku: 'CS-1', price: 15, category: 'Mains' });
  const pid = r.json.id; ok(!!pid, 'product created');
  r = await owner.post(`/api/products/${pid}/mappings`, { connectionId: manual, externalProductId: 'HS-P-1' });
  r = await owner.patch(`/api/products/${pid}`, { available: false });
  ok(r.json.sync[0].state === 'not_supported', 'availability change is reported as not synced when unsupported');
  r = await owner.post(`/api/connections/${manual}/import-menu`);
  ok(r.status === 422, 'menu import unsupported without configuration');

  console.log('\n# Admin');
  r = await admin.get('/api/admin/overview');
  ok(r.json.totalRows > 0 && r.json.tables.length > 5, 'admin overview');
  r = await admin.patch('/api/admin/marketplaces/hungerstation', { config: { endpoints: { test: { method: 'GET', path: 'https://evil.example/x' } } } });
  ok(r.status === 422, 'admin endpoint paths must be relative');
  r = await admin.patch('/api/admin/marketplaces/hungerstation', { config: { docsUrl: 'https://docs.example.com', endpoints: { test: { method: 'GET', path: '/v1/ping' } } } });
  ok(r.json.ok, 'admin configures endpoint spec from docs');
  r = await owner.get('/api/marketplaces/directory');
  ok(r.json.marketplaces.find((m) => m.id === 'hungerstation').supports.test === true, 'directory reflects configured spec');
  await admin.patch('/api/admin/marketplaces/hungerstation', { config: {} });
  r = await admin.patch('/api/admin/marketplaces/mrsool', { enabled: false });
  r = await owner.get('/api/marketplaces/directory');
  ok(!r.json.marketplaces.some((m) => m.id === 'mrsool'), 'disabled marketplaces disappear from the directory');
  await admin.patch('/api/admin/marketplaces/mrsool', { enabled: true });
  r = await admin.post('/api/admin/licenses/' + adminLic[0].id.replace(/./, (c) => c), {});
  r = await admin.get('/api/admin/licenses');
  const lic1 = r.json.licenses.find((l) => l.issued_to_email === ownerEmail);
  r = await admin.patch(`/api/admin/licenses/${lic1.id}`, { status: 'revoked' });
  r = await owner.get('/api/orders');
  ok(r.status === 402, 'revoked licence blocks the business immediately');
  r = await admin.patch(`/api/admin/licenses/${lic1.id}`, { status: 'active' });
  r = await owner.get('/api/orders');
  ok(r.status === 200, 'reactivated licence restores access');

  console.log('\n# Scheduled sync (cron)');
  const cr = await fetch(BASE + '/cdn-cgi/handler/scheduled');
  ok(cr.ok, 'cron handler runs without error');

  console.log('\n# Account & sessions');
  r = await owner.get('/api/account/sessions');
  ok(r.json.sessions.some((s) => s.current), 'device sessions listed');
  r = await anon.post('/api/auth/forgot', { email: ownerEmail });
  const rt = new URL(r.json.devLink).searchParams.get('token');
  r = await anon.post('/api/auth/reset', { token: rt, password: 'An0ther-passw0rd!' });
  ok(r.json.ok, 'password reset works');
  r = await owner.get('/api/orders');
  ok(r.status === 401, 'password reset signs out every existing session');
  r = await anon.post('/api/auth/login', { email: ownerEmail, password: 'An0ther-passw0rd!' });
  ok(r.json.ok, 'login with new password');
  for (let i = 0; i < 5; i++) await anon.post('/api/auth/login', { email: `bob-${RUN}@other.test`, password: 'definitely-wrong-1' });
  r = await anon.post('/api/auth/login', { email: `bob-${RUN}@other.test`, password: PW });
  ok(r.status === 423, 'account locks after repeated failures');

  console.log('\n# License auto-activation & assignment');
  const mkBiz = async (c, email, name) => { await c.post('/api/auth/register', { name, email, password: PW, confirm: PW }); return c.post('/api/business', { name, category: 'cafe', country: 'SA', city: 'Riyadh', phone: '+966500000009', email, address: 'x', timezone: 'Asia/Riyadh', currency: 'SAR' }); };
  // 1) account exists first, key issued afterwards -> activated at issue time
  const c1 = client(), e1 = `late-${RUN}@shop.test`; await mkBiz(c1, e1, 'Late Cafe');
  r = await c1.get('/api/auth/me'); ok(r.json.license === null, 'business starts without a license');
  r = await admin.post('/api/admin/licenses', { issuedToEmail: e1, maxBranches: 2, maxUsers: 3, maxDevices: 4 });
  ok(r.json.activated === 1, 'issuing a key to an existing account activates it immediately', JSON.stringify(r.json));
  r = await c1.get('/api/auth/me'); ok(r.json.license?.status === 'active' && r.json.license.max_branches === 2, 'account sees its active license');
  // 2) key issued first, account registers later -> activated when the business is created
  const e2 = `early-${RUN}@shop.test`;
  r = await admin.post('/api/admin/licenses', { issuedToEmail: e2 }); ok(r.json.activated === 0, 'key for unknown e-mail stays unused');
  const c2 = client(); r = await mkBiz(c2, e2, 'Early Cafe');
  r = await c2.get('/api/auth/me'); ok(r.json.license?.status === 'active', 'license activates automatically when the matching account creates its business');
  // 3) other accounts cannot take it; one license per business
  const e3 = `third-${RUN}@shop.test`; const c3 = client(); await mkBiz(c3, e3, 'Third Cafe');
  r = await c3.get('/api/auth/me'); ok(r.json.license === null, 'non-matching e-mail does not receive someone else\'s license');
  // 4) manual assignment by admin
  r = await admin.post('/api/admin/licenses', { issuedToEmail: 'nobody@elsewhere.test' }); const lic = (await admin.get('/api/admin/licenses')).json.licenses.find((l) => l.issued_to_email === 'nobody@elsewhere.test' && l.status === 'unused');
  const biz3 = (await admin.get('/api/admin/businesses')).json.businesses.find((b) => b.owner_email === e3);
  r = await admin.post(`/api/admin/licenses/${lic.id}/assign`, { businessId: biz3.id }); ok(r.json.ok, 'admin assigns a free license to a chosen business', JSON.stringify(r.json));
  r = await c3.get('/api/auth/me'); ok(r.json.license?.status === 'active', 'assigned account is active');
  r = await admin.post(`/api/admin/licenses/${lic.id}/assign`, { businessId: biz3.id }); ok(r.status === 409, 'a license cannot be assigned twice');
  r = await admin.post('/api/admin/licenses/sync'); ok(r.json.ok, 'admin sweep endpoint works');
  r = await c3.post('/api/admin/licenses/sync'); ok(r.status === 403, 'business users cannot assign or sweep licenses');

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });
