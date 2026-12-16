"""Posts today's JB games to the Telegram channel in config.json every morning (from 8am Malaysia time, once a day).
Built from docs/data.json. Needs TELEGRAM_TOKEN and the bot as a channel admin. Run: python scripts/daily_post.py [--force]"""
import datetime, json, os, re, sys, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MYT = datetime.timezone(datetime.timedelta(hours=8))
TOKEN = os.environ.get('TELEGRAM_TOKEN', '')
CHANNEL = json.load(open(os.path.join(ROOT, 'config.json'))).get('telegram_channel', '')
STATE = os.path.join(ROOT, 'state', 'daily_post.json')
SITE = 'https://oscarmyn.github.io/jb-pickle-finder'
TRAIN = re.compile(r'drill|training|coach|clinic|academy', re.I)
NONEW = re.compile(r'no\s*-?\s*newbie|no\s*beginner|❌\s*(newbie|beginner)|newbie\s*❌|not for (complete |total )?beginners|🚫\s*(newbie|beginner)', re.I)
BEGIN = re.compile(r'beginner|newbie|novice|first.?timer|all\s*levels?|open to all|everyone welcome', re.I)
esc = lambda t: str(t).replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
short = lambda n: re.sub(r'\s+x\s+.*$', '', re.split(r'[@|(]', n or '')[0], flags=re.I).strip()


def hm(t):
    d = datetime.datetime.fromtimestamp(t, MYT)
    return f"{d.hour % 12 or 12}{':%02d' % d.minute if d.minute else ''}{'am' if d.hour < 12 else 'pm'}"


def build(data, now):
    today = datetime.datetime.fromtimestamp(now, MYT).date()
    end = datetime.datetime.combine(today + datetime.timedelta(days=1), datetime.time(), MYT).timestamp()
    G = []
    for m in data.get('meets', []):
        if not (now - 600 < m['s'] < end):
            continue
        ps = [p.split('|') for p in (m.get('p') or '').split('~') if p]
        j = sum(1 for p in ps if p[1:2] == ['1'])
        ds = [float(p[2]) for p in ps if p[1:2] == ['1'] and len(p) > 2 and p[2]]
        G.append({**m, 'j': j, 'left': max(0, m['cap'] - j), 'avg': sum(ds) / len(ds) if len(ds) >= 3 else None,
                  'ph': m['f'] / (m['du'] / 60) if m.get('f') is not None and m.get('du') else None})
    if not G:
        return None
    social = [g for g in G if not TRAIN.search(g['n'])]
    line = lambda g, extra='': f"<b>{hm(g['s'])}</b> {esc(short(g.get('cl') or g['v']))} · {g['j']}/{g['cap']}{extra}\n  reclub.co/m/{g['c']}"
    h = datetime.datetime.fromtimestamp(now, MYT).hour
    L = [f"🏓 <b>{'Good morning' if h < 12 else 'Good afternoon'}, JB! Pickleball today</b> ({today:%a %-d %b})", '',
         f"<b>{len(G)} games</b> · {sum(g['j'] for g in G)} players already in · {sum(g['left'] for g in G)} spots open"]
    wx = (((data.get('weather') or {}).get('towns') or {}).get('Johor Bahru') or {}).get('d', {}).get(today.isoformat())
    if wx:
        L.append(f"{'🌧️' if max(x[1] for x in wx[1:]) >= 2 else '☀️'} Weather: afternoon {wx[1][0]}, night {wx[2][0]}" + (' (indoor courts are your friend!)' if wx[2][1] >= 2 else ''))
    busy = sorted(social, key=lambda g: -g['j'])[:3]
    if busy:
        L += ['', '🔥 <b>Busiest</b>'] + [line(g, ' (full, waitlist)' if not g['left'] else '') for g in busy]
    used = {g['c'] for g in busy}
    pick = lambda L, n: [used.add(g['c']) or g for g in [g for g in L if g['c'] not in used][:n]]
    last = pick([g for g in sorted(social, key=lambda g: g['left']) if 0 < g['left'] <= 3 and g['j'] >= 6], 3)
    if last:
        L += ['', '⏰ <b>Last few spots</b>'] + [line(g, f" ({g['left']} left)") for g in last]
    beg = pick([g for g in sorted(social, key=lambda g: -g['j']) if BEGIN.search(g['n']) and not NONEW.search(g['n']) and g['left']], 3)
    if beg:
        L += ['', '🌱 <b>Beginner-friendly</b>'] + [line(g) for g in beg]
    value = pick(sorted([g for g in social if g['ph'] is not None and g['left'] and g['j'] >= 4], key=lambda g: g['ph']), 2)
    if value:
        L += ['', '💰 <b>Best value</b>'] + [line(g, ' · free' if g['ph'] == 0 else f" · ~RM{g['ph']:.1f}/h") for g in value]
    soon = [c for c in data.get('comps', []) if c.get('rg') in ('jb', 'jo', 'bp', 'kg') and c.get('rd') and now < c['rd'] < now + 4 * 86400]
    if soon:
        L += ['', '🏆 <b>Registration closing soon</b>'] + [f"• {esc(c['n'][:60])} (closes {datetime.datetime.fromtimestamp(c['rd'], MYT):%a %-d %b})\n  reclub.co/c/{c['id']}" for c in soon[:2]]
    L += ['', f"All games &amp; courts: {SITE}", 'Ask me anything: @jbpicklefinder_bot 🤖']
    return '\n'.join(L)


def main():
    now_dt = datetime.datetime.now(MYT)
    if not (TOKEN and CHANNEL):
        return print('daily post: no channel set up')
    try:
        done = json.load(open(STATE)).get('day')
    except Exception:
        done = None
    if '--force' not in sys.argv and (not 8 <= now_dt.hour < 13 or done == now_dt.date().isoformat()):
        return
    text = build(json.load(open(os.path.join(ROOT, 'docs', 'data.json'))), now_dt.timestamp())
    if text:
        req = urllib.request.Request(f'https://api.telegram.org/bot{TOKEN}/sendMessage', headers={'Content-Type': 'application/json'},
                                     data=json.dumps({'chat_id': CHANNEL, 'text': text[:4000], 'parse_mode': 'HTML', 'disable_web_page_preview': True}).encode())
        urllib.request.urlopen(req, timeout=60).read()
        print('daily post: sent to', CHANNEL)
    json.dump({'day': now_dt.date().isoformat()}, open(STATE, 'w'))


if __name__ == '__main__':
    try:
        main()
    except Exception as e:  # never stops the data updates
        print('daily post failed:', repr(e)[:200])
