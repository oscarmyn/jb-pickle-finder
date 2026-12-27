// Runs on a sportssync.asia page. For tournaments being played today: the match on each court with its score and the next one
// (public "Live" page), and the champions of categories that have finished (public "Results" page, when results is true).
async ({ ids, results }) => {
  const P = new DOMParser(), out = {}, tx = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
  const get = async (u) => { try { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok || !r.url.includes(u.split('?')[0])) return null; return P.parseFromString(await r.text(), 'text/html'); } catch (e) { return null; } };
  const junior = (s) => /\bU ?1\d\b|under ?1\d|junior|kids|boys|girls/i.test(s);  // no player names for children's categories
  for (const id of ids) {
    const page = await get('/tournament/' + id + '/live_courts');
    if (!page || !page.querySelector('#courts-container')) continue;
    const courts = [];
    for (const c of page.querySelectorAll('.court-card')) {
      const o = { c: c.dataset.court || '', st: c.dataset.courtStatus || '' };
      for (const h of c.querySelectorAll('h4')) {
        const b = h.nextElementSibling, k = /current/i.test(tx(h)) ? 'now' : /next/i.test(tx(h)) ? 'next' : null;
        if (!b || !k) continue;
        const g = tx(b.querySelector('p')); let t = [...b.querySelectorAll('.font-semibold')].map(tx).slice(0, 2);
        if (!t.length && !junior(g)) t = [...b.querySelectorAll('p.font-medium')].map(tx).slice(0, 2);  // players without a team name
        const p = [...b.querySelectorAll('.text-xs.mt-0\\.5')].map(tx), s = [...b.querySelectorAll('.match-score')].map(tx);
        if (t.length < 2) continue;
        o[k] = { g, t, p: junior(g) ? [] : p.slice(0, 2), s: s.length === 2 ? s : null, x: tx(b.querySelector('[data-set-line]')) || null };
      }
      if (o.now || o.next) courts.push(o);
    }
    out[id] = { courts };
    if (!results) continue;
    const info = await get('/tournament/' + id), win = [];
    const cats = [...new Set([...(info?.querySelectorAll('a[href*="brackets?category="]') || [])].map(a => a.getAttribute('href').match(/category=(\d+)/)?.[1]).filter(Boolean))].slice(0, 30);
    for (const cid of cats) {
      const r = await get('/tournament/' + id + '/matches/results?category=' + cid), w = r?.querySelector('.winner-card.first-place');
      if (!w) continue;
      const n = tx(r.querySelector('.podium-content h2')).replace(/\s*Champions?$/i, ''), who = w.querySelector('.font-bold.text-lg');
      const pl = tx(who?.nextElementSibling);
      if (n && tx(who) && (pl || !junior(n))) win.push([n, tx(who), junior(n) ? '' : pl]);
    }
    if (info) out[id].win = win;
  }
  return out;
}
