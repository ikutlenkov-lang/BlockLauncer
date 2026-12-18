-- BLOCK ARCADE: daily challenges and public XP leaderboard.
-- Apply to the Supabase project used by BLOCK.

create table if not exists public.block_arcade_scores (
  user_id uuid primary key references auth.users(id) on delete cascade,
  xp integer not null default 0 check (xp >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.block_arcade_daily_claims (
  user_id uuid not null references auth.users(id) on delete cascade,
  challenge_day date not null,
  created_at timestamptz not null default now(),
  primary key (user_id, challenge_day)
);

alter table public.block_arcade_scores enable row level security;
alter table public.block_arcade_daily_claims enable row level security;

drop policy if exists "BLOCK players can view Arcade XP" on public.block_arcade_scores;
create policy "BLOCK players can view Arcade XP"
  on public.block_arcade_scores for select to authenticated
  using (true);

grant select on public.block_arcade_scores to authenticated;
revoke all on public.block_arcade_daily_claims from anon, authenticated;

create or replace function public.block_arcade_claim_daily(p_day date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_xp integer;
begin
  if v_user is null then
    raise exception 'Authentication required';
  end if;
  if p_day is null or p_day <> (now() at time zone 'UTC')::date then
    raise exception 'Daily reward is available only for the current UTC day';
  end if;

  insert into public.block_arcade_daily_claims(user_id, challenge_day)
  values (v_user, p_day)
  on conflict (user_id, challenge_day) do nothing;

  if not found then
    select s.xp into v_xp
    from public.block_arcade_scores s
    where s.user_id = v_user;
    return coalesce(v_xp, 0);
  end if;

  insert into public.block_arcade_scores(user_id, xp, updated_at)
  values (v_user, 40, now())
  on conflict (user_id) do update
    set xp = public.block_arcade_scores.xp + 40,
        updated_at = now()
  returning xp into v_xp;

  return v_xp;
end;
$$;

revoke all on function public.block_arcade_claim_daily(date) from public, anon, authenticated;
grant execute on function public.block_arcade_claim_daily(date) to authenticated;
