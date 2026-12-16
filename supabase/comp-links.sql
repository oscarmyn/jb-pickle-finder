-- JB Pickle Finder: let anyone add a Reclub competition by its link (website Events tab or the WhatsApp bot).
-- Reclub's own list of upcoming competitions is only in its app, so links are how far-ahead competitions get in.
-- The updater checks each link on Reclub and only shows public pickleball competitions in Malaysia. Safe to run again.
create table if not exists comp_links (
  id uuid primary key,
  added_at timestamptz not null default now(),
  via text
);
alter table comp_links enable row level security;   -- no direct access; only through comp_add and the updater's key
grant all on comp_links to service_role;

create or replace function comp_add(link text, via text default 'site') returns text
language plpgsql security definer set search_path = public as $$
declare m text[];
begin
  m := regexp_match(coalesce(link, ''), '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})');
  if m is null then return 'no link'; end if;
  if (select count(*) from comp_links where added_at > now() - interval '1 day') >= 300 then return 'busy'; end if;
  insert into comp_links (id, via) values (lower(m[1])::uuid, left(via, 20)) on conflict (id) do nothing;
  return 'ok';
end $$;
revoke all on function comp_add(text, text) from public;
grant execute on function comp_add(text, text) to anon, authenticated, service_role;
