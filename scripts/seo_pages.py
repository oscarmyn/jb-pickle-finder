"""Builds plain web pages that Google can read: one per club, venue and tournament, plus lists and a sitemap.
The app itself draws everything with JavaScript from data.json; these pages give search engines real text
("TONTON PICKLE pickleball games in Johor Bahru", upcoming games, ratings, map) and link into the app.

Run: python scripts/seo_pages.py <data.json> <out dir (the docs folder)> [--ratings]
Writes <out>/clubs/, <out>/venues/, <out>/tournaments/ and <out>/sitemap.xml. Player names are never put on
these pages: only counts, so nobody's name ends up in Google from here."""
import datetime, html, json, os, re, sys, urllib.request

SITE = 'https://picklekaki.com'
MYT = datetime.timezone(datetime.timedelta(hours=8))
SB = 'https://nfamgmuuijfgynttiydz.supabase.co/rest/v1/rpc/'
KEY = 'sb_publishable_rFXCTqdDYpsEE6GfNDL1Cg_00X_Js8o'
TRAIN = re.compile(r'drill|training|coach|clinic|academy', re.I)
BEGIN = re.compile(r'beginner|newbie|novice|first.?timer|all\s*levels?|open to all|everyone welcome', re.I)
NONEW = re.compile(r'no\s*-?\s*newbie|no\s*beginner|[❌🚫⛔]\s*\|?\s*(newbie|beginner)|(newbie|beginner)\s*[❌🚫]|not for (complete |total )?beginners', re.I)
e = lambda t: html.escape(str(t if t is not None else ''), quote=True)


def slug(s):
    s = re.sub(r'[^a-z0-9]+', '-', str(s).lower().replace('&', ' and ')).strip('-')
    return (s or 'x')[:60].rstrip('-')


def short(n):
    return re.sub(r'\s+x\s+.*$', '', re.split(r'[@|(（]', n or '')[0], flags=re.I).strip() or (n or '').strip()


def when(t):
    d = datetime.datetime.fromtimestamp(t, MYT)
    return f"{d:%a %-d %b}, {d.hour % 12 or 12}{':%02d' % d.minute if d.minute else ''}{'am' if d.hour < 12 else 'pm'}"


def iso(t):
    return datetime.datetime.fromtimestamp(t, MYT).isoformat()


def players(m):
    ps = [p.split('|') for p in (m.get('p') or '').split('~') if p]
    j = sum(1 for p in ps if p[1:2] == ['1'])
    ds = [float(p[2]) for p in ps if p[1:2] == ['1'] and len(p) > 2 and p[2]]
    return j, (round(sum(ds) / len(ds), 2) if len(ds) >= 3 else None)


def level(m, avg):
    if TRAIN.search(m['n']): return 'Training / coaching'
    t = m['n'] + ' ' + (m.get('k') or '')
    if NONEW.search(t): return 'No beginners' if avg is None else ('Intermediate' if avg < 3.2 else 'Advanced')
    if avg is None: return 'Beginner friendly' if BEGIN.search(t) else ''
    return 'Beginner friendly' if avg < 2.6 else 'Intermediate' if avg < 3.2 else 'Advanced'


