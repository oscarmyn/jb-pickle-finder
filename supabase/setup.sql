-- JB Pickle Finder: alerts ("a spot opened", "a court is free").
-- Paste all of this into Supabase > SQL Editor > New query, then press Run. Safe to run again.
--
-- How it's protected: the website (anon key) can't read or change the tables directly.
-- It can only call the three functions at the bottom, and each one only touches the alerts
-- of the phone that's asking (identified by its private push address).
-- The updater on GitHub uses the service_role key, which bypasses this, to read alerts and send them.

create table if not exists push_subs (
  endpoint   text primary key,          -- the phone's private push address
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);

create table if not exists watches (
  id         bigint generated always as identity primary key,
  endpoint   text not null references push_subs(endpoint) on delete cascade,
  kind       text not null check (kind in ('game', 'court')),
  target     text not null,             -- Reclub game code, or venue id
  label      text,                      -- what the alert is about, shown in the notification
  day        date,                      -- courts only
  start_min  int,                       -- courts only: minutes after midnight
  end_min    int,
  need       int,                       -- courts only: courts wanted
  created_at timestamptz not null default now(),
  sent_at    timestamptz                -- set once the alert has gone out
);

create index if not exists watches_open on watches (sent_at) where sent_at is null;

alter table push_subs enable row level security;
alter table watches   enable row level security;
-- No policies on purpose: nobody gets direct table access through the website key.
-- The updater (secret / service_role key) needs table access; newer Supabase projects don't grant it by default.
grant usage on schema public to service_role;
grant select, insert, update, delete on push_subs, watches to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Add an alert for this phone. Returns the new alert's id.
create or replace function watch_add(sub jsonb, w jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare ep text := sub->>'endpoint'; new_id bigint;
begin
  if ep is null or ep !~ '^https://' or length(ep) > 1000 then raise exception 'bad subscription'; end if;
  if (w->>'kind') not in ('game', 'court') then raise exception 'bad kind'; end if;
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

-- Remove one of this phone's alerts.
create or replace function watch_remove(ep text, wid bigint) returns void
language sql security definer set search_path = public as $$
  delete from watches where id = wid and endpoint = ep;
$$;

-- This phone's alerts still waiting to fire.
create or replace function watch_list(ep text)
returns table (id bigint, kind text, target text, day date, start_min int, end_min int, need int)
language sql security definer set search_path = public as $$
  select id, kind, target, day, start_min, end_min, need from watches
  where endpoint = ep and sent_at is null order by created_at;
$$;

revoke all on function watch_add(jsonb, jsonb), watch_remove(text, bigint), watch_list(text) from public;
grant execute on function watch_add(jsonb, jsonb), watch_remove(text, bigint), watch_list(text) to anon, authenticated;
