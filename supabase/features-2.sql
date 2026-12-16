-- JB Pickle Finder: partner finder, "usually full by" predictions, club dashboard, tournament results and photos.
-- Paste into Supabase > SQL Editor > New query, press Run. Safe to run again.

-- 1. Partner finder: players looking for a doubles partner for a competition or tournament.
--    Public on the website: name, Reclub username, DUPR, event, note and an optional contact the player chose to show.
create table if not exists partner_posts (
  id         bigserial primary key,
  comp       text not null,             -- 'c:<reclub competition id>' or 't:<sportssync id>'
  event      text,                      -- MD, WD, XD or Any
  name       text not null,
  username   text,                      -- Reclub username (for their profile link)
  dupr       numeric,
  note       text,
  contact    text,                      -- optional, shown publicly
  token      uuid not null default gen_random_uuid(),   -- lets the poster remove it from their phone
  created_at timestamptz not null default now()
);
create index if not exists partner_posts_comp on partner_posts (comp, created_at desc);
alter table partner_posts enable row level security;
grant all on partner_posts to service_role;

create or replace function partner_add(p_comp text, p_event text, p_name text, p_username text, p_dupr numeric, p_note text, p_contact text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r partner_posts;
begin
  if coalesce(trim(p_name), '') = '' or p_comp !~ '^(c:[0-9a-f-]{36}|t:[A-Za-z0-9_-]{1,40})$' then raise exception 'bad input'; end if;
  if (select count(*) from partner_posts where created_at > now() - interval '1 hour') >= 60 then raise exception 'busy'; end if;
  if (select count(*) from partner_posts where comp = p_comp) >= 80 then raise exception 'full'; end if;
  insert into partner_posts (comp, event, name, username, dupr, note, contact)
  values (p_comp, left(coalesce(p_event, 'Any'), 10), left(trim(p_name), 40), nullif(left(lower(trim(regexp_replace(coalesce(p_username, ''), '^.*@', ''))), 40), ''),
          case when p_dupr between 1 and 8 then round(p_dupr, 3) end, nullif(left(trim(p_note), 160), ''), nullif(left(trim(p_contact), 60), ''))
  returning * into r;
  return jsonb_build_object('id', r.id, 'token', r.token);
end $$;

create or replace function partner_list(p_comps text[])
returns table (id bigint, comp text, event text, name text, username text, dupr numeric, note text, contact text, created_at timestamptz)
language sql security definer set search_path = public as $$
  select id, comp, event, name, username, dupr, note, contact, created_at from partner_posts
  where comp = any(p_comps) and created_at > now() - interval '120 days' order by created_at desc limit 500;
$$;

create or replace function partner_remove(p_id bigint, p_token uuid) returns boolean
language sql security definer set search_path = public as $$
  with d as (delete from partner_posts where id = p_id and token = p_token returning 1) select exists (select 1 from d);
$$;

revoke all on function partner_add(text, text, text, text, numeric, text, text) from public;
revoke all on function partner_list(text[]) from public;
revoke all on function partner_remove(bigint, uuid) from public;
grant execute on function partner_add(text, text, text, text, numeric, text, text) to anon, authenticated;
grant execute on function partner_list(text[]) to anon, authenticated;
grant execute on function partner_remove(bigint, uuid) to anon, authenticated;

-- 2. "Usually full by": how many hours before the start each game first became full (filled in by the updater).
alter table game_history add column if not exists full_before_h numeric;

create or replace function club_fill(days int default 60)
returns table (club text, games bigint, filled bigint, median_h numeric)
language sql security definer set search_path = public as $$
  select club, count(*), count(full_before_h),
         round((percentile_cont(0.5) within group (order by full_before_h))::numeric, 1)
  from game_history
  where starts_at > now() - make_interval(days => least(greatest(days, 1), 365)) and club is not null
  group by club;
$$;
revoke all on function club_fill(int) from public;
grant execute on function club_fill(int) to anon, authenticated;

-- 3. Club dashboard: turnout by day and time, regulars and newcomers. Totals only, no names.
create or replace function club_stats(c text, days int default 60) returns jsonb
language sql security definer set search_path = public as $$
  with g as (
    select * from game_history where club = c and starts_at > now() - make_interval(days => least(greatest(days, 7), 365))
  ), slots as (
    select extract(isodow from starts_at at time zone 'Asia/Kuala_Lumpur')::int dow,
           extract(hour from starts_at at time zone 'Asia/Kuala_Lumpur')::int hr,
           count(*) n, round(avg(joined), 1) avg_joined, round(avg(case when cap > 0 then joined::numeric / cap end), 2) avg_fill,
           round(avg(fee / nullif(minutes / 60.0, 0)), 1) rm_h
    from g group by 1, 2
  ), p as (
    select lower(x->>'u') u, count(*) n, min(g.starts_at) first_at
    from g, jsonb_array_elements(g.players) x where x->>'u' is not null and coalesce(x->>'st', '1') = '1' group by 1
  ), before as (
    select distinct lower(x->>'u') u from game_history h, jsonb_array_elements(h.players) x
    where h.club = c and h.starts_at <= now() - make_interval(days => least(greatest(days, 7), 365)) and x->>'u' is not null
  )
  select jsonb_build_object(
    'games', (select count(*) from g),
    'avg_joined', (select round(avg(joined), 1) from g),
    'avg_fill', (select round(avg(case when cap > 0 then joined::numeric / cap end), 2) from g),
    'full_games', (select count(*) from g where cap > 0 and joined >= cap),
    'guests', (select coalesce(sum((select count(*) from jsonb_array_elements(g.players) x where x->>'u' is null and coalesce(x->>'st', '1') = '1')), 0) from g),
    'players', (select count(*) from p),
    'regulars', (select count(*) from p where n >= 3),
    'newcomers', (select count(*) from p where first_at > now() - interval '30 days' and u not in (select u from before)),
    'avg_dupr', (select round(avg(dupr_mid), 2) from g),
    'slots', (select coalesce(jsonb_agg(slots order by dow, hr), '[]'::jsonb) from slots),
    'since', (select min(starts_at) from g)
  );
$$;
revoke all on function club_stats(text, int) from public;
grant execute on function club_stats(text, int) to anon, authenticated;

-- 4. Tournament results and photos. New posts stay hidden until you tick "approved" in Table Editor > results.
create table if not exists results (
  id         bigserial primary key,
  event      text not null,             -- competition / tournament name
  comp       text,                      -- 'c:<id>' or 't:<id>' when posted from a listed event
  winners    text not null,
  photo      text,                      -- path in the public 'results' storage bucket
  by_name    text,
  created_at timestamptz not null default now(),
  approved   boolean not null default false
);
alter table results enable row level security;
grant all on results to service_role;

create or replace function result_add(p_event text, p_comp text, p_winners text, p_photo text, p_by text) returns bigint
language plpgsql security definer set search_path = public as $$
declare new_id bigint;
begin
  if coalesce(trim(p_event), '') = '' or coalesce(trim(p_winners), '') = '' then raise exception 'bad input'; end if;
  if p_photo is not null and p_photo !~ '^[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$' then raise exception 'bad photo'; end if;
  if (select count(*) from results where created_at > now() - interval '1 day') >= 40 then raise exception 'busy'; end if;
  insert into results (event, comp, winners, photo, by_name)
  values (left(trim(p_event), 120), left(p_comp, 50), left(trim(p_winners), 600), p_photo, nullif(left(trim(p_by), 40), ''))
  returning id into new_id;
  return new_id;
end $$;

create or replace function results_list(days int default 60)
returns table (id bigint, event text, comp text, winners text, photo text, by_name text, created_at timestamptz)
language sql security definer set search_path = public as $$
  select id, event, comp, winners, photo, by_name, created_at from results
  where approved and created_at > now() - make_interval(days => least(greatest(days, 1), 365)) order by created_at desc limit 30;
$$;
revoke all on function result_add(text, text, text, text, text) from public;
revoke all on function results_list(int) from public;
grant execute on function result_add(text, text, text, text, text) to anon, authenticated;
grant execute on function results_list(int) to anon, authenticated;

-- Photo storage: a public bucket, images only, up to 4 MB. Anyone can upload (new file names only, no overwrite or delete);
-- a photo is only shown once you approve its result.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('results', 'results', true, 4194304, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = 4194304, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];
drop policy if exists "results photos upload" on storage.objects;
create policy "results photos upload" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'results' and name ~ '^[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$');
