"""Posts the weekly summary (text + picture from weekly.html) to the Telegram channel in config.json, once a week,
on Monday from 9am Malaysia time. Needs TELEGRAM_TOKEN, and the bot added to the channel as an admin.
Run: python scripts/weekly_post.py [--force]"""
import asyncio, base64, datetime, json, os, re, sys, uuid, urllib.request
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MYT = datetime.timezone(datetime.timedelta(hours=8))
TOKEN = os.environ.get('TELEGRAM_TOKEN', '')
CHANNEL = json.load(open(os.path.join(ROOT, 'config.json'))).get('telegram_channel', '')
STATE = os.path.join(ROOT, 'state', 'weekly_post.json')


def html(t):  # WhatsApp-style *bold* / _italic_ to Telegram HTML
    t = t.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
    t = re.sub(r'(^|[\s(>])\*([^*\n]+)\*(?=[\s).,!?:;]|$)', r'\1<b>\2</b>', t, flags=re.M)
    return re.sub(r'(^|[\s(>])_([^_\n]+)_(?=[\s).,!?:;]|$)', r'\1<i>\2</i>', t, flags=re.M)


def tg(method, fields, file=None):
    if file:
        b = uuid.uuid4().hex
        body = b''.join(f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields.items())
        body += f'--{b}\r\nContent-Disposition: form-data; name="photo"; filename="week.png"\r\nContent-Type: image/png\r\n\r\n'.encode() + file + f'\r\n--{b}--\r\n'.encode()
        req = urllib.request.Request(f'https://api.telegram.org/bot{TOKEN}/{method}', data=body, headers={'Content-Type': 'multipart/form-data; boundary=' + b})
    else:
        req = urllib.request.Request(f'https://api.telegram.org/bot{TOKEN}/{method}', data=json.dumps(fields).encode(), headers={'Content-Type': 'application/json'})
    return json.loads(urllib.request.urlopen(req, timeout=60).read())


async def grab():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={'width': 420, 'height': 900})
        await pg.goto('https://oscarmyn.github.io/jb-pickle-finder/weekly.html', wait_until='domcontentloaded')
        await pg.wait_for_function("document.getElementById('img') && document.getElementById('img').src.startsWith('blob:')", timeout=60000)
        text = await pg.inner_text('#txt')
        img = await pg.evaluate("fetch(document.getElementById('img').src).then(r=>r.blob()).then(b=>new Promise(ok=>{const f=new FileReader();f.onload=()=>ok(f.result.split(',')[1]);f.readAsDataURL(b)}))")
        await b.close()
        return text, base64.b64decode(img)


def main():
    force = '--force' in sys.argv
    now = datetime.datetime.now(MYT)
    week = now.strftime('%G-W%V')
    if not (TOKEN and CHANNEL):
        return print('weekly post: no channel set up')
    try:
        done = json.load(open(STATE)).get('week')
    except Exception:
        done = None
    if not force and (now.weekday() != 0 or not 9 <= now.hour < 13 or done == week):
        return
    text, img = asyncio.run(grab())
    text = text.strip()
    if len(text) <= 1000:
        tg('sendPhoto', {'chat_id': CHANNEL, 'caption': html(text), 'parse_mode': 'HTML'}, img)
    else:
        tg('sendPhoto', {'chat_id': CHANNEL, 'caption': html(text.split('\n')[0])}, img)
        tg('sendMessage', {'chat_id': CHANNEL, 'text': html(text)[:4000], 'parse_mode': 'HTML', 'disable_web_page_preview': True})
    json.dump({'week': week, 'at': int(now.timestamp())}, open(STATE, 'w'))
    print('weekly post: sent to', CHANNEL)


if __name__ == '__main__':
    try:
        main()
    except Exception as e:  # never stops the data updates
        print('weekly post failed:', repr(e)[:200])
