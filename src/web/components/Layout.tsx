import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Avatar, Button, Notice, cx } from './ui';
import { Icon, Logo } from './Icon';
import { useI18n, LOCALES, type Key } from '../i18n';
import { useAuth } from '../lib/auth';
import { useOnline, useQuery } from '../lib/hooks';
import { GET, PATCH, POST } from '../lib/api';
import { enableBrowserNotifications, showLocalNotification, useInstall } from '../lib/pwa';

interface NavItem { to: string; icon: string; label: Key; perm?: string; end?: boolean; mobile?: boolean }
export const NAV: NavItem[] = [
  { to: '/', icon: 'grid', label: 'nav.overview', perm: 'analytics.view', end: true, mobile: true },
  { to: '/orders', icon: 'receipt', label: 'nav.orders', perm: 'orders.view', mobile: true },
  { to: '/marketplaces', icon: 'plug', label: 'nav.marketplaces', perm: 'marketplaces.view' },
  { to: '/branches', icon: 'pin', label: 'nav.branches', perm: 'branches.view' },
  { to: '/products', icon: 'box', label: 'nav.products', perm: 'products.view' },
  { to: '/delivery', icon: 'truck', label: 'nav.delivery', perm: 'delivery.view', mobile: true },
  { to: '/drivers', icon: 'user', label: 'nav.drivers', perm: 'delivery.view' },
  { to: '/suppliers', icon: 'building', label: 'nav.suppliers', perm: 'delivery.view' },
  { to: '/customers', icon: 'users', label: 'nav.customers', perm: 'customers.view' },
  { to: '/analytics', icon: 'chart', label: 'nav.analytics', perm: 'analytics.view' },
  { to: '/notifications', icon: 'bell', label: 'nav.notifications', mobile: true },
  { to: '/settings', icon: 'cog', label: 'nav.settings' },
  { to: '/license', icon: 'key', label: 'nav.license', perm: 'license.view' }
];

function useNotifications() {
  const { can, me } = useAuth();
  const [unread, setUnread] = useState(0);
  const last = useRef<string | null>(null);
  const { tx } = useI18n();
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      try {
        const s = await GET<{ unread: number; latest: { id: string; kind: string; params: Record<string, string>; link: string } | null }>('/api/notifications/summary');
        if (!alive) return;
        setUnread(s.unread);
        if (s.latest && last.current && s.latest.id !== last.current && s.unread > 0)
          showLocalNotification(tx(`notif.${s.latest.kind}.title`), tx(`notif.${s.latest.kind}.body`, s.latest.params), s.latest.link ?? '/notifications');
        last.current = s.latest?.id ?? last.current ?? '';
      } catch { /* ignore */ }
    };
    tick();
    const t = setInterval(tick, 30_000);
    const v = () => document.visibilityState === 'visible' && tick();
    document.addEventListener('visibilitychange', v);
    window.addEventListener('smh:notifications-changed', tick);
    return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', v); window.removeEventListener('smh:notifications-changed', tick); };
  }, [me?.business?.id]); // eslint-disable-line
  return unread;
}

function Menu({ button, children, align = 'end' }: { button: ReactNode; children: (close: () => void) => ReactNode; align?: 'start' | 'end' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <div onClick={() => setOpen((o) => !o)}>{button}</div>
      {open && <div className={cx('anim-pop absolute top-full z-40 mt-2 min-w-56 rounded-2xl border border-line bg-white p-1.5 shadow-xl', align === 'end' ? 'end-0' : 'start-0')}>{children(() => setOpen(false))}</div>}
    </div>
  );
}
const MenuItem = ({ icon, children, onClick, danger }: { icon?: string; children: ReactNode; onClick: () => void; danger?: boolean }) => (
  <button onClick={onClick} className={cx('flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-start text-sm hover:bg-soft', danger && 'text-st-cancel')}>{icon && <Icon name={icon} className="size-4" />}{children}</button>
);

