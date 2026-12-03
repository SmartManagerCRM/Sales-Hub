import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Badge, Button, Card, Drawer, Empty, ErrorState, Field, Input, Loading, MarketplaceMark, Modal, Notice, PageHeader, Select, StatusBadge, Tabs, Textarea, useErrorText, useToast } from '../components/ui';
import { Icon } from '../components/Icon';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import { useDebounced, useQuery } from '../lib/hooks';
import { dateTime, money, parseCsv, timeOnly, ago } from '../lib/format';
import { GET, POST } from '../lib/api';
import { MP_COLORS, mpName } from '../lib/marketplaces';

const STATUS_TABS = ['all', 'new', 'accepted', 'preparing', 'ready', 'assigned', 'out_for_delivery', 'completed', 'cancelled', 'delayed'] as const;

export function SyncBadge({ state, error }: { state: string; error?: string | null }) {
  const { t } = useI18n();
  if (state === 'not_applicable') return null;
  const m: Record<string, [string, string]> = { synced: ['green', 'sync.synced'], pending: ['amber', 'sync.pending'], failed: ['red', 'sync.failed'], not_supported: ['gray', 'sync.local'] };
  const [tone, key] = m[state] ?? ['gray', 'sync.local'];
  return <Badge tone={tone} className="cursor-help" ><span title={error ?? undefined}>{t(key as any)}</span></Badge>;
}

