import type { Ctx } from './env';
import { can, type Permission } from '../shared/constants';
import { HttpError, forbidden, json, unauthorized } from './lib/http';

export type Guard = 'public' | 'user' | 'business' | 'platform';
export interface RouteOpts { guard?: Guard; perm?: Permission; license?: boolean }
type Handler = (ctx: Ctx) => Promise<Response | unknown> | Response | unknown;
interface Route { method: string; re: RegExp; keys: string[]; handler: Handler; opts: RouteOpts }

const routes: Route[] = [];

export function route(method: string, path: string, handler: Handler, opts: RouteOpts = {}) {
  const keys: string[] = [];
  const re = new RegExp('^' + path.replace(/:([a-zA-Z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ method, re, keys, handler, opts: { guard: 'business', license: true, ...opts } });
}
export const get = (p: string, h: Handler, o?: RouteOpts) => route('GET', p, h, o);
export const post = (p: string, h: Handler, o?: RouteOpts) => route('POST', p, h, o);
export const patch = (p: string, h: Handler, o?: RouteOpts) => route('PATCH', p, h, o);
export const del = (p: string, h: Handler, o?: RouteOpts) => route('DELETE', p, h, o);

export function match(method: string, pathname: string) {
  let pathMatched = false;
  for (const r of routes) {
    const m = r.re.exec(pathname);
    if (!m) continue;
    pathMatched = true;
    if (r.method !== method) continue;
    const params: Record<string, string> = {};
    r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
    return { route: r, params, pathMatched };
  }
  return { route: null, params: {}, pathMatched };
}

export async function dispatch(ctx: Ctx, r: Route): Promise<Response> {
  const { guard, perm, license } = r.opts;
  if (guard !== 'public') {
    if (!ctx.user) throw unauthorized();
    if (guard === 'platform' && !ctx.user.isPlatformAdmin) throw forbidden();
    if (guard === 'business') {
      if (!ctx.businessId || !ctx.role) throw new HttpError(409, 'no_business', 'Complete business registration first');
      if (license && !(ctx as any).licenseActive) throw new HttpError(402, 'license_required', 'An active license is required');
      if (perm && !can(ctx.role, perm)) throw forbidden();
    }
  }
  const out = await r.handler(ctx);
  return out instanceof Response ? out : json(out ?? { ok: true });
}
