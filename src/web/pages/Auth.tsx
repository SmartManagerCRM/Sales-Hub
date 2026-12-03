import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Field, Input, Notice, Spinner, useErrorText } from '../components/ui';
import { Icon, Logo } from '../components/Icon';
import { useI18n, LOCALES } from '../i18n';
import { useAuth } from '../lib/auth';
import { ApiError, GET, POST } from '../lib/api';
import { useQuery } from '../lib/hooks';

function Shell({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  const { t, locale, setLocale } = useI18n();
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      <section className="relative hidden overflow-hidden bg-forest p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -end-24 -top-24 size-96 rounded-full bg-brand/30 blur-3xl" /><div className="absolute -bottom-32 -start-16 size-96 rounded-full bg-[#1f6f55]/40 blur-3xl" />
        <div className="relative flex items-center gap-3"><Logo className="size-11" /><div><div className="text-lg font-semibold">SmartManager</div><div className="text-sm text-white/60">Marketplace Hub</div></div></div>
        <div className="relative">
          <h2 className="max-w-md text-4xl font-semibold leading-tight tracking-tight">{t('landing.headline')}</h2>
          <p className="mt-4 max-w-md text-white/70">{t('landing.sub')}</p>
          <ul className="mt-8 space-y-3.5 text-[15px]">
            {(['landing.f1', 'landing.f2', 'landing.f3', 'landing.f4'] as const).map((k) => <li key={k} className="flex items-start gap-3"><span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-white/15"><Icon name="check" className="size-3.5" stroke={2.6} /></span>{t(k)}</li>)}
          </ul>
          <div className="mt-10 flex flex-wrap gap-2">{['HungerStation', 'Mrsool', 'Keeta', 'The Chefz'].map((m) => <span key={m} className="rounded-full border border-white/20 px-3 py-1 text-xs text-white/80">{m}</span>)}</div>
        </div>
        <p className="relative text-xs text-white/50">{t('landing.oneTime')}</p>
      </section>
      <section className="flex flex-col bg-white">
        <div className="flex items-center justify-between p-4 sm:p-6">
          <div className="flex items-center gap-2 lg:invisible"><Logo className="size-8" /><span className="font-semibold text-forest">SmartManager</span></div>
          <div className="flex gap-1 rounded-xl bg-soft p-1 text-xs font-medium">
            {LOCALES.filter((l) => l.available).map((l) => <button key={l.code} onClick={() => setLocale(l.code)} className={`rounded-lg px-3 py-1.5 ${locale === l.code ? 'bg-white text-forest shadow-sm' : 'text-muted'}`}>{l.label}</button>)}
          </div>
        </div>
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-5 pb-12">
          <h1 className="text-2xl font-semibold tracking-tight text-forest">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm text-muted">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </div>
      </section>
    </div>
  );
}

function GoogleButton({ label }: { label: string }) {
  const cfg = useQuery<{ google: boolean }>('/api/auth/config');
  const { t } = useI18n();
  if (!cfg.data) return null;
  return (
    <>
      <a href={cfg.data.google ? '/api/auth/google/start' : undefined} aria-disabled={!cfg.data.google} title={cfg.data.google ? undefined : t('auth.googleOff')}
        className={`flex h-11 w-full items-center justify-center gap-3 rounded-xl border border-line bg-white text-sm font-medium ${cfg.data.google ? 'hover:bg-soft' : 'cursor-not-allowed opacity-50'}`}>
        <svg viewBox="0 0 48 48" className="size-5"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" /><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z" /><path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 0 1 0-9.4l-7.9-6.1a24 24 0 0 0 0 21.6z" /><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.9 2.3-8.4 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" /></svg>
        {label}
      </a>
      {!cfg.data.google && <p className="mt-1.5 text-center text-xs text-muted">{t('auth.googleOff')}</p>}
      <div className="my-5 flex items-center gap-3 text-xs text-muted"><span className="h-px flex-1 bg-line" />{t('auth.or')}<span className="h-px flex-1 bg-line" /></div>
    </>
  );
}

const useFormErrors = () => {
  const errText = useErrorText(); const { tx } = useI18n();
  const [err, setErr] = useState<string>(); const [fields, setFields] = useState<Record<string, string>>({});
  return { err, fields, set: (e: unknown) => { setErr(errText(e)); const d = (e as ApiError)?.details; setFields(d && typeof d === 'object' ? Object.fromEntries(Object.entries(d).map(([k, v]) => [k, tx(`error.${v}`)])) : {}); }, clear: () => { setErr(undefined); setFields({}); } };
};

export function LoginPage() {
  const { t } = useI18n(); const { refresh } = useAuth(); const nav = useNavigate(); const [q] = useSearchParams();
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [busy, setBusy] = useState(false); const f = useFormErrors();
  const oauthErr = q.get('error');
  const submit = async (e: FormEvent) => { e.preventDefault(); f.clear(); setBusy(true); try { await POST('/api/auth/login', { email, password }); await refresh(); nav('/'); } catch (x) { f.set(x); } finally { setBusy(false); } };
  return (
    <Shell title={t('auth.welcomeBack')} subtitle={t('auth.loginSub')}>
      {oauthErr && <div className="mb-4"><Notice tone="error">{t('auth.oauthError')}</Notice></div>}
      <GoogleButton label={t('auth.google')} />
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label={t('auth.email')}><Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required dir="ltr" /></Field>
        <Field label={t('auth.password')}><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required dir="ltr" /></Field>
        {f.err && <Notice tone="error">{f.err}</Notice>}
        <Button type="submit" loading={busy} className="w-full" size="lg">{t('auth.login')}</Button>
      </form>
      <div className="mt-5 flex justify-between text-sm"><Link to="/forgot" className="text-brand hover:underline">{t('auth.forgot')}</Link><Link to="/register" className="font-medium text-brand hover:underline">{t('auth.createAccount')}</Link></div>
    </Shell>
  );
}

export function RegisterPage() {
  const { t, locale } = useI18n(); const { refresh } = useAuth(); const nav = useNavigate();
  const [v, setV] = useState({ name: '', email: '', password: '', confirm: '' }); const [busy, setBusy] = useState(false); const f = useFormErrors();
  const set = (k: keyof typeof v) => (e: any) => setV({ ...v, [k]: e.target.value });
  const submit = async (e: FormEvent) => { e.preventDefault(); f.clear(); setBusy(true); try { await POST('/api/auth/register', { ...v, locale }); await refresh(); nav('/onboarding'); } catch (x) { f.set(x); } finally { setBusy(false); } };
  return (
    <Shell title={t('auth.createTitle')} subtitle={t('auth.createSub')}>
      <GoogleButton label={t('auth.googleSignup')} />
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label={t('auth.fullName')} error={f.fields.name}><Input value={v.name} onChange={set('name')} autoComplete="name" required /></Field>
        <Field label={t('auth.email')} error={f.fields.email}><Input type="email" value={v.email} onChange={set('email')} autoComplete="email" required dir="ltr" /></Field>
        <Field label={t('auth.password')} error={f.fields.password} hint={t('auth.passwordHint')}><Input type="password" value={v.password} onChange={set('password')} autoComplete="new-password" required dir="ltr" /></Field>
        <Field label={t('auth.confirm')} error={f.fields.confirm}><Input type="password" value={v.confirm} onChange={set('confirm')} autoComplete="new-password" required dir="ltr" /></Field>
        {f.err && <Notice tone="error">{f.err}</Notice>}
        <Button type="submit" loading={busy} className="w-full" size="lg">{t('auth.createAccount')}</Button>
      </form>
      <p className="mt-5 text-center text-sm text-muted">{t('auth.haveAccount')} <Link to="/login" className="font-medium text-brand hover:underline">{t('auth.login')}</Link></p>
    </Shell>
  );
}

export function ForgotPage() {
  const { t } = useI18n(); const [email, setEmail] = useState(''); const [done, setDone] = useState<{ devLink?: string }>(); const [busy, setBusy] = useState(false); const f = useFormErrors();
  return (
    <Shell title={t('auth.forgotTitle')} subtitle={t('auth.forgotSub')}>
      {done ? <div className="space-y-3"><Notice tone="ok">{t('auth.resetSent')}</Notice>{done.devLink && <a className="block text-sm text-brand underline" href={done.devLink}>{t('auth.devLink')}</a>}</div> : (
        <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); f.clear(); setBusy(true); try { setDone(await POST('/api/auth/forgot', { email })); } catch (x) { f.set(x); } finally { setBusy(false); } }}>
          <Field label={t('auth.email')}><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required dir="ltr" /></Field>
          {f.err && <Notice tone="error">{f.err}</Notice>}
          <Button type="submit" loading={busy} className="w-full" size="lg">{t('auth.sendReset')}</Button>
        </form>)}
      <p className="mt-5 text-center text-sm"><Link to="/login" className="text-brand hover:underline">{t('auth.backToLogin')}</Link></p>
    </Shell>
  );
}

