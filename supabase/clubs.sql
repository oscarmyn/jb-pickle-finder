-- JB Pickle Finder: "follow a club" alerts and club reviews. Paste into Supabase > SQL Editor > New query, press Run.
-- Safe to run again.

-- 1. Alerts can now follow a club (a phone notification when that club posts a new game).
alter table watches drop constraint if exists watches_kind_check;
alter table watches add constraint watches_kind_check check (kind in ('game', 'court', 'club'));

create or replace function watch_add(sub jsonb, w jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare ep text := sub->>'endpoint'; new_id bigint;
begin
  if ep is null or ep !~ '^https://' or length(ep) > 1000 then raise exception 'bad subscription'; end if;
  if (w->>'kind') not in ('game', 'court', 'club') then raise exception 'bad kind'; end if;
  insert into push_subs (endpoint, p256dh, auth) values (ep, sub->'keys'->>'p256dh', sub->'keys'->>'auth')
    on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth;
  if (select count(*) from watches where endpoint = ep and sent_at is null) >= 30 then
    raise exception 'too many alerts';
  end if;
  insert into watches (endpoint, kind, target, label, day, start_min, end_min, need)
  values (ep, w->>'kind', left(w->>'target', 80), left(w->>'label', 160), (w->>'day')::date,
          (w->>'start_min')::int, (w->>'end_min')::int, (w->>'need')::int)
  returning id into new_id;
  return new_id;
end $$;

-- 2. Club reviews. Anyone can submit one per club with their Reclub username; it stays hidden until the updater has checked
--    that this username joined one of the club's games in the last 30 days (unchecked reviews are deleted after 2 days).
create table if not exists reviews (
  id         bigint generated always as identity primary key,
  club       text not null,
  username   text not null,
  stars      int  not null check (stars between 1 and 5),
  tags       text[] not null default '{}',
  comment    text,
  verified   boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists reviews_one_per_player on reviews (club, lower(username));
alter table reviews enable row level security;
grant select, insert, update, delete on reviews to service_role;
grant usage, select on all sequences in schema public to service_role;

drop function if exists review_add(text, text, int, text[], text);
create or replace function review_add(p_club text, p_username text, p_stars int, p_tags text[], p_comment text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_club is null or length(p_club) > 60 or p_username is null or p_username !~ '^@?[A-Za-z0-9_.\- ]{2,40}$' or p_stars not between 1 and 5 then
    raise exception 'bad review';
  end if;
  insert into reviews as r (club, username, stars, tags, comment)
  values (p_club, lower(trim(both '@' from trim(p_username))), p_stars, coalesce(p_tags[1:6], '{}'), left(nullif(trim(p_comment), ''), 400))
  on conflict (club, lower(username)) do update
    set stars = excluded.stars, tags = excluded.tags, comment = excluded.comment, verified = false, updated_at = now();
end $$;

-- Average stars, number of reviews and most-picked tags per club (checked reviews only).
create or replace function club_ratings() returns table (club text, avg numeric, n bigint, tags text[])
language sql security definer set search_path = public as $$
  select r.club, round(avg(r.stars)::numeric, 1), count(*),
         (select array_agg(t order by c desc) from (select t, count(*) c from reviews r2, unnest(r2.tags) t
            where r2.club = r.club and r2.verified group by t order by c desc limit 3) x)
  from reviews r where r.verified group by r.club;
$$;

-- The latest checked reviews for one club.
create or replace function club_reviews(c text) returns table (username text, stars int, tags text[], comment text, at timestamptz)
language sql security definer set search_path = public as $$
  select username, stars, tags, comment, updated_at from reviews where club = c and verified order by updated_at desc limit 20;
$$;

revoke all on function review_add(text, text, int, text[], text), club_ratings(), club_reviews(text) from public;
grant execute on function review_add(text, text, int, text[], text), club_ratings(), club_reviews(text) to anon, authenticated;
grant execute on function watch_add(jsonb, jsonb) to anon, authenticated;
