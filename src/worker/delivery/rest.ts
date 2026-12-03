import type { DeliveryAdapter, DeliveryCapability, RestSupplierSettings } from './adapter';
import { assertSafeUrl, fill, httpCall, joinUrl } from '../integrations/core/http-client';
import { fail, okR, unsupported, type Endpoint, type OpResult } from '../integrations/core/types';
import { getPath } from '../lib/util';

/** Generic REST delivery supplier driven entirely by merchant-entered, documentation-derived settings. */
export class RestDeliveryAdapter implements DeliveryAdapter {
  constructor(private s: RestSupplierSettings, private apiKey?: string) {}
  get capabilities(): ReadonlySet<DeliveryCapability> {
    const e = this.s.endpoints ?? {}, c = new Set<DeliveryCapability>();
    if (e.create) c.add('createDelivery'); if (e.cancel) c.add('cancelDelivery'); if (e.status) c.add('getDeliveryStatus'); if (e.quote) c.add('getDeliveryQuote');
    if (this.s.response?.trackingUrlPath) c.add('trackDelivery');
    return c;
  }
  private async call(ep: Endpoint, vars: Record<string, string>, payload?: unknown): Promise<OpResult<{ body: unknown }>> {
    try {
      if (!this.s.baseUrl) return fail('Base URL is not configured');
      const url = joinUrl(assertSafeUrl(this.s.baseUrl, 'Base URL').toString(), fill(ep.path, vars));
      assertSafeUrl(url);
      const header = this.s.auth?.header ?? 'Authorization';
      const prefix = this.s.auth?.prefix ?? (header.toLowerCase() === 'authorization' ? 'Bearer ' : '');
      const body = ep.bodyTemplate ? fill(ep.bodyTemplate, vars, true) : payload ? JSON.stringify(payload) : undefined;
      const r = await httpCall(url, { method: ep.method, headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}), ...(this.apiKey ? { [header]: prefix + this.apiKey } : {}) }, body });
      return r.ok ? okR({ body: r.data.body }) : r;
    } catch (e) { return fail((e as Error).message); }
  }
  private vars(r: { orderNumber: string; pickup: any; dropoff: any; notes?: string; total: number; currency: string }) {
    return { order_number: r.orderNumber, pickup_address: r.pickup.address, pickup_phone: r.pickup.phone ?? '', dropoff_name: r.dropoff.name ?? '', dropoff_phone: r.dropoff.phone ?? '',
      dropoff_address: r.dropoff.address ?? '', notes: r.notes ?? '', total: String(r.total), currency: r.currency };
  }
  async createDelivery(req: Parameters<DeliveryAdapter['createDelivery']>[0]) {
    const ep = this.s.endpoints?.create; if (!ep) return unsupported('Create delivery');
    const r = await this.call(ep, this.vars(req), ep.bodyTemplate ? undefined : { order_number: req.orderNumber, pickup: req.pickup, dropoff: req.dropoff, notes: req.notes });
    if (!r.ok) return r;
    const id = getPath(r.data.body, this.s.response?.externalIdPath);
    if (id === undefined || id === null) return fail('Supplier response did not contain the delivery id (check response mapping)');
    const fee = Number(getPath(r.data.body, this.s.response?.feePath));
    const tr = getPath(r.data.body, this.s.response?.trackingUrlPath);
    return okR({ externalId: String(id), fee: Number.isFinite(fee) ? fee : undefined, trackingUrl: typeof tr === 'string' && tr.startsWith('https://') ? tr : undefined });
  }
  async cancelDelivery(id: string) { const ep = this.s.endpoints?.cancel; if (!ep) return unsupported('Cancel delivery'); const r = await this.call(ep, { id }); return r.ok ? okR(r.data.body) : r; }
  async getDeliveryStatus(id: string) {
    const ep = this.s.endpoints?.status; if (!ep) return unsupported('Delivery status');
    const r = await this.call(ep, { id }); if (!r.ok) return r;
    const raw = String(getPath(r.data.body, this.s.response?.statusPath) ?? '').toLowerCase();
    const mapped = this.s.response?.statusMap?.[raw];
    return mapped ? okR({ status: mapped }) : fail(`Unmapped supplier status "${raw}"`);
  }
  async getDeliveryQuote(req: Parameters<DeliveryAdapter['getDeliveryQuote']>[0]) {
    const ep = this.s.endpoints?.quote; if (!ep) return unsupported('Delivery quote');
    const r = await this.call(ep, this.vars(req), { pickup: req.pickup, dropoff: req.dropoff }); if (!r.ok) return r;
    const fee = Number(getPath(r.data.body, this.s.response?.feePath));
    return Number.isFinite(fee) ? okR({ fee }) : fail('Quote response did not contain a fee (check response mapping)');
  }
  async trackDelivery(id: string) {
    const ep = this.s.endpoints?.status; if (!ep || !this.s.response?.trackingUrlPath) return unsupported('Tracking');
    const r = await this.call(ep, { id }); if (!r.ok) return r;
    const u = getPath(r.data.body, this.s.response.trackingUrlPath);
    return typeof u === 'string' && u.startsWith('https://') ? okR({ url: u }) : fail('No tracking URL in supplier response');
  }
  /** Real connectivity check against the supplier's documented test endpoint. */
  async test(): Promise<OpResult<{ message: string }>> {
    const ep = this.s.endpoints?.test; if (!ep) return unsupported('Connection test', 'No test endpoint configured; add one from the supplier documentation to verify the connection.');
    const r = await this.call(ep, {}); return r.ok ? okR({ message: 'Supplier test endpoint responded successfully.' }) : r;
  }
}
