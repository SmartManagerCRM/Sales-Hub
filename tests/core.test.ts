import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { decryptJson, encryptJson, hashPassword, verifyPassword } from '../src/worker/lib/crypto';
import { normalizeOrder, normalizeStatus, extractList, CANONICAL_MAPPING } from '../src/worker/integrations/core/order-normalizer';
import { assertSafeUrl, fill } from '../src/worker/integrations/core/http-client';
import { ApiKeyConnector } from '../src/worker/integrations/core/api-key-connector';
import { ClientCredentialsConnector } from '../src/worker/integrations/core/oauth-connector';
import { nextDelaySec } from '../src/worker/integrations/core/synchronization-engine';
import { scrub } from '../src/worker/lib/log';
import { resolveRange, startOfLocalDay } from '../src/worker/lib/time';
import { resolveBranch, phoneKey } from '../src/worker/integrations/core/order-store';
import { splitFields } from '../src/worker/integrations/core/connection-validator';
import type { ConnectorContext } from '../src/worker/integrations/core/types';
import { TRANSITIONS, can } from '../src/shared/constants';

const KEY = Buffer.from(new Uint8Array(32).fill(7)).toString('base64');

describe('credential vault (AES-256-GCM)', () => {
  it('round-trips and never stores plaintext', async () => {
    const enc = await encryptJson(KEY, { apiKey: 'sk_live_abc123' }, 'mc:biz:conn');
    expect(enc.ciphertext).not.toContain('sk_live_abc123');
    expect(await decryptJson(KEY, enc.ciphertext, enc.iv, 'mc:biz:conn')).toEqual({ apiKey: 'sk_live_abc123' });
  });
  it('uses a fresh IV every time', async () => {
    const a = await encryptJson(KEY, { a: 1 }, 'x'), b = await encryptJson(KEY, { a: 1 }, 'x');
    expect(a.iv).not.toBe(b.iv); expect(a.ciphertext).not.toBe(b.ciphertext);
  });
  it('binds ciphertext to its tenant/connection (AAD): copying to another row fails', async () => {
    const enc = await encryptJson(KEY, { apiKey: 'k' }, 'mc:bizA:conn1');
    await expect(decryptJson(KEY, enc.ciphertext, enc.iv, 'mc:bizB:conn1')).rejects.toBeTruthy();
  });
  it('rejects tampering and wrong keys', async () => {
    const enc = await encryptJson(KEY, { apiKey: 'k' }, 'x');
    const bytes = Buffer.from(enc.ciphertext, 'base64'); bytes[0] ^= 1;
    await expect(decryptJson(KEY, bytes.toString('base64'), enc.iv, 'x')).rejects.toBeTruthy();
    await expect(decryptJson(Buffer.from(new Uint8Array(32).fill(9)).toString('base64'), enc.ciphertext, enc.iv, 'x')).rejects.toBeTruthy();
  });
  it('refuses to run without a valid key', async () => {
    await expect(encryptJson(undefined, {}, 'x')).rejects.toThrow(/not configured/);
    await expect(encryptJson('c2hvcnQ=', {}, 'x')).rejects.toThrow(/32 bytes/);
  });
});

describe('passwords', () => {
  it('hashes with PBKDF2 and verifies', async () => {
    const h = await hashPassword('correct horse battery');
    expect(h).toMatch(/^pbkdf2\$100000\$/);
    expect(h).not.toContain('correct');
    expect(await verifyPassword('correct horse battery', h)).toBe(true);
    expect(await verifyPassword('wrong', h)).toBe(false);
    expect(await verifyPassword('x', null)).toBe(false);
  });
});

