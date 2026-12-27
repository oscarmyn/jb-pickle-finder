"""Makes the ready-to-share pictures and captions (docs/post.html) without opening the website, for the marketing agent.
Run: python scripts/marketing_pack.py OUTDIR [--awards awards.json]
Writes games-today.png, games-tomorrow.png, courts-today.png, courts-tomorrow.png, events.png, awards.png (the ones that have
something to show) and pack.json with each caption in English, BM and Chinese. Posts nothing anywhere."""
import base64, functools, http.server, io, json, os, sys, tarfile, threading, urllib.request
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = 'https://raw.githubusercontent.com/oscarmyn/jb-pickle-finder/site/data.json'
QR = 'https://registry.npmjs.org/qrcode-generator/-/qrcode-generator-1.4.4.tgz'
get = lambda u: urllib.request.urlopen(u, timeout=60).read()


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def main():
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    aw = open(sys.argv[sys.argv.index('--awards') + 1], encoding='utf-8').read() if '--awards' in sys.argv else '{}'
    data = get(DATA).decode()
    with tarfile.open(fileobj=io.BytesIO(get(QR))) as t:
        qr = t.extractfile('package/qrcode.js').read().decode()
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=os.path.join(ROOT, 'docs')))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    pack = {'data_from': json.loads(data)['generated'], 'posts': {}}
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page()
        pg.route('https://raw.githubusercontent.com/**', lambda r: r.fulfill(content_type='application/json', body=data))
        pg.route('https://*.supabase.co/**', lambda r: r.fulfill(content_type='application/json', body=aw))
        pg.route('https://cdn.jsdelivr.net/**', lambda r: r.fulfill(content_type='text/javascript', body=qr))
        pg.goto(f'http://127.0.0.1:{srv.server_port}/post.html?ref=agent')
        pg.wait_for_function("document.getElementById('pic').src.startsWith('blob:')", timeout=60000)
        for kind, days in (('games', (0, 1)), ('courts', (0, 1)), ('events', (0,)), ('awards', (0,))):
            for d in days:
                res = pg.evaluate("""async ([k, d]) => { st.k = k; st.d = d; st.l = 'en'; await show();
                  const c = {}; for (const l of ['en', 'ms', 'zh']) { st.l = l; c[l] = caption(); } st.l = 'en';
                  const u = await new Promise(o => { const f = new FileReader(); f.onload = () => o(f.result); f.readAsDataURL(blob); });
                  return { c, u }; }""", [kind, d])
                if not res['c']['en']:
                    continue
                name = kind + ('' if len(days) == 1 else '-today' if d == 0 else '-tomorrow')
                with open(os.path.join(out, name + '.png'), 'wb') as f:
                    f.write(base64.b64decode(res['u'].split(',')[1]))
                pack['posts'][name] = res['c']
        b.close()
    with open(os.path.join(out, 'pack.json'), 'w', encoding='utf-8') as f:
        json.dump(pack, f, ensure_ascii=False, indent=1)
    print('made:', ', '.join(pack['posts']))


if __name__ == '__main__':
    main()
