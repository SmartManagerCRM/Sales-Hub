import { okR, unsupported } from '../integrations/core/types';
import type { DeliveryAdapter } from './adapter';

/** Manual assignment: staff hand the order to the supplier by phone/portal and update the status here. No external calls. */
export const manualAdapter: DeliveryAdapter = {
  capabilities: new Set(['createDelivery']),
  createDelivery: async () => okR({ externalId: null }),
  cancelDelivery: async () => okR({ cancelled: 'locally' }),
  getDeliveryStatus: async () => unsupported('Delivery status', 'This supplier is managed manually; update the status by hand.'),
  getDeliveryQuote: async () => unsupported('Delivery quote', 'This supplier is managed manually.'),
  trackDelivery: async () => unsupported('Tracking', 'This supplier is managed manually.')
};
