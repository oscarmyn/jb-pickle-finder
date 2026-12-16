# JB Pickle Finder

A website for pickleball players in Johor Bahru:

- **Games**: every upcoming Reclub game in JB for the next 7 days (Singapore venues excluded), with a level label and the average DUPR of the players who joined.
- **Tournaments**: Malaysian tournaments from SportsSync, grouped by region (Johor Bahru, Batu Pahat, Kluang, Melaka, KL & Selangor, Penang, Pahang, Terengganu).
- **Courts**: free court slots for the next 7 days at JB venues on AFA and GoodPlay (`goodplay_venues` in `config.json`), with prices and facilities from each venue's listing. Venues whose booking site hides availability behind a human check (Courtsite) are listed with their details and booking link (`listed_venues`).
- **Players**: JB players ranked by doubles or singles DUPR, as linked on their Reclub profiles.
- **Reclub comps**: Reclub competitions in Malaysia. Reclub has no public list of upcoming ones, so this shows those linked in JB game posts, those in `competitions.txt`, and any starting in the next day or two (from Reclub's sitemap). Add a competition by pasting its link into `competitions.txt`.

## How it updates

`.github/workflows/refresh.yml` starts `scripts/loop.sh`, which runs `collect.py` every 15 minutes for up to about 1h50 and publishes after each update. Scheduled starts twice an hour (7am to midnight Malaysia time) keep a run going, so late or skipped GitHub starts don't leave gaps. Each update picks how much to do:

| Run | When | What it refreshes |
|---|---|---|
| quick | every 5 minutes between the others | who joined the games starting in the next 36 hours (nothing else) |
| live | every 15 minutes | who joined each game, spots left, waitlist, AFA court slots |
| scan | about every hour | also newly posted games; tournaments every 4 hours |
| full | once a day from 7am | also every club JB players belong to, and every player's DUPR |

New players' DUPR is looked up as soon as they join; everyone's DUPR is re-checked daily.

The website and the collector's memory (`state/`) are published to the `site` branch, which is replaced on every update so the repository doesn't grow. The page loads its data from that branch, so it shows the newest data whichever branch GitHub Pages serves. If one source fails, the last good data for it is kept.

## Run it now

Actions tab → **Refresh data** → **Run workflow**, and pick a mode.

## Change settings

Edit `config.json`:

- `days`: how many days ahead to show
- `scan_every_min`: how often to look for new games (minutes)
- `tournaments_every_hours`: how often to refresh tournaments
- `max_km`: how far from JB centre a Reclub venue may be
- `regions`: words used to put a tournament in a region
- `afa_venues`: AFA venues to read (the id is the number in the venue's `book.afa-sports.com/?auth=` link)

## Run locally

```
pip install -r requirements.txt
python -m playwright install chromium
python collect.py --expand
python -m http.server -d docs 8000
```

## Note

The data belongs to Reclub, AFA and SportsSync. Get their permission before using it commercially, and check Malaysia's PDPA before showing player names in a paid product.

## Featured events (paid placements)

Edit `docs/featured.json`. Each item pins a SportsSync tournament whose name contains `match` to the top of Events (gold card, "Featured" and "Sponsored" labels, countdown, Share button) and shows a banner on the Games tab until `until` (YYYY-MM-DD). `tagline` is an optional short line shown on the card and banner. Changes go live about a minute after you commit; no data refresh is needed.

## Install and alerts

- The site can be installed to the home screen (`docs/manifest.webmanifest`, `docs/sw.js`, `docs/icons/`). On iPhone it's Share > Add to Home Screen.
- Alerts: "Tell me when a spot opens" on full games, and "Alert me if N free" on courts. The phone's choices are stored in Supabase
  (`supabase/setup.sql`, run once in the SQL editor). After every update, `notify.py` checks the waiting alerts against the new data and
  sends the ones that came true, once each. iPhone needs the Home Screen app (iOS 16.4+).
- Settings: `SB_URL`, `SB_KEY` (the public anon key) and `VAPID` (public key) at the top of the alerts code in `docs/index.html`;
  repository secrets `SUPABASE_SERVICE_KEY` and `VAPID_PRIVATE_KEY` for the updater. The bell buttons stay hidden until `SB_KEY` is filled in.

## Visitor and click counts

`supabase/stats.sql` (run once in the SQL editor) adds an anonymous `events` table with `track` and `stats` functions.
The site records visits, tabs opened and taps on Join on Reclub, Book, Directions, events, featured events, shares and alerts.
Visitors carry a random code that changes every day; no names or IP addresses. Totals: `stats.html`.
Open the site once with `?notrack` at the end of the address and that phone or browser is never counted (for yourself).

## Club colours

Every host club gets its own colour (worked out from its name, so it never changes): a tag on each game card and a stripe down the card's left edge.
Tapping a club's tag shows only that club's games. Paid "featured club" highlights go in `clubs` in `docs/featured.json`.

## WhatsApp bot

The bot runs as a Supabase Edge Function (`supabase/functions/whatsapp/index.ts`, deployed as `swift-task`). The site promotes it with a
card on Games, a line on Courts and a footer link, plus a printable QR poster (`docs/whatsapp.html`). These show only when
`bot.live` is true in `docs/featured.json`; add `?bot` to the site address to preview them before that.

## Watchdog

`.github/workflows/watchdog.yml` runs hourly from 8am to midnight (Malaysia time). If the data is more than 45 minutes old and no
update is running, it starts the updater; if the data is more than 90 minutes old it fails, so GitHub emails the repository owner.

## How the WhatsApp bot talks (keep this for every change)

- Sound like a friendly local player, not a database: short, warm, a little playful, emojis used lightly (one or two per message).
- Answer the actual question first. Opinion questions ("is X good?", "which should I join?") get an opinion with reasons, not a raw list.
- Never reply with nothing useful: if unsure, say so kindly and suggest two or three things to try.
- Reply to chit-chat (thanks, hello, how are you, jokes, complaints) like a person, in the language used (English, Malay, Chinese).
- Keep lists short (top 3 to 8) and point to the website or Reclub for the full list.
