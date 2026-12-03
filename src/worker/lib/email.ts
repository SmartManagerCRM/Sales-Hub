import type { Env } from '../env';

export const emailConfigured = (env: Env) => !!env.RESEND_API_KEY;

/** Sends through Resend only when RESEND_API_KEY is configured. Never required. */
export async function sendEmail(env: Env, to: string, subject: string, html: string): Promise<boolean> {
  if (!env.RESEND_API_KEY) return false;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: env.EMAIL_FROM, to, subject, html })
    });
    return r.ok;
  } catch { return false; }
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
export const linkEmail = (title: string, intro: string, label: string, url: string) =>
  `<div style="font-family:Inter,Arial,sans-serif;max-width:480px;margin:auto"><h2 style="color:#123C32">${esc(title)}</h2><p>${esc(intro)}</p>` +
  `<p><a href="${esc(url)}" style="background:#16845B;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">${esc(label)}</a></p>` +
  `<p style="color:#73817B;font-size:12px">${esc(url)}</p></div>`;
