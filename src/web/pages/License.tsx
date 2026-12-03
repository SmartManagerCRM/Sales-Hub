import { useState } from 'react';
import { Badge, Button, Card, Confirm, ErrorState, Loading, Notice, PageHeader, useErrorText, useToast } from '../components/ui';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import { useQuery } from '../lib/hooks';
import { DEL } from '../lib/api';
import { ago, dateTime } from '../lib/format';

function Meter({ label, used, max }: { label: string; used: number; max: number }) {
  const p = Math.min(100, Math.round((used / Math.max(1, max)) * 100));
  return <div><div className="mb-1 flex justify-between text-sm"><span>{label}</span><span className="tabular-nums text-muted">{used} / {max}</span></div><div className="h-2 overflow-hidden rounded-full bg-gray-200"><div className={`h-full rounded-full ${p >= 100 ? 'bg-st-cancel' : 'bg-brand'}`} style={{ width: `${p}%` }} /></div></div>;
}
export function LicensePage() {
  const { t, tx, intl } = useI18n(); const { me } = useAuth(); const q = useQuery<any>('/api/license'); const s = useQuery<any>('/api/account/sessions'); const [rev, setRev] = useState<any>(null); const toast = useToast(); const errText = useErrorText();
  if (q.loading && !q.data) return <><PageHeader title={t('nav.license')} /><Loading /></>;
  if (q.error && !q.data) return <><PageHeader title={t('nav.license')} /><ErrorState error={q.error} onRetry={q.reload} /></>;
  const l = q.data.license; const u = q.data.used; const sessions = s.data?.sessions ?? [];
  return (
    <>
      <PageHeader title={t('nav.license')} subtitle={t('li.subtitle')} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-4 p-5"><div className="flex items-center justify-between"><h3 className="font-semibold">{t('li.yourLicense')}</h3>{l && <Badge tone={l.status === 'active' ? 'green' : 'red'} dot>{tx(`lic.${l.status}`)}</Badge>}</div>
          {l ? <>
            <dl className="grid grid-cols-2 gap-3 text-sm"><div><dt className="text-xs text-muted">{t('li.key')}</dt><dd className="font-mono" dir="ltr">SMH-••••-••••-••••-{l.key_hint}</dd></div><div><dt className="text-xs text-muted">{t('li.activated')}</dt><dd>{l.activated_at ? dateTime(l.activated_at, me!.business!.timezone, intl) : '—'}</dd></div><div className="col-span-2"><dt className="text-xs text-muted">{t('li.business')}</dt><dd>{me?.business?.name}</dd></div></dl>
            <Meter label={t('li.branches')} used={u.branches} max={l.max_branches} /><Meter label={t('li.users')} used={u.users} max={l.max_users} /><Meter label={t('li.devices')} used={sessions.length} max={l.max_devices} />
            <Notice tone="info">{t('li.model')}</Notice></> : <Notice tone="warn">{t('li.none')}</Notice>}
          {l?.status === 'revoked' && <Notice tone="error">{t('li.revoked')}</Notice>}
        </Card>
        <Card className="p-5"><h3 className="mb-1 font-semibold">{t('li.devices')}</h3><p className="mb-4 text-sm text-muted">{t('li.devicesHelp')}</p>
          {s.loading && !s.data ? <Loading /> : <ul className="space-y-2">{sessions.map((x: any) => <li key={x.id} className="flex items-center gap-3 rounded-xl bg-soft p-3 text-sm"><div className="min-w-0 flex-1"><div className="truncate">{(x.user_agent || '').slice(0, 70) || t('li.unknownDevice')}</div><div className="text-xs text-muted">{t('li.lastSeen')}: {ago(x.last_seen_at, intl)}</div></div>{x.current ? <Badge tone="green">{t('li.thisDevice')}</Badge> : <Button size="sm" variant="ghost" onClick={() => setRev(x)}>{t('li.signOut')}</Button>}</li>)}</ul>}
        </Card>
      </div>
      {rev && <Confirm title={t('li.signOut')} message={t('li.signOutWarn')} onClose={() => setRev(null)} onConfirm={async () => { try { await DEL(`/api/account/sessions/${rev.id}`); s.reload(); } catch (e) { toast(errText(e), 'err'); } }} />}
    </>
  );
}
