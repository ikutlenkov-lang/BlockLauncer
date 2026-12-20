
create or replace function private.block_wallet_ensure()
returns bigint
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_username text;
  v_block_id text;
  v_balance bigint;
begin
  if v_user_id is null then
    raise exception using errcode = '28000', message = 'Войди в BLOCK, чтобы открыть Wallet.';
  end if;
  select p.username, p.block_id into v_username, v_block_id
  from public.profiles p where p.id = v_user_id;
  if v_username is null or v_block_id is null then
    raise exception using errcode = 'P0001', message = 'Профиль BLOCK ещё не создан.';
  end if;
  insert into public.blovito_profiles (id, username, balance)
  values (v_user_id, 'block_' || lower(v_block_id), 0)
  on conflict (id) do nothing;
  select bp.balance into v_balance
  from public.blovito_profiles bp where bp.id = v_user_id;
  return coalesce(v_balance, 0);
end;
$function$;

revoke all on function private.block_wallet_ensure() from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.block_wallet_ensure() to authenticated;

create or replace function public.block_wallet_ensure()
returns bigint
language sql
security invoker
set search_path = ''
as $function$
  select private.block_wallet_ensure();
$function$;

revoke all on function public.block_wallet_ensure() from public, anon;
grant execute on function public.block_wallet_ensure() to authenticated;
