// JB Pickle Finder WhatsApp bot (Supabase Edge Function).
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
const SITE = 'oscarmyn.github.io/jb-pickle-finder';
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
  'by host hosted hosting organised organized club clubs group hour hours am pm slot slots book booking available spot spots need want find show me can there is are near after from').split(' '));
const words = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length >= 2 && !STOP.has(w) && !/^\d{1,2}(am|pm)?$/.test(w) || /^\d{2,3}$/.test(w) && w.length >= 2 && +w > 24);

export function parse(text, now = Date.now()) {
  const t = ' ' + String(text || '').toLowerCase().replace(/\s+/g, ' ') + ' ';
  const q = { text: t.trim(), kind: 'games', days: null, from: null, to: null, level: null, need: 1, hours: 2, place: null, cheap: false, free: false };
  if (!/[a-z0-9]/.test(t) || /^\s*(hi|hello|hey|help|menu|start|halo|hai|\?)\W*\s*$/.test(t)) q.kind = 'help';
  else if (/court|slot|book(ing)?\b|gelanggang/.test(t)) q.kind = 'courts';
  // day
  const today = dayKey(now);
  if (/\b(tmr|tmrw|tomorrow|tomoro|esok|besok)\b/.test(t)) q.days = [addDays(today, 1)];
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
  const tm = t.match(/\b(?:after|from|lepas|at|@)?\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/) || t.match(/\b(?:after|from|lepas|at|@)\s*(\d{1,2})(?:[:.](\d{2}))?\b(?!\s*(?:court|h|hr|hour|jam|pax|people|player))/);
  if (tm && +tm[1] >= 1 && +tm[1] <= 12) { const ap = tm[3] || 'pm'; const h = (+tm[1] % 12) + (ap === 'pm' ? 12 : 0); q.from = h * 60 + (+tm[2] || 0); }  // no am/pm: evening (people play after work)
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
  const hr = t.match(/\b(\d(?:\.5)?)\s*(h|hr|hrs|hour|hours|jam)\b/); if (hr) q.hours = Math.max(0.5, Math.min(6, +hr[1]));
  q.cheap = /cheap|murah|budget|lowest price/.test(t); q.free = /\bfree (game|play|session)|\bfoc\b|percuma/.test(t) && q.kind === 'games';
  q.words = words(t);
  return q;
}

function matchPlace(q, names) {
  // The names (venues, clubs, areas) the message mentions, using only words that pick out a few places
  // ("friends", "permas", "76"), or null for anywhere. label = the words matched, for the reply's heading.
  names = [...new Set(names.filter(Boolean))];
  const ini = (n) => { const b = (n.split(/[@|(\-]/)[0].toLowerCase().match(/[a-z0-9]+/g) || []).filter((w) => !['johor', 'bahru', 'jb', 'the'].includes(w)); const i = b.map((w) => w[0]).join(''); return i.length >= 3 && i.length <= 4 ? [i] : []; };  // "D Pickle Zone" -> dpz
  const toks = (n) => [...new Set([...words(n), ...ini(n)])];
  const freq = {}; for (const n of names) for (const w of toks(n)) freq[w] = (freq[w] || 0) + 1;
  const used = q.words.filter((w) => freq[w] && freq[w] <= Math.max(3, names.length / 6));
  if (!used.length) return null;
  const score = (n) => toks(n).filter((w) => used.includes(w)).length;
  const best = Math.max(...names.map(score));            // "kitchen nightmares" picks Kitchen Nightmares, not every "Kitchen" club
  const hit = new Set(names.filter((n) => score(n) === best));
  hit.label = used.map((w) => w.length <= 4 && !/^\d+$/.test(w) && ini0(names, w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)).join(' ');
  function ini0(ns, w) { return ns.some((n) => ini(n)[0] === w); }
  return hit;
}

/* ---------- answers ---------- */
const HELP = `🏓 *JB Pickle Finder bot*
Ask me in your own words, for example:
• *games tonight*
• *beginner games tomorrow after 7pm*
• *games at Pickle Friends saturday*
• *court free 8pm tomorrow 2 courts*
• *courts tonight 2 hours Permas*

I answer from Reclub, AFA and GoodPlay, updated every 15 minutes.
Full list and map: ${SITE}`;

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
  open.sort((a, b) => (q.cheap ? ((a.f ?? 99) / (a.du || 120)) - ((b.f ?? 99) / (b.du || 120)) : 0) || a.s - b.s);
  const lvTxt = { begin: 'beginner-friendly ', inter: 'intermediate ', strong: 'no-newbie ', train: 'training ', tourn: 'tournament-style ' }[q.level] || '';
  const when = (days.length > 2 ? `${fmtDay(days[0])} – ${fmtDay(days[days.length - 1])}` : days.map(fmtDay).join(' & ')) + (q.from != null ? `, from ${fmtMin(q.from)}` : '');
  const where = place ? ` · ${place.label}` : '';
  if (!open.length) {
    return `No ${lvTxt}games with spots ${when}${where}.` + (full ? ` (${full} full game${full > 1 ? 's' : ''} found; you can join their waitlist on Reclub.)` : '') +
      `\n\nTry another day or time, e.g. *games tomorrow*.\nAll games: ${SITE}`;
  }
  const fee = (g) => g.f == null ? 'see notes' : g.f === 0 ? 'Free' : 'RM' + g.f;
  const lines = open.slice(0, 8).map((g) =>
    `*${days.length > 1 ? fmtDay(dayKey(g.s * 1000)).slice(0, 3) + ' ' : ''}${fmtMin(g.min)}* ${g.n.replace(/\s+/g, ' ').trim().slice(0, 60)}\n📍 ${g.v.slice(0, 40)} · ${fee(g)} · ${g.j}/${g.cap} joined${g.left <= 2 ? ' ⚡' : ''}\nreclub.co/m/${g.c}`);
  return `🏓 *${open.length} ${lvTxt}game${open.length > 1 ? 's' : ''} with spots* · ${when}${where}\n\n${lines.join('\n\n')}` +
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
  const len = Math.round(q.hours * 2) * 30, need = q.need;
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
  let out = ok.length ? `🎾 *Courts free* · ${head}\n\n` + ok.slice(0, 8).map(([v, n]) => `✅ *${v.n}* (${v.area})\n${n} free${price(v)}\n${(v.book || '').replace(/^https?:\/\//, '')}`).join('\n\n')
    : `No courts free ${head}.`;
  if (later.length && ok.length < 3) out += `\n\n⏰ *Free a bit later:*\n` + later.slice(0, 5).map(([v, s]) => `• ${v.n}: from ${fmtMin(s)}`).join('\n');
  if (listed.length) out += `\n\nNo live slots (check their booking page): ` + listed.map((v) => `${v.n} ${(v.book || '').replace(/^https?:\/\//, '').replace(/\/centre\/.*$/, '')}`).join(' · ');
  return out + `\n\nChange it, e.g. *court 9pm tomorrow 2 hours*. Map: ${SITE}/#courts`;
}

