-- ════════════════════════════════════════════════════════════════════
--  Нарды — база данных (Supabase / Postgres)
--
--  Клиенты (телефоны) могут только ЧИТАТЬ свои комнаты, партии и чат.
--  Всё изменение данных идёт через серверную функцию «game», которая
--  проверяет каждое действие тем же движком правил.
-- ════════════════════════════════════════════════════════════════════

-- ───────────── комнаты ─────────────
create table if not exists public.rooms (
  id            uuid primary key,
  invite_token  text not null unique,
  host_id       uuid not null references auth.users(id) on delete cascade,
  guest_id      uuid references auth.users(id) on delete set null,
  status        text not null check (status in ('waiting', 'active', 'closed')),
  version       integer not null,
  data          jsonb not null,           -- полный объект Room (см. server/types.ts)
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  expires_at    timestamptz not null
);
create index if not exists rooms_host_idx on public.rooms (host_id);
create index if not exists rooms_guest_idx on public.rooms (guest_id);

-- ───────────── партии ─────────────
create table if not exists public.games (
  id           uuid primary key,
  room_id      uuid not null references public.rooms(id) on delete cascade,
  white_id     uuid not null,
  black_id     uuid not null,
  version      integer not null,
  finished_at  timestamptz,
  data         jsonb not null,            -- полный объект Game, включая состояние доски
  created_at   timestamptz not null default now()
);
create index if not exists games_room_idx on public.games (room_id);
create index if not exists games_white_idx on public.games (white_id, finished_at desc);
create index if not exists games_black_idx on public.games (black_id, finished_at desc);

-- ───────────── журнал действий (защита от повторов + аудит) ─────────────
create table if not exists public.game_actions (
  game_id     uuid not null references public.games(id) on delete cascade,
  action_id   text not null,
  player_id   uuid not null,
  version     integer not null,
  kind        text not null,
  payload     jsonb,
  created_at  timestamptz not null default now(),
  primary key (game_id, action_id)
);

-- ───────────── чат ─────────────
create table if not exists public.messages (
  id             uuid primary key,
  room_id        uuid not null references public.rooms(id) on delete cascade,
  sender_id      uuid not null,
  kind           text not null check (kind in ('text', 'quick', 'emoji')),
  body           text not null check (char_length(body) between 1 and 500),
  client_msg_id  text not null,
  created_at     timestamptz not null default now(),
  unique (room_id, sender_id, client_msg_id)
);
create index if not exists messages_room_idx on public.messages (room_id, created_at);

-- ───────────── защита строк: читать могут только участники ─────────────
alter table public.rooms        enable row level security;
alter table public.games        enable row level security;
alter table public.game_actions enable row level security;
alter table public.messages     enable row level security;

drop policy if exists "rooms: участники читают" on public.rooms;
create policy "rooms: участники читают" on public.rooms
  for select to authenticated
  using ((select auth.uid()) = host_id or (select auth.uid()) = guest_id);

drop policy if exists "games: участники читают" on public.games;
create policy "games: участники читают" on public.games
  for select to authenticated
  using ((select auth.uid()) = white_id or (select auth.uid()) = black_id);

drop policy if exists "messages: участники читают" on public.messages;
create policy "messages: участники читают" on public.messages
  for select to authenticated
  using (exists (
    select 1 from public.rooms r
    where r.id = messages.room_id
      and ((select auth.uid()) = r.host_id or (select auth.uid()) = r.guest_id)
  ));
-- game_actions: политик нет — клиентам журнал недоступен.
-- Политик на запись нет ни у одной таблицы: телефоны ничего не пишут напрямую.

revoke insert, update, delete on public.rooms, public.games, public.game_actions, public.messages
  from anon, authenticated;

-- ───────────── атомарная запись хода ─────────────
-- Обновляет партию, только если её версия не изменилась, и одновременно
-- записывает действие в журнал. Возвращает false, если кто-то успел раньше
-- или такое действие уже было.
create or replace function public.commit_game(
  p_game_id     uuid,
  p_expected    integer,
  p_version     integer,
  p_finished_at timestamptz,
  p_data        jsonb,
  p_action_id   text,
  p_player_id   uuid,
  p_kind        text,
  p_payload     jsonb
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.games
     set version = p_version, finished_at = p_finished_at, data = p_data
   where id = p_game_id and version = p_expected;
  if not found then
    return false;
  end if;
  insert into public.game_actions (game_id, action_id, player_id, version, kind, payload)
  values (p_game_id, p_action_id, p_player_id, p_version, p_kind, p_payload);
  return true;
exception when unique_violation then
  return false;  -- изменения внутри блока откатываются
end;
$$;

revoke execute on function public.commit_game(uuid, integer, integer, timestamptz, jsonb, text, uuid, text, jsonb)
  from public, anon, authenticated;

-- ───────────── реальное время ─────────────
-- Изменения комнат, партий и чата рассылаются участникам (с учётом защиты строк).
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'rooms') then
    alter publication supabase_realtime add table public.rooms;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'games') then
    alter publication supabase_realtime add table public.games;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'messages') then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;

-- Приватный канал комнаты «room:<id>» (присутствие «в сети» и предпросмотр хода):
-- подключиться и писать в него могут только два участника комнаты.
drop policy if exists "nardy: участники слушают канал комнаты" on realtime.messages;
create policy "nardy: участники слушают канал комнаты" on realtime.messages
  for select to authenticated
  using (
    (select realtime.topic()) like 'room:%'
    and exists (
      select 1 from public.rooms r
      where r.id::text = substr((select realtime.topic()), 6)
        and ((select auth.uid()) = r.host_id or (select auth.uid()) = r.guest_id)
    )
  );

drop policy if exists "nardy: участники пишут в канал комнаты" on realtime.messages;
create policy "nardy: участники пишут в канал комнаты" on realtime.messages
  for insert to authenticated
  with check (
    (select realtime.topic()) like 'room:%'
    and exists (
      select 1 from public.rooms r
      where r.id::text = substr((select realtime.topic()), 6)
        and ((select auth.uid()) = r.host_id or (select auth.uid()) = r.guest_id)
    )
  );
