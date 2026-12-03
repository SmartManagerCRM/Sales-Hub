// Seeds a demo business through the public API of a LOCAL dev server. Refuses to run against anything but localhost.
// Usage: npm run dev (other terminal) → npm run db:seed:demo
// Demo login: demo@smartmanager.test / Demo-passw0rd!   (platform admin: owner@smartmanager.test / S3cure-passw0rd!)
import { execSync } from 'node:child_process';
const BASE = process.env.BASE ?? 'http://localhost:8787';
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) { console.error('Refusing to seed a non-local server:', BASE); process.exit(1); }
const PW = 'Demo-passw0rd!', ADMIN_PW = 'S3cure-passw0rd!';
try { execSync('npx wrangler d1 execute DB --local --command "DELETE FROM rate_limits"', { stdio: 'ignore' }); } catch { /* ignore */ }

function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(BASE + path, { method, redirect: 'manual', headers: { 'content-type': 'application/json', 'x-requested-with': 'smh', ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of res.headers.getSetCookie?.() ?? []) { const [kv] = c.split(';'); cookie = kv.endsWith('=') ? '' : kv; }
    const text = await res.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json };
  };
  return { get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b), patch: (p, b = {}) => call('PATCH', p, b) };
}
const need = (r, what) => { if (r.status >= 400) { console.error('FAILED:', what, r.status, JSON.stringify(r.json)); process.exit(1); } return r.json; };

const admin = client(), owner = client();
let r = await admin.post('/api/auth/register', { name: 'Platform Owner', email: 'owner@smartmanager.test', password: ADMIN_PW, confirm: ADMIN_PW });
if (r.status === 409) r = await admin.post('/api/auth/login', { email: 'owner@smartmanager.test', password: ADMIN_PW });
need(r, 'platform admin sign-in');

r = await owner.post('/api/auth/register', { name: 'Demo Owner', email: 'demo@smartmanager.test', password: PW, confirm: PW });
if (r.status === 409) { console.log('Demo account already exists — signing in and exiting.'); need(await owner.post('/api/auth/login', { email: 'demo@smartmanager.test', password: PW }), 'login'); process.exit(0); }
const link = need(r, 'register').verification?.devLink;
if (link) need(await owner.post('/api/auth/verify', { token: new URL(link).searchParams.get('token') }), 'verify');
need(await owner.post('/api/business', { name: 'Al Noor Kitchen', category: 'restaurant', country: 'SA', city: 'Riyadh', phone: '+966500000000', email: 'demo@smartmanager.test', address: 'King Fahd Rd', timezone: 'Asia/Riyadh', currency: 'SAR' }), 'business');
const key = need(await admin.post('/api/admin/licenses', { maxBranches: 3, maxUsers: 10, maxDevices: 10, issuedToEmail: 'demo@smartmanager.test' }), 'license').keys[0];
need(await owner.post('/api/license/activate', { key }), 'activate');

const b1 = need(await owner.post('/api/branches', { name: 'Olaya', address: 'Olaya St 12', city: 'Riyadh', phone: '+966500000001', zones: ['Olaya', 'Al Malqa'] }), 'branch').id;
const b2 = need(await owner.post('/api/branches', { name: 'Malqa', address: 'Anas Ibn Malik Rd', city: 'Riyadh', zones: ['Al Malqa'] }), 'branch').id;
const conns = {};
for (const [mp, name] of [['hungerstation', 'HungerStation (manual)'], ['mrsool', 'Mrsool (manual)'], ['keeta', 'Keeta (manual)'], ['the-chefz', 'The Chefz (manual)']]) {
  conns[mp] = need(await owner.post('/api/connections', { marketplaceId: mp, method: 'manual', name, branches: [{ branchId: b1, externalBranchId: 'B1' }, { branchId: b2, externalBranchId: 'B2' }] }), 'connection').id;
}
need(await owner.post('/api/drivers', { name: 'Faisal Al-Harbi', phone: '+966511111111', vehicle: 'Motorbike', branchId: b1 }), 'driver');
need(await owner.post('/api/drivers', { name: 'Omar Saleh', phone: '+966522222222', vehicle: 'Car', branchId: b2 }), 'driver');
need(await owner.post('/api/suppliers', { name: 'QuickRide (phone dispatch)', kind: 'manual', contact_phone: '+966533333333' }), 'supplier');
for (const [n, c, p] of [['Chicken Shawarma', 'Sandwiches', 18], ['Beef Burger', 'Burgers', 32], ['Kabsa Laham', 'Mains', 45], ['Falafel Box', 'Starters', 14], ['Mint Lemonade', 'Drinks', 12]]) need(await owner.post('/api/products', { name: n, category: c, price: p }), 'product');

const items = [['Chicken Shawarma', 18], ['Beef Burger', 32], ['Kabsa Laham', 45], ['Falafel Box', 14], ['Mint Lemonade', 12]];
const names = ['Khalid', 'Noura', 'Saud', 'Reem', 'Abdullah', 'Lama', 'Turki', 'Sara', 'Majed', 'Huda'];
const mps = Object.keys(conns); let n = 0;
for (let i = 0; i < 24; i++) {
  const mp = mps[i % mps.length]; const it = [items[i % 5], items[(i + 2) % 5]];
  const o = need(await owner.post('/api/orders/manual', { connectionId: conns[mp], branchId: i % 3 ? b1 : b2, customerName: names[i % names.length], customerPhone: `05${String(10000000 + i * 137).slice(0, 8)}`, address: 'Riyadh, Al Olaya', items: it.map(([name, unitPrice]) => ({ name, quantity: 1 + (i % 2), unitPrice })), expectedMinutes: 20 }), 'order');
  const steps = i % 6 === 0 ? [] : i % 6 === 1 ? ['accepted'] : i % 6 === 2 ? ['accepted', 'preparing'] : i % 6 === 3 ? ['accepted', 'preparing', 'ready'] : i % 6 === 4 ? ['accepted', 'preparing', 'ready', 'assigned', 'out_for_delivery', 'completed'] : ['cancelled'];
  for (const s of steps) { const x = await owner.post(`/api/orders/${o.id}/status`, { to: s, reason: s === 'cancelled' ? 'Customer request' : undefined }); if (x.status >= 400) break; }
  n++;
}
console.log(`Seeded demo: ${n} orders, 2 branches, 4 manual connections.\nLogin: demo@smartmanager.test / ${PW}\nAdmin: owner@smartmanager.test / ${ADMIN_PW}`);
