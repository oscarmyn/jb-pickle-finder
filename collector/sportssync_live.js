// Runs on a sportssync.asia page. For tournaments being played today, from the pages any visitor can open:
//   courts: the match on each court with its score, and the next one ("Live" page)
//   board (when board is true): per category the group standings, every match with its score, and the champion once it's over
async ({ ids, board }) => {
  const P = new DOMParser(), out = {}, tx = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
  const get = async (u) => { try { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok || !r.url.includes(u.split('?')[0])) return null; return P.parseFromString(await r.text(), 'text/html'); } catch (e) { return null; } };
  const junior = (s) => /\bU ?1\d\b|under ?1\d|junior|kids|boys?\b|girls?\b/i.test(s);  // no player names for children's categories
  for (const id of ids) {
    const page = await get('/tournament/' + id + '/live_courts');
    const on = page && page.querySelector('#courts-container');
    // the Live page is taken down when a tournament ends (or isn't up yet): the tournament page says which
    const info = !on || board ? await get('/tournament/' + id) : null;
    if (!on && !info) continue;
    const done = !!info?.querySelector('.td-pill.is-completed'), courts = [];
    for (const c of on && !done ? page.querySelectorAll('.court-card') : []) {
      const o = { c: c.dataset.court || '', st: c.dataset.courtStatus || '' };
      if (c.classList.contains('court-livestreaming') && /^\d+$/.test(c.dataset.ongoingId || '')) o.w = c.dataset.ongoingId;  // SportsSync is filming this court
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
    out[id] = { courts, done };
    if (!board || !info) continue;
    const cats = [], seenCat = new Set();
    for (const a of info.querySelectorAll('.td-cat a[href*="brackets?category="]')) {
      const cid = a.getAttribute('href').match(/category=(\d+)/)?.[1];
      if (cid && !seenCat.has(cid)) { seenCat.add(cid); cats.push([cid, tx(a.closest('.td-cat').querySelector('h3,h4'))]); }
    }
    const B = [], win = [];
    for (const [cid, name] of cats.slice(0, 14)) {
      const d = await get('/tournament/' + id + '/matches/brackets?category=' + cid);
      if (!d) continue;
      const jr = junior(name), G = [], M = [], seen = new Set();
      const add = (el, stage, teams) => {  // teams: [[name, players, score, won], [..]]
        const mid = el.dataset.matchId;
        if (seen.has(mid) || teams.length !== 2 || teams.some(t => !t[0] || /^bye$/i.test(t[0]))) return;
        seen.add(mid); M.push([stage, el.dataset.completed === 'true' ? 1 : 0, teams[0][0], teams[1][0], teams[0][1], teams[1][1]]);
      };
      const score = (el) => [...el.querySelectorAll('span.w-5')].map(tx).filter(s => /^\d+$/.test(s)).join(' ');
      for (const g of d.querySelectorAll('.group-box')) {
        const gn = tx(g.querySelector('.group-header')).match(/^Group \w+/i)?.[0] || tx(g.querySelector('.group-header')).slice(0, 20);
        if (!G.some(x => x[0] === gn)) {
          const rows = [...g.querySelectorAll('table.group-standings tbody tr')].map(r => {
            const nm = tx(r.querySelector('.font-semibold')) || (jr ? '' : tx(r.querySelector('td'))), td = r.querySelectorAll('td');
            return [nm, tx(td[1]), tx(td[2])]; }).filter(r => r[0]);
          if (rows.length) G.push([gn, rows]);
        }
        for (const m of g.querySelectorAll('.group-match-card')) add(m, gn, [...m.querySelectorAll('.min-w-0.flex-1')].map(t => [tx(t.querySelector('.text-sm')) || (jr ? '' : tx(t)), score(t.parentElement)]));
      }
      for (const r of d.querySelectorAll('.bracket-round')) {
        const stage = tx(r.querySelector('h3'));
        for (const m of r.querySelectorAll('.bracket-match')) add(m, stage, [...m.querySelectorAll('.bracket-team')].map(t => [tx(t.querySelector('.font-semibold')) || (jr || t.querySelector('.position-code') ? '' : tx(t.querySelector('.flex-col') || t.querySelector('a') || t.querySelector('.min-w-0'))), score(t)]));
      }
      if (G.length || M.length) B.push({ n: name, g: G, m: M });
      const all = [...d.querySelectorAll('[data-match-id][data-completed]')];
      if (!all.length || all.some(m => m.dataset.completed !== 'true')) continue;
      const r = await get('/tournament/' + id + '/matches/results?category=' + cid), pod = ['first', 'second', 'third'].map(k => {
        const w = r?.querySelector('.winner-card.' + k + '-place .text-center > div'), pl = tx(w?.nextElementSibling?.querySelector('a') ? w.nextElementSibling : null);
        return tx(w) && (pl || !jr) ? [tx(w), jr ? '' : pl] : ['', '']; });
      if (pod[0][0]) win.push([name, pod[0][0], pod[0][1], pod[1][0], pod[2][0]]);
    }
    out[id].board = B; out[id].win = win;
  }
  return out;
}