export function OrdersPage() {
  const { t, tx, intl } = useI18n(); const { me, can } = useAuth(); const [sp, setSp] = useSearchParams(); const tz = me!.business!.timezone; const cur = me!.business!.currency;
  const status = sp.get('status') ?? 'all'; const [page, setPage] = useState(1);
  const [f, setF] = useState({ q: '', marketplace: '', branch: '', delivery: '', from: '', to: '', min: '', max: '' }); const [showFilters, setShowFilters] = useState(false);
  const dq = useDebounced(f.q);
  const qs = useMemo(() => {
    const p = new URLSearchParams();
    if (status !== 'all') p.set('status', status);
    if (dq) p.set('q', dq);
    for (const k of ['marketplace', 'branch', 'delivery', 'min', 'max'] as const) if (f[k]) p.set(k, f[k]);
    if (f.from) p.set('from', new Date(f.from + 'T00:00:00').toISOString());
    if (f.to) p.set('to', new Date(new Date(f.to + 'T00:00:00').getTime() + 86400000).toISOString());
    return p.toString();
  }, [status, dq, f.marketplace, f.branch, f.delivery, f.from, f.to, f.min, f.max]); // eslint-disable-line
  useEffect(() => setPage(1), [qs]);
  const list = useQuery<any>(`/api/orders?${qs}&page=${page}`, { poll: 20_000 });
  const counts = useQuery<any>(`/api/orders/counts?${qs.replace(/(^|&)status=[^&]*/, '')}`, { poll: 20_000 });
  const branches = useQuery<any>('/api/branches'); const dir = useQuery<any>('/api/marketplaces/directory');
  const [open, setOpen] = useState<string | null>(sp.get('open')); const [manual, setManual] = useState(sp.get('new') === '1'); const [imp, setImp] = useState(false);
  useEffect(() => { if (sp.get('open')) setOpen(sp.get('open')); if (sp.get('new') === '1') setManual(true); }, [sp]);
  const closeDrawer = () => { setOpen(null); const n = new URLSearchParams(sp); n.delete('open'); setSp(n, { replace: true }); };
  const setStatus = (s: string) => { const n = new URLSearchParams(sp); n.delete('open'); s === 'all' ? n.delete('status') : n.set('status', s); setSp(n, { replace: true }); };
  const refreshAll = () => { list.reload(); counts.reload(); window.dispatchEvent(new Event('smh:notifications-changed')); };
  const d = list.data;

  return (
    <>
      <PageHeader title={t('nav.orders')} subtitle={t('orders.subtitle')} actions={<>
        <Button variant="secondary" size="sm" icon="search" onClick={() => setShowFilters((s) => !s)}>{t('orders.filters')}</Button>
        {can('orders.update') && <><Button variant="secondary" size="sm" icon="download" onClick={() => setImp(true)} className="hidden sm:inline-flex">{t('orders.import')}</Button><Button size="sm" icon="plus" onClick={() => setManual(true)}>{t('orders.manual')}</Button></>}
      </>} />
      <Tabs value={status as any} onChange={setStatus} items={STATUS_TABS.map((s) => ({ id: s, label: tx(s === 'all' ? 'common.all' : `status.${s}`), badge: counts.data?.counts?.[s] ?? 0 }))} />
      <div className="mb-4 flex flex-wrap gap-3">
        <div className="relative min-w-52 flex-1"><Icon name="search" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" /><Input className="ps-9" placeholder={t('orders.search')} value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></div>
      </div>
      {showFilters && (
        <Card className="anim-pop mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t('orders.marketplace')}><Select value={f.marketplace} onChange={(e) => setF({ ...f, marketplace: e.target.value })}><option value="">{t('common.all')}</option>{(dir.data?.marketplaces ?? []).map((m: any) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></Field>
          <Field label={t('orders.branch')}><Select value={f.branch} onChange={(e) => setF({ ...f, branch: e.target.value })}><option value="">{t('common.all')}</option>{(branches.data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Field>
          <Field label={t('orders.deliveryMethod')}><Select value={f.delivery} onChange={(e) => setF({ ...f, delivery: e.target.value })}><option value="">{t('common.all')}</option>{['marketplace', 'own_driver', 'supplier', 'pickup'].map((m) => <option key={m} value={m}>{tx(`dm.${m}`)}</option>)}</Select></Field>
          <div className="grid grid-cols-2 gap-2"><Field label={t('orders.min')}><Input type="number" min="0" value={f.min} onChange={(e) => setF({ ...f, min: e.target.value })} /></Field><Field label={t('orders.max')}><Input type="number" min="0" value={f.max} onChange={(e) => setF({ ...f, max: e.target.value })} /></Field></div>
          <Field label={t('orders.from')}><Input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
          <Field label={t('orders.to')}><Input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
          <div className="flex items-end"><Button variant="ghost" size="sm" onClick={() => setF({ q: '', marketplace: '', branch: '', delivery: '', from: '', to: '', min: '', max: '' })}>{t('common.clear')}</Button></div>
        </Card>
      )}

      {list.loading && !d ? <Loading /> : list.error && !d ? <ErrorState error={list.error} onRetry={list.reload} /> : d && d.orders.length === 0 ? (
        <Card><Empty icon="receipt" title={t('orders.emptyTitle')} text={dir.data?.marketplaces?.every((m: any) => !m.connections) ? t('orders.emptyNoConn') : t('orders.emptyText')} /></Card>
      ) : d && (
        <>
          <div className="space-y-3">
            {d.orders.map((o: any) => (
              <button key={o.id} onClick={() => setOpen(o.id)} className="card block w-full p-4 text-start transition-shadow hover:shadow-md">
                <div className="flex items-start gap-3">
                  <MarketplaceMark name={mpName(o.marketplaceId)} color={MP_COLORS[o.marketplaceId] ?? '#16845B'} className="size-11" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-semibold tabular-nums">#{o.orderNumber}</span><StatusBadge status={o.status} delayed={o.delayed} /><SyncBadge state={o.syncState} error={o.syncError} />
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
                      <span>{mpName(o.marketplaceId)}</span><span>· {o.branchName}</span><span>· {timeOnly(o.placedAt, tz, intl)} ({ago(o.placedAt, intl)})</span>
                      {o.customerName && <span>· {o.customerName}</span>}
                    </div>
                    <p className="mt-2 line-clamp-1 text-sm text-ink/80">{o.items.map((i: any) => `${i.quantity}× ${i.name}`).join(' · ')}</p>
                  </div>
                  <div className="text-end"><div className="font-semibold tabular-nums">{money(o.total, o.currency, intl)}</div><div className="mt-0.5 text-xs text-muted">{tx(`dm.${o.deliveryMethod}`)}</div>{o.expectedReadyAt && ['new', 'accepted', 'preparing'].includes(o.status) && <div className={`mt-0.5 text-xs ${o.delayed ? 'font-medium text-st-late' : 'text-muted'}`}>{t('orders.ready')} {timeOnly(o.expectedReadyAt, tz, intl)}</div>}</div>
                </div>
              </button>
            ))}
          </div>
          <div className="mt-5 flex items-center justify-between text-sm text-muted">
            <span>{t('common.showing', { a: (page - 1) * d.limit + 1, b: Math.min(page * d.limit, d.total), n: d.total })}</span>
            <div className="flex gap-2"><Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('common.prev')}</Button><Button variant="secondary" size="sm" disabled={page * d.limit >= d.total} onClick={() => setPage(page + 1)}>{t('common.next')}</Button></div>
          </div>
        </>
      )}
      {open && <OrderDrawer id={open} onClose={closeDrawer} onChanged={refreshAll} tz={tz} cur={cur} />}
      {manual && <ManualOrder onClose={() => { setManual(false); const n = new URLSearchParams(sp); n.delete('new'); setSp(n, { replace: true }); }} onDone={(id) => { setManual(false); refreshAll(); setOpen(id); }} />}
      {imp && <ImportOrders onClose={() => setImp(false)} onDone={refreshAll} />}
    </>
  );
}

function OrderDrawer({ id, onClose, onChanged, tz, cur }: { id: string; onClose: () => void; onChanged: () => void; tz: string; cur: string }) {
  const { t, tx, intl } = useI18n(); const { can } = useAuth(); const toast = useToast(); const errText = useErrorText();
  const q = useQuery<any>(`/api/orders/${id}`); const [busy, setBusy] = useState<string>(); const [reject, setReject] = useState(false); const [assign, setAssign] = useState(false);
  const d = q.data; const o = d?.order;
  const act = async (to: string, reason?: string) => {
    setBusy(to);
    try {
      const r = await POST(`/api/orders/${id}/status`, { to, reason });
      toast(r.sync.state === 'synced' ? t('orders.syncedOk') : r.sync.state === 'pending' ? t('orders.syncPendingMsg') : r.sync.state === 'failed' ? t('orders.syncFailedMsg') : r.sync.state === 'not_supported' ? t('orders.localOnlyMsg') : t('orders.updated'), r.sync.state === 'failed' ? 'err' : 'ok');
      q.reload(); onChanged();
    } catch (e) { toast(errText(e), 'err'); } finally { setBusy(undefined); }
  };
  const next: Record<string, { to: string; label: string; primary?: boolean }[]> = {
    new: [{ to: 'accepted', label: 'orders.accept', primary: true }], accepted: [{ to: 'preparing', label: 'orders.markPreparing', primary: true }],
    preparing: [{ to: 'ready', label: 'orders.markReady', primary: true }], ready: [{ to: 'completed', label: 'orders.markCompleted' }],
    assigned: [{ to: 'out_for_delivery', label: 'orders.markOut' }], out_for_delivery: [{ to: 'completed', label: 'orders.markCompleted', primary: true }]
  };
  const failed = d?.history?.some((h: any) => ['failed', 'pending'].includes(h.syncStatus));
  return (
    <Drawer onClose={onClose} title={o ? <span className="flex items-center gap-2">#{o.orderNumber} <StatusBadge status={o.status} delayed={o.delayed} /></span> : t('common.loading')}
      footer={o && can('orders.update') && !['completed', 'cancelled'].includes(o.status) ? (<>
        {o.status !== 'new' && <Button variant="secondary" onClick={() => setReject(true)}>{t('orders.cancelOrder')}</Button>}
        {o.status === 'new' && <Button variant="danger" onClick={() => setReject(true)}>{t('orders.reject')}</Button>}
        {o.status === 'assigned' && can('orders.assign') && <Button variant="secondary" loading={busy === 'unassign'} onClick={async () => { setBusy('unassign'); try { await POST(`/api/orders/${id}/unassign`); q.reload(); onChanged(); } catch (e) { toast(errText(e), 'err'); } finally { setBusy(undefined); } }}>{t('orders.unassign')}</Button>}
        {['ready', 'assigned'].includes(o.status) && can('orders.assign') && o.deliveryMethod !== 'pickup' && <Button variant="soft" icon="truck" onClick={() => setAssign(true)}>{o.status === 'assigned' ? t('orders.reassign') : t('orders.assign')}</Button>}
        {(next[o.status] ?? []).map((n) => <Button key={n.to} variant={n.primary ? 'primary' : 'secondary'} loading={busy === n.to} onClick={() => act(n.to)}>{t(n.label as any)}</Button>)}
      </>) : undefined}>
      {q.loading && !d ? <Loading /> : q.error ? <ErrorState error={q.error} onRetry={q.reload} /> : d && (
        <div className="space-y-5">
          {o.delayed && <Notice tone="warn">{t('orders.delayedNote')}</Notice>}
          {failed && <Notice tone="error" title={t('orders.syncIssue')}><p>{d.history.find((h: any) => ['failed', 'pending'].includes(h.syncStatus))?.syncError}</p>{can('orders.update') && <Button size="sm" variant="secondary" className="mt-2" icon="refresh" onClick={async () => { try { const r = await POST(`/api/orders/${id}/retry-sync`); toast(r.ok ? t('orders.syncedOk') : (r.sync.error ?? t('orders.syncFailedMsg')), r.ok ? 'ok' : 'err'); q.reload(); onChanged(); } catch (e) { toast(errText(e), 'err'); } }}>{t('orders.retrySync')}</Button>}</Notice>}
          <section className="grid grid-cols-2 gap-3 text-sm">
            <Info label={t('orders.marketplace')}><span className="flex items-center gap-2"><MarketplaceMark name={mpName(o.marketplaceId)} color={MP_COLORS[o.marketplaceId] ?? '#16845B'} className="size-6 text-[10px]" />{mpName(o.marketplaceId)}</span></Info>
            <Info label={t('orders.branch')}>{o.branchName}</Info>
            <Info label={t('orders.placed')}>{dateTime(o.placedAt, tz, intl)}</Info>
            <Info label={t('orders.expectedReady')}>{o.expectedReadyAt ? dateTime(o.expectedReadyAt, tz, intl) : '—'}</Info>
            <Info label={t('orders.deliveryMethod')}>{tx(`dm.${o.deliveryMethod}`)}</Info>
            <Info label={t('orders.source')}>{tx(`src.${o.source}`)}</Info>
          </section>
          <section><h3 className="mb-2 text-sm font-semibold">{t('orders.customer')}</h3>
            <Card className="space-y-1.5 p-3.5 text-sm">
              {o.customerName || o.customerPhone ? (<><div className="font-medium">{o.customerName ?? '—'}</div>{o.customerPhone && <a href={`tel:${o.customerPhone}`} className="flex items-center gap-2 text-brand" dir="ltr"><Icon name="phone" className="size-4" />{o.customerPhone}</a>}{o.deliveryAddress && <div className="flex items-start gap-2 text-muted"><Icon name="pin" className="mt-0.5 size-4 shrink-0" />{o.deliveryAddress}</div>}{o.deliveryNotes && <div className="text-muted">“{o.deliveryNotes}”</div>}</>) : <span className="text-muted">{t('orders.noCustomer')}</span>}
            </Card></section>
          <section><h3 className="mb-2 text-sm font-semibold">{t('orders.products')}</h3>
            <Card className="divide-y divide-line">
              {d.items.map((i: any) => (<div key={i.id} className="flex items-start justify-between gap-3 p-3.5 text-sm"><div className="min-w-0"><div className="font-medium">{i.quantity}× {i.name}</div>{i.options.length > 0 && <div className="mt-0.5 text-xs text-muted">{i.options.map((x: any) => x.name + (x.value ? `: ${x.value}` : '')).join(', ')}</div>}{i.notes && <div className="text-xs text-muted">{i.notes}</div>}</div><div className="tabular-nums">{money(i.total, o.currency, intl)}</div></div>))}
            </Card></section>
          <section><h3 className="mb-2 text-sm font-semibold">{t('orders.payment')}</h3>
            <Card className="space-y-1.5 p-3.5 text-sm">
              <Row l={t('orders.subtotal')} v={money(o.subtotal, o.currency, intl)} />
              {o.discount != null && <Row l={t('orders.discount')} v={`− ${money(o.discount, o.currency, intl)}`} />}
              {o.deliveryFee != null && <Row l={t('orders.deliveryFee')} v={money(o.deliveryFee, o.currency, intl)} />}
              <Row l={t('orders.total')} v={money(o.total, o.currency, intl)} strong />
              <Row l={t('orders.commission')} v={o.commission != null ? money(o.commission, o.currency, intl) : t('orders.notProvided')} muted />
              <Row l={t('orders.paymentStatus')} v={<Badge tone={o.paymentStatus === 'paid' ? 'green' : o.paymentStatus === 'unpaid' ? 'amber' : 'gray'}>{tx(`pay.${o.paymentStatus}`)}</Badge>} />
              {o.paymentMethod && <Row l={t('orders.paymentMethod')} v={o.paymentMethod} />}
            </Card></section>
          {(d.assignment || d.delivery) && <section><h3 className="mb-2 text-sm font-semibold">{t('orders.delivery')}</h3><Card className="space-y-1.5 p-3.5 text-sm">
            {d.assignment && <><Row l={t('orders.driver')} v={d.assignment.driverName} /><Row l={t('orders.assignment')} v={tx(`assign.${d.assignment.status}`)} /></>}
            {d.delivery && <><Row l={t('orders.supplier')} v={d.delivery.supplierName} /><Row l={t('orders.assignment')} v={tx(`dstatus.${d.delivery.status}`)} />{d.delivery.fee != null && <Row l={t('orders.deliveryFee')} v={money(d.delivery.fee, o.currency, intl)} />}{d.delivery.trackingUrl && <a className="text-brand underline" href={d.delivery.trackingUrl} target="_blank" rel="noopener noreferrer">{t('orders.track')}</a>}</>}
          </Card></section>}
          <section><h3 className="mb-2 text-sm font-semibold">{t('orders.timeline')}</h3>
            <ol className="relative space-y-4 border-s-2 border-line ps-5">
              {[...d.history].reverse().map((h: any) => (
                <li key={h.id} className="relative">
                  <span className="absolute -start-[27px] top-1 size-3 rounded-full border-2 border-white bg-brand ring-2 ring-brand/30" />
                  <div className="flex flex-wrap items-center gap-2 text-sm"><StatusBadge status={h.to} /><span className="text-xs text-muted">{dateTime(h.at, tz, intl)}</span></div>
                  <div className="mt-0.5 text-xs text-muted">{tx(`actor.${h.source}`)}{h.actor ? ` · ${h.actor}` : ''}{h.note ? ` · ${h.note}` : ''}</div>
                  {h.syncStatus !== 'not_applicable' && <div className="mt-1"><SyncBadge state={h.syncStatus} error={h.syncError} />{h.syncError && h.syncStatus !== 'not_supported' && <span className="ms-2 text-xs text-st-cancel">{h.syncError}</span>}</div>}
                </li>
              ))}
            </ol>
          </section>
          <section><h3 className="mb-2 text-sm font-semibold">{t('orders.syncHistory')}</h3>
            <Card className="space-y-1.5 p-3.5 text-sm"><Row l={t('orders.connection')} v={d.connection?.name ?? '—'} /><Row l={t('orders.externalId')} v={<code dir="ltr" className="text-xs">{o.externalOrderId}</code>} /><Row l={t('orders.syncState')} v={o.syncState === 'not_applicable' ? t('sync.na') : <SyncBadge state={o.syncState} error={o.syncError} />} />
              <div className="pt-1 text-xs text-muted">{t('orders.caps')}: {d.connection?.capabilities?.filter((c: string) => ['acceptOrder', 'rejectOrder', 'updateOrderStatus'].includes(c)).length ? d.connection.capabilities.filter((c: string) => ['acceptOrder', 'rejectOrder', 'updateOrderStatus'].includes(c)).map((c: string) => tx(`cap.${c}`)).join(', ') : t('orders.capsNone')}</div></Card></section>
        </div>
      )}
      {reject && <RejectModal isNew={o?.status === 'new'} onClose={() => setReject(false)} onSubmit={async (r) => { setReject(false); await act('cancelled', r); }} />}
      {assign && <AssignModal orderId={id} onClose={() => setAssign(false)} onDone={() => { setAssign(false); q.reload(); onChanged(); }} />}
    </Drawer>
  );
}
const Info = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="rounded-xl bg-soft p-3"><div className="text-[11px] uppercase tracking-wide text-muted">{label}</div><div className="mt-0.5 font-medium">{children}</div></div>;
const Row = ({ l, v, strong, muted }: { l: string; v: React.ReactNode; strong?: boolean; muted?: boolean }) => <div className={`flex items-center justify-between gap-3 ${strong ? 'border-t border-line pt-2 font-semibold' : ''} ${muted ? 'text-muted' : ''}`}><span className={strong ? '' : 'text-muted'}>{l}</span><span className="tabular-nums">{v}</span></div>;

function RejectModal({ isNew, onClose, onSubmit }: { isNew: boolean; onClose: () => void; onSubmit: (r: string) => Promise<void> }) {
  const { t } = useI18n(); const [r, setR] = useState(''); const [busy, setBusy] = useState(false);
  return <Modal title={t(isNew ? 'orders.reject' : 'orders.cancelOrder')} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>{t('common.back')}</Button><Button variant="danger" disabled={!r.trim()} loading={busy} onClick={async () => { setBusy(true); await onSubmit(r.trim()); }}>{t('common.confirm')}</Button></>}>
    <Field label={t('orders.reason')}><Textarea value={r} onChange={(e) => setR(e.target.value)} autoFocus maxLength={300} /></Field></Modal>;
}

function AssignModal({ orderId, onClose, onDone }: { orderId: string; onClose: () => void; onDone: () => void }) {
  const { t, tx, intl } = useI18n(); const toast = useToast(); const errText = useErrorText(); const { me } = useAuth();
  const ov = useQuery<any>('/api/delivery/overview'); const [tab, setTab] = useState<'driver' | 'supplier'>('driver'); const [pick, setPick] = useState(''); const [busy, setBusy] = useState(false);
  const [quote, setQuote] = useState<string>();
  useEffect(() => { setPick(''); setQuote(undefined); }, [tab]);
  const go = async () => { setBusy(true); try { await POST(`/api/orders/${orderId}/${tab === 'driver' ? 'assign-driver' : 'assign-supplier'}`, tab === 'driver' ? { driverId: pick } : { supplierId: pick }); toast(t('delivery.assigned')); onDone(); } catch (e) { toast(errText(e), 'err'); } finally { setBusy(false); } };
  return (
    <Modal title={t('orders.assign')} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button disabled={!pick} loading={busy} onClick={go}>{t('orders.assign')}</Button></>}>
      <Tabs value={tab} onChange={setTab} items={[{ id: 'driver', label: t('nav.drivers') }, { id: 'supplier', label: t('nav.suppliers') }]} />
      {ov.loading ? <Loading /> : tab === 'driver' ? (
        (ov.data?.drivers ?? []).length ? <div className="space-y-2">{ov.data.drivers.map((d: any) => <label key={d.id} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 ${pick === d.id ? 'border-brand bg-mint' : 'border-line'}`}><input type="radio" name="drv" checked={pick === d.id} onChange={() => setPick(d.id)} /><span className="flex-1 font-medium">{d.name}</span><Badge tone={d.availability === 'available' ? 'green' : d.availability === 'busy' ? 'orange' : 'gray'}>{tx(`avail.${d.availability}`)}</Badge></label>)}</div> : <Empty icon="user" title={t('drivers.emptyTitle')} text={t('drivers.emptyText')} />
      ) : (ov.data?.suppliers ?? []).length ? (
        <div className="space-y-2">{ov.data.suppliers.map((s: any) => <label key={s.id} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 ${pick === s.id ? 'border-brand bg-mint' : 'border-line'}`}><input type="radio" name="sup" checked={pick === s.id} onChange={() => setPick(s.id)} /><span className="flex-1 font-medium">{s.name}</span><Badge>{tx(`skind.${s.kind}`)}</Badge></label>)}
          {pick && <Button variant="secondary" size="sm" onClick={async () => { const r = await POST(`/api/orders/${orderId}/quote`, { supplierId: pick }).catch((e) => ({ ok: false, message: errText(e) })); setQuote(r.ok ? money(r.fee, me!.business!.currency, intl) : r.message); }}>{t('suppliers.getQuote')}</Button>}{quote && <p className="text-sm text-muted">{quote}</p>}</div>
      ) : <Empty icon="building" title={t('suppliers.emptyTitle')} text={t('suppliers.emptyText')} />}
    </Modal>
  );
}

