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
TG_TOKEN = os.environ.get('TELEGRAM_TOKEN', '')  # Telegram bot token, for Telegram alerts
WA_TOKEN = os.environ.get('WA_TOKEN', '')  # WhatsApp bot token, for 'watch' messages
SITE = 'https://picklekaki.com/'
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


def tg_send(chat, html, buttons=None):
    body = {'chat_id': chat, 'text': html[:4000], 'parse_mode': 'HTML', 'disable_web_page_preview': True}
    if buttons:
        body['reply_markup'] = {'inline_keyboard': buttons}
    req = urllib.request.Request(f'https://api.telegram.org/bot{TG_TOKEN}/sendMessage', method='POST',
                                 data=json.dumps(body).encode(),
                                 headers={'Content-Type': 'application/json'})
    try:
        urllib.request.urlopen(req, timeout=30).read()
        return True
    except urllib.error.HTTPError as e:
        body = e.read()[:200]
        print('telegram send failed', e.code, body)
        return 'blocked' if e.code == 403 else False


def telegram_alerts(data, now, new_by_club):
    """Telegram alerts (tg_subs): a spot opens in a full game, new games from a followed club, and a reminder
    1 hour before each game a Reclub username joined. Telegram has no 24-hour limit, so these stay on until stopped."""
    if not (URL and KEY and TG_TOKEN):
        return 'not set up'
    try:
        rows = api('GET', 'tg_subs?select=*&limit=5000') or []
    except Exception as e:
        return 'table missing' if '404' in str(e) or '42P01' in str(e) else 'error'
    esc = lambda t: str(t).replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
    games = {m['c']: m for m in data.get('meets', [])}
    rem_path = os.path.join('state', 'tg_reminded.json')
    try:
        reminded = json.load(open(rem_path))
    except Exception:
        reminded = {}
    joined_of = lambda g: sum(1 for p in (g.get('p') or '').split('~') if p.split('|')[1:2] == ['1'])
    when_of = lambda g: dt.datetime.fromtimestamp(g['s'], MYT)
    rate_path = os.path.join('state', 'tg_rate.json')
    try:
        rate_state = json.load(open(rate_path))
    except Exception:
        rate_state = {}
    to_rate, asked = rate_state.get('games', {}), rate_state.get('asked', {})
    sent = 0
    for w in rows:
        res, done = None, False
        if w['kind'] == 'game':
            g = games.get(w['target'])
            if not g or g['s'] <= now:
                done = True
            elif joined_of(g) < g['cap']:
                j, wh = joined_of(g), when_of(g)
                res = tg_send(w['chat'], f"🎉 <b>A spot opened!</b>\n{esc(g['n'].strip()[:70])}\n{wh:%a %-d %b}, {hm(wh.hour * 60 + wh.minute)} · {esc(g['v'])}\n"
                                         f"{j}/{g['cap']} joined. Grab it quick: reclub.co/m/{g['c']}")
                done = True
        elif w['kind'] == 'club':
            new = sorted(new_by_club.get(w['target'], []), key=lambda m: m['s'])[:3]
            if new:
                lines = [f"• {when_of(g):%a %-d %b}, {hm(when_of(g).hour * 60 + when_of(g).minute)}: {esc(g['n'].strip()[:55])}\n  reclub.co/m/{g['c']}" for g in new]
                res = tg_send(w['chat'], f"🆕 <b>New from {esc(w['target'])}</b>\n" + '\n'.join(lines))
        elif w['kind'] == 'remind':
            u = w['target'].lower()
            done_codes = set(reminded.get(str(w['id']), []))
            for g in data.get('meets', []):  # remember the games this player joined, to ask how it was afterwards
                if now < g['s'] < now + 26 * 3600 and any((p.split('|') + [''] * 5)[4].lower() == u and p.split('|')[1:2] == ['1'] for p in (g.get('p') or '').split('~') if p):
                    to_rate.setdefault(str(w['chat']), {})[g['c']] = [g['cl'], g['s'] + (g.get('du') or 120) * 60, u]
            for g in data.get('meets', []):
                if g['c'] in done_codes or not (now + 40 * 60 <= g['s'] <= now + 75 * 60):
                    continue
                me = next((p.split('|') for p in (g.get('p') or '').split('~') if p and (p.split('|') + [''] * 5)[4].lower() == u), None)
                if not me or me[1] != '1':
                    continue
                wh = when_of(g)
                res = tg_send(w['chat'], f"⏰ <b>Game in about an hour!</b>\n{esc(g['n'].strip()[:70])}\n{hm(wh.hour * 60 + wh.minute)} at {esc(g['v'])} · {joined_of(g)}/{g['cap']} joined\n"
                                         f"reclub.co/m/{g['c']}\nHave a great game 🏓")
                reminded.setdefault(str(w['id']), []).append(g['c'])
        if res is True:
            sent += 1
        if done or res == 'blocked':  # one-off alert sent / game gone, or the person blocked the bot
            api('DELETE', f"tg_subs?id=eq.{w['id']}")
    # "How was it?" the morning after (10am-9pm): one question per player at a time, the same club at most every 2 weeks
    local_h = dt.datetime.fromtimestamp(now, MYT).hour
    chats_on = {str(w['chat']) for w in rows if w['kind'] == 'remind'}
    for chat, gs in list(to_rate.items()):
        gs = {c: v for c, v in gs.items() if now - v[1] < 30 * 3600}  # forget games that ended more than a day ago
        to_rate[chat] = gs
        if chat not in chats_on or not (10 <= local_h < 21):
            continue
        done = [(c, v) for c, v in gs.items() if v[1] < now - 3600 and now - asked.get(f'{chat}|{v[0]}', 0) > 14 * 86400]
        if not done:
            continue
        code, (club, end, u) = max(done, key=lambda x: x[1][1])
        when = 'last night' if dt.datetime.fromtimestamp(end, MYT).date() < dt.datetime.fromtimestamp(now, MYT).date() else 'earlier today'
        cb = club.encode()[:52].decode('utf-8', 'ignore')
        res = tg_send(int(chat), f"🏓 How was <b>{esc(club)}</b> {when}?\nTap the stars to rate it. It helps other players pick a good game 🙏",
                      [[{'text': '⭐' * n, 'callback_data': f'rv|{n}|{cb}'} for n in (1, 2, 3)], [{'text': '⭐' * n, 'callback_data': f'rv|{n}|{cb}'} for n in (4, 5)]])
        if res is True:
            sent += 1
        for c, v in list(gs.items()):  # one question per club, then wait
            if v[0] == club:
                del gs[c]
        asked[f'{chat}|{club}'] = now
    json.dump({'games': {k: v for k, v in to_rate.items() if v}, 'asked': {k: t for k, t in asked.items() if now - t < 15 * 86400}}, open(rate_path, 'w'))
    live = {str(w['id']) for w in rows}
    json.dump({k: v[-20:] for k, v in reminded.items() if k in live}, open(rem_path, 'w'))
    return f'{len(rows)} on, {sent} sent'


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
    tg = telegram_alerts(data, now, new_by_club)
    json.dump({c: [m['c'] for m in ms] for c, ms in by_club.items()}, open(seen_path, 'w'))
    live_ids = {str(w['id']) for w in watches if w['kind'] == 'soon'}
    json.dump({k: v for k, v in soon_sent.items() if k in live_ids}, open(soon_path, 'w'))
    wa = whatsapp_watches(data, now)
    rv = verify_reviews(now)
    sent, dead = counts['sent'], counts['dead']
    status(ok=True, waiting=len(watches) - gone, sent=sent, expired=gone, phones_gone=dead, whatsapp=wa, reviews=rv, telegram=tg)
    print(f'alerts: {len(watches)} waiting, {sent} sent, {gone} expired, {dead} phones gone; whatsapp: {wa}; telegram: {tg}; reviews: {rv}')


if __name__ == '__main__':
    try:
        main()
    except Exception as e:  # alerts must never stop the data updates
        print('alerts: error', repr(e)[:300], file=sys.stderr)
        try:
            status(ok=False, note='error: ' + repr(e)[:200].replace(KEY, '***') if KEY else repr(e)[:200])
        except Exception:
            pass
