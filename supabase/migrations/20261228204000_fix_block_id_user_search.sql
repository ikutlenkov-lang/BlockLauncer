create or replace function private.block_find_user_by_id(p_block_id text)
returns table (
  id uuid,
  username text,
  avatar_url text,
  block_id text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    p.id,
    p.username,
    p.avatar_url,
    p.block_id
  from public.profiles p
  where auth.uid() is not null
    and p.block_id is not null
    and upper(btrim(p.block_id)) = upper(btrim(coalesce(p_block_id, '')))
  limit 1;
$function$;

revoke all on function private.block_find_user_by_id(text) from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function private.block_find_user_by_id(text) to authenticated;

create or replace function public.block_find_user_by_id(p_block_id text)
returns table (
  id uuid,
  username text,
  avatar_url text,
  block_id text
)
language sql
stable
security invoker
set search_path = ''
as $function$
  select * from private.block_find_user_by_id(p_block_id);
$function$;

revoke all on function public.block_find_user_by_id(text) from public, anon;
grant execute on function public.block_find_user_by_id(text) to authenticated;
