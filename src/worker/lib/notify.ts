import type { Env } from '../env';
import { run } from './db';
import { nowIso, uuid } from './util';

export type NotifKind =
  | 'order_new' | 'order_cancelled' | 'order_delayed' | 'connection_failed' | 'sync_failed'
  | 'driver_assigned' | 'driver_declined' | 'delivery_completed' | 'supplier_update' | 'license';

/** title/body are i18n keys resolved on the client with params; link is an in-app path. */
export async function notify(env: Env, businessId: string, kind: NotifKind, params: Record<string, string | number> = {}, link?: string, userId?: string) {
  await run(env, 'INSERT INTO notifications(id,business_id,user_id,kind,title,body,link,params_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
    uuid(), businessId, userId ?? null, kind, `notif.${kind}.title`, `notif.${kind}.body`, link ?? null, JSON.stringify(params), nowIso());
}
