import type { MarketplaceModule } from '../core/types';
import { apiFields, emailMechanism, manualMethod, oauthFields } from '../core/module-helpers';
import { HungerStationApiConnector } from './api-connector';
import { HungerStationOAuthConnector } from './oauth-connector';
import { aggregatorMechanism } from './aggregator-connector';
import { portalMechanism } from './portal-connector';
import { hungerstationMapping } from './order-mapper';

const NAME = 'HungerStation';
/**
 * HungerStation told the merchant it cannot issue API credentials and can only provide Branch IDs.
 * A Branch ID identifies a branch; it grants no API access, so it is stored as branch mapping only.
 * Every route below is honest about its status — nothing is simulated.
 */
export const hungerstation: MarketplaceModule = {
  id: 'hungerstation',
  defaultMapping: hungerstationMapping,
  methods: [
    { method: 'api', fields: apiFields(NAME), note: 'Only usable if HungerStation issues API credentials to this merchant.' },
    { method: 'client_credentials', fields: oauthFields(NAME), note: 'Only usable if HungerStation issues OAuth client credentials.' },
    { method: 'smart_connector', mechanisms: [aggregatorMechanism, portalMechanism, emailMechanism],
      note: 'Alternative routes for merchants without API credentials. None is enabled yet.' },
    manualMethod
  ],
  create: (ctx) => (ctx.method === 'client_credentials' ? new HungerStationOAuthConnector(ctx) : new HungerStationApiConnector(ctx))
};
