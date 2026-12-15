"""Sends the alerts people set on the site, after each data update.

For each alert still waiting:
  game  - fires when the watched Reclub game has a free spot (confirmed players < capacity)
  court - fires when the venue has `need` courts free for the whole chosen time on that day
Each alert fires once. Alerts for games that have started, or days that have passed, are removed.

Needs three settings (skips quietly if any is missing):
  SUPABASE_URL, SUPABASE_SERVICE_KEY (GitHub secret), VAPID_PRIVATE_KEY (GitHub secret)
"""
import json
import re, os, sys, time, datetime as dt
import urllib.request, urllib.error, urllib.parse

URL = os.environ.get('SUPABASE_URL', '').rstrip('/')
KEY = os.environ.get('SUPABASE_SERVICE_KEY', '')
VAPID = os.environ.get('VAPID_PRIVATE_KEY', '')
WA_TOKEN = os.environ.get('WA_TOKEN', '')  # WhatsApp bot token, for 'watch' messages
SITE = 'https://oscarmyn.github.io/jb-pickle-finder/'
MYT = dt.timezone(dt.timedelta(hours=8))


def api(method, path, body=None):
    req = urllib.request.Request(f'{URL}/rest/v1/{path}', method=method,
                                 data=None if body is None else json.dumps(body).encode(),
                                 headers={'apikey': KEY, 'Content-Type': 'application/json', 'Prefer': 'return=minimal',
                                          # old-style keys (JWTs) also go in Authorization; new sb_secret_ keys only in apikey
                                          **({'Authorization': f'Bearer {KEY}'} if KEY.startswith('eyJ') else {})})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            txt = r.read()
            return json.loads(txt) if txt else None
    except urllib.error.HTTPError as e:  # say why the database refused
        raise RuntimeError(f'{method} {path.split("?")[0]}: HTTP {e.code} {e.read()[:200].decode(errors="replace")}') from None


def slot_min(t):  # '08:00 AM' -> minutes after midnight
    h, m = map(int, t[:5].split(':'))
    pm = t.strip().upper().endswith('PM')
    return (h % 12 + (12 if pm else 0)) * 60 + m


def free_courts(venue, day, start, end):
    """Fewest free courts across [start, end) on that day, or None if unknown."""
    raw = (venue.get('d') or {}).get(day)
    if not raw:
        return None
    t0, s = raw.split('|')
    t0 = slot_min(t0)
    worst = None
    for m in range(start, end, 30):
        i = (m - t0) // 30
        if i < 0 or i >= len(s) or s[i] == '.':
            return None
        n = int(s[i], 36)
        worst = n if worst is None else min(worst, n)
    return worst


def hm(m):
    h, mm = divmod(m % 1440, 60)
    return f"{h % 12 or 12}{':%02d' % mm if mm else ''}{'am' if h < 12 else 'pm'}"


def status(**kw):  # published with the next update as alerts.json, so it's easy to check alerts are running
    kw['at'] = int(time.time())
    json.dump(kw, open('docs/alerts.json', 'w'))


def whatsapp_watches(data, now):
    """Messages people who asked the WhatsApp bot to watch a full game, when a spot opens.
    WhatsApp only allows free replies within 24 hours of the person's last message, so older watches are dropped."""
    if not (URL and KEY and WA_TOKEN):
        return 'not set up'
    try:
        rows = api('GET', 'wa_watches?select=*&limit=2000') or []
    except Exception as e:
        return 'table missing' if '404' in str(e) or '42P01' in str(e) else 'error'
    games = {m['c']: m for m in data.get('meets', [])}
    sent = dropped = 0
    for w in rows:
        g = games.get(w['code'])
        last = dt.datetime.fromisoformat(w['last_msg'].replace('Z', '+00:00')).timestamp()
        if not g or g['s'] <= now or now - last > 23.8 * 3600:
            api('DELETE', f"wa_watches?id=eq.{w['id']}"); dropped += 1; continue
        joined = sum(1 for p in (g.get('p') or '').split('~') if p.split('|')[1:2] == ['1'])
        if joined >= g['cap']:
            continue
        left = g['cap'] - joined
        when = dt.datetime.fromtimestamp(g['s'], MYT)
        body = (f"🎉 A spot opened: *{g['n'].strip()[:60]}*\n{when:%a %-d %b}, {hm(when.hour * 60 + when.minute)} at {g['v']} · "
                f"{joined}/{g['cap']} joined ({left} spot{'s' if left > 1 else ''} open)\nJoin quickly: reclub.co/m/{g['c']}")
        to = {'to': w['who']} if w['who'].isdigit() else {'recipient': w['who']}
        req = urllib.request.Request(f"https://graph.facebook.com/v25.0/{w['phone_id']}/messages", method='POST',
                                     data=json.dumps({'messaging_product': 'whatsapp', 'recipient_type': 'individual', **to,
                                                      'type': 'text', 'text': {'body': body, 'preview_url': False}}).encode(),
                                     headers={'Authorization': 'Bearer ' + WA_TOKEN, 'Content-Type': 'application/json'})
        try:
            urllib.request.urlopen(req, timeout=30).read(); sent += 1
        except urllib.error.HTTPError as e:
            print('whatsapp watch send failed', e.code, e.read()[:200])
        api('DELETE', f"wa_watches?id=eq.{w['id']}")
    return f'{len(rows)} waiting, {sent} sent, {dropped} ended'


