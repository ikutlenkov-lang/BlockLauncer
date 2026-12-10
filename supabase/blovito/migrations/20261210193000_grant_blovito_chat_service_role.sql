-- BloVito: grant Edge Functions the table privileges they need
-- for buyer/seller chat and the scheduled message reminder worker.
-- RLS is still enabled; these grants only allow the server-side service_role
-- to access the tables after the function has authenticated and authorized
-- the requesting user.

grant select, insert, update
  on table public.blovito_conversations
  to service_role;

grant select, insert, update
  on table public.blovito_messages
  to service_role;
