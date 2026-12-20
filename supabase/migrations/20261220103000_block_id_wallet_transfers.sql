
create table if not exists public.block_wallet_transfers (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete restrict,
  recipient_id uuid not null references public.profiles(id) on delete restrict,
  sender_username text not null,
  recipient_username text not null,
  amount bigint not null check (amount > 0),
  note text not null default '' check (char_length(note) <= 140),
  created_at timestamptz not null default now(),
  constraint block_wallet_transfers_not_self check (sender_id <> recipient_id)
);

create index if not exists block_wallet_transfers_sender_created_idx
  on public.block_wallet_transfers (sender_id, created_at desc);
create index if not exists block_wallet_transfers_recipient_created_idx
  on public.block_wallet_transfers (recipient_id, created_at desc);

alter table public.block_wallet_transfers enable row level security;
drop policy if exists "Wallet transfers visible to participants" on public.block_wallet_transfers;
create policy "Wallet transfers visible to participants"
  on public.block_wallet_transfers
  for select
  to authenticated
  using ((select auth.uid()) = sender_id or (select auth.uid()) = recipient_id);

revoke all on table public.block_wallet_transfers from anon, authenticated;
grant select on table public.block_wallet_transfers to authenticated;

insert into public.blovito_profiles (id, username, balance)
select p.id, 'block_' || lower(p.block_id), 0
from public.profiles p
left join public.blovito_profiles bp on bp.id = p.id
where bp.id is null
on conflict (id) do nothing;

create or replace function private.block_wallet_transfer(
  p_recipient_block_id text,
  p_amount bigint,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_sender_id uuid := auth.uid();
  v_recipient_id uuid;
  v_sender_username text;
  v_recipient_username text;
  v_sender_block_id text;
  v_recipient_block_id text;
  v_transfer_id uuid;
  v_sender_balance bigint;
  v_note text := left(btrim(coalesce(p_note, '')), 140);
begin
  if v_sender_id is null then
    raise exception using errcode = '28000', message = 'Войди в BLOCK, чтобы отправить BloCoin.';
  end if;
  if p_amount is null or p_amount < 1 or p_amount > 1000000 then
    raise exception using errcode = '22023', message = 'Сумма должна быть от 1 до 1 000 000 BloCoin.';
  end if;
  if p_recipient_block_id is null or upper(btrim(p_recipient_block_id)) !~ '^[A-HJ-NP-Z2-9]{4}$' then
    raise exception using errcode = '22023', message = 'Введи корректный четырёхзначный BLOCK ID.';
  end if;

  select p.id, p.username, p.block_id
    into v_recipient_id, v_recipient_username, v_recipient_block_id
  from public.profiles p
  where upper(p.block_id) = upper(btrim(p_recipient_block_id))
  limit 1;

  if v_recipient_id is null then
    raise exception using errcode = 'P0001', message = 'Пользователь с таким BLOCK ID не найден.';
  end if;
  if v_recipient_id = v_sender_id then
    raise exception using errcode = '22023', message = 'Нельзя переводить BloCoin самому себе.';
  end if;

  select p.username, p.block_id into v_sender_username, v_sender_block_id
  from public.profiles p where p.id = v_sender_id;
  if v_sender_username is null or v_sender_block_id is null then
    raise exception using errcode = 'P0001', message = 'Профиль отправителя BLOCK не найден.';
  end if;

  insert into public.blovito_profiles (id, username, balance)
  values (v_sender_id, 'block_' || lower(v_sender_block_id), 0)
  on conflict (id) do nothing;
  insert into public.blovito_profiles (id, username, balance)
  values (v_recipient_id, 'block_' || lower(v_recipient_block_id), 0)
  on conflict (id) do nothing;

  perform 1 from public.blovito_profiles bp
  where bp.id in (v_sender_id, v_recipient_id)
  order by bp.id for update;

  select bp.balance into v_sender_balance
  from public.blovito_profiles bp where bp.id = v_sender_id;
  if coalesce(v_sender_balance, 0) < p_amount then
    raise exception using errcode = 'P0001', message = 'Недостаточно BloCoin для этого перевода.';
  end if;

  update public.blovito_profiles set balance = balance - p_amount where id = v_sender_id;
  update public.blovito_profiles set balance = balance + p_amount where id = v_recipient_id;

  insert into public.block_wallet_transfers (
    sender_id, recipient_id, sender_username, recipient_username, amount, note
  ) values (v_sender_id, v_recipient_id, v_sender_username, v_recipient_username, p_amount, v_note)
  returning id into v_transfer_id;

  insert into public.blovito_ledger (user_id, amount, reason, reference_id)
  values
    (v_sender_id, -p_amount, 'transfer_sent', v_transfer_id::text),
    (v_recipient_id, p_amount, 'transfer_received', v_transfer_id::text);

  insert into public.blovito_notifications (user_id, title, body, url)
  values (
    v_recipient_id,
    'Получен перевод BloCoin',
    '@' || v_sender_username || ' отправил тебе ' || p_amount::text || ' BloCoin.',
    'block-id-wallet'
  );

  return jsonb_build_object(
    'ok', true,
    'transfer_id', v_transfer_id,
    'amount', p_amount,
    'balance', v_sender_balance - p_amount,
    'recipient_block_id', upper(btrim(p_recipient_block_id)),
    'recipient_username', v_recipient_username
  );
end;
$function$;

revoke all on function private.block_wallet_transfer(text, bigint, text) from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.block_wallet_transfer(text, bigint, text) to authenticated;

create or replace function public.block_wallet_transfer(
  p_recipient_block_id text,
  p_amount bigint,
  p_note text default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $function$
  select private.block_wallet_transfer(p_recipient_block_id, p_amount, p_note);
$function$;

revoke all on function public.block_wallet_transfer(text, bigint, text) from public, anon;
grant execute on function public.block_wallet_transfer(text, bigint, text) to authenticated;
