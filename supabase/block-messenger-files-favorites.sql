-- BLOCK Messenger: self-chat (Избранное) + APK/EXE file support
-- Run once in Supabase Dashboard -> SQL Editor.
-- This adds only self-chat permissions and updates the existing private file bucket.

grant select, insert on public.messages to authenticated;

drop policy if exists "BLOCK users can read their own Favorites messages" on public.messages;
create policy "BLOCK users can read their own Favorites messages"
on public.messages
for select
to authenticated
using (sender_id = auth.uid() and receiver_id = auth.uid());

drop policy if exists "BLOCK users can send messages to their own Favorites" on public.messages;
create policy "BLOCK users can send messages to their own Favorites"
on public.messages
for insert
to authenticated
with check (sender_id = auth.uid() and receiver_id = auth.uid());

-- Keep the bucket private. Allow APK and Windows EXE MIME types and raise
-- the per-file limit to 50 MB. Existing MIME allowlists are preserved and extended.
update storage.buckets
set
  file_size_limit = 52428800,
  allowed_mime_types = case
    when allowed_mime_types is null then null
    else (
      select array_agg(distinct mime_type)
      from unnest(
        allowed_mime_types || array[
          'application/vnd.android.package-archive',
          'application/x-msdownload',
          'application/vnd.microsoft.portable-executable',
          'application/octet-stream'
        ]::text[]
      ) as mime_type
    )
  end
where id = 'block-files';

-- Existing Storage RLS policies should continue to enforce that users upload
-- only into their own folder (user UUID as the first path segment).
