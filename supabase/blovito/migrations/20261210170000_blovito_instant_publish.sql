-- BloVito instant publishing: no moderation queue.
-- Promote any waiting listings, make active the only valid publication state,
-- and allow authenticated sellers to insert their own active listings directly.
begin;

update public.blovito_listings
set status = 'active'
where status = 'pending';

alter table public.blovito_listings
  drop constraint if exists blovito_listings_status_check;

alter table public.blovito_listings
  add constraint blovito_listings_status_check
  check (status in ('active', 'sold', 'removed'));

alter table public.blovito_listings
  alter column status set default 'active';

drop policy if exists "BloVito users create own listings" on public.blovito_listings;
drop policy if exists "BloVito users publish own listings immediately" on public.blovito_listings;
create policy "BloVito users publish own listings immediately"
  on public.blovito_listings
  for insert
  to authenticated
  with check (
    seller_id = (select auth.uid())
    and status = 'active'
    and category in ('Книги','Игры','Одежда','Игрушки','Рукоделие','Коллекции')
  );

drop policy if exists "BloVito sellers update own listings" on public.blovito_listings;
drop policy if exists "BloVito sellers update own active listings" on public.blovito_listings;
create policy "BloVito sellers update own active listings"
  on public.blovito_listings
  for update
  to authenticated
  using (seller_id = (select auth.uid()) and status = 'active')
  with check (
    seller_id = (select auth.uid())
    and status = 'active'
    and category in ('Книги','Игры','Одежда','Игрушки','Рукоделие','Коллекции')
  );

commit;
