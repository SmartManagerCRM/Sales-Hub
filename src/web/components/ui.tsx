import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Icon } from './Icon';
import { useI18n } from '../i18n';
import { ApiError } from '../lib/api';

const cx = (...a: (string | false | undefined | null)[]) => a.filter(Boolean).join(' ');
export { cx };

/* ── Button ── */
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'soft'; loading?: boolean; size?: 'sm' | 'md' | 'lg'; icon?: string };
export function Button({ variant = 'primary', loading, size = 'md', icon, className, children, disabled, ...p }: BtnProps) {
  const v = {
    primary: 'bg-brand text-white hover:bg-brand-600 shadow-sm shadow-brand/20', secondary: 'bg-white text-ink border border-line hover:bg-soft',
    ghost: 'text-ink hover:bg-black/5', danger: 'bg-st-cancel text-white hover:bg-red-700', soft: 'bg-mint text-forest hover:bg-[#d9eee3]'
  }[variant];
  const s = { sm: 'h-8 px-3 text-xs gap-1.5', md: 'h-10 px-4 text-sm gap-2', lg: 'h-12 px-6 text-base gap-2' }[size];
  return (
    <button {...p} disabled={disabled || loading} className={cx('inline-flex items-center justify-center rounded-xl font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed select-none whitespace-nowrap', v, s, className)}>
      {loading ? <Spinner className="size-4" /> : icon ? <Icon name={icon} className="size-4" /> : null}
      {children}
    </button>
  );
}

export const Spinner = ({ className = 'size-5' }: { className?: string }) => (
  <svg className={cx('animate-spin', className)} viewBox="0 0 24 24" fill="none" role="status" aria-label="loading"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".25" strokeWidth="3" /><path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></svg>
);

export const Card = ({ children, className, ...p }: { children: ReactNode; className?: string } & React.HTMLAttributes<HTMLDivElement>) => <div {...p} className={cx('card', className)}>{children}</div>;

/* ── Badges ── */
const TONES: Record<string, string> = {
  gray: 'bg-gray-100 text-gray-700', green: 'bg-mint text-brand-600', blue: 'bg-blue-50 text-st-new', orange: 'bg-orange-50 text-st-prep',
  purple: 'bg-violet-50 text-st-ready', red: 'bg-red-50 text-st-cancel', late: 'bg-[#fdeee9] text-st-late', amber: 'bg-amber-50 text-amber-700'
};
export const Badge = ({ tone = 'gray', children, dot, className }: { tone?: keyof typeof TONES | string; children: ReactNode; dot?: boolean; className?: string }) => (
  <span className={cx('inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap', TONES[tone] ?? TONES.gray, className)}>
    {dot && <span className="size-1.5 rounded-full bg-current" />}{children}
  </span>
);
export const STATUS_TONE: Record<string, string> = { new: 'blue', accepted: 'blue', preparing: 'orange', ready: 'purple', assigned: 'purple', out_for_delivery: 'purple', completed: 'green', cancelled: 'red', delayed: 'late' };
export const STATUS_COLOR: Record<string, string> = { new: '#2563eb', accepted: '#60a5fa', preparing: '#ea7a0b', ready: '#7c3aed', assigned: '#a78bfa', out_for_delivery: '#8b5cf6', completed: '#16845b', cancelled: '#dc2626', delayed: '#e4572e' };
export function StatusBadge({ status, delayed }: { status: string; delayed?: boolean }) {
  const { tx } = useI18n();
  return <span className="inline-flex items-center gap-1"><Badge tone={STATUS_TONE[status] ?? 'gray'} dot>{tx(`status.${status}`)}</Badge>{delayed && <Badge tone="late">{tx('status.delayed')}</Badge>}</span>;
}

