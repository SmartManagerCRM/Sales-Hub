import type { Env } from '../env';

export async function all<T = any>(env: Env, sql: string, ...binds: unknown[]): Promise<T[]> {
  const r = await env.DB.prepare(sql).bind(...binds).all<T>();
  return r.results ?? [];
}
export async function first<T = any>(env: Env, sql: string, ...binds: unknown[]): Promise<T | null> {
  return (await env.DB.prepare(sql).bind(...binds).first<T>()) ?? null;
}
export async function run(env: Env, sql: string, ...binds: unknown[]) {
  return env.DB.prepare(sql).bind(...binds).run();
}
export const stmt = (env: Env, sql: string, ...binds: unknown[]) => env.DB.prepare(sql).bind(...binds);
export const batch = (env: Env, stmts: D1PreparedStatement[]) => env.DB.batch(stmts);

export const placeholders = (n: number) => Array(n).fill('?').join(',');

/** Build `col IN (...)` for branch-scoped users. Returns ['', []] when unrestricted. */
export function branchClause(branchIds: string[] | null | undefined, col = 'branch_id'): [string, string[]] {
  if (!branchIds) return ['', []];
  if (branchIds.length === 0) return [` AND 1=0`, []];
  return [` AND ${col} IN (${placeholders(branchIds.length)})`, branchIds];
}
