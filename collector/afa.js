// Runs on a venue's public AFA booking page (book.afa-sports.com/?auth=<venue id>), like a visitor:
// opens the pickleball scheduler, then reads the court grid for today and the next `days` days.
// Each day is stored as "<first slot time>|<free courts per half hour, base 36; '.' = passed>".
async (days) => {
  const S = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 20 && !document.querySelector('a[href="/scheduler"]'); i++) await S(500);
  const links = [...document.querySelectorAll('a[href="/scheduler"]')];
  if (!links.length) return { err: 'no scheduler link' };
  const pk = links.find(a => /pickle/i.test(a.closest('div')?.parentElement?.innerText || '')) || links[0];
  pk.click();
  for (let i = 0; i < 30 && !document.querySelector('table'); i++) await S(500);
  await S(1500);
  // The row above "Court no." names each group of courts (e.g. "VIP", "Ball Machine"); ball-machine courts are left out.
  const skipCols = t => { const trs = [...t.querySelectorAll('tr')]; const hi = trs.findIndex(r => /Court no/i.test(r.innerText)); const skip = new Set();
    if (hi > 0) { let col = 0; [...trs[hi - 1].children].forEach((c, i) => { const span = c.colSpan || 1; if (i > 0 && /machine/i.test(c.innerText)) for (let k = 0; k < span; k++) skip.add(col + k); if (i > 0) col += span; }); }
    return skip; };
  const parse = () => { const t = document.querySelector('table'); if (!t) return null; const trs = [...t.querySelectorAll('tr')];
    const hi = trs.findIndex(r => /Court no/i.test(r.innerText)); if (hi < 0) return null;
    const skip = skipCols(t);
    const courts = [...trs[hi].children].slice(1).map(c => c.innerText.trim()).filter((_, i) => !skip.has(i));
    const rows = trs.slice(hi + 1).map(r => { const c = [...r.children];
      const s = c.slice(1).filter((_, i) => !skip.has(i)).map(td => { const x = td.innerText.trim(); return /Available/i.test(x) ? 'A' : /Passed/i.test(x) ? 'P' : 'B'; }).join('');
      return [c[0].innerText.trim().replace(/ - .*/, ''), /^P+$/.test(s) ? '.' : (s.split('').filter(q => q === 'A').length).toString(36)]; });
    return { courts, rows }; };
  const V = () => document.querySelector('input[class*=DatePicker]').value;
  const K = d => { const x = new Date(d); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
  const f = parse(); if (!f) return { err: 'no table' };
  const out = { name: localStorage.complexName, c: f.courts.length, d: { [K(V())]: f.rows[0][0] + '|' + f.rows.map(r => r[1]).join('') } };
  for (let k = 0; k < days; k++) {
    if (!document.querySelector('button.mantine-DatePicker-day')) { document.querySelector('input[class*=DatePicker]').click(); await S(500); }
    const cur = new Date(V());
    const nb = [...document.querySelectorAll('button.mantine-DatePicker-day')].find(b => !b.disabled && !/outside/.test(b.className) && +b.innerText === new Date(cur.getTime() + 86400000).getDate());
    if (!nb) break;
    nb.click(); await S(2200);
    const p = parse(); if (p) out.d[K(V())] = p.rows[0][0] + '|' + p.rows.map(r => r[1]).join('');
  }
  return out;
}
