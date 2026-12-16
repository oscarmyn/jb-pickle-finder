// Runs inside a reclub.co page. Reads Reclub's public page data (_payload.json).
// opts: {mode: 'live'|'scan'|'full', hubs, knownClubs, knownGames, days, maxKm, center:[lat,lng], duprCache:{userId:[dupr,ts]}, now}
//  live: re-read only the games already listed (who joined, spots) — fast, for every 15 minutes
//  scan: also check every known club for newly posted games
//  full: also scan every club JB players belong to, and re-check every player's DUPR
async (opts) => {
  const unflat = arr => { const c = new Map(); const S = ['Reactive','ShallowReactive','Ref','ShallowRef','EmptyRef','Set','Map'];
    const h = i => { if (i === -1) return undefined; if (c.has(i)) return c.get(i); const v = arr[i];
      if (v === null || typeof v !== 'object') { c.set(i, v); return v; }
      if (Array.isArray(v)) { if (typeof v[0] === 'string' && (S.includes(v[0]) || v[0] === 'Date')) { const r = v[0] === 'Date' ? v[1] : h(v[1]); c.set(i, r); return r; }
        const o = []; c.set(i, o); for (const x of v) o.push(h(x)); return o; }
      const o = {}; c.set(i, o); for (const k in v) o[k] = h(v[k]); return o; };
    return h(0); };
  const J = async p => { for (let t = 0; t < 3; t++) { try { const r = await fetch(p + '/_payload.json', { cache: 'no-store' }); if (r.status === 404) return null; if (r.ok) return unflat(await r.json()).data; } catch (e) {} await new Promise(r => setTimeout(r, 1500 * (t + 1))); } return null; };
  const T = v => v === true || v === 'true';
  const pool = async (items, n, fn) => { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const x = items[i++]; try { await fn(x); } catch (e) {} } })); };
  const dist = (a, b, c, d) => { const r = x => x * Math.PI / 180; const q = Math.sin(r(c - a) / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2; return 2 * 6371 * Math.asin(Math.sqrt(q)); };
  const now = opts.now, horizon = now + opts.days * 86400, [CLAT, CLNG] = opts.center, mode = opts.mode;
  const log = [];
  const inArea = (loc, start) => loc && typeof loc.latitude === 'number' && loc.country !== 'SG' && loc.latitude >= 1.455
    && dist(CLAT, CLNG, loc.latitude, loc.longitude) <= opts.maxKm && start >= now - 3600 && start <= horizon;

  // codes of games to read, with the club they came from
  const codes = new Map((opts.knownGames || []).map(g => [g.c, g.cl]));
  const users = {}, dupr = {}, newClubs = new Set(), doneClubs = new Set();
  const doClubs = slugs => pool(slugs.filter(s => !doneClubs.has(s)), 5, async s => { doneClubs.add(s);
    const x = (await J('/clubs/@' + s))?.['club-@' + s];
    (x?.activities || []).forEach(a => { if (a.sportId === 36 && !T(a.isCancelled) && inArea(a.venue?.location, a.startDatetime) && !codes.has(a.referenceCode)) codes.set(a.referenceCode, x.club?.name || s); }); });

  if (mode !== 'live') {
    const clubs = new Set(opts.knownClubs || []);
    for (const hub of opts.hubs) { const d = await J('/communities/' + hub); const p = d && d['geo-hub-' + hub]?.page; (p?.topClubs || []).filter(c => c.sportId === 36).forEach(c => clubs.add(c.slug)); }
    await doClubs([...clubs]);
    log.push('clubs checked ' + doneClubs.size);
  }

  // read each game page: details + who joined
  const games = new Map(), gameClub = {}, compIds = new Set(), clubImg = {};
  const doGames = () => pool([...codes.keys()].filter(c => !games.has(c)), 5, async c => {
    const d = (await J('/m/' + c))?.['meet-' + c]; const m = d?.meet;
    if (!m) { games.set(c, null); return; }
    const loc = m.venue?.location;
    if (T(m.isCancelled) || m.sportId !== 36 || !inArea(loc, m.startDatetime)) { games.set(c, null); return; }
    gameClub[c] = d.group?.slug;
    if (d.group?.name && /^https:\/\/assets\.reclub\.co\//.test(d.group?.imageUrl || '')) clubImg[String(d.group.name).trim().slice(0, 30)] = d.group.imageUrl;
    for (const x of String(m.notes || '').matchAll(/reclub\.co\/c\/([0-9a-f-]{36})/g)) compIds.add(x[1]);
    games.set(c, { code: c, name: m.name, notes: String(m.notes || ''), start: m.startDatetime, dur: m.duration, cap: m.numPlayers, // Reclub feeType: 2 = paid (feeAmount), 1 = free (any feeAmount left is ignored, Reclub shows 'Free'), 0 = no fee set
      fee: m.feeType == null || m.feeType === 2 ? m.feeAmount : m.feeType === 1 ? 0 : null, cur: m.feeCurrency,
      venue: m.venue.name, km: +dist(CLAT, CLNG, loc.latitude, loc.longitude).toFixed(1), la: +(+loc.latitude).toFixed(5), lo: +(+loc.longitude).toFixed(5), ad: String(m.venue.address || '').slice(0, 120), club: d.group?.name || codes.get(c) || '', gender: m.gender,
      // Reclub participant kinds: 1 and 2 are players with an account; 3 is a +1 guest brought by referenceId.
      // Status 1 = confirmed (what Reclub counts as Confirmed), 2 = waitlisted, 4 = asked to join; 0 = organiser not playing, others = left/declined.
      players: (m.participants || []).filter(p => [1, 2, 4].includes(p.status)).map(p => p.referenceType === 3
        ? { u: null, by: p.referenceId, g: p.externalReference?.name || 'Guest', st: p.status, h: false }
        : { u: p.referenceId, st: p.status, h: T(p.isHost) }) });
    Object.values(d.usersMap || {}).forEach(u => { if (u && u.userId) users[u.userId] = { n: u.name, un: u.username, cm: (u.communityIds || []).filter(x => typeof x === 'number') }; }); });

  // DUPR from each player's Reclub profile: cache[id] = [doubles, checkedAt, singles, doublesReliability, singlesReliability].
  // Cached for a day; live runs only look up players not seen before.
  const cache = opts.duprCache || {};
  const doPlayers = async () => { const ids = new Set(); games.forEach(m => m && m.players.forEach(p => { if (p.u) ids.add(p.u); }));
    await pool([...ids].filter(i => users[i] && !(i in dupr)), 4, async id => {
      const c = cache[id];
      if (c && (mode === 'live' || (mode === 'scan' && now - c[1] < 86400 && c.length >= 5))) { dupr[id] = c[0]; return; }
      const un = users[id].un; const d = (await J('/players/@' + encodeURIComponent(un)))?.['player-@' + un];
      if (!d) { dupr[id] = c ? c[0] : null; return; }
      const s = (d.sports || []).find(x => x.sportId === 36); const du = s?.ratings?.dupr;
      const num = v => typeof v === 'number' ? v : null;
      dupr[id] = num(du?.doubles); cache[id] = [dupr[id], now, num(du?.singles), num(du?.doublesReliabilityScore), num(du?.singlesReliabilityScore)];
      if (mode === 'full') (d.groups || []).filter(g => g.sportId === 36 && g.slug).forEach(g => newClubs.add(g.slug)); }); };

  await doGames(); await doPlayers();
  if (mode === 'full') { await doClubs([...newClubs]); log.push('expanded to ' + doneClubs.size + ' clubs'); await doGames(); await doPlayers(); }

  const KW = /newbie|beginner|novice|noob|first.?tim|basic|intermediate|inter\b|advanc|competitive|all level|all skill|everyone|dupr|level|\b[2-5]\.[0-9]\+?|pemula|初学|新手|drill|training|coach|tournament/i;
  const list = [...games.values()].filter(Boolean).sort((a, b) => a.start - b.start);
  const out = list.map(m => {
    const lines = m.notes.split(/\n+/).map(s => s.trim()).filter(Boolean);
    const kw = lines.filter(l => KW.test(l)).join(' · ') || lines.slice(0, 1).join(' ');
    return { c: m.code, n: m.name, k: kw.slice(0, 180), s: m.start, du: m.dur / 60, cap: m.cap, f: m.fee, cu: undefined, // Reclub shows these fees in RM even when its data says another currency; every listed game is in Malaysia
      v: m.venue.replace(/ - Pickleball Johor Bahru| @ Skudai|, Johor.*$/, '').slice(0, 34), km: m.km, la: m.la, lo: m.lo, ad: m.ad || undefined, cl: String(m.club).trim().slice(0, 30), g: m.gender || undefined,
      p: m.players.map(p => { const nm = p.u ? (users[p.u]?.n || 'Player') : `${String(p.g || 'Guest').slice(0, 12)}${users[p.by]?.n ? ` (+1 of ${users[p.by].n.slice(0, 10)})` : ' (guest)'}`;  // guests Reclub gives no details for show as "Guest"
        return `${nm.slice(0, p.u ? 14 : 32).replace(/[|~]/g, '')}|${p.st}|${p.u ? (dupr[p.u] ?? '') : ''}|${p.h ? 'h' : ''}|${p.u ? String(users[p.u]?.un || '').replace(/[|~]/g, '') : ''}`; }).join('~') }; });
  // players seen in this week's games (with or without a DUPR): [userId, name, username, doubles, singles, doublesRel, singlesRel, gamesThisWeek, reclubCommunityIds]
  const gamesOf = {}; list.forEach(m => m.players.forEach(p => { if (p.u && p.st === 1) gamesOf[p.u] = (gamesOf[p.u] || 0) + 1; }));
  const players = Object.keys(gamesOf).map(Number).filter(id => users[id])
    .map(id => { const c = cache[id] || []; return [id, users[id].n, users[id].un, c[0] ?? null, c[2] ?? null, c[3] ?? null, c[4] ?? null, gamesOf[id], users[id].cm || []]; });
  log.push(mode + ': games ' + out.length + ', players ' + players.length + ' (rated ' + players.filter(p => p[3] != null || p[4] != null).length + ')');
  const clubPlayers = {}; list.forEach(m => { const k = String(m.club).trim().slice(0, 30); if (!k) return; m.players.forEach(p => { if (p.u && p.st === 1 && users[p.u]?.un) (clubPlayers[k] = clubPlayers[k] || new Set()).add(String(users[p.u].un).toLowerCase()); }); });
  Object.keys(clubPlayers).forEach(k => { clubPlayers[k] = [...clubPlayers[k]]; });
  return { meets: out, players, clubPlayers, clubImg, compIds: [...compIds], clubsWithGames: [...new Set(list.map(m => gameClub[m.code]).filter(Boolean))], duprCache: cache, log };
}