/* ── Form fields ── */
export function Field({ label, error, hint, children, className }: { label?: string; error?: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      {label && <span className="mb-1.5 block text-sm font-medium text-ink">{label}</span>}
      {children}
      {hint && !error && <span className="mt-1 block text-xs text-muted">{hint}</span>}
      {error && <span className="mt-1 block text-xs text-st-cancel" role="alert">{error}</span>}
    </label>
  );
}
const inputCls = 'w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm text-ink placeholder:text-muted/70 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-soft disabled:text-muted';
export const Input = ({ className, invalid, ...p }: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) => <input {...p} className={cx(inputCls, invalid && 'border-st-cancel', className)} />;
export const Select = ({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(inputCls, 'pe-8', className)}>{children}</select>;
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(inputCls, 'min-h-20', className)} />;
export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)} className="inline-flex items-center gap-3 disabled:opacity-50">
      <span className={cx('relative h-6 w-11 rounded-full transition-colors', checked ? 'bg-brand' : 'bg-gray-300')}>
        <span className={cx('absolute top-0.5 size-5 rounded-full bg-white shadow transition-all', checked ? 'start-[22px]' : 'start-0.5')} />
      </span>
      {label && <span className="text-sm">{label}</span>}
    </button>
  );
}

/* ── Overlays ── */
function useEscape(onClose: () => void) { useEffect(() => { const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]); }
function useLock() { useEffect(() => { const prev = document.body.style.overflow; document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = prev; }; }, []); }

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const { t } = useI18n(); const id = useId(); useEscape(onClose); useLock();
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby={id}>
      <div className="absolute inset-0 bg-forest/40 backdrop-blur-[2px] anim-fade" onClick={onClose} />
      <div className={cx('anim-pop relative flex max-h-[92dvh] w-full flex-col rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}>
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 id={id} className="text-lg font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-black/5" aria-label={t('common.close')}><Icon name="x" /></button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3 safe-b">{footer}</div>}
      </div>
    </div>
  );
}

export function Drawer({ title, onClose, children, footer }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const { t } = useI18n(); useEscape(onClose); useLock();
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-forest/40 backdrop-blur-[2px] anim-fade" onClick={onClose} />
      <aside className="anim-slide absolute inset-y-0 end-0 flex w-full max-w-xl flex-col bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-4 safe-t">
          <div className="min-w-0 text-lg font-semibold">{title}</div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-black/5" aria-label={t('common.close')}><Icon name="x" /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3 safe-b">{footer}</div>}
      </aside>
    </div>
  );
}

export function Confirm({ title, message, onConfirm, onClose, danger, confirmLabel }: { title: string; message: string; onConfirm: () => Promise<unknown> | void; onClose: () => void; danger?: boolean; confirmLabel?: string }) {
  const { t } = useI18n(); const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button variant={danger ? 'danger' : 'primary'} loading={busy} onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); } onClose(); }}>{confirmLabel ?? t('common.confirm')}</Button></>}>
      <p className="text-sm text-muted">{message}</p>
    </Modal>
  );
}

