import type { OpResult, Endpoint } from '../integrations/core/types';

export type DeliveryCapability = 'createDelivery' | 'cancelDelivery' | 'getDeliveryStatus' | 'getDeliveryQuote' | 'trackDelivery';
export interface DeliveryRequest {
  orderNumber: string; pickup: { name: string; address: string; phone?: string };
  dropoff: { name?: string; phone?: string; address?: string }; notes?: string; total: number; currency: string;
}
export interface DeliveryStatusResult { status: 'requested' | 'accepted' | 'picked_up' | 'delivered' | 'failed' | 'cancelled' }

export interface DeliveryAdapter {
  readonly capabilities: ReadonlySet<DeliveryCapability>;
  createDelivery(req: DeliveryRequest): Promise<OpResult<{ externalId: string | null; fee?: number; trackingUrl?: string }>>;
  cancelDelivery(externalId: string): Promise<OpResult<unknown>>;
  getDeliveryStatus(externalId: string): Promise<OpResult<DeliveryStatusResult>>;
  getDeliveryQuote(req: DeliveryRequest): Promise<OpResult<{ fee: number }>>;
  trackDelivery(externalId: string): Promise<OpResult<{ url: string }>>;
}

/** Configuration the merchant copies from the supplier's own API documentation. Nothing here is assumed. */
export interface RestSupplierSettings {
  baseUrl?: string;
  auth?: { header?: string; prefix?: string };
  endpoints?: Partial<Record<'create' | 'cancel' | 'status' | 'quote' | 'test', Endpoint>>;
  response?: { externalIdPath?: string; feePath?: string; trackingUrlPath?: string; statusPath?: string; statusMap?: Record<string, DeliveryStatusResult['status']> };
}
