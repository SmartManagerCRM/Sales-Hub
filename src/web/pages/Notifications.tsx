import { useNavigate } from 'react-router-dom';
import { Button, Card, Empty, ErrorState, Loading, PageHeader, cx } from '../components/ui';
import { Icon } from '../components/Icon';
import { useI18n } from '../i18n';
import { useQuery } from '../lib/hooks';
import { POST } from '../lib/api';
import { ago } from '../lib/format';

export function NotificationsPage() {
  const { t, tx, intl } = useI18n(); const nav = useNavigate(); const q = useQuery<any>('/api/notifications', { poll: 30_000 }); const list = q.data?.notifications ?? [];
  const markAll = async () => { await POST('/api/notifications/read', { all: true }); q.reload(); };
  const open = async (n: any) => { if (!n.read) { await POST('/api/notifications/read', { ids: [n.id] }); } if (n.link) nav(n.link); else q.reload(); };
  return (
    <>
      <PageHeader title={t('nav.notifications')} actions={list.some((n: any) => !n.read) && <Button variant="secondary" icon="check" onClick={markAll}>{t('no.markAll')}</Button>} />
      <Card>
        {q.loading && !q.data ? <Loading /> : q.error && !q.data ? <ErrorState error={q.error} onRetry={q.reload} /> : list.length === 0 ? <Empty icon="bell" title={t('no.empty')} /> : (
          <ul className="divide-y divide-line">{list.map((n: any) => (
            <li key={n.id}><button onClick={() => open(n)} className={cx('flex w-full items-start gap-3 p-4 text-start hover:bg-soft', !n.read && 'bg-mint/40')}>
              <span className={cx('mt-1.5 size-2 shrink-0 rounded-full', n.read ? 'bg-transparent' : 'bg-brand')} />
              <div className="min-w-0 flex-1"><div className="font-medium">{tx(`notif.${n.kind}.title`, n.params) === `notif.${n.kind}.title` ? n.title : tx(`notif.${n.kind}.title`, n.params)}</div><p className="text-sm text-muted">{tx(`notif.${n.kind}.body`, n.params) === `notif.${n.kind}.body` ? n.body : tx(`notif.${n.kind}.body`, n.params)}</p></div>
              <span className="shrink-0 text-xs text-muted">{ago(n.createdAt, intl)}</span><Icon name="chevron" className="size-4 shrink-0 text-muted rtl:rotate-180" /></button></li>))}</ul>)}
      </Card>
    </>
  );
}
