import type { Env } from '../env';
import { HttpError } from './http';
import { run, first } from './db';

/** Fixed-window limiter in D1. Used only on auth and webhook endpoints to keep writes low. */
export async function rateLimit(env: Env, key: string, limit: number, windowSec: number) {
  const now = Math.floor(Date.now() / 1000);
  const row = await first<{ count: number; window_start: number }>(env, 'SELECT count, window_start FROM rate_limits WHERE key=?', key);
  if (!row || now - row.window_start >= windowSec) {
    await run(env, 'INSERT INTO rate_limits(key,count,window_start) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET count=1, window_start=excluded.window_start', key, 1, now);
    return;
  }
  if (row.count >= limit) throw new HttpError(429, 'rate_limited', 'Too many requests', { retryAfter: windowSec - (now - row.window_start) });
  await run(env, 'UPDATE rate_limits SET count=count+1 WHERE key=?', key);
}
