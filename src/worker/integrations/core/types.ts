import type { Capability, ConnectionMethod, OrderStatus } from '../../../shared/constants';

export type OpResult<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string; unsupported?: boolean; retryable?: boolean; retryAfterSec?: number; authFailed?: boolean; status?: number };
export const okR = <T>(data: T): OpResult<T> => ({ ok: true, data });
export const fail = (error: string): OpResult<never> => ({ ok: false, error });
export const unsupported = (what: string, why = 'This marketplace specification has not been configured for this operation.'): OpResult<never> =>
  ({ ok: false, unsupported: true, error: `${what}: ${why}` });

export interface Endpoint {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH';
  /** Path relative to the connection's base URL. `{id}` is replaced by the external order id. */
  path: string;
  /** Optional JSON body template; `{id}`, `{status}`, `{reason}` are substituted (JSON-escaped). */
  bodyTemplate?: string;
}
export interface OrderMapping {
  listPath?: string;            // where the array of orders is inside a list response ('' = response is the array)
  id?: string; number?: string; status?: string; placedAt?: string; expectedReadyAt?: string;
  currency?: string; subtotal?: string; total?: string; commission?: string; deliveryFee?: string; discount?: string; otherFees?: string;
  paymentStatus?: string; paymentMethod?: string; deliveryMethod?: string;
  customerName?: string; customerPhone?: string; address?: string; notes?: string; branchId?: string;
  items?: string; itemName?: string; itemQty?: string; itemPrice?: string; itemTotal?: string; itemSku?: string; itemProductId?: string; itemOptions?: string; itemNotes?: string;
  statusMap?: Record<string, OrderStatus>;
}
export interface DefinitionConfig {
  docsUrl?: string;
  endpoints?: Partial<Record<'test' | 'orders' | 'orderDetail' | 'accept' | 'reject' | 'status' | 'menu' | 'availability', Endpoint>>;
  auth?: { header?: string; prefix?: string; tokenAuth?: 'basic' | 'body' };
  ordersSinceParam?: string;     // query parameter that accepts an ISO timestamp, when the API supports it
  mapping?: OrderMapping;
  statusPush?: Partial<Record<OrderStatus, string>>; // internal status -> external value
  webhook?: { signatureHeader?: string; tokenHeader?: string };
}

export interface ConnectorContext {
  env: import('../../env').Env;
  businessId: string;
  connectionId: string;
  marketplaceId: string;
  method: ConnectionMethod;
  settings: Record<string, string>;
  credentials: Record<string, string>;
  config: DefinitionConfig;
}

export interface RawOrderBatch { orders: unknown[] }

/** Common connector interface. Each connector declares which operations it really supports. */
export interface Connector {
  readonly capabilities: ReadonlySet<Capability>;
  connect(): Promise<OpResult<{ message: string }>>;
  validateConnection(): Promise<OpResult<{ message: string }>>;
  fetchOrders(since?: string): Promise<OpResult<RawOrderBatch>>;
  getOrderDetails(externalId: string): Promise<OpResult<unknown>>;
  acceptOrder(externalId: string): Promise<OpResult<unknown>>;
  rejectOrder(externalId: string, reason: string): Promise<OpResult<unknown>>;
  updateOrderStatus(externalId: string, status: OrderStatus): Promise<OpResult<unknown>>;
  syncMenu(): Promise<OpResult<unknown>>;
  syncAvailability(items: { externalProductId: string; available: boolean }[]): Promise<OpResult<unknown>>;
  disconnect(): Promise<OpResult<{ message: string }>>;
}

export type FieldDef = { key: string; label: string; secret?: boolean; required?: boolean; type?: 'text' | 'url' | 'password'; placeholder?: string; help?: string };
export type SmartMechanism = { id: 'aggregator' | 'oauth' | 'portal' | 'email'; status: 'available' | 'unavailable'; reason: string };
export type MethodDef =
  | { method: 'api' | 'client_credentials'; fields: FieldDef[]; note?: string }
  | { method: 'smart_connector'; mechanisms: SmartMechanism[]; note?: string }
  | { method: 'manual'; note?: string };

export interface MarketplaceModule {
  id: string;
  methods: MethodDef[];
  create(ctx: ConnectorContext): Connector;
  /** Default mapping, merged under the admin-configured one. */
  defaultMapping?: OrderMapping;
}
