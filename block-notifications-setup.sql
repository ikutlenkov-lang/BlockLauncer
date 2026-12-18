-- BLOCK unified notifications center
-- Safe to run more than once.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists public.block_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event_key text not null,
  type text not null check (type in ('direct_message','group_message','game_invite','incoming_call','blovita','system')),
  title text not null,
  body text not null default '',
  url text not null default './',
  metadata jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, event_key)
);

create index if not exists block_notifications_user_created_idx
  on public.block_notifications (user_id, created_at desc);
create index if not exists block_notifications_user_unread_idx
  on public.block_notifications (user_id, created_at desc)
  where read_at is null;

alter table public.block_notifications enable row level security;
revoke all on table public.block_notifications from public, anon, authenticated;
grant select, update, delete on table public.block_notifications to authenticated;

drop policy if exists "BLOCK users read own notifications" on public.block_notifications;
create policy "BLOCK users read own notifications"
  on public.block_notifications for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "BLOCK users update own notifications" on public.block_notifications;
create policy "BLOCK users update own notifications"
  on public.block_notifications for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "BLOCK users delete own notifications" on public.block_notifications;
create policy "BLOCK users delete own notifications"
  on public.block_notifications for delete to authenticated
  using ((select auth.uid()) = user_id);

create or replace function private.block_create_notification()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  recipient uuid;
begin
  if tg_table_name = 'messages' then
    if new.sender_id is null or new.receiver_id is null or new.sender_id = new.receiver_id then
      return new;
    end if;
    insert into public.block_notifications(user_id,event_key,type,title,body,metadata)
    values(
      new.receiver_id,'message:' || new.id::text,'direct_message','Новое сообщение',
      coalesce(nullif(left(btrim(new.content),160),''),'Вам отправили вложение'),
      jsonb_build_object('sender_id',new.sender_id,'message_id',new.id)
    )
    on conflict (user_id,event_key) do nothing;

  elsif tg_table_name = 'block_group_messages' then
    for recipient in
      select gm.user_id from public.block_group_members gm
      where gm.group_id = new.group_id and gm.user_id <> new.sender_id
    loop
      insert into public.block_notifications(user_id,event_key,type,title,body,metadata)
      values(
        recipient,'group-message:' || new.id::text || ':' || recipient::text,
        'group_message','Новое сообщение в группе',
        coalesce(nullif(left(btrim(new.content),160),''),'Новое сообщение'),
        jsonb_build_object('group_id',new.group_id,'sender_id',new.sender_id,'message_id',new.id)
      )
      on conflict (user_id,event_key) do nothing;
    end loop;

  elsif tg_table_name = 'block_game_invites' then
    if new.to_id = new.from_id then return new; end if;
    insert into public.block_notifications(user_id,event_key,type,title,body,metadata)
    values(
      new.to_id,'game-invite:' || new.id::text,'game_invite',
      'Приглашение в игру BLOCK','Вас пригласили сыграть в крестики-нолики',
      jsonb_build_object('invite_id',new.id,'sender_id',new.from_id,'game_key',new.game_key)
    )
    on conflict (user_id,event_key) do nothing;

  elsif tg_table_name = 'call_push_events' then
    insert into public.block_notifications(user_id,event_key,type,title,body,metadata)
    values(
      new.receiver_id,'incoming-call:' || new.id::text,'incoming_call',
      'Входящий звонок BLOCK',
      coalesce(nullif(new.caller_name,''),'Пользователь') || ' звонит вам',
      jsonb_build_object('call_id',new.call_id,'sender_id',new.sender_id)
    )
    on conflict (user_id,event_key) do nothing;

  elsif tg_table_name = 'blovito_notifications' then
    insert into public.block_notifications(user_id,event_key,type,title,body,url,metadata,created_at)
    values(
      new.user_id,'blovita:' || new.id::text,'blovita',
      new.title,new.body,coalesce(new.url,'./'),
      jsonb_build_object('source_id',new.id,'source','blovito'),
      coalesce(new.created_at,now())
    )
    on conflict (user_id,event_key) do nothing;
  end if;
  return new;
end;
$$;

revoke all on function private.block_create_notification() from public, anon, authenticated;

drop trigger if exists block_notify_direct_message on public.messages;
create trigger block_notify_direct_message after insert on public.messages
for each row execute function private.block_create_notification();

drop trigger if exists block_notify_group_message on public.block_group_messages;
create trigger block_notify_group_message after insert on public.block_group_messages
for each row execute function private.block_create_notification();

drop trigger if exists block_notify_game_invite on public.block_game_invites;
create trigger block_notify_game_invite after insert on public.block_game_invites
for each row execute function private.block_create_notification();

drop trigger if exists block_notify_incoming_call on public.call_push_events;
create trigger block_notify_incoming_call after insert on public.call_push_events
for each row execute function private.block_create_notification();

drop trigger if exists block_notify_blovita on public.blovito_notifications;
create trigger block_notify_blovita after insert on public.blovito_notifications
for each row execute function private.block_create_notification();

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname='supabase_realtime'
      and schemaname='public'
      and tablename='block_notifications'
  ) then
    alter publication supabase_realtime add table public.block_notifications;
  end if;
end $$;