function ManualOrder({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const { t } = useI18n(); const errText = useErrorText(); const toast = useToast();
  const conns = useQuery<any>('/api/connections'); const branches = useQuery<any>('/api/branches');
  const [v, setV] = useState({ connectionId: '', branchId: '', customerName: '', customerPhone: '', address: '', notes: '', expectedMinutes: '20', deliveryMethod: 'marketplace' });
  const [items, setItems] = useState([{ name: '', quantity: '1', unitPrice: '' }]); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string>();
  const usable = (conns.data?.connections ?? []).filter((c: any) => c.status !== 'paused' && c.status !== 'draft');
  const conn = usable.find((c: any) => c.id === v.connectionId);
  useEffect(() => { if (!v.connectionId && usable[0]) setV((x) => ({ ...x, connectionId: usable[0].id })); }, [usable.length]); // eslint-disable-line
  useEffect(() => { if (conn && !conn.branches.some((b: any) => b.branch_id === v.branchId)) setV((x) => ({ ...x, branchId: conn.branches[0]?.branch_id ?? '' })); }, [v.connectionId, conn?.id]); // eslint-disable-line
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  const total = items.reduce((s, i) => s + (Number(i.quantity) || 0) * (Number(i.unitPrice) || 0), 0);
  if (conns.loading || branches.loading) return <Modal title={t('orders.manual')} onClose={onClose}><Loading /></Modal>;
  return (
    <Modal wide title={t('orders.manual')} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button loading={busy} disabled={!usable.length} onClick={async () => { setErr(undefined); setBusy(true); try { const r = await POST('/api/orders/manual', { ...v, expectedMinutes: Number(v.expectedMinutes), items: items.filter((i) => i.name.trim()).map((i) => ({ name: i.name, quantity: Number(i.quantity) || 1, unitPrice: Number(i.unitPrice) || 0 })) }); toast(t('orders.created')); onDone(r.id); } catch (e) { setErr(errText(e)); } finally { setBusy(false); } }}>{t('common.create')}</Button></>}>
      {!usable.length ? <Notice tone="info">{t('orders.needConnection')}</Notice> : (
        <div className="space-y-4">
          <Notice tone="info">{t('orders.manualNote')}</Notice>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('orders.connection')}><Select value={v.connectionId} onChange={set('connectionId')}>{usable.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
            <Field label={t('orders.branch')}><Select value={v.branchId} onChange={set('branchId')}>{(conn?.branches ?? []).map((b: any) => <option key={b.branch_id} value={b.branch_id}>{b.branch_name}</option>)}</Select></Field>
            <Field label={t('orders.customerName')}><Input value={v.customerName} onChange={set('customerName')} /></Field>
            <Field label={t('orders.customerPhone')}><Input value={v.customerPhone} onChange={set('customerPhone')} dir="ltr" /></Field>
            <Field label={t('orders.address')} className="sm:col-span-2"><Input value={v.address} onChange={set('address')} /></Field>
            <Field label={t('orders.deliveryMethod')}><Select value={v.deliveryMethod} onChange={set('deliveryMethod')}><option value="marketplace">{t('dm.marketplace')}</option><option value="pickup">{t('dm.pickup')}</option></Select></Field>
            <Field label={t('orders.prepMinutes')}><Input type="number" min="1" value={v.expectedMinutes} onChange={set('expectedMinutes')} /></Field>
          </div>
          <div>
            <div className="mb-2 text-sm font-medium">{t('orders.products')}</div>
            {items.map((it, i) => (
              <div key={i} className="mb-2 grid grid-cols-[1fr_70px_90px_36px] gap-2">
                <Input placeholder={t('orders.itemName')} value={it.name} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                <Input type="number" min="1" value={it.quantity} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} aria-label={t('orders.qty')} />
                <Input type="number" min="0" step="0.01" placeholder={t('orders.price')} value={it.unitPrice} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, unitPrice: e.target.value } : x)))} />
                <button className="rounded-lg text-muted hover:bg-black/5" onClick={() => setItems(items.filter((_, j) => j !== i))} disabled={items.length === 1} aria-label={t('common.remove')}><Icon name="x" className="mx-auto size-4" /></button>
              </div>
            ))}
            <div className="flex items-center justify-between"><Button size="sm" variant="ghost" icon="plus" onClick={() => setItems([...items, { name: '', quantity: '1', unitPrice: '' }])}>{t('orders.addItem')}</Button><span className="text-sm font-semibold tabular-nums">{t('orders.total')}: {total.toFixed(2)}</span></div>
          </div>
          {err && <Notice tone="error">{err}</Notice>}
        </div>)}
    </Modal>
  );
}

