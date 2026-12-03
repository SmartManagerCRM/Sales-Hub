import type { Env } from '../../env';
import { all, first } from '../../lib/db';
import { safeJson } from '../../lib/util';
import type { ConnectionMethod } from '../../../shared/constants';
import { CANONICAL_MAPPING } from './order-normalizer';
import { loadCredentials } from './credential-vault';
import type { Connector, ConnectorContext, DefinitionConfig, MarketplaceModule, OrderMapping } from './types';
import { hungerstation } from '../hungerstation';
import { keeta } from '../keeta';
import { mrsool } from '../mrsool';
import { theChefz } from '../the-chefz';
import { generic } from '../generic';

const MODULES: Record<string, MarketplaceModule> = { hungerstation, keeta, mrsool, 'the-chefz': theChefz, custom: generic };
/** Unknown ids (marketplaces added by an administrator) transparently use the generic module. */
export const moduleFor = (id: string): MarketplaceModule => MODULES[id] ?? generic;

export interface ConnectionRow {
  id: string; business_id: string; marketplace_id: string; method: ConnectionMethod; name: string; status: string;
  settings_json: string; polling_enabled: number; poll_interval_sec: number; next_sync_at: string | null;
  last_sync_at: string | null; last_success_at: string | null; test_ok: number; error_count: number; consecutive_failures: number;
  webhook_secret_enc: string | null; last_error: string | null;
}

export async function definitionConfig(env: Env, marketplaceId: string): Promise<DefinitionConfig> {
  const row = await first<{ config_json: string }>(env, 'SELECT config_json FROM marketplace_definitions WHERE id=?', marketplaceId);
  return safeJson<DefinitionConfig>(row?.config_json, {});
}

export const effectiveMapping = (marketplaceId: string, cfg: DefinitionConfig): OrderMapping =>
  ({ ...CANONICAL_MAPPING, ...(moduleFor(marketplaceId).defaultMapping ?? {}), ...(cfg.mapping ?? {}) });

export async function buildConnector(env: Env, conn: ConnectionRow, withCredentials = true): Promise<{ connector: Connector; ctx: ConnectorContext }> {
  const config = await definitionConfig(env, conn.marketplace_id);
  const credentials = withCredentials && conn.method !== 'manual' ? await loadCredentials(env, conn.business_id, conn.id) : {};
  const ctx: ConnectorContext = {
    env, businessId: conn.business_id, connectionId: conn.id, marketplaceId: conn.marketplace_id, method: conn.method,
    settings: safeJson<Record<string, string>>(conn.settings_json, {}), credentials, config: { ...config, mapping: effectiveMapping(conn.marketplace_id, config) }
  };
  return { connector: moduleFor(conn.marketplace_id).create(ctx), ctx };
}

export async function getConnection(env: Env, businessId: string, id: string): Promise<ConnectionRow | null> {
  return first<ConnectionRow>(env, 'SELECT * FROM marketplace_connections WHERE id=? AND business_id=?', id, businessId);
}

/** Directory payload for the wizard: modules' methods + which operations the current spec really enables. */
export async function directory(env: Env) {
  const defs = await all<any>(env, 'SELECT * FROM marketplace_definitions ORDER BY sort, name');
  return defs.map((d) => {
    const cfg = safeJson<DefinitionConfig>(d.config_json, {});
    const mod = moduleFor(d.id);
    const ep = cfg.endpoints ?? {};
    return {
      id: d.id, name: d.name, country: d.country, color: d.color, enabled: !!d.enabled, docsUrl: cfg.docsUrl ?? null,
      specConfigured: !!(ep.test || ep.orders),
      supports: { test: !!ep.test, fetchOrders: !!ep.orders, accept: !!ep.accept, reject: !!ep.reject, status: !!ep.status, menu: !!ep.menu, availability: !!ep.availability },
      methods: mod.methods
    };
  });
}
