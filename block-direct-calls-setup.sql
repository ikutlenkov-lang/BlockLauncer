-- BLOCK personal one-to-one call signaling policies.
-- Run in the main BLOCK Supabase project: bohnivogyrohzbawyxpe
create policy "BLOCK direct inbox receive"
on realtime.messages for select to authenticated
using (extension='broadcast' and realtime.topic()='block-direct-inbox:'||(select auth.uid())::text);
create policy "BLOCK direct inbox send"
on realtime.messages for insert to authenticated
with check (
 extension='broadcast' and realtime.topic() like 'block-direct-inbox:%'
 and (realtime.messages.payload is null or (
  realtime.messages.payload->>'from'=(select auth.uid())::text
  and realtime.messages.payload->>'to'=split_part(realtime.topic(),':',2)
 ))
);
create policy "BLOCK direct calls receive"
on realtime.messages for select to authenticated
using (
 extension='broadcast' and split_part(realtime.topic(),':',1)='block-direct-call'
 and (select auth.uid())::text in (split_part(realtime.topic(),':',2),split_part(realtime.topic(),':',3))
);
create policy "BLOCK direct calls send"
on realtime.messages for insert to authenticated
with check (
 extension='broadcast' and split_part(realtime.topic(),':',1)='block-direct-call'
 and (select auth.uid())::text=realtime.messages.payload->>'from'
 and split_part(realtime.topic(),':',2)=least(realtime.messages.payload->>'from',realtime.messages.payload->>'to')
 and split_part(realtime.topic(),':',3)=greatest(realtime.messages.payload->>'from',realtime.messages.payload->>'to')
);