/* ── States ── */
export function Empty({ icon = 'box', title, text, action }: { icon?: string; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="mb-4 grid size-14 place-items-center rounded-2xl bg-mint text-brand"><Icon name={icon} className="size-7" /></div>
      <h3 className="text-base font-semibold">{title}</h3>
      {text && <p className="mt-1 max-w-sm text-sm text-muted">{text}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
export const Loading = () => <div className="grid place-items-center py-16 text-brand"><Spinner className="size-7" /></div>;
export function ErrorState({ error, onRetry }: { error: ApiError | Error; onRetry?: () => void }) {
  const { t, tx } = useI18n();
  const offline = (error as ApiError).code === 'offline';
  const msg = (error as ApiError).code ? tx(`error.${(error as ApiError).code}`) : error.message;
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <div className="mb-3 grid size-12 place-items-center rounded-2xl bg-red-50 text-st-cancel"><Icon name={offline ? 'wifioff' : 'alert'} className="size-6" /></div>
      <p className="max-w-md text-sm text-muted">{offline ? t('offline.unavailable') : msg}</p>
      {onRetry && <Button className="mt-4" variant="secondary" icon="refresh" onClick={onRetry}>{t('common.retry')}</Button>}
    </div>
  );
}
export function useErrorText() {
  const { tx } = useI18n();
  return (e: unknown) => {
    const x = e as ApiError;
    if (!x?.code) return (e as Error)?.message ?? 'Error';
    const base = tx(`error.${x.code}`);
    if (base !== `error.${x.code}`) return base;
    return x.message || x.code;
  };
}

/* ── Toasts ── */
const ToastCtx = createContext<(msg: string, tone?: 'ok' | 'err') => void>(() => undefined);
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; msg: string; tone: string }[]>([]);
  const n = useRef(0);
  const push = useCallback((msg: string, tone: 'ok' | 'err' = 'ok') => {
    const id = ++n.current; setItems((i) => [...i, { id, msg, tone }]);
    setTimeout(() => setItems((i) => i.filter((x) => x.id !== id)), 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 lg:bottom-6" aria-live="polite">
        {items.map((i) => (
          <div key={i.id} className={cx('anim-pop pointer-events-auto flex max-w-md items-center gap-2 rounded-xl px-4 py-3 text-sm text-white shadow-lg', i.tone === 'ok' ? 'bg-forest' : 'bg-st-cancel')}>
            <Icon name={i.tone === 'ok' ? 'check' : 'alert'} className="size-4 shrink-0" /><span>{i.msg}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ── Layout bits ── */
export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0"><h1 className="text-xl font-semibold tracking-tight text-forest sm:text-2xl">{title}</h1>{subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}</div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { id: T; label: string; badge?: number }[] }) {
  return (
    <div className="scroll-thin -mx-1 mb-4 flex gap-1 overflow-x-auto px-1 pb-1" role="tablist">
      {items.map((i) => (
        <button key={i.id} role="tab" aria-selected={value === i.id} onClick={() => onChange(i.id)}
          className={cx('inline-flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium transition-colors', value === i.id ? 'bg-forest text-white' : 'bg-white text-muted hover:text-ink border border-line')}>
          {i.label}{i.badge !== undefined && <span className={cx('rounded-full px-1.5 text-[11px]', value === i.id ? 'bg-white/20' : 'bg-soft')}>{i.badge}</span>}
        </button>
      ))}
    </div>
  );
}
export function Notice({ tone = 'info', children, title }: { tone?: 'info' | 'warn' | 'error' | 'ok'; title?: string; children: ReactNode }) {
  const c = { info: 'bg-blue-50 text-blue-900 border-blue-100', warn: 'bg-amber-50 text-amber-900 border-amber-100', error: 'bg-red-50 text-red-900 border-red-100', ok: 'bg-mint text-forest border-[#cfe8dc]' }[tone];
  return <div className={cx('flex gap-3 rounded-xl border p-3.5 text-sm', c)}><Icon name={tone === 'ok' ? 'check' : tone === 'info' ? 'info' : 'alert'} className="mt-0.5 size-4 shrink-0" /><div className="min-w-0">{title && <p className="font-semibold">{title}</p>}<div className={title ? 'mt-0.5 opacity-90' : ''}>{children}</div></div></div>;
}
export const Table = ({ children }: { children: ReactNode }) => <div className="scroll-thin overflow-x-auto"><table className="w-full min-w-[640px] text-sm">{children}</table></div>;
export const Th = ({ children, className }: { children?: ReactNode; className?: string }) => <th className={cx('whitespace-nowrap border-b border-line px-4 py-2.5 text-start text-xs font-semibold uppercase tracking-wide text-muted', className)}>{children}</th>;
export const Td = ({ children, className, ...p }: { children?: ReactNode; className?: string } & React.TdHTMLAttributes<HTMLTableCellElement>) => <td {...p} className={cx('border-b border-line/70 px-4 py-3 align-middle', className)}>{children}</td>;
export function Copyable({ value, label }: { value: string; label?: string }) {
  const { t } = useI18n(); const toast = useToast();
  return (
    <div className="flex items-center gap-2 rounded-xl border border-line bg-soft px-3 py-2">
      <code className="min-w-0 flex-1 break-all text-xs" dir="ltr">{value}</code>
      <button type="button" className="rounded-lg p-1.5 text-muted hover:bg-black/5" aria-label={label ?? t('common.copy')} onClick={() => navigator.clipboard?.writeText(value).then(() => toast(t('common.copied')))}><Icon name="copy" className="size-4" /></button>
    </div>
  );
}
export function Avatar({ name, color = '#16845B' }: { name: string; color?: string }) {
  return <span className="grid size-9 shrink-0 place-items-center rounded-full text-sm font-semibold text-white" style={{ background: color }}>{(name || '?').trim().slice(0, 1).toUpperCase()}</span>;
}
export function MarketplaceMark({ name, color, className = 'size-10' }: { name: string; color: string; className?: string }) {
  return <span className={cx('grid shrink-0 place-items-center rounded-xl text-sm font-bold text-white', className)} style={{ background: color }} aria-hidden="true">{name.replace(/^the\s+/i, '').slice(0, 2).toUpperCase()}</span>;
}
