import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { en, type Key } from './en';
import { ar } from './ar';
import { fr } from './fr';

export type Locale = 'en' | 'ar' | 'fr';
/** Adding a language = add `xx.ts` here and flip `available`. Components never contain hard-coded labels. */
export const LOCALES: { code: Locale; label: string; dir: 'ltr' | 'rtl'; available: boolean; intl: string }[] = [
  { code: 'en', label: 'English', dir: 'ltr', available: true, intl: 'en-US' },
  { code: 'ar', label: 'العربية', dir: 'rtl', available: true, intl: 'ar-SA-u-nu-latn' },
  { code: 'fr', label: 'Français', dir: 'ltr', available: false, intl: 'fr-FR' }
];
const DICTS: Record<Locale, Partial<Record<Key, string>>> = { en, ar, fr };

interface I18n { locale: Locale; dir: 'ltr' | 'rtl'; intl: string; setLocale: (l: Locale) => void; t: (k: Key, v?: Record<string, string | number>) => string; tx: (k: string, v?: Record<string, string | number>) => string }
const Ctx = createContext<I18n>(null as any);

const interpolate = (s: string, v?: Record<string, string | number>) => (v ? s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? '')) : s);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLoc] = useState<Locale>(() => {
    const saved = localStorage.getItem('smh.locale') as Locale | null;
    if (saved && LOCALES.find((l) => l.code === saved && l.available)) return saved;
    return navigator.language?.toLowerCase().startsWith('ar') ? 'ar' : 'en';
  });
  const meta = LOCALES.find((l) => l.code === locale)!;
  useEffect(() => { document.documentElement.lang = locale; document.documentElement.dir = meta.dir; }, [locale, meta.dir]);
  const setLocale = useCallback((l: Locale) => { localStorage.setItem('smh.locale', l); setLoc(l); }, []);
  const value = useMemo<I18n>(() => {
    const dict = DICTS[locale];
    const tx = (k: string, v?: Record<string, string | number>) => interpolate((dict as any)[k] ?? (en as any)[k] ?? k, v);
    return { locale, dir: meta.dir, intl: meta.intl, setLocale, t: tx as I18n['t'], tx };
  }, [locale, meta, setLocale]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useI18n = () => useContext(Ctx);
export type { Key };
