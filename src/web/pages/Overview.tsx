import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Card, Empty, ErrorState, Input, Loading, MarketplaceMark, PageHeader, STATUS_COLOR, Tabs } from '../components/ui';
import { AreaChart, BarChart, Donut, HBars } from '../components/charts';
import { Icon } from '../components/Icon';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import { useQuery } from '../lib/hooks';
import { ago, dayLabel, money, num } from '../lib/format';
import { MP_COLORS, mpName } from '../lib/marketplaces';

export type RangeKey = 'today' | 'yesterday' | '7d' | '30d' | 'custom';
export function RangePicker({ value, onChange, from, to, setFrom, setTo }: { value: RangeKey; onChange: (v: RangeKey) => void; from: string; to: string; setFrom: (s: string) => void; setTo: (s: string) => void }) {
  const { t } = useI18n();
  return (
    <div className="mb-5 flex flex-wrap items-center gap-3">
      <Tabs value={value} onChange={onChange} items={(['today', 'yesterday', '7d', '30d', 'custom'] as RangeKey[]).map((r) => ({ id: r, label: t(`range.${r}` as any) }))} />
      {value === 'custom' && <div className="mb-4 flex items-center gap-2"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" /><span className="text-muted">→</span><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" /></div>}
    </div>
  );
}
export const rangeQuery = (r: RangeKey, from: string, to: string) => (r === 'custom' ? `range=custom&from=${from}&to=${to}` : `range=${r}`);

const today = () => new Date().toISOString().slice(0, 10);

