-- 0077: Custom cakes: let the server use the two new tables.
--
-- 0076 made cake_requests and cake_request_events but did not give the
-- server's own role (service_role) the right to read and write them, so
-- sending a request failed with "permission denied for table cake_requests".
-- Every other table of the app gets this line in its own migration; 0076
-- missed it. Nothing else changes: no data, no other table.
--
-- The apps never read these tables directly (everything goes through the
-- server), so customers and shops get no new right here.
--
-- Safe to run twice. To undo:
--   revoke all on cake_requests, cake_request_events from service_role;
--   revoke usage, select on sequence cake_request_seq from service_role;

begin;

grant all on cake_requests, cake_request_events to service_role;
-- The CK-1214-0001 numbers come from this counter.
grant usage, select on sequence cake_request_seq to service_role;

insert into supabase_migrations.schema_migrations (version, name)
values ('0077', 'cake_grants') on conflict (version) do nothing;

commit;