describe('order normalizer', () => {
  const canonical = { id: 'A1', number: '77', status: 'pending', created_at: '2026-01-02T10:00:00Z', total: '57.50', commission: 8.5, customer: { name: 'S', phone: '0555' },
    items: [{ name: 'X', quantity: 2, unit_price: 10, options: [{ name: 'Extra', price: 1 }, 'No onion'] }] };
  it('maps the canonical shape', () => {
    const r = normalizeOrder(canonical, CANONICAL_MAPPING, { currency: 'SAR' });
    expect(r.ok && r.order).toMatchObject({ externalId: 'A1', orderNumber: '77', status: 'new', total: 57.5, commission: 8.5, currency: 'SAR', customerName: 'S' });
    if (r.ok) { expect(r.order.items[0]).toMatchObject({ quantity: 2, total: 20 }); expect(r.order.items[0].options.map((o) => o.name)).toEqual(['Extra', 'No onion']); }
  });
  it('supports admin-defined mappings and status maps', () => {
    const raw = { data: { oid: 9, st: 'COOKING', amount: { gross: 40 }, lines: [{ title: 'Pizza', qty: 1, price: 40 }] } };
    const r = normalizeOrder(raw.data, { id: 'oid', status: 'st', total: 'amount.gross', items: 'lines', itemName: 'title', itemQty: 'qty', itemPrice: 'price', statusMap: { COOKING: 'preparing' } }, { currency: 'SAR' });
    expect(r.ok && r.order.status).toBe('preparing');
    expect(r.ok && r.order.total).toBe(40);
  });
  it('fails clearly when the id is missing and leaves unknown money fields undefined (never invents data)', () => {
    expect(normalizeOrder({}, CANONICAL_MAPPING, { currency: 'SAR' })).toMatchObject({ ok: false });
    const r = normalizeOrder({ id: 1 }, CANONICAL_MAPPING, { currency: 'SAR' });
    expect(r.ok && r.order.commission).toBeUndefined();
    expect(r.ok && r.order.paymentStatus).toBe('unknown');
  });
  it('normalises statuses', () => {
    expect(normalizeStatus('Ready For Pickup')).toBe('ready');
    expect(normalizeStatus('CANCELED')).toBe('cancelled');
    expect(normalizeStatus('???')).toBeUndefined();
  });
  it('extracts lists', () => {
    expect(extractList({ orders: [1, 2] }, 'orders')).toEqual([1, 2]);
    expect(extractList([1], '')).toEqual([1]);
    expect(extractList({ id: 1 }, 'orders')).toEqual([{ id: 1 }]);
  });
});

describe('url safety (SSRF)', () => {
  it.each(['http://api.example.com', 'https://localhost/x', 'https://127.0.0.1', 'https://10.0.0.1/', 'https://[::1]/', 'https://intranet/', 'https://a.internal', 'https://user:pw@api.example.com', 'not a url'])('rejects %s', (u) => {
    expect(() => assertSafeUrl(u)).toThrow();
  });
  it('accepts public https', () => expect(assertSafeUrl('https://api.example.com/v1').hostname).toBe('api.example.com'));
  it('fills path templates with encoding', () => expect(fill('/orders/{id}/x', { id: 'a b/1' })).toBe('/orders/a%20b%2F1/x'));
  it('JSON-escapes body templates', () => expect(fill('{"r":"{reason}"}', { reason: 'say "no"' }, true)).toBe('{"r":"say \\"no\\""}'));
});

const ctxFor = (over: Partial<ConnectorContext> = {}): ConnectorContext => ({
  env: {} as any, businessId: 'b', connectionId: 'c' + Math.random(), marketplaceId: 'custom', method: 'api',
  settings: { baseUrl: 'https://api.mkt.example' }, credentials: { apiKey: 'KEY' }, config: {}, ...over
});
const res = (status: number, body: unknown = {}, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });

