-- Pickle Kaki: club replies and reports for reviews. Paste into Supabase > SQL Editor > New query, press Run.
-- Safe to run again. Needs clubs.sql (the reviews table) to have been run first.

-- 1. New review columns: a club's reply, and reports from players.
alter table reviews add column if not exists reply    text;
alter table reviews add column if not exists reply_at timestamptz;
alter table reviews add column if not exists reports  int not null default 0;
alter table reviews add column if not exists hidden   boolean not null default false;
alter table reviews add column if not exists kept     boolean not null default false;  -- you checked it: reports no longer hide it

-- 2. Reply codes: one secret code per club, which you give to the club's organiser so they can reply to its reviews.
--    Make one by running:   select club_code('Kitchen Nightmares');   (the club name exactly as it shows on the site)
create table if not exists club_codes (
  club       text primary key,
  code       text not null,
  created_at timestamptz not null default now()
);
alter table club_codes enable row level security;
grant select, insert, update, delete on club_codes to service_role;

create or replace function club_code(p_club text) returns text
language plpgsql security definer set search_path = public as $$
declare c text := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));
begin
  insert into club_codes (club, code) values (p_club, c)
    on conflict (club) do update set code = excluded.code, created_at = now();
  return c;
end $$;
revoke all on function club_code(text) from public, anon, authenticated;  -- only you, from the SQL editor

-- 3. The latest checked reviews for one club, with the club's reply (hidden ones left out).
drop function if exists club_reviews(text);
create or replace function club_reviews(c text)
returns table (id bigint, username text, stars int, tags text[], comment text, at timestamptz, reply text, reply_at timestamptz)
language sql security definer set search_path = public as $$
  select id, username, stars, tags, comment, updated_at, reply, reply_at
  from reviews where club = c and verified and not hidden order by updated_at desc limit 20;
$$;

-- Ratings leave out hidden reviews too.
create or replace function club_ratings() returns table (club text, avg numeric, n bigint, tags text[])
language sql security definer set search_path = public as $$
  select r.club, round(avg(r.stars)::numeric, 1), count(*),
         (select array_agg(t order by c desc) from (select t, count(*) c from reviews r2, unnest(r2.tags) t
            where r2.club = r.club and r2.verified and not r2.hidden group by t order by c desc limit 3) x)
  from reviews r where r.verified and not r.hidden group by r.club;
$$;

-- 4. Report a review. Two reports hide it until you look at it in Table Editor > reviews:
--    to keep it, set hidden = false and kept = true; to remove it, delete the row.
create or replace function review_report(p_id bigint) returns void
language sql security definer set search_path = public as $$
  update reviews set reports = reports + 1, hidden = (not kept and reports + 1 >= 2) where id = p_id;
$$;

-- 5. A club replies to one of its reviews with its code (one reply per review; sending again replaces it).
create or replace function review_reply(p_id bigint, p_code text, p_text text) returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  select club into c from reviews where id = p_id;
  if c is null then return 'no review'; end if;
  if not exists (select 1 from club_codes where club = c and code = upper(trim(p_code))) then return 'wrong code'; end if;
  update reviews set reply = left(nullif(trim(p_text), ''), 400), reply_at = case when nullif(trim(p_text), '') is null then null else now() end
    where id = p_id;
  return 'ok';
end $$;

-- Lets the club dashboard check a code before showing the reply boxes.
create or replace function club_code_ok(p_club text, p_code text) returns boolean
language sql security definer set search_path = public as $$
  select exists (select 1 from club_codes where club = p_club and code = upper(trim(p_code)));
$$;

revoke all on function club_reviews(text), club_ratings(), review_report(bigint), review_reply(bigint, text, text), club_code_ok(text, text) from public;
grant execute on function club_reviews(text), club_ratings(), review_report(bigint), review_reply(bigint, text, text), club_code_ok(text, text) to anon, authenticated;
