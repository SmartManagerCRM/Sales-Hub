import { useState } from 'react';
import { Badge, Button, Card, Confirm, Empty, ErrorState, Field, Input, Loading, Modal, Notice, PageHeader, Select, Textarea, useErrorText, useToast } from '../components/ui';
import { Icon } from '../components/Icon';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import { useQuery } from '../lib/hooks';
import { DEL, PATCH, POST } from '../lib/api';

const SAMPLE = `{
  "auth": { "header": "Authorization", "prefix": "Bearer" },
  "endpoints": {
    "test":   { "method": "GET",  "path": "/ping" },
    "create": { "method": "POST", "path": "/deliveries" }
  },
  "response": { "idPath": "data.id" }
}`;

export function SuppliersPage() {
  const { t, tx } = useI18n(); const { can } = useAuth(); const q = useQuery<any>('/api/suppliers'); const [edit, setEdit] = useState<any | null>(null); const [cfg, setCfg] = useState<any | null>(null); const [del, setDel] = useState<any | null>(null);
  const toast = useToast(); const errText = useErrorText(); const [busy, setBusy] = useState(''); const [res, setRes] = useState<Record<string, any>>({});
  const manage = can('delivery.manage'); const list = q.data?.suppliers ?? [];
  const test = async (s: any) => { setBusy(s.id); try { setRes({ ...res, [s.id]: await POST(`/api/suppliers/${s.id}/test`) }); q.reload(); } catch (e) { setRes({ ...res, [s.id]: { ok: false, message: errText(e) } }); } finally { setBusy(''); } };
  return (
    <>
      <PageHeader title={t('nav.suppliers')} subtitle={t('su.subtitle')} actions={manage && <Button icon="plus" onClick={() => setEdit({})}>{t('su.add')}</Button>} />
      {q.loading && !q.data ? <Loading /> : q.error && !q.data ? <ErrorState error={q.error} onRetry={q.reload} /> : list.length === 0 ? <Card><Empty icon="truck" title={t('su.empty')} text={t('su.emptyText')} action={manage && <Button icon="plus" onClick={() => setEdit({})}>{t('su.add')}</Button>} /></Card> : (
        <div className="grid gap-3 lg:grid-cols-2">{list.map((s: any) => (
          <Card key={s.id} className="p-4">
            <div className="flex items-start gap-3"><div className="grid size-10 place-items-center rounded-xl bg-mint text-brand"><Icon name="truck" /></div>
              <div className="min-w-0 flex-1"><div className="font-semibold">{s.name}</div><div className="text-xs text-muted">{tx(`skind.${s.kind}`)}{s.phone ? ` · ${s.phone}` : ''}</div></div>
              <Badge tone={s.status === 'active' ? 'green' : 'gray'}>{s.status === 'active' ? t('dr.active') : t('dr.inactive')}</Badge></div>
            <div className="mt-3 flex flex-wrap gap-1.5">{s.kind === 'rest_api' && (s.testOk ? <Badge tone="green">✓ {t('mp.verified')}</Badge> : <Badge tone="amber">{t('mp.notVerified')}</Badge>)}<Badge>{t('su.requests', { n: s.requests })}</Badge>{s.active > 0 && <Badge tone="blue">{t('su.active', { n: s.active })}</Badge>}</div>
            {s.notes && <p className="mt-2 text-sm text-muted">{s.notes}</p>}
            {s.lastError && <p className="mt-2 text-xs text-st-cancel">{s.lastError}</p>}
            {res[s.id] && <div className="mt-3"><Notice tone={res[s.id].ok ? 'ok' : res[s.id].unsupported ? 'warn' : 'error'}>{res[s.id].message}</Notice></div>}
            {manage && <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant="secondary" icon="edit" onClick={() => setEdit(s)}>{t('common.edit')}</Button>{s.kind === 'rest_api' && <><Button size="sm" variant="secondary" icon="cog" onClick={() => setCfg(s)}>{t('su.configure')}</Button><Button size="sm" variant="secondary" icon="zap" loading={busy === s.id} onClick={() => test(s)}>{t('mp.test')}</Button></>}<Button size="sm" variant="ghost" icon="trash" onClick={() => setDel(s)}>{t('common.delete')}</Button></div>}
          </Card>))}</div>)}
      {edit && <SupplierForm s={edit} onClose={(c) => { setEdit(null); if (c) q.reload(); }} />}
      {cfg && <ConfigModal s={cfg} onClose={(c) => { setCfg(null); if (c) q.reload(); }} />}
      {del && <Confirm danger title={t('common.delete')} message={t('su.deleteWarn', { name: del.name })} onClose={() => setDel(null)} onConfirm={async () => { try { await DEL(`/api/suppliers/${del.id}`); q.reload(); } catch (e) { toast(errText(e), 'err'); } }} />}
    </>
  );
}
function SupplierForm({ s, onClose }: { s: any; onClose: (c?: boolean) => void }) {
  const { t, tx } = useI18n(); const errText = useErrorText(); const [f, setF] = useState({ name: s.name ?? '', kind: s.kind ?? 'manual', contact_phone: s.phone ?? '', notes: s.notes ?? '', zones: (s.zones ?? []).join(', '), status: s.status ?? 'active' }); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string>();
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = async () => { setBusy(true); setErr(undefined); const body: any = { name: f.name, contact_phone: f.contact_phone || undefined, notes: f.notes || undefined, zones: f.zones.split(',').map((z: string) => z.trim()).filter(Boolean) };
    try { if (s.id) await PATCH(`/api/suppliers/${s.id}`, { ...body, status: f.status }); else await POST('/api/suppliers', { ...body, kind: f.kind }); onClose(true); } catch (e) { setErr(errText(e)); } finally { setBusy(false); } };
  return (
    <Modal title={s.id ? t('su.edit') : t('su.add')} onClose={() => onClose()} footer={<><Button variant="secondary" onClick={() => onClose()}>{t('common.cancel')}</Button><Button loading={busy} onClick={save}>{t('common.save')}</Button></>}>
      <div className="space-y-3"><Field label={t('dr.name')}><Input value={f.name} onChange={set('name')} /></Field>
        {!s.id && <Field label={t('su.kind')} hint={tx(`skind.${f.kind}.desc`)}><Select value={f.kind} onChange={set('kind')}><option value="manual">{tx('skind.manual')}</option><option value="rest_api">{tx('skind.rest_api')}</option></Select></Field>}
        <Field label={t('dr.phone')}><Input value={f.contact_phone} onChange={set('contact_phone')} dir="ltr" /></Field>
        <Field label={t('br.zones')} hint={t('br.zonesHint')}><Input value={f.zones} onChange={set('zones')} /></Field>
        <Field label={t('su.notes')}><Textarea rows={3} value={f.notes} onChange={set('notes')} /></Field>
        {s.id && <Field label={t('dr.status')}><Select value={f.status} onChange={set('status')}><option value="active">{t('dr.active')}</option><option value="disabled">{t('dr.inactive')}</option></Select></Field>}
        {err && <Notice tone="error">{err}</Notice>}</div>
    </Modal>
  );
}
function ConfigModal({ s, onClose }: { s: any; onClose: (c?: boolean) => void }) {
  const { t } = useI18n(); const errText = useErrorText(); const cur = s.settings ?? {};
  const [baseUrl, setBaseUrl] = useState(cur.baseUrl ?? ''); const [apiKey, setApiKey] = useState(''); const [json, setJson] = useState(JSON.stringify({ auth: cur.auth, endpoints: cur.endpoints, response: cur.response }, null, 2) === '{}' || !cur.endpoints ? SAMPLE : JSON.stringify({ auth: cur.auth, endpoints: cur.endpoints, response: cur.response }, null, 2));
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string>();
  const save = async () => { setErr(undefined); let p: any; try { p = JSON.parse(json); } catch { setErr(t('su.badJson')); return; }
    setBusy(true); try { await POST(`/api/suppliers/${s.id}/connection`, { settings: { baseUrl, ...p }, apiKey: apiKey || undefined }); onClose(true); } catch (e) { setErr(errText(e)); } finally { setBusy(false); } };
  return (
    <Modal wide title={`${t('su.configure')} — ${s.name}`} onClose={() => onClose()} footer={<><Button variant="secondary" onClick={() => onClose()}>{t('common.cancel')}</Button><Button loading={busy} onClick={save}>{t('common.save')}</Button></>}>
      <div className="space-y-3"><Notice tone="info">{t('su.configHelp')}</Notice>
        <Field label={t('su.baseUrl')}><Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.example.com" dir="ltr" /></Field>
        <Field label={t('su.apiKey')} hint={s.hasKey ? t('mp.secretStored') : undefined}><Input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={s.hasKey ? '••••••••' : ''} dir="ltr" /></Field>
        <Field label={t('su.spec')}><Textarea rows={12} className="font-mono text-xs" dir="ltr" value={json} onChange={(e) => setJson(e.target.value)} /></Field>
        {err && <Notice tone="error">{err}</Notice>}</div>
    </Modal>
  );
}
