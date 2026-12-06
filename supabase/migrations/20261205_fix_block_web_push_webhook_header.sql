create table if not exists public.call_push_events (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users(id) on delete cascade,
  receiver_id uuid not null references auth.users(id) on delete cascade,
  call_id text not null,
  caller_name text not null default 'Пользователь BLOCK',
  created_at timestamptz not null default now()
);
create index if not exists call_push_events_receiver_created_idx on public.call_push_events (receiver_id, created_at desc);
alter table public.call_push_events enable row level security;
drop policy if exists "Users can create their own call push events" on public.call_push_events;
create policy "Users can create their own call push events" on public.call_push_events
for insert to authenticated with check (sender_id = (select auth.uid()) and receiver_id <> sender_id);
create or replace function public.block_send_message_push()
returns trigger language plpgsql security definer set search_path = ''
as $function$
declare push_secret text;
begin
  select decrypted_secret into push_secret from vault.decrypted_secrets
  where name = 'block_push_webhook_secret' limit 1;
  if push_secret is null or length(push_secret) = 0 then
    raise warning 'BLOCK PUSH: Vault secret missing';
    return new;
  end if;
  perform net.http_post(
    url := 'https://bohnivogyrohzbawyxpe.supabase.co/functions/v1/smart-processor',
    headers := jsonb_build_object('Content-Type','application/json','x-block-push-secret',push_secret),
    body := jsonb_build_object('type',tg_op,'table',tg_table_name,'schema',tg_table_schema,'record',to_jsonb(new),'old_record',null)
  );
  return new;
end;
$function$;
drop trigger if exists call_push_after_insert on public.call_push_events;
create trigger call_push_after_insert after insert on public.call_push_events
for each row execute function public.block_send_message_push();
