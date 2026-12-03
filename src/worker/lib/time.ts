/** Business-time helpers. Everything is stored in UTC; ranges are computed in the business time zone. */
export function tzOffsetMinutes(date: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(date);
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
  return Math.round((asUtc - date.getTime()) / 60000);
}
/** UTC instant at which the local calendar day containing `date` begins. */
export function startOfLocalDay(date: Date, tz: string): Date {
  const off = tzOffsetMinutes(date, tz);
  const local = new Date(date.getTime() + off * 60000);
  const utcMidnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  return new Date(utcMidnight - off * 60000);
}
export interface Range { from: string; to: string; offsetMinutes: number; key: string }
export function resolveRange(key: string, tz: string, fromStr?: string | null, toStr?: string | null, now = new Date()): Range {
  const today = startOfLocalDay(now, tz);
  const day = 86400_000;
  const offsetMinutes = tzOffsetMinutes(now, tz);
  let from = today, to = new Date(today.getTime() + day);
  if (key === 'yesterday') { from = new Date(today.getTime() - day); to = today; }
  else if (key === '7d') from = new Date(today.getTime() - 6 * day);
  else if (key === '30d') from = new Date(today.getTime() - 29 * day);
  else if (key === 'custom' && fromStr && toStr && /^\d{4}-\d{2}-\d{2}$/.test(fromStr) && /^\d{4}-\d{2}-\d{2}$/.test(toStr)) {
    const f = startOfLocalDay(new Date(`${fromStr}T12:00:00Z`), tz), t = startOfLocalDay(new Date(`${toStr}T12:00:00Z`), tz);
    if (t >= f) { from = f; to = new Date(t.getTime() + day); if (to.getTime() - from.getTime() > 366 * day) from = new Date(to.getTime() - 366 * day); }
  } else key = 'today';
  return { from: from.toISOString(), to: to.toISOString(), offsetMinutes, key };
}
