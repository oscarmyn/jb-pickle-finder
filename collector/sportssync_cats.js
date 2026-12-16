// Runs on a sportssync.asia page. For each tournament id: its categories (name, max entries, fee, DUPR rule) from the
// tournament page, and how many have registered from the public players page when the organiser shows it.
async (ids) => {
  const P = new DOMParser(), out = {};
  const get = async (u) => { try { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok || !r.url.includes(u.split('?')[0])) return null; return P.parseFromString(await r.text(), 'text/html'); } catch (e) { return null; } };
  for (const id of ids) {
    const info = await get('/tournament/' + id), cats = new Map();
    for (const a of info ? info.querySelectorAll('#categories-section a.category-item') : []) {
      const cid = (a.getAttribute('href') || '').match(/category_id=(\d+)/)?.[1] || a.querySelector('h3')?.textContent.trim();
      const t = a.textContent.replace(/\s+/g, ' ');
      cats.set(String(cid), { n: (a.querySelector('h3')?.textContent || '').replace(/\s+/g, ' ').trim(), j: null,
        m: +(t.match(/Max (\d+) registrations/i)?.[1] || 0) || null,
        f: (t.match(/\((RM[\d,.]+) per team\)/i)?.[1] || t.match(/RM[\d,.]+/)?.[0] || '').replace('.00', '') || null,
        d: (t.match(/DUPR Rating:\s*((?:Max |Min |Below |Under )?\d(?:\.\d+)?(?:\s*-\s*\d(?:\.\d+)?)?)/i)?.[1] || '').trim() || null });
    }
    const pl = await get('/tournament/' + id + '/matches/players');
    for (const it of pl ? pl.querySelectorAll('.accordion-item[data-cat-id]') : []) {
      const cid = it.getAttribute('data-cat-id'), c = cats.get(cid) || { n: (it.querySelector('.accordion-name')?.textContent || '').replace(/\s+/g, ' ').trim(), f: null, d: null };
      c.j = +(it.querySelector('.accordion-count-num')?.textContent || 0);
      c.m = +((it.querySelector('.accordion-count-max')?.textContent || '').replace(/\D/g, '')) || c.m || null;
      cats.set(cid, c);
    }
    if (cats.size) out[id] = [...cats.values()].filter(c => c.n && !/admin only|donat/i.test(c.n)).map(c => [c.n, c.j, c.m, c.f, c.d]);
  }
  return out;
}