describe('connectors never simulate', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock); });
  afterEach(() => vi.unstubAllGlobals());

  it('without a configured spec: capabilities are minimal and operations are "unsupported" with zero network calls', async () => {
    const c = new ApiKeyConnector(ctxFor());
    expect([...c.capabilities].sort()).toEqual(['connect', 'receiveWebhooks', 'validateConnection']);
    expect(await c.validateConnection()).toMatchObject({ ok: false, unsupported: true });
    expect(await c.fetchOrders()).toMatchObject({ ok: false, unsupported: true });
    expect(await c.acceptOrder('1')).toMatchObject({ ok: false, unsupported: true });
    expect(await c.updateOrderStatus('1', 'ready')).toMatchObject({ ok: false, unsupported: true });
    expect(await c.syncMenu()).toMatchObject({ ok: false, unsupported: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('test passes only on a real 2xx, sending the API key in the documented header', async () => {
    const c = new ApiKeyConnector(ctxFor({ config: { endpoints: { test: { method: 'GET', path: '/v1/ping' } }, auth: { header: 'X-Api-Key', prefix: '' } } }));
    fetchMock.mockResolvedValueOnce(res(200, { ok: true }));
    expect(await c.validateConnection()).toMatchObject({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.mkt.example/v1/ping');
    expect(init.headers['X-Api-Key']).toBe('KEY');
  });
  it('401 fails the test and is flagged as an auth failure; 429 is retryable with Retry-After', async () => {
    const c = new ApiKeyConnector(ctxFor({ config: { endpoints: { test: { method: 'GET', path: '/p' }, orders: { method: 'GET', path: '/o' } } } }));
    fetchMock.mockImplementation(async () => res(401, { error: 'no' }));
    expect(await c.validateConnection())
.toMatchObject({ ok: false, authFailed: true });
    fetchMock.mockReset().mockResolvedValueOnce(res(429, {}, { 'retry-after': '120' }));
    expect(await c.fetchOrders()).toMatchObject({ ok: false, retryable: true, retryAfterSec: 120 });
    fetchMock.mockReset().mockResolvedValueOnce(res(503));
    expect(await c.fetchOrders()).toMatchObject({ ok: false, retryable: true });
    fetchMock.mockReset().mockRejectedValueOnce(new Error('boom'));
    expect(await c.fetchOrders()).toMatchObject({ ok: false, retryable: true });
  });
  it('does not follow redirects', async () => {
    const c = new ApiKeyConnector(ctxFor({ config: { endpoints: { test: { method: 'GET', path: '/p' } } } }));
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://evil.example' } }));
    const r = await c.validateConnection();
    expect(r.ok).toBe(false);
    expect(fetchMock.mock.calls[0][1].redirect).toBe('manual');
  });
  it('refuses unsafe base URLs before any request', async () => {
    const c = new ApiKeyConnector(ctxFor({ settings: { baseUrl: 'https://127.0.0.1' }, config: { endpoints: { test: { method: 'GET', path: '/p' } } } }));
    expect(await c.validateConnection()).toMatchObject({ ok: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('fetchOrders extracts the list, passes the since parameter, and status push uses the mapped external value', async () => {
    const c = new ApiKeyConnector(ctxFor({ config: { endpoints: { orders: { method: 'GET', path: '/orders' }, status: { method: 'POST', path: '/orders/{id}/status', bodyTemplate: '{"status":"{status}"}' } }, ordersSinceParam: 'since', mapping: { listPath: 'data' }, statusPush: { ready: 'READY_FOR_PICKUP' } } }));
    fetchMock.mockResolvedValueOnce(res(200, { data: [{ id: 1 }, { id: 2 }] }));
    const r = await c.fetchOrders('2026-01-01T00:00:00.000Z');
    expect(r.ok && r.data.orders.length).toBe(2);
    expect(fetchMock.mock.calls[0][0]).toContain('since=2026-01-01');
    fetchMock.mockResolvedValueOnce(res(200, {}));
    await c.updateOrderStatus('A/1', 'ready');
    expect(fetchMock.mock.calls[1][0]).toBe('https://api.mkt.example/orders/A%2F1/status');
    expect(fetchMock.mock.calls[1][1].body).toBe('{"status":"READY_FOR_PICKUP"}');
    expect(await c.updateOrderStatus('A/1', 'completed')).toMatchObject({ ok: false, unsupported: true }); // no mapping => not simulated
  });
});

describe('OAuth client credentials', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock); });
  afterEach(() => vi.unstubAllGlobals());
  const oc = (over: Partial<ConnectorContext> = {}) => new ClientCredentialsConnector(ctxFor({ method: 'client_credentials', credentials: { clientId: 'id', clientSecret: 'sec' }, settings: { baseUrl: 'https://api.mkt.example', tokenUrl: 'https://auth.mkt.example/token' }, ...over }));

  it('token acquisition success verifies credentials when no test endpoint exists', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { access_token: 'T1', expires_in: 3600 }));
    const r = await oc().validateConnection();
    expect(r).toMatchObject({ ok: true });
    expect(fetchMock.mock.calls[0][1].body).toContain('grant_type=client_credentials');
  });
  it('bad credentials are reported, not hidden', async () => {
    fetchMock.mockResolvedValueOnce(res(401, { error: 'invalid_client' }));
    expect(await oc().validateConnection()).toMatchObject({ ok: false, authFailed: true });
  });
  it('refreshes the token once when the API answers 401, then succeeds', async () => {
    const c = oc({ config: { endpoints: { orders: { method: 'GET', path: '/o' } } } });
    fetchMock.mockResolvedValueOnce(res(200, { access_token: 'OLD', expires_in: 3600 }))
      .mockResolvedValueOnce(res(401))
      .mockResolvedValueOnce(res(200, { access_token: 'NEW', expires_in: 3600 }))
      .mockResolvedValueOnce(res(200, []));
    const r = await c.fetchOrders();
    expect(r.ok).toBe(true);
    expect(fetchMock.mock.calls[3][1].headers.Authorization).toBe('Bearer NEW');
  });
  it('supports HTTP basic token auth when the spec says so', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { access_token: 'T', expires_in: 60 }));
    await oc({ config: { auth: { tokenAuth: 'basic' } } }).validateConnection();
    expect(fetchMock.mock.calls[0][1].headers.authorization).toBe('Basic ' + btoa('id:sec'));
    expect(fetchMock.mock.calls[0][1].body).not.toContain('client_secret');
  });
});

