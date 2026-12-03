export const money = (n: number | null | undefined, currency = 'SAR', intl = 'en-US') =>
  n === null || n === undefined ? '—' : new Intl.NumberFormat(intl, { style: 'currency', currency, maximumFractionDigits: 2 }).format(n);
export const num = (n: number | null | undefined, intl = 'en-US', digits = 0) => (n === null || n === undefined ? '—' : new Intl.NumberFormat(intl, { maximumFractionDigits: digits }).format(n));
export const pct = (n: number, intl = 'en-US') => new Intl.NumberFormat(intl, { style: 'percent', maximumFractionDigits: 0 }).format(n);

/** Timestamps are UTC in the database; display in the business time zone. */
export const dateTime = (iso: string | null | undefined, tz: string, intl = 'en-US') =>
  iso ? new Intl.DateTimeFormat(intl, { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso)) : '—';
export const timeOnly = (iso: string | null | undefined, tz: string, intl = 'en-US') =>
  iso ? new Intl.DateTimeFormat(intl, { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) : '—';
export const dayLabel = (day: string, intl = 'en-US') => new Intl.DateTimeFormat(intl, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(day + 'T00:00:00Z'));

export function ago(iso: string | null | undefined, intl = 'en-US'): string {
  if (!iso) return '—';
  const s = Math.round((new Date(iso).getTime() - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat(intl, { numeric: 'auto' });
  const a = Math.abs(s);
  if (a < 60) return rtf.format(Math.round(s), 'second');
  if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  return rtf.format(Math.round(s / 86400), 'day');
}
export const downloadUrl = (url: string) => { const a = document.createElement('a'); a.href = url; a.download = ''; document.body.appendChild(a); a.click(); a.remove(); };

/** Minimal RFC-4180 CSV parser for import. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []; let row: string[] = [], cell = '', q = false;
  const t = text.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x.trim())) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some((x) => x.trim())) rows.push(row);
  const [head, ...body] = rows;
  if (!head) return [];
  const keys = head.map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}
