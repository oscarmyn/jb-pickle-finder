-- JB Pickle Finder: history of past games. Paste into Supabase > SQL Editor > New query, press Run. Safe to run again.
-- The updater saves each JB game once it starts (its final line-up), so club stats build up over time.
-- Rows older than 12 months are removed by the updater.

create table if not exists game_history (
  code        text primary key,      -- Reclub game code
  club        text,
  venue       text,
  title       text,
  starts_at   timestamptz not null,
  minutes     int,
  cap         int,
  fee         numeric,
  joined      int,                   -- confirmed players at start time
  waiting     int,                   -- waitlisted or asked to join
  dupr_mid    numeric,               -- middle DUPR of confirmed players who have one
  players     jsonb,                 -- [{n: name, u: reclub username, d: dupr, st: status}]
  archived_at timestamptz not null default now()
);
create index if not exists game_history_club on game_history (club, starts_at desc);
create index if not exists game_history_start on game_history (starts_at desc);
alter table game_history enable row level security;
grant select, insert, update, delete on game_history to service_role;

-- Per club, last `days` days: number of games, average players, how full, middle level, last game. Club totals only.
create or replace function club_history(days int default 30)
returns table (club text, games bigint, avg_joined numeric, avg_fill numeric, avg_dupr numeric, total_players bigint, last_game timestamptz)
language sql security definer set search_path = public as $$
  select club, count(*), round(avg(joined), 1), round(avg(case when cap > 0 then joined::numeric / cap end), 2),
         round(avg(dupr_mid), 2), sum(joined), max(starts_at)
  from game_history
  where starts_at > now() - make_interval(days => least(greatest(days, 1), 365)) and club is not null
  group by club;
$$;

-- One club's games over the last `days` days (date, players, capacity), for trends.
create or replace function club_games(c text, days int default 60)
returns table (starts_at timestamptz, title text, venue text, joined int, cap int, dupr_mid numeric)
language sql security definer set search_path = public as $$
  select starts_at, title, venue, joined, cap, dupr_mid from game_history
  where club = c and starts_at > now() - make_interval(days => least(greatest(days, 1), 365))
  order by starts_at desc limit 200;
$$;

revoke all on function club_history(int), club_games(text, int) from public;
grant execute on function club_history(int), club_games(text, int) to anon, authenticated;
