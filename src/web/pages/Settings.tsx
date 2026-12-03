import { useState } from 'react';
import { Badge, Button, Card, Confirm, ErrorState, Field, Input, Loading, Modal, Notice, PageHeader, Select, Table, Tabs, Td, Th, Toggle, useErrorText, useToast } from '../components/ui';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import { useQuery } from '../lib/hooks';
import { DEL, PATCH, POST } from '../lib/api';
import { ago } from '../lib/format';
import { BusinessForm } from './Onboarding';

type Tab = 'business' | 'team' | 'prefs' | 'account';

export function SettingsPage() {
  const { t } = useI18n(); const { can, me } = useAuth(); const [tab, setTab] = useState<Tab>('account');
  const tabs: { id: Tab; label: string }[] = [...(can('settings.manage') ? [{ id: 'business' as Tab, label: t('se.business') }] : []), ...(can('team.manage') ? [{ id: 'team' as Tab, label: t('se.team') }] : []), { id: 'prefs', label: t('se.prefs') }, { id: 'account', label: t('se.account') }];
  const cur = tabs.find((x) => x.id === tab) ? tab : tabs[0].id;
  return (
    <>
      <PageHeader title={t('nav.settings')} />
      <Tabs value={cur} onChange={setTab} items={tabs} />
      {cur === 'business' && <BusinessTab />}{cur === 'team' && <TeamTab />}{cur === 'prefs' && <PrefsTab canBiz={me?.role === 'owner'} />}{cur === 'account' && <AccountTab />}
    </>
  );
}
function BusinessTab() {
  const { t } = useI18n(); const { me, refresh } = useAuth(); const toast = useToast();
  return <Card className="max-w-3xl p-5"><BusinessForm initial={me?.business} submitLabel={t('common.save')} onSubmit={async (v) => { await PATCH('/api/business', v); await refresh(); toast(t('common.saved')); }} /></Card>;
}
function TeamTab() {
  const { t, tx, intl } = useI18n(); const { me } = useAuth(); const q = useQuery<any>('/api/team'); const branches = useQuery<any>('/api/branches'); const [inv, setInv] = useState(false); const [del, setDel] = useState<any>(null); const toast = useToast(); const errText = useErrorText(); const [link, setLink] = useState<string>();
  const patch = async (m: any, body: any) => { try { await PATCH(`/api/team/${m.id}`, body); q.reload(); } catch (e) { toast(errText(e), 'err'); } };
  const max = me?.license?.max_users ?? 1;
  return (
    <>
      <div className="mb-4 flex items-center justify-between"><p className="text-sm text-muted">{t('se.teamCount', { n: q.data?.members?.length ?? 0, max })}</p><Button icon="plus" onClick={() => setInv(true)}>{t('se.invite')}</Button></div>
      {link && <div className="mb-4"><Notice tone="ok" title={t('dr.inviteCreated')}><p>{t('dr.inviteShare')}</p><code className="mt-2 block break-all rounded-lg bg-white/70 p-2 text-xs" dir="ltr">{link}</code></Notice></div>}
      <Card>{q.loading && !q.data ? <Loading /> : q.error && !q.data ? <ErrorState error={q.error} onRetry={q.reload} /> : (
        <Table><thead><tr><Th>{t('dr.name')}</Th><Th>{t('se.role')}</Th><Th>{t('dr.status')}</Th><Th>{t('se.lastLogin')}</Th><Th /></tr></thead>
          <tbody>{q.data.members.map((m: any) => (<tr key={m.id}><Td><div className="font-medium">{m.name}</div><div className="text-xs text-muted" dir="ltr">{m.email}</div></Td>
            <Td>{m.role === 'owner' ? <Badge tone="green">{tx('role.owner')}</Badge> : <Select className="!w-auto !py-1 text-sm" value={m.role} onChange={(e) => patch(m, { role: e.target.value })}>{['manager', 'staff', 'driver'].map((r) => <option key={r} value={r}>{tx(`role.${r}`)}</option>)}</Select>}</Td>
            <Td><Badge tone={m.status === 'active' ? 'green' : m.status === 'invited' ? 'amber' : 'gray'}>{tx(`member.${m.status}`)}</Badge></Td><Td className="text-muted">{m.last_login_at ? ago(m.last_login_at, intl) : '—'}</Td>
            <Td className="text-end">{m.role !== 'owner' && <div className="flex justify-end gap-1">{m.status !== 'invited' && <Button size="sm" variant="ghost" onClick={() => patch(m, { status: m.status === 'active' ? 'disabled' : 'active' })}>{m.status === 'active' ? t('se.disable') : t('se.enable')}</Button>}<Button size="sm" variant="ghost" onClick={() => setDel(m)}>{t('common.remove')}</Button></div>}</Td></tr>))}</tbody></Table>)}</Card>
      {inv && <InviteModal branches={branches.data?.branches ?? []} onClose={(r) => { setInv(false); if (r) { q.reload(); if (r.inviteLink) setLink(r.inviteLink); } }} />}
      {del && <Confirm danger title={t('common.remove')} message={t('se.removeWarn', { name: del.name })} onClose={() => setDel(null)} onConfirm={async () => { try { await DEL(`/api/team/${del.id}`); q.reload(); } catch (e) { toast(errText(e), 'err'); } }} />}
    </>
  );
}
function InviteModal({ branches, onClose }: { branches: any[]; onClose: (r?: any) => void }) {
  const { t, tx } = useI18n(); const errText = useErrorText(); const [f, setF] = useState({ name: '', email: '', role: 'staff', phone: '' }); const [sel, setSel] = useState<string[]>([]); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string>(); const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const go = async () => { setBusy(true); setErr(undefined); try { onClose(await POST('/api/team/invite', { ...f, branchIds: sel })); } catch (e) { setErr(errText(e)); } finally { setBusy(false); } };
  return (
    <Modal title={t('se.invite')} onClose={() => onClose()} footer={<><Button variant="secondary" onClick={() => onClose()}>{t('common.cancel')}</Button><Button loading={busy} onClick={go}>{t('se.sendInvite')}</Button></>}>
      <div className="space-y-3"><Field label={t('dr.name')}><Input value={f.name} onChange={set('name')} /></Field><Field label="Email"><Input type="email" value={f.email} onChange={set('email')} dir="ltr" /></Field>
        <Field label={t('se.role')} hint={tx(`role.${f.role}.desc`)}><Select value={f.role} onChange={set('role')}>{['manager', 'staff', 'driver'].map((r) => <option key={r} value={r}>{tx(`role.${r}`)}</option>)}</Select></Field>
        {f.role === 'driver' && <Field label={t('dr.phone')}><Input value={f.phone} onChange={set('phone')} dir="ltr" /></Field>}
        {branches.length > 1 && <div><div className="mb-1 text-sm font-medium">{t('se.branchAccess')}</div><p className="mb-2 text-xs text-muted">{t('se.branchAccessHelp')}</p>{branches.map((b) => <label key={b.id} className="mb-1 flex items-center gap-2 text-sm"><input type="checkbox" checked={sel.includes(b.id)} onChange={(e) => setSel(e.target.checked ? [...sel, b.id] : sel.filter((x) => x !== b.id))} />{b.name}</label>)}</div>}
        {err && <Notice tone="error">{err}</Notice>}</div>
    </Modal>
  );
}
function PrefsTab({ canBiz }: { canBiz: boolean }) {
  const { t } = useI18n(); const q = useQuery<any>('/api/settings'); const toast = useToast(); const errText = useErrorText(); const [busy, setBusy] = useState(false);
  const [f, setF] = useState<any>(null); if (q.data && !f) setF({ retention: String(q.data.business.customerRetentionDays), prep: String(q.data.business.defaultPrepMinutes), notify: q.data.user.notifyBrowser });
  if (!f) return q.error ? <ErrorState error={q.error} onRetry={q.reload} /> : <Loading />;
  const save = async () => { setBusy(true); try { await PATCH('/api/settings', { user: { notifyBrowser: f.notify }, ...(canBiz ? { business: { customerRetentionDays: Number(f.retention), defaultPrepMinutes: Number(f.prep) } } : {}) }); toast(t('common.saved')); } catch (e) { toast(errText(e), 'err'); } finally { setBusy(false); } };
  const askPerm = async (v: boolean) => { setF({ ...f, notify: v }); if (v && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission(); };
  return (
    <Card className="max-w-xl space-y-4 p-5">
      <Toggle checked={f.notify} onChange={askPerm} label={t('se.browserNotify')} />
      {canBiz && <><Field label={t('se.prepMinutes')} hint={t('se.prepHelp')}><Input type="number" min="1" value={f.prep} onChange={(e) => setF({ ...f, prep: e.target.value })} dir="ltr" /></Field>
        <Field label={t('se.retention')} hint={t('se.retentionHelp')}><Input type="number" min="7" value={f.retention} onChange={(e) => setF({ ...f, retention: e.target.value })} dir="ltr" /></Field></>}
      <Button loading={busy} onClick={save}>{t('common.save')}</Button>
    </Card>
  );
}
function AccountTab() {
  const { t, locale, setLocale } = useI18n(); const { me, refresh, logout } = useAuth(); const toast = useToast(); const errText = useErrorText();
  const [name, setName] = useState(me?.user?.name ?? ''); const [cur, setCur] = useState(''); const [pw, setPw] = useState(''); const [err, setErr] = useState<string>(); const [busy, setBusy] = useState('');
  return (
    <div className="grid max-w-4xl gap-4 lg:grid-cols-2">
      <Card className="space-y-4 p-5"><h3 className="font-semibold">{t('se.profile')}</h3>
        <Field label={t('dr.name')}><Input value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Email"><Input value={me?.user?.email ?? ''} disabled dir="ltr" /></Field>
        <Field label={t('se.language')}><Select value={locale} onChange={async (e) => { const l = e.target.value as any; setLocale(l); try { await PATCH('/api/account/profile', { locale: l }); } catch { /* local only */ } }}><option value="en">English</option><option value="ar">العربية</option></Select></Field>
        <Button loading={busy === 'p'} onClick={async () => { setBusy('p'); try { await PATCH('/api/account/profile', { name }); await refresh(); toast(t('common.saved')); } catch (e) { toast(errText(e), 'err'); } finally { setBusy(''); } }}>{t('common.save')}</Button></Card>
      <Card className="space-y-4 p-5"><h3 className="font-semibold">{t('se.password')}</h3>
        <Field label={t('se.currentPassword')}><Input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field><Field label={t('se.newPassword')} hint={t('auth.passwordHint')}><Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        {err && <Notice tone="error">{err}</Notice>}<p className="text-xs text-muted">{t('se.passwordNote')}</p>
        <Button loading={busy === 'w'} onClick={async () => { setBusy('w'); setErr(undefined); try { await POST('/api/account/password', { current: cur, password: pw }); setCur(''); setPw(''); toast(t('se.passwordChanged')); } catch (e) { setErr(errText(e)); } finally { setBusy(''); } }}>{t('se.changePassword')}</Button></Card>
      <Card className="p-5 lg:col-span-2"><Button variant="secondary" icon="logout" onClick={logout}>{t('nav.logout')}</Button></Card>
    </div>
  );
}
