// Pickle Kaki WhatsApp bot (Supabase Edge Function).
// Players message the bot ("games tonight beginner", "court free 8pm tomorrow 2 courts") and get answers from the
// same data.json the website uses (refreshed every 15 minutes by the GitHub updater).
//
// Secrets (Supabase > Edge Functions > Secrets):
//   WA_TOKEN         permanent access token from Meta (System user token)
//   WA_PHONE_ID      Phone number ID from WhatsApp > API Setup
//   WA_VERIFY_TOKEN  any phrase you choose; typed again in Meta's webhook settings
//   WA_APP_SECRET    App secret from Meta App settings > Basic (proves messages really come from WhatsApp)
// Deploy with "Verify JWT" switched OFF: WhatsApp can't send a Supabase login token.

const DATA_URL = 'https://raw.githubusercontent.com/oscarmyn/jb-pickle-finder/site/data.json';
const SITE = 'picklekaki.com';
const VERSION = '2026-12-16 17:00';
const MYT = 8 * 3600e3;
const env = (k) => (typeof Deno !== 'undefined' ? Deno.env.get(k) : globalThis.process?.env?.[k]) || '';

/* ---------- data ---------- */
let cache = { at: 0, data: null };
async function getData() {
  if (cache.data && Date.now() - cache.at < 120e3) return cache.data;
  const r = await fetch(DATA_URL + '?t=' + Math.floor(Date.now() / 60e3));
  if (!r.ok) throw new Error('data ' + r.status);
  cache = { at: Date.now(), data: await r.json() };
  return cache.data;
}

/* ---------- dates and times (Malaysia time) ---------- */
const myt = (ms = Date.now()) => new Date(ms + MYT);             // read with getUTC*
const dayKey = (ms) => myt(ms).toISOString().slice(0, 10);
const todayKey = () => dayKey(Date.now());
const addDays = (k, n) => new Date(Date.parse(k + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const DOW = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const fmtDay = (k) => { const d = new Date(k + 'T00:00:00Z'); return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()][0].toUpperCase() + MON[d.getUTCMonth()].slice(1)}`; };
const fmtMin = (m) => { m = ((m % 1440) + 1440) % 1440; const h = Math.floor(m / 60), mm = m % 60; return `${h % 12 || 12}${mm ? ':' + String(mm).padStart(2, '0') : ''}${h < 12 ? 'am' : 'pm'}`; };
const minOf = (s) => { const d = myt(s * 1000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const slotMin = (t) => { const [h, m] = t.slice(0, 5).split(':').map(Number); return (h % 12 + (/pm/i.test(t) ? 12 : 0)) * 60 + m; };

/* ---------- understanding the message ---------- */
const LEVELS = [
  ['nonew', /no\s*-?\s*newbie|no\s*beginner|❌\s*(newbie|beginner)|newbie\s*❌|nonewbie|no newbies|not for (complete |total )?beginners|🚫\s*(newbie|beginner)/i],
  ['tourn', /(?<!not a |official )tournament(?!\s*(court|ball))|champion\b|\bcup\b|mix(ed)? double/i],
  ['train', /drill|training|coach|clinic|academy session/i],
  ['begin', /beginner|newbie|novice|first.?timer|no experience needed|below 2\.5|< ?2\.5/i],
  ['inter', /intermediate|\binter\b|2\.5\s*(\+|&\s*above|and above)|competitive|3\.0\+|3\.5\+/i],
  ['all', /all\s*levels?|all\s*skill|all lvl|all level player|open to all|everyone welcome|anyone who loves/i]];
const levelOf = (m) => { for (const t of [m.n || '', m.k || '']) for (const [id, re] of LEVELS) if (re.test(t)) return id; return 'social'; };
// Words that never identify a place: generic venue words and the words people use for days, times and levels.
const STOP = new Set(('pickle pickleball pickleballs club clubhouse house johor bahru sports sport social centre center complex court courts the and ' +
  'recreation sdn bhd at of in on for with game games play player players session sessions ' +
  'today tonight tomorrow tmr tmrw esok weekend morning afternoon evening night later now ' +
  'monday tuesday wednesday thursday friday saturday sunday mon tue tues wed thu thur thurs fri sat sun ' +
  'beginner beginners newbie newbies novice intermediate inter advanced training drill coach free cheap any what which where when who ' +
  'compare comparison vs versus better which difference or and who whos playing play playing joined join dupr rating level my where is address info venue near me tournament tournaments competition comps events watch notify by host hosted hosting organised organized club clubs group hour hours am pm slot slots book booking available spot spots need want find show me can there is are near after from').split(' '));
const words = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length >= 2 && !STOP.has(w) && !/^\d{1,2}(am|pm)?$/.test(w) || /^\d{2,3}$/.test(w) && w.length >= 2 && +w > 24);

// Chinese and extra Malay words, turned into the English the rest of the bot understands
const ZH = [[/今晚|今夜/g, ' tonight '], [/今天|今日/g, ' today '], [/明天|明日/g, ' tomorrow '], [/后天|後天|lusa/g, ' dayafter '],
  [/(星期|周|礼拜|禮拜)(一|1)/g, ' monday '], [/(星期|周|礼拜|禮拜)(二|2)/g, ' tuesday '], [/(星期|周|礼拜|禮拜)(三|3)/g, ' wednesday '], [/(星期|周|礼拜|禮拜)(四|4)/g, ' thursday '],
  [/(星期|周|礼拜|禮拜)(五|5)/g, ' friday '], [/(星期|周|礼拜|禮拜)(六|6)/g, ' saturday '], [/(星期|周|礼拜|禮拜)(日|天|7)/g, ' sunday '], [/周末|週末/g, ' weekend '], [/这个星期|这周|本周|這週/g, ' this week '],
  [/(\d{1,2})\s*[点點](半)?/g, (_, h, half, _o, all) => ` at ${h}${half ? ':30' : ''}${/早上|上午|早/.test(all) ? 'am' : 'pm'} `],
  [/早上|上午|早/g, ' morning '], [/下午|中午/g, ' afternoon '], [/晚上|夜/g, ' night '],
  [/场地|球场|場地|球場|订场|場/g, ' court '], [/球局|打球|局|比赛局/g, ' games '], [/新手|初学|初學|菜鸟/g, ' beginner '], [/中级|中級/g, ' intermediate '], [/高手|高级/g, ' advanced '],
  [/下雨|天气|天氣/g, ' rain '], [/比较|哪个好|哪個好/g, ' compare '], [/谁|誰/g, ' who '], [/比赛|比賽|锦标赛/g, ' tournament '], [/附近|旁边/g, ' near me '], [/便宜/g, ' cheap '], [/免费|免費/g, ' free '], [/地址|在哪|哪里/g, ' where is '],
  [/(\d)\s*个?场/g, ' $1 courts '], [/(\d)\s*小时|(\d)\s*個?小時/g, (_, a, b) => ` ${a || b} hours `],
  [/\bpermainan\b/g, ' games '], [/\bsiapa\b/g, ' who '], [/\bdekat\b/g, ' near '], [/\bkejohanan\b/g, ' tournament ']];
export const normalise = (text) => ZH.reduce((t, [re, to]) => t.replace(re, to), String(text || ''));

export function parse(text, now = Date.now()) {
  const t = ' ' + normalise(text).toLowerCase().replace(/\s+/g, ' ') + ' ';
  const q = { text: t.trim(), kind: 'games', days: null, from: null, to: null, level: null, need: 1, hours: 2, place: null, cheap: false, free: false };
  if (!/[a-z0-9]/.test(t) || /^\s*(hi|hello|hey|help|menu|start|halo|hai|\?)\W*\s*$/.test(t)) q.kind = 'help';
  else if (/court|slot|book(ing)?\b|gelanggang/.test(t)) q.kind = 'courts';
  // day
  const today = dayKey(now);
  if (/\b(dayafter|day after tomorrow)\b/.test(t)) q.days = [addDays(today, 2)];
  else if (/\b(tmr|tmrw|tomorrow|tomoro|esok|besok)\b/.test(t)) q.days = [addDays(today, 1)];
  else if (/\b(today|tonight|now|hari ini|malam ini|later)\b/.test(t)) q.days = [today];
  else if (/\b(this|next|coming) week\b|\bthe week\b|\bminggu ini\b/.test(t)) { const start = /\bnext week\b/.test(t) ? addDays(today, (8 - myt(now).getUTCDay()) % 7 || 7) : today; q.days = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(start, i)); }
  else if (/\bweekend\b/.test(t)) { const w = myt(now).getUTCDay(); const sat = addDays(today, (6 - w + 7) % 7); q.days = w === 0 ? [today] : [sat, addDays(sat, 1)]; }
  else {
    const dm = t.match(/\b(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(day|nesday|sday|urday)?\b/);
    if (dm) { const want = DOW.indexOf(dm[1].slice(0, 3)); q.days = [addDays(today, (want - myt(now).getUTCDay() + 7) % 7)]; }
    const dd = t.match(/\b(\d{1,2})\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/) || t.match(/\b(\d{1,2})\/(\d{1,2})\b/);
    if (dd) {
      const day = +dd[1], mon = isNaN(+dd[2]) ? MON.indexOf(dd[2]) : +dd[2] - 1, y = myt(now).getUTCFullYear();
      let k = new Date(Date.UTC(y, mon, day)).toISOString().slice(0, 10); if (k < today) k = new Date(Date.UTC(y + 1, mon, day)).toISOString().slice(0, 10);
      if (mon >= 0 && day >= 1 && day <= 31) q.days = [k];
    }
  }
  // time
  // a time range: "6pm to 11pm", "6-11pm", "from 7 until 10"
  const rgm = t.match(/\b(?:from\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\s*(?:to|until|till|sampai|hingga|-|–)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\b(?!\s*(?:courts?|dec|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|people|pax|player))/);
  if (rgm && (rgm[3] || rgm[6] || /\bfrom\b/.test(t)) && +rgm[1] >= 1 && +rgm[1] <= 12 && +rgm[4] >= 1 && +rgm[4] <= 12) {
    const ap2 = rgm[6] || rgm[3] || 'pm', ap1 = rgm[3] || ap2;
    let a = ((+rgm[1] % 12) + (ap1 === 'pm' ? 12 : 0)) * 60 + (+rgm[2] || 0), b = ((+rgm[4] % 12) + (ap2 === 'pm' ? 12 : 0)) * 60 + (+rgm[5] || 0);
    if (!rgm[3] && a > b) a -= 12 * 60;           // "10 to 1am" etc.
    if (b <= a) b += 24 * 60;                      // ends after midnight
    q.from = a; q.to = b; q.range = true; q.hours = Math.max(0.5, Math.min(6, (b - a) / 60));
  }
  const tm = q.range ? null : t.match(/\b(?:after|from|lepas|at|@)?\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/) || t.match(/\b(?:after|from|lepas|at|@)\s*(\d{1,2})(?:[:.](\d{2}))?\b(?!\s*(?:court|h|hr|hour|jam|pax|people|player))/);
  if (tm && +tm[1] >= 1 && +tm[1] <= 12) { const ap = tm[3] || 'pm'; const h = (+tm[1] % 12) + (ap === 'pm' ? 12 : 0); q.from = h * 60 + (+tm[2] || 0); }  // no am/pm: evening (people play after work)
  else if (q.range) { /* set above */ }
  else if (/\b(morning|pagi)\b/.test(t)) { q.from = 7 * 60; q.to = 12 * 60; }
  else if (/\b(afternoon|petang|lunch)\b/.test(t)) { q.from = 12 * 60; q.to = 17 * 60; }
  else if (/\b(evening|night|tonight|malam)\b/.test(t)) { q.from = 17 * 60; q.night = true; }
  // level
  if (/no ?newbie|advanced|advance|pro\b|3\.5|4\.0/.test(t)) q.level = 'strong';
  else if (/beginner|newbie|new player|novice|first time|baru/.test(t)) q.level = 'begin';
  else if (/intermediate|\binter\b|3\.0|2\.5/.test(t)) q.level = 'inter';
  else if (/train|drill|coach|clinic|lesson/.test(t)) q.level = 'train';
  else if (/tourn|competition|comp\b/.test(t)) q.level = 'tourn';
  // courts: how many, how long
  const nc = t.match(/\b(\d)\s*(courts?|gelanggang)\b/); if (nc) q.need = Math.max(1, Math.min(6, +nc[1]));
  const hr = t.match(/\b(\d(?:\.5)?)\s*(h|hr|hrs|hour|hours|jam)\b/); if (hr && !q.range) q.hours = Math.max(0.5, Math.min(6, +hr[1]));
  q.cheap = /cheap|murah|budget|lowest price/.test(t); q.free = /\bfree (game|play|session)|\bfoc\b|percuma/.test(t) && q.kind === 'games';
  q.words = words(t);
  // does the message say what it's about? if not, it's a follow-up to the previous question
  q.hasKind = /\b(weekly|summary|recap|highlights|rain|weather|hujan|good|worth|recommend|best|suggest|games?|sessions?|social|main|court|courts|slots?|book|booking|gelanggang|who|whos|siapa|tournaments?|events?|comps?|dupr|level|where|address|info|near|nearby|watch)\b/.test(t);
  q.nc = !!nc; q.hr = !!hr;
  return q;
}

// Typos: edit distance, so "comapre", "tmrw", "dispickleble" and "kitchen nightmre" still work
export function lev(a, b) {  // edit distance, a swap of two letters counts as one
  if (a === b) return 0; if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
const near = (w, t) => w.length >= 4 && t.length >= 4 && w[0] === t[0] && lev(w, t) <= (Math.min(w.length, t.length) >= 8 ? 2 : 1);
const KEYW = ('compare versus better tonight tomorrow today court courts game games weather beginner beginners intermediate tournament tournaments ' +
  'available morning afternoon evening weekend saturday sunday monday tuesday wednesday thursday friday players playing summary weekly recommend cheapest nearby newbie').split(' ');
export function fixTypos(text, placeToks) {
  return String(text).replace(/[A-Za-z]{4,}/g, (w) => { const l = w.toLowerCase(); if (KEYW.includes(l) || placeToks.has(l)) return w;
    const k = KEYW.find((x) => near(l, x)); return k || w; });
}
function matchPlace(q, names) {
  // The names (venues, clubs, areas) the message mentions, using only words that pick out a few places
  // ("friends", "permas", "76"), or null for anywhere. label = the words matched, for the reply's heading.
  names = [...new Set(names.filter(Boolean))];
  // Whole names typed with odd spacing win first: "kitchen night mares", "kitchennightmare", "ton ton"
  const flat = String(q.text || q.words.join(' ')).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
  const key = (n) => n.split(/[@|(]/)[0].replace(/\s+x\s+.*$/i, '').toLowerCase().normalize('NFKD').replace(/\b(pickleball|pickle|club|the|jb|johor|bahru)\b/g, '').replace(/[^a-z0-9]/g, '');
  const whole = names.map((n) => [n, key(n)]).filter(([, k]) => k.length >= 6 && (flat.includes(k) || (k.endsWith('s') && flat.includes(k.slice(0, -1)))));
  if (whole.length) { const L = Math.max(...whole.map(([, k]) => k.length)); const hit = new Set(whole.filter(([, k]) => k.length === L).map(([n]) => n)); hit.label = [...hit][0].split(/[@|(]/)[0].replace(/\s+x\s+.*$/i, '').trim(); return hit; }
  const ini = (n) => { const b = (n.split(/[@|(\-]/)[0].toLowerCase().match(/[a-z0-9]+/g) || []).filter((w) => !['johor', 'bahru', 'jb', 'the'].includes(w)); const i = b.map((w) => w[0]).join(''); const out = i.length >= 3 && i.length <= 4 ? [i] : [];
    const parts = n.split(/\s+x\s+/i); if (parts.length > 1) for (const pt of parts) { const j = (pt.toLowerCase().match(/[a-z0-9]+/g) || []).map((w) => w[0]).join(''); if (j.length >= 2 && j.length <= 4) out.push(j); }  // collabs: "KN" for Kitchen Nightmares
    return out; };  // "D Pickle Zone" -> dpz
  const stem = (w) => w.length > 4 && /[^s]s$/.test(w) ? w.slice(0, -1) : w;   // "nightmare" finds Nightmares
  const toks = (n) => [...new Set([...words(n).map(stem), ...ini(n)])];
  const freq = {}; for (const n of names) for (const w of toks(n)) freq[w] = (freq[w] || 0) + 1;
  const qw = [...new Set(q.words.map(stem))].map((w) => freq[w] ? w : (Object.keys(freq).find((t) => freq[t] <= 3 && w.length >= 5 && near(w, t)) || w));
  const used = qw.filter((w) => freq[w] && freq[w] <= Math.max(3, names.length / 6));
  if (!used.length) return null;
  const score = (n) => toks(n).filter((w) => used.includes(w)).length;
  const best = Math.max(...names.map(score));            // "kitchen nightmares" picks Kitchen Nightmares, not every "Kitchen" club
  const hit = new Set(names.filter((n) => score(n) === best));
  hit.label = used.map((w) => w.length <= 4 && !/^\d+$/.test(w) && ini0(names, w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)).join(' ');
  function ini0(ns, w) { return ns.some((n) => ini(n)[0] === w); }
  return hit;
}

/* ---------- answers ---------- */
const HELP = `🏓 *Pickle Kaki bot: examples*
Ask in your own words (English, Malay or 中文):
• *games tonight* · *beginner games tomorrow after 7*
• *games at Pickle Friends saturday* · *kitchen nightmares this week*
• *games for dupr 3.2* (games at your level)
• *who's playing DPZ 8pm* (who joined, with DUPRs)
• *courts 8pm tomorrow 2 courts* (which venues have courts available)
• *where is ATP Club* (address, map, prices)
• *tournaments in Melaka* · *dupr Ali Tan*
• *my games oscarmyn* (games you joined, by Reclub username)
• Paste a reclub.co/m/… link to see who's playing
• Send your 📍 location for games and courts near you
• *menu* for buttons

Answers come from Reclub, AFA and GoodPlay. Who joined updates every 5 minutes for games in the next 36 hours. Full site: ${SITE}`;

function joinedOf(m) { return (m.p || '').split('~').filter((p) => p.split('|')[1] === '1').length; }

export function answerGames(q, D, now = Date.now()) {
  const nowS = now / 1000;
  const place = matchPlace(q, [...new Set((D.meets || []).flatMap((m) => [m.v, m.cl]))]);
  const days = q.days || (place ? [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(dayKey(now), i)) : [dayKey(now)]);  // a club or venue with no day: the coming week
  let G = (D.meets || []).filter((m) => m.s + 60 > nowS && days.includes(dayKey(m.s * 1000)))
    .map((m) => { const j = joinedOf(m); return { ...m, j, left: Math.max(0, m.cap - j), lv: levelOf(m), min: minOf(m.s) }; });
  // if nothing asked for a day and today has little left, include tomorrow
  if (!q.days && !place && G.filter((g) => g.left > 0).length < 3) {
    const tm = addDays(dayKey(now), 1); days.push(tm);
    G = G.concat((D.meets || []).filter((m) => dayKey(m.s * 1000) === tm).map((m) => { const j = joinedOf(m); return { ...m, j, left: Math.max(0, m.cap - j), lv: levelOf(m), min: minOf(m.s) }; }));
  }
  if (q.from != null) G = G.filter((g) => g.min >= q.from - 30 && (q.to == null || g.min < q.to));
  const lvOk = { begin: ['begin', 'all', 'social'], inter: ['inter', 'all', 'social', 'nonew'], strong: ['nonew', 'inter'], train: ['train'], tourn: ['tourn'] }[q.level];
  if (lvOk) G = G.filter((g) => lvOk.includes(g.lv));
  else G = G.filter((g) => g.lv !== 'train' || /train|drill|coach/.test(q.text));
  if (place) G = G.filter((g) => place.has(g.v) || place.has(g.cl));
  if (q.free) G = G.filter((g) => g.f === 0);
  const open = G.filter((g) => g.left > 0), full = G.length - open.length;
  // busiest games first (most players joined), day by day; 'cheap' sorts by price per hour instead
  open.sort((a, b) => (q.cheap ? ((a.f ?? 99) / (a.du || 120)) - ((b.f ?? 99) / (b.du || 120)) : (dayKey(a.s * 1000) < dayKey(b.s * 1000) ? -1 : dayKey(a.s * 1000) > dayKey(b.s * 1000) ? 1 : b.j - a.j)) || a.s - b.s);
  const lvTxt = { begin: 'beginner-friendly ', inter: 'intermediate ', strong: 'no-newbie ', train: 'training ', tourn: 'tournament-style ' }[q.level] || '';
  const when = (days.length > 2 ? `${fmtDay(days[0])} – ${fmtDay(days[days.length - 1])}` : days.map(fmtDay).join(' & ')) + (q.from != null ? (q.to != null && !q.night ? `, ${fmtMin(q.from)}–${fmtMin(q.to)}` : `, from ${fmtMin(q.from)}`) : '');
  const where = place ? ` · ${place.label}` : '';
  if (!open.length && place && !q._widened && days.length < 7) {
    const wide = answerGames({ ...q, days: [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(dayKey(now), i)), from: null, to: null, night: false, _widened: true }, D, now);
    if (!/^No /.test(wide)) return `Nothing from ${place.label} ${days.length === 1 && days[0] === dayKey(now) ? 'today' : 'then'}${q.from != null ? ` after ${fmtMin(q.from)}` : ''}, but here's their week 👇\n\n` + wide;
  }
  if (!open.length) {
    return `No ${lvTxt}games with spots ${when}${where}.` + (full ? ` (${full} full game${full > 1 ? 's' : ''} found; you can join their waitlist on Reclub.)` : '') +
      `\n\nTry another day or time, e.g. *games tomorrow*.\nAll games: ${SITE}`;
  }
  const fee = (g) => g.f == null ? 'see notes' : g.f === 0 ? 'Free' : 'RM' + g.f;
  const lines = open.slice(0, 8).map((g) =>
    `*${days.length > 1 ? fmtDay(dayKey(g.s * 1000)).slice(0, 3) + ' ' : ''}${fmtMin(g.min)}* ${g.n.replace(/\s+/g, ' ').trim().slice(0, 60)}\n📍 ${g.v.slice(0, 40)} · ${fee(g)} · ${g.j}/${g.cap} joined${g.left <= 2 ? ' ⚡' : ''}\nreclub.co/m/${g.c}`);
  const opener = place ? '' : open.length >= 10 ? pick(['Plenty happening! 🎉 ', 'Lots to choose from 😄 ', 'Busy day for pickleball! 🏓 ']) : open.length <= 2 ? pick(['Slim pickings, but here you go: ', 'Only a few, so grab a spot quick ⚡ ']) : '';
  return `${opener}🏓 *${open.length} ${lvTxt}game${open.length > 1 ? 's' : ''} with spots* · ${when}${where}\n${q.cheap ? '_cheapest per hour first_' : '_busiest first_'}\n\n${lines.join('\n\n')}` +
    (open.length > 8 ? `\n\n…and ${open.length - 8} more at ${SITE}` : `\n\nMore: ${SITE}`);
}

