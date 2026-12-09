-- BLOCK CALLS: authenticated voice rooms and room membership.
create table if not exists public.block_call_rooms (
  id uuid primary key default gen_random_uuid(),
  room_name text not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '12 hours'),
  constraint block_call_rooms_name_length check (char_length(btrim(room_name)) between 3 and 40)
);
create unique index if not exists block_call_rooms_name_ci_uq on public.block_call_rooms (lower(btrim(room_name)));
create index if not exists block_call_rooms_active_idx on public.block_call_rooms (is_active, expires_at);
create table if not exists public.block_call_members (
  room_id uuid not null references public.block_call_rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index if not exists block_call_members_user_idx on public.block_call_members (user_id);
alter table public.block_call_rooms enable row level security;
alter table public.block_call_members enable row level security;
grant select, insert, update, delete on public.block_call_rooms to authenticated;
grant select, insert, update, delete on public.block_call_members to authenticated;
drop policy if exists "Authenticated users can find active call rooms" on public.block_call_rooms;
create policy "Authenticated users can find active call rooms" on public.block_call_rooms for select to authenticated using (is_active = true and expires_at > now());
drop policy if exists "Users can create their own call rooms" on public.block_call_rooms;
create policy "Users can create their own call rooms" on public.block_call_rooms for insert to authenticated with check (owner_id = (select auth.uid()));
drop policy if exists "Room owners can update their rooms" on public.block_call_rooms;
create policy "Room owners can update their rooms" on public.block_call_rooms for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists "Room owners can close their rooms" on public.block_call_rooms;
create policy "Room owners can close their rooms" on public.block_call_rooms for delete to authenticated using (owner_id = (select auth.uid()));
drop policy if exists "Authenticated users can see room members" on public.block_call_members;
create policy "Authenticated users can see room members" on public.block_call_members for select to authenticated using (exists (select 1 from public.block_call_rooms r where r.id = room_id and r.is_active = true and r.expires_at > now()));
drop policy if exists "Users can join rooms as themselves" on public.block_call_members;
create policy "Users can join rooms as themselves" on public.block_call_members for insert to authenticated with check (user_id = (select auth.uid()) and exists (select 1 from public.block_call_rooms r where r.id = room_id and r.is_active = true and r.expires_at > now()));
drop policy if exists "Users can leave rooms or owners can remove members" on public.block_call_members;
create policy "Users can leave rooms or owners can remove members" on public.block_call_members for delete to authenticated using (user_id = (select auth.uid()) or exists (select 1 from public.block_call_rooms r where r.id = room_id and r.owner_id = (select auth.uid())));
