import { useMemo, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Avatar, Badge, Button, Card, Confirm, Copyable, ErrorState, Field, Input, Loading, Modal, Notice, Select, Table, Td, Textarea, Th, Toggle, cx, useErrorText, useToast } from '../components/ui';
import { Icon, Logo } from '../components/Icon';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import { useQuery } from '../lib/hooks';
import { PATCH, POST } from '../lib/api';
import { ago, dateTime, num } from '../lib/format';

type Section = 'overview' | 'businesses' | 'licenses' | 'connections' | 'errors' | 'marketplaces' | 'settings';
const SECTIONS: { id: Section; icon: string }[] = [
  { id: 'overview', icon: 'grid' }, { id: 'businesses', icon: 'building' }, { id: 'licenses', icon: 'key' }, { id: 'connections', icon: 'plug' },
  { id: 'errors', icon: 'alert' }, { id: 'marketplaces', icon: 'store' }, { id: 'settings', icon: 'cog' }
];
const tone = (s: string) => (['active', 'unused'].includes(s) ? 'green' : ['revoked', 'error', 'expired'].includes(s) ? 'red' : 'gray');
const PageTitle = ({ title, actions }: { title: string; actions?: ReactNode }) => <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-semibold text-forest">{title}</h1>{actions && <div className="flex flex-wrap gap-2">{actions}</div>}</div>;
const SearchBox = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => { const { t } = useI18n(); return <div className="relative w-full max-w-xs"><Icon name="search" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" /><Input className="ps-9" placeholder={t('ad.search')} value={value} onChange={(e) => onChange(e.target.value)} /></div>; };

/** Platform-admin shell: sidebar navigation, identity, way back to the business app, and sign-out. */
export function AdminPage() {
  const { t, locale, setLocale } = useI18n(); const { me, logout } = useAuth(); const nav = useNavigate(); const loc = useLocation(); const [open, setOpen] = useState(false);
  const section = (SECTIONS.find((x) => loc.pathname === `/admin/${x.id}`)?.id ?? 'overview') as Section;
  const out = () => logout().then(() => nav('/login'));
  const links = (
    <nav className="flex flex-col gap-1" aria-label={t('ad.title')}>
      {SECTIONS.map((x) => <NavLink key={x.id} to={x.id === 'overview' ? '/admin' : `/admin/${x.id}`} end onClick={() => setOpen(false)} className={() => cx('flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors', section === x.id ? 'bg-white/12 text-white' : 'text-white/70 hover:bg-white/8 hover:text-white')}><Icon name={x.icon} className="size-5" />{t(`ad.${x.id}` as any)}</NavLink>)}
    </nav>
  );
  const side = (
    <div className="flex h-full flex-col gap-6 p-4">
      <div className="flex items-center gap-3 px-1 pt-1"><Logo className="size-9" /><div className="leading-tight"><div className="text-sm font-semibold text-white">SmartManager</div><div className="text-[11px] text-white/60">{t('ad.title')}</div></div></div>
      {links}
      <div className="mt-auto space-y-2 border-t border-white/10 pt-4">
        <div className="px-1 text-xs text-white/60">{t('ad.signedInAs')}<div className="truncate text-sm font-medium text-white" dir="ltr">{me?.user?.email}</div></div>
        {me?.business && <button onClick={() => nav('/')} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-white/80 hover:bg-white/8"><Icon name="store" className="size-5" />{t('ad.backToApp')}</button>}
        <button onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-white/80 hover:bg-white/8"><Icon name="globe" className="size-5" />{locale === 'ar' ? 'English' : 'العربية'}</button>
        <button onClick={out} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-red-200 hover:bg-white/8"><Icon name="logout" className="size-5" />{t('auth.logout')}</button>
      </div>
    </div>
  );
  return (
    <div className="min-h-dvh bg-soft lg:flex">
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 bg-forest lg:block">{side}</aside>
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-line bg-white/90 px-4 py-3 backdrop-blur lg:px-8">
          <button className="rounded-lg p-2 hover:bg-soft lg:hidden" aria-label={t('ad.menu')} onClick={() => setOpen(true)}><Icon name="menu" /></button>
          <div className="font-semibold text-forest lg:hidden">{t(`ad.${section}` as any)}</div>
          <div className="ms-auto flex items-center gap-2"><span className="hidden text-sm text-muted sm:block" dir="ltr">{me?.user?.email}</span><Avatar name={me?.user?.name ?? '?'} />
            <Button size="sm" variant="secondary" icon="logout" onClick={out}>{t('auth.logout')}</Button></div>
        </header>
        <main className="mx-auto max-w-7xl p-4 lg:p-8">
          {section === 'overview' && <Overview />}{section === 'businesses' && <Businesses />}{section === 'licenses' && <Licenses />}{['connections', 'errors', 'marketplaces', 'settings'].includes(section) && <PageTitle title={t(`ad.${section}` as any)} />}{section === 'connections' && <Connections />}{section === 'errors' && <Errors />}{section === 'marketplaces' && <Marketplaces />}{section === 'settings' && <Settings />}
        </main>
      </div>
      {open && <div className="fixed inset-0 z-40 lg:hidden"><div className="absolute inset-0 bg-forest/50" onClick={() => setOpen(false)} /><div className="absolute inset-y-0 start-0 w-72 bg-forest shadow-xl">{side}</div></div>}
    </div>
  );
}

function Overview() {
  const { t, intl } = useI18n(); const q = useQuery<any>('/api/admin/overview'); const lic = useQuery<any>('/api/admin/licenses'); const biz = useQuery<any>('/api/admin/businesses'); const d = q.data;
  if (!d) return q.error ? <ErrorState error={q.error} onRetry={q.reload} /> : <Loading />;
  const L = d.limits; const n = (arr: any[] | undefined, s: string) => arr?.find((x) => x.status === s)?.n ?? 0;
  const unlicensed = (biz.data?.businesses ?? []).filter((b: any) => !b.license_status).length;
  const bar = (v: number, max: number) => <div className="h-2 overflow-hidden rounded-full bg-gray-200"><div className="h-full bg-brand" style={{ width: `${Math.min(100, (v / max) * 100)}%` }} /></div>;
  const stats: [string, number | string, string][] = [[t('ad.businessesCount'), biz.data?.businesses.length ?? '…', 'building'], [t('ad.activeLicenses'), n(d.licenses, 'active'), 'key'], [t('ad.unusedKeys'), n(d.licenses, 'unused'), 'plug'], [t('ad.unlicensed'), unlicensed, 'alert'], [t('ad.orders24h'), d.orders24h, 'receipt'], [t('ad.errors24h'), d.errors24h, 'zap']];
  return (
    <div className="space-y-5">
      <PageTitle title={t('ad.overview')} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{stats.map(([l, v, ic]) => <Card key={l} className="flex items-center gap-4 p-4"><div className="grid size-11 place-items-center rounded-xl bg-mint text-brand"><Icon name={ic} /></div><div><div className="text-xs text-muted">{l}</div><div className="text-2xl font-semibold tabular-nums">{typeof v === 'number' ? num(v, intl) : v}</div></div></Card>)}</div>
      {unlicensed > 0 && <Notice tone="warn" title={t('ad.unlicensed')}>{t('ad.autoNote')}</Notice>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-3 p-5"><h3 className="font-semibold">{t('ad.freeTier')}</h3>
          <div><div className="mb-1 flex justify-between text-sm"><span>{t('ad.d1Storage')}</span><span className="text-muted">{d.dbBytes != null ? (d.dbBytes / 1024 ** 2).toFixed(2) : '—'} MB / 5 GB</span></div>{bar(d.dbBytes ?? 0, L.d1StorageBytes)}</div>
          <p className="text-xs text-muted">{d.note}</p></Card>
        <Card className="p-5"><h3 className="mb-3 font-semibold">{t('ad.connections')}</h3>{d.connections.length === 0 ? <p className="text-sm text-muted">{t('ad.emptyList')}</p> : d.connections.map((x: any) => <div key={x.status} className="flex justify-between py-1 text-sm"><Badge tone={tone(x.status)}>{x.status}</Badge><b>{x.n}</b></div>)}</Card>
      </div>
      <Card className="p-5"><h3 className="mb-3 font-semibold">{t('ad.tables')}</h3><div className="grid grid-cols-2 gap-x-6 text-sm md:grid-cols-3 xl:grid-cols-4">{d.tables.map((x: any) => <div key={x.t} className="flex justify-between py-0.5"><span className="truncate text-muted">{x.t}</span><b className="tabular-nums">{x.n}</b></div>)}</div></Card>
    </div>
  );
}

function Businesses() {
  const { t, intl } = useI18n(); const q = useQuery<any>('/api/admin/businesses'); const lic = useQuery<any>('/api/admin/licenses'); const [link, setLink] = useState<string>(); const [find, setFind] = useState(''); const [assign, setAssign] = useState<any>(null); const toast = useToast(); const errText = useErrorText();
  const rows = useMemo(() => (q.data?.businesses ?? []).filter((b: any) => `${b.name} ${b.owner_email} ${b.city}`.toLowerCase().includes(find.toLowerCase())), [q.data, find]);
  if (!q.data) return q.error ? <ErrorState error={q.error} onRetry={q.reload} /> : <Loading />;
  const free = (lic.data?.licenses ?? []).filter((l: any) => l.status === 'unused');
  return (<>
    <PageTitle title={t('ad.businesses')} actions={<SearchBox value={find} onChange={setFind} />} />
    {link && <div className="mb-4"><Notice tone="ok" title={t('ad.resetLink')}><Copyable value={link} /></Notice></div>}
    <Card>{rows.length === 0 ? <p className="p-8 text-center text-sm text-muted">{t('ad.emptyList')}</p> : <Table><thead><tr><Th>{t('li.business')}</Th><Th>{t('ad.owner')}</Th><Th>{t('ad.licenseOf')}</Th><Th>{t('ad.users')}</Th><Th>{t('nav.orders')}</Th><Th /></tr></thead>
      <tbody>{rows.map((b: any) => <tr key={b.id}><Td><div className="font-medium">{b.name}</div><div className="text-xs text-muted">{b.city} · {ago(b.created_at, intl)}</div></Td><Td className="text-muted" dir="ltr">{b.owner_email}</Td>
        <Td>{b.license_status ? <Badge tone={tone(b.license_status)}>{b.license_status} · …{b.key_hint}</Badge> : <Badge tone="amber">{t('ad.noLicense')}</Badge>}</Td><Td>{b.users}</Td><Td>{b.orders}</Td>
        <Td className="text-end"><div className="flex justify-end gap-1">{!b.license_status && <Button size="sm" onClick={() => setAssign(b)}>{t('ad.assign')}</Button>}<Button size="sm" variant="ghost" onClick={async () => { try { setLink((await POST('/api/admin/users/reset-link', { email: b.owner_email })).link); } catch (e) { toast(errText(e), 'err'); } }}>{t('ad.resetLinkBtn')}</Button></div></Td></tr>)}</tbody></Table>}</Card>
    {assign && <AssignModal business={assign} free={free} onClose={(c) => { setAssign(null); if (c) { q.reload(); lic.reload(); } }} />}
  </>);
}
function AssignModal({ business, free, onClose }: { business: any; free: any[]; onClose: (c?: boolean) => void }) {
  const { t } = useI18n(); const errText = useErrorText(); const toast = useToast(); const [id, setId] = useState(''); const [err, setErr] = useState<string>(); const [busy, setBusy] = useState(false);
  return <Modal title={`${t('ad.assignTitle')} — ${business.name}`} onClose={() => onClose()} footer={<><Button variant="secondary" onClick={() => onClose()}>{t('common.cancel')}</Button><Button loading={busy} disabled={!id} onClick={async () => { setBusy(true); try { await POST(`/api/admin/licenses/${id}/assign`, { businessId: business.id }); toast(t('ad.assigned')); onClose(true); } catch (e) { setErr(errText(e)); } finally { setBusy(false); } }}>{t('ad.assign')}</Button></>}>
    <div className="space-y-3">{free.length === 0 ? <Notice tone="warn">{t('ad.emptyList')} — {t('ad.issue')}</Notice> : <Field label={t('ad.licenseOf')}><Select value={id} onChange={(e) => setId(e.target.value)}><option value="">—</option>{free.map((l) => <option key={l.id} value={l.id}>…{l.key_hint} · {l.max_branches}/{l.max_users}/{l.max_devices}{l.issued_to_email ? ` · ${l.issued_to_email}` : ''}</option>)}</Select></Field>}{err && <Notice tone="error">{err}</Notice>}</div></Modal>;
}

function Licenses() {
  const { t, tx, intl } = useI18n(); const q = useQuery<any>('/api/admin/licenses'); const biz = useQuery<any>('/api/admin/businesses'); const [keys, setKeys] = useState<string[]>(); const [mk, setMk] = useState(false); const toast = useToast(); const errText = useErrorText();
  const [conf, setConf] = useState<{ l: any; kind: string } | null>(null); const [filter, setFilter] = useState('all'); const [find, setFind] = useState(''); const [assign, setAssign] = useState<any>(null); const [busy, setBusy] = useState(false);
  const upd = async (id: string, body: any) => { try { await PATCH(`/api/admin/licenses/${id}`, body); q.reload(); biz.reload(); } catch (e) { toast(errText(e), 'err'); } };
  const list = q.data?.licenses ?? [];
  const rows = useMemo(() => list.filter((l: any) => (filter === 'all' || l.status === filter) && `${l.issued_to_email ?? ''} ${l.business_name ?? ''} ${l.key_hint} ${l.notes ?? ''}`.toLowerCase().includes(find.toLowerCase())), [list, filter, find]);
  if (!q.data) return q.error ? <ErrorState error={q.error} onRetry={q.reload} /> : <Loading />;
  const count = (s: string) => (s === 'all' ? list.length : list.filter((l: any) => l.status === s).length);
  return (<>
    <PageTitle title={t('ad.licenses')} actions={<><Button variant="secondary" icon="refresh" loading={busy} onClick={async () => { setBusy(true); try { const r = await POST('/api/admin/licenses/sync'); toast(t('ad.synced', { n: r.activated })); q.reload(); biz.reload(); } catch (e) { toast(errText(e), 'err'); } finally { setBusy(false); } }}>{t('ad.syncLicenses')}</Button><Button icon="plus" onClick={() => setMk(true)}>{t('ad.issue')}</Button></>} />
    <div className="mb-4"><Notice tone="info">{t('ad.autoNote')}</Notice></div>
    {keys && <div className="mb-4"><Notice tone="warn" title={t('ad.keysOnce')}>{keys.map((k) => <div key={k} className="mt-2"><Copyable value={k} /></div>)}</Notice></div>}
    <div className="mb-4 flex flex-wrap items-center gap-2">{['all', 'unused', 'active', 'revoked'].map((f) => <button key={f} onClick={() => setFilter(f)} className={cx('rounded-xl border px-3 py-1.5 text-sm font-medium', filter === f ? 'border-forest bg-forest text-white' : 'border-line bg-white text-muted hover:text-ink')}>{f === 'all' ? t('ad.all') : tx(`lic.${f}`)} <span className="opacity-70">{count(f)}</span></button>)}<span className="ms-auto" /><SearchBox value={find} onChange={setFind} /></div>
    <Card>{rows.length === 0 ? <p className="p-8 text-center text-sm text-muted">{t('ad.emptyList')}</p> : <Table><thead><tr><Th>{t('li.key')}</Th><Th>{t('dr.status')}</Th><Th>{t('li.business')}</Th><Th>{t('ad.issuedTo')}</Th><Th>{t('ad.limits')}</Th><Th>{t('ad.createdAt')}</Th><Th /></tr></thead>
      <tbody>{rows.map((l: any) => <tr key={l.id}><Td className="whitespace-nowrap font-mono text-xs" dir="ltr">SMH-••••-••••-••••-{l.key_hint}</Td><Td><Badge tone={tone(l.status)} dot>{tx(`lic.${l.status}`)}</Badge></Td><Td>{l.business_name ?? <span className="text-muted">—</span>}</Td><Td className="text-xs text-muted" dir="ltr">{l.issued_to_email ?? '—'}</Td><Td className="text-xs text-muted">{l.max_branches} / {l.max_users} / {l.max_devices}</Td><Td className="text-xs text-muted">{ago(l.created_at, intl)}</Td>
        <Td className="text-end"><div className="flex justify-end gap-1">{l.status === 'unused' && <Button size="sm" onClick={() => setAssign(l)}>{t('ad.assign')}</Button>}{l.status === 'revoked' ? <Button size="sm" variant="ghost" onClick={() => upd(l.id, { status: 'active' })}>{t('ad.reactivate')}</Button> : <Button size="sm" variant="ghost" onClick={() => setConf({ l, kind: 'revoke' })}>{t('ad.revoke')}</Button>}{l.business_name && <Button size="sm" variant="ghost" onClick={() => setConf({ l, kind: 'unbind' })}>{t('ad.unbind')}</Button>}</div></Td></tr>)}</tbody></Table>}</Card>
    {mk && <IssueModal businesses={(biz.data?.businesses ?? []).filter((b: any) => !b.license_status)} onClose={(r) => { setMk(false); if (r) { setKeys(r.keys); if (r.activated) toast(t('ad.activatedOnIssue', { n: r.activated })); q.reload(); biz.reload(); } }} />}
    {assign && <AssignToBusiness lic={assign} businesses={(biz.data?.businesses ?? []).filter((b: any) => !b.license_status)} onClose={(c) => { setAssign(null); if (c) { q.reload(); biz.reload(); } }} />}
    {conf && <Confirm danger title={t(`ad.${conf.kind}` as any)} message={t(`ad.${conf.kind}Warn` as any)} onClose={() => setConf(null)} onConfirm={() => upd(conf.l.id, conf.kind === 'revoke' ? { status: 'revoked' } : { unbind: true })} />}</>);
}
function AssignToBusiness({ lic, businesses, onClose }: { lic: any; businesses: any[]; onClose: (c?: boolean) => void }) {
  const { t } = useI18n(); const errText = useErrorText(); const toast = useToast(); const [id, setId] = useState(''); const [err, setErr] = useState<string>(); const [busy, setBusy] = useState(false);
  return <Modal title={`${t('ad.assignTitle')} …${lic.key_hint}`} onClose={() => onClose()} footer={<><Button variant="secondary" onClick={() => onClose()}>{t('common.cancel')}</Button><Button loading={busy} disabled={!id} onClick={async () => { setBusy(true); try { await POST(`/api/admin/licenses/${lic.id}/assign`, { businessId: id }); toast(t('ad.assigned')); onClose(true); } catch (e) { setErr(errText(e)); } finally { setBusy(false); } }}>{t('ad.assign')}</Button></>}>
    <div className="space-y-3">{businesses.length === 0 ? <Notice tone="warn">{t('ad.emptyList')}</Notice> : <Field label={t('ad.chooseBusiness')}><Select value={id} onChange={(e) => setId(e.target.value)}><option value="">—</option>{businesses.map((b) => <option key={b.id} value={b.id}>{b.name} · {b.owner_email}</option>)}</Select></Field>}{err && <Notice tone="error">{err}</Notice>}</div></Modal>;
}
function IssueModal({ businesses, onClose }: { businesses: any[]; onClose: (r?: any) => void }) {
  const { t } = useI18n(); const errText = useErrorText(); const [f, setF] = useState({ count: '1', maxBranches: '3', maxUsers: '10', maxDevices: '10', issuedToEmail: '', notes: '', businessId: '' }); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string>(); const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const go = async () => { setBusy(true); try { onClose(await POST('/api/admin/licenses', { count: f.businessId ? 1 : Number(f.count), maxBranches: Number(f.maxBranches), maxUsers: Number(f.maxUsers), maxDevices: Number(f.maxDevices), issuedToEmail: f.issuedToEmail || undefined, notes: f.notes || undefined, businessId: f.businessId || undefined })); } catch (e) { setErr(errText(e)); } finally { setBusy(false); } };
  return (<Modal title={t('ad.issue')} onClose={() => onClose()} footer={<><Button variant="secondary" onClick={() => onClose()}>{t('common.cancel')}</Button><Button loading={busy} onClick={go}>{t('ad.issue')}</Button></>}>
    <div className="grid grid-cols-2 gap-3"><Field label={t('ad.count')}><Input type="number" min="1" max="20" value={f.businessId ? '1' : f.count} disabled={!!f.businessId} onChange={set('count')} dir="ltr" /></Field><Field label={t('li.branches')}><Input type="number" min="1" value={f.maxBranches} onChange={set('maxBranches')} dir="ltr" /></Field><Field label={t('li.users')}><Input type="number" min="1" value={f.maxUsers} onChange={set('maxUsers')} dir="ltr" /></Field><Field label={t('li.devices')}><Input type="number" min="1" value={f.maxDevices} onChange={set('maxDevices')} dir="ltr" /></Field>
      <Field className="col-span-2" label={t('ad.issuedTo')} hint={t('ad.autoNote')}><Input type="email" value={f.issuedToEmail} onChange={set('issuedToEmail')} dir="ltr" /></Field>
      <Field className="col-span-2" label={t('ad.issueFor')}><Select value={f.businessId} onChange={set('businessId')}><option value="">—</option>{businesses.map((b) => <option key={b.id} value={b.id}>{b.name} · {b.owner_email}</option>)}</Select></Field>
      <Field className="col-span-2" label={t('su.notes')}><Input value={f.notes} onChange={set('notes')} /></Field></div>{err && <div className="mt-3"><Notice tone="error">{err}</Notice></div>}</Modal>);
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