function freeAt(v, day, start, end) {
  const raw = (v.d || {})[day]; if (!raw) return null;
  const [t0s, s] = raw.split('|'), t0 = slotMin(t0s); let worst = null;
  for (let m = start; m < end; m += 30) { const i = (m - t0) / 30; if (i < 0 || i >= s.length || s[i] === '.') return null; const n = parseInt(s[i], 36); worst = worst == null ? n : Math.min(worst, n); }
  return worst;
}

export function answerCourts(q, D, now = Date.now()) {
  const day = (q.days || [dayKey(now)])[0], isToday = day === dayKey(now);
  let from = q.night ? 20 * 60 : q.from;   // "court tonight" means a usual evening slot, not 5pm
  if (from == null) { const m = myt(now); from = isToday ? Math.max(8 * 60, Math.ceil((m.getUTCHours() * 60 + m.getUTCMinutes()) / 30) * 30) : 20 * 60; }
  from = Math.round(from / 30) * 30;
  const len = q.range && q.to != null ? Math.round((q.to - from) / 30) * 30 : Math.round(q.hours * 2) * 30, need = q.need;
  let V = [...(D.afa || []), ...(D.extra || [])];
  const place = matchPlace(q, V.flatMap((v) => [v.n, v.area || '']));
  if (place) V = V.filter((v) => place.has(v.n) || place.has(v.area));
  const live = V.filter((v) => v.d), listed = V.filter((v) => !v.d && v.note);
  const ok = [], later = [];
  for (const v of live) {
    const n = freeAt(v, day, from, from + len);
    if (n != null && n >= need) { ok.push([v, n]); continue; }
    for (let s = from + 30; s <= from + 180 && s + len <= 26 * 60; s += 30) { const m = freeAt(v, day, s, s + len); if (m != null && m >= need) { later.push([v, s]); break; } }
  }
  ok.sort((a, b) => b[1] - a[1]); later.sort((a, b) => a[1] - b[1]);
  const price = (v) => v.pmin ? ` · RM${v.pmin}${v.pmax && v.pmax !== v.pmin ? '–' + v.pmax : ''}/h` : '';
  const head = `${fmtDay(day)}, ${fmtMin(from)}–${fmtMin(from + len)}${need > 1 ? `, ${need} courts` : ''}${place ? ' · ' + place.label : ''}`;
  let out = ok.length ? (place ? '' : ok.length >= 5 ? pick(['Good news, lots of courts open! ', 'Plenty of choice 👌 ']) : ok.length <= 2 ? 'Courts are tight ⚡ ' : '') + `🎾 *Courts available* · ${head}\n\n` + ok.slice(0, 8).map(([v, n]) => `✅ *${v.n}* (${v.area})\n${n} court${n > 1 ? 's' : ''} available${price(v)}${(() => { const w = wxAt(D, v.lat, v.lng, day, from); return w && w.lvl >= 2 && v.out ? `\n🌧️ ${w.text} forecast${v.in ? ' (outdoor courts)' : ''}` : w && w.lvl >= 2 && v.in ? '\n☔ indoor, rain-proof' : ''; })()}\n${(v.book || '').replace(/^https?:\/\//, '')}`).join('\n\n')
    : `No courts available ${head}.`;
  if (later.length && ok.length < 3) out += `\n\n⏰ *Available a bit later:*\n` + later.slice(0, 5).map(([v, s]) => `• ${v.n}: from ${fmtMin(s)}`).join('\n');
  if (listed.length) out += `\n\nAlso check on ${[...new Set(listed.map((v) => v.src || 'their site'))].join(' / ')} (availability not shown here): ` + listed.map((v) => v.n).join(', ');
  return out + `\n\nChange it, e.g. *courts 9pm tomorrow 2 hours*. Map: ${SITE}/#courts`;
}


/* ---------- chit-chat ---------- */
const pick = (L) => L[Math.floor(Math.random() * L.length)];
const JOKES = ["Why are pickleball players great at keeping secrets? They never leave the kitchen. 🤫", "I tried to play pickleball at night, but I kept getting dinked by the dark. 🌙",
  "What's a pickleball player's favourite drink? Dink-water. 💧", "My doctor said I need more fibre, so now I play pickleball… with a wooden paddle. 🌾", "Why did the pickleball go to therapy? It had too many issues with being lobbed. 🎾"];
