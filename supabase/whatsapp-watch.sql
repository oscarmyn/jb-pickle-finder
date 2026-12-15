-- JB Pickle Finder WhatsApp bot: "watch" a full game. Paste into Supabase > SQL Editor > New query, press Run. Safe to run again.
-- A row exists only while someone is watching a game: it holds their WhatsApp number (or WhatsApp's anonymous ID for them),
-- the game and when they last messaged the bot. It is deleted as soon as the message is sent, the game starts,
-- or 24 hours pass since their last message (WhatsApp's free reply window). Only the bot and the updater can read it.
create table if not exists wa_watches (
  id         bigint generated always as identity primary key,
  who        text not null,
  phone_id   text not null,
  code       text not null,
  label      text,
  last_msg   timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists wa_watches_who on wa_watches (who);
alter table wa_watches enable row level security;
grant select, insert, update, delete on wa_watches to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Short memory so follow-up questions work ("how about 6pm to 11pm" after "courts tomorrow"). One row per person, holding only
-- the last question's settings (day, time, venue words). Rows older than an hour are deleted by the bot.
create table if not exists wa_context (
  who text primary key,
  ctx jsonb not null,
  at  timestamptz not null default now()
);
alter table wa_context enable row level security;
grant select, insert, update, delete on wa_context to service_role;
