-- BLOCK LIVE setup for Supabase
-- Run this whole script in Supabase Dashboard -> SQL Editor.
-- Posts are available to signed-in BLOCK users for five days.
-- Expired posts are hidden immediately and their rows/images are cleaned
-- the next time a signed-in user opens or refreshes the feed.

create table if not exists public.block_live_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  body text not null default '',
  image_path text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '5 days'),
  constraint block_live_body_length check (char_length(body) <= 1500),
  constraint block_live_body_or_image check (char_length(trim(body)) > 0 or image_path is not null)
);

create index if not exists block_live_posts_feed_idx
  on public.block_live_posts (created_at desc);
create index if not exists block_live_posts_expiry_idx
  on public.block_live_posts (expires_at);

create or replace function public.set_block_live_expiry()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.created_at := now();
  new.expires_at := new.created_at + interval '5 days';
  return new;
end;
$$;

drop trigger if exists block_live_set_expiry on public.block_live_posts;
create trigger block_live_set_expiry
before insert on public.block_live_posts
for each row execute function public.set_block_live_expiry();

alter table public.block_live_posts enable row level security;

drop policy if exists "Block Live users read active posts" on public.block_live_posts;
create policy "Block Live users read active posts"
on public.block_live_posts for select
to authenticated
using (expires_at > now());

drop policy if exists "Users create their own Block Live posts" on public.block_live_posts;
create policy "Users create their own Block Live posts"
on public.block_live_posts for insert
to authenticated
with check (user_id = auth.uid());

drop policy if exists "Users delete their own Block Live posts" on public.block_live_posts;
create policy "Users delete their own Block Live posts"
on public.block_live_posts for delete
to authenticated
using (user_id = auth.uid());

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('block-live-images', 'block-live-images', false, 5242880,
        array['image/jpeg','image/png','image/webp','image/gif','image/avif'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Block Live images readable" on storage.objects;
create policy "Block Live images readable"
on storage.objects for select
to authenticated
using (bucket_id = 'block-live-images');

drop policy if exists "Users upload their own Block Live images" on storage.objects;
create policy "Users upload their own Block Live images"
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'block-live-images'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "Users delete their own Block Live images" on storage.objects;
create policy "Users delete their own Block Live images"
on storage.objects for delete
to authenticated
using (
  bucket_id = 'block-live-images'
  and (storage.foldername(name))[1] = auth.uid()::text
);

create or replace function public.cleanup_expired_block_live_posts()
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare
  removed_paths text[];
begin
  with deleted as (
    delete from public.block_live_posts
    where expires_at <= now()
      and user_id = auth.uid()
    returning image_path
  )
  select coalesce(array_agg(image_path) filter (where image_path is not null), array[]::text[])
  into removed_paths
  from deleted;

  return removed_paths;
end;
$$;

revoke all on function public.cleanup_expired_block_live_posts() from public, anon;
grant execute on function public.cleanup_expired_block_live_posts() to authenticated;

grant select, insert, delete on public.block_live_posts to authenticated;
