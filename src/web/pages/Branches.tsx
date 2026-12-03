import { useState } from 'react';
import { Badge, Button, Card, Confirm, Empty, ErrorState, Field, Input, Loading, Modal, Notice, PageHeader, useErrorText, useToast } from '../components/ui';
import { Icon } from '../components/Icon';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import { useQuery } from '../lib/hooks';
import { DEL, PATCH, POST } from '../lib/api';

export function BranchesPage() {
  const { t } = useI18n(); const { can, me } = useAuth(); const q = useQuery<any>('/api/branches');
  const [edit, setEdit] = useState<any | null>(null); const [del, setDel] = useState<any | null>(null); const toast = useToast(); const errText = useErrorText();
  const manage = can('branches.manage'); const list = q.data?.branches ?? []; const max = me?.license?.max_branches ?? 1;
  return (
    <>
      <PageHeader title={t('nav.branches')} subtitle={t('br.subtitle', { n: list.length, max })} actions={manage && <Button icon="plus" disabled={list.length >= max} onClick={() => setEdit({})}>{t('br.add')}</Button>} />
      {manage && list.length >= max && <div className="mb-4"><Notice tone="warn">{t('br.limit')}</Notice></div>}
      {q.loading && !q.data ? <Loading /> : q.error && !q.data ? <ErrorState error={q.error} onRetry={q.reload} /> : list.length === 0 ? <Card><Empty icon="pin" title={t('br.empty')} action={manage && <Button icon="plus" onClick={() => setEdit({})}>{t('br.add')}</Button>} /></Card> : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {list.map((b: any) => (
            <Card key={b.id} className="p-4">
              <div className="flex items-start gap-3"><div className="grid size-10 place-items-center rounded-xl bg-mint text-brand"><Icon name="pin" /></div>
                <div className="min-w-0 flex-1"><div className="font-semibold">{b.name}</div><div className="text-sm text-muted">{b.address}, {b.city}</div>{b.phone && <div className="text-xs text-muted" dir="ltr">{b.phone}</div>}</div>
                {manage && <div className="flex"><button className="rounded-lg p-2 text-muted hover:bg-black/5" aria-label={t('common.edit')} onClick={() => setEdit(b)}><Icon name="edit" className="size-4" /></button><button className="rounded-lg p-2 text-muted hover:bg-black/5" aria-label={t('common.delete')} onClick={() => setDel(b)}><Icon name="trash" className="size-4" /></button></div>}
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5"><Badge tone="green">{t('br.connections', { n: b.connections })}</Badge><Badge>{t('br.drivers', { n: b.drivers })}</Badge>{b.zones?.slice(0, 3).map((z: string) => <Badge key={z} tone="blue">{z}</Badge>)}</div>
              {b.hours?.open && <p className="mt-2 text-xs text-muted">{t('br.hours')}: <span dir="ltr">{b.hours.open}–{b.hours.close}</span></p>}
            </Card>
          ))}
        </div>
      )}
      {edit && <BranchForm branch={edit} onClose={(r) => { setEdit(null); if (r) q.reload(); }} />}
      {del && <Confirm danger title={t('common.delete')} message={t('br.deleteWarn', { name: del.name })} onClose={() => setDel(null)} onConfirm={async () => { try { await DEL(`/api/branches/${del.id}`); q.reload(); } catch (e) { toast(errText(e), 'err'); } }} />}
    </>
  );
}

function BranchForm({ branch, onClose }: { branch: any; onClose: (changed?: boolean) => void }) {
  const { t } = useI18n(); const errText = useErrorText();
  const [f, setF] = useState({ name: branch.name ?? '', address: branch.address ?? '', city: branch.city ?? '', phone: branch.phone ?? '', open: branch.hours?.open ?? '', close: branch.hours?.close ?? '', zones: (branch.zones ?? []).join(', ') });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string>(); const [fe, setFe] = useState<Record<string, string>>({});
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setBusy(true); setErr(undefined); setFe({});
    const body = { name: f.name, address: f.address, city: f.city, phone: f.phone || undefined, hours: f.open && f.close ? { open: f.open, close: f.close } : {}, zones: f.zones.split(',').map((z: string) => z.trim()).filter(Boolean) };
    try { branch.id ? await PATCH(`/api/branches/${branch.id}`, body) : await POST('/api/branches', body); onClose(true); } catch (e: any) { setErr(errText(e)); setFe(e.details ?? {}); } finally { setBusy(false); }
  };
  const fieldErr = (k: string) => (fe[k] ? t('error.invalid') : undefined);
  return (
    <Modal title={branch.id ? t('br.edit') : t('br.add')} onClose={() => onClose()} footer={<><Button variant="secondary" onClick={() => onClose()}>{t('common.cancel')}</Button><Button loading={busy} onClick={save}>{t('common.save')}</Button></>}>
      <div className="space-y-3">
        <Field label={t('br.name')} error={fieldErr('name')}><Input value={f.name} onChange={set('name')} /></Field>
        <Field label={t('br.address')} error={fieldErr('address')}><Input value={f.address} onChange={set('address')} /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label={t('br.city')} error={fieldErr('city')}><Input value={f.city} onChange={set('city')} /></Field><Field label={t('br.phone')} error={fieldErr('phone')}><Input value={f.phone} onChange={set('phone')} dir="ltr" /></Field></div>
        <div className="grid grid-cols-2 gap-3"><Field label={t('br.open')}><Input type="time" value={f.open} onChange={set('open')} dir="ltr" /></Field><Field label={t('br.close')}><Input type="time" value={f.close} onChange={set('close')} dir="ltr" /></Field></div>
        <Field label={t('br.zones')} hint={t('br.zonesHint')}><Input value={f.zones} onChange={set('zones')} /></Field>
        {err && <Notice tone="error">{err}</Notice>}
      </div>
    </Modal>
  );
}
