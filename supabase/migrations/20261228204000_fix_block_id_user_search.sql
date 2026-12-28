create or replace function public.block_find_user_by_id(p_block_id text)
returns table (
  id uuid,
  username text,
  avatar_url text,
  status_text text,
  block_id text
)
language sql
stable
set search_path = ''
as $function$
  select
    p.id,
    p.username,
    p.avatar_url,
    p.status_text,
    p.block_id
  from public.profiles p
  where auth.uid() is not null
    and p.id <> (select auth.uid())
    and p.block_id is not null
    and upper(btrim(p.block_id)) = upper(btrim(coalesce(p_block_id, '')))
    and upper(btrim(coalesce(p_block_id, ''))) ~ '^[A-HJ-NP-Z2-9]{4}$'
  limit 1;
$function$;
