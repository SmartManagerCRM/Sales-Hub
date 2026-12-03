import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, GET } from './api';

export interface Query<T> { data: T | undefined; error: ApiError | undefined; loading: boolean; reload: () => void; setData: (d: T) => void; stale: boolean }

/** Minimal data hook: loading / error / reload, ignores out-of-order responses, optional polling. */
export function useQuery<T = any>(path: string | null, opts: { poll?: number } = {}): Query<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<ApiError>();
  const [loading, setLoading] = useState(!!path);
  const [stale, setStale] = useState(false);
  const seq = useRef(0);
  const load = useCallback((silent = false) => {
    if (!path) return;
    const id = ++seq.current;
    if (!silent) setLoading(true);
    GET<T>(path).then((d) => { if (id === seq.current) { setData(d); setError(undefined); setStale(false); } })
      .catch((e: ApiError) => { if (id === seq.current) { setError(e); if (e.code === 'offline') setStale(true); } })
      .finally(() => { if (id === seq.current) setLoading(false); });
  }, [path]);
  useEffect(() => { setData(undefined); load(); }, [load]);
  useEffect(() => {
    if (!opts.poll || !path) return;
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(true); }, opts.poll);
    return () => clearInterval(t);
  }, [opts.poll, path, load]);
  return { data, error, loading, reload: () => load(), setData, stale };
}

export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

export function useOnline() {
  const [on, setOn] = useState(navigator.onLine);
  useEffect(() => {
    const a = () => setOn(true), b = () => setOn(false);
    window.addEventListener('online', a); window.addEventListener('offline', b);
    return () => { window.removeEventListener('online', a); window.removeEventListener('offline', b); };
  }, []);
  return on;
}