export async function answer(text, D, now = Date.now()) {
  const q = parse(text, now);
  if (q.kind === 'help') return { q, reply: HELP };
  if (/\b(privacy|delete my data|my data|unsubscribe|stop)\b/.test(q.text)) return { q: { ...q, kind: 'privacy' }, reply: `🔒 We don't store your number or your messages; we only use them to reply. Details and how to remove anything: ${SITE}/privacy.html\n\nTo stop, just stop messaging (or block this number).` };
  const upd = D.updated?.meets ? Math.round((now / 1000 - D.updated.meets) / 60) : null;
  const stale = upd != null && upd > 60 ? `\n\n⚠️ Data last updated ${upd >= 120 ? Math.round(upd / 60) + ' hours' : upd + ' min'} ago.` : '';
  return { q, reply: (q.kind === 'courts' ? answerCourts(q, D, now) : answerGames(q, D, now)) + stale };
}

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

async function send(to, body, phoneId) {  // reply from the number that was messaged (test or real); WA_PHONE_ID is the fallback
  const r = await fetch(`https://graph.facebook.com/${env('WA_GRAPH_VERSION') || 'v25.0'}/${phoneId || env('WA_PHONE_ID')}/messages`, {
    method: 'POST', headers: { Authorization: 'Bearer ' + env('WA_TOKEN'), 'Content-Type': 'application/json' },
    // people using a WhatsApp username may arrive with only a business-scoped ID (BSUID) instead of a phone number: those go in 'recipient'
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...(/^\d+$/.test(to) ? { to } : { recipient: to }), type: 'text', text: { body: body.slice(0, 4000), preview_url: false } }) });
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

if (typeof Deno !== 'undefined') Deno.serve(async (req) => {
  const u = new URL(req.url);
  if (req.method === 'GET') {  // Meta checks the webhook address once when you save it
    const ok = u.searchParams.get('hub.mode') === 'subscribe' && u.searchParams.get('hub.verify_token') === env('WA_VERIFY_TOKEN') && env('WA_VERIFY_TOKEN');
    return new Response(ok ? u.searchParams.get('hub.challenge') : 'JB Pickle Finder bot', { status: ok ? 200 : 403 });
  }
  if (req.method !== 'POST') return new Response('', { status: 405 });
  const raw = await req.text();
  await note('received');
  if (!(await hmacOk(raw, req.headers.get('x-hub-signature-256')))) { await note('bad-signature'); return new Response('bad signature', { status: 401 }); }
  let body; try { body = JSON.parse(raw); } catch { return new Response('ok'); }
  const msgs = (body.entry || []).flatMap((e) => (e.changes || []).flatMap((c) => (c.value?.messages || []).map((m) => {
    const contact = (c.value?.contacts || []).find((x) => x.wa_id === m.from || x.user_id === m.from_user_id) || (c.value?.contacts || [])[0] || {};
    const who = /^\d+$/.test(m.from || '') ? m.from : (m.from_user_id || contact.user_id || m.from);  // phone number if we have one, else BSUID
    return { ...m, _phone: c.value?.metadata?.phone_number_id, _who: who };
  })));
  if (!msgs.length) await note('no-message-in-webhook');
  for (const m of msgs) {
    const text = m.type === 'text' ? m.text?.body : m.type === 'button' ? m.button?.text : m.type === 'interactive' ? (m.interactive?.button_reply?.title || m.interactive?.list_reply?.title) : null;
    let reply;
    if (text == null) reply = 'Send me a text like *games tonight* or *court free 8pm tomorrow*. Type *help* for examples.';
    else {
      try { const r = await answer(text, await getData()); reply = r.reply; await count(m._who, r.q.kind); }
      catch (e) { console.error(e); reply = `Sorry, I couldn't read the latest games just now. Try again in a minute, or see ${SITE}`; }
    }
    if (m._who) await send(m._who, reply, m._phone);
  }
  return new Response('ok');
});
