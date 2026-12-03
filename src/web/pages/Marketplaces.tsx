import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Badge, Button, Card, Confirm, Copyable, Drawer, Empty, ErrorState, Field, Input, Loading, MarketplaceMark, Modal, Notice, PageHeader, Select, Tabs, Toggle, useErrorText, useToast, cx } from '../components/ui';
import { Icon } from '../components/Icon';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import { useQuery } from '../lib/hooks';
import { DEL, PATCH, POST } from '../lib/api';
import { ago, dateTime, money } from '../lib/format';
import { MP_COLORS } from '../lib/marketplaces';

const tone = (s: string) => (s === 'active' ? 'green' : s === 'error' || s === 'expired' ? 'red' : s === 'paused' ? 'gray' : 'amber');

export function MarketplacesPage() {
  const { t, tx } = useI18n(); const { can } = useAuth(); const [sp, setSp] = useSearchParams();
  const dir = useQuery<any>('/api/marketplaces/directory'); const conns = useQuery<any>('/api/connections', { poll: 30_000 });
  const [wizard, setWizard] = useState<{ marketplaceId?: string } | null>(sp.get('wizard') ? {} : null); const [detail, setDetail] = useState<string | null>(null);
  const manage = can('marketplaces.manage');
  useEffect(() => { if (sp.get('wizard')) { setWizard({}); const n = new URLSearchParams(sp); n.delete('wizard'); setSp(n, { replace: true }); } }, [sp]); // eslint-disable-line
  const reload = () => { dir.reload(); conns.reload(); };
  if (dir.loading && !dir.data) return <><PageHeader title={t('nav.marketplaces')} /><Loading /></>;
  if (dir.error && !dir.data) return <><PageHeader title={t('nav.marketplaces')} /><ErrorState error={dir.error} onRetry={dir.reload} /></>;
  const list = conns.data?.connections ?? [];
  return (
    <>
      <PageHeader title={t('nav.marketplaces')} subtitle={t('mp.subtitle')} actions={manage && <Button icon="plus" onClick={() => setWizard({})}>{t('mp.add')}</Button>} />
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">{t('mp.directory')}</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {(dir.data?.marketplaces ?? []).map((m: any) => (
          <Card key={m.id} className="flex flex-col p-4">
            <div className="flex items-start gap-3">
              <MarketplaceMark name={m.name} color={m.color || MP_COLORS[m.id]} className="size-12" />
              <div className="min-w-0 flex-1"><div className="font-semibold">{m.name}</div><div className="text-xs text-muted">{m.country === 'SA' ? t('country.SA') : m.country}</div></div>
              <Badge tone={m.active ? 'green' : m.connections ? 'amber' : 'gray'} dot>{m.active ? t('conn.active') : m.connections ? t('mp.setupIncomplete') : t('mp.notConnected')}</Badge>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">{m.methods.map((x: any) => <Badge key={x.method} tone={x.method === 'smart_connector' && x.mechanisms.every((y: any) => y.status === 'unavailable') ? 'gray' : 'green'}>{tx(`method.${x.method}`)}</Badge>)}</div>
            <p className="mt-3 text-xs text-muted">{m.specConfigured ? t('mp.specOk') : t('mp.specMissing')}</p>
            <div className="mt-auto flex items-center justify-between pt-4"><span className="text-xs text-muted">{t('mp.connectedBranches', { n: m.branches })}</span>{manage && <Button size="sm" variant="soft" icon="plus" onClick={() => setWizard({ marketplaceId: m.id })}>{t('mp.addConnection')}</Button>}</div>
          </Card>
        ))}
      </div>

      <h2 className="mb-3 mt-8 text-sm font-semibold uppercase tracking-wide text-muted">{t('mp.connections')}</h2>
      {list.length === 0 ? <Card><Empty icon="plug" title={t('mp.emptyTitle')} text={t('mp.emptyText')} action={manage && <Button icon="plus" onClick={() => setWizard({})}>{t('mp.add')}</Button>} /></Card> : (
        <div className="grid gap-3 lg:grid-cols-2">
          {list.map((c: any) => (
            <button key={c.id} onClick={() => setDetail(c.id)} className="card p-4 text-start transition-shadow hover:shadow-md">
              <div className="flex items-start gap-3">
                <MarketplaceMark name={(dir.data?.marketplaces ?? []).find((m: any) => m.id === c.marketplaceId)?.name ?? c.marketplaceId} color={MP_COLORS[c.marketplaceId] ?? '#16845B'} />
                <div className="min-w-0 flex-1"><div className="truncate font-semibold">{c.name}</div><div className="text-xs text-muted">{tx(`method.${c.method}`)} · {c.branches.map((b: any) => b.branch_name).join(', ')}</div></div>
                <Badge tone={tone(c.status)} dot>{tx(`conn.${c.status}`)}</Badge>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                <span>{c.testOk ? <span className="text-brand">✓ {t('mp.verified')}</span> : t('mp.notVerified')}</span>
                <span>{t('mp.lastSync')}: {c.lastSuccessAt ? ago(c.lastSuccessAt) : t('mp.never')}</span>
                {c.errorCount > 0 && <span className="font-medium text-st-cancel">{t('mp.errors')}: {c.errorCount}</span>}
              </div>
              {c.lastError && c.status !== 'active' && <p className="mt-2 line-clamp-2 text-xs text-st-cancel">{c.lastError}</p>}
            </button>
          ))}
        </div>
      )}
      {wizard && <Wizard dir={dir.data?.marketplaces ?? []} start={wizard.marketplaceId} onClose={() => { setWizard(null); reload(); }} />}
      {detail && <ConnectionDrawer id={detail} onClose={() => { setDetail(null); reload(); }} dirList={dir.data?.marketplaces ?? []} />}
    </>
  );
}