def page(title, desc, path, body, ld=None, crumbs=()):
    url = f'{SITE}/{path}'
    lds = ''.join(f'<script type="application/ld+json">{json.dumps(x, ensure_ascii=False)}</script>' for x in (ld or []))
    nav = ' › '.join([f'<a href="{SITE}/">Pickle Kaki</a>'] + [f'<a href="{SITE}/{h}">{e(t)}</a>' if h else e(t) for t, h in crumbs])
    return f'''<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{e(title)}</title><meta name="description" content="{e(desc)}"><link rel="canonical" href="{url}">
<meta property="og:title" content="{e(title)}"><meta property="og:description" content="{e(desc)}"><meta property="og:url" content="{url}">
<meta property="og:image" content="{SITE}/og.jpg"><meta property="og:type" content="website"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/icons/icon-192.png"><link rel="stylesheet" href="/seo.css">{lds}</head>
<body><header><a class="brand" href="/"><img src="/icons/icon-192.png" alt="" width="28" height="28">Pickle Kaki</a><a class="app" href="/">Open the live list ›</a></header>
<main><nav class="crumbs">{nav}</nav>{body}</main>
<footer><p><a href="/pickleball-courts-johor-bahru.html">Court prices</a> · <a href="/pickleball-jb-singapore.html">From Singapore?</a> · <a href="/clubs/">All JB clubs</a> · <a href="/venues/">Venues</a> · <a href="/tournaments/">Tournaments</a> · <a href="/awards.html">Club awards</a> · <a href="/market.html">Gear market</a> · <a href="/start.html">New to pickleball?</a></p>
<p>Pickle Kaki lists every pickleball game, court and tournament in Johor Bahru, updated every 5 minutes. It is independent and not run by Reclub, AFA, GoodPlay, SportsSync or DUPR. Page updated {datetime.datetime.now(MYT):%-d %b %Y}.</p></footer></body></html>'''


def game_rows(G):
    if not G: return '<p class="mute">No open games listed right now. New games appear here as soon as they are posted on Reclub.</p>'
    out = []
    for m in G:
        j, avg = players(m)
        lv = level(m, avg)
        fee = (' · RM%g' % m['f']) if m.get('f') is not None else ''
        du = (' · avg DUPR %s' % avg) if avg else ''
        lvl = (' · ' + lv) if lv else ''
        out.append(f'''<li><div class="t">{e(when(m["s"]))}</div><div class="b"><a href="https://reclub.co/m/{e(m["c"])}" rel="nofollow noopener" target="_blank">{e(m["n"])}</a>
<small>{e(m["v"])} · {j}/{m["cap"]} joined{fee}{du}{lvl}</small></div></li>''')
    return '<ul class="games">' + ''.join(out) + '</ul>'


def game_ld(m, org=None):
    x = {'@context': 'https://schema.org', '@type': 'SportsEvent', 'name': m['n'], 'sport': 'Pickleball', 'startDate': iso(m['s']),
         'endDate': iso(m['s'] + (m.get('du') or 120) * 60), 'eventStatus': 'https://schema.org/EventScheduled',
         'eventAttendanceMode': 'https://schema.org/OfflineEventAttendanceMode', 'url': f'https://reclub.co/m/{m["c"]}',
         'location': {'@type': 'Place', 'name': m['v'], 'address': {'@type': 'PostalAddress', 'addressLocality': 'Johor Bahru', 'addressRegion': 'Johor', 'addressCountry': 'MY'},
                      **({'geo': {'@type': 'GeoCoordinates', 'latitude': m['la'], 'longitude': m['lo']}} if m.get('la') else {})},
         'organizer': {'@type': 'SportsOrganization', 'name': org or m.get('cl') or m['v']}}
    if m.get('f') is not None:
        x['offers'] = {'@type': 'Offer', 'price': m['f'], 'priceCurrency': m.get('cu') or 'MYR', 'url': f'https://reclub.co/m/{m["c"]}', 'availability': 'https://schema.org/InStock'}
    return x


