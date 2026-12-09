create extension if not exists pg_cron;

create table public.blovito_profiles (
 id uuid primary key references auth.users(id) on delete cascade,
 username text not null,
 balance bigint not null default 0 check(balance>=0),
 streak integer not null default 0,
 last_claim_date date,
 timezone text not null default 'Europe/Moscow',
 created_at timestamptz not null default now()
);
create unique index blovito_profiles_username_lower_uq on public.blovito_profiles(lower(username));
create table public.blovito_listings (
 id uuid primary key default gen_random_uuid(),
 seller_id uuid not null references public.blovito_profiles(id) on delete cascade,
 title text not null check(char_length(title) between 2 and 70),
 description text not null check(char_length(description) between 2 and 600),
 category text not null check (category in ('Книги','Игры','Одежда','Игрушки','Рукоделие','Коллекции')),
 price bigint not null check(price between 1 and 100000),
 image_url text,
 status text not null default 'pending' check(status in ('pending','active','sold','removed')),
 created_at timestamptz not null default now()
);
create index blovito_listings_active_created_idx on public.blovito_listings(status,created_at desc);
create table public.blovito_orders (
 id uuid primary key default gen_random_uuid(),
 listing_id uuid not null references public.blovito_listings(id),
 buyer_id uuid not null references public.blovito_profiles(id),
 seller_id uuid not null references public.blovito_profiles(id),
 price bigint not null check(price>0),
 status text not null default 'awaiting_handover' check(status in ('awaiting_handover','handed_over','cancelled')),
 created_at timestamptz not null default now(),
 push_sent_at timestamptz,
 reminder_sent_at timestamptz
);
create index blovito_orders_reminder_idx on public.blovito_orders(status,created_at) where reminder_sent_at is null;
create index blovito_orders_push_pending_idx on public.blovito_orders(status,created_at) where push_sent_at is null;
create table public.blovito_ledger (
 id bigint generated always as identity primary key,
 user_id uuid not null references public.blovito_profiles(id) on delete cascade,
 amount bigint not null, reason text not null, reference_id uuid, created_at timestamptz not null default now()
);
create table public.blovito_notifications (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.blovito_profiles(id) on delete cascade,
 title text not null, body text not null, url text not null default './',
 read_at timestamptz, created_at timestamptz not null default now()
);
create table public.blovito_push_subscriptions (
 id bigint generated always as identity primary key,
 user_id uuid not null references public.blovito_profiles(id) on delete cascade,
 endpoint text not null unique, p256dh text not null, auth text not null, created_at timestamptz not null default now()
);
create table public.blovito_system_secrets(name text primary key,secret text not null);
revoke all on public.blovito_system_secrets from public,anon,authenticated;
insert into public.blovito_system_secrets values('cron',encode(gen_random_bytes(32),'hex')) on conflict(name) do nothing;

create or replace function public.blovito_new_profile() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 insert into public.blovito_profiles(id,username) values(new.id,coalesce(new.raw_user_meta_data->>'username',split_part(new.email,'@',1)));
 return new;
end; $$;
revoke all on function public.blovito_new_profile() from public,anon,authenticated;
create trigger blovito_auth_user_created after insert on auth.users for each row execute function public.blovito_new_profile();

create or replace function public.blovito_claim_daily_bonus() returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_uid uuid:=auth.uid(); v_today date:=(now() at time zone 'UTC')::date; v_last date; v_streak integer; v_reward integer:=10; v_week boolean:=false;
begin
 if v_uid is null then raise exception 'Нужно войти в аккаунт'; end if;
 select last_claim_date,streak into v_last,v_streak from public.blovito_profiles where id=v_uid for update;
 if v_last=v_today then raise exception 'Бонус за сегодня уже получен'; end if;
 if v_last=v_today-1 then v_streak:=v_streak+1; else v_streak:=1; end if;
 if v_streak%7=0 then v_reward:=v_reward+50; v_week:=true; end if;
 update public.blovito_profiles set balance=balance+v_reward,streak=v_streak,last_claim_date=v_today where id=v_uid;
 insert into public.blovito_ledger(user_id,amount,reason) values(v_uid,v_reward,case when v_week then 'daily_streak_week' else 'daily_login' end);
 return jsonb_build_object('reward',v_reward,'week_bonus',v_week,'streak',v_streak);
