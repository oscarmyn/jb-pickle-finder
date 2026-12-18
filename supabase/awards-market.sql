-- Pickle Kaki: monthly Club Awards and the Gear Market. Paste into Supabase > SQL Editor > New query, press Run.
-- Safe to run again. Needs history.sql, features-2.sql and clubs.sql (run earlier).

-- ============ 1. CLUB AWARDS ============
-- Winners for one month (Malaysia time), from finished games only. A club needs at least 3 games that month to qualify
-- (5 for "Fullest games"); games with no visible line-up are left out of the player counts. Top 3 per award.
create or replace function club_awards(p_month date default null) returns jsonb
language sql security definer set search_path = public as $$
  with m as (
    select date_trunc('month', coalesce(p_month, (now() at time zone 'Asia/Kuala_Lumpur')::date))::date m0
  ), g as (
    select h.* from game_history h, m
    where (h.starts_at at time zone 'Asia/Kuala_Lumpur')::date >= m.m0
      and (h.starts_at at time zone 'Asia/Kuala_Lumpur')::date < (m.m0 + interval '1 month')::date
      and h.club is not null and h.starts_at < now()
  ), c as (
    select club, count(*) games,
           sum(joined) filter (where joined > 0) players,
           round(avg(case when cap > 0 and joined > 0 then least(joined::numeric / cap, 1) end), 2) fill,
           count(*) filter (where joined > 0) seen,
           count(*) filter (where dupr_mid < 2.6 or title ~* '(beginner|newbie|novice|first.?timer)' and title !~* '(no\s*-?\s*(newbie|beginner)|🚫|❌)') easy,
           count(full_before_h) filled,
           round((percentile_cont(0.5) within group (order by full_before_h))::numeric, 1) full_h
    from g group by club
  ), r as (
    select club, round(avg(stars)::numeric, 2) avg, count(*) n from reviews where verified and not hidden group by club
  ), top3 as (
    select 'busiest' k, club, players::numeric v, games from c where games >= 3 and players > 0 order by players desc limit 3
  ), t2 as (
    select 'fastest' k, club, full_h v, games from c where games >= 3 and filled >= 3 order by full_h desc limit 3
  ), t3 as (
    select 'fullest' k, club, fill v, games from c where seen >= 5 and fill is not null order by fill desc, games desc limit 3
  ), t4 as (
    select 'beginners' k, club, easy::numeric v, games from c where games >= 3 and easy >= 2 order by easy desc, games desc limit 3
  ), t5 as (
    select 'rated' k, c.club, r.avg v, c.games from c join r using (club) where c.games >= 3 and r.n >= 3 order by r.avg desc, r.n desc limit 3
  ), t6 as (
    select 'most_games' k, club, games::numeric v, games from c where games >= 3 order by games desc, players desc nulls last limit 3
  ), allw as (
    select * from top3 union all select * from t2 union all select * from t3 union all select * from t4 union all select * from t5 union all select * from t6
  )
  select jsonb_build_object(
    'month', (select to_char(m0, 'YYYY-MM') from m),
    'from', (select min((starts_at at time zone 'Asia/Kuala_Lumpur')::date) from g),
    'to', (select max((starts_at at time zone 'Asia/Kuala_Lumpur')::date) from g),
    'games', (select count(*) from g), 'clubs', (select count(distinct club) from g),
    'awards', coalesce((select jsonb_object_agg(k, lst) from (
        select k, jsonb_agg(jsonb_build_object('club', club, 'v', v, 'games', games) order by rn) lst
        from (select *, row_number() over (partition by k order by v desc nulls last) rn from allw) z group by k) y), '{}'));
$$;
revoke all on function club_awards(date) from public;
grant execute on function club_awards(date) to anon, authenticated;

-- ============ 2. GEAR MARKET ============
-- Players list pickleball gear for sale; buyers contact the seller on WhatsApp. Listings last 30 days.
-- The seller gets a private code to remove their listing. Two reports hide a listing until you check it in Table Editor.
create table if not exists market_items (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  title      text not null check (length(title) between 3 and 80),
  price      numeric check (price is null or (price >= 0 and price < 100000)),
  category   text not null check (category in ('Paddle','Shoes','Bag','Balls','Apparel','Accessories','Other')),
  condition  text not null check (condition in ('New','Like new','Used')),
  area       text check (length(area) <= 40),
  details    text check (length(details) <= 600),
  wa         text not null check (wa ~ '^[0-9]{9,15}$'),
  photo      text check (photo is null or photo ~ '^https://[a-z0-9]+\.supabase\.co/storage/v1/object/public/market/'),
  token      uuid not null default gen_random_uuid(),
  reports    int not null default 0,
  hidden     boolean not null default false,
  kept       boolean not null default false,
  sold       boolean not null default false
);
create index if not exists market_live on market_items (expires_at desc) where not hidden;
alter table market_items enable row level security;
grant select, insert, update, delete on market_items to service_role;

create or replace function market_add(p_title text, p_price numeric, p_category text, p_condition text, p_area text, p_details text, p_wa text, p_photo text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare w text := regexp_replace(coalesce(p_wa, ''), '[^0-9]', '', 'g'); r market_items;
begin
  if w ~ '^0' then w := '6' || w; end if;                         -- 012… → 6012…
  if (select count(*) from market_items where wa = w and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Too many listings today from this number';
  end if;
  insert into market_items (title, price, category, condition, area, details, wa, photo)
  values (trim(p_title), p_price, p_category, p_condition, nullif(trim(p_area), ''), nullif(trim(p_details), ''), w, nullif(p_photo, ''))
  returning * into r;
  return jsonb_build_object('id', r.id, 'token', r.token);
end $$;

create or replace function market_list() returns table (id bigint, created_at timestamptz, title text, price numeric, category text, condition text,
  area text, details text, wa text, photo text, sold boolean)
language sql security definer set search_path = public as $$
  select id, created_at, title, price, category, condition, area, details, wa, photo, sold from market_items
  where not hidden and expires_at > now() and (not sold or created_at > now() - interval '7 days')
  order by sold, created_at desc limit 300;
$$;

create or replace function market_update(p_id bigint, p_token uuid, p_action text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if p_action = 'sold' then update market_items set sold = true where id = p_id and token = p_token;
  elsif p_action = 'remove' then delete from market_items where id = p_id and token = p_token;
  elsif p_action = 'renew' then update market_items set expires_at = now() + interval '30 days' where id = p_id and token = p_token;
  else return false; end if;
  return found;
end $$;

create or replace function market_report(p_id bigint) returns void
language sql security definer set search_path = public as $$
  update market_items set reports = reports + 1, hidden = (not kept and reports + 1 >= 2) where id = p_id;
$$;

revoke all on function market_add(text, numeric, text, text, text, text, text, text), market_list(), market_update(bigint, uuid, text), market_report(bigint) from public;
grant execute on function market_add(text, numeric, text, text, text, text, text, text), market_list(), market_update(bigint, uuid, text), market_report(bigint) to anon, authenticated;

-- Photos: a public "market" folder in Supabase Storage. Anyone can add a photo (JPEG/WebP, up to 600 KB, made smaller by
-- the page before upload); only you can delete them (Storage > market).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('market', 'market', true, 614400, array['image/jpeg', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = 614400, allowed_mime_types = array['image/jpeg', 'image/webp'];
drop policy if exists "market photos upload" on storage.objects;
create policy "market photos upload" on storage.objects for insert to anon, authenticated with check (bucket_id = 'market');
