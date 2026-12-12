-- BLOCK direct one-to-one call setup.
-- Applied to main Supabase project: bohnivogyrohzbawyxpe

-- Only the intended receiver may read incoming call invitations.
create policy "BLOCK direct call invites receive"
on public.call_push_events
for select
to authenticated
using (receiver_id = (select auth.uid()));

grant select on table public.call_push_events to authenticated;

-- Publish invite inserts to Realtime so the receiving client can display the call sheet.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'call_push_events'
  ) then
    alter publication supabase_realtime add table public.call_push_events;
  end if;
end
$$;

-- Private signaling topics include both user IDs. Only these two accounts can
-- subscribe and send Broadcast messages on that call's topic.
create policy "BLOCK direct calls receive"
on realtime.messages
for select
to authenticated
using (
  extension = 'broadcast'
  and split_part(realtime.topic(), ':', 1) = 'block-direct-call'
  and (select auth.uid())::text in (
    split_part(realtime.topic(), ':', 2),
    split_part(realtime.topic(), ':', 3)
  )
);

create policy "BLOCK direct calls send"
on realtime.messages
for insert
to authenticated
with check (
  extension = 'broadcast'
  and split_part(realtime.topic(), ':', 1) = 'block-direct-call'
  and (select auth.uid())::text = realtime.messages.payload->>'from'
  and split_part(realtime.topic(), ':', 2) = least(
    realtime.messages.payload->>'from',
    realtime.messages.payload->>'to'
  )
  and split_part(realtime.topic(), ':', 3) = greatest(
    realtime.messages.payload->>'from',
    realtime.messages.payload->>'to'
  )
);