export function ResetPage() {
  const { t } = useI18n(); const [q] = useSearchParams(); const [pw, setPw] = useState(''); const [done, setDone] = useState(false); const [busy, setBusy] = useState(false); const f = useFormErrors();
  return (
    <Shell title={t('auth.resetTitle')}>
      {done ? <div className="space-y-4"><Notice tone="ok">{t('auth.resetDone')}</Notice><Link to="/login"><Button className="w-full">{t('auth.login')}</Button></Link></div> : (
        <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); f.clear(); setBusy(true); try { await POST('/api/auth/reset', { token: q.get('token'), password: pw }); setDone(true); } catch (x) { f.set(x); } finally { setBusy(false); } }}>
          <Field label={t('auth.newPassword')} error={f.fields.password} hint={t('auth.passwordHint')}><Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} required autoComplete="new-password" dir="ltr" /></Field>
          {f.err && <Notice tone="error">{f.err}</Notice>}
          <Button type="submit" loading={busy} className="w-full" size="lg">{t('auth.resetPassword')}</Button>
        </form>)}
    </Shell>
  );
}

export function VerifyPage() {
  const { t } = useI18n(); const [q] = useSearchParams(); const { refresh, me } = useAuth(); const [state, setState] = useState<'loading' | 'ok' | 'err'>('loading');
  useEffect(() => { POST('/api/auth/verify', { token: q.get('token') }).then(() => { setState('ok'); refresh(); }).catch(() => setState('err')); }, []); // eslint-disable-line
  return (
    <Shell title={t('auth.verifyTitle')}>
      {state === 'loading' ? <Spinner className="size-6 text-brand" /> : state === 'ok' ? <Notice tone="ok">{t('auth.verified')}</Notice> : <Notice tone="error">{t('error.invalid_or_expired_token')}</Notice>}
      <Link to={me?.user ? '/' : '/login'}><Button className="mt-5 w-full" variant="secondary">{t('auth.continue')}</Button></Link>
    </Shell>
  );
}

export function AcceptInvite() {
  const { t } = useI18n(); const [q] = useSearchParams(); const { refresh } = useAuth(); const nav = useNavigate();
  const [v, setV] = useState({ name: '', password: '' }); const [busy, setBusy] = useState(false); const f = useFormErrors();
  return (
    <Shell title={t('auth.inviteTitle')} subtitle={t('auth.inviteSub')}>
      <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); f.clear(); setBusy(true); try { await POST('/api/auth/accept-invite', { token: q.get('token'), ...v }); await refresh(); nav('/'); } catch (x) { f.set(x); } finally { setBusy(false); } }}>
        <Field label={t('auth.fullName')}><Input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
        <Field label={t('auth.password')} error={f.fields.password} hint={t('auth.passwordHint')}><Input type="password" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} required autoComplete="new-password" dir="ltr" /></Field>
        {f.err && <Notice tone="error">{f.err}</Notice>}
        <Button type="submit" loading={busy} className="w-full" size="lg">{t('auth.acceptInvite')}</Button>
      </form>
    </Shell>
  );
}
export { GET };
