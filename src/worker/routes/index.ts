import { post } from '../router';
import { handleWebhook } from '../integrations/core/webhook-handler';
import './auth';
import './business';
import './branches';
import './marketplaces';
import './orders';
import './products';
import './delivery';
import './customers';
import './analytics';
import './notifications';
import './admin';

post('/api/webhooks/:id', handleWebhook, { guard: 'public' });
