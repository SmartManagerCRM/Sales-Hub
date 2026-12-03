import type { MarketplaceModule } from '../core/types';
import { apiFields, emailMechanism, manualMethod } from '../core/module-helpers';
import { MrsoolApiConnector } from './api-connector';
import { aggregatorMechanism } from './aggregator-connector';
import { mrsoolMapping } from './order-mapper';

export const mrsool: MarketplaceModule = {
  id: 'mrsool',
  defaultMapping: mrsoolMapping,
  methods: [
    { method: 'api', fields: apiFields('Mrsool') },
    { method: 'smart_connector', mechanisms: [aggregatorMechanism, emailMechanism] },
    manualMethod
  ],
  create: (ctx) => new MrsoolApiConnector(ctx)
};
