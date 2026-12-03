import type { OpResult } from './types';

/** SSRF guard for merchant-supplied URLs: https only, no IP literals, no local/internal names. */
export function assertSafeUrl(raw: string, label = 'URL'): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error(`${label} is not a valid URL`); }
  if (u.protocol !== 'https:') throw new Error(`${label} must use https`);
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.localhost') || !h.includes('.')) throw new Error(`${label} host is not allowed`);
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(':') || h.startsWith('[')) throw new Error(`${label} must use a domain name, not an IP address`);
  if (u.username || u.password) throw new Error(`${label} must not embed credentials`);
  return u;
}

export const joinUrl = (base: string, path: string) => base.replace(/\/+$/, '') + '/' + path.replace(/^\/+/, '');

const MAX_BYTES = 1_000_000;

export async function httpCall(url: string, init: RequestInit & { timeoutMs?: number }): Promise<OpResult<{ status: number; body: unknown; text: string }>> {
  try {
    const res = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(init.timeoutMs ?? 10_000) });
    const text = (await res.text()).slice(0, MAX_BYTES);
    let body: unknown = undefined;
    try { body = text ? JSON.parse(text) : undefined; } catch { /* non-JSON */ }
    if (res.status >= 300 && res.status < 400) return { ok: false, error: `Unexpected redirect (${res.status}); redirects are not followed`, status: res.status };
    if (res.ok) return { ok: true, data: { status: res.status, body, text } };
    const ra = Number(res.headers.get('retry-after'));
    return {
      ok: false, status: res.status, error: `HTTP ${res.status}${text ? `: ${text.replace(/\s+/g, ' ').slice(0, 160)}` : ''}`,
      authFailed: res.status === 401 || res.status === 403,
      retryable: res.status === 429 || res.status >= 500,
      retryAfterSec: res.status === 429 ? (Number.isFinite(ra) && ra > 0 ? Math.min(ra, 3600) : 60) : undefined
    };
  } catch (e) {
    const msg = (e as Error)?.name === 'TimeoutError' ? 'Request timed out' : `Network error: ${(e as Error)?.message ?? 'unknown'}`;
    return { ok: false, error: msg, retryable: true };
  }
}

export const jsonEscape = (s: string) => JSON.stringify(s).slice(1, -1);
export function fill(tpl: string, vars: Record<string, string>, escape = false) {
  return tpl.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? (escape ? jsonEscape(vars[k]) : encodeURIComponent(vars[k])) : `{${k}}`));
}