end; $$;
revoke all on function public.blovito_claim_daily_bonus() from public,anon;
grant execute on function public.blovito_claim_daily_bonus() to authenticated;

create or replace function public.blovito_purchase_listing(p_listing_id uuid) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_uid uuid:=auth.uid(); v_listing public.blovito_listings%rowtype; v_order uuid;
begin
 if v_uid is null then raise exception 'Нужно войти в аккаунт'; end if;
 select * into v_listing from public.blovito_listings where id=p_listing_id for update;
 if not found or v_listing.status<>'active' then raise exception 'Объявление уже недоступно'; end if;
 if v_listing.seller_id=v_uid then raise exception 'Нельзя купить собственное объявление'; end if;
 update public.blovito_profiles set balance=balance-v_listing.price where id=v_uid and balance>=v_listing.price;
 if not found then raise exception 'Недостаточно BloCoin'; end if;
 update public.blovito_profiles set balance=balance+v_listing.price where id=v_listing.seller_id;
 update public.blovito_listings set status='sold' where id=p_listing_id;
 insert into public.blovito_orders(listing_id,buyer_id,seller_id,price) values(p_listing_id,v_uid,v_listing.seller_id,v_listing.price) returning id into v_order;
 insert into public.blovito_ledger(user_id,amount,reason,reference_id) values(v_uid,-v_listing.price,'purchase',v_order),(v_listing.seller_id,v_listing.price,'sale',v_order);
 insert into public.blovito_notifications(user_id,title,body) values(v_listing.seller_id,'Новая покупка в BloVito','Твою вещь «'||v_listing.title||'» купили. Подготовь её к безопасной передаче.');
 return jsonb_build_object('order_id',v_order);
end; $$;
revoke all on function public.blovito_purchase_listing(uuid) from public,anon;
grant execute on function public.blovito_purchase_listing(uuid) to authenticated;

create or replace function public.blovito_mark_handed_over(p_order_id uuid) returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if auth.uid() is null then raise exception 'Нужно войти в аккаунт'; end if;
 update public.blovito_orders set status='handed_over' where id=p_order_id and seller_id=auth.uid() and status='awaiting_handover';
 if not found then raise exception 'Заказ не найден или уже закрыт'; end if;
end; $$;
revoke all on function public.blovito_mark_handed_over(uuid) from public,anon;
grant execute on function public.blovito_mark_handed_over(uuid) to authenticated;

alter table public.blovito_profiles enable row level security;
alter table public.blovito_listings enable row level security;
alter table public.blovito_orders enable row level security;
alter table public.blovito_ledger enable row level security;
alter table public.blovito_notifications enable row level security;
alter table public.blovito_push_subscriptions enable row level security;
alter table public.blovito_system_secrets enable row level security;
create policy "BloVito profiles readable by signed-in users" on public.blovito_profiles for select to authenticated using(true);
create policy "BloVito listings public read" on public.blovito_listings for select to anon,authenticated using(status='active' or seller_id=auth.uid() or exists(select 1 from public.blovito_orders o where o.listing_id=blovito_listings.id and (o.buyer_id=auth.uid() or o.seller_id=auth.uid())));
create policy "BloVito users create own listings" on public.blovito_listings for insert to authenticated with check(seller_id=auth.uid() and status='pending' and category in ('Книги','Игры','Одежда','Игрушки','Рукоделие','Коллекции'));
create policy "BloVito sellers update own listings" on public.blovito_listings for update to authenticated using(seller_id=auth.uid() and status='pending') with check(seller_id=auth.uid() and status='pending' and category in ('Книги','Игры','Одежда','Игрушки','Рукоделие','Коллекции'));
create policy "BloVito sellers remove own listings" on public.blovito_listings for delete to authenticated using(seller_id=auth.uid());
create policy "BloVito order participants read" on public.blovito_orders for select to authenticated using(buyer_id=auth.uid() or seller_id=auth.uid());
create policy "BloVito ledger owner read" on public.blovito_ledger for select to authenticated using(user_id=auth.uid());
create policy "BloVito notifications owner read" on public.blovito_notifications for select to authenticated using(user_id=auth.uid());
create policy "BloVito notifications owner update" on public.blovito_notifications for update to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy "BloVito push owner read" on public.blovito_push_subscriptions for select to authenticated using(user_id=auth.uid());
create policy "BloVito push owner insert" on public.blovito_push_subscriptions for insert to authenticated with check(user_id=auth.uid());
create policy "BloVito push owner update" on public.blovito_push_subscriptions for update to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy "BloVito push owner delete" on public.blovito_push_subscriptions for delete to authenticated using(user_id=auth.uid());
grant usage on schema public to anon,authenticated;
grant select on public.blovito_listings to anon,authenticated;
grant select on public.blovito_profiles to authenticated;
grant insert,update,delete on public.blovito_listings to authenticated;
grant select on public.blovito_orders,public.blovito_ledger,public.blovito_notifications,public.blovito_push_subscriptions to authenticated;
grant update on public.blovito_notifications to authenticated;
grant insert,update,delete on public.blovito_push_subscriptions to authenticated;
grant usage,select on sequence public.blovito_ledger_id_seq,public.blovito_push_subscriptions_id_seq to authenticated;

