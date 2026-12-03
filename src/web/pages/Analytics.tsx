import { useState } from 'react';
import { Badge, Button, Card, Empty, ErrorState, Loading, Notice, PageHeader, Select, Table, Td, Th } from '../components/ui';
import { HBars } from '../components/charts';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import { useQuery } from '../lib/hooks';
import { downloadUrl, money, num, pct } from '../lib/format';
import { mpName } from '../lib/marketplaces';
import { RangePicker, rangeQuery, type RangeKey } from './Overview';

const today = () => new Date().toISOString().slice(0, 10);

export function AnalyticsPage() {
  const { t, intl } = useI18n(); const { me, can } = useAuth();
  const [range, setRange] = useState<RangeKey>('30d'); const [from, setFrom] = useState(today()); const [to, setTo] = useState(today()); const [mp, setMp] = useState(''); const [branch, setBranch] = useState('');
  const branches = useQuery<any>('/api/branches');
  const qs = `${rangeQuery(range, from, to)}${mp ? `&marketplace=${mp}` : ''}${branch ? `&branch=${branch}` : ''}`;
  const r = useQuery<any>(`/api/analytics/reports?${qs}`); const o = useQuery<any>(`/api/analytics/overview?${qs}`);
  const cur = me?.business?.currency ?? 'SAR'; const d = r.data;
  const exp = (type: string) => downloadUrl(`/api/analytics/export?${qs}&type=${type}`);
  return (
    <>
      <PageHeader title={t('nav.analytics')} subtitle={t('an.subtitle')} />
      <RangePicker value={range} onChange={setRange} from={from} to={to} setFrom={setFrom} setTo={setTo} />
      <div className="mb-5 flex flex-wrap gap-2">
        <Select className="w-auto" value={mp} onChange={(e) => setMp(e.target.value)}><option value="">{t('an.allMarketplaces')}</option>{['hungerstation', 'mrsool', 'keeta', 'the-chefz', 'custom'].map((m) => <option key={m} value={m}>{mpName(m)}</option>)}</Select>
        <Select className="w-auto" value={branch} onChange={(e) => setBranch(e.target.value)}><option value="">{t('common.allBranches')}</option>{(branches.data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>
        <div className="ms-auto flex flex-wrap gap-2">{['orders', 'marketplaces', 'products', ...(can('analytics.financial') ? ['profitability'] : [])].map((x) => <Button key={x} size="sm" variant="secondary" icon="download" onClick={() => exp(x)}>{t(`an.export.${x}` as any)}</Button>)}</div>
      </div>
      {r.loading && !d ? <Loading /> : r.error && !d ? <ErrorState error={r.error} onRetry={r.reload} /> : d && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="p-5"><h3 className="mb-4 text-sm font-semibold">{t('an.byMarketplace')}</h3>{o.data?.byMarketplace?.length ? <HBars data={o.data.byMarketplace.map((x: any) => ({ label: mpName(x.marketplace_id), value: x.sales, sub: t('an.nOrders', { n: x.orders }) }))} format={(n) => money(n, cur, intl)} /> : <Empty icon="chart" title={t('common.noData')} />}</Card>
          <Card className="p-5"><h3 className="mb-4 text-sm font-semibold">{t('an.byBranch')}</h3>{d.byBranch.length ? <HBars data={d.byBranch.map((x: any) => ({ label: x.name, value: x.sales, sub: t('an.nOrders', { n: x.orders }) }))} format={(n) => money(n, cur, intl)} /> : <Empty icon="chart" title={t('common.noData')} />}</Card>
          <Card className="p-5"><h3 className="mb-4 text-sm font-semibold">{t('an.topProducts')}</h3>{o.data?.topProducts?.length ? <HBars data={o.data.topProducts.map((x: any) => ({ label: x.name, value: x.qty, sub: money(x.revenue, cur, intl) }))} format={(n) => num(n, intl)} /> : <Empty icon="box" title={t('common.noData')} />}</Card>
          <Card className="p-5"><h3 className="mb-4 text-sm font-semibold">{t('an.cancellations')}</h3>{d.cancelledByMarketplace.length ? <HBars color="#C2412D" data={d.cancelledByMarketplace.map((x: any) => ({ label: mpName(x.marketplace_id), value: x.n }))} format={(n) => num(n, intl)} /> : <Empty icon="check" title={t('an.noCancellations')} />}</Card>
          <Card className="lg:col-span-2"><div className="border-b border-line p-4 font-semibold">{t('an.drivers')}</div>{d.drivers.length ? <Table><thead><tr><Th>{t('dr.name')}</Th><Th>{t('an.deliveries')}</Th><Th>{t('an.avgMinutes')}</Th></tr></thead><tbody>{d.drivers.map((x: any) => <tr key={x.name}><Td className="font-medium">{x.name}</Td><Td>{x.deliveries}</Td><Td>{x.avg_minutes != null ? num(x.avg_minutes, intl, 0) : '—'}</Td></tr>)}</tbody></Table> : <Empty icon="truck" title={t('common.noData')} />}</Card>
          <Card className="lg:col-span-2"><div className="border-b border-line p-4 font-semibold">{t('an.suppliers')}</div>{d.suppliers.length ? <Table><thead><tr><Th>{t('su.name')}</Th><Th>{t('an.requests')}</Th><Th>{t('an.delivered')}</Th><Th>{t('an.failed')}</Th><Th>{t('an.fees')}</Th></tr></thead><tbody>{d.suppliers.map((x: any) => <tr key={x.name}><Td className="font-medium">{x.name}</Td><Td>{x.requests}</Td><Td>{x.delivered}</Td><Td>{x.failed}</Td><Td>{money(x.fees, cur, intl)}</Td></tr>)}</tbody></Table> : <Empty icon="truck" title={t('common.noData')} />}</Card>
          {d.profitability && (
            <Card className="lg:col-span-2"><div className="border-b border-line p-4"><div className="font-semibold">{t('an.profit')}</div><p className="mt-1 text-xs text-muted">{t('an.profitNote')}</p></div>
              {d.profitability.length ? <Table><thead><tr><Th>{t('nav.marketplaces')}</Th><Th>{t('an.orders')}</Th><Th>{t('an.gross')}</Th><Th>{t('an.commission')}</Th><Th>{t('an.deliveryCharges')}</Th><Th>{t('an.discounts')}</Th><Th>{t('an.net')}</Th><Th>{t('an.coverage')}</Th></tr></thead>
                <tbody>{d.profitability.map((x: any) => <tr key={x.marketplaceId}><Td className="font-medium">{mpName(x.marketplaceId)}</Td><Td>{x.orders}</Td><Td>{money(x.gross, cur, intl)}</Td><Td>{money(x.commission, cur, intl)}</Td><Td>{money(x.deliveryCharges, cur, intl)}</Td><Td>{money(x.discounts, cur, intl)}</Td><Td className="font-semibold">{money(x.estimatedNet, cur, intl)}</Td><Td><Badge tone={x.commissionCoverage >= 0.9 ? 'green' : 'amber'}>{pct(x.commissionCoverage, intl)}</Badge></Td></tr>)}</tbody></Table> : <Empty icon="chart" title={t('common.noData')} />}
              <div className="p-4"><Notice tone="warn">{t('an.profitWarn')}</Notice></div></Card>)}
        </div>)}
    </>
  );
}
