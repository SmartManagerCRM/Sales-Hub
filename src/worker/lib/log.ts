import type { Env } from '../env';
import { run } from './db';
import { nowIso, uuid } from './util';

/** Strip anything that looks like a secret before it is persisted. */
export function scrub(msg: string): string {
  return msg
    .replace(/(bearer\s+)[A-Za-z0-9._\-~+/=]+/gi, '$1[redacted]')
    .replace(/((?:api[_-]?key|secret|token|password|authorization)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1[redacted]')
    .slice(0, 600);
}

export async function integrationLog(env: Env, businessId: string | null, connectionId: string | null, level: 'info' | 'warn' | 'error', event: string, message: string) {
  await run(env, 'INSERT INTO integration_logs(id,business_id,connection_id,level,event,message,created_at) VALUES(?,?,?,?,?,?,?)',
    uuid(), businessId, connectionId, level, event, scrub(message), nowIso());
}

export async function audit(env: Env, businessId: string | null, userId: string | null, action: string, entity?: string, entityId?: string, detail?: string) {
  await run(env, 'INSERT INTO audit_logs(id,business_id,user_id,action,entity,entity_id,detail,created_at) VALUES(?,?,?,?,?,?,?,?)',
    uuid(), businessId, userId, action, entity ?? null, entityId ?? null, detail ? scrub(detail) : null, nowIso());
}

export async function bump(env: Env, metric: string, by = 1) {
  const day = nowIso().slice(0, 10);
  await run(env, 'INSERT INTO usage_counters(day,metric,value) VALUES(?,?,?) ON CONFLICT(day,metric) DO UPDATE SET value=value+excluded.value', day, metric, by);
}
