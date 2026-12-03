import { useState } from 'react';
import { Badge, Button, Card, Empty, ErrorState, Loading, Notice, Tabs, useErrorText, useToast } from '../components/ui';
import { Icon, Logo } from '../components/Icon';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import { useQuery } from '../lib/hooks';
import { PATCH, POST } from '../lib/api';
import { dateTime, money } from '../lib/format';

const NEXT: Record<string, { action: string; label: string }[]> = {
  assigned: [{ action: 'accept', label: 'da.accept' }, { action: 'decline', label: 'da.decline' }],
  accepted: [{ action: 'pickup', label: 'da.pickup' }],
  picked_up: [{ action: 'out', label: 'da.out' }],
  out_for_delivery: [{ action: 'deliver', label: 'da.deliver' }]
};

/** Mobile-first driver view. Customer details appear only for active assignments (the API withholds them in history). */
export function DriverApp() {
  const { t, tx, intl } = useI18n(); const { me, logout } = useAuth(); const toast = useToast(); const errText = useErrorText();
  const [tab, setTab] = useState<'active' | 'history'>('active'); const info = useQuery<any>('/api/driver/me');
  const q = useQuery<any>(`/api/driver/assignments${tab === 'history' ? '?scope=history' : ''}`, { poll: 15_000 }); const [busy, setBusy] = useState('');
  const act = async (id: string, action: string) => { setBusy(id + action); try { await POST(`/api/driver/assignments/${id}/${action}`); q.reload(); info.reload(); } catch (e) { toast(errText(e), 'err'); } finally { setBusy(''); } };
  const setAv = async (v: string) => { try { await PATCH('/api/driver/availability', { availability: v }); info.reload(); } catch (e) { toast(errText(e), 'err'); } };
  const online = info.data?.availability !== 'offline';
  return (
    <div className="mx-auto flex min-h-dvh max-w-lg flex-col bg-soft">
      <header className="sticky top-0 z-10 flex items-center gap-3 bg-forest px-4 py-3 text-white"><Logo className="size-8" /><div className="min-w-0 flex-1"><div className="truncate font-semibold">{info.data?.name ?? me?.user?.name}</div><div className="text-xs text-white/70">{me?.business?.name}</div></div>
        <button onClick={() => setAv(online ? 'offline' : 'available')} className={`rounded-full px-3 py-1.5 text-xs font-semibold ${online ? 'bg-brand text-white' : 'bg-white/20'}`}>{online ? t('da.online') : t('da.offline')}</button>
        <button onClick={logout} className="rounded-lg p-2 hover:bg-white/10" aria-label={t('nav.logout')}><Icon name="logout" className="size-5" /></button></header>
      <main className="flex-1 p-4">
        <Tabs value={tab} onChange={setTab} items={[{ id: 'active', label: t('da.active') }, { id: 'history', label: t('da.history') }]} />
        {q.loading && !q.data ? <Loading /> : q.error && !q.data ? <ErrorState error={q.error} onRetry={q.reload} /> : (q.data?.assignments ?? []).length === 0 ? <Card><Empty icon="truck" title={tab === 'active' ? t('da.none') : t('da.noHistory')} text={tab === 'active' ? t('da.noneText') : undefined} /></Card> : (
          <div className="space-y-3">{q.data.assignments.map((a: any) => (
            <Card key={a.id} className="p-4">
              <div className="flex items-center justify-between"><div className="text-lg font-semibold">#{a.orderNumber}</div><Badge tone={a.status === 'delivered' ? 'green' : a.status === 'declined' ? 'gray' : 'blue'}>{tx(`dstatus.${a.status}`)}</Badge></div>
              <div className="mt-3 space-y-3 text-sm">
                <div className="flex gap-3"><Icon name="store" className="mt-0.5 size-4 shrink-0 text-brand" /><div><div className="text-xs text-muted">{t('da.pickup')}</div><div className="font-medium">{a.pickup.name}</div><div className="text-muted">{a.pickup.address}</div>{a.pickup.phone && <a className="text-brand" href={`tel:${a.pickup.phone}`} dir="ltr">{a.pickup.phone}</a>}</div></div>
                {a.deliveryAddress !== undefined && <div className="flex gap-3"><Icon name="pin" className="mt-0.5 size-4 shrink-0 text-brand" /><div><div className="text-xs text-muted">{t('da.dropoff')}</div><div className="font-medium">{a.customerName}</div><div className="text-muted">{a.deliveryAddress ?? '—'}</div>{a.customerPhone && <a className="text-brand" href={`tel:${a.customerPhone}`} dir="ltr">{a.customerPhone}</a>}{a.instructions && <p className="mt-1 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">{a.instructions}</p>}</div></div>}
                {a.total !== undefined && <div className="flex items-center justify-between rounded-xl bg-soft p-3"><span>{a.payment === 'collect' ? t('da.collect') : t('da.paid')}</span><b className="tabular-nums">{a.payment === 'collect' ? money(a.total, a.currency, intl) : '✓'}</b></div>}
                {a.deliveredAt && <p className="text-xs text-muted">{dateTime(a.deliveredAt, me?.business?.timezone ?? 'Asia/Riyadh', intl)}</p>}
              </div>
              {tab === 'active' && NEXT[a.status] && <div className="mt-4 flex gap-2">{NEXT[a.status].map((n, i) => <Button key={n.action} size="lg" variant={i === 0 ? 'primary' : 'secondary'} className="flex-1" loading={busy === a.id + n.action} onClick={() => act(a.id, n.action)}>{tx(n.label)}</Button>)}</div>}
            </Card>))}</div>)}
        <div className="mt-4"><Notice tone="info">{t('da.privacy')}</Notice></div>
      </main>
    </div>
  );
}