def main():
    src, out = sys.argv[1], sys.argv[2]
    D = json.load(open(src))
    now = datetime.datetime.now(MYT).timestamp()
    rate = {}
    if '--ratings' in sys.argv:
        try:
            req = urllib.request.Request(SB + 'club_ratings', data=b'{}', headers={'apikey': KEY, 'Content-Type': 'application/json'})
            rate = {r['club']: r for r in json.load(urllib.request.urlopen(req, timeout=15))}
        except Exception as x:
            print('ratings skipped:', x)
    G = sorted([m for m in D.get('meets', []) if now - 900 < m['s'] < now + 14 * 86400], key=lambda m: m['s'])
    logos = D.get('clogo', {})
    urls = [(f'{SITE}/', 'hourly'), (f'{SITE}/start.html', 'weekly'), (f'{SITE}/awards.html', 'daily'), (f'{SITE}/market.html', 'daily'), (f'{SITE}/weekly.html', 'daily'), (f'{SITE}/clubs/', 'daily'), (f'{SITE}/venues/', 'daily'), (f'{SITE}/tournaments/', 'daily')]
    for d in ('clubs', 'venues', 'tournaments'):
        os.makedirs(os.path.join(out, d), exist_ok=True)
        for f in os.listdir(os.path.join(out, d)):  # pages of clubs/venues that are gone get removed
            if f.endswith('.html'): os.remove(os.path.join(out, d, f))

    # ---------- clubs ----------
    clubs = {}  # one page per club; collab games ("A x B") go on A's page
    for m in G:
        if m.get('cl'): clubs.setdefault(short(m['cl']) or m['cl'].strip(), []).append(m)
    cl_index = []
    for name, ms in sorted(clubs.items(), key=lambda x: (-len(x[1]), x[0].lower())):
        fulls = [m['cl'] for m in ms]
        c = max(set(fulls), key=fulls.count)  # the club's own full name, as the app uses it
        s = slug(name)
        r = next((rate[f] for f in set(fulls) if f in rate), None)
        if c not in logos: c_logo = next((f for f in set(fulls) if f in logos), None)
        else: c_logo = c
        venues = sorted({m['v'] for m in ms})
        stars = f'<p class="rate">★ {float(r["avg"]):.1f} <span>from {r["n"]} player review{"s" if r["n"] > 1 else ""}{(" · " + ", ".join(r["tags"])) if r.get("tags") else ""}</span></p>' if r else ''
        logo = f'<img class="logo" src="{e(logos[c_logo])}" alt="{e(name)} logo" width="72" height="72">' if c_logo else ''
        desc = f'{name} pickleball games in Johor Bahru: {len(ms)} upcoming game{"s" if len(ms) > 1 else ""} at {", ".join(venues[:3])}. See times, spots left, levels and fees, updated every 5 minutes.'
        body = f'''<div class="hero">{logo}<div><h1>{e(name)}</h1><p class="sub">Pickleball club in Johor Bahru · plays at {e(", ".join(venues[:4]))}</p>{stars}</div></div>
<p><a class="btn" href="/#club={e(c)}">See {e(name)} live on Pickle Kaki</a></p>
<h2>Upcoming {e(name)} games</h2>{game_rows(ms)}
<h2>Where {e(name)} plays</h2><ul class="plain">{"".join(f'<li><a href="/venues/{slug(v)}.html">{e(v)}</a></li>' for v in venues)}</ul>
<p class="mute">Join games on Reclub. Spots and line-ups change quickly: the live list on Pickle Kaki updates every 5 minutes.</p>'''
        ld = [{'@context': 'https://schema.org', '@type': 'SportsOrganization', 'name': name, 'sport': 'Pickleball', 'url': f'{SITE}/clubs/{s}.html',
               'areaServed': 'Johor Bahru, Malaysia', **({'logo': logos[c_logo]} if c_logo else {}),
               **({'aggregateRating': {'@type': 'AggregateRating', 'ratingValue': float(r['avg']), 'reviewCount': r['n'], 'bestRating': 5}} if r else {})}] + [game_ld(m, name) for m in ms[:10]]
        open(os.path.join(out, 'clubs', s + '.html'), 'w').write(page(f'{name} · pickleball games in Johor Bahru | Pickle Kaki', desc, f'clubs/{s}.html', body, ld, [('Clubs', 'clubs/'), (name, '')]))
        urls.append((f'{SITE}/clubs/{s}.html', 'daily'))
        rt = (' · ★ %.1f' % float(r['avg'])) if r else ''
        cl_index.append(f'<li><a href="/clubs/{s}.html">{e(name)}</a><small>{len(ms)} upcoming game{"s" if len(ms) > 1 else ""}{rt} · {e(", ".join(venues[:2]))}</small></li>')
    open(os.path.join(out, 'clubs', 'index.html'), 'w').write(page(
        'Pickleball clubs in Johor Bahru (JB) | Pickle Kaki', f'All {len(clubs)} pickleball clubs with open games in Johor Bahru this fortnight: when they play, where, levels and reviews.', 'clubs/',
        f'<h1>Pickleball clubs in Johor Bahru</h1><p class="sub">{len(clubs)} clubs with open games in the next two weeks, busiest first.</p><ul class="list">{"".join(cl_index)}</ul>', None, [('Clubs', '')]))

    # ---------- venues ----------
    vens = {}
    for m in G:
        vens.setdefault(m['v'], {'games': [], 'la': m.get('la'), 'lo': m.get('lo'), 'book': None, 'area': None})['games'].append(m)
    for c in D.get('afa', []) + D.get('extra', []):
        v = vens.setdefault(c['n'], {'games': [], 'la': c.get('lat'), 'lo': c.get('lng'), 'book': None, 'area': None})
        v['book'], v['area'], v['src'] = c.get('book'), c.get('area'), c.get('src')
        v['la'] = v['la'] or c.get('lat'); v['lo'] = v['lo'] or c.get('lng')
    try:
        WA = json.load(open(os.path.join(out, 'venues.json'))).get('venues', [])
    except Exception:
        WA = []
    v_index = []
    for v, x in sorted(vens.items(), key=lambda x: (-len(x[1]['games']), x[0].lower())):
        s, ms = slug(v), x['games']
        cls = sorted({short(m['cl']) for m in ms if m.get('cl')})
        mp = f'https://www.google.com/maps/search/?api=1&query={x["la"]},{x["lo"]}' if x.get('la') else f'https://www.google.com/maps/search/?api=1&query={urllib.request.quote(v + " Johor Bahru")}'
        book = f'<a class="btn alt" href="{e(x["book"])}" rel="nofollow noopener" target="_blank">Book a court ({e(x.get("src") or "online")})</a> ' if x.get('book') else ''
        wa = next((w['wa'] for w in WA if any(m in v.lower() for m in w['match'])), None)
        if wa:
            msg = urllib.request.quote(f"Hi! I found you on Pickle Kaki (picklekaki.com). I'd like to book a pickleball court at {v}. Is it available?")
            book += f'<a class="btn wa" href="https://wa.me/{wa}?text={msg}" rel="nofollow noopener" target="_blank">💬 WhatsApp to book</a> '
        clubs_here = ('<h2>Clubs playing here</h2><ul class="plain">' + ''.join('<li><a href="/clubs/%s.html">%s</a></li>' % (slug(c), e(c)) for c in cls) + '</ul>') if cls else ''
        desc = f'{v}: pickleball courts in {x.get("area") or "Johor Bahru"}. {len(ms)} open game{"s" if len(ms) != 1 else ""} coming up' + (f' by {", ".join(cls[:3])}' if cls else '') + (', court booking' if x.get('book') else '') + ', directions and times.'
        body = f'''<h1>{e(v)}</h1><p class="sub">Pickleball {"courts" if x.get("book") else "venue"} in {e(x.get("area") or "Johor Bahru")}</p>
<p>{book}<a class="btn alt" href="{mp}" rel="noopener" target="_blank">Directions</a></p>
<h2>Open games at {e(v)}</h2>{game_rows(ms)}
{clubs_here}
<p><a href="/#courts">Check which courts are available today on Pickle Kaki ›</a></p>'''
        ld = [{'@context': 'https://schema.org', '@type': 'SportsActivityLocation', 'name': v, 'url': f'{SITE}/venues/{s}.html',
               'address': {'@type': 'PostalAddress', 'addressLocality': x.get('area') or 'Johor Bahru', 'addressRegion': 'Johor', 'addressCountry': 'MY'},
               **({'geo': {'@type': 'GeoCoordinates', 'latitude': x['la'], 'longitude': x['lo']}} if x.get('la') else {})}] + [game_ld(m) for m in ms[:10]]
        open(os.path.join(out, 'venues', s + '.html'), 'w').write(page(f'{v} · pickleball courts & games | Pickle Kaki', desc, f'venues/{s}.html', body, ld, [('Venues', 'venues/'), (v, '')]))
        urls.append((f'{SITE}/venues/{s}.html', 'daily'))
        v_index.append(f'<li><a href="/venues/{s}.html">{e(v)}</a><small>{e(x.get("area") or "Johor Bahru")} · {len(ms)} open game{"s" if len(ms) != 1 else ""}{" · bookable courts" if x.get("book") else ""}</small></li>')
    open(os.path.join(out, 'venues', 'index.html'), 'w').write(page(
        'Pickleball courts & venues in Johor Bahru (JB) | Pickle Kaki', f'{len(vens)} pickleball venues in Johor Bahru: open games, court booking and directions, updated every 5 minutes.', 'venues/',
        f'<h1>Pickleball courts and venues in Johor Bahru</h1><p class="sub">{len(vens)} venues with games or bookable courts.</p><ul class="list">{"".join(v_index)}</ul>', None, [('Venues', '')]))

    # ---------- tournaments ----------
    tc = D.get('tcats', {})
    reg = {'jb': 'Johor', 'kl': 'Kuala Lumpur / Selangor', 'pg': 'Penang', 'other': 'Malaysia'}
    t_rows = []
    for t in sorted(D.get('tourn', []), key=lambda t: (t[5] != 'jb', t[2])):
        tid, name, d1, d2, place, region, prize = (t + [None] * 7)[:7]
        s = f'{tid}-{slug(name)}'
        dates = d1 if d1 == d2 else f'{d1} to {d2}'
        cats = tc.get(str(tid)) or []
        def cat_li(c):
            fee = (' · ' + e(c[3])) if len(c) > 3 and c[3] else ''
            n = (' · %s/%s registered' % (c[1], c[2])) if c[1] is not None else ''
            return '<li>' + e(c[0]) + fee + n + '</li>'
        cat_html = ('<h2>Categories</h2><ul class="plain">' + ''.join(cat_li(c) for c in cats) + '</ul>') if cats else ''
        desc = f'{name}: pickleball tournament on {dates} at {place}{f", prize pool {prize}" if prize else ""}. Categories, spots left and registration link.'
        body = f'''<h1>{e(name)}</h1><p class="sub">Pickleball tournament · {e(dates)} · {e(place)}{f" · prize pool {e(prize)}" if prize else ""}</p>
<p><a class="btn" href="https://sportssync.asia/tournament/{e(tid)}" rel="nofollow noopener" target="_blank">Details &amp; registration</a> <a class="btn alt" href="/#events">More tournaments on Pickle Kaki</a></p>{cat_html}
<p class="mute">Looking for a partner? Use the partner finder on Pickle Kaki's Events tab.</p>'''
        ld = [{'@context': 'https://schema.org', '@type': 'SportsEvent', 'name': name, 'sport': 'Pickleball', 'startDate': d1, 'endDate': d2,
               'eventStatus': 'https://schema.org/EventScheduled', 'eventAttendanceMode': 'https://schema.org/OfflineEventAttendanceMode',
               'url': f'https://sportssync.asia/tournament/{tid}', 'location': {'@type': 'Place', 'name': place, 'address': {'@type': 'PostalAddress', 'addressRegion': reg.get(region, 'Malaysia'), 'addressCountry': 'MY'}}}]
        open(os.path.join(out, 'tournaments', s + '.html'), 'w').write(page(f'{name} · pickleball tournament {d1[:4]} | Pickle Kaki', desc, f'tournaments/{s}.html', body, ld, [('Tournaments', 'tournaments/'), (name, '')]))
        urls.append((f'{SITE}/tournaments/{s}.html', 'daily'))
        t_rows.append(f'<li><a href="/tournaments/{s}.html">{e(name)}</a><small>{e(dates)} · {e(place)}{f" · {e(prize)}" if prize else ""}</small></li>')
    open(os.path.join(out, 'tournaments', 'index.html'), 'w').write(page(
        'Pickleball tournaments in Johor Bahru & Malaysia | Pickle Kaki', 'Upcoming pickleball tournaments in Johor Bahru and around Malaysia: dates, venues, prize pools, categories and registration.', 'tournaments/',
        f'<h1>Upcoming pickleball tournaments</h1><p class="sub">Johor Bahru first, then the rest of Malaysia.</p><ul class="list">{"".join(t_rows)}</ul>', None, [('Tournaments', '')]))

    # ---------- guide pages: every court with prices, and pickleball in JB for Singaporeans ----------
    cfg = {}
    try:
        cfg = json.load(open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'config.json')))
    except Exception:
        pass
    seen, courts = set(), []
    for c in D.get('afa', []) + D.get('extra', []) + cfg.get('listed_venues', []):
        if c.get('id') in seen or not c.get('n'): continue
        seen.add(c.get('id')); courts.append(c)
    for x in courts:
        x['_wa'] = next((w['wa'] for w in WA if any(m in x['n'].lower() for m in w['match'])), None)
        x['_g'] = len(vens.get(x['n'], {}).get('games', []))
    def feats(c):
        f = []
        if c.get('air'): f.append('Air-conditioned')
        elif c.get('in'): f.append('Indoor')
        if c.get('out'): f.append('Outdoor')
        return f + [a for a in (c.get('am') or []) if a in ('Paddle Rental', 'Shower', 'Free Parking', 'Food', 'Proshop')][:3]
    def price(c, sgd=False):
        if c.get('pmin') is None: return 'see venue'
        a, b = c['pmin'], c.get('pmax') or c['pmin']
        rm = f'RM{a:g}' + (f'–{b:g}' if b != a else '')
        return rm + (f' (≈ S${a * RATE:.0f}' + (f'–{b * RATE:.0f}' if b != a else '') + ')' if sgd else '')
    def acts(c):
        out = f'<a href="{e(c["book"])}" rel="nofollow noopener" target="_blank">Book ({e(c.get("src") or "online")})</a>' if c.get('book') else ''
        if c.get('_wa'): out += f' · <a href="https://wa.me/{c["_wa"]}" rel="nofollow noopener" target="_blank">WhatsApp</a>'
        return out
    def vlink(c):
        s = slug(c['n'])
        return f'<a href="/venues/{s}.html">{e(c["n"])}</a>' if os.path.exists(os.path.join(out, 'venues', s + '.html')) else e(c['n'])
    def faq_html(F):
        return '<h2>Questions people ask</h2>' + ''.join(f'<h3>{e(q)}</h3><p>{a}</p>' for q, a in F)
    def faq_ld(F):
        return {'@context': 'https://schema.org', '@type': 'FAQPage', 'mainEntity': [{'@type': 'Question', 'name': q, 'acceptedAnswer': {'@type': 'Answer', 'text': re.sub('<[^>]+>', '', a)}} for q, a in F]}
    RATE = 0.30  # RM → S$, rough; shown as "≈"
    priced = [c for c in courts if c.get('pmin') is not None]
    lo = min((c['pmin'] for c in priced), default=None); hi = max((c.get('pmax') or c['pmin'] for c in priced), default=None)
    ncourts = sum(c.get('c') or 0 for c in courts)
    upd = f'{datetime.datetime.now(MYT):%-d %b %Y}'
    rows = ''.join(f'<tr><td>{vlink(c)}<small>{e(c.get("area") or "Johor Bahru")}</small></td><td class="n">{c.get("c") or "–"}</td><td>{price(c)}</td><td><small>{e(", ".join(feats(c)) or "–")}</small></td><td><small>{acts(c)}</small></td></tr>'
                   for c in sorted(courts, key=lambda c: (c.get('pmin') is None, c.get('pmin') or 0, -(c.get('c') or 0))))
    air = [c for c in courts if c.get('air')]
    big = sorted(courts, key=lambda c: -(c.get('c') or 0))[:3]
    cheap = sorted(priced, key=lambda c: c['pmin'])[:3]
    F1 = [('How much does a pickleball court cost in Johor Bahru?', f'Court rental in JB runs from about RM{lo:g} to RM{hi:g} per court per hour (checked {upd}). Off-peak daytime is cheapest; evenings and weekends cost more.' if lo is not None else 'Prices are on each venue below.'),
          ('How do I book a pickleball court in JB?', 'Most JB venues take bookings online through the AFA app, Courtsite or GoodPlay. Tap Book next to a venue above. Some also take bookings by WhatsApp.'),
          ('Which JB pickleball courts are air-conditioned?', (', '.join(e(c['n']) for c in air) + ' list air-conditioning.') if air else 'Check each venue; most JB courts are indoor halls.'),
          ('Which venue has the most courts?', ', '.join(f'{e(c["n"])} ({c["c"]} courts)' for c in big if c.get('c')) + '.'),
          ("I don't have a group. Where can I find people to play with?", f'JB clubs post open games every day: {len(G)} are listed on <a href="/">Pickle Kaki</a> for the next two weeks, with levels, fees and spots left. Join one on Reclub and the club pairs you up.')]
    body = f"""<h1>Pickleball courts in Johor Bahru: prices &amp; booking</h1>
<p class="sub">{len(courts)} venues · {ncourts} courts · from RM{lo:g}/hour · updated {upd}</p>
<p>Every pickleball venue in JB we track, with court counts, hourly prices and where to book. For courts that are free <b>right now</b>, open the <a href="/#courts">live Courts tab</a>: it shows open slots for the next few days, updated every few minutes.</p>
<p><a class="btn" href="/#courts">See available courts now</a> <a class="btn alt" href="/">Find a game to join</a></p>
<div class="tw"><table class="ct"><tr><th>Venue</th><th class="n">Courts</th><th>Price / hour</th><th>Features</th><th>Book</th></tr>{rows}</table></div>
<h2>Quick picks</h2><ul class="plain">
<li><b>Cheapest:</b> {', '.join(f'{vlink(c)} ({price(c)})' for c in cheap)}</li>
{f'<li><b>Air-conditioned:</b> {", ".join(vlink(c) for c in air)}</li>' if air else ''}
<li><b>Most courts:</b> {', '.join(f'{vlink(c)} ({c["c"]})' for c in big if c.get('c'))}</li></ul>
{faq_html(F1)}
<p class="mute">Prices come from the venues' booking pages and change with time of day; check when you book. Pickle Kaki is independent and not run by any venue or booking app.</p>"""
    open(os.path.join(out, 'pickleball-courts-johor-bahru.html'), 'w').write(page(
        'Pickleball courts in Johor Bahru (JB): prices, booking & map | Pickle Kaki',
        f'All {len(courts)} pickleball venues in Johor Bahru with prices (RM{lo:g}–{hi:g}/hour), court counts, air-con and how to book on AFA, Courtsite, GoodPlay or WhatsApp. Updated daily.',
        'pickleball-courts-johor-bahru.html', body, [faq_ld(F1)], [('Pickleball courts in JB', '')]))
    urls.append((f'{SITE}/pickleball-courts-johor-bahru.html', 'daily'))

    # Singaporeans: courts by distance from the Johor Bahru CIQ (Bangunan Sultan Iskandar), prices in RM and S$
    CIQ = (1.4627, 103.7643)
    def km(c):
        if not c.get('lat'): return None
        import math
        dy, dx = (c['lat'] - CIQ[0]) * 111.0, (c['lng'] - CIQ[1]) * 111.0 * math.cos(math.radians(CIQ[0]))
        return (dx * dx + dy * dy) ** 0.5
    near = sorted([c for c in courts if km(c) is not None], key=km)
    sg_games = [m for m in G if re.search(r'🇸🇬|\bSG\b|singapore', m['n'] + ' ' + (m.get('k') or ''), re.I)]
    rows2 = ''.join(f'<tr><td>{vlink(c)}<small>{e(c.get("area") or "")}</small></td><td class="n">{km(c):.0f} km</td><td>{price(c, True)}</td><td><small>{acts(c)}</small></td></tr>' for c in near)
    F2 = [('How far are JB pickleball courts from the Causeway?', f'The closest venues are about {km(near[0]):.0f}–{km(near[2]):.0f} km from the JB checkpoint (straight-line distance): {", ".join(e(c["n"]) for c in near[:3])}.' if len(near) > 2 else 'See the list above.'),
          ('How much is a court in Singapore dollars?', f'About S${lo * RATE:.0f}–{hi * RATE:.0f} per court per hour (RM{lo:g}–{hi:g}), so a doubles game split four ways is only a few dollars each. Conversion is approximate.' if lo is not None else 'See the list above.'),
          ('Can Singaporeans join open games in JB?', f'Yes. JB clubs post open games on Reclub and many welcome Singapore players: {len(sg_games)} upcoming games mention Singapore right now. Find them on <a href="/">Pickle Kaki</a> and join on Reclub.'),
          ('How do I book a JB court from Singapore?', 'Book online through the AFA app, Courtsite or GoodPlay (tap Book above), or WhatsApp the venue where a number is listed.')]
    body2 = f"""<h1>Pickleball in JB for Singaporeans</h1>
<p class="sub">Courts closest to the Causeway, prices in RM and S$, and open games that welcome Singapore players · updated {upd}</p>
<p>JB courts cost a fraction of Singapore prices and are much easier to book, especially in the evenings and at weekends. Here are all {len(near)} JB venues we track, closest to the JB checkpoint (CIQ) first.</p>
<p><a class="btn" href="/#courts">See available courts now</a> <a class="btn alt" href="/">Find a game to join</a></p>
<div class="tw"><table class="ct"><tr><th>Venue</th><th class="n">From CIQ</th><th>Price / hour</th><th>Book</th></tr>{rows2}</table></div>
{f'<h2>Open games that welcome Singapore players</h2>{game_rows(sg_games[:12])}' if sg_games else ''}
{faq_html(F2)}
<p class="mute">Distances are straight-line from the JB CIQ; driving takes longer at peak hours. S$ prices use roughly RM1 = S$0.30.</p>"""
    open(os.path.join(out, 'pickleball-jb-singapore.html'), 'w').write(page(
        'Pickleball in JB for Singaporeans: courts near the Causeway, prices in S$ | Pickle Kaki',
        f'Play pickleball in Johor Bahru from Singapore: {len(near)} courts sorted by distance from the JB checkpoint, prices from about S${lo * RATE:.0f}/hour, and open games that welcome Singapore players.',
        'pickleball-jb-singapore.html', body2, [faq_ld(F2)], [('Pickleball in JB for Singaporeans', '')]))
    urls.append((f'{SITE}/pickleball-jb-singapore.html', 'daily'))

    today = datetime.date.today().isoformat()
    open(os.path.join(out, 'sitemap.xml'), 'w').write('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        ''.join(f'<url><loc>{e(u)}</loc><lastmod>{today}</lastmod><changefreq>{f}</changefreq></url>\n' for u, f in urls) + '</urlset>\n')
    print(f'seo pages: {len(clubs)} clubs, {len(vens)} venues, {len(D.get("tourn", []))} tournaments, {len(urls)} urls')


if __name__ == '__main__':
    main()