// Replies to messages that aren't about games or courts, so the bot feels like someone you can talk to.
export function smallTalk(text, now = Date.now()) {
  const t = ' ' + normalise(text).toLowerCase() + ' ', h = myt(now).getUTCHours(), raw0 = String(text);
  const hello = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  if (/\b(thank|thanks|thx|tq|tqvm|ty|terima kasih|tenkiu)\b|谢谢|多谢|感谢/.test(t)) return { strong: true, reply: pick(["You're welcome! Have a great game 🏓", 'Anytime! See you on court 😄', 'No problem! Enjoy your game 🙌', 'Happy to help! Go win some rallies 💪']) };
  if (/\b(good ?(morning|afternoon|evening|night)|selamat (pagi|petang|malam)|morning|早安|早上好|晚安)\b/.test(t)) return { strong: true, reply: /night|malam|晚安/.test(t) && h >= 21 ? 'Good night! 🌙 Rest well for tomorrow\'s games. Type *games tomorrow* to plan ahead.' : `${(() => { const said = (t.match(/good ?(morning|afternoon|evening)|selamat (pagi|petang|malam)/) || [])[0]; const want = said ? said.replace(/good ?/, 'Good ').replace(/^selamat/, 'Selamat') : hello; return want.toLowerCase().replace(/\s/g, '') === hello.toLowerCase().replace(/\s/g, '') || !said ? want : `${want} (${hello.toLowerCase()} here, actually 😄)`; })()}${/\(/.test('') ? '' : ''}! ☀️ What are you looking for today?`, menu: true };
  if (/\b(how are (you|u)|how r u|hows it going|apa khabar|you ok)\b|你好吗/.test(t)) return { strong: true, reply: pick(["I'm great, thanks for asking! 😄 Ready to find you a game.", "Doing well! Just watching who's joining tonight's games 👀"]) + '\nTry *games tonight* or *courts at 8pm*.' };
  if (/[\u4e00-\u9fff]/.test(raw0) && /(会|懂|讲|说|看得懂).{0,3}(中文|华语|华文|汉语)|中文(可以|行)?吗|可以(用|讲)?中文/.test(raw0)) return { strong: true, reply: '会的！😄 你可以直接用中文问我，例如：\n• *今晚有什么球局*\n• *明天晚上8点 场地*\n• *DPZ 谁在打*\n• *比较 Tonton 和 KN*\n• *下雨吗*\n\n我用英文回答球局资料，但看得懂中文 👍' };
  if (/\b(boleh|bole|pandai|reti|tahu) (cakap|guna|faham|bahasa)? ?(melayu|bm|bahasa)\b|\bcakap melayu\b|\bspeak (malay|bahasa|chinese|mandarin)\b/.test(t)) return { strong: true, reply: "Boleh! 😄 Tanya saja dalam BM, contoh:\n• *ada game malam ni?*\n• *court esok 8 malam*\n• *siapa main DPZ*\n• *hujan tak hari ni?*\n\nI answer in English, but I understand BM and 中文 too 👍" };
  if (/\b(who are (you|u)|what are you|what can (you|u) do|are you (a )?(bot|human|real)|siapa (kamu|awak|anda))\b|你是谁/.test(t)) return { strong: true, reply: "I'm the Pickle Kaki bot 🤖🏓 I check every pickleball game on Reclub in Johor Bahru, plus available courts on AFA and GoodPlay, every 15 minutes, so you don't have to.\n\nAsk me things like *games tonight*, *who's playing DPZ 8pm*, *courts 8pm tomorrow* or *games for dupr 3.2*.", menu: true };
  if (/\b(joke|funny|make me laugh|lawak)\b|笑话/.test(t)) return { strong: true, reply: pick(JOKES) + '\n\nNow, shall I find you a game? 😄' };
  if (/\b(what('s| is) dupr|dupr (meaning|what))\b/.test(t)) return { strong: true, reply: "DUPR is the pickleball rating most clubs use: about 2.0 for a new player, 3.0 for a solid social player, 3.5–4.0 competitive, and 5+ near pro. It's calculated from your match results.\n\nWant games at your level? Reply like *games for dupr 3.2*." };
  if (/\b(what('s| is) pickleball|how to play|rules)\b/.test(t)) return { strong: true, reply: "Pickleball is a paddle sport that mixes tennis, badminton and ping-pong, usually played in doubles on a small court. Easy to start, hard to stop! 😄\n\nNew? Try *beginner games tomorrow* to find a friendly game." };
  if (/\b(stupid|useless|wrong|bodoh|bad bot|not working|doesn'?t work|rubbish|nonsense)\b|笨/.test(t)) return { strong: true, reply: "Sorry about that 🙈 I'm still learning. Could you ask in a different way? For example *games tonight at DPZ*, *courts 8pm tomorrow* or *who's playing ATP 9pm*.\n\nOr tap *menu* and pick from the list." };
  if (/\b(good bot|great bot|awesome|love (you|this|it)|best bot|well done|mantap|power|nice one)\b|厉害|好棒/.test(t)) return { strong: true, reply: pick(['Aww, thank you! 🥹 Tell your kaki about me 😄', "That made my day! 🙌 Share me with your pickleball group, they'll thank you."]) };
  if (/\b(bye|goodbye|see (you|ya)|cya|ttyl|jumpa lagi)\b|拜拜|再见/.test(t)) return { strong: true, reply: pick(['Bye! Play well 👋🏓', 'See you on court! 👋', 'Catch you later! Message me anytime you need a game. 🏓']) };
  if (/^\s*(ok|okay|okie|k|kk|noted|cool|nice|great|alright|sure|haha+|lol|hehe+|👍|👌|🙏|😂|ya|yes|no|nope)\W*\s*$/.test(t)) return { reply: pick(['👍', 'Cool! Shout if you need anything else.', 'Alright! Type *menu* whenever you need me 😄']) };
  return null;
}
const UNSURE = () => pick(["Hmm, I'm not sure what you mean 🤔", "Sorry, I didn't quite get that 🙈", "I'm only good at pickleball things, so that one went over my head 😅"]) +
  "\n\nI can help with:\n• *games tonight* / *beginner games tomorrow*\n• *courts 8pm tomorrow*\n• *who's playing DPZ 8pm*\n• *tournaments*\n\nOr type *menu* for buttons.";

/* ---------- opinions: "is Tonton good to play?", "which game should I join tonight?" ---------- */
let RATINGS = { at: 0, map: {} }, HISTORY = { at: 0, map: {} };
async function clubHistory() {  // club totals for the last 30 days from game_history (public numbers)
  if (Date.now() - HISTORY.at < 30 * 60e3) return HISTORY.map;
  try { const r = await fetch('https://nfamgmuuijfgynttiydz.supabase.co/rest/v1/rpc/club_history', { method: 'POST', headers: { apikey: 'sb_publishable_rFXCTqdDYpsEE6GfNDL1Cg_00X_Js8o', 'Content-Type': 'application/json' }, body: '{"days":30}' });
    HISTORY = { at: Date.now(), map: r.ok ? Object.fromEntries((await r.json()).map((x) => [x.club, x])) : {} }; } catch (_) { HISTORY = { at: Date.now(), map: {} }; }
  return HISTORY.map;
}
let FILLS = { at: 0, map: {} };
async function clubFill() {  // how early each club's games usually get full (finished games, game_history.full_before_h)
  if (Date.now() - FILLS.at < 30 * 60e3) return FILLS.map;
  try { const r = await fetch('https://nfamgmuuijfgynttiydz.supabase.co/rest/v1/rpc/club_fill', { method: 'POST', headers: { apikey: 'sb_publishable_rFXCTqdDYpsEE6GfNDL1Cg_00X_Js8o', 'Content-Type': 'application/json' }, body: '{"days":60}' });
    FILLS = { at: Date.now(), map: r.ok ? Object.fromEntries((await r.json()).map((x) => [x.club, x])) : {} }; } catch (_) { FILLS = { at: Date.now(), map: {} }; }
  return FILLS.map;
}
export const fillText = (f) => { if (!f || f.games < 3 || !f.filled || f.filled / f.games < 0.6 || f.median_h == null) return null; const h = +f.median_h;
  return h < 1.5 ? 'about an hour' : h < 36 ? `about ${Math.round(h)} hours` : `about ${Math.round(h / 24)} days`; };
async function clubRatings() {  // checked club reviews (public numbers, read with the website's public key)
  if (Date.now() - RATINGS.at < 10 * 60e3) return RATINGS.map;
  try { const r = await fetch('https://nfamgmuuijfgynttiydz.supabase.co/rest/v1/rpc/club_ratings', { method: 'POST', headers: { apikey: 'sb_publishable_rFXCTqdDYpsEE6GfNDL1Cg_00X_Js8o', 'Content-Type': 'application/json' }, body: '{}' });
    RATINGS = { at: Date.now(), map: r.ok ? Object.fromEntries((await r.json()).map((x) => [x.club, x])) : {} }; } catch (_) { RATINGS = { at: Date.now(), map: {} }; }
  return RATINGS.map;
}
const perHour = (m) => m.f > 0 && m.du ? m.f / (m.du / 60) : m.f === 0 ? 0 : null;
const mid = (v) => { v = v.filter((x) => x != null).sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };
function vibe(games, rating, hist) {
  // Turnout only from FINISHED games (game_history, last 30 days): a game still filling up says nothing yet
  const fill = hist && hist.games >= 2 && hist.avg_fill != null ? Number(hist.avg_fill) : null;
  const ds = games.flatMap((m) => playersOf(m).filter((p) => p.st === 1 && p.d != null).map((p) => p.d));
  const lvl = ds.length >= 3 ? ds.reduce((a, b) => a + b, 0) / ds.length : null, nRated = ds.length;
  const ph = mid(games.map(perHour)), lines = [];
  if (fill != null) lines.push(fill >= 0.8 ? `🔥 *Very popular*: their last ${hist.games} games were ${Math.round(fill * 100)}% full on average, so join early.` : fill >= 0.5 ? `👍 *Good turnout*: their last ${hist.games} games were about ${Math.round(fill * 100)}% full.` : `🌱 *Usually has space*: their last ${hist.games} games were about ${Math.round(fill * 100)}% full, so easy to get in.`);
  if (lvl != null) lines.push(lvl < 2.6 ? `🙂 *Friendly level*: average DUPR ${lvl.toFixed(2)}, good for newer players.` : lvl < 3.2 ? `💪 *Intermediate crowd*: average DUPR ${lvl.toFixed(2)}.` : `🔥 *Competitive*: average DUPR ${lvl.toFixed(2)}, bring your A game.`);
  if (ph != null) lines.push(ph === 0 ? '💸 *Free to join*.' : ph < 8 ? `💰 *Great value*: about RM${ph.toFixed(1)}/h (JB social games are usually RM8–12/h).` : ph <= 12 ? `💰 *Normal JB price*: about RM${ph.toFixed(1)}/h.` : `💰 *On the pricier side*: about RM${ph.toFixed(1)}/h, often coaching or premium courts.`);
  if (hist && hist.games >= 2) lines.push(`📊 *Last 30 days*: ${hist.games} games, about ${Math.round(hist.avg_joined)} players each.`);
  if (rating) lines.push(`⭐ *Rated ${Number(rating.avg).toFixed(1)}/5* by ${rating.n} player${rating.n > 1 ? 's' : ''}${rating.tags && rating.tags.length ? ` (${rating.tags.slice(0, 2).join(', ').toLowerCase()})` : ''}.`);
  const total = games.reduce((a, m) => a + playersOf(m).filter((p) => p.st === 1).length, 0);  // everyone joined: DUPR, NR and guests (+1)
  return { fill, lvl, nRated, total, ph, lines };
}
export async function answerOpinion(q, D, now = Date.now()) {
  const up = (D.meets || []).filter((m) => m.s + 600 > now / 1000);
  const place = matchPlace(q, [...new Set([...up.flatMap((m) => [m.cl, m.v]), ...venuesOf(D).map((v) => v.n)])]);
  const R = await clubRatings();
  if (!place) {  // "which game should I join tonight?": the best 3 open games
    const days = q.days || [dayKey(now)];
    const G = up.filter((m) => days.includes(dayKey(m.s * 1000)) && m.s > now / 1000 && levelOf(m) !== 'train').map((m) => { const j = playersOf(m).filter((p) => p.st === 1).length; return { m, j, left: m.cap - j, fill: j / (m.cap || 1), r: R[m.cl] }; })
      .filter((x) => x.left > 0 && (!q.level || ({ begin: ['begin', 'all', 'social'], inter: ['inter', 'all', 'social', 'nonew'], strong: ['nonew', 'inter'] }[q.level] || []).includes(levelOf(x.m))))
      .map((x) => ({ ...x, score: Math.min(x.fill, 0.95) * 2 + (x.r ? (x.r.avg - 3) * 0.5 : 0) + (x.j >= 8 ? 0.5 : 0) - (x.left <= 1 ? 0.3 : 0) })).sort((a, b) => b.score - a.score).slice(0, 3);
    if (!G.length) return `Hmm, nothing open ${days[0] === dayKey(now) ? 'tonight' : 'on ' + fmtDay(days[0])} that I'd recommend 😕 Try *games tomorrow*.`;
    return pick(['Here are my top picks 🏓', "If I were you, I'd look at these 👀", 'My picks for you 😄']) + `\n\n` + G.map((x, i) => {
      const why = [x.fill >= 0.7 ? `lively (${x.j}/${x.m.cap} in)` : `${x.j}/${x.m.cap} joined`, ratedMid(x.m) != null ? `DUPR ~${ratedMid(x.m).toFixed(1)}` : '', x.r ? `★${Number(x.r.avg).toFixed(1)}` : '', x.left <= 2 ? `only ${x.left} spot${x.left > 1 ? 's' : ''} left ⚡` : ''].filter(Boolean).join(' · ');
      return `${['🥇', '🥈', '🥉'][i]} *${fmtMin(minOf(x.m.s))}* ${x.m.n.replace(/\s+/g, ' ').trim().slice(0, 55)}\n📍 ${x.m.v.slice(0, 34)} · ${feeTxt(x.m)}\n${why}\nreclub.co/m/${x.m.c}`; }).join('\n\n') +
      `\n\nWant ones for your level? Try *best game tonight dupr 3.0* or *beginner*.`;
  }
  const clubsHit = [...place].filter((n) => up.some((m) => m.cl === n));
  const short = (n) => n.split(/[@|(]/)[0].replace(/\s+x\s+.*$/i, '').trim();
  if (new Set(clubsHit.map(short)).size >= 2) return `Which one do you mean? 🤔 ${[...new Set(clubsHit.map(short))].slice(0, 4).map((n) => '*' + n + '*').join(' or ')}?\n\nReply with the full name and I'll tell you what I think.`;
  const names = [...place], isClub = up.some((m) => names.includes(m.cl));
  const games = up.filter((m) => names.includes(m.cl) || names.includes(m.v) || (!isClub && venueFor(D, m.v) && names.includes(venueFor(D, m.v).n)));
  const H = await clubHistory();
  const label = names[0], rating = isClub ? R[label] : null, hist = isClub ? H[label] : null;
  if (!games.length) return `I don't see any upcoming games by *${label}* this week, so I can't judge yet 🤔 ${rating ? `Players rate them ${Number(rating.avg).toFixed(1)}/5 though.` : ''}`;
  const v = vibe(games, rating, hist), ft = isClub ? fillText((await clubFill())[names.find((n) => up.some((m) => m.cl === n))]) : null;
  if (ft) v.lines.push(`⏱️ *Fills fast*: their games are usually full ${ft} before the start, so join early.`);
  const open = games.filter((m) => playersOf(m).filter((p) => p.st === 1).length < m.cap && m.s > now / 1000).sort((a, b) => a.s - b.s);
  const verdict = v.fill == null ? pick(['Looks decent! 👍', 'Should be a fun session 😄', 'Worth a try! 🏓']) : v.fill >= 0.7 && (!rating || rating.avg >= 3.5) ? pick(["Sounds like a good one to me! 😄", "Looks like a solid choice 👌", "I'd give it a go! 🏓"]) : v.fill < 0.35 ? pick(["It's on the quieter side, but that means easy to get a spot 😉", "Not the busiest, but a relaxed option 🙂"]) : pick(['Looks decent! 👍', 'Should be a fun session 😄']);
  const vn = !isClub ? venuesOf(D).find((x) => x.n === label) : null;
  return `*${short(label)}*: ${verdict}\n\n${v.lines.join('\n')}` + (vn ? `\n🏟️ ${[vn.in && vn.out ? 'Indoor + outdoor' : vn.in ? 'Indoor' : vn.out ? 'Outdoor' : '', vn.air ? 'air-con' : '', (vn.am || []).slice(0, 3).join(', ').toLowerCase()].filter(Boolean).join(' · ')}` : '') +
    `\n\n📅 ${games.length} game${games.length > 1 ? 's' : ''} this week` + (open.length ? `. Next one with spots:\n*${fmtDay(dayKey(open[0].s * 1000))} ${fmtMin(minOf(open[0].s))}* ${open[0].n.replace(/\s+/g, ' ').trim().slice(0, 50)} (${playersOf(open[0]).filter((p) => p.st === 1).length}/${open[0].cap})\nreclub.co/m/${open[0].c}` : ', but all are full right now. Reply *watch* + a game code and I\'ll tell you if a spot opens.') +
    (isClub && !rating ? `\n\nPlayed with them? Rate them on ${SITE} (tap the club's name) 🙏` : '');
}

// "compare Tonton and Kitchen Nightmares", "Tonton vs DPZ", then "which is better?"
export function clubsIn(q, D, now) {  // distinct clubs or venues named in the message ("Tonton and Kitchen Nightmares"), in order
  const up = (D.meets || []).filter((m) => m.s + 600 > now / 1000);
  const names = [...new Set([...up.map((m) => m.cl), ...up.map((m) => m.v), ...venuesOf(D).map((v) => v.n)])].filter(Boolean);
  const count = (n) => up.filter((m) => m.cl === n || m.v === n).length;
  const found = [];
  for (const part of normalise(q.text).toLowerCase().split(/\s*(?:,|&|\band\b|\bor\b|\bvs\.?|\bversus\b|\bwith\b|\bdan\b|\batau\b|和|与|跟|还是)\s*/)) {
    const hit = matchPlace({ words: words(part), text: part }, names);
    if (!hit) continue;
    const best = [...hit].sort((a, b) => count(b) - count(a))[0];   // same name for a club and a venue: the busier one
    if (best && !found.includes(best)) found.push(best);
  }
  return found;
}
export async function answerCompare(list, D, now = Date.now()) {
  const R = await clubRatings(), H = await clubHistory();
  const up = (D.meets || []).filter((m) => m.s + 600 > now / 1000);
  const rows = list.slice(0, 3).map((n) => { const games = up.filter((m) => m.cl === n || m.v === n); const isClub = up.some((m) => m.cl === n);
    return { n, games, r: isClub ? R[n] : null, h: isClub ? H[n] : null, v: games.length ? vibe(games, isClub ? R[n] : null, isClub ? H[n] : null) : null }; }).filter((x) => x.v);
  if (rows.length < 2) return null;
  const short = (n) => n.split(/[@|(]/)[0].replace(/\s+x\s+.*$/i, '').trim();
  const line = (x) => `*${short(x.n)}*\n${x.v.fill != null ? `• 👥 ${Math.round(Number(x.h.avg_joined))} players per game on average (last ${x.h.games} finished games)\n• ${Math.round(x.v.fill * 100)}% full on average\n` : ''}• Level: ${x.v.lvl != null ? (x.v.lvl < 2.6 ? 'friendly' : x.v.lvl < 3.2 ? 'intermediate' : 'competitive') + `, avg DUPR ${x.v.lvl.toFixed(2)}` : 'not enough DUPRs yet'}\n• Price: ${x.v.ph == null ? 'see notes' : x.v.ph === 0 ? 'free' : `~RM${x.v.ph.toFixed(1)}/h`}\n• ${x.games.length} game${x.games.length > 1 ? 's' : ''} this week${x.r ? `\n• ⭐ ${Number(x.r.avg).toFixed(1)}/5 from ${x.r.n} players` : ''}`;
  const by = (f, dir = 1) => [...rows].filter((x) => f(x) != null).sort((a, b) => dir * (f(a) - f(b)))[0];
  const busy = by((x) => x.v.fill, -1), cheap = by((x) => x.v.ph), easy = by((x) => x.v.lvl), hard = by((x) => x.v.lvl, -1), rated = by((x) => x.r ? Number(x.r.avg) : null, -1);
  const tips = [];
  const withH = rows.filter((x) => x.v.fill != null);
  if (withH.length >= 2) { const big = [...withH].sort((a, b) => b.h.avg_joined - a.h.avg_joined), a = big[0], b = big[big.length - 1];
    if (Math.round(a.h.avg_joined) > Math.round(b.h.avg_joined)) tips.push(`👥 Bigger crowd? *${short(a.n)}*: about ${Math.round(a.h.avg_joined)} players a game vs ${Math.round(b.h.avg_joined)} at ${short(b.n)}.`); }
  if (busy && withH.length >= 2) tips.push(`🔥 Want a buzzing session? *${short(busy.n)}* (busier).`);
  if (easy && hard && easy !== hard && hard.v.lvl - easy.v.lvl >= 0.15) tips.push(`🙂 Newer or casual player? *${short(easy.n)}* (friendlier level).\n💪 Want a tougher game? *${short(hard.n)}*.`);
  if (cheap && rows.some((x) => x.v.ph != null && x.v.ph !== cheap.v.ph)) tips.push(`💰 On a budget? *${short(cheap.n)}* (cheaper per hour).`);
  if (rated) tips.push(`⭐ Best reviewed: *${short(rated.n)}*.`);
  return pick(["Ooh, good matchup! Here's how they stack up 🥊", "Let's compare 👇", "Here's how they compare:"]) + '\n\n' + rows.map(line).join('\n\n') +
    `\n\n*My take:*\n${tips.join('\n')}\n\nHonestly, it depends what you're after. Reply with a name to see their games.`;
}

/* ---------- weather (MET Malaysia via data.gov.my, CC BY 4.0) ---------- */
export function wxAt(D, lat, lng, day, min) {
  const T = D.weather && D.weather.towns; if (!T || lat == null) return null;
  let best = null, bd = 1e9; for (const [n, t] of Object.entries(T)) { const d = (t.lat - lat) ** 2 + (t.lng - lng) ** 2; if (d < bd) { bd = d; best = [n, t]; } }
  const f = best && best[1].d[day]; if (!f) return null;
  const i = min < 12 * 60 ? 0 : min < 19 * 60 ? 1 : 2; return { town: best[0], text: f[i][0], lvl: f[i][1], when: ['morning', 'afternoon', 'night'][i] };
}
export function answerWeather(q, D, now = Date.now()) {
  const T = D.weather && D.weather.towns; if (!T || !T['Johor Bahru']) return "I can't see the weather forecast right now 🙈 Try again later.";
  const days = q.days || [dayKey(now), addDays(dayKey(now), 1)];
  const per = (d) => { const f = T['Johor Bahru'].d[d]; return f ? `*${d === dayKey(now) ? 'Today' : fmtDay(d)}*: morning ${f[0][0]}, afternoon ${f[1][0]}, night ${f[2][0]}` : null; };
  const wet = days.some((d) => (T['Johor Bahru'].d[d] || []).some((x) => x[1] >= 2) || Object.values(T).some((t) => (t.d[d] || []).some((x) => x[1] >= 2)));
  const indoor = venuesOf(D).filter((v) => v.in && !v.out).map((v) => v.n.split(/[@|(]/)[0].trim()).slice(0, 5);
  const other = Object.entries(T).filter(([n]) => n !== 'Johor Bahru').map(([n, t]) => { const f = t.d[days[0]]; return f && f.some((x) => x[1] >= 2) ? `${n}: ${f.map((x, i) => x[1] >= 2 ? ['morning', 'afternoon', 'night'][i] + ' ' + x[0] : '').filter(Boolean).join(', ')}` : null; }).filter(Boolean);
  return `${wet ? '🌧️ Looks a bit wet' : '☀️ Looks dry'} for JB:\n${days.map(per).filter(Boolean).join('\n')}` + (other.length ? `\n\nElsewhere: ${other.join(' · ')}` : '') +
    (wet && indoor.length ? `\n\n☔ Play it safe indoors: ${indoor.join(', ')}.` : wet ? '' : '\n\nGreat day for outdoor courts too 😎') + `\n\n_Forecast: MET Malaysia_`;
}

/* ---------- more answers ---------- */
const rad = (d) => d * Math.PI / 180;
const km = (a, b, c, d) => { const x = Math.sin(rad(c - a) / 2) ** 2 + Math.cos(rad(a)) * Math.cos(rad(c)) * Math.sin(rad(d - b) / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); };
const playersOf = (m) => (m.p || '').split('~').filter(Boolean).map((x) => { let [n, st, d, h, un] = x.split('|'); if (/^undefined\b/.test(n || '')) n = 'Guest'; n = (n || 'Player').replace(/ \(\+1 of \?\)$/, ''); return { n, st: +st, d: d === '' || d == null ? null : +d, h: h === 'h', un: (un || '').toLowerCase() }; });
const ratedMid = (m) => { const v = playersOf(m).filter((p) => p.st === 1 && p.d != null).map((p) => p.d).sort((a, b) => a - b); return v.length >= 2 ? v[Math.floor((v.length - 1) / 2)] : null; };
const venuesOf = (D) => [...(D.afa || []), ...(D.extra || [])];
const venueFor = (D, name) => { const w = words(name); return venuesOf(D).find((v) => words(v.n).filter((x) => w.includes(x)).length >= Math.min(2, words(v.n).length)) || null; };
const gameLine = (g, days) => `*${days && days.length > 1 ? fmtDay(dayKey(g.s * 1000)).slice(0, 3) + ' ' : ''}${fmtMin(minOf(g.s))}* ${g.n.replace(/\s+/g, ' ').trim().slice(0, 60)}`;
const feeTxt = (g) => g.f == null ? 'see notes' : g.f === 0 ? 'Free' : 'RM' + g.f;

// "who's playing DPZ 8pm" / "who 91HUEC"
export function answerWho(q, D, now = Date.now(), given = null) {
  const code = given || ((q.text.match(/\b([A-Z0-9]{6})\b/gi) || []).find((c) => (D.meets || []).some((m) => m.c.toUpperCase() === c.toUpperCase())));
  let G = (D.meets || []).filter((m) => m.s + 3600 > now / 1000);
  if (given && !G.some((m) => m.c.toUpperCase() === given)) return `That game isn't in my JB list: it may be outside JB, more than a week away, already over or cancelled. Open it on Reclub: reclub.co/m/${given}`;
  if (code && G.some((m) => m.c.toUpperCase() === code.toUpperCase())) G = G.filter((m) => m.c.toUpperCase() === code.toUpperCase());
  else {
    const days = q.days || [dayKey(now)];
    G = G.filter((m) => days.includes(dayKey(m.s * 1000)));
    const place = matchPlace(q, [...new Set((D.meets || []).flatMap((m) => [m.v, m.cl]))]);
    if (place) G = G.filter((m) => place.has(m.v) || place.has(m.cl));
    const from = q.inherited ? null : q.from;   // a time remembered from an earlier question doesn't narrow "who's playing"
    if (from != null && !q.night && q.to == null) G = G.filter((m) => Math.abs(minOf(m.s) - from) <= 45);
    else if (from != null) G = G.filter((m) => minOf(m.s) >= from - 30 && (q.to == null || minOf(m.s) < q.to));
    // no venue or time given ("who's playing today", "most players today"): the 3 busiest games
    if (!place && from == null || /\b(most|busiest|popular|biggest|crowded|ramai)\b/.test(q.text)) G = G.filter((m) => m.s > now / 1000).sort((a, b) => playersOf(b).filter((p) => p.st === 1).length - playersOf(a).filter((p) => p.st === 1).length);
    if (false) return `Tell me which game, e.g. *who's playing DPZ 8pm*, *who's playing Kitchen Nightmares tomorrow*, or *who* + the 6-letter code at the end of a reclub.co/m/ link.`;
  }
  if (!G.length) return 'I couldn\'t find that game. Try *games tonight* to see the list, then ask *who* + the game\'s code (e.g. *who 91HUEC*).';
  const busiest = !code && !(matchPlace(q, [...new Set((D.meets || []).flatMap((m) => [m.v, m.cl]))])) && (q.inherited || q.from == null);
  return (busiest ? `👥 *The 3 busiest games ${(q.days || [dayKey(now)]).length === 1 && (q.days || [dayKey(now)])[0] === dayKey(now) ? 'today' : fmtDay((q.days || [dayKey(now)])[0])}*\n\n` : '') + G.slice(0, 3).map((m) => {
    const P = playersOf(m), conf = P.filter((p) => p.st === 1), wait = P.filter((p) => p.st !== 1);
    const fmt = (p) => `${p.h ? '⭐' : '•'} ${p.n}${p.d != null ? ` (${p.d.toFixed(2)})` : ''}`;
    const mid = ratedMid(m);
    return `🏓 *${fmtDay(dayKey(m.s * 1000))} ${fmtMin(minOf(m.s))}* ${m.n.replace(/\s+/g, ' ').trim().slice(0, 60)}\n📍 ${m.v} · ${conf.length}/${m.cap} joined${mid != null ? ` · middle DUPR ${mid.toFixed(2)}` : ''}\n` +
      (conf.length ? conf.slice(0, 20).map(fmt).join('\n') : '_Nobody yet_') + (conf.length > 20 ? `\n…and ${conf.length - 20} more (full list on reclub.co/m/${m.c})` : '') +
      (wait.length ? `\n\n⏳ Waiting / asked to join (${wait.length}): ${wait.slice(0, 15).map((p) => p.n).join(', ')}${wait.length > 15 ? '…' : ''}` : '') +
      `\nreclub.co/m/${m.c}` + (conf.length >= m.cap ? `\n\nFull. Reply *watch ${m.c}* and I'll tell you here if a spot opens (within 24 hours).` : '');
  }).join('\n\n') + '\n\n⭐ = host · (number) = DUPR doubles';
}

// "my games oscarmyn": games this person has joined, by Reclub username (or name)
export function answerMine(user, D, now = Date.now()) {
  if (!user) return "Reply *my games* + your Reclub username (the part after reclub.co/players/@), e.g. *my games oscarmyn*. I'll remember it for 30 minutes.";
  const u = user.toLowerCase().replace(/^@/, '');
  const up = (D.meets || []).filter((m) => m.s + 3600 > now / 1000);
  let G = up.map((m) => ({ m, me: playersOf(m).find((p) => p.un === u) })).filter((x) => x.me);
  if (!G.length) G = up.map((m) => ({ m, me: playersOf(m).find((p) => p.n.toLowerCase() === u) })).filter((x) => x.me);
  if (!G.length) return `I can't see *${user}* in any JB game this week. Check the username on your Reclub profile (reclub.co/players/@…), or join a game first.`;
  const st = { 1: '✅ in', 2: '⏳ waitlist', 4: '🙋 asked to join' };
  return `📅 *${user}'s games this week*\n\n` + G.sort((a, b) => a.m.s - b.m.s).map(({ m, me }) => { const j = playersOf(m).filter((p) => p.st === 1).length;
    return `*${fmtDay(dayKey(m.s * 1000))} ${fmtMin(minOf(m.s))}* ${m.n.replace(/\s+/g, ' ').trim().slice(0, 55)}\n📍 ${m.v.slice(0, 34)} · ${st[me.st] || ''} · ${j}/${m.cap} joined\nreclub.co/m/${m.c}`; }).join('\n\n');
}

// "games for dupr 3.2"
export function answerLevel(q, D, now = Date.now(), level) {
  const days = q.days || [dayKey(now), addDays(dayKey(now), 1)];
  const G = (D.meets || []).filter((m) => m.s + 60 > now / 1000 && days.includes(dayKey(m.s * 1000)))
    .map((m) => { const j = playersOf(m).filter((p) => p.st === 1).length; return { ...m, j, mid: ratedMid(m) }; })
    .filter((g) => g.j < g.cap && g.mid != null && Math.abs(g.mid - level) <= 0.35 && levelOf(g) !== 'train')
    .sort((a, b) => Math.abs(a.mid - level) - Math.abs(b.mid - level) || a.s - b.s);
  const when = days.length > 2 ? `${fmtDay(days[0])} – ${fmtDay(days[days.length - 1])}` : days.map(fmtDay).join(' & ');
  if (!G.length) return `No open games ${when} where the players who joined are around DUPR ${level.toFixed(1)} yet. Games fill up during the day, so check again later, or try *games tonight*.`;
  const pick = G.slice(0, 8).sort((a, b) => a.s - b.s);
  return `🎯 *${G.length} game${G.length > 1 ? 's' : ''} around DUPR ${level.toFixed(1)}* · ${when}\n_(judged by the middle DUPR of the players who joined)_\n\n` +
    pick.map((g) => `${gameLine(g, days)}\n📍 ${g.v.slice(0, 40)} · ${feeTxt(g)} · ${g.j}/${g.cap} · DUPR ~${g.mid.toFixed(2)}\nreclub.co/m/${g.c}`).join('\n\n');
}

// "dupr Ali Tan": a player's ratings
export function answerPlayer(name, D) {
  const n = name.toLowerCase().trim(); if (n.length < 2) return 'Type *dupr* and a name, e.g. *dupr Ali Tan*.';
  const L = (D.players || []).filter((p) => (p[0] || '').toLowerCase().includes(n) || (p[1] || '').toLowerCase().includes(n.replace(/\s+/g, '')))
    .sort((a, b) => ((b[0] || '').toLowerCase() === n) - ((a[0] || '').toLowerCase() === n) || (b[2] ?? -1) - (a[2] ?? -1)).slice(0, 6);
  if (!L.length) return `No player called "${name}" in JB games over the last 30 days. Ratings come from DUPR accounts linked on Reclub.`;
  return '📊 *DUPR ratings*\n\n' + L.map((p) => `• *${p[0]}*: doubles ${p[2] != null ? p[2].toFixed(3) : 'NR'}${p[4] != null ? ` (reliability ${Math.round(p[4])}%)` : ''} · singles ${p[3] != null ? p[3].toFixed(3) : 'NR'}\n  reclub.co/players/@${encodeURIComponent(p[1])}`).join('\n') +
    `\n\nNR = not rated. Full list: ${SITE}/#players`;
}

// "where is Pickle Friends"
export function answerVenue(q, D, now = Date.now()) {
  const V = venuesOf(D);
  const place = matchPlace(q, [...new Set([...V.map((v) => v.n), ...(D.meets || []).map((m) => m.v)])]);
  if (!place) return "I only know the pickleball venues around JB 😅 Try *where is Pickle Friends*, *where is ATP Club* or *info DPZ*.";
  const name = [...place][0];
  const v = V.find((x) => x.n === name) || venueFor(D, name);
  const m = (D.meets || []).find((x) => x.v === name || (v && venueFor(D, x.v) === v));
  const lat = v?.lat ?? m?.la, lng = v?.lng ?? m?.lo, addr = v?.addr || m?.ad;
  const upcoming = (D.meets || []).filter((x) => x.s > now / 1000 && x.s < now / 1000 + 7 * 86400 && (x.v === name || (v && venueFor(D, x.v) === v))).length;
  const am = v ? [v.in && v.out ? 'Indoor + outdoor' : v.in ? 'Indoor' : v.out ? 'Outdoor' : '', v.air ? 'Air-con' : '', ...(v.am || [])].filter(Boolean) : [];
  return `📍 *${v ? v.n : name}*${v?.area ? ` (${v.area})` : ''}\n` + (addr ? `${addr}\n` : '') + (lat ? `Map: https://maps.google.com/?q=${lat},${lng}\n` : '') +
    (v ? `\n${v.c || v.courts || '?'} courts${v.pmin ? ` · RM${v.pmin}${v.pmax && v.pmax !== v.pmin ? '–' + v.pmax : ''}/h` : ''}\n` : '') + (am.length ? `${am.join(' · ')}\n` : '') +
    (v?.book ? `Book: ${v.book.replace(/^https?:\/\//, '')}\n` : '') + (upcoming ? `\n${upcoming} game${upcoming > 1 ? 's' : ''} here this week. Reply *games at ${(v ? v.n : name).split(/[@(-]/)[0].trim()}* to see them.` : '');
}

// "tournaments", "tournaments in Melaka next month"
const REGION_WORDS = [['jb', /\b(jb|johor bahru)\b/], ['johor', /\bjohor\b/], ['ml', /\b(melaka|malacca)\b/], ['kl', /\b(kl|kuala lumpur|selangor|klang valley)\b/], ['pg', /\b(penang|pulau pinang)\b/],
  ['bp', /\bbatu pahat\b/], ['pr', /\b(perak|ipoh)\b/], ['ns', /\b(negeri sembilan|seremban)\b/], ['ph', /\b(pahang|kuantan)\b/], ['tr', /\bterengganu\b/], ['kg', /\bkluang\b/]];
const REGION_NAME = { jb: 'Johor Bahru', johor: 'Johor', ml: 'Melaka', kl: 'KL & Selangor', pg: 'Penang', bp: 'Batu Pahat', pr: 'Perak', ns: 'Negeri Sembilan', ph: 'Pahang', tr: 'Terengganu', kg: 'Kluang' };
export function catLine(D, id) {  // SportsSync categories: which still have entries left
  const L = (D.tcats || {})[id]; if (!L || !L.length) return '';
  const known = L.filter((c) => c[1] != null && c[2]); if (known.length < L.length) return `\n📋 ${L.length} categories`;
  const open = known.filter((c) => c[1] < c[2]);
  return !open.length ? '\n⛔ All categories full' : open.length === L.length ? `\n🟢 All ${L.length} categories open` : `\n🟢 Spots left: ${open.map((c) => `${c[0]} (${c[2] - c[1]})`).join(', ')}`;
}
export function answerEvents(q, D, now = Date.now()) {
  const today = dayKey(now), rg = (REGION_WORDS.find(([, re]) => re.test(q.text)) || [])[0] || (/\b(all|malaysia|anywhere|everywhere)\b/.test(q.text) ? null : 'jb');  // JB unless another place is named
  const inRg = (r) => !rg || (rg === 'johor' ? ['jb', 'jo', 'bp', 'kg'].includes(r) : r === rg);
  const nextMonth = /\bnext month\b/.test(q.text), thisMonth = /\bthis month\b/.test(q.text);
  const mk = (k) => k.slice(0, 7), cur = today.slice(0, 7), nxt = addDays(cur + '-28', 5).slice(0, 7);
  const T = (D.tourn || []).map(([id, n, a, b, v, r, pz]) => ({ id, n, a, b, v, r, pz })).filter((t) => t.b >= today && inRg(t.r) && (!nextMonth || mk(t.a) === nxt) && (!thisMonth || mk(t.a) === cur));
  const C = (D.comps || []).filter((c) => (c.e || c.s) > now / 1000 && inRg(c.rg) && (!nextMonth || mk(dayKey(c.s * 1000)) === nxt) && (!thisMonth || mk(dayKey(c.s * 1000)) === cur));
  const when = nextMonth ? ' next month' : thisMonth ? ' this month' : '';
  if (!T.length && !C.length) return `No upcoming tournaments${rg ? ' in ' + REGION_NAME[rg] : ''}${when} found.${rg ? ' Try *tournaments in Malaysia* for everywhere.' : ''} All events: ${SITE}/#events`;
  return `🏆 *Tournaments${rg ? ' · ' + REGION_NAME[rg] : ''}${when}*\n\n` + T.slice(0, 7).map((t) => `*${fmtDay(t.a)}${t.b !== t.a ? ' – ' + fmtDay(t.b) : ''}* ${t.n.slice(0, 60)}\n📍 ${t.v.split(' · ')[0].slice(0, 55)}${t.pz ? ' · ' + t.pz + ' prizes' : ''}${catLine(D, t.id)}\nsportssync.asia/tournament/${t.id}`).join('\n\n') +
    (C.length ? `\n\n🎾 *Reclub comps*\n` + C.slice(0, 4).map((c) => `• ${fmtDay(dayKey(c.s * 1000))}: ${c.n.slice(0, 55)} (${c.v.slice(0, 30)})\n  reclub.co/c/${c.id}`).join('\n') : '') +
    (rg ? `\n\nOther places: *tournaments in KL*, *tournaments in Melaka* or *tournaments in Malaysia*.` : '') + `\nMore: ${SITE}/#events`;
}

// a shared location: nearest games soon and nearest free courts
export function answerNear(lat, lng, D, now = Date.now()) {
  const nowS = now / 1000, today = dayKey(now), V = venuesOf(D);
  const where = (m) => m.la != null ? [m.la, m.lo] : (() => { const v = venueFor(D, m.v); return v ? [v.lat, v.lng] : null; })();
  let G = (D.meets || []).filter((m) => m.s + 600 > nowS && m.s < nowS + 12 * 3600).map((m) => { const w = where(m); const j = playersOf(m).filter((p) => p.st === 1).length; return { ...m, j, d: w ? km(lat, lng, w[0], w[1]) : null }; })
    .filter((g) => g.d != null && g.j < g.cap && levelOf(g) !== 'train');
  G.sort((a, b) => a.d - b.d); G = G.slice(0, 6).sort((a, b) => a.s - b.s);
  const m = myt(now); let from = Math.ceil((m.getUTCHours() * 60 + m.getUTCMinutes()) / 30) * 30, day = today;
  if (from > 22 * 60) { day = addDays(today, 1); from = 20 * 60; } else if (from < 8 * 60) from = 8 * 60;
  const C = V.filter((v) => v.d && v.lat).map((v) => ({ v, d: km(lat, lng, v.lat, v.lng), n: freeAt(v, day, from, from + 120) })).filter((x) => x.n != null && x.n > 0).sort((a, b) => a.d - b.d).slice(0, 4);
  return (G.length ? `🏓 *Games near you in the next 12 hours*\n\n` + G.map((g) => `*${fmtMin(minOf(g.s))}* ${g.n.replace(/\s+/g, ' ').trim().slice(0, 55)}\n📍 ${g.v.slice(0, 34)} · ${g.d.toFixed(1)} km · ${feeTxt(g)} · ${g.j}/${g.cap}\nreclub.co/m/${g.c}`).join('\n\n')
    : '🏓 No open games near you in the next 12 hours.') +
    (C.length ? `\n\n🎾 *Courts available ${day === today ? 'today' : fmtDay(day)} ${fmtMin(from)}–${fmtMin(from + 120)}*\n` + C.map((x) => `• ${x.v.n}: ${x.n} available · ${x.d.toFixed(1)} km\n  ${(x.v.book || '').replace(/^https?:\/\//, '')}`).join('\n') : '');
}

// Follow-ups ("how about 6pm to 11pm", "what about saturday") carry on from the person's previous question for 30 minutes.
export function withContext(q, ctx, now = Date.now()) {
  if (!ctx || now - ctx.at > 30 * 60e3 || q.kind === 'help') return q;
  if (ctx.un && !q.un) q = { ...q, un: ctx.un };
  const days = ctx.days && ctx.days.every((d) => d >= dayKey(now)) ? ctx.days : null;
  const modifies = q.days || q.from != null || q.level || q.nc || q.hr || q.cheap || q.placeHit;
  if (!q.hasKind && !modifies) return q;   // "ok", "thanks": not a follow-up
  // Naming a club or venue starts a new subject: no day or time carries over, so their whole week is searched
  // ("how about Kitchen Nightmares?" after "games tonight").
  // "at DPZ", "in Permas" narrow the previous question; "how about Kitchen Nightmares?" switches to a new subject
  const narrowing = /\b(at|in|@|near|di|kat)\s+\S/.test(q.text) || q.kind === 'courts' || (ctx.kind === 'courts' && !q.hasKind);
  const newPlace = q.placeHit && !q.days && q.from == null && !narrowing;
  if (!q.hasKind) {
    q = { ...q, kind: ctx.kind, followUp: true };
    if (q.level == null) q.level = ctx.level;
    if (!q.nc) q.need = ctx.need;
    if (!q.hr && !q.range) q.hours = ctx.hours;
    if (!q.placeHit && ctx.words && ctx.words.length) { q.words = ctx.words; q.placeHit = true; q.placeKept = true; }   // the club or venue carries over
  }
  if (newPlace) return q;
  // same topic, no new time: keep the previous time, except for games when the day changes (a new day means all of it)
  if (q.kind === ctx.kind && q.from == null && ctx.from != null && !(q.kind === 'games' && q.days)) { q.from = ctx.from; q.to = ctx.to; q.night = ctx.night; q.range = ctx.range; q.inherited = true; if (!q.hr) q.hours = ctx.hours; }
  if (!q.days && days) q.days = days;   // the day carries over unless a new one is named
  return q;
}
export const contextOf = (q, now = Date.now()) => q.kind === 'opinion' ? { kind: 'opinion', words: q.placeHit ? q.words : [], at: now } : q.kind === 'compare' ? { kind: 'games', compare: q.compare, words: [], at: now } : q.kind === 'mine' ? (q.un ? { kind: 'games', un: q.un, at: now } : null) : ['games', 'courts'].includes(q.kind)
  ? { un: q.un, kind: q.kind, days: q.days, from: q.from, to: q.to, night: q.night, range: q.range, hours: q.hours, need: q.need, level: q.level, words: q.placeHit ? q.words : [], at: now } : null;

export async function answer(text, D, now = Date.now(), ctx = null) {
  { const pt = new Set(); for (const n of [...(D.meets || []).flatMap((m) => [m.v, m.cl]), ...venuesOf(D).map((v) => v.n)]) for (const w of String(n || '').toLowerCase().match(/[a-z]{4,}/g) || []) pt.add(w);
    text = fixTypos(text, pt); }
  ctx = ctx && now - ctx.at < 30 * 60e3 ? ctx : null;
  const p0 = parse(text, now);
  p0.placeHit = !!matchPlace(p0, [...new Set([...(D.meets || []).flatMap((m) => [m.v, m.cl]), ...venuesOf(D).flatMap((v) => [v.n, v.area || ''])])]);
  const talk = /^\s*(hi|hello|hey|help|menu|start|halo|hai|\?)\W*\s*$/i.test(text) ? null : smallTalk(text, now);
  const signal = (ctx && ctx.compare && /\b(which|better|compare|vs)\b/.test(normalise(text).toLowerCase())) || p0.hasKind || p0.days || p0.from != null || p0.level || p0.nc || p0.hr || p0.cheap || p0.placeHit || /reclub\.co\//.test(text) || /^\s*[a-z0-9]{6}\s*$/i.test(text);
  // chit-chat wins unless the message also asks about games or courts ("thanks, any games tomorrow?")
  const explicit = /\b(games?|courts?|slots?|tournaments?|playing|join|book|booking|sessions?)\b|reclub\.co\//.test(normalise(text).toLowerCase());
  if (talk && (!signal || (talk.strong && !explicit))) return { q: { ...p0, kind: 'chat' }, reply: talk.reply, menu: talk.menu, chat: true };
  // general pickleball questions ("can I volley in the kitchen?", "how does DUPR work?") go to the AI brain when it's on
  const general = /\b(can i|can we|how (do|to|does|is)|what is|what's|whats|why|rules?|explain|meaning|tips?|technique|paddles?|serve|serving|scoring|score|volley|dink(ing)?|faults?|beginner tips|improve)\b/.test(normalise(text).toLowerCase()) && !explicit && !p0.days && p0.from == null && !/reclub\.co\//.test(text) && !/\b(good|worth|better|compare|vs)\b/.test(normalise(text).toLowerCase());
  if (general) { const ai = await askAI(text, D, now); if (ai) return { q: { ...p0, kind: 'ai' }, reply: ai }; const f = faq(text); if (f) return { q: { ...p0, kind: 'faq' }, reply: f }; if (!p0.placeHit) return { q: { ...p0, kind: 'unknown' }, reply: UNSURE() }; }
  if (!signal && !(ctx && now - ctx.at < 30 * 60e3 && p0.words.length === 0) && p0.kind !== 'help') { const ai = (await askAI(text, D, now)) || faq(text); return { q: { ...p0, kind: ai ? 'ai' : 'unknown' }, reply: ai || UNSURE() }; }
  const q = withContext(p0, ctx, now);
  if (q.kind === 'help' && /[\u4e00-\u9fff]/.test(text) && !/帮助|菜单|功能/.test(text) && text.trim().length > 1) {  // Chinese we couldn't read: let Gemini answer in Chinese
    const ai = await askAI(text, D, now); if (ai) return { q: { ...q, kind: 'ai' }, reply: ai };
    return { q, reply: '不好意思，这句我没看懂 😅 你可以这样问：\n• *今晚有什么球局*\n• *明天晚上8点 场地*\n• *DPZ 谁在打*\n• *下雨吗*\n或输入 *menu* 看按钮。' };
  }
  if (q.kind === 'help') return { q, reply: HELP, menu: true };
  const t = q.text;
  if (/\bexamples?\b/.test(t)) return { q: { ...q, kind: 'help' }, reply: HELP };
  // a pasted Reclub game link: who's playing, level and spots
  const link = String(text).match(/reclub\.co\/m\/([A-Za-z0-9]{6})/);
  if (link) return { q: { ...q, kind: 'who' }, reply: answerWho(q, D, now, link[1].toUpperCase()) };
  const clink = String(text).match(/reclub\.co\/c\/([0-9a-f-]{36})/i);
  if (clink) { const c = (D.comps || []).find((x) => x.id === clink[1]);
    return { q: { ...q, kind: 'events' }, reply: c ? `🏆 *${c.n}*\n${fmtDay(dayKey(c.s * 1000))}, ${fmtMin(minOf(c.s))} · ${c.v}\n${c.f ? (c.cu && c.cu !== 'MYR' ? c.cu + ' ' : 'RM') + c.f + (c.ps && c.ps[1] > 1 ? ' per team' : '') : 'Free entry'}${c.prize ? ' · prizes ' + c.prize : ''}${c.max ? ' · max ' + c.max + ' teams' : ''}\nreclub.co/c/${c.id}` : (await addComp(clink[1])) ? `Thanks for the link! 🙌 I'll check it on Reclub. If it's a public pickleball competition in Malaysia it'll be in the Events list (and in my answers) within about 15 minutes.\n\nreclub.co/c/${clink[1]}` : `I couldn't save that link just now 🙈 You can open it on Reclub: reclub.co/c/${clink[1]}` }; }
  const lv = t.match(/\b(?:dupr|level|rating|lvl)\s*(?:is|of|=)?\s*([1-7](?:\.\d{1,3})?)\b|\b([1-7]\.\d{1,3})\s*(?:dupr|level)\b/);
  const pn = t.match(/^\s*(?:dupr|rating)\s+(?:of\s+|for\s+)?([^\d].{1,40})$/);
  const mine = t.match(/\bmy games?\b(?:\s+(?:for|of|is)?\s*@?([a-z0-9_.\-]{2,40}))?|\b(?:i am|im|i'm|my reclub is)\s+@([a-z0-9_.\-]{2,40})/);
  if (mine) { const un = (mine[1] || mine[2] || q.un || '').trim(); return { q: { ...q, kind: 'mine', un }, reply: answerMine(un, D, now) }; }
  if (/\bwatch(ing)?\b|\bunwatch\b|notify me|tell me when/.test(t)) return { q: { ...q, kind: 'watch' }, reply: null };
  if (/\b(weekly|summary|recap|highlights|ringkasan|this week'?s? (summary|highlights|recap))\b|本周|这周总结/.test(t) || /本周|这周总结/.test(text)) return { q: { ...q, kind: 'weekly' }, reply: answerWeekly(D, now) };
  if (/\b(rain|raining|hujan|weather|cuaca|storm|ribut|wet)\b|下雨|天气/.test(t) || /下雨|天气/.test(text)) return { q: { ...q, kind: 'weather' }, reply: answerWeather(q, D, now) };
  const named = clubsIn(q, D, now);
  const compareWords = /\b(compare|comparison|vs|versus|better|difference|differ|banding|mana satu)\b|比较|哪个好/.test(t) || /比较|哪个/.test(text) || (/\bor\b/.test(t) && !explicit);
  const justNames = named.length >= 2 && !explicit && !q.days && q.from == null && !/\b(who|where|courts?|tournaments?|weather|rain)\b/.test(t);  // "Tonton and KN" on its own = compare them
  if ((compareWords || justNames) && (named.length >= 2 || (ctx && ctx.compare && ctx.compare.length >= 2 && named.length === 0))) {
    const list = named.length >= 2 ? named : ctx.compare, reply = await answerCompare(list, D, now);
    if (reply) return { q: { ...q, kind: 'compare', compare: list }, reply };
  }
  const followOpinion = ctx && ctx.kind === 'opinion' && q.placeHit && !explicit && !/\b(who|courts?|where|tournaments?)\b/.test(t) && (/^\s*(how about|what about|and|then|hows|how's|how is)\b/.test(t) || q.words.length <= 3);
  if (followOpinion || /\b(good|worth|recommend|recommended|should i|any good|nice to|fun|how is|hows|how's|review|reviews|rating of|bagus|best|which game|what game|suggest)\b/.test(t) && !/\b(dupr|level)\s*[1-7]/.test(t) || /好不好|推荐|好玩/.test(text)) return { q: { ...q, kind: 'opinion' }, reply: await answerOpinion(q, D, now) };
  if (/\b(who|whos|who's|siapa)\b|\bplayers? (in|at|for|joined)\b/.test(t)) return { q: { ...q, kind: 'who' }, reply: answerWho(q, D, now) };
  if (lv && !pn) return { q: { ...q, kind: 'level' }, reply: answerLevel(q, D, now, +(lv[1] || lv[2])) };
  if (pn) return { q: { ...q, kind: 'player' }, reply: answerPlayer(pn[1], D) };
  if (/\b(where is|wheres|where's|address|info|directions?|location of|how to go)\b/.test(t)) return { q: { ...q, kind: 'venue' }, reply: answerVenue(q, D, now) };
  if (/\b(tournaments?|tourney|competitions?|comps?|events?|kejohanan)\b/.test(t) && !/\bgames?\b/.test(t)) return { q: { ...q, kind: 'events' }, reply: answerEvents(q, D, now) };
  if (/\bnear me\b|\bnearby\b|\bnear\b/.test(t) && q.kind !== 'courts') return { q: { ...q, kind: 'near' }, reply: null, askLocation: true };
  if (/\b(privacy|delete my data|my data|unsubscribe|stop)\b/.test(q.text)) return { q: { ...q, kind: 'privacy' }, reply: `🔒 We don't store your number or your messages; we only use them to reply. Details and how to remove anything: ${SITE}/privacy.html\n\nTo stop, just stop messaging (or block this number).` };
  const upd = D.updated?.meets ? Math.round((now / 1000 - D.updated.meets) / 60) : null;
  const stale = upd != null && upd > 60 ? `\n\n⚠️ Data last updated ${upd >= 120 ? Math.round(upd / 60) + ' hours' : upd + ' min'} ago.` : '';
  return { q, reply: (q.kind === 'courts' ? answerCourts(q, D, now) : answerGames(q, D, now)) + stale };
}

/* ---------- weekly summary: "this week's summary", "weekly" ---------- */
export function answerWeekly(D, now = Date.now()) {
  const t0 = now / 1000, G = (D.meets || []).filter((m) => m.s > t0 && m.s < t0 + 7 * 86400 && levelOf(m) !== 'train').map((m) => ({ m, j: joinedOf(m) }));
  if (!G.length) return "Quiet week so far 🤔 No games listed yet. Check back later!";
  const short = (n) => n.split(/[@|(]/)[0].replace(/\s+x\s+.*$/i, '').trim();
  const C = {}; for (const { m, j } of G) if (m.cl) { const c = C[short(m.cl)] || (C[short(m.cl)] = { n: short(m.cl), g: 0, j: 0 }); c.g++; c.j += j; }
  const clubs = Object.values(C).sort((a, b) => b.j - a.j).slice(0, 3), busy = [...G].sort((a, b) => b.j - a.j).slice(0, 3);
  const joined = G.reduce((a, x) => a + x.j, 0), open = G.reduce((a, x) => a + Math.max(0, x.m.cap - x.j), 0);
  return pick(["Here's your week in JB pickleball 🏓", "This week at a glance 👀", "Big week coming up! 🔥"]) +
    `\n\n*${G.length} games* · ${joined} players already in · ${open} spots open\n\n🔥 *Busiest*\n` +
    busy.map(({ m, j }) => `• ${fmtDay(dayKey(m.s * 1000)).slice(0, 3)} ${fmtMin(minOf(m.s))} ${short(m.cl || m.v)} (${j}/${m.cap})\n  reclub.co/m/${m.c}`).join('\n') +
    `\n\n👑 *Most active clubs*\n` + clubs.map((c, i) => `${['🥇', '🥈', '🥉'][i]} ${c.n}: ${c.g} game${c.g > 1 ? 's' : ''}, ${c.j} players`).join('\n') +
    `\n\nFull summary + shareable picture: ${SITE}/weekly.html`;
}

/* ---------- AI backup brain (optional, free tier of Google Gemini) ---------- */
// Only used when the rules above don't understand a message, and only if the GEMINI_API_KEY secret is set.
// Gemini gets the message text and a short summary of public game data. Never the sender's number, name or history.
const AI_SYSTEM = `You are "Pickle Kaki", a friendly WhatsApp bot for pickleball players in Johor Bahru, Malaysia.
Reply like a lively local friend: warm, short (max ~8 lines), a few emojis, WhatsApp formatting (*bold*, _italic_), no markdown headings or tables.
Reply in the language the person used (English, Malay, Chinese or a mix); if they wrote in Chinese, answer in Simplified Chinese.
Use ONLY the DATA below for facts about games, clubs, courts, prices, tournaments and weather. Never invent games, clubs, times, prices or links. When you mention a game, include its link as reclub.co/m/CODE.
Never judge how popular a club is from how full its upcoming games are (they are still filling up); only say games are filling fast or full.
Give a real opinion with a reason when asked (e.g. busiest, friendliest level, cheapest), but be fair to clubs; never say a club is bad.
General pickleball questions (rules, scoring, DUPR, kitchen, paddles, tips) you may answer from general knowledge, briefly.
For anything unrelated to pickleball, reply in one friendly line and steer back to pickleball.
You can't book, pay, or contact clubs. For courts, people book on the venue's link. Money is always RM.
If the data doesn't answer it, say so honestly and suggest: *games tonight*, *courts 8pm tomorrow*, *compare X and Y*, or *menu*.`;
export function aiDigest(D, now = Date.now()) {
  const t0 = now / 1000, up = (D.meets || []).filter((m) => m.s + 600 > t0 && m.s < t0 + 3 * 86400).sort((a, b) => a.s - b.s);
  const g = up.slice(0, 70).map((m) => { const ps = playersOf(m), j = ps.filter((p) => p.st === 1).length, ds = ps.map((p) => p.d).filter((d) => d != null);
    return `${fmtDay(dayKey(m.s * 1000)).slice(0, 10)} ${fmtMin(minOf(m.s))} | ${m.n.replace(/\s+/g, ' ').trim().slice(0, 55)} | ${m.v} | club ${m.cl || '-'} | ${feeTxt(m)} | ${j}/${m.cap} | avg DUPR ${ds.length ? (ds.reduce((a, b) => a + b, 0) / ds.length).toFixed(2) : '-'} | reclub.co/m/${m.c}`; });
  const v = venuesOf(D).slice(0, 30).map((x) => `${x.n} (${x.area || ''}) ${x.in && x.out ? 'indoor+outdoor' : x.out ? 'outdoor' : 'indoor'}${x.pmin ? ` RM${x.pmin}${x.pmax && x.pmax !== x.pmin ? '-' + x.pmax : ''}/h` : ''}`);
  const c = (D.comps || []).filter((x) => ['jb', 'jo', 'bp', 'kg'].includes(x.rg) && x.s > t0).slice(0, 8).map((x) => `${fmtDay(dayKey(x.s * 1000))} | ${x.n.slice(0, 60)} | ${x.v} | ${x.f ? 'RM' + x.f : 'free'} | reclub.co/c/${x.id}`);
  const w = D.weather && D.weather.towns && D.weather.towns['Johor Bahru'], wd = w && w.d[dayKey(now)];
  return `Now: ${fmtDay(dayKey(now))} ${fmtMin(Math.floor(((now / 1000 + 8 * 3600) % 86400) / 60))} (Malaysia time)\n\nGAMES next 3 days (date time | title | venue | club | fee | joined/cap | avg DUPR | link):\n${g.join('\n') || 'none'}\n\nVENUES:\n${v.join('\n')}\n\nJOHOR TOURNAMENTS:\n${c.join('\n') || 'none'}\n\nWEATHER JB today (morning/afternoon/night): ${wd ? wd.map((x) => x[0]).join(' / ') : 'unknown'}`;
}
// Built-in answers for common rules questions, used when Gemini is off or busy
export function faq(text) {
  const t = normalise(text).toLowerCase();
  if (/kitchen|nvz|non.?volley/.test(t) && /volley|step|enter|stand|in the|inside|rule/.test(t)) return "Good question! 🏓 *No volleying in the kitchen* (the 7-foot zone by the net). If you hit the ball in the air, neither foot can touch the kitchen, and your momentum can't carry you in after the shot either.\n\nBut you *can* step in any time to play a ball that has bounced 👍 Then step back out before you volley.";
  if (/\bdupr\b/.test(t) && /how|what|work|mean|calculat|improve|get|naik/.test(t)) return "DUPR is pickleball's rating, from 2.0 (new) to 8.0 (pro) 📈 It's worked out from your match results: who you played, and by how much you won or lost. Beating stronger players lifts it most.\n\nRough JB guide: *below 2.5* newer, *2.5–3.2* intermediate, *3.2+* competitive. Many Reclub games now record scores to DUPR, so just keep playing! 😄";
  if (/scor/.test(t)) return "Doubles scoring in a nutshell 🧮\n• Call 3 numbers: *your score, their score, server 1 or 2* (game starts at 0-0-2)\n• Only the serving team scores\n• Games to *11, win by 2*\n\nLots of social games in JB use rally scoring instead (every rally scores); just ask the host 😉";
  if (/serv/.test(t) && /how|rule|can|legal|underhand/.test(t)) return "Serving basics 🎾\n• *Underhand*, contact below your waist\n• Hit diagonally cross-court, past the kitchen line\n• One foot behind the baseline\n• Drop serve (let it bounce first) is legal too\n\nAnd remember the *two-bounce rule*: the return and the 3rd shot must both bounce before anyone volleys.";
  if (/improve|get better|better at|level up|naik level|tips|how to win|practi[cs]e|drills?\b|tingkatkan|进步|提高/.test(t) || /进步|提高/.test(text)) return "Love that you want to level up! 💪 What works for most players in JB:\n\n1️⃣ *Master the dink and the third-shot drop*: soft game wins more points than power at 2.5–3.5\n2️⃣ *Get to the kitchen line* after the return, and stay there together with your partner\n3️⃣ *Keep the ball low and in*: fewer unforced errors beats fancy shots\n4️⃣ *Drill 15 minutes before games*: dinks cross-court, drops, resets\n5️⃣ *Play people slightly better than you*: try games where the average DUPR is ~0.3 above yours\n6️⃣ *A lesson or clinic* now and then fixes habits fast\n\nWant games to practise in? Try *training sessions this week* or *games at my level dupr 3.0* 🏓\n\nNew to the game? Start here: " + SITE + "/start.html";
  if (/dink/.test(t)) return "Dinking = soft shots that land in the opponent's kitchen 🥒 Tips: bend your knees, paddle out in front, lift gently from the shoulder (no wrist flick), and aim low over the net. Patience wins dink rallies! 😄";
  if (/paddle/.test(t)) return "For starting out, a mid-weight (7.6–8.2 oz) polymer-core paddle with a 16mm core is forgiving and comfy 👌 Many JB players start with something around RM150–400. Try friends' paddles at a social game before buying!";
  return null;
}
let AI_ERR = '';
export async function askAI(text, D, now = Date.now()) {
  const key = env('GEMINI_API_KEY'); if (!key) return null;
  const model = env('GEMINI_MODEL') || 'gemini-flash-lite-latest';   // the fast, free one
  try {
    const ac = new AbortController(), to = setTimeout(() => ac.abort(), 12000);
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: 'POST', signal: ac.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: AI_SYSTEM + '\n\nDATA:\n' + aiDigest(D, now) }] },
        contents: [{ role: 'user', parts: [{ text: String(text).slice(0, 500) }] }],
        generationConfig: { temperature: 0.7, maxOutputTokens: 500 } }) });
    clearTimeout(to);
    if (!r.ok) { AI_ERR = `error ${r.status}: ${(await r.text()).replace(/\s+/g, ' ').slice(0, 160)}`; console.error('gemini', AI_ERR); return null; }
    const j = await r.json(), out = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
    return out ? out.replace(/^#+\s*/gm, '').replace(/\*\*(.+?)\*\*/g, '*$1*').slice(0, 1500) : null;
  } catch (e) { AI_ERR = String(e).slice(0, 120); console.error('gemini', AI_ERR); return null; }
}

/* ---------- "watch" a full game ---------- */
// Stored in wa_watches (supabase/whatsapp-watch.sql) only while the watch is active. The updater (notify.py) checks every
// 15 minutes and messages the person when a spot opens. WhatsApp only allows free replies within 24 hours of the person's
// last message, so a watch ends 24 hours after they last wrote to the bot; every new message extends it.
async function addComp(id) {  // a competition link sent to the bot: saved for the updater to check (Supabase comp_add)
  try { const r = await fetch('https://nfamgmuuijfgynttiydz.supabase.co/rest/v1/rpc/comp_add', { method: 'POST', headers: { apikey: 'sb_publishable_rFXCTqdDYpsEE6GfNDL1Cg_00X_Js8o', 'Content-Type': 'application/json' }, body: JSON.stringify({ link: id, via: 'bot' }) });
    return r.ok && (await r.json()) === 'ok'; } catch (_) { return false; }
}
async function sb(method, path, body) {
  const url = env('SUPABASE_URL'), key = env('SUPABASE_SERVICE_ROLE_KEY'); if (!url || !key) throw new Error('no db');
  const r = await fetch(`${url}/rest/v1/${path}`, { method, headers: { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: 'Bearer ' + key } : {}), 'Content-Type': 'application/json', Prefer: 'return=representation' + (path.startsWith('wa_context?on_conflict') ? ',resolution=merge-duplicates' : '') }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error('db ' + r.status + ' ' + (await r.text()).slice(0, 200));
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
async function touchWatches(who) { try { await sb('PATCH', `wa_watches?who=eq.${encodeURIComponent(who)}`, { last_msg: new Date().toISOString() }); } catch (_) { /* table not set up yet */ } }
export async function watch(who, phoneId, text, D, now = Date.now()) {
  const enc = encodeURIComponent(who);
  try {
    if (/\b(stop|cancel|unwatch|remove)\b/.test(text)) { await sb('DELETE', `wa_watches?who=eq.${enc}`); return 'OK, stopped watching all games.'; }
    const mine = (await sb('GET', `wa_watches?who=eq.${enc}&select=code,label`)) || [];
    const code = ((text.match(/\b([a-z0-9]{6})\b/gi) || []).find((c) => (D.meets || []).some((m) => m.c.toUpperCase() === c.toUpperCase())) || '').toUpperCase();
    if (!code) return (mine.length ? `👀 Watching:\n${mine.map((w) => `• ${w.label} (${w.code})`).join('\n')}\n\n` : '') + 'Reply *watch* + the game\'s 6-letter code (the end of its reclub.co/m/ link), e.g. *watch 91HUEC*. *stop watching* cancels all.';
    const m = D.meets.find((x) => x.c.toUpperCase() === code), j = playersOf(m).filter((p) => p.st === 1).length;
    if (m.s < now / 1000) return 'That game has already started.';
    if (j < m.cap) return `Good news: it has ${m.cap - j} spot${m.cap - j > 1 ? 's' : ''} right now. Join: reclub.co/m/${m.c}`;
    if (mine.some((w) => w.code === code)) return 'Already watching that one. I\'ll message you here if a spot opens.';
    if (mine.length >= 5) return 'You can watch up to 5 games at once. Reply *stop watching* to clear them.';
    const label = `${fmtDay(dayKey(m.s * 1000)).slice(0, 3)} ${fmtMin(minOf(m.s))} ${m.n.replace(/\s+/g, ' ').trim().slice(0, 40)}`;
    await sb('POST', 'wa_watches', { who, phone_id: phoneId, code, label, last_msg: new Date(now).toISOString() });
    return `👀 Watching *${label}* (${j}/${m.cap}).\nI'll message you here as soon as a spot opens.\n\nWhatsApp only lets me message you within 24 hours of your last message, so the watch ends 24 hours after you last write to me (send anything to keep it going). *stop watching* cancels.`;
  } catch (e) { console.error(e); return `Watching games isn't switched on yet. Meanwhile, the website can alert you: ${SITE} (open the game, tap 🔔).`; }
}

/* ---------- short memory for follow-up questions ---------- */
// Kept for 30 minutes in wa_context (supabase/whatsapp-watch.sql), plus in memory as a fallback. Holds only the
// last question's settings (day, time, venue words, courts needed), never the message text.
const MEM = new Map();
async function getCtx(who) {
  try { const r = await sb('GET', `wa_context?who=eq.${encodeURIComponent(who)}&select=ctx`); if (r && r[0]) return r[0].ctx; } catch (_) { /* table not set up */ }
  return MEM.get(who) || null;
}
async function setCtx(who, ctx) {
  if (!ctx) return; MEM.set(who, ctx);
  try {
    await sb('POST', 'wa_context?on_conflict=who', [{ who, ctx, at: new Date().toISOString() }]);
    if (Math.random() < 0.05) await sb('DELETE', `wa_context?at=lt.${new Date(Date.now() - 3600e3).toISOString()}`);  // tidy up old ones now and then
  } catch (_) { /* table not set up */ }
}

/* ---------- buttons and lists ---------- */
const row = (id, title, description) => ({ id, title: title.slice(0, 24), ...(description ? { description: description.slice(0, 72) } : {}) });
export function menu() {
  return { type: 'list', body: { text: "🏓 Hi! I'm the *Pickle Kaki* bot. Pick one below, or just type a question, e.g. *beginner games tomorrow* or *who's playing DPZ 8pm*. Type *examples* for more ideas." },
    action: { button: 'Choose', sections: [
      { title: 'Games', rows: [row('q:games tonight', "Tonight's games"), row('q:games tomorrow', "Tomorrow's games"), row('pick:g', 'Games on another day'),
        row('near', 'Games near me', 'Share your location'), row('ask:level', 'Games at my level', 'Matched by DUPR')] },
      { title: 'Courts', rows: [row('q:courts tonight', 'Courts tonight', 'Available 8pm to 10pm'), row('pick:c', 'Courts on another day', 'Tomorrow and the next 6 days')] },
      { title: 'More', rows: [row('q:cheap games tonight', 'Cheapest games tonight', 'Lowest price per hour'), row('ask:mine', 'My games', 'Games you joined this week'), row('q:tournaments', 'Tournaments in JB')] }] } };
}
export function dayPicker(kind, now = Date.now()) {
  const t = dayKey(now), rows = [0, 1, 2, 3, 4, 5, 6].map((i) => { const k = addDays(t, i), d = new Date(k + 'T00:00:00Z');
    const label = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : fmtDay(k); const dm = `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`;
    return row(kind === 'c' ? `q:courts 8pm ${dm}` : `q:games ${dm}`, label, i < 2 ? fmtDay(k) : undefined); });
  return { type: 'list', body: { text: kind === 'c' ? 'Which day? I\'ll show courts available 8pm to 10pm; type another time if you like, e.g. *courts 6pm sat*.' : 'Which day?' },
    action: { button: 'Pick a day', sections: [{ title: 'Next 7 days', rows }] } };
}
const askLocation = () => ({ type: 'location_request_message', body: { text: "📍 Share your location and I'll show the games starting soon and the courts available nearest to you. (I only use it for this answer.)" }, action: { name: 'send_location' } });

/* ---------- WhatsApp plumbing ---------- */
async function hmacOk(raw, sig) {
  const secret = env('WA_APP_SECRET'); if (!secret) return true;   // allowed only until the secret is set
  if (!sig?.startsWith('sha256=')) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)));
  const hex = [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
  const given = sig.slice(7); if (given.length !== hex.length) return false;
  let diff = 0; for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

async function send(to, body, phoneId) { return sendMsg(to, { type: 'text', text: { body: body.slice(0, 4000), preview_url: false } }, phoneId); }
async function sendMsg(to, msg, phoneId) {  // reply from the number that was messaged (test or real); WA_PHONE_ID is the fallback
  const r = await fetch(`https://graph.facebook.com/${env('WA_GRAPH_VERSION') || 'v25.0'}/${phoneId || env('WA_PHONE_ID')}/messages`, {
    method: 'POST', headers: { Authorization: 'Bearer ' + env('WA_TOKEN'), 'Content-Type': 'application/json' },
    // people using a WhatsApp username may arrive with only a business-scoped ID (BSUID) instead of a phone number: those go in 'recipient'
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...(/^\d+$/.test(to) ? { to } : { recipient: to }), ...msg }) });
  if (!r.ok) { const t = (await r.text()).slice(0, 300); console.error('send failed', r.status, t); await note('send-failed-' + r.status + '-' + ((t.match(/"code":\s*(\d+)/) || [])[1] || '')); }
  else await note('sent');
}

// Status notes, readable on stats.html and by the maintainer: whether WhatsApp is reaching the bot and whether replies go out.
// Uses the public website key and the same anonymous counter as the site; contains no phone numbers or message text.
async function note(tag) {
  try {
    await fetch('https://nfamgmuuijfgynttiydz.supabase.co/rest/v1/rpc/track', { method: 'POST',
      headers: { apikey: 'sb_publishable_rFXCTqdDYpsEE6GfNDL1Cg_00X_Js8o', 'Content-Type': 'application/json' },
      body: JSON.stringify({ k: 'tab', t: 'bot:' + tag, v: 'wabot-' + Math.floor(Date.now() / 30e3) }) });
  } catch (_) { /* never block replies */ }
}

async function count(from, kind) {  // anonymous usage count in the stats table: a daily code made from the number, never the number
  try {
    const url = env('SUPABASE_URL'), key = env('SUPABASE_SERVICE_ROLE_KEY'); if (!url || !key) return;
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(from + todayKey() + 'jbpf')));
    const v = 'wa' + [...h.slice(0, 5)].map((b) => b.toString(16).padStart(2, '0')).join('');
    await fetch(url + '/rest/v1/events', { method: 'POST', headers: { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: 'Bearer ' + key } : {}), 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ kind: 'bot', target: kind, visitor: v }) });
  } catch (_) { /* counts must never break replies */ }
}

/* ---------- livelier replies: a fresh opening line each time ---------- */
// Gemini writes one short opener that reacts to the question (it may only use facts already in the answer); the facts
// themselves always come from the rules above. If Gemini is off or slow, a varied built-in opener is used instead.
const LIVEN_KINDS = new Set(['games', 'courts', 'who', 'events', 'weather', 'compare', 'opinion', 'weekly', 'mine', 'near', 'level', 'player', 'venue']);
const OLD_INTROS = ['Plenty happening! 🎉 ', 'Lots to choose from 😄 ', 'Busy day for pickleball! 🏓 ', 'Slim pickings, but here you go: ', 'Only a few, so grab a spot quick ⚡ ',
  'Good news, lots of courts open! ', 'Plenty of choice 👌 ', "Ooh, good matchup! Here's how they stack up 🥊", "Let's compare 👇", "Here's how they compare:",
  "Here's your week in JB pickleball 🏓", 'This week at a glance 👀', 'Big week coming up! 🔥', 'Here are my top picks 🏓', "If I were you, I'd look at these 👀", 'My picks for you 😄'];
function openers(kind, now, name) {
  const h = myt(now).getUTCHours(), dow = myt(now).getUTCDay(), wk = dow === 0 || dow === 6, n = name ? name.split(/\s+/)[0] : '';
  const tod = h < 11 ? ['Morning! ☀️', 'Rise and dink! 🌅', 'Early bird energy, love it 🐦'] : h < 17 ? ['Afternoon! 🏓', 'Planning ahead, nice 👌', 'Ooh, getting ready for later? 😄'] : h < 21 ? ['Evening session vibes 🌙', 'Prime time for pickleball 🔥', "Let's get you on court tonight 💪"] : ['Night owl mode 🦉', 'Late-night planning, respect 😄', 'Already thinking about the next game? 😆'];
  const by = {
    games: ['Here we go 🏓', "Fresh off the courts, here's what's on 👇", 'I had a look around JB for you 👀', 'Good timing, a few nice ones here 😄', 'Your kind of question 😎', ...(wk ? ['Weekend warrior mode activated 💥'] : ['Midweek game? Love the commitment 💪'])],
    courts: ['Let me check the courts for you 🎾', 'Court hunting, my favourite 😄', "Here's what's still free to book 👇", 'Found some for you 🙌'],
    who: ['Let me peek at the line-up 👀', "Here's who's in 👇", 'Ooh, curious about the crowd? 😄'],
    events: ['Tournament mood! 🏆', 'Ready to compete? 🔥', "Here's what's coming up 👇"],
    weather: ['Let me check the sky for you ☁️', 'Weather check! 🌦️'],
    compare: ['Ooh, a showdown 🥊', 'Good question, let me weigh them up ⚖️', 'Fun one! Side by side 👇'],
    opinion: ['Honest take coming up 😄', 'Let me tell you what I see 👀'],
    weekly: ["Here's the week in a nutshell 🥜", 'Big week in JB pickleball 🔥'],
  }[kind] || ['Here you go 🏓', 'Got it 👍', 'On it! 😄'];
  const L = [...by, ...tod]; let o = pick(L);
  if (n && Math.random() < 0.3) o = pick([`Hey ${n}! `, `${n}, `, `Alright ${n}, `]) + o.charAt(0).toLowerCase() + o.slice(1);
  return o;
}
const OUTROS = { games: ['Tip: reply *who* to see who joined, or *watch* a full game 👀', 'Want ones near your level? Send *dupr 3.0* 😉', 'Say *courts 8pm* if you\'d rather book your own court 🎾', 'Bring a friend, it\'s more fun 😄', 'See you on court! 🏓'],
  courts: ['Book fast, prime time goes quick ⚡', 'Need players too? Ask *games tonight* 😄', 'Have fun out there! 🎾'], events: ['Need a partner? Tap 🙋 Find a partner on the website 😉', 'Good luck if you sign up! 🍀'] };
async function aiOpener(question, reply, name) {
  if (!env('GEMINI_API_KEY')) return null;
  try {
    const ac = new AbortController(), to = setTimeout(() => ac.abort(), 3500);
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${env('GEMINI_MODEL') || 'gemini-flash-lite-latest'}:generateContent`, { method: 'POST', signal: ac.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env('GEMINI_API_KEY') },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: `You write ONE short opening line for a friendly JB (Malaysia) pickleball WhatsApp bot's reply. Max 16 words, at most one emoji, lively and human, like a friendly local.
Write in the SAME language as the question: an English question gets an English line (a light 'lah' now and then is fine, but no Malay sentences); Malay gets Malay; Chinese gets Simplified Chinese. React to what they asked or point out ONE thing that stands out in the answer (e.g. something nearly full, a free game, rain). Only use facts that appear in the answer; never invent names, times, numbers or prices.
${name ? `Their name is ${name.split(/\s+/)[0]}; use it only sometimes.` : ''} Don't start with "Hi" or "Hello". Don't repeat the answer's first line. Output only the line, no quotes.` }] },
        contents: [{ role: 'user', parts: [{ text: `Question: ${String(question).slice(0, 200)}\n\nAnswer:\n${String(reply).slice(0, 900)}` }] }], generationConfig: { temperature: 1.0, maxOutputTokens: 60 } }) });
    clearTimeout(to);
    if (!r.ok) return null;
    const j = await r.json(); let o = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim().split('\n')[0].replace(/^["'“]|["'”]$/g, '').replace(/\*\*/g, '*');
    return o && o.length <= 140 ? o : null;
  } catch (_) { return null; }
}
export async function liven(r, question, name, now = Date.now(), useAI = true) {
  if (!r || !r.reply || !r.q || !LIVEN_KINDS.has(r.q.kind) || r.reply.length < 40) return r && r.reply;
  let body = r.reply; for (const o of OLD_INTROS) if (body.startsWith(o)) { body = body.slice(o.length).trimStart(); break; }
  const o = (useAI ? await aiOpener(question, body, name) : null) || openers(r.q.kind, now, name);
  const out = (OUTROS[r.q.kind] && Math.random() < 0.35 && !/\n(Tip|Want|Try|Reply|Say)\b/.test(body.slice(-160))) ? '\n\n' + pick(OUTROS[r.q.kind]) : '';
  return `${o}\n\n${body}${out}`;
}

/* ---------- Telegram: same answers, free, no Meta approval. Secrets: TELEGRAM_TOKEN (from @BotFather), TELEGRAM_SECRET ---------- */
export function tgHtml(t) {  // WhatsApp-style *bold* and _italic_ to Telegram HTML
  return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/(^|[\s(>])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/gm, '$1<b>$2</b>').replace(/(^|[\s(>])_([^_\n]+)_(?=[\s).,!?:;]|$)/gm, '$1<i>$2</i>');
}
const TG_KB = { keyboard: [[{ text: 'Games tonight' }, { text: 'Courts tonight' }], [{ text: 'Games tomorrow' }, { text: 'Courts tomorrow' }],
  [{ text: 'Beginner games' }, { text: 'Tournaments' }], [{ text: 'Weekly summary' }, { text: '🔔 My alerts' }], [{ text: '📍 Games near me', request_location: true }]], resize_keyboard: true, is_persistent: true };
async function tg(method, body) {
  if (!env('TELEGRAM_TOKEN')) return null;
  const r = await fetch(`https://api.telegram.org/bot${env('TELEGRAM_TOKEN')}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) await note('tg-failed-' + r.status);
  return r.ok ? r.json() : null;
}
const tgSend = (chat, text, kb = TG_KB) => tg('sendMessage', { chat_id: chat, text: tgHtml(text).slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: kb });
// Telegram alerts (tg_subs, supabase/telegram.sql); the updater (notify.py) sends them. No 24-hour limit on Telegram.
export async function tgAlerts(chat, text, D, now = Date.now()) {
  const t = normalise(text).toLowerCase().replace(/^\/\w+(@\w+)?\s*/, (m) => m.replace('/', '') + ' ').trim();
  const list = async () => (await sb('GET', `tg_subs?chat=eq.${chat}&select=id,kind,target,label&order=id`)) || [];
  const add = async (kind, target, label) => { const L = await list(); if (L.some((x) => x.kind === kind && x.target === target)) return 'dup'; if (L.length >= 15) return 'max';
    await sb('POST', 'tg_subs', { chat, kind, target, label }); return 'ok'; };
  const ICON = { game: '👀', club: '🆕', remind: '⏰' };
  try {
    if (/^(stop|cancel|clear|remove)( all)? (alerts?|watching|reminders?|notifications?)\b|^stop$|^unwatch\b/.test(t)) { await sb('DELETE', `tg_subs?chat=eq.${chat}`); return 'Done, all your alerts are off 👍 Turn them on again any time.'; }
    if (/^(my )?alerts?\b|^\/?alerts\b|^my (watches|reminders)\b|🔔/.test(t) || /^🔔/.test(text)) {
      const L = await list();
      return (L.length ? `🔔 *Your alerts*\n${L.map((x) => `${ICON[x.kind]} ${x.label}`).join('\n')}\n\n` : "You don't have any alerts yet.\n\n") +
        "Turn on more:\n👀 *watch 91HUEC*: message me when a spot opens in a full game (the 6-letter code from its reclub.co/m/ link)\n🆕 *follow Kitchen Nightmares*: new games from a club\n⏰ *remind me oscarmyn*: 1 hour before every game your Reclub username joins\n\n*stop alerts* turns them all off.";
    }
    const code = (text.match(/reclub\.co\/m\/([A-Za-z0-9]{6})/) || [])[1] || (/\b(watch|notify|alert|tell me)\b/.test(t) ? ((text.match(/\b([A-Za-z0-9]{6})\b/g) || []).find((c) => (D.meets || []).some((m) => m.c.toUpperCase() === c.toUpperCase())) || '') : '');
    if (/\b(watch|notify|alert|tell me)\b/.test(t) && code) {
      const m = D.meets.find((x) => x.c.toUpperCase() === code.toUpperCase()), j = playersOf(m).filter((p) => p.st === 1).length;
      if (m.s < now / 1000) return 'That game has already started 😅';
      if (j < m.cap) return `Good news: it has ${m.cap - j} spot${m.cap - j > 1 ? 's' : ''} right now! Join: reclub.co/m/${m.c}`;
      const label = `${fmtDay(dayKey(m.s * 1000)).slice(0, 3)} ${fmtMin(minOf(m.s))} ${m.n.replace(/\s+/g, ' ').trim().slice(0, 40)}`;
      const r = await add('game', m.c, label);
      return r === 'dup' ? "Already watching that one 👀 I'll tell you the moment a spot opens." : r === 'max' ? 'You have 15 alerts already. Send *stop alerts* to clear them.' : `👀 Watching *${label}* (${j}/${m.cap}). I'll message you here the moment a spot opens!`;
    }
    const fm = t.match(/^(follow|subscribe|alerts? for|new games (from|by)|notify me (about|of)? ?(new games (from|by))?)\s+(.{2,60})$/);
    if (fm) {
      const up = (D.meets || []).filter((m) => m.s > now / 1000), names = [...new Set(up.map((m) => m.cl).filter(Boolean))];
      const hit = matchPlace({ words: words(fm[fm.length - 1]), text: fm[fm.length - 1] }, names), club = hit && [...hit][0];
      if (!club) return "I couldn't find that club in this week's games 🤔 Try the name as it shows on Reclub, e.g. *follow Kitchen Nightmares*.";
      const short = club.split(/[@|(]/)[0].replace(/\s+x\s+.*$/i, '').trim(), r = await add('club', club, short);
      return r === 'dup' ? `You're already following *${short}* 👍` : r === 'max' ? 'You have 15 alerts already. Send *stop alerts* to clear them.' : `🆕 Following *${short}*! I'll message you whenever they post a new game.`;
    }
    const rm = t.match(/^remind(?: me)?(?: for| of)?\s*@?([a-z0-9_.\-]{2,40})?$/);
    if (rm) {
      const un = (rm[1] && rm[1] !== 'me' ? rm[1] : '') ; if (!un) return "Sure! What's your Reclub username? It's the part after reclub.co/players/@ on your profile. Reply like *remind me oscarmyn*.";
      const known = (D.meets || []).some((m) => (m.p || '').toLowerCase().includes('|' + un.toLowerCase()));
      const r = await add('remind', un.toLowerCase(), `Reminders for @${un}`);
      return r === 'dup' ? `Reminders for @${un} are already on ⏰` : r === 'max' ? 'You have 15 alerts already. Send *stop alerts* to clear them.' : `⏰ Done! I'll remind you 1 hour before every game @${un} joins.${known ? '' : "\n\n(I don't see that username in this week's JB games yet, so double-check the spelling.)"}`;
    }
  } catch (e) { console.error(e); return "Alerts aren't switched on yet 🙈 Meanwhile the website can alert you: " + SITE; }
  return null;
}
// "How was it?" ratings: notify.py asks the morning after a game (buttons rv|stars|club); then quick tags (rt|i|club), then done (rd).
export const RTAGS = ['Well organised', 'Beginner friendly', 'Starts on time', 'Good value', 'Fun crowd', 'Competitive'];
const cbClub = (s) => { const b = new TextEncoder().encode(s); return b.length <= 52 ? s : new TextDecoder().decode(b.slice(0, 52)).replace(/\uFFFD+$/, ''); };
const tagKb = (club, on) => ({ inline_keyboard: [...[0, 2, 4].map((i) => [i, i + 1].map((j) => ({ text: (on.includes(RTAGS[j]) ? '✅ ' : '') + RTAGS[j], callback_data: `rt|${j}|${cbClub(club)}` }))), [{ text: 'Done 👍', callback_data: `rd|0|${cbClub(club)}` }]] });
export async function tgRate(q) {
  const chat = q.message?.chat?.id, [kind, n, ...rest] = String(q.data || '').split('|'), part = rest.join('|');
  const ack = (text) => tg('answerCallbackQuery', { callback_query_id: q.id, ...(text ? { text } : {}) });
  if (!chat || !['rv', 'rt', 'rd'].includes(kind)) return ack();
  const subs = (await sb('GET', `tg_subs?chat=eq.${chat}&kind=eq.remind&select=target&limit=1`)) || [];
  const un = subs[0]?.target; if (!un) return ack('Turn on game reminders first: send "remind me" + your Reclub username');
  // the club name may have been cut to fit the button; find the full one
  let club = part;
  const mine = (await sb('GET', `reviews?username=eq.${encodeURIComponent(un.toLowerCase())}&select=club,tags`)) || [];
  const full = mine.find((r) => r.club.startsWith(part)) ;
  if (full) club = full.club;
  else { const D = await getData().catch(() => null); const c = (D?.meets || []).map((x) => x.cl).find((x) => x && x.startsWith(part)); if (c) club = c; }
  if (kind === 'rv') {
    const stars = Math.max(1, Math.min(5, +n || 0));
    const r = await fetch(`${env('SUPABASE_URL')}/rest/v1/rpc/review_add`, { method: 'POST', headers: { apikey: env('SUPABASE_SERVICE_ROLE_KEY'), ...(String(env('SUPABASE_SERVICE_ROLE_KEY')).startsWith('eyJ') ? { Authorization: 'Bearer ' + env('SUPABASE_SERVICE_ROLE_KEY') } : {}), 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_club: club, p_username: un, p_stars: stars, p_tags: [], p_comment: null }) });
    if (!r.ok) { await ack('Sorry, could not save it. Try again later 🙏'); return; }
    await ack('Thanks! ' + '⭐'.repeat(stars));
    await tg('editMessageText', { chat_id: chat, message_id: q.message.message_id, parse_mode: 'HTML',
      text: `${'⭐'.repeat(stars)} for <b>${club.replace(/[<&>]/g, '')}</b>, thanks! 🙌\nAnything stood out? Tap any that fit:`, reply_markup: tagKb(club, []) });
    return;
  }
  const row = mine.find((r) => r.club === club); if (!row) return ack();
  if (kind === 'rt') {
    const t = RTAGS[+n]; if (!t) return ack();
    const tags = row.tags.includes(t) ? row.tags.filter((x) => x !== t) : [...row.tags, t].slice(0, 6);
    await sb('PATCH', `reviews?club=eq.${encodeURIComponent(club)}&username=eq.${encodeURIComponent(un.toLowerCase())}`, { tags, updated_at: new Date().toISOString() });
    await ack();
    await tg('editMessageReplyMarkup', { chat_id: chat, message_id: q.message.message_id, reply_markup: tagKb(club, tags) });
    return;
  }
  await ack('Saved 👍');
  await tg('editMessageText', { chat_id: chat, message_id: q.message.message_id, parse_mode: 'HTML',
    text: `Thanks for rating <b>${club.replace(/[<&>]/g, '')}</b>! 🙌 It shows on the club page within about 15 minutes.\nWant to add a comment? ${SITE}/me.html` });
}
export async function telegram(req) {
  if (req.headers.get('x-telegram-bot-api-secret-token') !== env('TELEGRAM_SECRET') || !env('TELEGRAM_SECRET')) return new Response('no', { status: 401 });
  let u; try { u = await req.json(); } catch { return new Response('ok'); }
  if (u.callback_query) { const w = tgRate(u.callback_query).catch((e) => console.error(e)); const ER0 = globalThis.EdgeRuntime; if (ER0 && ER0.waitUntil) ER0.waitUntil(w); else await w; return new Response('ok'); }
  const m = u.message || u.edited_message; if (!m || !m.chat) return new Response('ok');
  const chat = m.chat.id, who = 'tg:' + chat;
  const work = (async () => {
    try {
      await note('tg-received');
      if (m.location) { await tgSend(chat, answerNear(+m.location.latitude, +m.location.longitude, await getData())); await count(who, 'near'); return; }
      let text = m.text; if (!text) { await tgSend(chat, 'Send me a question like *games tonight* or *courts 8pm tomorrow*, or tap a button below.'); return; }
      if (/^\/(start|help|menu)\b/.test(text)) { await tgSend(chat, "🏓 Hi! I'm the *Pickle Kaki* bot. Ask me anything about pickleball in JB: *games tonight*, *courts 8pm tomorrow*, *who's playing DPZ*, *compare Tonton and KN*, *beginner games Saturday*, *will it rain tonight?* Or tap a button below 👇\n\n🔔 I can also message you when a full game opens up, when a club posts new games, or 1 hour before your games. Tap *🔔 My alerts* to see how."); await count(who, 'help'); return; }
      const al = await tgAlerts(chat, text, await getData()); if (al) { await tgSend(chat, al); await count(who, 'tg-alert'); return; }
      text = text.replace(/^\/\w+(@\w+)?\s*/, '') || text;
      const r = await answer(text, await getData(), Date.now(), await getCtx(who));
      await count(who, r.q.kind); await setCtx(who, contextOf(r.q));
      if (r.q.kind === 'watch') { await tgSend(chat, await tgAlerts(chat, 'alerts', await getData())); return; }
      if (r.askLocation) { await tgSend(chat, 'Tap *📍 Games near me* below to share your location 👇'); return; }
      if (r.menu && !r.chat) { await tgSend(chat, "Here's what I can do 👇 Tap a button or just type your question."); return; }
      await tgSend(chat, await liven(r, text, m.from?.first_name || ''));
    } catch (e) { console.error(e); await note('tg-error'); await tgSend(chat, `Sorry, I couldn't read the latest games just now. Try again in a minute, or see ${SITE}`); }
  })();
  const ER = globalThis.EdgeRuntime; if (ER && ER.waitUntil) ER.waitUntil(work); else await work;
  return new Response('ok');
}

/* ---------- website chat: same answers, called from the site (CORS) ---------- */
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'content-type' };
const WEB_RATE = new Map();
export async function webChat(req) {
  const J = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
  let b; try { b = await req.json(); } catch { return J({ reply: 'Sorry, something went wrong 🙈' }, 400); }
  const sid = String(b.sid || ''); if (!/^[a-z0-9]{8,40}$/.test(sid)) return J({ reply: 'Please reload the page 🙏' }, 400);
  const now = Date.now(), hits = (WEB_RATE.get(sid) || []).filter((t) => now - t < 60e3); hits.push(now); WEB_RATE.set(sid, hits);
  if (WEB_RATE.size > 5000) WEB_RATE.clear();
  if (hits.length > 15) return J({ reply: "Whoa, that's a lot of questions 😅 Give me a few seconds and try again." }, 429);
  const who = 'web:' + sid, D = await getData();
  try {
    await note('web-received');
    if (typeof b.lat === 'number' && typeof b.lng === 'number') { await count(who, 'near'); return J({ reply: answerNear(b.lat, b.lng, D) }); }
    const text = String(b.text || '').slice(0, 300).trim(); if (!text) return J({ reply: 'Ask me anything about pickleball in JB 🏓' });
    const r = await answer(text, D, now, await getCtx(who));
    await count(who, r.q.kind); await setCtx(who, contextOf(r.q));
    if (r.q.kind === 'watch') return J({ reply: "On the website, tap 🔔 on a game (open it first) and I'll alert you when a spot opens. On Telegram you can also send *watch* + the game code to @jbpicklefinder_bot 😉" });
    if (r.askLocation) return J({ reply: 'Tap *📍 Near me* below and allow location, and I\'ll find games close to you.', askLocation: true });
    if (r.menu && !r.chat) return J({ reply: HELP.replace(/\n*Type \*menu\*[^\n]*$/, '') });
    return J({ reply: await liven(r, text, '') });
  } catch (e) { console.error(e); await note('web-error'); return J({ reply: "Sorry, I couldn't read the latest games just now. Try again in a minute 🙏" }); }
}

if (typeof Deno !== 'undefined') Deno.serve(async (req) => {
  const u = new URL(req.url);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method === 'POST' && u.searchParams.has('web')) return webChat(req);
  if (req.method === 'GET' && u.searchParams.has('check')) {  // health check: version and whether Gemini answers (no secrets shown)
    let gemini = 'no key', ms = null;
    if (env('GEMINI_API_KEY')) { const t = Date.now(); const out = await askAI('can i volley in the kitchen? one line', await getData(), Date.now()); ms = Date.now() - t; gemini = out ? 'ok: ' + out.slice(0, 120) : AI_ERR || 'no answer'; }
    const wh = env('TELEGRAM_TOKEN') ? (await tg('getWebhookInfo', {}))?.result : null;
    return new Response(JSON.stringify({ version: VERSION, opener: env('GEMINI_API_KEY') ? await aiOpener('games tonight', '🏓 *3 games with spots* · tonight\n*8pm* Social game 📍 DPZ · RM20 · 22/24 joined', 'Oscar') : null, telegram: env('TELEGRAM_TOKEN') ? (env('TELEGRAM_SECRET') ? 'set up' : 'secret missing') : 'off', tg_hook: wh ? { url: wh.url ? 'set' : 'none', pending: wh.pending_update_count, last_error: wh.last_error_message || null } : null, gemini, ms, model: env('GEMINI_MODEL') || 'gemini-flash-lite-latest' }), { headers: { 'Content-Type': 'application/json' } });
  }
  if (req.method === 'GET' && u.searchParams.get('tgsetup')) {  // one-time: point Telegram at this function (needs TELEGRAM_SECRET)
    if (u.searchParams.get('tgsetup') !== env('TELEGRAM_SECRET') || !env('TELEGRAM_TOKEN')) return new Response('Telegram: secret or token missing or wrong', { status: 403 });
    const fn = u.pathname.split('/').filter(Boolean).pop() || 'swift-task';  // inside Supabase the path is just /<function name>
    const a = await tg('setWebhook', { url: `${(env('SUPABASE_URL') || 'https://nfamgmuuijfgynttiydz.supabase.co').replace(/\/$/, '')}/functions/v1/${fn}`, secret_token: env('TELEGRAM_SECRET'), allowed_updates: ['message', 'edited_message', 'callback_query'], drop_pending_updates: true });
    await tg('setMyName', { name: 'Pickle Kaki' });
    await tg('setMyShortDescription', { short_description: 'Find pickleball games, courts and tournaments. Ask in English, BM or 中文.' });
    const b = await tg('setMyCommands', { commands: [{ command: 'start', description: 'What I can do' }, { command: 'alerts', description: 'Your alerts and how to add them' }, { command: 'menu', description: 'Quick buttons' }] });
    const me = await tg('getMe', {});
    return new Response(a && a.ok ? `Telegram bot @${me?.result?.username} is connected ✅ Open t.me/${me?.result?.username} and say hi.` : 'Telegram setWebhook failed', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  if (req.method === 'GET') {  // Meta checks the webhook address once when you save it
    const ok = u.searchParams.get('hub.mode') === 'subscribe' && u.searchParams.get('hub.verify_token') === env('WA_VERIFY_TOKEN') && env('WA_VERIFY_TOKEN');
    return new Response(ok ? u.searchParams.get('hub.challenge') : 'Pickle Kaki bot', { status: ok ? 200 : 403 });
  }
  if (req.method !== 'POST') return new Response('', { status: 405 });
  if (req.headers.has('x-telegram-bot-api-secret-token')) return telegram(req);
  const raw = await req.text();
  await note('received');
  if (!(await hmacOk(raw, req.headers.get('x-hub-signature-256')))) { await note('bad-signature'); return new Response('bad signature', { status: 401 }); }
  let body; try { body = JSON.parse(raw); } catch { return new Response('ok'); }
  const msgs = (body.entry || []).flatMap((e) => (e.changes || []).flatMap((c) => (c.value?.messages || []).map((m) => {
    const contact = (c.value?.contacts || []).find((x) => x.wa_id === m.from || x.user_id === m.from_user_id) || (c.value?.contacts || [])[0] || {};
    // reply to a phone number whenever WhatsApp gives us one (some users with a username still share it); otherwise to their BSUID
    const who = /^\d+$/.test(m.from || '') ? m.from : /^\d+$/.test(contact.wa_id || '') ? contact.wa_id : (m.from_user_id || contact.user_id || m.from);
    return { ...m, _phone: c.value?.metadata?.phone_number_id, _who: who, _name: contact.profile?.name || '' };
  })));
  if (!msgs.length) await note('no-message-in-webhook');
  // Reply in the background and tell Meta "ok" straight away, so a slow answer (Gemini) never makes Meta resend the message
  const work = (async () => { for (const m of msgs) {
    if (!m._who) continue;
    const id = m.type === 'interactive' ? (m.interactive?.button_reply?.id || m.interactive?.list_reply?.id || '') : '';
    let text = m.type === 'text' ? m.text?.body : m.type === 'button' ? m.button?.text : id.startsWith('q:') ? id.slice(2) : null;
    try {
      await touchWatches(m._who);
      if (m.type === 'location' && m.location) { await send(m._who, answerNear(+m.location.latitude, +m.location.longitude, await getData()), m._phone); await count(m._who, 'near'); continue; }
      if (id === 'near') { await sendMsg(m._who, { type: 'interactive', interactive: askLocation() }, m._phone); continue; }
      if (id === 'pick:g' || id === 'pick:c') { await sendMsg(m._who, { type: 'interactive', interactive: dayPicker(id.slice(5)) }, m._phone); continue; }
      if (id === 'ask:mine') { const c = await getCtx(m._who); if (c && c.un) { await send(m._who, answerMine(c.un, await getData()), m._phone); continue; }
        await send(m._who, "What's your Reclub username? It's the part after reclub.co/players/@ on your profile. Reply like *my games oscarmyn*.", m._phone); continue; }
      if (id === 'ask:level') { await send(m._who, "What's your DUPR? Reply like *dupr 3.2* and I'll find open games where the players are around your level.", m._phone); continue; }
      if (text == null) { await send(m._who, 'Send me a question like *games tonight* or *courts 8pm tomorrow*, or type *menu* for buttons.', m._phone); continue; }
      const r = await answer(text, await getData(), Date.now(), await getCtx(m._who));
      await count(m._who, r.q.kind);
      await setCtx(m._who, contextOf(r.q));
      if (r.menu && r.chat) { await send(m._who, r.reply, m._phone); await sendMsg(m._who, { type: 'interactive', interactive: menu() }, m._phone); }
      else if (r.menu) await sendMsg(m._who, { type: 'interactive', interactive: menu() }, m._phone);
      else if (r.askLocation) await sendMsg(m._who, { type: 'interactive', interactive: askLocation() }, m._phone);
      else if (r.q.kind === 'watch') await send(m._who, await watch(m._who, m._phone, r.q.text, await getData()), m._phone);
      else await send(m._who, await liven(r, text, m._name), m._phone);
    } catch (e) { console.error(e); await note('error'); await send(m._who, `Sorry, I couldn't read the latest games just now. Try again in a minute, or see ${SITE}`, m._phone); }
  } })();
  const ER = globalThis.EdgeRuntime;
  if (ER && ER.waitUntil) ER.waitUntil(work); else await work;
  return new Response('ok');
});
