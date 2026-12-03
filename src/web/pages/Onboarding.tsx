import { useState } from 'react';
import { Button, Field, Input, Notice, Select, useErrorText, Card, useToast } from '../components/ui';
import { Icon, Logo } from '../components/Icon';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import { POST } from '../lib/api';
import { useQuery } from '../lib/hooks';
import { ApiError } from '../lib/api';

export function BusinessForm({ initial, submitLabel, onSubmit }: { initial?: any; submitLabel: string; onSubmit: (v: any) => Promise<void> }) {
  const { t, tx } = useI18n(); const meta = useQuery<{ countries: any[]; currencies: any[]; categories: string[] }>('/api/meta'); const errText = useErrorText();
  const [v, setV] = useState({ name: '', category: 'restaurant', country: 'SA', city: '', phone: '', email: '', cr_number: '', vat_number: '', address: '', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone?.includes('Riyadh') ? 'Asia/Riyadh' : 'Asia/Riyadh', currency: 'SAR', ...initial });
  const [err, setErr] = useState<string>(); const [fields, setFields] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  const tzs = (Intl as any).supportedValuesOf ? (Intl as any).supportedValuesOf('timeZone') as string[] : ['Asia/Riyadh'];
  return (
    <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); setErr(undefined); setFields({}); setBusy(true); try { await onSubmit(v); } catch (x) { setErr(errText(x)); const d = (x as ApiError).details; if (d) setFields(Object.fromEntries(Object.entries(d).map(([k, m]) => [k, tx(`error.${m}`)]))); } finally { setBusy(false); } }}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('biz.name')} error={fields.name} className="sm:col-span-2"><Input value={v.name} onChange={set('name')} required /></Field>
        <Field label={t('biz.category')} error={fields.category}><Select value={v.category} onChange={set('category')}>{(meta.data?.categories ?? ['restaurant']).map((c) => <option key={c} value={c}>{tx(`cat.${c}`)}</option>)}</Select></Field>
        <Field label={t('biz.country')} error={fields.country}><Select value={v.country} onChange={set('country')}>{(meta.data?.countries ?? [{ code: 'SA', name: 'Saudi Arabia' }]).map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</Select></Field>
        <Field label={t('biz.city')} error={fields.city}><Input value={v.city} onChange={set('city')} required /></Field>
        <Field label={t('biz.phone')} error={fields.phone}><Input value={v.phone} onChange={set('phone')} required dir="ltr" placeholder="+9665XXXXXXXX" /></Field>
        <Field label={t('biz.email')} error={fields.email}><Input type="email" value={v.email} onChange={set('email')} required dir="ltr" /></Field>
        <Field label={t('biz.cr')} error={fields.cr_number}><Input value={v.cr_number ?? ''} onChange={set('cr_number')} dir="ltr" /></Field>
        <Field label={t('biz.vat')} error={fields.vat_number}><Input value={v.vat_number ?? ''} onChange={set('vat_number')} dir="ltr" /></Field>
        <Field label={t('biz.currency')} error={fields.currency}><Select value={v.currency} onChange={set('currency')}>{(meta.data?.currencies ?? [{ code: 'SAR', name: 'Saudi Riyal' }]).map((c) => <option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}</Select></Field>
        <Field label={t('biz.timezone')} error={fields.timezone} className="sm:col-span-2"><Select value={v.timezone} onChange={set('timezone')}>{tzs.map((z) => <option key={z}>{z}</option>)}</Select></Field>
        <Field label={t('biz.address')} error={fields.address} className="sm:col-span-2"><Input value={v.address} onChange={set('address')} required /></Field>
      </div>
      {err && <Notice tone="error">{err}</Notice>}
      <Button type="submit" loading={busy} size="lg" className="w-full sm:w-auto">{submitLabel}</Button>
    </form>
  );
}

export function LicenseActivate({ onDone }: { onDone: () => void }) {
  const { t } = useI18n(); const errText = useErrorText(); const toast = useToast();
  const [key, setKey] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string>(); const [mode, setMode] = useState<'activate' | 'restore'>('activate');
  return (
    <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); setErr(undefined); setBusy(true); try { await POST(mode === 'activate' ? '/api/license/activate' : '/api/license/restore', { key }); toast(t('license.activated')); onDone(); } catch (x) { setErr(errText(x)); } finally { setBusy(false); } }}>
      <Field label={t('license.keyLabel')} hint={t(mode === 'activate' ? 'license.keyHint' : 'license.restoreHint')}><Input value={key} onChange={(e) => setKey(e.target.value)} placeholder="SMH-XXXX-XXXX-XXXX-XXXX" dir="ltr" required className="font-mono tracking-wider" /></Field>
      {err && <Notice tone="error">{err}</Notice>}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={busy} icon="key">{t(mode === 'activate' ? 'license.activate' : 'license.restore')}</Button>
        <button type="button" className="text-sm text-brand hover:underline" onClick={() => { setMode(mode === 'activate' ? 'restore' : 'activate'); setErr(undefined); }}>{t(mode === 'activate' ? 'license.switchRestore' : 'license.switchActivate')}</button>
      </div>
    </form>
  );
}

export function Onboarding() {
  const { t } = useI18n(); const { me, refresh, logout } = useAuth();
  const [step, setStep] = useState<1 | 2>(1);
  const create = async (v: any) => { await POST('/api/business', v); await refresh(); setStep(2); };
  return (
    <div className="min-h-dvh bg-soft">
      <header className="flex items-center justify-between border-b border-line bg-white px-4 py-3 sm:px-8"><div className="flex items-center gap-2"><Logo className="size-8" /><span className="font-semibold text-forest">SmartManager</span></div><Button variant="ghost" size="sm" icon="logout" onClick={logout}>{t('auth.logout')}</Button></header>
      <main className="mx-auto max-w-2xl px-4 py-8 sm:py-12">
        <ol className="mb-8 flex items-center gap-3 text-sm">
          {[t('onboard.step1'), t('onboard.step2')].map((s, i) => (
            <li key={s} className="flex flex-1 items-center gap-2"><span className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold ${step > i + 1 || (me?.business && i === 0) ? 'bg-brand text-white' : step === i + 1 ? 'bg-forest text-white' : 'bg-gray-200 text-muted'}`}>{(me?.business && i === 0) ? <Icon name="check" className="size-4" /> : i + 1}</span><span className={step === i + 1 ? 'font-semibold' : 'text-muted'}>{s}</span>{i === 0 && <span className="h-px flex-1 bg-line" />}</li>
          ))}
        </ol>
        <Card className="p-5 sm:p-7">
          {!me?.business && step === 1 ? (<><h1 className="text-xl font-semibold text-forest">{t('onboard.bizTitle')}</h1><p className="mb-5 mt-1 text-sm text-muted">{t('onboard.bizSub')}</p><BusinessForm initial={{ email: me?.user?.email }} submitLabel={t('common.continue')} onSubmit={create} /></>) : (
            <><h1 className="text-xl font-semibold text-forest">{t('onboard.licTitle')}</h1><p className="mb-5 mt-1 text-sm text-muted">{t('onboard.licSub')}</p><LicenseActivate onDone={async () => { await refresh(); window.location.href = '/'; }} /></>
          )}
        </Card>
      </main>
    </div>
  );
}
