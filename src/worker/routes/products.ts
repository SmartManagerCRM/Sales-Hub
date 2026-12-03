import { get, post, patch, del } from '../router';
import { HttpError, bad, notFound, readJson, validate } from '../lib/http';
import { all, first, run, batch, stmt } from '../lib/db';
import { audit } from '../lib/log';
import { nowIso, uuid, getPath } from '../lib/util';
import { buildConnector, getConnection } from '../integrations/core/integration-manager';
import type { Ctx } from '../env';

const P = { name: { required: true, max: 160 }, sku: { max: 60 }, category: { max: 80 }, price: { type: 'number', min: 0, max: 1_000_000 }, branchId: { max: 40 } } as const;

async function branchOk(ctx: Ctx, id?: string) {
  if (id && !(await first(ctx.env, 'SELECT 1 x FROM branches WHERE id=? AND business_id=?', id, ctx.businessId))) throw bad('invalid_branch');
}

get('/api/products', async (ctx) => {
  const q = ctx.url.searchParams.get('q')?.trim(), branch = ctx.url.searchParams.get('branch'), mp = ctx.url.searchParams.get('marketplace');
  let where = 'p.business_id=?'; const binds: unknown[] = [ctx.businessId];
  if (q) { where += ` AND (p.name LIKE ? ESCAPE '\\' OR p.sku LIKE ? ESCAPE '\\')`; const l = `%${q.replace(/[%_\\]/g, '\\$&')}%`; binds.push(l, l); }
  if (branch) { where += ' AND p.branch_id=?'; binds.push(branch); }
  if (mp) { where += ' AND EXISTS (SELECT 1 FROM product_mappings m JOIN marketplace_connections c ON c.id=m.connection_id WHERE m.product_id=p.id AND c.marketplace_id=?)'; binds.push(mp); }
  const rows = await all<any>(ctx.env, `SELECT p.*, b.name branch_name FROM products p LEFT JOIN branches b ON b.id=p.branch_id WHERE ${where} ORDER BY p.name LIMIT 300`, ...binds);
  const maps = rows.length ? await all<any>(ctx.env, `SELECT m.*, c.marketplace_id, c.name connection_name FROM product_mappings m JOIN marketplace_connections c ON c.id=m.connection_id WHERE m.business_id=?`, ctx.businessId) : [];
  return { products: rows.map((p) => ({ id: p.id, name: p.name, sku: p.sku, category: p.category, price: p.price, available: !!p.available, branchId: p.branch_id, branchName: p.branch_name,
    mappings: maps.filter((m) => m.product_id === p.id).map((m) => ({ id: m.id, connectionId: m.connection_id, marketplaceId: m.marketplace_id, externalProductId: m.external_product_id, syncState: m.sync_state, syncError: m.sync_error })) })) };
}, { perm: 'products.view' });

post('/api/products', async (ctx) => {
  const v = validate(await readJson(ctx), { ...P, available: { type: 'boolean' } });
  await branchOk(ctx, v.branchId);
  const id = uuid(), now = nowIso();
  await run(ctx.env, 'INSERT INTO products(id,business_id,branch_id,name,sku,category,price,available,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)', id, ctx.businessId, v.branchId ?? null, v.name, v.sku ?? null, v.category ?? null, v.price ?? 0, v.available === false ? 0 : 1, now, now);
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'product.created', 'product', id);
  return { ok: true, id };
}, { perm: 'products.manage' });

post('/api/products/import', async (ctx) => {
  const b = await readJson(ctx, 1_000_000);
  if (!Array.isArray(b.rows) || !b.rows.length) throw bad('no_rows');
  const now = nowIso(); let created = 0; const errors: string[] = [];
  const stmts = [];
  for (const [i, r] of b.rows.slice(0, 500).entries()) {
    const name = String(r.name ?? '').trim().slice(0, 160);
    if (!name) { errors.push(`row ${i + 1}: name is required`); continue; }
    stmts.push(stmt(ctx.env, 'INSERT INTO products(id,business_id,name,sku,category,price,available,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)', uuid(), ctx.businessId, name, r.sku ? String(r.sku).slice(0, 60) : null, r.category ? String(r.category).slice(0, 80) : null, Math.max(0, Number(r.price) || 0), String(r.available ?? '1').toLowerCase() === '0' || String(r.available).toLowerCase() === 'false' ? 0 : 1, now, now));
    created++;
  }
  if (stmts.length) await batch(ctx.env, stmts);
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'product.import', 'product', undefined, `${created} rows`);
  return { ok: true, created, errors };
}, { perm: 'products.manage' });

