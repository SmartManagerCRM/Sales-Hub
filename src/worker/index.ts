import type { Ctx, Env } from './env';
import { HttpError, SECURITY_HEADERS, json } from './lib/http';
import { loadSession } from './lib/session';
import { dispatch, match } from './router';
import { integrationLog } from './lib/log';
import './routes';
import { serveEmbedded } from './embedded';
import { runScheduled } from './integrations/core/synchronization-engine';

const CSRF_EXEMPT = [/^\/api\/webhooks\//, /^\/api\/auth\/google\/callback$/];

export default {
  async fetch(req: Request, env: Env, execCtx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) {
      // Static assets are normally served without reaching here (run_worker_first only matches /api/*).
      return env.ASSETS ? env.ASSETS.fetch(req) : serveEmbedded(req);
    }
    const ctx: Ctx = { env, req, url, params: {}, waitUntil: (p) => execCtx.waitUntil(p.catch(() => undefined)) };
    let res: Response;
    try {
      // CSRF: state-changing requests must be same-origin and carry the custom header (cannot be forged cross-site).
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !CSRF_EXEMPT.some((r) => r.test(url.pathname))) {
        const origin = req.headers.get('origin');
        if (origin && origin !== url.origin) throw new HttpError(403, 'csrf_origin');
        if (req.headers.get('x-requested-with') !== 'smh') throw new HttpError(403, 'csrf_header');
      }
      const m = match(req.method, url.pathname);
      if (!m.route) throw new HttpError(m.pathMatched ? 405 : 404, m.pathMatched ? 'method_not_allowed' : 'not_found');
      ctx.params = m.params;
      await loadSession(ctx);
      res = await dispatch(ctx, m.route);
    } catch (e) {
      if (e instanceof HttpError) {
        res = json({ error: e.code, message: e.message, details: e.details }, e.status);
      } else {
        console.error('unhandled', (e as Error)?.message);
        execCtx.waitUntil(integrationLog(env, ctx.businessId ?? null, null, 'error', 'unhandled', `${req.method} ${url.pathname}: ${(e as Error)?.message}`).catch(() => undefined));
        res = json({ error: 'internal_error', message: 'Unexpected error' }, 500);
      }
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
    return out;
  },

  async scheduled(_ev: ScheduledController, env: Env, execCtx: ExecutionContext) {
    execCtx.waitUntil(runScheduled(env));
  }
} satisfies ExportedHandler<Env>;
