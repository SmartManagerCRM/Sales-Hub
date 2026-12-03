import { get, post, patch, del } from '../router';
import { HttpError, notFound, readJson, validate } from '../lib/http';
import { all, first, run, branchClause } from '../lib/db';
import { audit } from '../lib/log';
import { nowIso, safeJson, uuid } from '../lib/util';
import type { Ctx } from '../env';

const parse = (b: any) => ({
  ...validate(b, { name: { required: true, max: 120 }, address: { required: true, max: 300 }, city: { required: true, max: 100 }, phone: { max: 30 }, lat: { type: 'number', min: -90, max: 90 }, lng: { type: 'number', min: -180, max: 180 } }),
  hours: b.hours && typeof b.hours === 'object' ? b.hours : {},
  zones: Array.isArray(b.zones) ? b.zones.map((z: unknown) => String(z).slice(0, 80)).slice(0, 50) : []
});

get('/api/branches', async (ctx) => {
  const [bc, bb] = branchClause(ctx.branchIds, 'b.id');
  const rows = await all<any>(ctx.env, `SELECT b.*,
    (SELECT COUNT(*) FROM marketplace_branches mb WHERE mb.branch_id=b.id) connections,
    (SELECT COUNT(*) FROM drivers d WHERE d.branch_id=b.id AND d.status='active') drivers
    FROM branches b WHERE b.business_id=? AND b.status='active'${bc} ORDER BY b.created_at`, ctx.businessId, ...bb);
  return { branches: rows.map((r) => ({ ...r, hours: safeJson(r.hours_json, {}), zones: safeJson(r.delivery_zones_json, []), hours_json: undefined, delivery_zones_json: undefined })) };
}, { perm: 'branches.view' });

post('/api/branches', async (ctx: Ctx) => {
  const v = parse(await readJson(ctx));
  const lic = await first<any>(ctx.env, 'SELECT max_branches FROM licenses WHERE business_id=?', ctx.businessId);
  const n = (await first<any>(ctx.env, `SELECT COUNT(*) n FROM branches WHERE business_id=? AND status='active'`, ctx.businessId))?.n ?? 0;
  if (n >= (lic?.max_branches ?? 1)) throw new HttpError(402, 'branch_limit_reached');
  const id = uuid();
  await run(ctx.env, 'INSERT INTO branches(id,business_id,name,address,city,lat,lng,phone,hours_json,delivery_zones_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    id, ctx.businessId, v.name, v.address, v.city, v.lat ?? null, v.lng ?? null, v.phone ?? null, JSON.stringify(v.hours), JSON.stringify(v.zones), nowIso());
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'branch.created', 'branch', id);
  return { ok: true, id };
}, { perm: 'branches.manage' });

patch('/api/branches/:id', async (ctx) => {
  const v = parse({ ...(await first<any>(ctx.env, 'SELECT * FROM branches WHERE id=? AND business_id=?', ctx.params.id, ctx.businessId) ?? (() => { throw notFound(); })()), hours: undefined, ...(await readJson(ctx)) });
  await run(ctx.env, 'UPDATE branches SET name=?,address=?,city=?,lat=?,lng=?,phone=?,hours_json=?,delivery_zones_json=? WHERE id=? AND business_id=?',
    v.name, v.address, v.city, v.lat ?? null, v.lng ?? null, v.phone ?? null, JSON.stringify(v.hours), JSON.stringify(v.zones), ctx.params.id, ctx.businessId);
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'branch.updated', 'branch', ctx.params.id);
  return { ok: true };
}, { perm: 'branches.manage' });

del('/api/branches/:id', async (ctx) => {
  const b = await first(ctx.env, 'SELECT id FROM branches WHERE id=? AND business_id=?', ctx.params.id, ctx.businessId);
  if (!b) throw notFound();
  const hasOrders = await first(ctx.env, 'SELECT 1 x FROM orders WHERE branch_id=? LIMIT 1', ctx.params.id);
  if (hasOrders) await run(ctx.env, `UPDATE branches SET status='archived' WHERE id=?`, ctx.params.id);
  else await run(ctx.env, 'DELETE FROM branches WHERE id=? AND business_id=?', ctx.params.id, ctx.businessId);
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'branch.removed', 'branch', ctx.params.id);
  return { ok: true, archived: !!hasOrders };
}, { perm: 'branches.manage' });
