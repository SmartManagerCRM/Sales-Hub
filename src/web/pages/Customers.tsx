import { useState } from 'react';
import { Badge, Button, Card, Confirm, Drawer, Empty, ErrorState, Input, Loading, PageHeader, StatusBadge, Table, Td, Th, useErrorText, useToast } from '../components/ui';
import { Icon } from '../components/Icon';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import { useDebounced, useQuery } from '../lib/hooks';
import { DEL } from '../lib/api';
import { ago, dateTime, money } from '../lib/format';

export function CustomersPage() {
  const { t, intl } = useI18n(); const { me, can } = useAuth(); const [q, setQ] = useState(''); const dq = useDebounced(q); const [page, setPage] = useState(1);
  const r = useQuery<any>(`/api/customers?q=${encodeURIComponent(dq)}&page=${page}`); const [open, setOpen] = useState<string | null>(null);
  const cur = me?.business?.currency ?? 'SAR'; const list = r.data?.customers ?? [];
  return (
    <>
      <PageHeader title={t('nav.customers')} subtitle={t('cu.subtitle')} />
      <div className="relative mb-4 max-w-sm"><Icon name="search" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" /><Input className="ps-9" placeholder={t('cu.search')} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div>
      <Card>
        {r.loading && !r.data ? <Loading /> : r.error && !r.data ? <ErrorState error={r.error} onRetry={r.reload} /> : list.length === 0 ? <Empty icon="users" title={t('cu.empty')} text={t('cu.emptyText')} /> : (
          <Table><thead><tr><Th>{t('cu.name')}</Th><Th>{t('cu.phone')}</Th><Th>{t('cu.orders')}</Th><Th>{t('cu.spent')}</Th><Th>{t('cu.last')}</Th></tr></thead>
            <tbody>{list.map((c: any) => (
              <tr key={c.id} className="cursor-pointer hover:bg-soft" onClick={() => setOpen(c.id)}>
                <Td className="font-medium">{c.anonymized ? <span className="text-muted">{t('cu.anonymized')}</span> : c.name}</Td><Td dir="ltr" className="text-muted">{c.anonymized ? '—' : c.phone}</Td>
                <Td className="tabular-nums">{c.orders}</Td><Td className="tabular-nums">{money(c.spent, cur, intl)}</Td><Td className="text-muted">{ago(c.lastOrderAt, intl)}</Td></tr>))}</tbody></Table>)}
      </Card>
      <div className="mt-4 flex justify-center gap-2">{page > 1 && <Button variant="secondary" size="sm" onClick={() => setPage(page - 1)}>{t('common.prev')}</Button>}{list.length === 30 && <Button variant="secondary" size="sm" onClick={() => setPage(page + 1)}>{t('common.next')}</Button>}</div>
      {open && <CustomerDrawer id={open} canDelete={can('customers.manage')} onClose={(ch) => { setOpen(null); if (ch) r.reload(); }} />}
    </>
  );
}
function CustomerDrawer({ id, canDelete, onClose }: { id: string; canDelete: boolean; onClose: (changed?: boolean) => void }) {
  const { t, intl } = useI18n(); const { me } = useAuth(); const r = useQuery<any>(`/api/customers/${id}`); const [del, setDel] = useState(false); const toast = useToast(); const errText = useErrorText();
  const c = r.data?.customer;
  return (
    <Drawer title={c ? (c.anonymized ? t('cu.anonymized') : c.name) : t('common.loading')} onClose={() => onClose()}>
      {!c ? <Loading /> : <div className="space-y-4">
        {!c.anonymized && <p className="text-sm" dir="ltr">{c.phone}</p>}
        <h4 className="text-sm font-semibold">{t('cu.history')}</h4>
        <ul className="space-y-2">{r.data.orders.map((o: any) => <li key={o.id} className="flex items-center justify-between rounded-xl bg-soft p-3 text-sm"><div><div className="font-medium">#{o.orderNumber}</div><div className="text-xs text-muted">{dateTime(o.placedAt, me!.business!.timezone, intl)}</div></div><div className="text-end"><StatusBadge status={o.status} /><div className="mt-1 tabular-nums">{money(o.total, o.currency, intl)}</div></div></li>)}</ul>
        {canDelete && !c.anonymized && <Button variant="danger" icon="trash" onClick={() => setDel(true)}>{t('cu.anonymize')}</Button>}
      </div>}
      {del && <Confirm danger title={t('cu.anonymize')} message={t('cu.anonymizeWarn')} onClose={() => setDel(false)} onConfirm={async () => { try { await DEL(`/api/customers/${id}`); onClose(true); } catch (e) { toast(errText(e), 'err'); } }} />}
    </Drawer>
  );
}
