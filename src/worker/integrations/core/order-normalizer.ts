import type { OrderStatus } from '../../../shared/constants';
import { ORDER_STATUSES } from '../../../shared/constants';
import { getPath } from '../../lib/util';
import type { OrderMapping } from './types';

export interface NormalizedItem {
  name: string; sku?: string; externalProductId?: string; quantity: number; unitPrice: number; total: number;
  options: { name: string; value?: string; price?: number }[]; notes?: string;
}
export interface NormalizedOrder {
  externalId: string; orderNumber: string; status: OrderStatus; placedAt: string; expectedReadyAt?: string;
  currency?: string; subtotal: number; total: number; commission?: number; deliveryFee?: number; discount?: number; otherFees?: number;
  paymentStatus: 'paid' | 'unpaid' | 'refunded' | 'unknown'; paymentMethod?: string;
  deliveryMethod: 'marketplace' | 'own_driver' | 'supplier' | 'pickup';
  customerName?: string; customerPhone?: string; address?: string; notes?: string; externalBranchId?: string;
  items: NormalizedItem[];
}

/** Canonical payload shape. Marketplaces whose real payload differs get a mapping from their official docs. */
export const CANONICAL_MAPPING: OrderMapping = {
  listPath: 'orders', id: 'id', number: 'number', status: 'status', placedAt: 'created_at', expectedReadyAt: 'expected_ready_at',
  currency: 'currency', subtotal: 'subtotal', total: 'total', commission: 'commission', deliveryFee: 'delivery_fee', discount: 'discount',
  otherFees: 'other_fees', paymentStatus: 'payment_status', paymentMethod: 'payment_method', deliveryMethod: 'delivery_method',
  customerName: 'customer.name', customerPhone: 'customer.phone', address: 'delivery_address', notes: 'notes', branchId: 'branch_id',
  items: 'items', itemName: 'name', itemQty: 'quantity', itemPrice: 'unit_price', itemTotal: 'total', itemSku: 'sku', itemProductId: 'product_id',
  itemOptions: 'options', itemNotes: 'notes'
};

/** Generic synonyms; marketplace-specific statusMap entries take precedence. */
const GENERIC_STATUS: Record<string, OrderStatus> = {
  pending: 'new', placed: 'new', created: 'new', received: 'new',
  confirmed: 'accepted', accepted: 'accepted',
  in_progress: 'preparing', preparing: 'preparing', cooking: 'preparing',
  ready: 'ready', ready_for_pickup: 'ready',
  dispatched: 'out_for_delivery', out_for_delivery: 'out_for_delivery', picked_up: 'out_for_delivery',
  delivered: 'completed', completed: 'completed', fulfilled: 'completed',
  cancelled: 'cancelled', canceled: 'cancelled', rejected: 'cancelled', failed: 'cancelled'
};

const num = (v: unknown): number | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(n) ? n : undefined;
};
const str = (v: unknown): string | undefined => (v === undefined || v === null || v === '' ? undefined : String(v).trim());

export function normalizeStatus(v: unknown, map?: Record<string, OrderStatus>): OrderStatus | undefined {
  const k = str(v)?.toLowerCase().replace(/[\s-]+/g, '_');
  if (!k) return undefined;
  if (map && map[k]) return map[k];
  if (map) { const hit = Object.entries(map).find(([ext]) => ext.toLowerCase() === k); if (hit) return hit[1]; }
  if ((ORDER_STATUSES as readonly string[]).includes(k)) return k as OrderStatus;
  return GENERIC_STATUS[k];
}

export type NormalizeResult = { ok: true; order: NormalizedOrder } | { ok: false; error: string };

export function normalizeOrder(raw: unknown, m: OrderMapping, defaults: { currency: string }): NormalizeResult {
  const g = (p?: string) => getPath(raw, p);
  const externalId = str(g(m.id));
  if (!externalId) return { ok: false, error: `missing order id at "${m.id}"` };
  const status = normalizeStatus(g(m.status), m.statusMap) ?? 'new';
  const rawItems = g(m.items);
  const items: NormalizedItem[] = Array.isArray(rawItems)
    ? rawItems.map((it: unknown) => {
        const gi = (p?: string) => getPath(it, p);
        const quantity = num(gi(m.itemQty)) ?? 1;
        const unitPrice = num(gi(m.itemPrice)) ?? 0;
        const rawOpts = gi(m.itemOptions);
        const options = Array.isArray(rawOpts)
          ? rawOpts.map((o: any) => (typeof o === 'string' ? { name: o } : { name: String(o?.name ?? o?.title ?? ''), value: str(o?.value), price: num(o?.price) })).filter((o) => o.name)
          : [];
        return { name: str(gi(m.itemName)) ?? 'Item', sku: str(gi(m.itemSku)), externalProductId: str(gi(m.itemProductId)), quantity, unitPrice,
          total: num(gi(m.itemTotal)) ?? +(quantity * unitPrice).toFixed(2), options, notes: str(gi(m.itemNotes)) };
      })
    : [];
  const itemsSum = items.reduce((s, i) => s + i.total, 0);
  const total = num(g(m.total)) ?? itemsSum;
  const placed = str(g(m.placedAt));
  const placedAt = placed && !Number.isNaN(Date.parse(placed)) ? new Date(placed).toISOString() : new Date().toISOString();
  const ready = str(g(m.expectedReadyAt));
  const ps = str(g(m.paymentStatus))?.toLowerCase();
  const dm = str(g(m.deliveryMethod))?.toLowerCase();
  return {
    ok: true,
    order: {
      externalId, orderNumber: str(g(m.number)) ?? externalId, status, placedAt,
      expectedReadyAt: ready && !Number.isNaN(Date.parse(ready)) ? new Date(ready).toISOString() : undefined,
      currency: str(g(m.currency)) ?? defaults.currency, subtotal: num(g(m.subtotal)) ?? itemsSum, total,
      commission: num(g(m.commission)), deliveryFee: num(g(m.deliveryFee)), discount: num(g(m.discount)), otherFees: num(g(m.otherFees)),
      paymentStatus: ps === 'paid' || ps === 'unpaid' || ps === 'refunded' ? ps : 'unknown', paymentMethod: str(g(m.paymentMethod)),
      deliveryMethod: dm === 'pickup' ? 'pickup' : 'marketplace',
      customerName: str(g(m.customerName)), customerPhone: str(g(m.customerPhone)), address: str(g(m.address)), notes: str(g(m.notes)),
      externalBranchId: str(g(m.branchId)), items
    }
  };
}

export function extractList(payload: unknown, listPath?: string): unknown[] {
  const v = listPath === undefined || listPath === '' ? payload : getPath(payload, listPath);
  if (Array.isArray(v)) return v;
  if (Array.isArray(payload)) return payload;
  if (v && typeof v === 'object') return [v];
  if (v === undefined && payload && typeof payload === 'object') return [payload]; // single order object
  return [];
}
