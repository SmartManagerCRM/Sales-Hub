import { assertSafeUrl, httpCall } from './http-client';
import { okR, type OpResult } from './types';
import { RestConnector } from './rest-connector';

const tokenCache = new Map<string, { token: string; exp: number }>(); // per isolate; refreshed on expiry or 401

/** OAuth2 client-credentials. Token URL is supplied by the merchant/admin from the marketplace documentation. */
export class ClientCredentialsConnector extends RestConnector {
  protected canRefresh = true;
  private async token(force = false): Promise<OpResult<string>> {
    const { clientId, clientSecret } = this.c.credentials;
    const tokenUrl = this.c.settings.tokenUrl;
    if (!clientId || !clientSecret) return { ok: false, error: 'Client ID / Client Secret are not set', authFailed: true };
    if (!tokenUrl) return { ok: false, error: 'Token URL is not set' };
    try { assertSafeUrl(tokenUrl, 'Token URL'); } catch (e) { return { ok: false, error: (e as Error).message }; }
    const cached = tokenCache.get(this.c.connectionId);
    if (!force && cached && cached.exp > Date.now() + 30_000) return okR(cached.token);
    const mode = this.c.config.auth?.tokenAuth ?? 'body';
    const form = new URLSearchParams({ grant_type: 'client_credentials' });
    if (this.c.settings.scope) form.set('scope', this.c.settings.scope);
    const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
    if (mode === 'basic') headers.authorization = 'Basic ' + btoa(`${clientId}:${clientSecret}`);
    else { form.set('client_id', clientId); form.set('client_secret', clientSecret); }
    const r = await httpCall(tokenUrl, { method: 'POST', headers, body: form.toString() });
    if (!r.ok) return r.authFailed || r.status === 400 ? { ...r, authFailed: true, error: `Token request rejected (${r.status}). Check Client ID / Secret.` } : r;
    const b = r.data.body as any;
    if (!b?.access_token) return { ok: false, error: 'Token endpoint did not return an access_token' };
    tokenCache.set(this.c.connectionId, { token: b.access_token, exp: Date.now() + (Number(b.expires_in) || 300) * 1000 });
    return okR(b.access_token as string);
  }
  protected async authHeaders(force = false): Promise<OpResult<Record<string, string>>> {
    const t = await this.token(force);
    return t.ok ? okR({ Authorization: `Bearer ${t.data}` }) : t;
  }
  protected async preflight(): Promise<OpResult<string | undefined>> {
    const t = await this.token(true);
    if (!t.ok) return t;
    return okR(this.c.config.endpoints?.test ? undefined : 'Token endpoint accepted the client credentials.');
  }
  async disconnect() { tokenCache.delete(this.c.connectionId); return super.disconnect(); }
}
