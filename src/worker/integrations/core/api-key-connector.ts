import { okR, type OpResult } from './types';
import { RestConnector } from './rest-connector';

/** API-key authentication. Header name/prefix come from the marketplace's documented spec (defaults: Authorization: Bearer). */
export class ApiKeyConnector extends RestConnector {
  protected async authHeaders(): Promise<OpResult<Record<string, string>>> {
    const key = this.c.credentials.apiKey;
    if (!key) return { ok: false, error: 'API key is not set', authFailed: true };
    const a = this.c.config.auth ?? {};
    const header = a.header ?? 'Authorization';
    const prefix = a.prefix ?? (header.toLowerCase() === 'authorization' ? 'Bearer ' : '');
    const h: Record<string, string> = { [header]: prefix + key };
    if (this.c.settings.merchantId) h['x-merchant-id'] = this.c.settings.merchantId;
    return okR(h);
  }
}
