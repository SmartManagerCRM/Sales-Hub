import type { Ctx } from '../env';

export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string, public details?: unknown) {
    super(message ?? code);
  }
}
export const bad = (code: string, msg?: string, details?: unknown) => new HttpError(400, code, msg, details);
export const notFound = (what = 'not_found') => new HttpError(404, what);
export const forbidden = (code = 'forbidden') => new HttpError(403, code);
export const unauthorized = (code = 'unauthorized') => new HttpError(401, code);

export const json = (data: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });

export async function readJson<T = any>(ctx: Ctx, maxBytes = 256_000): Promise<T> {
  const text = await ctx.req.text();
  if (text.length > maxBytes) throw new HttpError(413, 'payload_too_large');
  if (!text) return {} as T;
  try { return JSON.parse(text) as T; } catch { throw bad('invalid_json'); }
}

// ── tiny validation helpers (no dependency) ──
type Rule = { required?: boolean; max?: number; min?: number; pattern?: RegExp; enum?: readonly string[]; type?: 'string' | 'number' | 'boolean' | 'email' };
export function validate<T extends Record<string, Rule>>(body: any, schema: T): { [K in keyof T]: any } {
  const out: any = {};
  const errors: Record<string, string> = {};
  for (const [k, r] of Object.entries(schema)) {
    let v = body?.[k];
    const empty = v === undefined || v === null || v === '';
    if (empty) { if (r.required) errors[k] = 'required'; out[k] = undefined; continue; }
    if (r.type === 'number') { v = Number(v); if (!Number.isFinite(v)) { errors[k] = 'invalid'; continue; } if (r.min !== undefined && v < r.min) errors[k] = 'too_small'; if (r.max !== undefined && v > r.max) errors[k] = 'too_large'; }
    else if (r.type === 'boolean') { v = v === true || v === 'true' || v === 1; }
    else {
      v = String(v).trim();
      if (r.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) errors[k] = 'invalid_email';
      if (r.max && v.length > r.max) errors[k] = 'too_long';
      if (r.min && v.length < r.min) errors[k] = 'too_short';
      if (r.pattern && !r.pattern.test(v)) errors[k] = 'invalid';
      if (r.enum && !r.enum.includes(v)) errors[k] = 'invalid';
    }
    out[k] = v;
  }
  if (Object.keys(errors).length) throw new HttpError(422, 'validation_failed', 'Validation failed', errors);
  return out;
}

export const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'geolocation=(), camera=(), microphone=()',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  // API responses are JSON/CSV only: nothing should ever be rendered or framed.
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'"
};
