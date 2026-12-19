-- BLOCK ID: read receipts for real message statistics.
-- Existing messages keep read_at = NULL; historical reads cannot be reconstructed.

alter table public.messages
  add column if not exists read_at timestamptz;

create index if not exists messages_receiver_unread_idx
  on public.messages (receiver_id, sender_id, created_at)
  where read_at is null;

drop policy if exists "BLOCK recipients can mark messages as read" on public.messages;
create policy "BLOCK recipients can mark messages as read"
  on public.messages
  for update
  to authenticated
  using (receiver_id = (select auth.uid()))
  with check (receiver_id = (select auth.uid()));

-- Keep the existing sender-only content editing, but prevent recipients
-- from changing message content while allowing read_at updates.
revoke update on table public.messages from authenticated;
revoke update (id, sender_id, receiver_id, content, attachment_path, attachment_name, created_at, read_at)
  on table public.messages from authenticated;
grant update (content, read_at) on table public.messages to authenticated;

create or replace function public.block_guard_message_updates()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.sender_id is distinct from old.sender_id
     or new.receiver_id is distinct from old.receiver_id
     or new.attachment_path is distinct from old.attachment_path
     or new.attachment_name is distinct from old.attachment_name
     or new.created_at is distinct from old.created_at then
    raise exception 'Message identity and attachments cannot be changed';
  end if;

  if new.content is distinct from old.content
     and auth.uid() is distinct from old.sender_id then
    raise exception 'Only the sender can edit message content';
  end if;

  if new.read_at is distinct from old.read_at then
    if auth.uid() is distinct from old.receiver_id then
      raise exception 'Only the receiver can mark a message as read';
    end if;
    if old.read_at is not null and new.read_at is null then
      raise exception 'Read receipts cannot be cleared';
    end if;
    new.read_at := coalesce(old.read_at, now());
  end if;

  return new;
end;
$$;

drop trigger if exists block_guard_message_updates on public.messages;
create trigger block_guard_message_updates
  before update on public.messages
  for each row
  execute function public.block_guard_message_updates();

notify pgrst, 'reload schema';
