// Pickle Kaki live scores: reads SportsSync's public "Live" page for one tournament when someone is watching,
// so scores on picklekaki.com are about 20 seconds behind the court. No secrets needed.
// Supabase → Edge Functions → new function named "live-scores" → paste this → turn OFF "Verify JWT" → Deploy.
// Test: https://nfamgmuuijfgynttiydz.supabase.co/functions/v1/live-scores?id=536
import { parseHTML } from 'npm:linkedom@0.18.5';

const VERSION = '2026-12-27';
const KEEP = 12_000;  // everyone watching shares one read per 12 seconds, to be gentle on SportsSync
const cache = new Map<string, { t: number; p: Promise<unknown> }>();
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
const tx = (el: any) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
const junior = (s: string) => /\bU ?1\d\b|under ?1\d|junior|kids|boys?\b|girls?\b/i.test(s);  // no player names for children's categories

export function parse(html: string) {
  const { document } = parseHTML(html);
  if (!document.querySelector('#courts-container')) return null;
  const courts = [];
  for (const c of document.querySelectorAll('.court-card') as any) {
    const o: any = { c: c.getAttribute('data-court') || '', st: c.getAttribute('data-court-status') || '' };
    if (/court-livestreaming/.test(c.getAttribute('class') || '') && /^\d+$/.test(c.getAttribute('data-ongoing-id') || '')) o.w = c.getAttribute('data-ongoing-id');  // SportsSync is filming this court
    for (const h of c.querySelectorAll('h4')) {
      const b = h.nextElementSibling, k = /current/i.test(tx(h)) ? 'now' : /next/i.test(tx(h)) ? 'next' : null;
      if (!b || !k) continue;
      const g = tx(b.querySelector('p')); let t = [...b.querySelectorAll('.font-semibold')].map(tx).slice(0, 2);
      if (!t.length && !junior(g)) t = [...b.querySelectorAll('p.font-medium')].map(tx).slice(0, 2);
      const p = [...b.querySelectorAll('.text-xs')].filter((e: any) => (e.getAttribute('class') || '').includes('mt-0.5')).map(tx), s = [...b.querySelectorAll('.match-score')].map(tx);
      if (t.length < 2) continue;
      o[k] = { g, t, p: junior(g) ? [] : p.slice(0, 2), s: s.length === 2 ? s : null, x: tx(b.querySelector('[data-set-line]')) || null };
    }
    if (o.now || o.next) courts.push(o);
  }
  return courts;
}

async function read(id: string) {
  const r = await fetch(`https://www.sportssync.asia/tournament/${id}/live_courts`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PickleKaki/1.0; +https://picklekaki.com)', Accept: 'text/html' }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok || !r.url.includes('/live_courts')) throw new Error('SportsSync answered ' + r.status);
  const courts = parse(await r.text());
  if (!courts) throw new Error('no live page for this tournament');
  return { at: Math.floor(Date.now() / 1000), courts };
}

if (typeof Deno !== 'undefined') Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  const id = new URL(req.url).searchParams.get('id') || '';
  const send = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': status === 200 ? 'public, max-age=10' : 'no-store' } });
  if (!/^\d{1,6}$/.test(id)) return send({ version: VERSION, error: 'add ?id=<tournament number>' }, 400);
  let c = cache.get(id);
  if (!c || Date.now() - c.t > KEEP) {
    if (cache.size > 50) cache.clear();
    c = { t: Date.now(), p: read(id) }; cache.set(id, c);
  }
  try { return send(await c.p); } catch (e) { return send({ version: VERSION, error: String((e as Error).message).slice(0, 120) }, 502); }
});
