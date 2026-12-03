import { useRef, useState } from 'react';
import { Badge, Button, Card, Confirm, Drawer, Empty, ErrorState, Field, Input, Loading, MarketplaceMark, Modal, Notice, PageHeader, Select, Table, Td, Th, Toggle, useErrorText, useToast } from '../components/ui';
import { Icon } from '../components/Icon';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import { useDebounced, useQuery } from '../lib/hooks';
import { DEL, PATCH, POST } from '../lib/api';
import { money, parseCsv } from '../lib/format';
import { MP_COLORS } from '../lib/marketplaces';

export function ProductsPage() {
  const { t, tx, intl } = useI18n(); const { me, can } = useAuth(); const toast = useToast(); const errText = useErrorText();
  const [q, setQ] = useState(''); const dq = useDebounced(q); const [branch, setBranch] = useState('');
  const r = useQuery<any>(`/api/products?q=${encodeURIComponent(dq)}${branch ? `&branch=${branch}` : ''}`); const branches = useQuery<any>('/api/branches');
  const [edit, setEdit] = useState<any | null>(null); const [imp, setImp] = useState(false); const [map, setMap] = useState<any | null>(null); const [del, setDel] = useState<any | null>(null);
  const manage = can('products.manage'); const list = r.data?.products ?? []; const cur = me?.business?.currency ?? 'SAR';
  const toggle = async (p: any, v: boolean) => {
    try { const res = await PATCH(`/api/products/${p.id}`, { available: v }); const bad = (res.sync ?? []).filter((s: any) => s.state === 'failed'); if (bad.length) toast(t('pr.syncFailed'), 'err'); else if ((res.sync ?? []).some((s: any) => s.state === 'not_supported')) toast(t('pr.localOnly')); r.reload(); } catch (e) { toast(errText(e), 'err'); }
  };
  return (
    <>
      <PageHeader title={t('nav.products')} subtitle={t('pr.subtitle')} actions={manage && <><Button variant="secondary" icon="download" onClick={() => setImp(true)}>{t('pr.import')}</Button><Button icon="plus" onClick={() => setEdit({})}>{t('pr.add')}</Button></>} />
      <div className="mb-4 flex flex-wrap gap-2"><div className="relative min-w-52 flex-1 sm:max-w-sm"><Icon name="search" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" /><Input className="ps-9" placeholder={t('pr.search')} value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Select className="w-auto" value={branch} onChange={(e) => setBranch(e.target.value)}><option value="">{t('common.allBranches')}</option>{(branches.data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></div>
      <Notice tone="info">{t('pr.syncNote')}</Notice><div className="h-4" />
      <Card>
        {r.loading && !r.data ? <Loading /> : r.error && !r.data ? <ErrorState error={r.error} onRetry={r.reload} /> : list.length === 0 ? <Empty icon="box" title={t('pr.empty')} text={t('pr.emptyText')} action={manage && <Button icon="plus" onClick={() => setEdit({})}>{t('pr.add')}</Button>} /> : (
          <Table><thead><tr><Th>{t('pr.name')}</Th><Th>{t('pr.category')}</Th><Th>{t('pr.price')}</Th><Th>{t('pr.marketplaces')}</Th><Th>{t('pr.available')}</Th><Th /></tr></thead>
            <tbody>{list.map((p: any) => (
              <tr key={p.id}><Td><div className="font-medium">{p.name}</div><div className="text-xs text-muted">{p.sku ?? ''}{p.branchName ? ` · ${p.branchName}` : ''}</div></Td><Td className="text-muted">{p.category ?? '—'}</Td><Td className="tabular-nums">{money(p.price, cur, intl)}</Td>
                <Td><div className="flex flex-wrap gap-1">{p.mappings.length ? p.mappings.map((m: any) => <span key={m.id} title={`${m.externalProductId} · ${tx(`sync.${m.syncState}`)}`}><MarketplaceMark name={m.marketplaceId} color={MP_COLORS[m.marketplaceId]} className="size-6 text-[10px]" /></span>) : <span className="text-xs text-muted">—</span>}</div></Td>
                <Td><Toggle checked={p.available} disabled={!manage} onChange={(v) => toggle(p, v)} label={p.available ? t('pr.in') : t('pr.out')} /></Td>
                <Td className="text-end">{manage && <><button className="rounded-lg p-2 text-muted hover:bg-black/5" aria-label={t('pr.mappings')} onClick={() => setMap(p)}><Icon name="link" className="size-4" /></button><button className="rounded-lg p-2 text-muted hover:bg-black/5" aria-label={t('common.edit')} onClick={() => setEdit(p)}><Icon name="edit" className="size-4" /></button><button className="rounded-lg p-2 text-muted hover:bg-black/5" aria-label={t('common.delete')} onClick={() => setDel(p)}><Icon name="trash" className="size-4" /></button></>}</Td></tr>))}</tbody></Table>)}
      </Card>
      {edit && <ProductForm p={edit} branches={branches.data?.branches ?? []} onClose={(c) => { setEdit(null); if (c) r.reload(); }} />}
      {imp && <ImportModal onClose={(c) => { setImp(false); if (c) r.reload(); }} />}
      {map && <MappingDrawer id={map.id} onClose={() => { setMap(null); r.reload(); }} />}
      {del && <Confirm danger title={t('common.delete')} message={t('pr.deleteWarn', { name: del.name })} onClose={() => setDel(null)} onConfirm={async () => { try { await DEL(`/api/products/${del.id}`); r.reload(); } catch (e) { toast(errText(e), 'err'); } }} />}
    </>
  );
}
function ProductForm({ p, branches, onClose }: { p: any; branches: any[]; onClose: (c?: boolean) => void }) {
  const { t } = useI18n(); const errText = useErrorText(); const [f, setF] = useState({ name: p.name ?? '', sku: p.sku ?? '', category: p.category ?? '', price: String(p.price ?? ''), branchId: p.branchId ?? '' }); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string>();
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = async () => { setBusy(true); setErr(undefined); const body = { name: f.name, sku: f.sku || undefined, category: f.category || undefined, price: f.price === '' ? 0 : Number(f.price), branchId: f.branchId || undefined };
    try { p.id ? await PATCH(`/api/products/${p.id}`, body) : await POST('/api/products', body); onClose(true); } catch (e) { setErr(errText(e)); } finally { setBusy(false); } };
  return (
    <Modal title={p.id ? t('pr.edit') : t('pr.add')} onClose={() => onClose()} footer={<><Button variant="secondary" onClick={() => onClose()}>{t('common.cancel')}</Button><Button loading={busy} onClick={save}>{t('common.save')}</Button></>}>
      <div className="space-y-3"><Field label={t('pr.name')}><Input value={f.name} onChange={set('name')} /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="SKU"><Input value={f.sku} onChange={set('sku')} dir="ltr" /></Field><Field label={t('pr.category')}><Input value={f.category} onChange={set('category')} /></Field></div>
        <div className="grid grid-cols-2 gap-3"><Field label={t('pr.price')}><Input type="number" min="0" step="0.01" value={f.price} onChange={set('price')} dir="ltr" /></Field>
          <Field label={t('pr.branch')}><Select value={f.branchId} onChange={set('branchId')}><option value="">{t('common.allBranches')}</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Field></div>
        {err && <Notice tone="error">{err}</Notice>}</div>
    </Modal>
  );
}
function ImportModal({ onClose }: { onClose: (c?: boolean) => void }) {
  const { t } = useI18n(); const errText = useErrorText(); const ref = useRef<HTMLInputElement>(null); const [rows, setRows] = useState<any[]>([]); const [busy, setBusy] = useState(false); const [res, setRes] = useState<any>(); const [err, setErr] = useState<string>();
  const run = async () => { setBusy(true); setErr(undefined); try { setRes(await POST('/api/products/import', { rows })); } catch (e) { setErr(errText(e)); } finally { setBusy(false); } };
  return (
    <Modal title={t('pr.import')} onClose={() => onClose(!!res)} footer={res ? <Button onClick={() => onClose(true)}>{t('common.done')}</Button> : <><Button variant="secondary" onClick={() => onClose()}>{t('common.cancel')}</Button><Button loading={busy} disabled={!rows.length} onClick={run}>{t('pr.importN', { n: rows.length })}</Button></>}>
      <div className="space-y-3"><p className="text-sm text-muted">{t('pr.importHelp')}</p><code className="block rounded-xl bg-soft p-3 text-xs" dir="ltr">name,sku,category,price</code>
        <input ref={ref} type="file" accept=".csv,text/csv" className="text-sm" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setRows(parseCsv(await f.text())); }} />
        {rows.length > 0 && !res && <p className="text-sm">{t('pr.rowsFound', { n: rows.length })}</p>}
        {res && <Notice tone={res.errors.length ? 'warn' : 'ok'} title={t('pr.imported', { n: res.created })}>{res.errors.slice(0, 5).map((x: string) => <div key={x}>{x}</div>)}</Notice>}
        {err && <Notice tone="error">{err}</Notice>}</div>
    </Modal>
  );
}
function MappingDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, tx } = useI18n(); const errText = useErrorText(); const toast = useToast(); const r = useQuery<any>('/api/products'); const conns = useQuery<any>('/api/connections');
  const p = (r.data?.products ?? []).find((x: any) => x.id === id); const [conn, setConn] = useState(''); const [ext, setExt] = useState('');
  const add = async () => { try { await POST(`/api/products/${id}/mappings`, { connectionId: conn, externalProductId: ext }); setExt(''); r.reload(); } catch (e) { toast(errText(e), 'err'); } };
  const cs = (conns.data?.connections ?? []).filter((c: any) => c.method !== 'manual' || true);
  return (
    <Drawer title={`${t('pr.mappings')} — ${p?.name ?? ''}`} onClose={onClose}>
      <p className="mb-4 text-sm text-muted">{t('pr.mapHelp')}</p>
      <ul className="mb-5 space-y-2">{(p?.mappings ?? []).map((m: any) => <li key={m.id} className="flex items-center gap-3 rounded-xl bg-soft p-3 text-sm"><MarketplaceMark name={m.marketplaceId} color={MP_COLORS[m.marketplaceId]} className="size-8 text-xs" /><div className="min-w-0 flex-1"><code dir="ltr" className="text-xs">{m.externalProductId}</code><div className="text-xs text-muted">{tx(`sync.${m.syncState}`)}{m.syncError ? ` — ${m.syncError}` : ''}</div></div><button className="rounded-lg p-1.5 text-muted hover:bg-black/5" aria-label={t('common.remove')} onClick={async () => { await DEL(`/api/product-mappings/${m.id}`); r.reload(); }}><Icon name="x" className="size-4" /></button></li>)}</ul>
      <div className="space-y-3 rounded-2xl border border-line p-4"><Field label={t('pr.connection')}><Select value={conn} onChange={(e) => setConn(e.target.value)}><option value="">—</option>{cs.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        <Field label={t('pr.externalId')}><Input value={ext} onChange={(e) => setExt(e.target.value)} dir="ltr" /></Field><Button disabled={!conn || !ext} onClick={add} icon="plus">{t('pr.addMapping')}</Button></div>
    </Drawer>
  );
}
