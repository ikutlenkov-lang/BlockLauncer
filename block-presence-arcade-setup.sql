-- BLOCK presence and online Tic-Tac-Toe schema.
-- Applied to the Supabase project used by BLOCK.
-- Keep last-seen data private: only authenticated BLOCK users can read it.
alter table public.profiles drop column if exists last_seen_at;

create table if not exists public.block_presence (
  user_id uuid primary key references auth.users(id) on delete cascade,
  last_seen_at timestamptz not null default now()
);
alter table public.block_presence enable row level security;

drop policy if exists "BLOCK signed-in users can view presence" on public.block_presence;
create policy "BLOCK signed-in users can view presence"
  on public.block_presence for select to authenticated using (true);

drop policy if exists "BLOCK users create own presence" on public.block_presence;
create policy "BLOCK users create own presence"
  on public.block_presence for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "BLOCK users update own presence" on public.block_presence;
create policy "BLOCK users update own presence"
  on public.block_presence for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update on public.block_presence to authenticated;

create table if not exists public.block_game_invites (
  id uuid primary key default gen_random_uuid(),
  from_id uuid not null references auth.users(id) on delete cascade,
  to_id uuid not null references auth.users(id) on delete cascade,
  game_key text not null default 'tictactoe' check (game_key = 'tictactoe'),
  status text not null default 'pending' check (status in ('pending','accepted','rejected')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  constraint block_game_invites_no_self check (from_id <> to_id)
);

create index if not exists block_game_invites_inbox_idx
  on public.block_game_invites (to_id, status, created_at desc);
create index if not exists block_game_invites_outbox_idx
  on public.block_game_invites (from_id, created_at desc);

create table if not exists public.block_ttt_rooms (
  id uuid primary key default gen_random_uuid(),
  invitation_id uuid not null unique references public.block_game_invites(id) on delete cascade,
  player_x uuid not null references auth.users(id) on delete cascade,
  player_o uuid not null references auth.users(id) on delete cascade,
  board jsonb not null default '["","","","","","","","",""]'::jsonb,
  current_turn uuid,
  status text not null default 'active' check (status in ('active','x_won','o_won','draw')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint block_ttt_rooms_distinct_players check (player_x <> player_o),
  constraint block_ttt_rooms_valid_turn check (current_turn is null or current_turn in (player_x, player_o))
);

create index if not exists block_ttt_rooms_player_x_idx on public.block_ttt_rooms(player_x, updated_at desc);
create index if not exists block_ttt_rooms_player_o_idx on public.block_ttt_rooms(player_o, updated_at desc);

alter table public.block_game_invites enable row level security;
alter table public.block_ttt_rooms enable row level security;

drop policy if exists "BLOCK game invite participants can read" on public.block_game_invites;
create policy "BLOCK game invite participants can read"
  on public.block_game_invites for select to authenticated
  using ((select auth.uid()) = from_id or (select auth.uid()) = to_id);

drop policy if exists "BLOCK users can send game invites" on public.block_game_invites;
create policy "BLOCK users can send game invites"
  on public.block_game_invites for insert to authenticated
  with check ((select auth.uid()) = from_id and from_id <> to_id and status = 'pending');

drop policy if exists "BLOCK recipients can respond to game invites" on public.block_game_invites;
create policy "BLOCK recipients can respond to game invites"
  on public.block_game_invites for update to authenticated
  using ((select auth.uid()) = to_id and status = 'pending')
  with check ((select auth.uid()) = to_id and status in ('accepted','rejected'));

drop policy if exists "BLOCK room participants can read" on public.block_ttt_rooms;
create policy "BLOCK room participants can read"
  on public.block_ttt_rooms for select to authenticated
  using ((select auth.uid()) = player_x or (select auth.uid()) = player_o);

drop policy if exists "BLOCK current player can make a move" on public.block_ttt_rooms;
create policy "BLOCK current player can make a move"
  on public.block_ttt_rooms for update to authenticated
  using (
    ((select auth.uid()) = player_x or (select auth.uid()) = player_o)
    and current_turn = (select auth.uid())
    and status = 'active'
  )
  with check ((select auth.uid()) = player_x or (select auth.uid()) = player_o);

grant select, insert, update on public.block_game_invites to authenticated;
grant select, update on public.block_ttt_rooms to authenticated;

create schema if not exists private;

create or replace function private.block_validate_game_invite_update()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.id is distinct from old.id
     or new.from_id is distinct from old.from_id
     or new.to_id is distinct from old.to_id
     or new.game_key is distinct from old.game_key
     or new.created_at is distinct from old.created_at then
    raise exception 'Invite identity cannot be changed';
  end if;
  if old.status <> 'pending'
     or new.status not in ('accepted','rejected')
     or auth.uid() is distinct from old.to_id then
    raise exception 'Only the invited player can respond to a pending invitation';
  end if;
  new.responded_at := now();
  return new;
end;
$$;

revoke all on function private.block_validate_game_invite_update() from public, anon, authenticated;

drop trigger if exists block_game_invite_update_guard on public.block_game_invites;
create trigger block_game_invite_update_guard
before update on public.block_game_invites
for each row execute function private.block_validate_game_invite_update();

create or replace function private.block_create_ttt_room_after_accept()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if old.status = 'pending' and new.status = 'accepted' then
    if auth.uid() is distinct from new.to_id then
      raise exception 'Only the invited player can accept this invitation';
    end if;
    insert into public.block_ttt_rooms(invitation_id, player_x, player_o, current_turn)
    values (new.id, new.from_id, new.to_id, new.from_id);
  end if;
  return new;
end;
$$;

revoke all on function private.block_create_ttt_room_after_accept() from public, anon, authenticated;

drop trigger if exists block_create_ttt_room_after_accept on public.block_game_invites;
create trigger block_create_ttt_room_after_accept
after update of status on public.block_game_invites
for each row execute function private.block_create_ttt_room_after_accept();

create or replace function private.block_validate_ttt_move()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  i integer;
  changed integer := 0;
  expected_mark text;
  win boolean := false;
  full_board boolean := true;
begin
  if new.id is distinct from old.id
     or new.invitation_id is distinct from old.invitation_id
     or new.player_x is distinct from old.player_x
     or new.player_o is distinct from old.player_o
     or new.created_at is distinct from old.created_at
     or new.current_turn is distinct from old.current_turn
     or new.status is distinct from old.status then
    raise exception 'Game room metadata is server-controlled';
  end if;
  if old.status <> 'active' or auth.uid() is distinct from old.current_turn then
    raise exception 'It is not your turn';
  end if;
  if jsonb_typeof(new.board) <> 'array' or jsonb_array_length(new.board) <> 9 then
    raise exception 'Invalid board';
  end if;
  expected_mark := case when auth.uid() = old.player_x then 'X' else 'O' end;
  for i in 0..8 loop
    if coalesce(old.board->>i, '') is distinct from coalesce(new.board->>i, '') then
      changed := changed + 1;
      if coalesce(old.board->>i, '') <> '' or new.board->>i <> expected_mark then
        raise exception 'Invalid move';
      end if;
    end if;
    if coalesce(new.board->>i, '') = '' then full_board := false; end if;
  end loop;
  if changed <> 1 then raise exception 'Exactly one cell must change'; end if;

  win :=
    (new.board->>0 = expected_mark and new.board->>1 = expected_mark and new.board->>2 = expected_mark) or
    (new.board->>3 = expected_mark and new.board->>4 = expected_mark and new.board->>5 = expected_mark) or
    (new.board->>6 = expected_mark and new.board->>7 = expected_mark and new.board->>8 = expected_mark) or
    (new.board->>0 = expected_mark and new.board->>3 = expected_mark and new.board->>6 = expected_mark) or
    (new.board->>1 = expected_mark and new.board->>4 = expected_mark and new.board->>7 = expected_mark) or
    (new.board->>2 = expected_mark and new.board->>5 = expected_mark and new.board->>8 = expected_mark) or
    (new.board->>0 = expected_mark and new.board->>4 = expected_mark and new.board->>8 = expected_mark) or
    (new.board->>2 = expected_mark and new.board->>4 = expected_mark and new.board->>6 = expected_mark);

  if win then
    new.status := case when expected_mark = 'X' then 'x_won' else 'o_won' end;
    new.current_turn := null;
  elsif full_board then
    new.status := 'draw';
    new.current_turn := null;
  else
    new.current_turn := case when auth.uid() = old.player_x then old.player_o else old.player_x end;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function private.block_validate_ttt_move() from public, anon, authenticated;

drop trigger if exists block_ttt_move_guard on public.block_ttt_rooms;
create trigger block_ttt_move_guard
before update on public.block_ttt_rooms
for each row execute function private.block_validate_ttt_move();

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'block_game_invites'
  ) then
    alter publication supabase_realtime add table public.block_game_invites;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'block_ttt_rooms'
  ) then
    alter publication supabase_realtime add table public.block_ttt_rooms;
  end if;
end $$;