export function Layout() {
  const { me, can, logout, refresh } = useAuth();
  const { t, tx, locale, setLocale } = useI18n();
  const online = useOnline();
  const nav = useNavigate();
  const loc = useLocation();
  const unread = useNotifications();
  const install = useInstall();
  const items = NAV.filter((n) => !n.perm || can(n.perm));
  const businesses = useQuery<{ businesses: { id: string; name: string; role: string }[]; current: string }>('/api/account/businesses');
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [loc.pathname]);

  const switchLang = (l: typeof locale) => { setLocale(l); PATCH('/api/account/profile', { locale: l }).catch(() => undefined); };
  const license = me?.license;
  const unlicensed = me?.business && license?.status !== 'active';

  const link = (n: NavItem, compact = false) => (
    <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => cx('group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors', compact && 'min-w-0 flex-1 flex-col gap-1 px-1 py-1.5 text-[11px]',
      isActive ? (compact ? 'text-brand' : 'bg-white/12 text-white') : compact ? 'text-muted' : 'text-white/70 hover:bg-white/8 hover:text-white')}>
      <span className="relative"><Icon name={n.icon} className={compact ? 'size-6' : 'size-5'} />{n.to === '/notifications' && unread > 0 && <span className="absolute -end-1.5 -top-1.5 grid min-w-4 place-items-center rounded-full bg-st-cancel px-1 text-[10px] font-bold text-white">{unread > 99 ? '99+' : unread}</span>}</span>
      <span className={compact ? 'block w-full truncate text-center' : ''}>{t(compact && n.to === '/delivery' ? 'nav.deliveryShort' : n.label)}</span>
    </NavLink>
  );

  return (
    <div className="flex min-h-dvh">
      {/* Sidebar */}
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col bg-forest p-4 text-white lg:flex">
        <div className="mb-6 flex items-center gap-3 px-2 pt-1"><Logo /><div className="leading-tight"><div className="text-[15px] font-semibold">SmartManager</div><div className="text-xs text-white/60">Marketplace Hub</div></div></div>
        <nav className="scroll-thin flex-1 space-y-0.5 overflow-y-auto" aria-label="Main">{items.map((n) => link(n))}</nav>
        <div className="mt-3 rounded-2xl bg-white/8 p-3 text-xs text-white/70">
          <div className="mb-1 flex items-center gap-1.5 font-medium text-white"><Icon name="shield" className="size-3.5" />{t('license.title')}</div>
          {license ? <>{t('license.permanent')} · {t('license.keyEnds', { hint: license.key_hint })}</> : t('license.none')}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col overflow-x-clip">
        {/* Topbar */}
        <header className="sticky top-0 z-30 flex min-w-0 items-center gap-1.5 border-b border-line bg-white/90 px-3 py-2.5 backdrop-blur safe-t sm:gap-3 sm:px-6">
          <div className="hidden items-center gap-2 sm:flex lg:hidden"><Logo className="size-8" /></div>
          <Menu align="start" button={
            <button className="flex max-w-[48vw] items-center gap-2 rounded-xl border border-line px-2.5 py-2 text-sm hover:bg-soft sm:max-w-xs sm:px-3" aria-label={t('topbar.business')}>
              <Icon name="store" className="size-4 shrink-0 text-brand" /><span className="truncate font-medium">{me?.business?.name}</span><Icon name="chevdown" className="size-4 shrink-0 text-muted" />
            </button>}>
            {(close) => (<>
              <div className="px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{t('topbar.business')}</div>
              {(businesses.data?.businesses ?? []).map((b) => (
                <MenuItem key={b.id} icon={b.id === businesses.data?.current ? 'check' : 'store'} onClick={async () => { close(); if (b.id !== businesses.data?.current) { await POST('/api/account/switch-business', { businessId: b.id }); await refresh(); nav('/'); location.reload(); } }}>{b.name}</MenuItem>
              ))}
            </>)}
          </Menu>
          <div className="min-w-0 flex-1" />
          {can('orders.update') && !unlicensed && (
            <div className="hidden sm:block"><Menu button={<Button size="sm" icon="plus">{t('topbar.quick')}</Button>}>
              {(close) => (<>
                <MenuItem icon="receipt" onClick={() => { close(); nav('/orders?new=1'); }}>{t('quick.manualOrder')}</MenuItem>
                {can('marketplaces.manage') && <MenuItem icon="plug" onClick={() => { close(); nav('/marketplaces?wizard=1'); }}>{t('quick.addMarketplace')}</MenuItem>}
                {can('delivery.manage') && <MenuItem icon="user" onClick={() => { close(); nav('/drivers?new=1'); }}>{t('quick.addDriver')}</MenuItem>}
              </>)}
            </Menu></div>
          )}
          {install.canPrompt && <div className="hidden md:block"><Button size="sm" variant="soft" icon="download" onClick={install.prompt}>{t('pwa.install')}</Button></div>}
          <Menu button={<button className="hidden size-10 place-items-center rounded-xl text-muted hover:bg-soft sm:grid" aria-label={t('topbar.language')}><Icon name="globe" /></button>}>
            {(close) => LOCALES.map((l) => <MenuItem key={l.code} icon={l.code === locale ? 'check' : undefined} onClick={() => { if (l.available) { switchLang(l.code); close(); } }}><span className={cx(!l.available && 'opacity-50')}>{l.label}{!l.available && ` · ${t('common.soon')}`}</span></MenuItem>)}
          </Menu>
          <button className="relative grid size-10 place-items-center rounded-xl text-muted hover:bg-soft" onClick={() => nav('/notifications')} aria-label={t('nav.notifications')}>
            <Icon name="bell" />{unread > 0 && <span className="absolute end-1.5 top-1.5 grid min-w-4 place-items-center rounded-full bg-st-cancel px-1 text-[10px] font-bold text-white">{unread > 99 ? '99+' : unread}</span>}
          </button>
          <Menu button={<button className="flex items-center gap-2 rounded-xl p-1 hover:bg-soft" aria-label={t('topbar.account')}><Avatar name={me?.user?.name ?? '?'} /></button>}>
            {(close) => (<>
              <div className="border-b border-line px-3 pb-2 pt-1.5"><div className="truncate text-sm font-semibold">{me?.user?.name}</div><div className="truncate text-xs text-muted">{me?.user?.email}</div><div className="mt-1 text-xs text-brand">{me?.role ? tx(`role.${me.role}`) : ''}</div></div>
              <MenuItem icon="cog" onClick={() => { close(); nav('/settings'); }}>{t('nav.settings')}</MenuItem>
              {can('orders.update') && !unlicensed && <div className="sm:hidden"><MenuItem icon="receipt" onClick={() => { close(); nav('/orders?new=1'); }}>{t('quick.manualOrder')}</MenuItem>{can('marketplaces.manage') && <MenuItem icon="plug" onClick={() => { close(); nav('/marketplaces?wizard=1'); }}>{t('quick.addMarketplace')}</MenuItem>}{can('delivery.manage') && <MenuItem icon="user" onClick={() => { close(); nav('/drivers?new=1'); }}>{t('quick.addDriver')}</MenuItem>}</div>}
              <div className="sm:hidden">{LOCALES.filter((l) => l.available).map((l) => <MenuItem key={l.code} icon="globe" onClick={() => { switchLang(l.code); close(); }}>{l.label}{l.code === locale ? ' ✓' : ''}</MenuItem>)}</div>
              {me?.user?.isPlatformAdmin && <MenuItem icon="shield" onClick={() => { close(); nav('/admin'); }}>{t('ad.openAdmin')}</MenuItem>}
              <MenuItem icon="logout" danger onClick={() => { close(); logout().then(() => nav('/login')); }}>{t('auth.logout')}</MenuItem>
            </>)}
          </Menu>
        </header>

        {!online && <div className="flex items-center gap-2 bg-amber-50 px-4 py-2 text-sm text-amber-900" role="status"><Icon name="wifioff" className="size-4" />{t('offline.banner')}</div>}
        {me?.user && !me.user.emailVerified && <VerifyBanner />}

        <main className="mx-auto w-full max-w-7xl flex-1 px-3 pb-28 pt-5 sm:px-6 lg:pb-10">
          {unlicensed && !['/license', '/settings'].includes(loc.pathname) ? <LicenseGate /> : <Outlet />}
        </main>

        {/* Mobile bottom nav */}
        <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 backdrop-blur safe-b lg:hidden" aria-label="Main">
          <div className="grid grid-cols-5">
            {items.filter((n) => n.mobile).slice(0, 4).map((n) => link(n, true))}
            <button onClick={() => setMore(true)} className="flex flex-col items-center gap-1 px-1 py-1.5 text-[11px] text-muted"><Icon name="menu" className="size-6" />{t('nav.more')}</button>
          </div>
        </nav>
        {more && (
          <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true">
            <div className="absolute inset-0 bg-forest/40 anim-fade" onClick={() => setMore(false)} />
            <div className="anim-pop absolute inset-x-0 bottom-0 rounded-t-3xl bg-white p-4 safe-b">
              <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">{t('nav.more')}</h2><button onClick={() => setMore(false)} className="rounded-lg p-1.5 hover:bg-black/5" aria-label={t('common.close')}><Icon name="x" /></button></div>
              <div className="grid grid-cols-3 gap-2">
                {items.map((n) => <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => cx('flex flex-col items-center gap-1.5 rounded-2xl p-3 text-center text-xs font-medium', isActive ? 'bg-mint text-brand' : 'bg-soft text-ink')}><Icon name={n.icon} className="size-6" />{t(n.label)}</NavLink>)}
              </div>
              {install.canPrompt && <Button className="mt-3 w-full" variant="soft" icon="download" onClick={install.prompt}>{t('pwa.install')}</Button>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function VerifyBanner() {
  const { t } = useI18n(); const [sent, setSent] = useState(false); const [link, setLink] = useState<string>();
  return (
    <div className="flex flex-wrap items-center gap-2 bg-blue-50 px-4 py-2 text-sm text-blue-900">
      <Icon name="info" className="size-4" /><span className="flex-1">{t('auth.verifyBanner')}</span>
      {link && <a className="underline" href={link}>{t('auth.devLink')}</a>}
      <button className="font-medium underline disabled:opacity-50" disabled={sent} onClick={async () => { const r = await POST('/api/auth/resend-verification').catch(() => null); setSent(true); setLink(r?.verification?.devLink); }}>{sent ? t('auth.sent') : t('auth.resend')}</button>
    </div>
  );
}

function LicenseGate() {
  const { t } = useI18n(); const nav = useNavigate(); const { me } = useAuth();
  return (
    <div className="mx-auto max-w-lg py-10">
      <Notice tone="warn" title={t(me?.license?.status === 'revoked' ? 'license.revokedTitle' : 'license.requiredTitle')}>{t(me?.license?.status === 'revoked' ? 'license.revokedText' : 'license.requiredText')}</Notice>
      {me?.role === 'owner' && <Button className="mt-4" icon="key" onClick={() => nav('/license')}>{t('license.activateNow')}</Button>}
    </div>
  );
}
