import type { SmartMechanism } from '../core/types';
/** Approved third-party aggregator route — NOT configured. Add an aggregator definition once one is contracted and documented. */
export const aggregatorMechanism: SmartMechanism = {
  id: 'aggregator', status: 'unavailable',
  reason: 'No approved aggregator has been configured. Aggregators that forward orders as signed webhooks can be used with the Webhook receiver once contracted.'
};
