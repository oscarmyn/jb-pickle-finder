// Runs on a sportssync.asia page. For each tournament id: its categories (name, max entries, fee, DUPR rule) and the last
// day to sign up from the tournament page, and how many have registered from the public players page when the organiser shows it.
async (ids) => {
  const P = new DOMParser(), out = {}, close = {};
  const get = async (u) => { try { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok || !r.url.includes(u.split('?')[0])) return null; return P.parseFromString(await r.text(), 'text/html'); } catch (e) { return null; } };
  const tx = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim(), key = (s) => s.toLowerCase().replace(/[^a-z0-9.<>+]/g, '');
  for (const id of ids) {
    const info = await get('/tournament/' + id), cats = new Map();
    for (const c of info ? info.querySelectorAll('.td-cat') : []) {
      const what = c.querySelector('.td-cat-what'), t = tx(c), max = t.match(/(\d+) (?:teams?|players?|pairs?|entries) max/i);
      const n = tx(what?.querySelector('h2,h3,h4,b,strong')) || tx(what).replace(/\s*\d+ (?:teams?|players?|pairs?|entries) max.*$/i, '');
      if (!n) continue;
      const fee = tx(c.querySelector('.td-fee'));
      cats.set(key(n), { n, j: null, m: max ? +max[1] : null, f: (fee.match(/\((RM[\d,.]+) per team\)/i)?.[1] || fee.match(/RM[\d,.]+/)?.[0] || '').replace('.00', '') || null,
        d: (tx(c.querySelector('.td-cat-what p')).match(/DUPR\s+([^·]+?)\s*(?:·|$)/i)?.[1] || '') || null });
    }
    const cl = info && tx(info.querySelector('.td-facts')).match(/Registration closes\s+(\d{1,2} [A-Z][a-z]+(?: \d{4})?)/);
    if (cl) close[id] = cl[1];
    const pl = await get('/tournament/' + id + '/matches/players');
    for (const it of pl ? pl.querySelectorAll('.accordion-item[data-cat-id]') : []) {
      const n = tx(it.querySelector('.accordion-name')), k = key(n), c = cats.get(k) || { n, f: null, d: null };
      c.j = +(it.querySelector('.accordion-count-num')?.textContent || 0);
      c.m = +((it.querySelector('.accordion-count-max')?.textContent || '').replace(/\D/g, '')) || c.m || null;
      cats.set(k, c);
    }
    if (cats.size) out[id] = [...cats.values()].filter(c => c.n && !/admin only|donat/i.test(c.n)).map(c => [c.n, c.j, c.m, c.f, c.d]);
  }
  return { cats: out, close };
}
