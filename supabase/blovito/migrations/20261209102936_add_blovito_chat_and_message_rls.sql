create table if not exists public.blovito_conversations (
 id uuid primary key default gen_random_uuid(), listing_id uuid not null references public.blovito_listings(id) on delete cascade,
 buyer_id uuid not null references auth.users(id) on delete cascade, seller_id uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 constraint blovito_conversations_not_self check (buyer_id <> seller_id), constraint blovito_conversations_unique unique (listing_id,buyer_id));
create table if not exists public.blovito_messages (
 id uuid primary key default gen_random_uuid(), conversation_id uuid not null references public.blovito_conversations(id) on delete cascade,
 sender_id uuid not null references auth.users(id) on delete cascade, body text not null check (char_length(body) between 1 and 1000),
 created_at timestamptz not null default now(), read_at timestamptz, push_sent_at timestamptz);
create index if not exists blovito_conversations_buyer_updated_idx on public.blovito_conversations(buyer_id,updated_at desc);
create index if not exists blovito_conversations_seller_updated_idx on public.blovito_conversations(seller_id,updated_at desc);
create index if not exists blovito_messages_conversation_created_idx on public.blovito_messages(conversation_id,created_at);
alter table public.blovito_conversations enable row level security; alter table public.blovito_messages enable row level security;
drop policy if exists "BloVito conversation participants read" on public.blovito_conversations;
create policy "BloVito conversation participants read" on public.blovito_conversations for select to authenticated using (buyer_id=(select auth.uid()) or seller_id=(select auth.uid()));
drop policy if exists "BloVito message participants read" on public.blovito_messages;
create policy "BloVito message participants read" on public.blovito_messages for select to authenticated using (exists(select 1 from public.blovito_conversations c where c.id=conversation_id and (c.buyer_id=(select auth.uid()) or c.seller_id=(select auth.uid()))));
grant select on public.blovito_conversations,public.blovito_messages to authenticated;
do $$ begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='blovito_conversations') then alter publication supabase_realtime add table public.blovito_conversations; end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='blovito_messages') then alter publication supabase_realtime add table public.blovito_messages; end if;
end $$;