/* ───────────── Wizard ───────────── */
function Wizard({ dir, start, onClose }: { dir: any[]; start?: string; onClose: () => void }) {
  const { t, tx } = useI18n(); const errText = useErrorText(); const toast = useToast();
  const branches = useQuery<any>('/api/branches');
  const [step, setStep] = useState(start ? 2 : 1); const [mp, setMp] = useState<any>(dir.find((d) => d.id === start) ?? null);
  const [method, setMethod] = useState<string>(''); const [name, setName] = useState(''); const [fields, setFields] = useState<Record<string, string>>({});
  const [links, setLinks] = useState<{ branchId: string; externalBranchId: string }[]>([{ branchId: '', externalBranchId: '' }]);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string>(); const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  const [created, setCreated] = useState<{ id: string; webhookSecret?: string; webhookUrl?: string } | null>(null);
  const md = mp?.methods.find((m: any) => m.method === method);
  const brs = branches.data?.branches ?? [];
  useEffect(() => { if (brs.length && !links[0].branchId) setLinks([{ branchId: brs[0].id, externalBranchId: '' }]); }, [brs.length]); // eslint-disable-line
  const stepNames = [t('wiz.s1'), t('wiz.s2'), t('wiz.s3'), t('wiz.s4'), t('wiz.s5')];

  const smartOk = (m: any) => m.mechanisms.some((x: any) => x.status === 'available');
  const create = async () => {
    setBusy(true); setErr(undefined); setFieldErr({});
    try {
      const r = await POST('/api/connections', { marketplaceId: mp.id, method, name: name || undefined, fields, branches: links.filter((l) => l.branchId) });
      setCreated(r); setStep(4);
    } catch (e: any) { setErr(errText(e)); if (e.details) setFieldErr(e.details); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={t('mp.add')} onClose={onClose}>
      <ol className="mb-6 flex items-center gap-1.5 overflow-x-auto text-xs">
        {stepNames.map((s, i) => <li key={s} className="flex shrink-0 items-center gap-1.5"><span className={cx('grid size-6 place-items-center rounded-full font-bold', step > i + 1 ? 'bg-brand text-white' : step === i + 1 ? 'bg-forest text-white' : 'bg-gray-200 text-muted')}>{step > i + 1 ? <Icon name="check" className="size-3.5" /> : i + 1}</span><span className={step === i + 1 ? 'font-semibold' : 'text-muted'}>{s}</span>{i < 4 && <span className="mx-1 h-px w-4 bg-line" />}</li>)}
      </ol>

      {step === 1 && (<div className="grid gap-3 sm:grid-cols-2">{dir.map((m) => (
        <button key={m.id} onClick={() => { setMp(m); setStep(2); }} className="flex items-center gap-3 rounded-2xl border border-line p-3.5 text-start hover:border-brand hover:bg-mint/40"><MarketplaceMark name={m.name} color={m.color} className="size-11" /><div><div className="font-semibold">{m.name}</div><div className="text-xs text-muted">{m.methods.map((x: any) => tx(`method.${x.method}`)).join(' · ')}</div></div></button>))}</div>)}

      {step === 2 && mp && (
        <div className="space-y-3">
          <div className="flex items-center gap-3"><MarketplaceMark name={mp.name} color={mp.color} /><div className="font-semibold">{mp.name}</div><button className="ms-auto text-sm text-brand hover:underline" onClick={() => setStep(1)}>{t('common.change')}</button></div>
          <p className="text-sm text-muted">{t('wiz.chooseMethod')}</p>
          {mp.methods.map((m: any) => {
            const disabled = m.method === 'smart_connector' && !smartOk(m);
            return (
              <button key={m.method} disabled={disabled} onClick={() => { setMethod(m.method); setFields({}); setStep(3); }} className={cx('block w-full rounded-2xl border p-4 text-start', disabled ? 'cursor-not-allowed border-line bg-soft opacity-80' : 'border-line hover:border-brand hover:bg-mint/40')}>
                <div className="flex items-center gap-2"><span className="font-semibold">{tx(`method.${m.method}`)}</span>{disabled && <Badge tone="gray">{t('wiz.unavailable')}</Badge>}{(m.method === 'api' || m.method === 'client_credentials') && !mp.specConfigured && <Badge tone="amber">{t('wiz.needsSpec')}</Badge>}</div>
                <p className="mt-1 text-sm text-muted">{tx(`method.${m.method}.desc`)}</p>
                {m.note && <p className="mt-1 text-xs text-muted">{m.note}</p>}
                {m.method === 'smart_connector' && <ul className="mt-3 space-y-1.5">{m.mechanisms.map((x: any) => <li key={x.id} className="flex items-start gap-2 text-xs"><Icon name={x.status === 'available' ? 'check' : 'x'} className={cx('mt-0.5 size-3.5 shrink-0', x.status === 'available' ? 'text-brand' : 'text-muted')} /><span><b>{tx(`mech.${x.id}`)}</b> — {x.reason}</span></li>)}</ul>}
              </button>
            );
          })}
          {mp.id === 'hungerstation' && <Notice tone="info" title={t('wiz.hsTitle')}>{t('wiz.hsText')}</Notice>}
        </div>
      )}

      {step === 3 && mp && md && (
        <div className="space-y-4">
          {(method === 'api' || method === 'client_credentials') && !mp.specConfigured && <Notice tone="warn" title={t('wiz.specTitle')}>{t('wiz.specText')}</Notice>}
          {method === 'smart_connector' && <Notice tone="info">{t('wiz.smartText')}</Notice>}
          {method === 'manual' && <Notice tone="info">{t('wiz.manualText')}</Notice>}
          <Field label={t('wiz.connName')}><Input value={name} onChange={(e) => setName(e.target.value)} placeholder={mp.name} /></Field>
          {'fields' in md && md.fields.map((f: any) => (
            <Field key={f.key} label={f.label + (f.required ? ' *' : '')} hint={f.help} error={fieldErr[f.key] ? (tx(`error.${fieldErr[f.key]}`) !== `error.${fieldErr[f.key]}` ? tx(`error.${fieldErr[f.key]}`) : fieldErr[f.key]) : undefined}>
              <Input type={f.type === 'password' ? 'password' : 'text'} autoComplete="off" value={fields[f.key] ?? ''} onChange={(e) => setFields({ ...fields, [f.key]: e.target.value })} placeholder={f.placeholder} dir="ltr" />
            </Field>))}
          <div>
            <div className="mb-1 text-sm font-medium">{t('wiz.branches')}</div>
            <p className="mb-2 text-xs text-muted">{t('wiz.branchIdNote')}</p>
            {branches.loading ? <Loading /> : brs.length === 0 ? <Notice tone="warn">{t('wiz.noBranches')}</Notice> : links.map((l, i) => (
              <div key={i} className="mb-2 grid grid-cols-[1fr_1fr_36px] gap-2">
                <Select value={l.branchId} onChange={(e) => setLinks(links.map((x, j) => (j === i ? { ...x, branchId: e.target.value } : x)))}>{brs.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>
                <Input placeholder={t('wiz.externalBranch')} value={l.externalBranchId} onChange={(e) => setLinks(links.map((x, j) => (j === i ? { ...x, externalBranchId: e.target.value } : x)))} dir="ltr" />
                <button className="rounded-lg text-muted hover:bg-black/5 disabled:opacity-30" disabled={links.length === 1} onClick={() => setLinks(links.filter((_, j) => j !== i))} aria-label={t('common.remove')}><Icon name="x" className="mx-auto size-4" /></button>
              </div>))}
            {brs.length > links.length && <Button variant="ghost" size="sm" icon="plus" onClick={() => setLinks([...links, { branchId: brs.find((b: any) => !links.some((l) => l.branchId === b.id))?.id ?? brs[0].id, externalBranchId: '' }])}>{t('wiz.addBranch')}</Button>}
          </div>
          {err && <Notice tone="error">{err}</Notice>}
          <div className="flex justify-between pt-2"><Button variant="secondary" onClick={() => setStep(2)}>{t('common.back')}</Button><Button loading={busy} disabled={!brs.length} onClick={create}>{t('common.continue')}</Button></div>
        </div>
      )}

      {step >= 4 && created && <ConnectionFlow id={created.id} initialSecret={created} step={step} setStep={setStep} onDone={onClose} />}
    </Modal>
  );
}

/** Steps 4 (test) and 5 (activate), shared between the wizard and the detail drawer. */
function ConnectionFlow({ id, initialSecret, step, setStep, onDone }: { id: string; initialSecret?: { webhookSecret?: string | null; webhookUrl?: string | null }; step: number; setStep: (n: number) => void; onDone: () => void }) {
  const { t, tx } = useI18n(); const errText = useErrorText(); const toast = useToast();
  const q = useQuery<any>('/api/connections', { poll: step === 4 ? 5000 : undefined });
  const c = (q.data?.connections ?? []).find((x: any) => x.id === id);
  const [test, setTest] = useState<any>(); const [busy, setBusy] = useState(''); const [polling, setPolling] = useState(false); const [interval, setIntervalSec] = useState('300'); const [err, setErr] = useState<string>();
  useEffect(() => { if (c && !test && step === 4 && (c.method === 'api' || c.method === 'client_credentials')) runTest(); }, [c?.id]); // eslint-disable-line
  const runTest = async () => { setBusy('test'); try { setTest(await POST(`/api/connections/${id}/test`)); } catch (e) { setTest({ ok: false, message: errText(e) }); } finally { setBusy(''); q.reload(); } };
  if (!c) return <Loading />;
  const canPoll = c.capabilities.includes('fetchOrders') && (c.method === 'api' || c.method === 'client_credentials');
  const verified = c.testOk || c.method === 'manual';
  if (step === 4) return (
    <div className="space-y-4">
      <h3 className="font-semibold">{t('wiz.s4')}</h3>
      {c.method === 'manual' && <Notice tone="ok">{t('wiz.manualNoTest')}</Notice>}
      {(c.method === 'api' || c.method === 'client_credentials') && (busy === 'test' ? <div className="flex items-center gap-2 text-sm text-muted"><Icon name="refresh" className="size-4 animate-spin" />{t('wiz.testing')}</div> : test && (
        <Notice tone={test.ok ? 'ok' : test.unsupported ? 'warn' : 'error'} title={test.ok ? t('wiz.testOk') : test.unsupported ? t('wiz.testUnsupported') : t('wiz.testFail')}>{test.message}</Notice>))}
      {c.hasWebhook && <WebhookInfo url={initialSecret?.webhookUrl ?? c.webhookUrl} secret={initialSecret?.webhookSecret} id={id} />}
      {c.method === 'smart_connector' && (c.testOk ? <Notice tone="ok">{t('wiz.webhookReceived')}</Notice> : <Notice tone="info"><span className="inline-flex items-center gap-2"><Icon name="clock" className="size-4" />{t('wiz.webhookWaiting')}</span></Notice>)}
      <div className="flex justify-between pt-2">
        <Button variant="secondary" onClick={onDone}>{t('wiz.finishLater')}</Button>
        <div className="flex gap-2">{(c.method === 'api' || c.method === 'client_credentials') && <Button variant="secondary" icon="refresh" loading={busy === 'test'} onClick={runTest}>{t('wiz.retest')}</Button>}<Button disabled={!verified && c.method !== 'smart_connector'} onClick={() => setStep(5)}>{t('common.continue')}</Button></div>
      </div>
    </div>
  );
  return (
    <div className="space-y-4">
      <h3 className="font-semibold">{t('wiz.s5')}</h3>
      {c.status === 'active' && c.method !== 'manual' && <Notice tone="ok">{t('wiz.alreadyActive')}</Notice>}
      {!verified && <Notice tone="warn">{t('wiz.notVerifiedYet')}</Notice>}
      {c.method === 'api' || c.method === 'client_credentials' ? (canPoll ? (
        <div className="space-y-3 rounded-2xl border border-line p-4"><Toggle checked={polling} onChange={setPolling} label={t('wiz.enablePolling')} />
          {polling && <Field label={t('wiz.pollInterval')} hint={t('wiz.pollHint')}><Select value={interval} onChange={(e) => setIntervalSec(e.target.value)}>{[['60', '1'], ['300', '5'], ['600', '10'], ['900', '15'], ['1800', '30'], ['3600', '60']].map(([s, m]) => <option key={s} value={s}>{t('wiz.everyMin', { n: m })}</option>)}</Select></Field>}</div>
      ) : <Notice tone="info">{t('wiz.noPolling')}</Notice>) : null}
      {err && <Notice tone="error">{err}</Notice>}
      <div className="flex justify-between pt-2"><Button variant="secondary" onClick={() => setStep(4)}>{t('common.back')}</Button>
        <Button loading={busy === 'act'} disabled={!verified} onClick={async () => { setBusy('act'); setErr(undefined); try { await POST(`/api/connections/${id}/activate`, { pollingEnabled: polling && canPoll, pollIntervalSec: Number(interval) }); toast(t('wiz.activated')); onDone(); } catch (e) { setErr(errText(e)); } finally { setBusy(''); } }}>{t('wiz.activate')}</Button></div>
    </div>
  );
}

function WebhookInfo({ url, secret, id }: { url?: string | null; secret?: string | null; id: string }) {
  const { t } = useI18n(); const [s, setS] = useState(secret ?? undefined); const toast = useToast(); const errText = useErrorText(); const [confirm, setConfirm] = useState(false);
  return (
    <div className="space-y-3 rounded-2xl border border-line p-4">
      <div className="flex items-center gap-2 font-medium"><Icon name="link" className="size-4 text-brand" />{t('wh.title')}</div>
      <p className="text-xs text-muted">{t('wh.help')}</p>
      {url && <Field label={t('wh.url')}><Copyable value={url} /></Field>}
      {s ? <><Field label={t('wh.secret')}><Copyable value={s} /></Field><Notice tone="warn">{t('wh.secretOnce')}</Notice></> : <p className="text-xs text-muted">{t('wh.secretHidden')}</p>}
      <p className="text-xs text-muted">{t('wh.signature')}</p>
      <Button size="sm" variant="secondary" onClick={() => setConfirm(true)}>{t('wh.rotate')}</Button>
      {confirm && <Confirm title={t('wh.rotate')} message={t('wh.rotateWarn')} onClose={() => setConfirm(false)} onConfirm={async () => { try { const r = await POST(`/api/connections/${id}/rotate-webhook-secret`); setS(r.webhookSecret); } catch (e) { toast(errText(e), 'err'); } }} />}
    </div>
  );
}

/* ───────────── Detail drawer ───────────── */
function ConnectionDrawer({ id, onClose, dirList }: { id: string; onClose: () => void; dirList: any[] }) {
  const { t, tx, intl } = useI18n(); const { me, can } = useAuth(); const toast = useToast(); const errText = useErrorText();
  const q = useQuery<any>('/api/connections'); const logs = useQuery<any>(`/api/connections/${id}/logs`);
  const c = (q.data?.connections ?? []).find((x: any) => x.id === id);
  const [tab, setTab] = useState<'status' | 'setup' | 'logs'>('status'); const [busy, setBusy] = useState(''); const [confirm, setConfirm] = useState(false); const [flow, setFlow] = useState(0);
  const [syncRes, setSyncRes] = useState<any>(); const [test, setTest] = useState<any>(); const manage = can('marketplaces.manage');
  const [edit, setEdit] = useState<Record<string, string>>({});
  if (!c) return <Drawer title={t('common.loading')} onClose={onClose}><Loading /></Drawer>;
  const mp = dirList.find((m) => m.id === c.marketplaceId); const md = mp?.methods.find((m: any) => m.method === c.method);
  const run = async (k: string, fn: () => Promise<any>) => { setBusy(k); try { return await fn(); } catch (e) { toast(errText(e), 'err'); } finally { setBusy(''); q.reload(); logs.reload(); } };
  const caps = ['fetchOrders', 'acceptOrder', 'rejectOrder', 'updateOrderStatus', 'syncMenu', 'syncAvailability', 'receiveWebhooks'];
  return (
    <Drawer title={<span className="flex items-center gap-3"><MarketplaceMark name={mp?.name ?? c.name} color={mp?.color ?? '#16845B'} className="size-9" />{c.name}</span>} onClose={onClose}>
      <div className="mb-4 flex flex-wrap items-center gap-2"><Badge tone={tone(c.status)} dot>{tx(`conn.${c.status}`)}</Badge><Badge>{tx(`method.${c.method}`)}</Badge>{c.testOk && <Badge tone="green">✓ {t('mp.verified')}</Badge>}</div>
      <Tabs value={tab} onChange={setTab} items={[{ id: 'status', label: t('mp.tabStatus') }, ...(manage ? [{ id: 'setup' as const, label: t('mp.tabSetup') }] : []), { id: 'logs', label: t('mp.tabLogs') }]} />
      {tab === 'status' && (
        <div className="space-y-4">
          {c.lastError && <Notice tone="error" title={t('mp.lastError')}>{c.lastError}</Notice>}
          {c.status === 'expired' && <Notice tone="warn">{t('mp.expiredNote')}</Notice>}
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <Stat l={t('mp.lastSync')} v={c.lastSuccessAt ? dateTime(c.lastSuccessAt, me!.business!.timezone, intl) : t('mp.never')} />
            <Stat l={t('mp.lastTested')} v={c.lastTestedAt ? ago(c.lastTestedAt, intl) : t('mp.never')} />
            <Stat l={t('mp.errors')} v={String(c.errorCount)} /><Stat l={t('mp.failures')} v={String(c.consecutiveFailures)} />
            <Stat l={t('mp.ordersToday')} v={String(c.ordersToday ?? 0)} /><Stat l={t('mp.sales')} v={money(c.salesToday ?? 0, me!.business!.currency, intl)} />
          </dl>
          <div><h4 className="mb-2 text-sm font-semibold">{t('mp.capabilities')}</h4><div className="flex flex-wrap gap-1.5">{caps.map((k) => <Badge key={k} tone={c.capabilities.includes(k) ? 'green' : 'gray'}>{c.capabilities.includes(k) ? '✓' : '✕'} {tx(`cap.${k}`)}</Badge>)}</div><p className="mt-2 text-xs text-muted">{t('mp.capsNote')}</p></div>
          <div><h4 className="mb-2 text-sm font-semibold">{t('mp.branchMap')}</h4><ul className="space-y-1.5 text-sm">{c.branches.map((b: any) => <li key={b.branch_id} className="flex justify-between rounded-xl bg-soft px-3 py-2"><span>{b.branch_name}</span><code className="text-xs text-muted" dir="ltr">{b.external_branch_id ?? '—'}</code></li>)}</ul></div>
          <div className="text-sm"><span className="text-muted">{t('mp.pollingStatus')}: </span><b>{c.pollingEnabled ? t('mp.pollingOn', { n: Math.round(c.pollIntervalSec / 60) }) : t('mp.pollingOff')}</b></div>
          {manage && c.method !== 'manual' && (<div className="flex flex-wrap gap-2 pt-1">
            {(c.method === 'api' || c.method === 'client_credentials') && <Button variant="secondary" icon="zap" loading={busy === 'test'} onClick={() => run('test', async () => setTest(await POST(`/api/connections/${id}/test`)))}>{t('mp.test')}</Button>}
            {c.capabilities.includes('fetchOrders') && ['active', 'error', 'pending'].includes(c.status) && c.method !== 'smart_connector' && <Button variant="secondary" icon="refresh" loading={busy === 'sync'} onClick={() => run('sync', async () => { const r = await POST(`/api/connections/${id}/sync`); setSyncRes(r); })}>{t('mp.syncNow')}</Button>}
            {c.status === 'active' ? <Button variant="secondary" onClick={() => run('pause', () => PATCH(`/api/connections/${id}`, { status: 'paused' }))}>{t('mp.pause')}</Button> : c.testOk && c.status !== 'draft' ? <Button variant="secondary" onClick={() => run('resume', () => PATCH(`/api/connections/${id}`, { status: 'active' }))}>{t('mp.resume')}</Button> : null}
            {c.status === 'draft' || (c.status === 'pending' && c.testOk) ? <Button onClick={() => setFlow(5)}>{t('wiz.activate')}</Button> : null}
          </div>)}
          {test && <Notice tone={test.ok ? 'ok' : test.unsupported || test.pendingWebhook ? 'warn' : 'error'}>{test.message}</Notice>}
          {syncRes && <Notice tone={syncRes.ok ? 'ok' : 'error'}>{syncRes.ok ? t('mp.syncResult', { n: syncRes.summary.created, d: syncRes.summary.duplicates }) : syncRes.error}</Notice>}
          {flow === 5 && <div className="rounded-2xl border border-line p-4"><ConnectionFlow id={id} step={5} setStep={() => setFlow(0)} onDone={() => { setFlow(0); q.reload(); }} /></div>}
          {c.method === 'manual' && <Notice tone="info">{t('mp.manualNote')}</Notice>}
        </div>
      )}
      {tab === 'setup' && manage && (
        <div className="space-y-5">
          {c.hasWebhook && <WebhookInfo url={c.webhookUrl} id={id} />}
          {md && 'fields' in md && (
            <div className="space-y-3">
              <h4 className="text-sm font-semibold">{t('mp.credentials')}</h4><p className="text-xs text-muted">{t('mp.credNote')}</p>
              {md.fields.map((f: any) => (
                <Field key={f.key} label={f.label} hint={f.secret ? (c.secretFields.includes(f.key) ? t('mp.secretStored') : t('mp.secretMissing')) : undefined}>
                  <Input type={f.secret ? 'password' : 'text'} autoComplete="off" dir="ltr" placeholder={f.secret && c.secretFields.includes(f.key) ? '••••••••••••' : ''} value={edit[f.key] ?? (f.secret ? '' : c.settings[f.key] ?? '')} onChange={(e) => setEdit({ ...edit, [f.key]: e.target.value })} />
                </Field>))}
              <Button loading={busy === 'save'} disabled={!Object.keys(edit).length} onClick={() => run('save', async () => { await PATCH(`/api/connections/${id}`, { fields: edit }); setEdit({}); toast(t('mp.credSaved')); })}>{t('common.save')}</Button>
              <Notice tone="info">{t('mp.credInvalidates')}</Notice>
            </div>)}
          {c.capabilities.includes('fetchOrders') && c.testOk && (
            <div className="space-y-3 rounded-2xl border border-line p-4"><Toggle checked={c.pollingEnabled} onChange={(v) => run('poll', () => PATCH(`/api/connections/${id}`, { pollingEnabled: v }))} label={t('wiz.enablePolling')} />
              <Field label={t('wiz.pollInterval')} hint={t('wiz.pollHint')}><Select value={String(c.pollIntervalSec)} onChange={(e) => run('int', () => PATCH(`/api/connections/${id}`, { pollIntervalSec: Number(e.target.value) }))}>{[60, 300, 600, 900, 1800, 3600].map((s) => <option key={s} value={s}>{t('wiz.everyMin', { n: s / 60 })}</option>)}</Select></Field></div>)}
          <Button variant="danger" icon="trash" onClick={() => setConfirm(true)}>{t('mp.disconnect')}</Button>
        </div>
      )}
      {tab === 'logs' && (logs.loading ? <Loading /> : (logs.data?.logs ?? []).length === 0 ? <Empty icon="info" title={t('mp.noLogs')} /> : (
        <ul className="space-y-2">{logs.data.logs.map((l: any, i: number) => <li key={i} className="rounded-xl bg-soft p-3 text-xs"><div className="flex items-center gap-2"><Badge tone={l.level === 'error' ? 'red' : l.level === 'warn' ? 'amber' : 'green'}>{l.level}</Badge><b>{l.event}</b><span className="ms-auto text-muted">{ago(l.created_at, intl)}</span></div><p className="mt-1 break-words text-muted" dir="ltr">{l.message}</p></li>)}</ul>))}
      {confirm && <Confirm danger title={t('mp.disconnect')} message={t('mp.disconnectWarn')} onClose={() => setConfirm(false)} onConfirm={async () => { await run('del', () => DEL(`/api/connections/${id}`)); onClose(); }} />}
    </Drawer>
  );
}
const Stat = ({ l, v }: { l: string; v: string }) => <div className="rounded-xl bg-soft p-3"><dt className="text-[11px] uppercase tracking-wide text-muted">{l}</dt><dd className="mt-0.5 font-medium tabular-nums">{v}</dd></div>;
