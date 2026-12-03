import type { Capability, OrderStatus } from '../../../shared/constants';
import { assertSafeUrl, fill, httpCall, joinUrl } from './http-client';
import { okR, unsupported, type Connector, type ConnectorContext, type Endpoint, type OpResult, type RawOrderBatch } from './types';
import { extractList } from './order-normalizer';
import { CANONICAL_MAPPING } from './order-normalizer';

/**
 * Generic, specification-driven REST connector. It never hard-codes a marketplace's endpoints:
 * every operation runs only if the platform administrator configured that endpoint from the official docs.
 * Unconfigured operations return `unsupported` — nothing is simulated.
 */
export abstract class RestConnector implements Connector {
  constructor(protected c: ConnectorContext) {}
  /** True for token-based auth: a 401/403 triggers one forced token refresh. API keys cannot be refreshed. */
  protected canRefresh = false;

  /** Auth headers for outgoing requests. Subclasses implement API-key or OAuth client-credentials. */
  protected abstract authHeaders(forceRefresh?: boolean): Promise<OpResult<Record<string, string>>>;
  /** Extra validation (e.g. token fetch) performed before the test endpoint. */
  protected async preflight(): Promise<OpResult<string | undefined>> { return okR(undefined); }

  get capabilities(): ReadonlySet<Capability> {
    const e = this.c.config.endpoints ?? {};
    const caps = new Set<Capability>(['connect', 'validateConnection', 'receiveWebhooks']);
    if (e.orders) caps.add('fetchOrders');
    if (e.orderDetail) caps.add('getOrderDetails');
    if (e.accept) caps.add('acceptOrder');
    if (e.reject) caps.add('rejectOrder');
    if (e.status) caps.add('updateOrderStatus');
    if (e.menu) caps.add('syncMenu');
    if (e.availability) caps.add('syncAvailability');
    return caps;
  }

  private base(): string {
    const b = this.c.settings.baseUrl;
    if (!b) throw new Error('API Base URL is not set');
    return assertSafeUrl(b, 'API Base URL').toString();
  }

  protected async call(ep: Endpoint, vars: Record<string, string> = {}, query?: Record<string, string>): Promise<OpResult<{ status: number; body: unknown; text: string }>> {
    let url: string;
    try {
      url = joinUrl(this.base(), fill(ep.path, vars));
      if (query) { const u = new URL(url); for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v); url = u.toString(); }
      assertSafeUrl(url);
    } catch (e) { return { ok: false, error: (e as Error).message }; }
    for (let attempt = 0; attempt < 2; attempt++) {
      const auth = await this.authHeaders(attempt > 0);
      if (!auth.ok) return auth;
      const body = ep.bodyTemplate ? fill(ep.bodyTemplate, vars, true) : undefined;
      const res = await httpCall(url, {
        method: ep.method, headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}), ...auth.data }, body
      });
      if (!res.ok && res.authFailed && attempt === 0 && this.canRefresh) continue; // one automatic token refresh on 401/403
      return res;
    }
    return { ok: false, error: 'unreachable' };
  }

  async connect() { return okR({ message: 'Credentials stored. Run a connection test to verify them.' }); }

  async validateConnection(): Promise<OpResult<{ message: string }>> {
    try { this.base(); } catch (e) { return { ok: false, error: (e as Error).message }; }
    const pre = await this.preflight();
    if (!pre.ok) return pre;
    const ep = this.c.config.endpoints?.test;
    if (!ep) {
      if (pre.data) return okR({ message: pre.data });
      return unsupported('Connection test', 'No test endpoint is configured for this marketplace. The platform administrator must add one from the official API documentation; until then the connection cannot be verified or activated.');
    }
    const r = await this.call(ep);
    if (!r.ok) return r;
    return okR({ message: `Test endpoint responded HTTP ${r.data.status}.` });
  }

  async fetchOrders(since?: string): Promise<OpResult<RawOrderBatch>> {
    const ep = this.c.config.endpoints?.orders;
    if (!ep) return unsupported('Fetch orders');
    const q = since && this.c.config.ordersSinceParam ? { [this.c.config.ordersSinceParam]: since } : undefined;
    const r = await this.call(ep, {}, q);
    if (!r.ok) return r;
    const listPath = (this.c.config.mapping?.listPath ?? CANONICAL_MAPPING.listPath);
    return okR({ orders: extractList(r.data.body, listPath) });
  }

  async getOrderDetails(id: string) {
    const ep = this.c.config.endpoints?.orderDetail;
    if (!ep) return unsupported('Order details');
    const r = await this.call(ep, { id });
    return r.ok ? okR(r.data.body) : r;
  }
  async acceptOrder(id: string) {
    const ep = this.c.config.endpoints?.accept;
    if (!ep) return unsupported('Accept order');
    const r = await this.call(ep, { id });
    return r.ok ? okR(r.data.body) : r;
  }
  async rejectOrder(id: string, reason: string) {
    const ep = this.c.config.endpoints?.reject;
    if (!ep) return unsupported('Reject order');
    const r = await this.call(ep, { id, reason });
    return r.ok ? okR(r.data.body) : r;
  }
  async updateOrderStatus(id: string, status: OrderStatus) {
    const ep = this.c.config.endpoints?.status;
    const ext = this.c.config.statusPush?.[status];
    if (!ep || !ext) return unsupported('Update order status', ep ? `No external value is mapped for "${status}".` : undefined);
    const r = await this.call(ep, { id, status: ext });
    return r.ok ? okR(r.data.body) : r;
  }
  async syncMenu() {
    const ep = this.c.config.endpoints?.menu;
    if (!ep) return unsupported('Menu sync');
    const r = await this.call(ep);
    return r.ok ? okR(r.data.body) : r;
  }
  async syncAvailability(items: { externalProductId: string; available: boolean }[]) {
    const ep = this.c.config.endpoints?.availability;
    if (!ep) return unsupported('Availability sync');
    for (const it of items) {
      const r = await this.call(ep, { id: it.externalProductId, status: it.available ? 'available' : 'unavailable' });
      if (!r.ok) return r;
    }
    return okR({ updated: items.length });
  }
  async disconnect() { return okR({ message: 'Disconnected locally. Revoke access in the marketplace if you issued credentials.' }); }
}
