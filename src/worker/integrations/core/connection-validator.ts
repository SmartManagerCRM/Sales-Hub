import type { Env } from '../../env';
import { run } from '../../lib/db';
import { integrationLog } from '../../lib/log';
import { notify } from '../../lib/notify';
import { nowIso } from '../../lib/util';
import { assertSafeUrl } from './http-client';
import { buildConnector, moduleFor, type ConnectionRow } from './integration-manager';
import type { ConnectionMethod } from '../../../shared/constants';

/** Validate wizard input against the module's declared fields. Splits secret from non-secret values. */
export function splitFields(marketplaceId: string, method: ConnectionMethod, input: Record<string, unknown>) {
  const def = moduleFor(marketplaceId).methods.find((m) => m.method === method);
  if (!def) throw new Error('Method not supported by this marketplace');
  const settings: Record<string, string> = {};
  const secrets: Record<string, string> = {};
  const errors: Record<string, string> = {};
  if (def.method === 'api' || def.method === 'client_credentials') {
    for (const f of def.fields) {
      const v = typeof input[f.key] === 'string' ? (input[f.key] as string).trim() : '';
      if (!v) { if (f.required) errors[f.key] = 'required'; continue; }
      if (v.length > 2000) { errors[f.key] = 'too_long'; continue; }
      if (f.type === 'url') { try { assertSafeUrl(v, f.label); } catch (e) { errors[f.key] = (e as Error).message; continue; } }
      (f.secret ? secrets : settings)[f.key] = v;
    }
  }
  return { settings, secrets, errors };
}

export interface TestOutcome { ok: boolean; message: string; unsupported?: boolean; pendingWebhook?: boolean }

/**
 * Real connection test. `test_ok` becomes 1 only after the marketplace actually accepted our request.
 * Smart connectors and manual connections cannot be "tested" outbound: they stay pending until proven (first signed webhook).
 */
export async function testConnection(env: Env, conn: ConnectionRow): Promise<TestOutcome> {
  const now = nowIso();
  if (conn.method === 'manual') {
    return { ok: true, message: 'Manual connection — orders are entered or imported by your team. No marketplace access is claimed.' };
  }
  if (conn.method === 'smart_connector') {
    await run(env, `UPDATE marketplace_connections SET status=CASE WHEN test_ok=1 THEN status ELSE 'pending' END, last_tested_at=? WHERE id=?`, now, conn.id);
    return { ok: false, pendingWebhook: true, message: 'Waiting for the first signed webhook delivery. The connection is marked active only after one authentic order payload is received.' };
  }
  try {
    const { connector } = await buildConnector(env, conn);
    const r = await connector.validateConnection();
    if (r.ok) {
      await run(env, `UPDATE marketplace_connections SET test_ok=1, last_tested_at=?, last_error=NULL, consecutive_failures=0,
        status=CASE WHEN status IN ('draft','pending','error','expired') THEN 'pending' ELSE status END WHERE id=?`, now, conn.id);
      await integrationLog(env, conn.business_id, conn.id, 'info', 'test_ok', r.data.message);
      return { ok: true, message: r.data.message };
    }
    await run(env, `UPDATE marketplace_connections SET test_ok=0, last_tested_at=?, last_error=?, status=CASE WHEN status='active' THEN 'error' ELSE status END WHERE id=?`, now, r.error.slice(0, 300), conn.id);
    await integrationLog(env, conn.business_id, conn.id, r.unsupported ? 'warn' : 'error', 'test_failed', r.error);
    if (!r.unsupported && conn.status === 'active') await notify(env, conn.business_id, 'connection_failed', { connection: conn.name }, '/marketplaces');
    return { ok: false, unsupported: r.unsupported, message: r.error };
  } catch (e) {
    const msg = (e as Error).message;
    await run(env, 'UPDATE marketplace_connections SET test_ok=0, last_tested_at=?, last_error=? WHERE id=?', now, msg.slice(0, 300), conn.id);
    return { ok: false, message: msg };
  }
}
