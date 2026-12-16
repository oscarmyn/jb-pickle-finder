-- JB Pickle Finder: Telegram alerts. Paste into Supabase > SQL Editor > New query, press Run. Safe to run again.
-- One row per alert someone turned on in the Telegram bot: their Telegram chat id, what to watch and a label.
--   game   = a full game: message once when a spot opens (target = Reclub game code)
--   club   = new games from a club (target = club name)
--   remind = 1 hour before each game this Reclub username joined (target = username)
-- Only the bot and the updater can read it. "stop alerts" in the bot deletes that person's rows.
create table if not exists tg_subs (
  id         bigint generated always as identity primary key,
  chat       bigint not null,
  kind       text not null check (kind in ('game', 'club', 'remind')),
  target     text not null,
  label      text,
  created_at timestamptz not null default now()
);
create index if not exists tg_subs_chat on tg_subs (chat);
alter table tg_subs enable row level security;
grant select, insert, update, delete on tg_subs to service_role;
grant usage, select on all sequences in schema public to service_role;
