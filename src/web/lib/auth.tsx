import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { GET, POST } from './api';
import { useI18n } from '../i18n';

export interface Me {
  user: { id: string; email: string; name: string; locale: string; isPlatformAdmin: boolean; emailVerified: boolean } | null;
  business: { id: string; name: string; category: string; country: string; city: string; phone: string; email: string; cr_number?: string; vat_number?: string; address: string; timezone: string; currency: string } | null;
  license: { status: string; key_hint: string; max_branches: number; max_users: number; max_devices: number; activated_at: string } | null;
  role: 'owner' | 'manager' | 'staff' | 'driver' | null;
  permissions: string[];
  driver: { id: string; name: string } | null;
}
interface AuthCtx { me: Me | null; loading: boolean; refresh: () => Promise<void>; logout: () => Promise<void>; can: (p: string) => boolean }
const Ctx = createContext<AuthCtx>(null as any);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const { locale, setLocale } = useI18n();
  const refresh = useCallback(async () => {
    try { setMe(await GET<Me>('/api/auth/me')); } catch { /* offline: keep previous */ }
    setLoading(false);
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => { const h = () => setMe((m) => (m ? { ...m, user: null } : m)); window.addEventListener('smh:unauthorized', h); return () => window.removeEventListener('smh:unauthorized', h); }, []);
  useEffect(() => { if (me?.user && me.user.locale !== locale && ['en', 'ar'].includes(me.user.locale) && !localStorage.getItem('smh.locale')) setLocale(me.user.locale as any); }, [me?.user?.id]); // eslint-disable-line
  const logout = useCallback(async () => {
    await POST('/api/auth/logout').catch(() => undefined);
    navigator.serviceWorker?.controller?.postMessage({ type: 'clear-api-cache' }); // never leave one user's cached data for the next
    setMe({ user: null, business: null, license: null, role: null, permissions: [], driver: null });
  }, []);
  const can = useCallback((p: string) => !!me?.permissions.includes(p), [me]);
  return <Ctx.Provider value={{ me, loading, refresh, logout, can }}>{children}</Ctx.Provider>;
}
export const useAuth = () => useContext(Ctx);
