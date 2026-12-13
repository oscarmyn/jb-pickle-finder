"""Collects JB pickleball games (Reclub), tournaments (SportsSync) and court slots (AFA)
and writes docs/data.json for the website. Run: python collect.py [--expand]

--expand also scans every club that JB players belong to (slower; run once a day).
Each source is collected separately: if one fails, the last good data for it is kept.
"""
import asyncio, json, os, re, sys, time, datetime
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.abspath(__file__))
DOCS = os.path.join(ROOT, 'docs')
STATE = os.path.join(ROOT, 'state')
CFG = json.load(open(os.path.join(ROOT, 'config.json'), encoding='utf-8'))
JS = {n: open(os.path.join(ROOT, 'collector', n + '.js'), encoding='utf-8').read() for n in ('reclub', 'afa', 'sportssync')}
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


async def reclub(ctx, expand):
    clubs = load(os.path.join(STATE, 'clubs.json'), [])
    cache = load(os.path.join(STATE, 'dupr_cache.json'), {})
    # forget cached ratings older than a week
    now = int(time.time())
    cache = {k: v for k, v in cache.items() if now - v[1] < 7 * 86400}
    page = await ctx.new_page()
    await page.goto('https://reclub.co/communities/my/johor/johor-bahru', wait_until='domcontentloaded')
    res = await page.evaluate(JS['reclub'], {
        'hubs': CFG['reclub_hubs'], 'extraClubs': clubs, 'expand': expand or not clubs,
        'days': CFG['days'], 'maxKm': CFG['max_km'], 'center': CFG['center'], 'duprCache': cache, 'now': now})
    await page.close()
    print('reclub:', '; '.join(res['log']), '; kept', len(res['meets']))
    if len(res['meets']) < 10:
        raise RuntimeError('too few Reclub games, keeping previous data')
    # remember clubs that had JB games so quick runs check them too
    keep = sorted(set(res['clubsWithGames']) | (set(clubs) if not expand else set()))
    save(os.path.join(STATE, 'clubs.json'), keep)
    save(os.path.join(STATE, 'dupr_cache.json'), res['duprCache'])
    return res['meets']


MONTHS = {m: i for i, m in enumerate(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], 1)}


MON = r'(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)'
DATE_LINE = re.compile(rf'{MON} \d{{1,2}}(, \d{{4}})?( - {MON} \d{{1,2}}(, \d{{4}})?)?')


def parse_dates(s):
    if not DATE_LINE.fullmatch(s.strip()):
        return None
    toks = re.findall(MON + r' (\d{1,2})(?:, (\d{4}))?', s)
    if not toks:
        return None
    year = int(next((t[2] for t in reversed(toks) if t[2]), datetime.date.today().year))
    end = datetime.date(year, MONTHS[toks[-1][0]], int(toks[-1][1]))
    sy = int(toks[0][2]) if toks[0][2] else (year if MONTHS[toks[0][0]] <= end.month else year - 1)
    start = datetime.date(sy, MONTHS[toks[0][0]], int(toks[0][1]))
    return start.isoformat(), end.isoformat()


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
        lines = it['lines']
        prize = next((l for l in lines if re.match(r'^(Prize Pool:\s*)?RM', l)), None)
        if not prize:  # RM prize = Malaysian tournament; skip other countries
            continue
        di = next((i for i, l in enumerate(lines) if parse_dates(l)), None)
        if di is None:
            continue
        a, b = parse_dates(lines[di])
        if b < today:
            continue
        name = lines[0]
        venue = ' · '.join(dict.fromkeys(l for l in lines[di + 1:] if l != prize))[:90]
        out.append([it['id'], name, a, b, venue, region(name + ' ' + venue), re.sub(r'^Prize Pool:\s*', '', prize).replace('.00', '')])
    out.sort(key=lambda x: x[2])
    print('sportssync: kept', len(out), 'Malaysian tournaments')
    if not out:
        raise RuntimeError('no tournaments parsed, keeping previous data')
    return out


async def afa(ctx):
    out = []
    for v in CFG['afa_venues']:
        page = await ctx.new_page()
        try:
            await page.goto(f"https://book.afa-sports.com/?auth={v['id']}", wait_until='domcontentloaded')
            r = await page.evaluate(JS['afa'], CFG['days'] - 1)
            if r.get('err'):
                print('afa', v['n'], r['err'])
            else:
                out.append({'id': v['id'], 'n': v['n'], 'area': v['area'], 'c': r['c'], 'd': r['d']})
        except Exception as e:
            print('afa', v['n'], 'failed:', e)
        finally:
            await page.close()
        await asyncio.sleep(2)
    print('afa: venues', len(out))
    if not out:
        raise RuntimeError('no AFA venues read, keeping previous data')
    return out


async def main():
    expand = '--expand' in sys.argv
    old = load(os.path.join(DOCS, 'data.json'), {})
    data = {'meets': old.get('meets', []), 'tourn': old.get('tourn', []), 'afa': old.get('afa', []), 'updated': old.get('updated', {})}
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        ctx = await browser.new_context(user_agent=UA, locale='en-MY', timezone_id='Asia/Kuala_Lumpur', viewport={'width': 1200, 'height': 900})
        ctx.set_default_timeout(60000)
        for key, job in (('meets', lambda: reclub(ctx, expand)), ('tourn', lambda: sportssync(ctx)), ('afa', lambda: afa(ctx))):
            try:
                data[key] = await job()
                data['updated'][key] = int(time.time())
            except Exception as e:
                print(key, 'FAILED:', e)
        await browser.close()
    data['generated'] = int(time.time())
    save(os.path.join(DOCS, 'data.json'), data)
    if not any(data['updated'].get(k, 0) >= data['generated'] - 3600 for k in ('meets', 'tourn', 'afa')):
        sys.exit('every source failed')


if __name__ == '__main__':
    asyncio.run(main())