def verify_reviews(now):
    """Shows a club review once its Reclub username has joined one of that club's games in the last 30 days
    (state/club_players.json, kept by collect.py); reviews that can't be checked within 2 days are removed."""
    try:
        rows = api('GET', 'reviews?verified=eq.false&select=id,club,username,created_at&limit=1000') or []
    except Exception:
        return 'not set up'
    try:
        cp = json.load(open(os.path.join('state', 'club_players.json')))
    except Exception:
        cp = {}
    ok = gone = 0
    for rv in rows:
        if rv['username'].lower() in cp.get(rv['club'], {}):
            api('PATCH', f"reviews?id=eq.{rv['id']}", {'verified': True}); ok += 1
        elif now - dt.datetime.fromisoformat(rv['created_at'].replace('Z', '+00:00')).timestamp() > 2 * 86400:
            api('DELETE', f"reviews?id=eq.{rv['id']}"); gone += 1
    return f'{len(rows)} to check, {ok} shown, {gone} removed'


def main():
    if not (URL and KEY and VAPID):
        status(ok=False, note='not set up: missing ' + ', '.join(n for n, v in
               [('SUPABASE_URL', URL), ('SUPABASE_SERVICE_KEY', KEY), ('VAPID_PRIVATE_KEY', VAPID)] if not v))
        print('alerts: not set up yet, skipping')
        return
    from pywebpush import webpush, WebPushException
    counts = {'sent': 0, 'dead': 0}

    def push(w, msg, keep=False):
        """Sends one notification; a one-off alert is then marked as sent, a club follow stays on."""
        sub = w.get('push_subs') or {}
        try:
            webpush({'endpoint': sub['endpoint'], 'keys': {'p256dh': sub['p256dh'], 'auth': sub['auth']}},
                    json.dumps(msg), vapid_private_key=VAPID, vapid_claims={'sub': SITE.rstrip('/')}, ttl=3600)
            if not keep:
                api('PATCH', f"watches?id=eq.{w['id']}", {'sent_at': dt.datetime.now(dt.timezone.utc).isoformat()})
            counts['sent'] += 1
        except WebPushException as e:
            code = getattr(e.response, 'status_code', None)
            if code in (404, 410):  # the phone unsubscribed or the app was removed
                api('DELETE', f"push_subs?endpoint=eq.{urllib.parse.quote(sub['endpoint'], safe='')}"); counts['dead'] += 1
            else:
                print('alerts: push failed', code, str(e)[:200])

    data = json.load(open('docs/data.json'))
    games = {m['c']: m for m in data.get('meets', [])}
    venues = {str(v['id']): v for v in data.get('afa', []) + data.get('extra', [])}
    now = time.time()
    today = dt.datetime.now(MYT).date().isoformat()

    watches = api('GET', 'watches?sent_at=is.null&select=*,push_subs(endpoint,p256dh,auth)&limit=5000') or []
    # new games per club since the last check (state/club_seen.json); a club seen for the first time counts nothing as new
    seen_path = os.path.join('state', 'club_seen.json')
    try:
        seen = json.load(open(seen_path))
    except Exception:
        seen = None
    by_club = {}
    for m in data.get('meets', []):
        if m.get('cl'):
            by_club.setdefault(m['cl'], []).append(m)
    new_by_club = {c: [m for m in ms if m['c'] not in set(seen.get(c, []))] if seen is not None and c in seen else [] for c, ms in by_club.items()}
    sent = gone = dead = 0
    # last-minute spots: what each 'soon' alert has already been told about (state/soon_sent.json)
    soon_path = os.path.join('state', 'soon_sent.json')
    try:
        soon_sent = json.load(open(soon_path))
    except Exception:
        soon_sent = {}
    hour = dt.datetime.now(MYT).hour
    for w in watches:
        msg = None
        if w['kind'] == 'soon':  # a game starting in 20 min to 3 hours has spots (near the person's DUPR if they gave one)
            rec = soon_sent.setdefault(str(w['id']), {'last': 0, 'games': []})
            if not (8 <= hour < 22) or now - rec['last'] < 2 * 3600:
                continue
            try:
                me = float(w['target'])
            except (TypeError, ValueError):
                me = None
            best = None
            for g in data.get('meets', []):
                if not (now + 20 * 60 <= g['s'] <= now + 3 * 3600) or g['c'] in rec['games']:
                    continue
                if re.search(r'drill|training|coach|clinic|academy', g['n'], re.I):
                    continue
                ps = [p.split('|') for p in (g.get('p') or '').split('~') if p]
                joined = sum(1 for p in ps if p[1:2] == ['1'])
                if joined >= g['cap'] or joined < 4:
                    continue
                ds = sorted(float(p[2]) for p in ps if p[1:2] == ['1'] and len(p) > 2 and p[2])
                if me is not None:
                    if me < 2.6 and re.search(r'no\s*-?\s*newbie|no\s*beginner|❌\s*(newbie|beginner)|not for (complete |total )?beginners', g['n'], re.I):
                        continue
                    if len(ds) >= 3 and abs(sum(ds) / len(ds) - me) > 0.5:
                        continue
                score = joined / g['cap']
                if best is None or score > best[0]:
                    best = (score, g, joined, ds)
            if best:
                _, g, joined, ds = best
                when = dt.datetime.fromtimestamp(g['s'], MYT)
                left = g['cap'] - joined
                push(w, {'title': f"⏱️ {left} spot{'s' if left > 1 else ''} left at {hm(when.hour * 60 + when.minute)}: {g['n'].strip()[:50]}",
                         'body': f"{g['v']} · {joined}/{g['cap']} joined" + (f" · avg DUPR {sum(ds) / len(ds):.2f}" if len(ds) >= 3 else '') + '. Tap to join on Reclub.',
                         'url': f"https://reclub.co/m/{g['c']}", 'tag': f"s-{g['c']}"}, keep=True)
                rec['last'] = now
                rec['games'] = (rec['games'] + [g['c']])[-30:]
            continue
        if w['kind'] == 'club':  # follows a club: one notification per new game, the alert stays on
            for g in sorted(new_by_club.get(w['target'], []), key=lambda m: m['s'])[:3]:
                when = dt.datetime.fromtimestamp(g['s'], MYT)
                joined = sum(1 for p in (g.get('p') or '').split('~') if p.split('|')[1:2] == ['1'])
                push(w, {'title': f"New game by {w['target']}", 'body': f"{g['n'].strip()[:70]}\n{when:%a %-d %b}, {hm(when.hour * 60 + when.minute)} at {g['v']} · {joined}/{g['cap']} joined",
                          'url': f"https://reclub.co/m/{g['c']}", 'tag': f"n-{g['c']}"}, keep=True)
            continue
        if w['kind'] == 'game':
            g = games.get(w['target'])
            if not g or g['s'] <= now:
                api('DELETE', f"watches?id=eq.{w['id']}"); gone += 1; continue
            joined = sum(1 for p in (g.get('p') or '').split('~') if p.split('|')[1:2] == ['1'])
            if joined < g['cap']:
                left = g['cap'] - joined
                when = dt.datetime.fromtimestamp(g['s'], MYT)
                msg = {'title': f"{left} spot{'s' if left > 1 else ''} open: {g['n'].strip()[:60]}",
                       'body': f"{when:%a %-d %b}, {hm(when.hour * 60 + when.minute)} at {g['v']} · {joined} of {g['cap']} joined. Tap to join on Reclub.",
                       'url': f"https://reclub.co/m/{g['c']}", 'tag': f"g-{g['c']}"}
        else:
            v = venues.get(w['target'])
            day = w['day']
            starts = dt.datetime.fromisoformat(day).replace(tzinfo=MYT) + dt.timedelta(minutes=w['start_min'])
            if not v or day < today or starts.timestamp() <= now:
                api('DELETE', f"watches?id=eq.{w['id']}"); gone += 1; continue
            n = free_courts(v, day, w['start_min'], w['end_min'])
            if n is not None and n >= (w['need'] or 1):
                d = dt.date.fromisoformat(day)
                msg = {'title': f"Court available: {v['n']}",
                       'body': f"{n} court{'s' if n > 1 else ''} available {d:%a %-d %b}, {hm(w['start_min'])}–{hm(w['end_min'])}. Tap to book on {v.get('src', 'AFA')}.",
                       'url': v.get('book') or SITE, 'tag': f"c-{v['id']}-{day}-{w['start_min']}"}
        if msg:
            push(w, msg)
    json.dump({c: [m['c'] for m in ms] for c, ms in by_club.items()}, open(seen_path, 'w'))
    live_ids = {str(w['id']) for w in watches if w['kind'] == 'soon'}
    json.dump({k: v for k, v in soon_sent.items() if k in live_ids}, open(soon_path, 'w'))
    wa = whatsapp_watches(data, now)
    rv = verify_reviews(now)
    sent, dead = counts['sent'], counts['dead']
    status(ok=True, waiting=len(watches) - gone, sent=sent, expired=gone, phones_gone=dead, whatsapp=wa, reviews=rv)
    print(f'alerts: {len(watches)} waiting, {sent} sent, {gone} expired, {dead} phones gone; whatsapp: {wa}; reviews: {rv}')


if __name__ == '__main__':
    try:
        main()
    except Exception as e:  # alerts must never stop the data updates
        print('alerts: error', repr(e)[:300], file=sys.stderr)
        try:
            status(ok=False, note='error: ' + repr(e)[:200].replace(KEY, '***') if KEY else repr(e)[:200])
        except Exception:
            pass
