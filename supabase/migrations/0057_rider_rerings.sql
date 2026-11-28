-- 0057: a packed order nobody takes is rung to riders again.
--  • orders.rider_rung_at: when riders were last rung for it; a rider's skip
--    hides the order only until the next ring.
--  • orders.rider_rings: how many times (the first ring counts).
-- The API rings again every 5 minutes while the order is packed with no rider,
-- and the admin is alerted to assign one by hand.
--
-- Rollback:
--   alter table orders drop column rider_rung_at, drop column rider_rings;

alter table orders add column if not exists rider_rung_at timestamptz;
alter table orders add column if not exists rider_rings int not null default 0;
comment on column orders.rider_rung_at is 'When riders were last rung for this packed order; skips before it no longer hide it';

insert into supabase_migrations.schema_migrations (version, name)
values ('0057', 'rider_rerings') on conflict (version) do nothing;
