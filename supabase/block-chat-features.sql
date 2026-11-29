-- BLOCK Messenger: reactions and scheduled messages
-- Run this script once in Supabase Dashboard -> SQL Editor.

create table if not exists public.message_reactions (
  id uuid primary key default gen_random_uuid(),
  message_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  emoji text not null check (emoji in ('❤️','😂','👍','🔥','😮','😢')),
  created_at timestamptz not null default now(),
  unique (message_id, user_id, emoji)
);

alter table public.message_reactions enable row level security;
grant select, insert, delete on public.message_reactions to authenticated;

drop policy if exists "BLOCK reactions visible to chat participants" on public.message_reactions;
create policy "BLOCK reactions visible to chat participants"
on public.message_reactions for select to authenticated
using (
  exists (
    select 1 from public.messages m
    where m.id::text = message_reactions.message_id
      and (m.sender_id = auth.uid() or m.receiver_id = auth.uid())
  )
);

drop policy if exists "BLOCK users add own reactions" on public.message_reactions;
create policy "BLOCK users add own reactions"
on public.message_reactions for insert to authenticated
with check (
  user_id = auth.uid()
  and exists (
    select 1 from public.messages m
    where m.id::text = message_reactions.message_id
      and (m.sender_id = auth.uid() or m.receiver_id = auth.uid())
  )
);

drop policy if exists "BLOCK users remove own reactions" on public.message_reactions;
create policy "BLOCK users remove own reactions"
on public.message_reactions for delete to authenticated
using (
  user_id = auth.uid()
  and exists (
    select 1 from public.messages m
    where m.id::text = message_reactions.message_id
      and (m.sender_id = auth.uid() or m.receiver_id = auth.uid())
  )
);

create table if not exists public.scheduled_messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users(id) on delete cascade,
  receiver_id uuid not null references auth.users(id) on delete cascade,
  content text not null check (length(trim(content)) > 0),
  send_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists scheduled_messages_due_idx
on public.scheduled_messages(sender_id, send_at);

alter table public.scheduled_messages enable row level security;
grant select, insert, delete on public.scheduled_messages to authenticated;

drop policy if exists "BLOCK users manage own scheduled messages" on public.scheduled_messages;
create policy "BLOCK users manage own scheduled messages"
on public.scheduled_messages for all to authenticated
using (sender_id = auth.uid())
with check (sender_id = auth.uid());

create or replace function public.send_due_block_messages()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  item public.scheduled_messages%rowtype;
  sent_count integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  for item in
    select *
    from public.scheduled_messages
    where sender_id = auth.uid()
      and send_at <= now()
    order by send_at
    for update skip locked
  loop
    insert into public.messages (sender_id, receiver_id, content)
    values (item.sender_id, item.receiver_id, item.content);

    delete from public.scheduled_messages where id = item.id;
    sent_count := sent_count + 1;
  end loop;

  return sent_count;
end;
$$;

revoke all on function public.send_due_block_messages() from public;
grant execute on function public.send_due_block_messages() to authenticated;
