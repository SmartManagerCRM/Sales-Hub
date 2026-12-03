import { get, post } from '../router';
import { all, first, run } from '../lib/db';
import { readJson } from '../lib/http';

// Drivers only ever see notifications addressed to them; everyone else also sees business-wide ones.
const visibleFor = (role?: string) => (role === 'driver' ? `n.business_id=? AND n.user_id=?` : `n.business_id=? AND (n.user_id IS NULL OR n.user_id=?)`);

get('/api/notifications', async (ctx) => {
  const visible = visibleFor(ctx.role);
  const rows = await all<any>(ctx.env, `SELECT n.*, (SELECT 1 FROM notification_reads r WHERE r.notification_id=n.id AND r.user_id=?) read
    FROM notifications n WHERE ${visible} ORDER BY n.created_at DESC LIMIT 60`, ctx.user!.id, ctx.businessId, ctx.user!.id);
  return { notifications: rows.map((n) => ({ id: n.id, kind: n.kind, title: n.title, body: n.body, link: n.link, params: n.params_json ? JSON.parse(n.params_json) : {}, read: !!n.read, createdAt: n.created_at })) };
}, { license: false });

/** Cheap poll target (one indexed count) used every ~30 s while the tab is visible. */
get('/api/notifications/summary', async (ctx) => {
  const visible = visibleFor(ctx.role);
  const r = await first<any>(ctx.env, `SELECT COUNT(*) unread, MAX(n.created_at) latest FROM notifications n WHERE ${visible}
    AND n.created_at > datetime('now','-30 days') AND NOT EXISTS (SELECT 1 FROM notification_reads r WHERE r.notification_id=n.id AND r.user_id=?)`, ctx.businessId, ctx.user!.id, ctx.user!.id);
  const last = await first<any>(ctx.env, `SELECT id,kind,params_json,link FROM notifications n WHERE ${visible} ORDER BY created_at DESC LIMIT 1`, ctx.businessId, ctx.user!.id);
  return { unread: r?.unread ?? 0, latest: last ? { id: last.id, kind: last.kind, params: last.params_json ? JSON.parse(last.params_json) : {}, link: last.link } : null };
}, { license: false });

post('/api/notifications/read', async (ctx) => {
  const visible = visibleFor(ctx.role);
  const b = await readJson(ctx);
  if (b.all) {
    await run(ctx.env, `INSERT OR IGNORE INTO notification_reads(notification_id,user_id) SELECT n.id, ? FROM notifications n WHERE ${visible}`, ctx.user!.id, ctx.businessId, ctx.user!.id);
  } else if (Array.isArray(b.ids)) {
    for (const id of b.ids.slice(0, 100)) await run(ctx.env, `INSERT OR IGNORE INTO notification_reads(notification_id,user_id) SELECT n.id, ? FROM notifications n WHERE n.id=? AND ${visible}`, ctx.user!.id, String(id), ctx.businessId, ctx.user!.id);
  }
  return { ok: true };
}, { license: false });
