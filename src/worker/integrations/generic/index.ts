import type { MarketplaceModule } from '../core/types';
import { apiFields, emailMechanism, manualMethod, oauthFields, oauthMechanism } from '../core/module-helpers';
import { ApiKeyConnector } from '../core/api-key-connector';
import { ClientCredentialsConnector } from '../core/oauth-connector';

/** Used for "Other marketplaces" and any marketplace an administrator adds later — no code change required. */
export const generic: MarketplaceModule = {
  id: 'custom',
  methods: [
    { method: 'api', fields: apiFields('the marketplace') },
    { method: 'client_credentials', fields: oauthFields('the marketplace') },
    { method: 'smart_connector', mechanisms: [{ id: 'aggregator', status: 'available', reason: 'Receive orders as HMAC-signed webhooks from an approved aggregator or marketplace feed (canonical or admin-mapped payload).' }, oauthMechanism, emailMechanism] },
    manualMethod
  ],
  create: (ctx) => (ctx.method === 'client_credentials' ? new ClientCredentialsConnector(ctx) : new ApiKeyConnector(ctx))
};
