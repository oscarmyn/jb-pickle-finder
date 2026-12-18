-- Pickle Kaki: where visitors come from, and WhatsApp-to-book taps. Paste into Supabase > SQL Editor > New query, press Run.
-- Safe to run again. Needs stats.sql (run earlier).

-- Accept the new "wa" event (a tap on a venue's WhatsApp-to-book button).
create or replace function track(k text, t text, v text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if k not in ('visit','tab','join','book','directions','event','featured','share','comp','player','alert','wa')
     or v is null or length(v) > 40 or length(coalesce(t, '')) > 120 then return; end if;
  if exists (select 1 from events where visitor = v and kind = k and target is not distinct from t and at > now() - interval '30 seconds') then return; end if;
  insert into events (kind, target, visitor) values (k, t, v);
end $$;

-- Totals, now with "sources": for each place visitors came from (a ?ref= tag or the referring site), how many people,
-- and how many of those same people went on to open a game on Reclub or tap to book a court that day.
create or replace function stats(days int default 30) returns jsonb
language sql security definer set search_path = public as $$
  with e as (select * from events where day > (now() at time zone 'Asia/Kuala_Lumpur')::date - least(greatest(days, 1), 90)),
  src as (select distinct on (day, visitor) day, visitor, coalesce(target, 'direct') s from e where kind = 'visit' order by day, visitor, at)
  select jsonb_build_object(
    'daily', (select coalesce(jsonb_agg(x order by x->>'day'), '[]') from (
        select jsonb_build_object('day', day, 'visitors', count(distinct visitor), 'joins', count(*) filter (where kind = 'join'),
                                  'books', count(*) filter (where kind in ('book', 'wa'))) x
        from e group by day) d),
    'kinds', (select coalesce(jsonb_object_agg(kind, n), '{}') from (select kind, count(*) n from e group by kind) k),
    'tabs', (select coalesce(jsonb_object_agg(target, n), '{}') from (select target, count(*) n from e where kind = 'tab' group by target) t),
    'sources', (select coalesce(jsonb_agg(x order by (x->>'people')::int desc), '[]') from (
        select jsonb_build_object('source', s.s, 'people', count(distinct (s.day, s.visitor)),
               'joined', count(distinct (s.day, s.visitor)) filter (where exists (select 1 from e j where j.day = s.day and j.visitor = s.visitor and j.kind = 'join')),
               'booked', count(distinct (s.day, s.visitor)) filter (where exists (select 1 from e j where j.day = s.day and j.visitor = s.visitor and j.kind in ('book', 'wa')))) x
        from src s group by s.s) so),
    'top', (select coalesce(jsonb_agg(x), '[]') from (
        select jsonb_build_object('kind', kind, 'target', target, 'n', count(*), 'people', count(distinct visitor)) x
        from e where kind in ('join','book','wa','directions','event','featured','share','comp') and target is not null
        group by kind, target order by count(*) desc limit 60) tp)
  );
$$;
grant execute on function track(text, text, text), stats(int) to anon, authenticated;