function ImportOrders({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { t } = useI18n(); const conns = useQuery<any>('/api/connections'); const errText = useErrorText(); const toast = useToast();
  const [conn, setConn] = useState(''); const [rows, setRows] = useState<any[]>([]); const [busy, setBusy] = useState(false); const [res, setRes] = useState<any>(); const [err, setErr] = useState<string>();
  const usable = (conns.data?.connections ?? []).filter((c: any) => c.status !== 'draft');
  useEffect(() => { if (!conn && usable[0]) setConn(usable[0].id); }, [usable.length]); // eslint-disable-line
  const onFile = async (file?: File) => {
    if (!file) return; const text = await file.text(); const parsed = parseCsv(text);
    // group lines by order id: columns order_id, item_name, quantity, unit_price (+ optional total, customer_name, customer_phone, address, status, created_at, number)
    const map = new Map<string, any>();
    for (const r of parsed) {
      const id = r.order_id || r.id; if (!id) continue;
      const o = map.get(id) ?? { id, number: r.number || id, status: r.status || 'completed', created_at: r.created_at || undefined, total: r.total ? Number(r.total) : undefined, commission: r.commission ? Number(r.commission) : undefined, customer: { name: r.customer_name, phone: r.customer_phone }, delivery_address: r.address, items: [] };
      if (r.item_name) o.items.push({ name: r.item_name, quantity: Number(r.quantity) || 1, unit_price: Number(r.unit_price) || 0 });
      map.set(id, o);
    }
    setRows([...map.values()]);
  };
  return (
    <Modal title={t('orders.import')} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>{t('common.close')}</Button><Button disabled={!rows.length || !conn} loading={busy} onClick={async () => { setBusy(true); setErr(undefined); try { const r = await POST('/api/orders/import', { connectionId: conn, orders: rows }); setRes(r); onDone(); toast(t('orders.importDone', { n: r.created })); } catch (e) { setErr(errText(e)); } finally { setBusy(false); } }}>{t('orders.importRun')}</Button></>}>
      <div className="space-y-4">
        <Notice tone="info">{t('orders.importHelp')}</Notice>
        <Field label={t('orders.connection')}><Select value={conn} onChange={(e) => setConn(e.target.value)}>{usable.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        <Field label={t('orders.csvFile')} hint="order_id, item_name, quantity, unit_price, total, status, created_at, customer_name, customer_phone, address"><input type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} className="block w-full text-sm file:me-3 file:rounded-lg file:border-0 file:bg-mint file:px-3 file:py-2 file:text-sm file:font-medium file:text-forest" /></Field>
        {rows.length > 0 && <p className="text-sm text-muted">{t('orders.importParsed', { n: rows.length })}</p>}
        {res && <Notice tone={res.errors?.length ? 'warn' : 'ok'}>{t('orders.importResult', { c: res.created, d: res.duplicates, e: res.errors?.length ?? 0 })}{res.errors?.slice(0, 3).map((e: string) => <div key={e} className="text-xs">{e}</div>)}</Notice>}
        {err && <Notice tone="error">{err}</Notice>}
      </div>
    </Modal>
  );
}
export { GET };
