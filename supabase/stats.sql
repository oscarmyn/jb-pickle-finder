-- JB Pickle Finder: anonymous visit and click counts. Paste into Supabase > SQL Editor > New query, press Run. Safe to run again.
--
-- What's stored: the day, what was opened or tapped (e.g. 'join' + the Reclub game code), and a random visitor code
-- that the phone makes fresh every day. No names, no IP addresses, no tracking across days.
-- The website can only add events (track) and read totals (stats); nobody can read the raw rows through the website key.

create table if not exists events (
  id      bigint generated always as identity primary key,
  at      timestamptz not null default now(),
  day     date not null default (now() at time zone 'Asia/Kuala_Lumpur')::date,
  kind    text not null,
  target  text,
  visitor text not null
);
create index if not exists events_day on events (day);
alter table events enable row level security;
grant select, insert, update, delete on events to service_role;

-- Record one event. Ignores unknown kinds and repeats of the same thing by the same visitor within 30 seconds.
create or replace function track(k text, t text, v text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if k not in ('visit','tab','join','book','directions','event','featured','share','comp','player','alert')
     or v is null or length(v) > 40 or length(coalesce(t, '')) > 120 then return; end if;
  if exists (select 1 from events where visitor = v and kind = k and target is not distinct from t and at > now() - interval '30 seconds') then return; end if;
  insert into events (kind, target, visitor) values (k, t, v);
end $$;

-- Totals for the last `days` days (max 90), for the stats page.
create or replace function stats(days int default 30) returns jsonb
language sql security definer set search_path = public as $$
  with e as (select * from events where day > (now() at time zone 'Asia/Kuala_Lumpur')::date - least(greatest(days, 1), 90))
  select jsonb_build_object(
    'daily', (select coalesce(jsonb_agg(x order by x->>'day'), '[]') from (
        select jsonb_build_object('day', day, 'visitors', count(distinct visitor), 'joins', count(*) filter (where kind = 'join'),
                                  'books', count(*) filter (where kind = 'book')) x
        from e group by day) d),
    'kinds', (select coalesce(jsonb_object_agg(kind, n), '{}') from (select kind, count(*) n from e group by kind) k),
    'tabs', (select coalesce(jsonb_object_agg(target, n), '{}') from (select target, count(*) n from e where kind = 'tab' group by target) t),
    'top', (select coalesce(jsonb_agg(x), '[]') from (
        select jsonb_build_object('kind', kind, 'target', target, 'n', count(*), 'people', count(distinct visitor)) x
        from e where kind in ('join','book','directions','event','featured','share','comp') and target is not null
        group by kind, target order by count(*) desc limit 60) tp)
  );
$$;

revoke all on function track(text, text, text), stats(int) from public;
grant execute on function track(text, text, text), stats(int) to anon, authenticated;
