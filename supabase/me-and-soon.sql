-- JB Pickle Finder: "My pickleball" page and last-minute spot alerts. Paste into Supabase > SQL Editor > New query, press Run.
-- Safe to run again.

-- 1. Last-minute alerts: a phone notification when a game starting within 3 hours has spots (optionally near your DUPR).
alter table watches drop constraint if exists watches_kind_check;
alter table watches add constraint watches_kind_check check (kind in ('game', 'court', 'club', 'soon'));

create or replace function watch_add(sub jsonb, w jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare ep text := sub->>'endpoint'; new_id bigint;
begin
  if ep is null or ep !~ '^https://' or length(ep) > 1000 then raise exception 'bad subscription'; end if;
  if (w->>'kind') not in ('game', 'court', 'club', 'soon') then raise exception 'bad kind'; end if;
  insert into push_subs (endpoint, p256dh, auth) values (ep, sub->'keys'->>'p256dh', sub->'keys'->>'auth')
    on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth;
  if (select count(*) from watches where endpoint = ep and sent_at is null) >= 30 then
    raise exception 'too many alerts';
  end if;
  if (w->>'kind') = 'soon' then delete from watches where endpoint = ep and kind = 'soon'; end if;  -- one at a time
  insert into watches (endpoint, kind, target, label, day, start_min, end_min, need)
  values (ep, w->>'kind', left(w->>'target', 80), left(w->>'label', 160), (w->>'day')::date,
          (w->>'start_min')::int, (w->>'end_min')::int, (w->>'need')::int)
  returning id into new_id;
  return new_id;
end $$;

-- 2. "My pickleball": the finished JB games a Reclub username joined (from game_history), newest first.
--    Only public Reclub information: the game, how many joined, and that player's DUPR at the time.
create or replace function player_games(u text, days int default 365)
returns table (starts_at timestamptz, code text, title text, club text, venue text, joined int, cap int, fee numeric, minutes int, dupr numeric)
language sql security definer set search_path = public as $$
  select h.starts_at, h.code, h.title, h.club, h.venue, h.joined, h.cap, h.fee, h.minutes,
         (select nullif(p->>'d', '')::numeric from jsonb_array_elements(h.players) p where lower(p->>'u') = lower(trim(u)) limit 1)
  from game_history h
  where length(trim(u)) >= 2
    and h.starts_at > now() - make_interval(days => least(greatest(days, 1), 365))
    and exists (select 1 from jsonb_array_elements(h.players) p where lower(p->>'u') = lower(trim(u)) and coalesce(p->>'st', '1') = '1')
  order by h.starts_at desc limit 300;
$$;
revoke all on function player_games(text, int) from public;
grant execute on function player_games(text, int) to anon, authenticated;
