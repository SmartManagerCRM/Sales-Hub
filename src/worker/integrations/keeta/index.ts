import type { MarketplaceModule } from '../core/types';
import { apiFields, manualMethod, oauthFields } from '../core/module-helpers';
import { KeetaApiConnector } from './api-connector';
import { KeetaOAuthConnector } from './oauth-connector';
import { keetaMapping } from './order-mapper';

export const keeta: MarketplaceModule = {
  id: 'keeta',
  defaultMapping: keetaMapping,
  methods: [
    { method: 'api', fields: apiFields('Keeta') },
    { method: 'client_credentials', fields: oauthFields('Keeta') },
    manualMethod
  ],
  create: (ctx) => (ctx.method === 'client_credentials' ? new KeetaOAuthConnector(ctx) : new KeetaApiConnector(ctx))
};
