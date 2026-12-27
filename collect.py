"""Collects JB pickleball games (Reclub), tournaments (SportsSync) and court slots (AFA)
and writes docs/data.json for the website. Run: python collect.py [--mode=live|scan|full]

Run every 15 minutes; each run picks how much to do (see pick_mode):
  live  who joined each listed game, spots left, and AFA courts (every run)
  scan  also look for newly posted games, and tournaments every few hours
  full  once a day: every club JB players belong to, and every player's DUPR re-checked
  quick (every 5 minutes between those) only who joined the games starting in the next 36 hours; everything else is kept
Each source is collected separately: if one fails, the last good data for it is kept.
"""
import asyncio, json, os, re, sys, time, datetime
import urllib.request, urllib.parse, urllib.error
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.abspath(__file__))
DOCS = os.path.join(ROOT, 'docs')
STATE = os.path.join(ROOT, 'state')
CFG = json.load(open(os.path.join(ROOT, 'config.json'), encoding='utf-8'))
JS = {n: open(os.path.join(ROOT, 'collector', n + '.js'), encoding='utf-8').read() for n in ('reclub', 'afa', 'sportssync', 'comps', 'goodplay', 'sportssync_cats', 'sportssync_live')}
MYT = datetime.timezone(datetime.timedelta(hours=8))
UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 JBPickleFinder/1.0'


def load(path, default):
    try:
        return json.load(open(path, encoding='utf-8'))
    except Exception:
        return default


