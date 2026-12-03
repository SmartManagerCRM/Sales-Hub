import type { MarketplaceModule } from '../core/types';
import { apiFields, emailMechanism, manualMethod } from '../core/module-helpers';
import { TheChefzApiConnector } from './api-connector';
import { aggregatorMechanism } from './aggregator-connector';
import { theChefzMapping } from './order-mapper';

export const theChefz: MarketplaceModule = {
  id: 'the-chefz',
  defaultMapping: theChefzMapping,
  methods: [
    { method: 'api', fields: apiFields('The Chefz') },
    { method: 'smart_connector', mechanisms: [aggregatorMechanism, emailMechanism] },
    manualMethod
  ],
  create: (ctx) => new TheChefzApiConnector(ctx)
};