describe('sync engine helpers', () => {
  it('exponential backoff doubles and is capped at 6 hours', () => {
    expect(nextDelaySec(300, 0)).toBe(300);
    expect(nextDelaySec(300, 1)).toBe(600);
    expect(nextDelaySec(300, 3)).toBe(2400);
    expect(nextDelaySec(300, 20)).toBe(6 * 3600);
  });
  it('honours Retry-After when larger', () => expect(nextDelaySec(60, 0, 900)).toBe(900));
});

describe('misc', () => {
  it('scrubs secrets from log lines', () => {
    const s = scrub('failed: Authorization: Bearer abc.def.ghi api_key=SEKRET password: "hunter2" token":"zzz"');
    expect(s).not.toMatch(/abc\.def|SEKRET|hunter2|zzz/);
  });
  it('computes business-time day ranges (Riyadh = UTC+3)', () => {
    const now = new Date('2026-03-10T22:30:00Z'); // 01:30 on the 11th in Riyadh
    expect(startOfLocalDay(now, 'Asia/Riyadh').toISOString()).toBe('2026-03-10T21:00:00.000Z');
    const r = resolveRange('today', 'Asia/Riyadh', null, null, now);
    expect(r.from).toBe('2026-03-10T21:00:00.000Z'); expect(r.to).toBe('2026-03-11T21:00:00.000Z'); expect(r.offsetMinutes).toBe(180);
    expect(resolveRange('7d', 'Asia/Riyadh', null, null, now).from).toBe('2026-03-04T21:00:00.000Z');
    expect(resolveRange('custom', 'Asia/Riyadh', '2026-01-01', '2026-01-02', now)).toMatchObject({ from: '2025-12-31T21:00:00.000Z', to: '2026-01-02T21:00:00.000Z' });
    expect(resolveRange('bogus', 'Asia/Riyadh', null, null, now).key).toBe('today');
  });
  it('resolves branches by external id, single-branch fallback, otherwise null', () => {
    const two = [{ branch_id: 'b1', external_branch_id: 'X' }, { branch_id: 'b2', external_branch_id: 'Y' }];
    expect(resolveBranch(two, 'Y')).toBe('b2');
    expect(resolveBranch(two, 'Z')).toBeNull();
    expect(resolveBranch(two, undefined)).toBeNull();
    expect(resolveBranch([{ branch_id: 'b1', external_branch_id: null }], undefined)).toBe('b1');
  });
  it('normalises Saudi phone numbers for dedupe', () => {
    expect(phoneKey('0555 123 456')).toBe('966555123456');
    expect(phoneKey('+966555123456')).toBe('966555123456');
    expect(phoneKey(undefined)).toBe('');
  });
  it('splitFields separates secrets from settings and validates required/url', () => {
    const ok = splitFields('hungerstation', 'api', { baseUrl: 'https://api.example.com', apiKey: 'k', merchantId: 'm' });
    expect(ok.secrets).toEqual({ apiKey: 'k' }); expect(ok.settings).toEqual({ baseUrl: 'https://api.example.com', merchantId: 'm' }); expect(ok.errors).toEqual({});
    const bad = splitFields('hungerstation', 'api', { baseUrl: 'http://x.com' });
    expect(Object.keys(bad.errors).sort()).toEqual(['apiKey', 'baseUrl']);
    expect(() => splitFields('mrsool', 'client_credentials', {})).toThrow(/not supported/);
  });
  it('state machine never leaves terminal states and permissions are role-scoped', () => {
    expect(TRANSITIONS.completed).toEqual([]); expect(TRANSITIONS.cancelled).toEqual([]);
    expect(can('staff', 'marketplaces.manage')).toBe(false); expect(can('owner', 'marketplaces.manage')).toBe(true);
    expect(can('driver', 'orders.view')).toBe(false); expect(can('manager', 'delivery.manage')).toBe(true); expect(can('manager', 'analytics.financial')).toBe(false);
  });
});
