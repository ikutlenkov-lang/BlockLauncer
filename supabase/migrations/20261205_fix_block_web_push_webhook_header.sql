-- BLOCK Web Push: fix webhook authentication.
-- Use a dedicated header because Supabase treats Authorization as a platform credential.
create or replace function public.block_send_message_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  push_secret text;
begin
  select decrypted_secret
    into push_secret
  from vault.decrypted_secrets
  where name = 'block_push_webhook_secret'
  limit 1;

  if push_secret is null or length(push_secret) = 0 then
    raise warning 'BLOCK PUSH: Vault secret missing';
    return new;
  end if;

  perform net.http_post(
    url := 'https://bohnivogyrohzbawyxpe.supabase.co/functions/v1/smart-processor',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-block-push-secret', push_secret
    ),
    body := jsonb_build_object(
      'type', tg_op,
      'table', tg_table_name,
      'schema', tg_table_schema,
      'record', to_jsonb(new),
      'old_record', null
    )
  );

  return new;
end;
$function$;

-- Remove the old duplicate webhook, which sent the secret in Authorization.
drop trigger if exists "messages-push" on public.messages;
