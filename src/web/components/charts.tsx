import { useState } from 'react';

/** Small dependency-free SVG charts. Always rendered LTR (time flows left→right in both languages). */
export function AreaChart({ data, format, height = 200, color = '#16845B', label }: { data: { label: string; value: number }[]; format: (n: number) => string; height?: number; color?: string; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 640, H = height, pad = { l: 8, r: 8, t: 16, b: 26 };
  const max = Math.max(1, ...data.map((d) => d.value));
  const x = (i: number) => pad.l + (data.length <= 1 ? (W - pad.l - pad.r) / 2 : (i * (W - pad.l - pad.r)) / (data.length - 1));
  const y = (v: number) => pad.t + (1 - v / max) * (H - pad.t - pad.b);
  const pts = data.map((d, i) => `${x(i)},${y(d.value)}`);
  const line = pts.length ? `M${pts.join('L')}` : '';
  const area = pts.length ? `${line}L${x(data.length - 1)},${H - pad.b}L${x(0)},${H - pad.b}Z` : '';
  const step = Math.ceil(data.length / 7);
  return (
    <div dir="ltr" className="relative w-full" role="img" aria-label={label}>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" preserveAspectRatio="none" style={{ height }}>
        <defs><linearGradient id="ag" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={color} stopOpacity=".28" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
        {[0.25, 0.5, 0.75, 1].map((f) => <line key={f} x1={pad.l} x2={W - pad.r} y1={pad.t + (1 - f) * (H - pad.t - pad.b)} y2={pad.t + (1 - f) * (H - pad.t - pad.b)} stroke="#e3e9e6" strokeDasharray="3 4" />)}
        {area && <path d={area} fill="url(#ag)" />}
        {line && <path d={line} fill="none" stroke={color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
        {data.map((d, i) => (
          <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onTouchStart={() => setHover(i)}>
            <rect x={x(i) - 14} y={0} width={28} height={H} fill="transparent" />
            {(hover === i || data.length === 1) && <circle cx={x(i)} cy={y(d.value)} r="4.5" fill="#fff" stroke={color} strokeWidth="2.5" />}
            {i % step === 0 && <text x={x(i)} y={H - 6} textAnchor="middle" fontSize="11" fill="#73817b">{d.label}</text>}
          </g>
        ))}
      </svg>
      {hover !== null && data[hover] && (
        <div className="pointer-events-none absolute top-1 rounded-lg bg-forest px-2.5 py-1.5 text-xs text-white shadow-lg" style={{ left: `${Math.min(80, Math.max(2, (x(hover) / W) * 100 - 8))}%` }}>
          <div className="opacity-70">{data[hover].label}</div><div className="font-semibold">{format(data[hover].value)}</div>
        </div>
      )}
    </div>
  );
}

export function BarChart({ data, format, height = 180, label }: { data: { label: string; value: number; color?: string }[]; format: (n: number) => string; height?: number; label: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div dir="ltr" className="flex items-end gap-2.5" style={{ height }} role="img" aria-label={label}>
      {data.map((d) => (
        <div key={d.label} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5" title={`${d.label}: ${format(d.value)}`}>
          <span className="text-xs font-semibold text-ink">{format(d.value)}</span>
          <div className="w-full max-w-14 rounded-t-lg transition-all" style={{ height: `${Math.max(3, (d.value / max) * (height - 56))}px`, background: d.color ?? '#16845B' }} />
          <span className="w-full truncate text-center text-[11px] text-muted">{d.label}</span>
        </div>
      ))}
    </div>
  );
}

export function Donut({ data, total, centerLabel, label }: { data: { label: string; value: number; color: string }[]; total: number; centerLabel: string; label: string }) {
  const R = 52, C = 2 * Math.PI * R;
  let off = 0;
  return (
    <div className="flex flex-wrap items-center gap-6" role="img" aria-label={label}>
      <svg viewBox="0 0 140 140" className="size-36 shrink-0 -rotate-90">
        <circle cx="70" cy="70" r={R} fill="none" stroke="#eef2f0" strokeWidth="16" />
        {total > 0 && data.filter((d) => d.value > 0).map((d) => {
          const len = (d.value / total) * C; const el = <circle key={d.label} cx="70" cy="70" r={R} fill="none" stroke={d.color} strokeWidth="16" strokeDasharray={`${Math.max(0, len - 2)} ${C}`} strokeDashoffset={-off} />; off += len; return el;
        })}
        <g className="rotate-90" style={{ transformOrigin: '70px 70px' }}><text x="70" y="68" textAnchor="middle" fontSize="22" fontWeight="700" fill="#123c32">{total}</text><text x="70" y="86" textAnchor="middle" fontSize="10" fill="#73817b">{centerLabel}</text></g>
      </svg>
      <ul className="min-w-0 flex-1 space-y-1.5 text-sm">
        {data.map((d) => (
          <li key={d.label} className="flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: d.color }} /><span className="flex-1 truncate text-muted">{d.label}</span><span className="font-semibold tabular-nums">{d.value}</span></li>
        ))}
      </ul>
    </div>
  );
}

export function HBars({ data, format, color = '#16845B' }: { data: { label: string; value: number; sub?: string }[]; format: (n: number) => string; color?: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <ul className="space-y-3">
      {data.map((d) => (
        <li key={d.label}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm"><span className="truncate font-medium">{d.label}</span><span className="shrink-0 tabular-nums text-muted">{format(d.value)}{d.sub && <span className="ms-2 text-xs">{d.sub}</span>}</span></div>
          <div className="h-2 overflow-hidden rounded-full bg-soft"><div className="h-full rounded-full" style={{ width: `${(d.value / max) * 100}%`, background: color }} /></div>
        </li>
      ))}
    </ul>
  );
}