patch('/api/products/:id', async (ctx) => {
  const p = await first<any>(ctx.env, 'SELECT * FROM products WHERE id=? AND business_id=?', ctx.params.id, ctx.businessId);
  if (!p) throw notFound();
  const b = await readJson(ctx);
  const v = validate({ name: p.name, ...b }, { ...P, available: { type: 'boolean' } });
  await branchOk(ctx, v.branchId);
  const available = 'available' in b ? (v.available ? 1 : 0) : p.available;
  await run(ctx.env, 'UPDATE products SET name=?,sku=?,category=?,price=COALESCE(?,price),branch_id=?,available=?,updated_at=? WHERE id=?', v.name, v.sku ?? p.sku, v.category ?? p.category, v.price ?? null, 'branchId' in b ? (v.branchId ?? null) : p.branch_id, available, nowIso(), p.id);
  // Availability propagates only to connections whose connector supports it; the result per mapping is stored truthfully.
  const results: any[] = [];
  if (available !== p.available) {
    const maps = await all<any>(ctx.env, 'SELECT * FROM product_mappings WHERE product_id=? AND business_id=?', p.id, ctx.businessId);
    for (const m of maps) {
      const conn = await getConnection(ctx.env, ctx.businessId!, m.connection_id);
      let state = 'not_supported', error: string | null = null;
      if (conn && conn.method !== 'manual') {
        const { connector } = await buildConnector(ctx.env, conn);
        if (connector.capabilities.has('syncAvailability')) {
          const r = await connector.syncAvailability([{ externalProductId: m.external_product_id, available: !!available }]);
          state = r.ok ? 'synced' : r.unsupported ? 'not_supported' : 'failed'; error = r.ok ? null : r.error;
        }
      }
      await run(ctx.env, 'UPDATE product_mappings SET sync_state=?, sync_error=? WHERE id=?', state, error, m.id);
      results.push({ connectionId: m.connection_id, state, error });
    }
  }
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'product.updated', 'product', p.id);
  return { ok: true, sync: results };
}, { perm: 'products.manage' });

del('/api/products/:id', async (ctx) => {
  const r = await run(ctx.env, 'DELETE FROM products WHERE id=? AND business_id=?', ctx.params.id, ctx.businessId);
  if (!r.meta.changes) throw notFound();
  await audit(ctx.env, ctx.businessId!, ctx.user!.id, 'product.deleted', 'product', ctx.params.id);
  return { ok: true };
}, { perm: 'products.manage' });

post('/api/products/:id/mappings', async (ctx) => {
  const v = validate(await readJson(ctx), { connectionId: { required: true }, externalProductId: { required: true, max: 100 } });
  const p = await first(ctx.env, 'SELECT id FROM products WHERE id=? AND business_id=?', ctx.params.id, ctx.businessId);
  const c = await getConnection(ctx.env, ctx.businessId!, v.connectionId);
  if (!p || !c) throw notFound();
  await run(ctx.env, `INSERT INTO product_mappings(id,business_id,product_id,connection_id,external_product_id) VALUES(?,?,?,?,?)
    ON CONFLICT(product_id,connection_id) DO UPDATE SET external_product_id=excluded.external_product_id, sync_state='not_supported', sync_error=NULL`, uuid(), ctx.businessId, ctx.params.id, c.id, v.externalProductId);
  return { ok: true };
}, { perm: 'products.manage' });

del('/api/product-mappings/:id', async (ctx) => {
  await run(ctx.env, 'DELETE FROM product_mappings WHERE id=? AND business_id=?', ctx.params.id, ctx.businessId);
  return { ok: true };
}, { perm: 'products.manage' });

/** Menu import is available only when the marketplace's menu endpoint has been configured from its official docs. */
post('/api/connections/:id/import-menu', async (ctx) => {
  const c = await getConnection(ctx.env, ctx.businessId!, ctx.params.id);
  if (!c) throw notFound();
  const { connector } = await buildConnector(ctx.env, c);
  if (!connector.capabilities.has('syncMenu')) throw new HttpError(422, 'menu_sync_unsupported', 'This marketplace connection does not support menu import.');
  const r = await connector.syncMenu();
  if (!r.ok) throw new HttpError(502, 'menu_sync_failed', r.error);
  const list = Array.isArray(r.data) ? r.data : (getPath(r.data, 'products') as unknown[]) ?? [];
  const now = nowIso(); let imported = 0;
  for (const it of (list as any[]).slice(0, 500)) {
    const ext = String(it?.id ?? ''); const name = String(it?.name ?? '').trim();
    if (!ext || !name) continue;
    const existing = await first<any>(ctx.env, 'SELECT product_id FROM product_mappings WHERE connection_id=? AND external_product_id=?', c.id, ext);
    let pid = existing?.product_id;
    if (!pid) {
      pid = uuid();
      await run(ctx.env, 'INSERT INTO products(id,business_id,name,sku,category,price,available,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)', pid, ctx.businessId, name.slice(0, 160), it.sku ?? null, it.category ?? null, Number(it.price) || 0, it.available === false ? 0 : 1, now, now);
      await run(ctx.env, `INSERT INTO product_mappings(id,business_id,product_id,connection_id,external_product_id,sync_state) VALUES(?,?,?,?,?,'synced')`, uuid(), ctx.businessId, pid, c.id, ext);
      imported++;
    }
  }
  return { ok: true, imported };
}, { perm: 'products.manage' });
