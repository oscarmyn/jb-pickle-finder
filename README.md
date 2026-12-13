# JB Pickle Finder

A website for pickleball players in Johor Bahru:

- **Games**: every upcoming Reclub game in JB for the next 7 days (Singapore venues excluded), with a level label and the average DUPR of the players who joined.
- **Tournaments**: Malaysian tournaments from SportsSync, grouped by region (Johor Bahru, Batu Pahat, Kluang, Melaka, KL & Selangor, Penang, Pahang, Terengganu).
- **Courts**: free AFA court slots for the next 7 days at JB venues.

## How it updates

`.github/workflows/refresh.yml` runs `collect.py` every 2 hours from 7am to 11pm Malaysia time. The script opens each site in a headless browser, reads the public pages, and writes `docs/data.json`. GitHub Pages serves the `docs/` folder as the website.

The 7am run also scans every club that JB players belong to, to find new clubs. Other runs only check clubs already known to have JB games (`state/clubs.json`). DUPR ratings are cached for a day (`state/dupr_cache.json`).

If one source fails (for example a site is down), the last good data for that source is kept.

## Run it now

Actions tab → **Refresh data** → **Run workflow**. Tick "Also scan every club" for a full scan.

## Change settings

Edit `config.json`:

- `days`: how many days ahead to show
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
