-- Restrict BLOCK CALLS signaling and presence to authenticated room members.
drop policy if exists "BLOCK call members can receive room realtime" on realtime.messages;
create policy "BLOCK call members can receive room realtime"
on realtime.messages for select to authenticated
using (
  extension in ('broadcast','presence')
  and exists (
    select 1 from public.block_call_members m
    join public.block_call_rooms r on r.id=m.room_id
    where m.user_id=(select auth.uid())
      and ('block-call-' || m.room_id::text)=(select realtime.topic())
      and r.is_active=true and r.expires_at>now()
  )
);
drop policy if exists "BLOCK call members can send room realtime" on realtime.messages;
create policy "BLOCK call members can send room realtime"
on realtime.messages for insert to authenticated
with check (
  extension in ('broadcast','presence')
  and exists (
    select 1 from public.block_call_members m
    join public.block_call_rooms r on r.id=m.room_id
    where m.user_id=(select auth.uid())
      and ('block-call-' || m.room_id::text)=(select realtime.topic())
      and r.is_active=true and r.expires_at>now()
  )
);
