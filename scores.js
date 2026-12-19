// Pickle Kaki live scores: shared by the Live tab and the scoreboard overlay (score.html).
// A stream in live.json can carry "scores": "<source>". Sources:
//   "demo"            sample match that changes every few seconds (for testing the look)
//   "sportssync:510"  the public live scores of SportsSync tournament 510 (read by our server; added once
//                     we've seen SportsSync's public live page during a real tournament)
// Result: { updated, courts: { "<court name>": { now: Match|null, next: Match|null, done: [Match] } } }
// Match: { cat, round, a, b, g: [[pointsA, pointsB], ...] (last one is the game being played), w: "a"|"b" when finished }
(function () {
  const BOT = 'https://nfamgmuuijfgynttiydz.supabase.co/functions/v1/swift-task';

  function demo(courts) {
    // a believable match that moves on by itself: a point every ~6 s, games to 11, best of 3
    const t = Math.floor(Date.now() / 6000), out = {};
    const teams = [['Tan / Lim', 'Wong / Lee'], ['Aisyah / Mei', 'Priya / Siti'], ['Kumar / Ong', 'Chua / Rahman'], ['Jason / Wei', 'Hafiz / Daniel']];
    const cats = [["Men's Doubles", 'Quarterfinal'], ["Women's Doubles", 'Semifinal'], ['Mixed Doubles', 'Round of 16'], ["Men's Doubles", 'Final']];
    courts.forEach((c, ci) => {
      const seed = t + ci * 17, m = Math.floor(seed / 40) % teams.length, p = seed % 40;
      let a = 0, b = 0;
      for (let i = 0; i < p; i++) ((i * 7 + m * 3 + ci) % 5 < 3 ? a++ : b++);
      const g = [];
      while (a >= 11 || b >= 11) { const ga = Math.min(a, 11), gb = Math.min(b, 11); g.push([ga, gb]); a -= ga; b -= gb; }
      g.push([a, b]);
      const nx = (m + 1) % teams.length, pv = (m + teams.length - 1) % teams.length;
      out[c] = {
        now: { cat: cats[m][0], round: cats[m][1], a: teams[m][0], b: teams[m][1], g: g.slice(0, 3) },
        next: { cat: cats[nx][0], round: cats[nx][1], a: teams[nx][0], b: teams[nx][1] },
        done: [{ cat: cats[pv][0], round: cats[pv][1], a: teams[pv][0], b: teams[pv][1], g: [[11, 8], [9, 11], [11, 6]], w: 'a' }],
      };
    });
    return { updated: Date.now(), courts: out };
  }

  async function load(src, courts) {
    if (!src) return null;
    if (src === 'demo') return demo(courts);
    const r = await fetch(`${BOT}?scores=${encodeURIComponent(src)}&t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) throw new Error('scores ' + r.status);
    return r.json();
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const games = (m) => (m.g || []).filter((x) => x && (x[0] || x[1]));
  const wonGames = (m, side) => games(m).slice(0, -1).filter((x) => (side === 'a' ? x[0] > x[1] : x[1] > x[0])).length;

  // the card under a court's video on the Live tab
  function card(court, d) {
    const c = d && d.courts && d.courts[court];
    if (!c) return '';
    const m = c.now, cur = m && (games(m).slice(-1)[0] || [0, 0]);
    const row = (name, side) => `<div class="sbr"><span class="sbn">${esc(name)}</span>${games(m).slice(0, -1).map((x) => `<span class="sbg${(side === 'a' ? x[0] > x[1] : x[1] > x[0]) ? ' w' : ''}">${side === 'a' ? x[0] : x[1]}</span>`).join('')}<b class="sbp">${side === 'a' ? cur[0] : cur[1]}</b></div>`;
    const line = (x) => `${esc(x.a)} vs ${esc(x.b)}<small>${esc([x.cat, x.round].filter(Boolean).join(' · '))}</small>`;
    return `<div class="sb">${m ? `<p class="sbh"><span class="lvb on" style="margin:0 6px 0 0"><i></i>NOW</span>${esc([m.cat, m.round].filter(Boolean).join(' · '))}</p>${row(m.a, 'a')}${row(m.b, 'b')}` : '<p class="sbh">Between matches</p>'}
      ${c.next ? `<p class="sbx"><b>Up next</b> ${line(c.next)}</p>` : ''}
      ${c.done && c.done.length ? `<details class="sbd"><summary>Earlier on this court (${c.done.length})</summary>${c.done.slice(0, 8).map((x) => `<p class="sbx">${x.w === 'a' ? '🏆 ' : ''}${esc(x.a)} vs ${x.w === 'b' ? '🏆 ' : ''}${esc(x.b)} <span class="sbs">${games(x).map((g) => g.join('–')).join(', ')}</span><small>${esc([x.cat, x.round].filter(Boolean).join(' · '))}</small></p>`).join('')}</details>` : ''}</div>`;
  }

  window.PKScores = { load, card, games, wonGames, esc };
})();
