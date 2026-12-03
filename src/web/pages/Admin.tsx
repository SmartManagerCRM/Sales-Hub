import { useState } from 'react';
import { Badge, Button, Card, Confirm, Copyable, ErrorState, Field, Input, Loading, Modal, Notice, PageHeader, Table, Tabs, Td, Textarea, Th, Toggle, useErrorText, useToast } from '../components/ui';
import { useI18n } from '../i18n';
import { useQuery } from '../lib/hooks';
import { PATCH, POST } from '../lib/api';
import { ago, num } from '../lib/format';

type Tab = 'overview' | 'businesses' | 'licenses' | 'connections' | 'errors' | 'marketplaces' | 'settings';
const tone = (s: string) => (['active', 'unused'].includes(s) ? 'green' : ['revoked', 'error', 'expired'].includes(s) ? 'red' : 'gray');

export function AdminPage() {
  const { t } = useI18n(); const [tab, setTab] = useState<Tab>('overview');
  const ids: Tab[] = ['overview', 'businesses', 'licenses', 'connections', 'errors', 'marketplaces', 'settings'];
  return (
    <>
      <PageHeader title={t('ad.title')} subtitle={t('ad.subtitle')} />
      <Tabs value={tab} onChange={setTab} items={ids.map((i) => ({ id: i, label: t(`ad.${i}` as any) }))} />
      {tab === 'overview' && <Overview />}{tab === 'businesses' && <Businesses />}{tab === 'licenses' && <Licenses />}{tab === 'connections' && <Connections />}{tab === 'errors' && <Errors />}{tab === 'marketplaces' && <Marketplaces />}{tab === 'settings' && <Settings />}
    </>
  );
}
function Overview() {
  const { t, intl } = useI18n(); const q = useQuery<any>('/api/admin/overview'); const d = q.data;
  if (!d) return q.error ? <ErrorState error={q.error} onRetry={q.reload} /> : <Loading />;
  const L = d.limits; const bar = (v: number, max: number) => <div className="h-2 overflow-hidden rounded-full bg-gray-200"><div className="h-full bg-brand" style={{ width: `${Math.min(100, (v / max) * 100)}%` }} /></div>;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[[t('ad.orders24h'), d.orders24h], [t('ad.errors24h'), d.errors24h], [t('ad.totalRows'), d.totalRows], [t('ad.dbSize'), d.dbBytes != null ? `${(d.dbBytes / 1024 / 1024).toFixed(2)} MB` : '—']].map(([l, v]) => <Card key={String(l)} className="p-4"><div className="text-xs text-muted">{l}</div><div className="mt-1 text-2xl font-semibold tabular-nums">{typeof v === 'number' ? num(v, intl) : v}</div></Card>)}</div>
      <Card className="space-y-3 p-5"><h3 className="font-semibold">{t('ad.freeTier')}</h3>
        <div><div className="mb-1 flex justify-between text-sm"><span>{t('ad.d1Storage')}</span><span className="text-muted">{d.dbBytes != null ? (d.dbBytes / 1024 ** 2).toFixed(2) : '—'} MB / 5 GB</span></div>{bar(d.dbBytes ?? 0, L.d1StorageBytes)}</div>
        <Notice tone="info">{d.note}</Notice></Card>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-5"><h3 className="mb-3 font-semibold">{t('ad.licenses')}</h3>{d.licenses.map((x: any) => <div key={x.status} className="flex justify-between py-1 text-sm"><Badge tone={tone(x.status)}>{x.status}</Badge><b>{x.n}</b></div>)}</Card>
        <Card className="p-5"><h3 className="mb-3 font-semibold">{t('ad.connections')}</h3>{d.connections.map((x: any) => <div key={x.status} className="flex justify-between py-1 text-sm"><Badge tone={tone(x.status)}>{x.status}</Badge><b>{x.n}</b></div>)}</Card>
        <Card className="p-5"><h3 className="mb-3 font-semibold">{t('ad.tables')}</h3><div className="grid grid-cols-2 gap-x-4 text-sm">{d.tables.map((x: any) => <div key={x.t} className="flex justify-between py-0.5"><span className="truncate text-muted">{x.t}</span><b className="tabular-nums">{x.n}</b></div>)}</div></Card>
      </div>
    </div>
  );
}
function Businesses() {
  const { t, intl } = useI18n(); const q = useQuery<any>('/api/admin/businesses'); const [link, setLink] = useState<string>(); const toast = useToast(); const errText = useErrorText();
  if (!q.data) return q.error ? <ErrorState error={q.error} onRetry={q.reload} /> : <Loading />;
  return (<>{link && <div className="mb-4"><Notice tone="ok" title={t('ad.resetLink')}><Copyable value={link} /></Notice></div>}
    <Card><Table><thead><tr><Th>{t('li.business')}</Th><Th>{t('ad.owner')}</Th><Th>{t('ad.licenses')}</Th><Th>{t('ad.users')}</Th><Th>{t('nav.marketplaces')}</Th><Th>{t('nav.orders')}</Th><Th /></tr></thead>
      <tbody>{q.data.businesses.map((b: any) => <tr key={b.id}><Td><div className="font-medium">{b.name}</div><div className="text-xs text-muted">{b.city} · {ago(b.created_at, intl)}</div></Td><Td className="text-muted" dir="ltr">{b.owner_email}</Td><Td>{b.license_status ? <Badge tone={tone(b.license_status)}>{b.license_status} …{b.key_hint}</Badge> : '—'}</Td><Td>{b.users}</Td><Td>{b.connections}</Td><Td>{b.orders}</Td>
        <Td className="text-end"><Button size="sm" variant="ghost" onClick={async () => { try { setLink((await POST('/api/admin/users/reset-link', { email: b.owner_email })).link); } catch (e) { toast(errText(e), 'err'); } }}>{t('ad.resetLinkBtn')}</Button></Td></tr>)}</tbody></Table></Card></>);
}
function Licenses() {
  const { t, intl } = useI18n(); const q = useQuery<any>('/api/admin/licenses'); const [keys, setKeys] = useState<string[]>(); const [mk, setMk] = useState(false); const toast = useToast(); const errText = useErrorText(); const [conf, setConf] = useState<{ l: any; kind: string } | null>(null);
  const upd = async (id: string, body: any) => { try { await PATCH(`/api/admin/licenses/${id}`, body); q.reload(); } catch (e) { toast(errText(e), 'err'); } };
  if (!q.data) return q.error ? <ErrorState error={q.error} onRetry={q.reload} /> : <Loading />;
  return (<>
    <div className="mb-4 flex justify-end"><Button icon="plus" onClick={() => setMk(true)}>{t('ad.issue')}</Button></div>
    {keys && <div className="mb-4"><Notice tone="warn" title={t('ad.keysOnce')}>{keys.map((k) => <div key={k} className="mt-2"><Copyable value={k} /></div>)}</Notice></div>}
    <Card><Table><thead><tr><Th>{t('li.key')}</Th><Th>{t('dr.status')}</Th><Th>{t('li.business')}</Th><Th>{t('ad.limits')}</Th><Th>{t('ad.issuedTo')}</Th><Th /></tr></thead>
      <tbody>{q.data.licenses.map((l: any) => <tr key={l.id}><Td className="font-mono text-xs" dir="ltr">…{l.key_hint}</Td><Td><Badge tone={tone(l.status)}>{l.status}</Badge></Td><Td>{l.business_name ?? '—'}</Td><Td className="text-xs text-muted">{l.max_branches}/{l.max_users}/{l.max_devices}</Td><Td className="text-xs text-muted" dir="ltr">{l.issued_to_email ?? '—'}</Td>
        <Td className="text-end"><div className="flex justify-end gap-1">{l.status === 'revoked' ? <Button size="sm" variant="ghost" onClick={() => upd(l.id, { status: 'active' })}>{t('ad.reactivate')}</Button> : <Button size="sm" variant="ghost" onClick={() => setConf({ l, kind: 'revoke' })}>{t('ad.revoke')}</Button>}{l.business_name && <Button size="sm" variant="ghost" onClick={() => setConf({ l, kind: 'unbind' })}>{t('ad.unbind')}</Button>}</div></Td></tr>)}</tbody></Table></Card>
    {mk && <IssueModal onClose={(k) => { setMk(false); if (k) { setKeys(k); q.reload(); } }} />}
    {conf && <Confirm danger title={t(`ad.${conf.kind}` as any)} message={t(`ad.${conf.kind}Warn` as any)} onClose={() => setConf(null)} onConfirm={() => upd(conf.l.id, conf.kind === 'revoke' ? { status: 'revoked' } : { unbind: true })} />}</>);
}
function IssueModal({ onClose }: { onClose: (keys?: string[]) => void }) {
  const { t } = useI18n(); const errText = useErrorText(); const [f, setF] = useState({ count: '1', maxBranches: '3', maxUsers: '10', maxDevices: '10', issuedToEmail: '', notes: '' }); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string>(); const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const go = async () => { setBusy(true); try { const r = await POST('/api/admin/licenses', { count: Number(f.count), maxBranches: Number(f.maxBranches), maxUsers: Number(f.maxUsers), maxDevices: Number(f.maxDevices), issuedToEmail: f.issuedToEmail || undefined, notes: f.notes || undefined }); onClose(r.keys); } catch (e) { setErr(errText(e)); } finally { setBusy(false); } };
  return (<Modal title={t('ad.issue')} onClose={() => onClose()} footer={<><Button variant="secondary" onClick={() => onClose()}>{t('common.cancel')}</Button><Button loading={busy} onClick={go}>{t('ad.issue')}</Button></>}>
    <div className="grid grid-cols-2 gap-3"><Field label={t('ad.count')}><Input type="number" min="1" max="20" value={f.count} onChange={set('count')} dir="ltr" /></Field><Field label={t('li.branches')}><Input type="number" min="1" value={f.maxBranches} onChange={set('maxBranches')} dir="ltr" /></Field><Field label={t('li.users')}><Input type="number" min="1" value={f.maxUsers} onChange={set('maxUsers')} dir="ltr" /></Field><Field label={t('li.devices')}><Input type="number" min="1" value={f.maxDevices} onChange={set('maxDevices')} dir="ltr" /></Field>
      <Field className="col-span-2" label={t('ad.issuedTo')}><Input type="email" value={f.issuedToEmail} onChange={set('issuedToEmail')} dir="ltr" /></Field><Field className="col-span-2" label={t('su.notes')}><Input value={f.notes} onChange={set('notes')} /></Field></div>{err && <div className="mt-3"><Notice tone="error">{err}</Notice></div>}</Modal>);
}
function Connections() {
  const { t, intl } = useI18n(); const q = useQuery<any>('/api/admin/connections');
  if (!q.data) return q.error ? <ErrorState error={q.error} onRetry={q.reload} /> : <Loading />;
  return <Card><Table><thead><tr><Th>{t('li.business')}</Th><Th>{t('nav.marketplaces')}</Th><Th>{t('dr.status')}</Th><Th>{t('mp.errors')}</Th><Th>{t('mp.lastSync')}</Th><Th>{t('mp.lastError')}</Th></tr></thead>
    <tbody>{q.data.connections.map((c: any) => <tr key={c.id}><Td>{c.business_name}</Td><Td>{c.marketplace_id} · {c.method}</Td><Td><Badge tone={tone(c.status)}>{c.status}</Badge></Td><Td>{c.error_count}</Td><Td className="text-muted">{c.last_success_at ? ago(c.last_success_at, intl) : '—'}</Td><Td className="max-w-xs truncate text-xs text-muted">{c.last_error ?? ''}</Td></tr>)}</tbody></Table></Card>;
}
function Errors() {
  const { t, intl } = useI18n(); const q = useQuery<any>('/api/admin/errors');
  if (!q.data) return q.error ? <ErrorState error={q.error} onRetry={q.reload} /> : <Loading />;
  return <Card><ul className="divide-y divide-line">{q.data.errors.length === 0 ? <li className="p-6 text-center text-sm text-muted">{t('common.noData')}</li> : q.data.errors.map((e: any) => <li key={e.id} className="p-3 text-sm"><div className="flex items-center gap-2"><Badge tone={e.level === 'error' ? 'red' : 'amber'}>{e.level}</Badge><b>{e.event}</b><span className="text-muted">{e.business_name}</span><span className="ms-auto text-xs text-muted">{ago(e.created_at, intl)}</span></div><p className="mt-1 break-words text-xs text-muted" dir="ltr">{e.message}</p></li>)}</ul></Card>;
}
function Marketplaces() {
  const { t } = useI18n(); const q = useQuery<any>('/api/admin/marketplaces'); const [edit, setEdit] = useState<any>(null); const [add, setAdd] = useState(false); const toast = useToast(); const errText = useErrorText();
  if (!q.data) return q.error ? <ErrorState error={q.error} onRetry={q.reload} /> : <Loading />;
  return (<><Notice tone="info">{t('ad.mpHelp')}</Notice><div className="my-4 flex justify-end"><Button icon="plus" onClick={() => setAdd(true)}>{t('ad.addMarketplace')}</Button></div>
    <div className="grid gap-3 lg:grid-cols-2">{q.data.marketplaces.map((m: any) => <Card key={m.id} className="p-4"><div className="flex items-center gap-3"><span className="size-3 rounded-full" style={{ background: m.color }} /><b>{m.name}</b><span className="text-xs text-muted">{m.id} · {m.country}</span><span className="ms-auto"><Toggle checked={m.enabled} onChange={async (v) => { try { await PATCH(`/api/admin/marketplaces/${m.id}`, { enabled: v }); q.reload(); } catch (e) { toast(errText(e), 'err'); } }} /></span></div>
      <div className="mt-2 flex items-center justify-between text-xs text-muted"><span>{Object.keys(m.config.endpoints ?? {}).length ? `${Object.keys(m.config.endpoints).length} endpoints` : t('mp.specMissing')}</span><span>{m.connections} {t('ad.connections')}</span></div><Button className="mt-3" size="sm" variant="secondary" onClick={() => setEdit(m)}>{t('ad.editSpec')}</Button></Card>)}</div>
    {edit && <SpecModal m={edit} onClose={(c) => { setEdit(null); if (c) q.reload(); }} />}{add && <AddMp onClose={(c) => { setAdd(false); if (c) q.reload(); }} />}</>);
}
function SpecModal({ m, onClose }: { m: any; onClose: (c?: boolean) => void }) {
  const { t } = useI18n(); const errText = useErrorText(); const [json, setJson] = useState(JSON.stringify(m.config ?? {}, null, 2)); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string>();
  const save = async () => { let c: any; try { c = JSON.parse(json); } catch { setErr(t('su.badJson')); return; } setBusy(true); try { await PATCH(`/api/admin/marketplaces/${m.id}`, { config: c }); onClose(true); } catch (e) { setErr(errText(e)); } finally { setBusy(false); } };
  return <Modal wide title={`${m.name} — ${t('ad.editSpec')}`} onClose={() => onClose()} footer={<><Button variant="secondary" onClick={() => onClose()}>{t('common.cancel')}</Button><Button loading={busy} onClick={save}>{t('common.save')}</Button></>}><div className="space-y-3"><Notice tone="warn">{t('ad.specWarn')}</Notice><Textarea rows={18} className="font-mono text-xs" dir="ltr" value={json} onChange={(e) => setJson(e.target.value)} />{err && <Notice tone="error">{err}</Notice>}</div></Modal>;
}
function AddMp({ onClose }: { onClose: (c?: boolean) => void }) {
  const { t } = useI18n(); const errText = useErrorText(); const [f, setF] = useState({ id: '', name: '', country: 'SA', color: '#16845B' }); const [err, setErr] = useState<string>(); const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  return <Modal title={t('ad.addMarketplace')} onClose={() => onClose()} footer={<><Button variant="secondary" onClick={() => onClose()}>{t('common.cancel')}</Button><Button onClick={async () => { try { await POST('/api/admin/marketplaces', f); onClose(true); } catch (e) { setErr(errText(e)); } }}>{t('common.save')}</Button></>}><div className="space-y-3"><Field label="ID" hint="a-z 0-9 -"><Input value={f.id} onChange={set('id')} dir="ltr" /></Field><Field label={t('dr.name')}><Input value={f.name} onChange={set('name')} /></Field><div className="grid grid-cols-2 gap-3"><Field label={t('ad.country')}><Input value={f.country} onChange={set('country')} maxLength={2} dir="ltr" /></Field><Field label={t('ad.color')}><Input value={f.color} onChange={set('color')} dir="ltr" /></Field></div>{err && <Notice tone="error">{err}</Notice>}</div></Modal>;
}
function Settings() {
  const { t } = useI18n(); const q = useQuery<any>('/api/admin/settings'); const toast = useToast(); const errText = useErrorText(); const [d, setD] = useState<any>(null); if (q.data && !d) setD(q.data);
  if (!d) return q.error ? <ErrorState error={q.error} onRetry={q.reload} /> : <Loading />;
  const flip = (key: 'countries' | 'currencies', i: number, v: boolean) => setD({ ...d, [key]: d[key].map((x: any, j: number) => (j === i ? { ...x, enabled: v } : x)) });
  return <div className="grid gap-4 lg:grid-cols-2">{(['countries', 'currencies'] as const).map((k) => <Card key={k} className="p-5"><h3 className="mb-3 font-semibold">{t(`ad.${k}` as any)}</h3>{(d[k] ?? []).map((x: any, i: number) => <div key={x.code} className="flex items-center justify-between py-1.5 text-sm"><span>{x.name} <span className="text-xs text-muted">{x.code}</span></span><Toggle checked={x.enabled} onChange={(v) => flip(k, i, v)} /></div>)}</Card>)}
    <div className="lg:col-span-2"><Button onClick={async () => { try { await PATCH('/api/admin/settings', { countries: d.countries, currencies: d.currencies }); toast(t('common.saved')); } catch (e) { toast(errText(e), 'err'); } }}>{t('common.save')}</Button></div></div>;
}