export function Overview() {
  const { t, tx, intl } = useI18n(); const { me } = useAuth();
  const [range, setRange] = useState<RangeKey>('today'); const [from, setFrom] = useState(today()); const [to, setTo] = useState(today());
  const q = useQuery<any>(`/api/analytics/overview?${rangeQuery(range, from, to)}`, { poll: 60_000 });
  const cur = me?.business?.currency ?? 'SAR';
  const d = q.data;

  if (q.loading && !d) return <><PageHeader title={t('nav.overview')} /><Loading /></>;
  if (q.error && !d) return <><PageHeader title={t('nav.overview')} /><ErrorState error={q.error} onRetry={q.reload} /></>;
  if (!d) return null;

  if (!d.hasConnections) return (
    <>
      <PageHeader title={t('nav.overview')} />
      <Card className="overflow-hidden">
        <div className="grid items-center gap-8 bg-gradient-to-br from-mint to-white p-6 sm:p-10 md:grid-cols-[1.2fr_1fr]">
          <div>
            <Badge tone="green">{t('overview.firstUse')}</Badge>
            <h2 className="mt-3 text-2xl font-semibold tracking-tight text-forest sm:text-3xl">{t('overview.emptyTitle')}</h2>
            <p className="mt-2 max-w-lg text-muted">{t('overview.emptyText')}</p>
            <div className="mt-6 flex flex-wrap gap-3"><Link to="/branches"><Button variant="secondary" icon="pin">{t('overview.stepBranch')}</Button></Link><Link to="/marketplaces?wizard=1"><Button icon="plug">{t('overview.stepConnect')}</Button></Link></div>
          </div>
          <ol className="space-y-3">
            {(['overview.s1', 'overview.s2', 'overview.s3'] as const).map((k, i) => <li key={k} className="flex items-center gap-3 rounded-2xl bg-white p-3.5 shadow-sm"><span className="grid size-8 place-items-center rounded-full bg-forest text-sm font-bold text-white">{i + 1}</span><span className="text-sm">{t(k)}</span></li>)}
          </ol>
        </div>
      </Card>
    </>
  );

  const k = d.kpis;
  const tiles: { label: string; value: string; color: string; icon: string; to?: string }[] = [
    { label: t('kpi.orders'), value: num(k.orders, intl), color: '#123c32', icon: 'receipt', to: '/orders' },
    { label: t('kpi.sales'), value: money(k.sales, cur, intl), color: '#16845b', icon: 'chart' },
    { label: t('kpi.new'), value: num(k.new, intl), color: STATUS_COLOR.new, icon: 'zap', to: '/orders?status=new' },
    { label: t('kpi.preparing'), value: num(k.preparing, intl), color: STATUS_COLOR.preparing, icon: 'clock', to: '/orders?status=preparing' },
    { label: t('kpi.ready'), value: num(k.ready, intl), color: STATUS_COLOR.ready, icon: 'box', to: '/orders?status=ready' },
    { label: t('kpi.completed'), value: num(k.completed, intl), color: STATUS_COLOR.completed, icon: 'check', to: '/orders?status=completed' },
    { label: t('kpi.cancelled'), value: num(k.cancelled, intl), color: STATUS_COLOR.cancelled, icon: 'x', to: '/orders?status=cancelled' },
    { label: t('kpi.delayed'), value: num(k.delayed, intl), color: STATUS_COLOR.delayed, icon: 'alert', to: '/orders?status=delayed' }
  ];
  const daily = (d.daily as any[]).map((x) => ({ label: dayLabel(x.day, intl), value: x.sales }));
  const statusData = (d.statusDistribution as any[]).map((s) => ({ label: tx(`status.${s.status}`), value: s.n, color: STATUS_COLOR[s.status] ?? '#999' }));
  const dp = d.deliveryPerformance;

  return (
    <>
      <PageHeader title={t('nav.overview')} subtitle={me?.business?.name} actions={<Button variant="secondary" size="sm" icon="refresh" onClick={q.reload}>{t('common.refresh')}</Button>} />
      <RangePicker value={range} onChange={setRange} from={from} to={to} setFrom={setFrom} setTo={setTo} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {tiles.map((x) => {
          const inner = (<><div className="flex items-center justify-between"><span className="text-xs font-medium text-muted sm:text-sm">{x.label}</span><span className="grid size-8 place-items-center rounded-lg" style={{ background: x.color + '1a', color: x.color }}><Icon name={x.icon} className="size-4" /></span></div><div className="mt-2 truncate text-xl font-semibold tabular-nums sm:text-2xl" style={{ color: x.color === '#123c32' ? undefined : x.color }}>{x.value}</div></>);
          return x.to ? <Link key={x.label} to={x.to} className="card p-4 transition-shadow hover:shadow-md">{inner}</Link> : <Card key={x.label} className="p-4">{inner}</Card>;
        })}
      </div>

      <h2 className="mb-3 mt-8 text-base font-semibold text-forest">{t('overview.marketplaces')}</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {(d.marketplaceCards as any[]).map((c) => {
          const bad = c.status === 'error' || c.status === 'expired';
          return (
            <Card key={c.id} className="p-4">
              <div className="flex items-start gap-3">
                <MarketplaceMark name={mpName(c.marketplaceId)} color={MP_COLORS[c.marketplaceId] ?? '#16845B'} />
                <div className="min-w-0 flex-1"><div className="truncate font-semibold">{c.name}</div><div className="text-xs text-muted">{tx(`method.${c.method}`)}</div></div>
                <Badge tone={c.status === 'active' ? 'green' : bad ? 'red' : 'amber'} dot>{tx(`conn.${c.status}`)}</Badge>
              </div>
              <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-soft p-2"><dt className="text-[11px] text-muted">{t('mp.branches')}</dt><dd className="font-semibold tabular-nums">{c.branches}</dd></div>
                <div className="rounded-xl bg-soft p-2"><dt className="text-[11px] text-muted">{t('mp.orders')}</dt><dd className="font-semibold tabular-nums">{c.orders}</dd></div>
                <div className="rounded-xl bg-soft p-2"><dt className="truncate text-[11px] text-muted">{t('mp.sales')}</dt><dd className="truncate text-sm font-semibold tabular-nums">{money(c.sales, cur, intl)}</dd></div>
              </dl>
              <div className="mt-3 flex items-center justify-between text-xs text-muted">
                <span>{t('mp.lastSync')}: {c.lastSuccessAt ? ago(c.lastSuccessAt, intl) : t('mp.never')}</span>
                <span className={c.errorCount ? 'font-medium text-st-cancel' : ''}>{t('mp.errors')}: {c.errorCount}</span>
              </div>
            </Card>
          );
        })}
      </div>

      <div className="mt-8 grid gap-4 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2"><h3 className="mb-4 text-sm font-semibold">{t('chart.dailySales')}</h3>{daily.length ? <AreaChart data={daily} format={(n) => money(n, cur, intl)} label={t('chart.dailySales')} /> : <Empty icon="chart" title={t('common.noData')} />}</Card>
        <Card className="p-5"><h3 className="mb-4 text-sm font-semibold">{t('chart.status')}</h3>{statusData.length ? <Donut data={statusData} total={k.orders} centerLabel={t('kpi.orders')} label={t('chart.status')} /> : <Empty icon="chart" title={t('common.noData')} />}</Card>
        <Card className="p-5"><h3 className="mb-4 text-sm font-semibold">{t('chart.byMarketplace')}</h3>{(d.byMarketplace as any[]).length ? <BarChart data={(d.byMarketplace as any[]).map((m) => ({ label: mpName(m.marketplace_id), value: m.orders, color: MP_COLORS[m.marketplace_id] ?? '#16845B' }))} format={(n) => num(n, intl)} label={t('chart.byMarketplace')} /> : <Empty icon="chart" title={t('common.noData')} />}</Card>
        <Card className="p-5">
          <h3 className="mb-4 text-sm font-semibold">{t('chart.delivery')}</h3>
          <dl className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-soft p-4"><dt className="text-xs text-muted">{t('delivery.avgPrep')}</dt><dd className="mt-1 text-2xl font-semibold tabular-nums text-forest">{dp.avgPrepMinutes === null ? '—' : `${num(dp.avgPrepMinutes, intl)} ${t('common.min')}`}</dd><dd className="text-[11px] text-muted">{t('common.samples', { n: dp.prepSamples })}</dd></div>
            <div className="rounded-2xl bg-soft p-4"><dt className="text-xs text-muted">{t('delivery.avgDelivery')}</dt><dd className="mt-1 text-2xl font-semibold tabular-nums text-forest">{dp.avgDeliveryMinutes === null ? '—' : `${num(dp.avgDeliveryMinutes, intl)} ${t('common.min')}`}</dd><dd className="text-[11px] text-muted">{t('common.samples', { n: dp.deliverySamples })}</dd></div>
          </dl>
          <p className="mt-3 text-xs text-muted">{t('delivery.measuredNote')}</p>
        </Card>
        <Card className="p-5"><h3 className="mb-4 text-sm font-semibold">{t('chart.avgOrder')}</h3><div className="text-3xl font-semibold tabular-nums text-forest">{money(k.avgOrderValue, cur, intl)}</div><p className="mt-1 text-xs text-muted">{t('chart.avgOrderNote')}</p></Card>
        <Card className="p-5 lg:col-span-3"><h3 className="mb-4 text-sm font-semibold">{t('chart.topProducts')}</h3>{(d.topProducts as any[]).length ? <HBars data={(d.topProducts as any[]).map((p) => ({ label: p.name, value: p.qty, sub: money(p.revenue, cur, intl) }))} format={(n) => `${num(n, intl)} ×`} /> : <Empty icon="box" title={t('common.noData')} />}</Card>
      </div>
    </>
  );
}