create or replace function public.blovito_cron_dispatch() returns bigint language plpgsql security definer set search_path=public,net,pg_temp as $$
declare v_secret text; v_request bigint;
begin
 select secret into v_secret from public.blovito_system_secrets where name='cron';
 select net.http_post(url:='https://bohnivogyrohzbawyxpe.supabase.co/functions/v1/blovito-reminders',headers:=jsonb_build_object('Content-Type','application/json','x-blovito-cron-secret',v_secret),body:=jsonb_build_object('action','reminders')) into v_request;
 return v_request;
end; $$;
revoke all on function public.blovito_cron_dispatch() from public,anon,authenticated;

create or replace function public.blovito_verify_cron_secret(p_secret text)
returns boolean language sql security definer set search_path=public,pg_temp
as $ select exists(select 1 from public.blovito_system_secrets where name='cron' and secret=p_secret); $;
revoke all on function public.blovito_verify_cron_secret(text) from public,anon,authenticated;
grant execute on function public.blovito_verify_cron_secret(text) to service_role;
grant select on public.blovito_profiles,public.blovito_listings,public.blovito_orders,public.blovito_push_subscriptions to service_role;
grant insert on public.blovito_notifications to service_role;
grant update on public.blovito_orders to service_role;
grant delete on public.blovito_push_subscriptions to service_role;

select cron.schedule('blovito-hourly-reminders','0 * * * *','select public.blovito_cron_dispatch();');

create or replace function public.blovito_claim_daily_bonus()
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 v_uid uuid := auth.uid();
 v_today date;
 v_tz text;
 v_last date;
 v_streak integer;
 v_reward integer := 10;
 v_week boolean := false;
begin
 if v_uid is null then raise exception 'Нужно войти в аккаунт'; end if;
 select last_claim_date,streak,timezone into v_last,v_streak,v_tz
 from public.blovito_profiles where id=v_uid for update;
 v_today := (now() at time zone coalesce(v_tz,'Europe/Moscow'))::date;
 if v_last=v_today then raise exception 'Бонус за сегодня уже получен'; end if;
 if v_last=v_today-1 then v_streak:=v_streak+1; else v_streak:=1; end if;
 if v_streak % 7=0 then v_reward:=v_reward+50; v_week:=true; end if;
 update public.blovito_profiles set balance=balance+v_reward,streak=v_streak,last_claim_date=v_today where id=v_uid;
 insert into public.blovito_ledger(user_id,amount,reason) values(v_uid,v_reward,case when v_week then 'daily_streak_week' else 'daily_login' end);
 return jsonb_build_object('reward',v_reward,'week_bonus',v_week,'streak',v_streak);
end; $$;
revoke all on function public.blovito_claim_daily_bonus() from public,anon;
grant execute on function public.blovito_claim_daily_bonus() to authenticated;