def save(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + '.tmp'
    json.dump(data, open(tmp, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    os.replace(tmp, path)


async def reclub(ctx, mode, old_meets, only=None):
    clubs = load(os.path.join(STATE, 'clubs.json'), [])
    cache = load(os.path.join(STATE, 'dupr_cache.json'), {})
    now = int(time.time())
    cache = {k: v for k, v in cache.items() if now - v[1] < 7 * 86400}  # forget ratings older than a week
    known = [{'c': m['c'], 'cl': m['cl']} for m in old_meets if m['s'] + m['du'] * 60 > now and (only is None or m['c'] in only)]
    if only is not None:
        if not known:
            return [], 'quick', []
        mode = 'live'
    if not known and mode == 'live':
        mode = 'scan'
    page = await ctx.new_page()
    await page.goto('https://reclub.co/communities/my/johor/johor-bahru', wait_until='domcontentloaded')
    res = await page.evaluate(JS['reclub'], {
        'mode': mode, 'hubs': CFG['reclub_hubs'], 'knownClubs': clubs, 'knownGames': known,
        'days': CFG['days'], 'maxKm': CFG['max_km'], 'center': CFG['center'], 'duprCache': cache, 'now': now})
    await page.close()
    print('reclub:', '; '.join(res['log']))
    if len(res['meets']) < (len(known) // 2 if only is not None else max(10, len(known) // 2)):
        raise RuntimeError('too few Reclub games, keeping previous data')
    # club logos (Reclub's public group pictures), kept for the club share picture
    if res.get('clubImg'):
        logos = load(os.path.join(STATE, 'club_logos.json'), {})
        logos.update(res['clubImg'])
        save(os.path.join(STATE, 'club_logos.json'), logos)
    if only is not None:  # quick: just the line-ups; the 15-minute update does the rest
        save(os.path.join(STATE, 'dupr_cache.json'), res['duprCache'])
        return res['meets'], 'quick', []
    if mode != 'live':  # remember clubs that had JB games so later scans check them too
        keep = set(res['clubsWithGames']) | (set(clubs) if mode == 'scan' else set())
        save(os.path.join(STATE, 'clubs.json'), sorted(keep))
    save(os.path.join(STATE, 'dupr_cache.json'), res['duprCache'])
    # competition links found in game descriptions are checked on the next scan
    known = load(os.path.join(STATE, 'comps.json'), {})
    for cid in res.get('compIds', []):
        known.setdefault(cid, 0)
    save(os.path.join(STATE, 'comps.json'), known)
    # who has played with each club in the last 30 days (Reclub usernames), used to check club reviews
    cp = load(os.path.join(STATE, 'club_players.json'), {})
    for club, names in (res.get('clubPlayers') or {}).items():
        seen = cp.setdefault(club, {})
        for n in names:
            seen[n] = now
    cp = {c: {n: t for n, t in v.items() if now - t < 30 * 86400} for c, v in cp.items()}
    save(os.path.join(STATE, 'club_players.json'), {c: v for c, v in cp.items() if v})
    return res['meets'], mode, res.get('players', [])


def merge_players(fresh, now):
    """Keeps every player seen in a JB game in the last 30 days; ratings and this week's game count come from the latest run.
    Players without a DUPR are only listed while they have a JB game this week."""
    reg = load(os.path.join(STATE, 'players.json'), {})
    for k in reg:
        reg[k][7] = 0  # games this week: recounted below
    cmap = CFG.get('reclub_communities', {})
    for pid, name, un, d, s, dr, sr, games, *rest in fresh:
        # home regions from the Reclub communities the player belongs to, in Reclub's order, without repeats
        regions = list(dict.fromkeys(cmap[str(c)] for c in (rest[0] if rest else []) if str(c) in cmap))
        old = reg.get(str(pid))
        reg[str(pid)] = [name, un, d, s, dr, sr, now, games, regions or (old[8] if old and len(old) > 8 else [])]
    reg = {k: v for k, v in reg.items() if now - v[6] < 30 * 86400}
    save(os.path.join(STATE, 'players.json'), reg)
    rows = [[v[0], v[1], v[2], v[3], v[4], v[5], v[7], v[8] if len(v) > 8 else []] for v in reg.values()
            if v[2] is not None or v[3] is not None or v[7] > 0]
    rows.sort(key=lambda x: -(x[2] or 0))
    return rows


def listed_comps():
    """Competition ids from competitions.txt and from links people added (website / WhatsApp bot)."""
    listed = set()
    try:
        for line in open(os.path.join(ROOT, 'competitions.txt'), encoding='utf-8'):
            m = re.search(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', line)
            if m and not line.lstrip().startswith('#'):
                listed.add(m.group(0))
    except FileNotFoundError:
        pass
    return listed | comp_links()


def comp_links():
    """Competition links people added on the website or through the WhatsApp bot (Supabase comp_links)."""
    url, key = os.environ.get('SUPABASE_URL', '').rstrip('/'), os.environ.get('SUPABASE_SERVICE_KEY', '')
    if not (url and key):
        return set()
    hdr = {'apikey': key, **({'Authorization': 'Bearer ' + key} if key.startswith('eyJ') else {})}
    try:
        rows = json.loads(urllib.request.urlopen(urllib.request.Request(f'{url}/rest/v1/comp_links?select=id&limit=2000', headers=hdr), timeout=30).read())
        return {r['id'] for r in rows}
    except Exception as e:
        print('comp links:', repr(e)[:120])
        return set()


async def competitions(ctx):
    known = load(os.path.join(STATE, 'comps.json'), {})
    listed = listed_comps()
    page = await ctx.new_page()
    await page.goto('https://reclub.co/', wait_until='domcontentloaded')
    res = await page.evaluate(JS['comps'], {'ids': sorted(set(known) | listed), 'now': int(time.time())})
    await page.close()
    gone = set(res['gone'])
    keep = {cid: 1 for cid in (set(known) | listed) if cid not in gone}
    for c in res['comps']:
        keep[c['id']] = 1  # found via the sitemap: keep following it
        c['rg'] = region(' '.join(str(c.get(k) or '') for k in ('n', 'v', 'addr', 'loc')))
    save(os.path.join(STATE, 'comps.json'), keep)
    out = sorted(res['comps'], key=lambda c: c['s'])
    print('reclub comps: checked', res['checked'], '| Malaysian pickleball, upcoming:', len(out))
    return out





MONTHS = {m: i for i, m in enumerate(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], 1)}


def region(text):
    t = text.lower()
    for key, words in CFG['regions']:
        if any(w in t for w in words):
            return key
    return 'other'


async def sportssync(ctx):
    page = await ctx.new_page()
    await page.goto('https://sportssync.asia/tournament/index', wait_until='domcontentloaded')
    items = await page.evaluate(JS['sportssync'])
    await page.close()
    today = datetime.datetime.now(MYT).date().isoformat()
    out = []
    for it in items:
        name, a, b, venue, prize = it['name'], it['a'], it['b'] or it['a'], it['venue'][:90], it['prize']
        if not name or not re.fullmatch(r'\d{4}-\d\d-\d\d', a or '') or b < today:
            continue
        rg = region(name + ' ' + venue)
        # RM prize = Malaysian tournament; without a prize, keep it only when the place is one we know
        if not prize.startswith('RM') and (prize or rg == 'other'):
            continue
        out.append([it['id'], name, a, b, venue, rg, prize.replace('.00', '')])
    out.sort(key=lambda x: x[2])
    print('sportssync: kept', len(out), 'Malaysian tournaments')
    if not out:
        raise RuntimeError('no tournaments parsed, keeping previous data')
    return out


async def tourn_cats(ctx, tourn):
    """Categories and entries left for Johor tournaments (SportsSync), refreshed every normal update."""
    ids = [t[0] for t in tourn if t[5] in ('jb', 'jo', 'bp', 'kg')][:15]
    if not ids:
        return {}, {}
    page = await ctx.new_page()
    await page.goto('https://www.sportssync.asia/tournament/index', wait_until='domcontentloaded')
    res = await page.evaluate(JS['sportssync_cats'], ids)
    await page.close()
    cats, close = res['cats'], {}
    starts = {t[0]: t[2] for t in tourn}
    for tid, txt in res['close'].items():  # "27 Dec": the last such day on or before the tournament starts
        d, m, y = (txt.split() + [''])[:3]
        if m[:3] in MONTHS:
            sy = int(starts[tid][:4])
            iso = next((x for x in (f'{yy}-{MONTHS[m[:3]]:02d}-{int(d):02d}' for yy in ([int(y)] if y else [sy, sy - 1])) if x <= starts[tid]), None)
            if iso:
                close[tid] = iso
    print('sportssync categories:', {k: len(v) for k, v in cats.items()}, '| closing dates:', len(close))
    if not cats:
        raise RuntimeError('no categories parsed, keeping previous data')
    return cats, close


def past_tourn(tourn, today=None):
    """Johor tournaments that ended in the last 3 days, latest first: their results stay on the Events page."""
    today = today or datetime.datetime.now(MYT).date().isoformat()
    since = (datetime.date.fromisoformat(today) - datetime.timedelta(days=3)).isoformat()
    keep = {t[0]: t for t in tourn if t[5] in ('jb', 'jo', 'bp', 'kg') and since <= t[3] < today}
    return sorted(keep.values(), key=lambda t: t[3], reverse=True)


async def tourn_live(ctx, tourn, old, board):
    """Scores of the tournaments being played today, from SportsSync's public Live and Results pages."""
    now = datetime.datetime.now(MYT)
    today = now.date().isoformat()
    home = ('jb', 'jo', 'bp', 'kg')
    old = old or {}
    week = [t[0] for t in sorted(tourn, key=lambda t: t[5] not in home) if t[2] <= today][:12]
    # a finished tournament is read once more for its final results, then left alone
    ids = [i for i in week if not (old.get(i, {}).get('done') and (old[i].get('board') or not board))][:8]
    if not ids:
        return {i: old[i] for i in week if i in old}
    page = await ctx.new_page()
    try:
        await page.goto('https://www.sportssync.asia/tournament/index', wait_until='domcontentloaded')
        res = await page.evaluate(JS['sportssync_live'], {'ids': ids, 'board': board})
    finally:
        await page.close()
    out = {}
    for tid in week:  # one that couldn't be read keeps its last scores; standings and champions are only read when asked
        cur, prev = res.get(tid), old.get(tid) or {}
        if not cur and not prev.get('done') and time.time() - prev.get('at', 0) > 900:
            prev = {**prev, 'courts': []}  # never keep showing a score that stopped updating
        out[tid] = {'win': prev.get('win', []), 'board': prev.get('board', []), **cur, 'at': int(time.time())} if cur else prev
    print('sportssync live:', {k: [len(v.get('courts', [])), len(v.get('win', []))] for k, v in out.items()})
    return {k: v for k, v in out.items() if v}


AFA_DIR = 'https://community.afa-sports.com/directory/v1/sports_complex'


async def afa_details(ctx):
    """Venue facts from AFA's public directory (the list playsportstogether.com shows): address, map point, prices, courts, amenities."""
    page = await ctx.new_page()
    await page.goto('https://playsportstogether.com/', wait_until='domcontentloaded')
    rows = await page.evaluate('''async (u) => { const all = []; for (let s = 0; s < 2000; s += 100) {
        const r = await (await fetch(u + '?start=' + s + '&length=100')).json(); all.push(...r.data); if (r.data.length < 100) break; } return all; }''', AFA_DIR)
    await page.close()
    out = {}
    for v in rows:
        pb = [f for f in v.get('facilities') or [] if re.search(r'pickle', f.get('name', ''), re.I) and not re.search(r'machine', f.get('name', ''), re.I)]
        am = [(a.get('amenity') or {}).get('name', '') for a in v.get('amenities') or []]
        prices = [float(p) for f in pb for p in (f.get('min_price'), f.get('max_price')) if p]
        names = ' '.join(f['name'] for f in pb).lower()
        out[v['id']] = {
            'addr': (v.get('info') or {}).get('address', ''), 'lat': float(v['location_lat']), 'lng': float(v['location_long']),
            'pmin': min(prices) if prices else None, 'pmax': max(prices) if prices else None,
            'courts': sum(len(f.get('courts') or []) for f in pb),
            'air': any('air cond' in a.lower() for a in am),
            'out': 'outdoor' in names, 'in': 'indoor' in names or any('air cond' in a.lower() for a in am),
            'am': [a for a in am if a in ('Free Parking', 'Shower', 'Food', 'Proshop', 'Paddle Rental', 'Ball Machine', 'Lounge', 'Surau')],
        }
    return out


async def afa(ctx):
    try:
        details = await afa_details(ctx)
    except Exception as e:
        print('afa directory failed:', e)
        details = {}
    out = []
    for v in CFG['afa_venues']:
        page = await ctx.new_page()
        try:
            await page.goto(f"https://book.afa-sports.com/?auth={v['id']}", wait_until='domcontentloaded')
            r = await page.evaluate(JS['afa'], CFG['days'] - 1)
            if r.get('err'):
                print('afa', v['n'], r['err'])
            else:
                out.append({'id': v['id'], 'src': 'AFA', 'book': f"https://book.afa-sports.com/?auth={v['id']}", 'n': v['n'], 'area': v['area'], 'c': r['c'], 'd': r['d'], **details.get(v['id'], {})})
        except Exception as e:
            print('afa', v['n'], 'failed:', e)
        finally:
            await page.close()
        await asyncio.sleep(2)
    print('afa: venues', len(out))
    if not out:
        raise RuntimeError('no AFA venues read, keeping previous data')
    return out


def pick_mode(runs, now):
    """full once a day at 7-9am, scan if no scan for ~an hour, otherwise a quick live update."""
    forced = next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--mode=')), None)
    if '--expand' in sys.argv:
        forced = 'full'
    if forced:
        return forced
    local = datetime.datetime.fromtimestamp(now, MYT)
    if now - runs.get('full', 0) > 20 * 3600 and 7 <= local.hour < 9:  # the long daily check runs first thing in the morning only
        return 'full'
    if now - runs.get('scan', 0) > CFG['scan_every_min'] * 60 - 300:
        return 'scan'
    return 'live'


def hm(t):
    hhmm, ap = t.split(' ')
    h, m = map(int, hhmm.split(':'))
    return (h % 12 + (12 if ap.upper() == 'PM' else 0)) * 60 + m


async def goodplay(ctx):
    """Free courts per half hour from GoodPlay venues' public booking pages, in the same form as AFA's."""
    out = []
    now = datetime.datetime.now(MYT)
    for v in CFG.get('goodplay_venues', []):
        rec = {'id': 'gp-' + v['slug'], 'src': 'GoodPlay', 'book': f"https://book.goodplay.my/book/{v['slug']}", 'n': v['n'], 'area': v['area'],
               'lat': v.get('lat'), 'lng': v.get('lng'), 'am': v.get('am', []), 'in': v.get('in', False), 'out': v.get('out', False), 'air': v.get('air', False), 'd': {}}
        prices = []
        page = await ctx.new_page()
        try:
            for k in range(CFG['days']):
                day = (now + datetime.timedelta(days=k)).date()
                await page.goto(f"https://book.goodplay.my/book/{v['slug']}?date={day.isoformat()}", wait_until='domcontentloaded')
                r = await page.evaluate(JS['goodplay'])
                courts = [c for c in r['courts'] if not re.search(r'machine', c['name'], re.I)]
                if not courts:
                    continue
                prices += [s[2] for c in courts for s in c['slots'] if len(s) > 2 and s[2]]
                times = sorted({s[0] for c in courts for s in c['slots']}, key=lambda t: (hm(t) - 360) % 1440)  # day starts 6am
                t0 = hm(times[0])
                n = ((hm(times[-1]) - t0) % 1440) // 30 + 2
                free = [0] * n
                for c in courts:
                    for t, ok, *_ in c['slots']:
                        i = ((hm(t) - t0) % 1440) // 30
                        if ok:
                            free[i] += 1
                            free[i + 1] += 1
                cells = []
                for i, f in enumerate(free):
                    start = datetime.datetime.combine(day, datetime.time(), MYT) + datetime.timedelta(minutes=t0 + 30 * i)
                    cells.append('.' if start + datetime.timedelta(minutes=30) <= now else '0123456789abcdefghijklmnopqrstuvwxyz'[min(f, 35)])
                rec['d'][day.isoformat()] = times[0] + '|' + ''.join(cells)
                rec['c'] = max(rec.get('c', 0), len(courts))
                await asyncio.sleep(1)
        finally:
            await page.close()
        if prices:
            rec['pmin'], rec['pmax'] = min(prices), max(prices)
        if rec['d']:
            out.append(rec)
    print('goodplay: venues', len(out))
    return out


def court_slots(v):
    """{(day, minute of day): free courts} from a venue's availability strings ('HH:MM AM|' + one base-36 digit per half hour)."""
    out = {}
    for day, raw in (v.get('d') or {}).items():
        try:
            t0, s = raw.split('|', 1)
            hm, ap = t0.split(' ')
            h, m = map(int, hm.split(':'))
            start = (h % 12 + (12 if ap.upper() == 'PM' else 0)) * 60 + m
        except Exception:
            continue
        for i, ch in enumerate(s):
            if ch != '.':
                try: out[(day, start + i * 30)] = int(ch, 36)
                except ValueError: pass
    return out


def freed_courts(prev, cur, old_list, now):
    """'Just opened': court slots in the next 36 hours (7am-11pm) that were fully booked at the last check and now have a court free,
    usually a cancellation. Kept for 3 hours while still free; dropped once the slot is gone or booked again."""
    tz = datetime.timezone(datetime.timedelta(hours=8))
    ts = lambda day, mins: datetime.datetime.fromisoformat(day).replace(tzinfo=tz).timestamp() + mins * 60
    by_id = {v['id']: v for v in cur if v.get('d')}
    keep = []
    for f in old_list or []:
        v = by_id.get(f['id'])
        free = court_slots(v).get((f['day'], f['t'])) if v else None
        if free and now - f['at'] < 3 * 3600 and ts(f['day'], f['t']) > now + 600:
            keep.append({**f, 'free': free})
    have = {(f['id'], f['day'], f['t']) for f in keep}
    for vid, v in by_id.items():
        if vid not in prev: continue
        before, after = court_slots(prev[vid]), court_slots(v)
        for (day, t), free in after.items():
            if free > 0 and before.get((day, t)) == 0 and 7 * 60 <= t <= 23 * 60 and now + 900 < ts(day, t) < now + 36 * 3600 and (vid, day, t) not in have:
                keep.append({'id': vid, 'n': v['n'], 'day': day, 't': t, 'free': free, 'at': int(now)})
    keep.sort(key=lambda f: (-f['at'], f['day'], f['t']))
    return keep[:12]


def track_full(meets, now):
    """Remembers when each game first became full (state/full_at.json), for "usually full N hours before" predictions."""
    path = os.path.join(STATE, 'full_at.json')
    full = load(path, {})
    for m in meets:
        joined = sum(1 for x in (m.get('p') or '').split('~') if x and (x.split('|') + ['', ''])[1] == '1')
        if m.get('cap') and joined >= m['cap'] and m['c'] not in full and m['s'] > now:
            full[m['c']] = now
    save(path, {c: t for c, t in full.items() if now - t < 21 * 86400})
    return full


def archive_started(prev_meets, now):
    """Saves each game that has started since the last update to Supabase (game_history), using the last line-up seen
    before it began. Needs SUPABASE_URL and SUPABASE_SERVICE_KEY; skips quietly without them or the table."""
    url, key = os.environ.get('SUPABASE_URL', '').rstrip('/'), os.environ.get('SUPABASE_SERVICE_KEY', '')
    if not (url and key):
        return 'not set up'
    done_path = os.path.join(STATE, 'archived.json')
    full_at = load(os.path.join(STATE, 'full_at.json'), {})
    done = load(done_path, {})
    rows = []
    for m in prev_meets:
        if m['s'] > now or m['c'] in done:
            continue
        ps = []
        for x in (m.get('p') or '').split('~'):
            if not x:
                continue
            f = (x.split('|') + ['', '', '', '', ''])[:5]
            name = 'Guest' if f[0].startswith('undefined') else f[0]
            ps.append({'n': name, 'u': f[4] or None, 'd': float(f[2]) if f[2] else None, 'st': int(f[1] or 0)})
        conf = [p for p in ps if p['st'] == 1]
        ds = sorted(p['d'] for p in conf if p['d'] is not None)
        rows.append({'code': m['c'], 'club': m.get('cl') or None, 'venue': m.get('v'), 'title': m.get('n', '')[:200],
                     'starts_at': datetime.datetime.fromtimestamp(m['s'], datetime.timezone.utc).isoformat(), 'minutes': m.get('du'),
                     'cap': m.get('cap'), 'fee': m.get('f'), 'joined': len(conf), 'waiting': len(ps) - len(conf),
                     'dupr_mid': ds[(len(ds) - 1) // 2] if len(ds) >= 2 else None, 'players': ps,
                     'full_before_h': round((m['s'] - full_at[m['c']]) / 3600, 1) if m['c'] in full_at else None})
    if not rows:
        return '0 new'
    hdr = {'apikey': key, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates,return=minimal',
           **({'Authorization': 'Bearer ' + key} if key.startswith('eyJ') else {})}
    try:
        post = lambda rs: urllib.request.urlopen(urllib.request.Request(f'{url}/rest/v1/game_history?on_conflict=code', method='POST', data=json.dumps(rs).encode(), headers=hdr), timeout=60).read()
        try:
            post(rows)
        except urllib.error.HTTPError as e:
            if e.code != 400:
                raise
            post([{k: v for k, v in x.items() if k != 'full_before_h'} for x in rows])  # features-2.sql not run yet: save without it
        if now % 86400 < 1800:  # once a day: drop rows older than 12 months
            old = datetime.datetime.fromtimestamp(now - 365 * 86400, datetime.timezone.utc).isoformat()
            urllib.request.urlopen(urllib.request.Request(f'{url}/rest/v1/game_history?starts_at=lt.{urllib.parse.quote(old)}', method='DELETE', headers=hdr), timeout=60).read()
    except urllib.error.HTTPError as e:
        return f'failed {e.code} {e.read()[:120]!r}'
    except Exception as e:
        return f'failed {e!r}'[:150]
    for x in rows:
        done[x['code']] = now
    save(done_path, {c: t for c, t in done.items() if now - t < 14 * 86400})
    return f'{len(rows)} saved'


# MET Malaysia 7-day forecast (data.gov.my, CC BY 4.0): morning / afternoon / night outlook per town.
WEATHER_TOWNS = {'Johor Bahru': (1.4927, 103.7414), 'Iskandar Puteri': (1.4250, 103.6330), 'Pasir Gudang': (1.4700, 103.9030),
                 'Skudai': (1.5330, 103.6600), 'Kulai': (1.6560, 103.6030), 'Kota Tinggi': (1.7380, 103.8990), 'Pontian': (1.4860, 103.3900)}
WEATHER_EN = [('ribut petir', 'thunderstorms'), ('hujan', 'rain'), ('berjerebu', 'haze'), ('berangin', 'windy'), ('tiada', 'no rain')]


def weather_text(t):
    """'Ribut petir di beberapa tempat' -> ('scattered thunderstorms', 3). Levels: 0 dry, 1 isolated, 2 rain, 3 storms."""
    t = (t or '').lower()
    if not t or t.startswith('tiada'):
        return 'no rain', 0
    what = next((en for ms, en in WEATHER_EN if ms in t), t)
    where = 'isolated ' if 'satu dua' in t else 'scattered ' if 'beberapa' in t else ''
    lvl = 3 if what == 'thunderstorms' else 2 if what == 'rain' else 0
    if what == 'rain' and where:
        what = 'showers'
    if where == 'isolated ' and lvl:
        lvl = max(1, lvl - 1)
    return where + what, lvl


def weather():
    towns = {}
    for name, (lat, lng) in WEATHER_TOWNS.items():
        url = 'https://api.data.gov.my/weather/forecast?' + urllib.parse.urlencode({'contains': f'{name}@location__location_name', 'limit': 20})
        rows = json.loads(urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'jb-pickle-finder'}), timeout=30).read())
        days = {}
        for x in rows:
            if x.get('location', {}).get('location_name', '').lower() != name.lower():
                continue
            days[x['date']] = [list(weather_text(x.get(k))) for k in ('morning_forecast', 'afternoon_forecast', 'night_forecast')]
        if days:
            towns[name] = {'lat': lat, 'lng': lng, 'd': days}
    return {'src': 'MET Malaysia (data.gov.my, CC BY 4.0)', 'towns': towns}


async def main():
    now = int(time.time())
    runs = load(os.path.join(STATE, 'runs.json'), {})
    mode = pick_mode(runs, now)
    do_tourn = mode != 'quick' and now - runs.get('tourn', 0) > CFG['tournaments_every_hours'] * 3600 - 600
    old = load(os.path.join(DOCS, 'data.json'), {})
    data = {'meets': old.get('meets', []), 'tourn': old.get('tourn', []), 'afa': old.get('afa', []), 'comps': old.get('comps', []), 'extra': old.get('extra', []),
            'players': old.get('players', []), 'updated': old.get('updated', {}), 'weather': old.get('weather'), 'tcats': old.get('tcats', {}), 'tclose': old.get('tclose', {}), 'tlive': old.get('tlive', {}), 'tpast': past_tourn(old.get('tpast', []) + old.get('tourn', [])), 'clogo': old.get('clogo', {}), 'freed': old.get('freed', [])}
    print('mode:', mode, '| tournaments:', do_tourn)
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        ctx = await browser.new_context(user_agent=UA, locale='en-MY', timezone_id='Asia/Kuala_Lumpur', viewport={'width': 1200, 'height': 900})
        ctx.set_default_timeout(60000)
        async def live_pass():
            try:
                data['tlive'] = {k: {**v, 'board': []} for k, v in (await tourn_live(ctx, data['tourn'] + data['tpast'], data.get('tlive'), False)).items()}
            except Exception as e:
                print('sportssync live FAILED:', e)
        async def soon_pass():
            """Re-read who joined the games starting in the next 36 hours (the ones people are deciding on right now)."""
            t0 = time.time()
            try:
                prev_meets = data['meets']
                soon = {m['c'] for m in prev_meets if now - 3600 < m['s'] < now + 36 * 3600}
                got, _, _ = await reclub(ctx, 'quick', prev_meets, only=soon)
                fresh_by = {m['c']: m for m in got}
                # replace the games we re-read; everything else (and any game that couldn't be read) stays as it was until the 15-minute update
                data['meets'] = [fresh_by.get(m['c'], m) for m in prev_meets]
                track_full(data['meets'], now)
                print('history:', archive_started(prev_meets, now))
                data['updated']['meets'] = int(time.time())
                print(f'quick: {len(got)} of {len(soon)} games re-read in {time.time() - t0:.0f}s')
                return True
            except Exception as e:
                print('reclub quick FAILED:', e)
                return False
        if mode == 'quick':
            await soon_pass()
            await live_pass()
            await browser.close()
            data['generated'] = int(time.time())
            save(os.path.join(DOCS, 'data.json'), data)
            save(os.path.join(STATE, 'runs.json'), runs)
            return
        # The longer updates take 10-20 minutes. Meanwhile a side task keeps re-reading the games coming up and publishing
        # them every 5 minutes (starting straight away), so the list people see never goes more than ~5 minutes stale.
        pub_lock = asyncio.Lock()
        stop = asyncio.Event()

        async def publish_now(note):
            async with pub_lock:
                data['generated'] = int(time.time())
                save(os.path.join(DOCS, 'data.json'), data)
                await asyncio.to_thread(os.system, f'scripts/publish.sh >/dev/null 2>&1 || echo "{note} publish failed"')

        async def side_updates():
            while not stop.is_set():
                await live_pass()
                if await soon_pass() and not stop.is_set():
                    await publish_now('side')
                nxt = (int(time.time()) // 300 + 1) * 300 + 60  # :01, :06, :11 ... like the loop's own slots
                try:
                    await asyncio.wait_for(stop.wait(), timeout=max(30, nxt - time.time()))
                except asyncio.TimeoutError:
                    pass

        side = asyncio.create_task(side_updates()) if os.environ.get('GITHUB_ACTIONS') and mode in ('live', 'scan') else None
        try:
            t0 = time.time()
            prev_meets = data['meets']
            data['meets'], done, fresh = await reclub(ctx, mode, data['meets'])
            print(f'reclub took {time.time() - t0:.0f}s')
            # publish the fresh line-ups straight away; courts, tournaments and weather follow a few minutes later
            if os.environ.get('GITHUB_ACTIONS'):
                data['updated']['meets'] = int(time.time())
                await publish_now('early')
            track_full(data['meets'], now)
            print('history:', archive_started(prev_meets, now))
            data['updated']['meets'] = int(time.time())
            data['players'] = merge_players(fresh, now)
            runs['live'] = now
            if done in ('scan', 'full'):
                runs['scan'] = now
            if done == 'full':
                runs['full'] = now
        except Exception as e:
            print('reclub FAILED:', e)
        if do_tourn:
            try:
                data['tourn'] = await sportssync(ctx)
                data['updated']['tourn'] = runs['tourn'] = int(time.time())
            except Exception as e:
                print('tournaments FAILED:', e)
        new_links = listed_comps() - set(load(os.path.join(STATE, 'comps.json'), {}))  # a newly added link shows within 15 minutes
        try:
            data['tcats'], data['tclose'] = await tourn_cats(ctx, data['tourn'])
        except Exception as e:
            print('sportssync categories FAILED:', e)
        await live_pass()
        if mode != 'live' or not data.get('comps') or new_links:
            try:
                data['comps'] = await competitions(ctx)
                data['updated']['comps'] = int(time.time())
            except Exception as e:
                print('reclub comps FAILED:', e)
        prev_courts = {v['id']: v for v in data.get('afa', []) + data.get('extra', []) if v.get('id') is not None}
        try:
            data['afa'] = await afa(ctx)
            data['updated']['afa'] = int(time.time())
        except Exception as e:
            print('afa FAILED:', e)
        if not data.get('weather') or time.time() - data['updated'].get('weather', 0) > 3 * 3600:  # forecast changes a few times a day
            try:
                data['weather'] = weather()
                data['updated']['weather'] = int(time.time())
                print('weather:', len(data['weather']['towns']), 'towns')
            except Exception as e:
                print('weather FAILED:', e)
        try:
            gp = await goodplay(ctx)
        except Exception as e:
            print('goodplay FAILED:', e)
            gp = [v for v in data.get('extra', []) if v.get('src') == 'GoodPlay']
        data['extra'] = gp + CFG.get('listed_venues', [])
        try:
            data['freed'] = freed_courts(prev_courts, data['afa'] + data['extra'], data.get('freed'), time.time())
            print('just opened:', len(data['freed']))
        except Exception as e:
            print('freed FAILED:', e)
        if side:  # let a side update that's mid-way finish, so two publishes never overlap
            stop.set()
            await side
        await browser.close()
    data['generated'] = int(time.time())
    data['clogo'] = load(os.path.join(STATE, 'club_logos.json'), {})
    today = datetime.datetime.now(MYT).date().isoformat()
    data['tpast'] = past_tourn(data['tpast'] + data['tourn'], today)
    data['tourn'] = [t for t in data['tourn'] if t[3] >= today]
    data['comps'] = [c for c in data['comps'] if (c.get('e') or c['s']) >= now - 6 * 3600]
    save(os.path.join(DOCS, 'data.json'), data)
    save(os.path.join(STATE, 'runs.json'), runs)
    if not any(data['updated'].get(k, 0) >= now for k in ('meets', 'afa')):
        sys.exit('every source failed')


if __name__ == '__main__':
    asyncio.run(main())
