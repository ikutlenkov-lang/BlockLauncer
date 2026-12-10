-- Allow newly submitted BloVito listings to enter the moderation queue.
-- The live database had a default and INSERT policy for 'pending', but its
-- status CHECK constraint did not permit that value, so every new listing failed.
alter table public.blovito_listings
  drop constraint if exists blovito_listings_status_check;

alter table public.blovito_listings
  add constraint blovito_listings_status_check
  check (status in ('pending', 'active', 'sold', 'removed'));

alter table public.blovito_listings
  alter column status set default 'pending';
