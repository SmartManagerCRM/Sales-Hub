import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Card, Empty, ErrorState, Loading, MarketplaceMark, Modal, Notice, PageHeader, Select, Table, Td, Th, useErrorText, useToast } from '../components/ui';
import { Icon } from '../components/Icon';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import { useQuery } from '../lib/hooks';
import { POST } from '../lib/api';
import { ago, money } from '../lib/format';
import { MP_COLORS } from '../lib/marketplaces';

export function DeliveryPage() {
  const { t, tx, intl } = useI18n(); const { can } = useAuth(); const q = useQuery<any>('/api/delivery/overview', { poll: 20_000 }); const [assign, setAssign] = useState<any | null>(null); const toast = useToast(); const errText = useErrorText();
  const d = q.data; const assignable = can('orders.assign'); const manage = can('delivery.manage');
  const act = async (path: string, ok: string) => { try { await POST(path); toast(ok); q.reload(); } catch (e) { toast(errText(e), 'err'); } };
  if (q.loading && !d) return <><PageHeader title={t('nav.delivery')} /><Loading /></>;
  if (q.error && !d) return <><PageHeader title={t('nav.delivery')} /><ErrorState error={q.error} onRetry={q.reload} /></>;
  return (
    <>
      <PageHeader title={t('nav.delivery')} subtitle={t('dm.subtitle')} actions={<><Link to="/drivers"><Button variant="secondary" icon="user">{t('nav.drivers')}</Button></Link><Link to="/suppliers"><Button variant="secondary" icon="truck">{t('nav.suppliers')}</Button></Link></>} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card><div className="flex items-center justify-between border-b border-line p-4"><h2 className="font-semibold">{t('dm.ready')}</h2><Badge tone="amber">{d.ready.length}</Badge></div>
          {d.ready.length === 0 ? <Empty icon="check" title={t('dm.readyEmpty')} /> : <ul className="divide-y divide-line">{d.ready.map((o: any) => (
            <li key={o.id} className="flex items-center gap-3 p-4"><MarketplaceMark name={o.marketplaceId} color={MP_COLORS[o.marketplaceId]} className="size-9 text-xs" />
              <div className="min-w-0 flex-1"><Link className="font-medium hover:underline" to={`/orders?open=${o.id}`}>#{o.orderNumber}</Link><div className="truncate text-xs text-muted">{o.address ?? '—'} · {o.branchName}</div><div className="text-xs text-muted">{ago(o.placedAt, intl)}</div></div>
              {assignable && <Button size="sm" onClick={() => setAssign(o)}>{t('dm.assign')}</Button>}</li>))}</ul>}
        </Card>
        <Card><div className="flex items-center justify-between border-b border-line p-4"><h2 className="font-semibold">{t('dm.active')}</h2><Badge tone="blue">{d.active.length}</Badge></div>
          {d.active.length === 0 ? <Empty icon="truck" title={t('dm.activeEmpty')} /> : <ul className="divide-y divide-line">{d.active.map((a: any) => (
            <li key={`${a.kind}${a.orderId}`} className="p-4"><div className="flex items-center gap-3"><div className="grid size-9 place-items-center rounded-xl bg-mint text-brand"><Icon name={a.kind === 'driver' ? 'user' : 'truck'} className="size-4" /></div>
              <div className="min-w-0 flex-1"><Link className="font-medium hover:underline" to={`/orders?open=${a.orderId}`}>#{a.orderNumber}</Link><div className="text-xs text-muted">{a.who} · {tx(`dstatus.${a.status}`)} · {ago(a.since, intl)}</div></div>
              {a.fee != null && <span className="text-xs tabular-nums text-muted">{money(a.fee, 'SAR', intl)}</span>}</div>
              {a.kind === 'supplier' && manage && <div className="mt-2 flex flex-wrap gap-2 ps-12">
                <Button size="sm" variant="secondary" icon="refresh" onClick={() => act(`/api/deliveries/${a.deliveryId}/refresh`, t('dm.refreshed'))}>{t('dm.refresh')}</Button>
                {a.trackingUrl && <a href={a.trackingUrl} target="_blank" rel="noopener noreferrer"><Button size="sm" variant="ghost" icon="link">{t('dm.track')}</Button></a>}
                <SupplierStatus id={a.deliveryId} status={a.status} onDone={q.reload} /></div>}</li>))}</ul>}
        </Card>
      </div>
      <div className="mt-4"><Notice tone="info">{t('dm.honest')}</Notice></div>
      {assign && <AssignModal order={assign} drivers={d.drivers} suppliers={d.suppliers} onClose={(c) => { setAssign(null); if (c) q.reload(); }} />}
    </>
  );
}
function SupplierStatus({ id, status, onDone }: { id: string; status: string; onDone: () => void }) {
  const { t, tx } = useI18n(); const toast = useToast(); const errText = useErrorText(); const next: Record<string, string[]> = { requested: ['accepted', 'picked_up', 'cancelled'], accepted: ['picked_up', 'cancelled'], picked_up: ['delivered', 'failed'] };
  return <>{(next[status] ?? []).map((s) => <Button key={s} size="sm" variant={s === 'delivered' ? 'primary' : 'ghost'} onClick={async () => { try { await POST(s === 'cancelled' ? `/api/deliveries/${id}/cancel` : `/api/deliveries/${id}/status`, { status: s }); onDone(); } catch (e) { toast(errText(e), 'err'); } }}>{tx(`dstatus.${s}`)}</Button>)}</>;
}
function AssignModal({ order, drivers, suppliers, onClose }: { order: any; drivers: any[]; suppliers: any[]; onClose: (c?: boolean) => void }) {
  const { t, tx, intl } = useI18n(); const errText = useErrorText(); const [mode, setMode] = useState<'driver' | 'supplier'>(drivers.length || !suppliers.length ? 'driver' : 'supplier'); const [id, setId] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string>(); const [quote, setQuote] = useState<any>();
  const go = async () => { setBusy(true); setErr(undefined); try { await POST(mode === 'driver' ? `/api/orders/${order.id}/assign-driver` : `/api/orders/${order.id}/assign-supplier`, mode === 'driver' ? { driverId: id } : { supplierId: id }); onClose(true); } catch (e) { setErr(errText(e)); } finally { setBusy(false); } };
  const getQuote = async () => { try { setQuote(await POST(`/api/orders/${order.id}/quote`, { supplierId: id })); } catch (e) { setQuote({ ok: false, message: errText(e) }); } };
  const list = mode === 'driver' ? drivers : suppliers;
  return (
    <Modal title={`${t('dm.assign')} #${order.orderNumber}`} onClose={() => onClose()} footer={<><Button variant="secondary" onClick={() => onClose()}>{t('common.cancel')}</Button><Button loading={busy} disabled={!id} onClick={go}>{t('dm.assign')}</Button></>}>
      <div className="space-y-3"><div className="flex gap-2">{(['driver', 'supplier'] as const).map((m) => <button key={m} onClick={() => { setMode(m); setId(''); setQuote(undefined); }} className={`flex-1 rounded-xl border px-3 py-2 text-sm font-medium ${mode === m ? 'border-brand bg-mint text-forest' : 'border-line'}`}>{m === 'driver' ? t('dm.ownDriver') : t('dm.supplier')}</button>)}</div>
        {list.length === 0 ? <Notice tone="warn">{mode === 'driver' ? t('dm.noDrivers') : t('dm.noSuppliers')}</Notice> : <Select value={id} onChange={(e) => { setId(e.target.value); setQuote(undefined); }}><option value="">—</option>{list.map((x: any) => <option key={x.id} value={x.id}>{x.name}{x.availability ? ` — ${tx(`avail.${x.availability}`)}` : ''}</option>)}</Select>}
        {mode === 'supplier' && id && <div><Button size="sm" variant="secondary" onClick={getQuote}>{t('dm.quote')}</Button>{quote && <div className="mt-2"><Notice tone={quote.ok ? 'ok' : 'warn'}>{quote.ok ? t('dm.quoteFee', { fee: money(quote.fee, 'SAR', intl) }) : quote.message}</Notice></div>}</div>}
        {err && <Notice tone="error">{err}</Notice>}</div>
    </Modal>
  );
}
