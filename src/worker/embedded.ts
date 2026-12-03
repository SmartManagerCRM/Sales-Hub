// Serves the SPA from assets embedded in the bundle (see scripts/embed-assets.mjs). Only used when no ASSETS binding exists.
import { FILES, SHELL_HEADERS } from './embedded-assets';

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export function serveEmbedded(req: Request): Response {
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  const path = new URL(req.url).pathname;
  let f = FILES[path];
  const isAsset = !!f;
  if (!f) {
    if (/\.[a-z0-9]+$/i.test(path)) return new Response('Not found', { status: 404 }); // missing file, not an SPA route
    f = FILES['/index.html']; // SPA fallback
  }
  const h = new Headers(SHELL_HEADERS);
  h.set('content-type', f.t);
  h.set('cache-control', path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : isAsset && path !== '/sw.js' ? 'public, max-age=3600' : 'no-cache');
  return new Response(req.method === 'HEAD' ? null : bytes(f.d), { headers: h });
}
