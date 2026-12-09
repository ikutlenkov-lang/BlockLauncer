-- BloVito listing photos: public read, owner-only upload/delete.
alter table public.blovito_listings
  add column if not exists image_urls text[] not null default '{}';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'blovito-listing-photos',
  'blovito-listing-photos',
  true,
  5242880,
  array['image/jpeg','image/png','image/webp','image/avif']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname='storage' and tablename='objects'
      and policyname='BloVito users upload own listing photos'
  ) then
    create policy "BloVito users upload own listing photos"
      on storage.objects for insert to authenticated
      with check (
        bucket_id = 'blovito-listing-photos'
        and (storage.foldername(name))[1] = (select auth.uid())::text
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname='storage' and tablename='objects'
      and policyname='BloVito users delete own listing photos'
  ) then
    create policy "BloVito users delete own listing photos"
      on storage.objects for delete to authenticated
      using (
        bucket_id = 'blovito-listing-photos'
        and (storage.foldername(name))[1] = (select auth.uid())::text
      );
  end if;
end $$;

-- Keep VAPID credentials in Supabase Vault, never in the public repository.
-- The three secrets are provisioned directly in Vault by the project owner.
create or replace function public.blovito_get_vapid_config()
returns jsonb
language sql
security definer
set search_path = public, vault, pg_temp
as $$
  select coalesce(jsonb_object_agg(name, decrypted_secret), '{}'::jsonb)
  from vault.decrypted_secrets
  where name in ('blovito_vapid_public_key','blovito_vapid_private_key','blovito_vapid_subject');
$$;
revoke all on function public.blovito_get_vapid_config() from public, anon, authenticated;
grant execute on function public.blovito_get_vapid_config() to service_role;
