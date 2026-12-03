export const ORDER_STATUSES = ['new', 'accepted', 'preparing', 'ready', 'assigned', 'out_for_delivery', 'completed', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Allowed manual transitions. 'cancelled' is reachable from every open state (reject / cancel). */
export const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  new: ['accepted', 'cancelled'],
  accepted: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['assigned', 'completed', 'cancelled'],
  assigned: ['out_for_delivery', 'ready', 'cancelled'],
  out_for_delivery: ['completed', 'cancelled'],
  completed: [],
  cancelled: []
};
export const OPEN_STATUSES: OrderStatus[] = ['new', 'accepted', 'preparing', 'ready', 'assigned', 'out_for_delivery'];
export const PREP_STATUSES: OrderStatus[] = ['new', 'accepted', 'preparing'];

export const ROLES = ['owner', 'manager', 'staff', 'driver'] as const;
export type Role = (typeof ROLES)[number];

export type Permission =
  | 'orders.view' | 'orders.update' | 'orders.assign'
  | 'branches.view' | 'branches.manage'
  | 'marketplaces.view' | 'marketplaces.manage'
  | 'products.view' | 'products.manage'
  | 'delivery.view' | 'delivery.manage'
  | 'customers.view'
  | 'analytics.view' | 'analytics.financial'
  | 'team.manage' | 'settings.manage' | 'license.view'
  | 'driver.app';

const all: Permission[] = [
  'orders.view', 'orders.update', 'orders.assign', 'branches.view', 'branches.manage', 'marketplaces.view',
  'marketplaces.manage', 'products.view', 'products.manage', 'delivery.view', 'delivery.manage', 'customers.view',
  'analytics.view', 'analytics.financial', 'team.manage', 'settings.manage', 'license.view'
];
export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  owner: all,
  manager: ['orders.view', 'orders.update', 'orders.assign', 'branches.view', 'marketplaces.view', 'products.view',
    'delivery.view', 'delivery.manage', 'customers.view', 'analytics.view'],
  staff: ['orders.view', 'orders.update', 'branches.view', 'products.view', 'marketplaces.view'],
  driver: ['driver.app']
};
export const can = (role: Role, p: Permission) => ROLE_PERMISSIONS[role]?.includes(p) ?? false;

export const CONNECTION_METHODS = ['api', 'client_credentials', 'smart_connector', 'manual'] as const;
export type ConnectionMethod = (typeof CONNECTION_METHODS)[number];

export type Capability =
  | 'connect' | 'validateConnection' | 'fetchOrders' | 'getOrderDetails' | 'acceptOrder' | 'rejectOrder'
  | 'updateOrderStatus' | 'syncMenu' | 'syncAvailability' | 'receiveWebhooks';

export const BUSINESS_CATEGORIES = ['restaurant', 'cafe', 'bakery', 'grocery', 'pharmacy', 'retail', 'other'] as const;
