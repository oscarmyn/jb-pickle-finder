// Runs inside a reclub.co page. Reads Reclub's public page data (_payload.json).
// opts: {hubs, extraClubs, expand, days, maxKm, center:[lat,lng], duprCache:{userId:[dupr,ts]}, now}
async (opts) => {
  const unflat = arr => { const c = new Map(); const S = ['Reactive','ShallowReactive','Ref','ShallowRef','EmptyRef','Set','Map'];
    const h = i => { if (i === -1) return undefined; if (c.has(i)) return c.get(i); const v = arr[i];
      if (v === null || typeof v !== 'object') { c.set(i, v); return v; }
      if (Array.isArray(v)) { if (typeof v[0] === 'string' && (S.includes(v[0]) || v[0] === 'Date')) { const r = v[0] === 'Date' ? v[1] : h(v[1]); c.set(i, r); return r; }
        const o = []; c.set(i, o); for (const x of v) o.push(h(x)); return o; }
      const o = {}; c.set(i, o); for (const k in v) o[k] = h(v[k]); return o; };
    return h(0); };
  const J = async p => { for (let t = 0; t < 3; t++) { try { const r = await fetch(p + '/_payload.json'); if (r.status === 404) return null; if (r.ok) return unflat(await r.json()).data; } catch (e) {} await new Promise(r => setTimeout(r, 1500 * (t + 1))); } return null; };
  const T = v => v === true || v === 'true';
  const pool = async (items, n, fn) => { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const x = items[i++]; try { await fn(x); } catch (e) {} } })); };
  const dist = (a, b, c, d) => { const r = x => x * Math.PI / 180; const q = Math.sin(r(c - a) / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2; return 2 * 6371 * Math.asin(Math.sqrt(q)); };
  const now = opts.now, horizon = now + opts.days * 86400, [CLAT, CLNG] = opts.center;
  const log = [];

  // 1. clubs from Reclub's JB area pages
  const clubs = new Set(opts.extraClubs || []);
  for (const hub of opts.hubs) { const d = await J('/communities/' + hub); const p = d && d['geo-hub-' + hub]?.page; (p?.topClubs || []).filter(c => c.sportId === 36).forEach(c => clubs.add(c.slug)); }
  log.push('clubs to scan ' + clubs.size);

  const meets = new Map(), meetClub = {}, users = {}, dupr = {}, doneClubs = new Set(), doneMeets = new Set(), donePlayers = new Set(), newClubs = new Set();
  const doClubs = slugs => pool(slugs.filter(s => !doneClubs.has(s)), 5, async s => { doneClubs.add(s);
    const x = (await J('/clubs/@' + s))?.['club-@' + s];
    (x?.activities || []).forEach(a => { const loc = a.venue?.location;
      if (!loc || typeof loc.latitude !== 'number' || a.sportId !== 36) return;
      const km = dist(CLAT, CLNG, loc.latitude, loc.longitude);
      if (km > opts.maxKm || loc.country === 'SG' || loc.latitude < 1.455) return;
      if (a.startDatetime < now - 3600 || a.startDatetime > horizon || T(a.isCancelled)) return;
      if (!meets.has(a.referenceCode)) { meets.set(a.referenceCode, { code: a.referenceCode, name: a.name, notes: String(a.notes || ''), start: a.startDatetime, dur: a.duration, cap: a.numPlayers, fee: a.feeAmount, cur: a.feeCurrency, venue: a.venue.name, km: +km.toFixed(1), club: x.club?.name || s, gender: a.gender }); meetClub[a.referenceCode] = s; }
    }); });
  const doMeets = () => pool([...meets.keys()].filter(c => !doneMeets.has(c)), 5, async c => { doneMeets.add(c);
    const d = (await J('/m/' + c))?.['meet-' + c]; if (!d) return; const m = meets.get(c);
    if (d.meet?.venue?.location?.country === 'SG' || T(d.meet?.isCancelled)) { meets.delete(c); return; }
    m.players = (d.meet.participants || []).filter(p => p.referenceType === 1).map(p => ({ u: p.referenceId, st: p.status, h: T(p.isHost) }));
    Object.values(d.usersMap || {}).forEach(u => { if (u && u.userId) users[u.userId] = { n: u.name, un: u.username }; }); });
  const doPlayers = async () => { const ids = new Set(); meets.forEach(m => (m.players || []).filter(p => [0, 1, 2, 4].includes(p.st)).forEach(p => ids.add(p.u)));
    const cache = opts.duprCache || {};
    await pool([...ids].filter(i => !donePlayers.has(i) && users[i]), 4, async id => { donePlayers.add(id);
      const c = cache[id]; if (c && now - c[1] < 86400 && !opts.expand) { dupr[id] = c[0]; return; }
      const un = users[id].un; const d = (await J('/players/@' + encodeURIComponent(un)))?.['player-@' + un];
      const s = (d?.sports || []).find(x => x.sportId === 36); const du = s?.ratings?.dupr;
      dupr[id] = typeof du?.doubles === 'number' ? du.doubles : null; cache[id] = [dupr[id], now];
      if (opts.expand) (d?.groups || []).filter(g => g.sportId === 36 && g.slug).forEach(g => newClubs.add(g.slug)); });
    return cache; };

  await doClubs([...clubs]); await doMeets(); let cache = await doPlayers();
  log.push('round 1 games ' + meets.size);
  if (opts.expand) { await doClubs([...newClubs]); await doMeets(); cache = await doPlayers(); log.push('after expanding to ' + doneClubs.size + ' clubs: games ' + meets.size); }

  const KW = /newbie|beginner|novice|noob|first.?tim|basic|intermediate|inter\b|advanc|competitive|all level|all skill|everyone|dupr|level|\b[2-5]\.[0-9]\+?|pemula|初学|新手|drill|training|coach|tournament/i;
  const out = [...meets.values()].filter(m => m.players).sort((a, b) => a.start - b.start).map(m => {
    const lines = m.notes.split(/\n+/).map(s => s.trim()).filter(Boolean);
    const kw = lines.filter(l => KW.test(l)).join(' · ') || lines.slice(0, 1).join(' ');
    return { c: m.code, n: m.name, k: kw.slice(0, 180), s: m.start, du: m.dur / 60, cap: m.cap, f: m.fee, cu: m.cur === 'MYR' ? undefined : m.cur,
      v: m.venue.replace(/ - Pickleball Johor Bahru| @ Skudai|, Johor.*$/, '').slice(0, 34), km: m.km, cl: String(m.club).trim().slice(0, 30), g: m.gender || undefined,
      p: m.players.filter(p => [0, 1, 2, 4].includes(p.st)).map(p => `${(users[p.u]?.n || '').slice(0, 14).replace(/[|~]/g, '')}|${p.st}|${dupr[p.u] ?? ''}|${p.h ? 'h' : ''}`).join('~') }; });
  const clubsWithGames = [...new Set([...meets.keys()].map(c => meetClub[c]))];
  return { meets: out, clubsWithGames, duprCache: cache, log };
}
