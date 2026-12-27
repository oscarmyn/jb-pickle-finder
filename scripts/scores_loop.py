"""Live scores of today's tournaments, about twice a minute, while the main updater is busy with everything else.
Started by scripts/loop.sh. Reads SportsSync's public pages and publishes scores.json alone on the "scores" branch."""
import asyncio, json, os, shutil, subprocess, sys, tempfile, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import collect  # noqa: E402
from playwright.async_api import async_playwright  # noqa: E402

EVERY = 25          # seconds between score updates while matches are on
BOARD_EVERY = 300   # standings and results


def publish(data):
    d = tempfile.mkdtemp()
    try:
        # GitHub's file server keeps each address for 5 minutes, so every 30 seconds has its own file: s/<unix time / 30>.json.
        # A few are written ahead for the time until the next publish; scores.json is the fallback.
        os.mkdir(os.path.join(d, 's'))
        slot = int(time.time()) // 30
        for name in ['scores'] + [f's/{n}' for n in range(slot - 2, slot + 4)]:
            with open(os.path.join(d, name + '.json'), 'w', encoding='utf-8') as f:
                json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
        url = f"https://x-access-token:{os.environ['GITHUB_TOKEN']}@github.com/{os.environ['GITHUB_REPOSITORY']}.git"
        for c in (['init', '-q', '-b', 'scores'], ['add', '-A'],
                  ['-c', 'user.name=jb-pickle-finder-bot', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com', 'commit', '-qm', 'Scores'],
                  ['push', '-q', '--force', url, 'scores']):
            subprocess.run(['git', *c], cwd=d, check=True, capture_output=True, timeout=60)
    finally:
        shutil.rmtree(d, ignore_errors=True)


async def main():
    live, board_at, last = {}, 0, None
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        while True:
            wait = 600
            try:
                data = collect.load(os.path.join(collect.DOCS, 'data.json'), {})
                hour = time.gmtime(time.time() + 8 * 3600).tm_hour
                if hour >= 8 and data.get('tourn'):
                    board = time.time() - board_at > BOARD_EVERY
                    ctx = await browser.new_context(user_agent=collect.UA, locale='en-MY', timezone_id='Asia/Kuala_Lumpur')
                    ctx.set_default_timeout(60000)
                    try:
                        live = await collect.tourn_live(ctx, data['tourn'] + collect.past_tourn(data.get('tpast', []) + data['tourn']), live or data.get('tlive'), board)
                    finally:
                        await ctx.close()
                    if board:
                        board_at = time.time()
                    if live:
                        wait = EVERY if any(not v.get('done') for v in live.values()) else 300
                    now = json.dumps({k: {**v, 'at': 0} for k, v in live.items()})
                    if live or last not in (None, now):
                        await asyncio.to_thread(publish, {'at': int(time.time()), 'live': live})
                    last = now
            except Exception as e:  # never let one bad round end the loop
                print('scores:', type(e).__name__, str(e)[:150].replace(os.environ.get('GITHUB_TOKEN') or '\0', '***'), flush=True)
                wait = 120
            await asyncio.sleep(wait)


if __name__ == '__main__':
    asyncio.run(main())
