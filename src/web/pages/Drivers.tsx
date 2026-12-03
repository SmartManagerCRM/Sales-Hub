import { useState } from 'react';
import { Badge, Button, Card, Empty, ErrorState, Field, Input, Loading, Modal, Notice, PageHeader, Select, Table, Td, Th, useErrorText, useToast } from '../components/ui';
import { Icon } from '../components/Icon';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import { useQuery } from '../lib/hooks';
import { PATCH, POST } from '../lib/api';
import { ago } from '../lib/format';

export function DriversPage() {
  const { t, tx, intl } = useI18n(); const { can, me } = useAuth(); const q = useQuery<any>('/api/drivers', { poll: 30_000 }); const branches = useQuery<any>('/api/branches');
  const [edit, setEdit] = useState<any | null>(null); const toast = useToast(); const errText = useErrorText(); const [invite, setInvite] = useState<string>();
  const manage = can('delivery.manage'); const list = q.data?.drivers ?? [];
  const setAv = async (d: any, availability: string) => { try { await PATCH(`/api/drivers/${d.id}`, { availability }); q.reload(); } catch (e) { toast(errText(e), 'err'); } };
  return (
    <>
      <PageHeader title={t('nav.drivers')} subtitle={t('dr.subtitle')} actions={manage && <Button icon="plus" onClick={() => setEdit({})}>{t('dr.add')}</Button>} />
      {invite && <div className="mb-4"><Notice tone="ok" title={t('dr.inviteCreated')}><p>{t('dr.inviteShare')}</p><code className="mt-2 block break-all rounded-lg bg-white/70 p-2 text-xs" dir="ltr">{invite}</code></Notice></div>}
      <Card>
        {q.loading && !q.data ? <Loading /> : q.error && !q.data ? <ErrorState error={q.error} onRetry={q.reload} /> : list.length === 0 ? <Empty icon="truck" title={t('dr.empty')} text={t('dr.emptyText')} action={manage && <Button icon="plus" onClick={() => setEdit({})}>{t('dr.add')}</Button>} /> : (
          <Table><thead><tr><Th>{t('dr.name')}</Th><Th>{t('dr.phone')}</Th><Th>{t('dr.vehicle')}</Th><Th>{t('br.name')}</Th><Th>{t('dr.status')}</Th><Th>{t('dr.delivered')}</Th><Th /></tr></thead>
            <tbody>{list.map((d: any) => (
              <tr key={d.id}><Td><div className="font-medium">{d.name}</div><div className="text-xs text-muted">{d.hasLogin ? `${t('dr.hasApp')}${d.lastLoginAt ? ` · ${ago(d.lastLoginAt, intl)}` : ''}` : t('dr.noApp')}</div></Td>
                <Td dir="ltr" className="text-muted">{d.phone}</Td><Td className="text-muted">{d.vehicle ?? '—'}</Td><Td className="text-muted">{d.branchName ?? '—'}</Td>
                <Td>{d.status !== 'active' ? <Badge tone="gray">{t('dr.inactive')}</Badge> : <Badge tone={d.availability === 'available' ? 'green' : d.availability === 'busy' ? 'amber' : 'gray'} dot>{tx(`avail.${d.availability}`)}</Badge>}</Td>
                <Td className="tabular-nums">{d.delivered}</Td>
                <Td className="text-end">{manage && <div className="flex justify-end gap-1">{d.status === 'active' && !d.hasLogin && <Select className="!w-auto !py-1 text-xs" value={d.availability} onChange={(e) => setAv(d, e.target.value)}><option value="available">{tx('avail.available')}</option><option value="busy">{tx('avail.busy')}</option><option value="offline">{tx('avail.offline')}</option></Select>}<button className="rounded-lg p-2 text-muted hover:bg-black/5" aria-label={t('common.edit')} onClick={() => setEdit(d)}><Icon name="edit" className="size-4" /></button></div>}</Td></tr>))}</tbody></Table>)}
      </Card>
      {edit && <DriverForm d={edit} branches={branches.data?.branches ?? []} owner={me?.role === 'owner'} onClose={(r) => { setEdit(null); if (r) { q.reload(); if (r.inviteLink) setInvite(r.inviteLink); } }} />}
    </>
  );
}
function DriverForm({ d, branches, owner, onClose }: { d: any; branches: any[]; owner: boolean; onClose: (r?: any) => void }) {
  const { t } = useI18n(); const errText = useErrorText(); const [f, setF] = useState({ name: d.name ?? '', phone: d.phone ?? '', email: d.email ?? '', vehicle: d.vehicle ?? '', branchId: d.branchId ?? '', status: d.status ?? 'active', createLogin: false });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string>(); const [fe, setFe] = useState<Record<string, string>>({}); const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = async () => { setBusy(true); setErr(undefined); setFe({});
    const body: any = { name: f.name, phone: f.phone, email: f.email || undefined, vehicle: f.vehicle || undefined, branchId: f.branchId || undefined };
    try { let r: any; if (d.id) r = await PATCH(`/api/drivers/${d.id}`, { ...body, status: f.status }); else r = await POST('/api/drivers', { ...body, createLogin: f.createLogin }); onClose(r ?? {}); } catch (e: any) { setErr(errText(e)); setFe(e.details ?? {}); } finally { setBusy(false); } };
  return (
    <Modal title={d.id ? t('dr.edit') : t('dr.add')} onClose={() => onClose()} footer={<><Button variant="secondary" onClick={() => onClose()}>{t('common.cancel')}</Button><Button loading={busy} onClick={save}>{t('common.save')}</Button></>}>
      <div className="space-y-3"><Field label={t('dr.name')} error={fe.name && t('error.invalid')}><Input value={f.name} onChange={set('name')} /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label={t('dr.phone')} error={fe.phone && t('error.invalid')}><Input value={f.phone} onChange={set('phone')} dir="ltr" /></Field><Field label={t('dr.vehicle')}><Input value={f.vehicle} onChange={set('vehicle')} /></Field></div>
        <Field label={t('br.name')}><Select value={f.branchId} onChange={set('branchId')}><option value="">—</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Field>
        <Field label="Email" error={fe.email && t('error.invalid')}><Input type="email" value={f.email} onChange={set('email')} dir="ltr" /></Field>
        {!d.id && owner && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={f.createLogin} onChange={(e) => setF({ ...f, createLogin: e.target.checked })} /><span><b>{t('dr.createLogin')}</b><span className="block text-xs text-muted">{t('dr.createLoginHelp')}</span></span></label>}
        {d.id && <Field label={t('dr.status')}><Select value={f.status} onChange={set('status')}><option value="active">{t('dr.active')}</option><option value="inactive">{t('dr.inactive')}</option></Select></Field>}
        {err && <Notice tone="error">{err}</Notice>}</div>
    </Modal>
  );
}
