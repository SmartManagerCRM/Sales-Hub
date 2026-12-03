export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: Record<string, string>) { super(message); }
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-requested-with': 'smh' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'offline', 'Network unavailable');
  }
  const text = await res.text();
  let data: any = undefined;
  try { data = text ? JSON.parse(text) : undefined; } catch { /* not json */ }
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/auth/')) window.dispatchEvent(new Event('smh:unauthorized'));
    throw new ApiError(res.status, data?.error ?? 'error', data?.message ?? res.statusText, data?.details);
  }
  return data as T;
}
export const GET = <T = any>(p: string) => api<T>('GET', p);
export const POST = <T = any>(p: string, b: unknown = {}) => api<T>('POST', p, b);
export const PATCH = <T = any>(p: string, b: unknown = {}) => api<T>('PATCH', p, b);
export const DEL = <T = any>(p: string) => api<T>('DELETE', p);
