-- 0059: quick delivery and grocery slot batches.
--  • verticals: quick delivery per category (on/off, extra charge, promised
--    minutes) and how many orders one rider takes in a slot trip.
--  • slot_windows: how long before the slot the shop is reminded to finish
--    packing, and when the rider is sent with whatever is packed.
--  • delivery_batches: one shop's grocery orders for one slot. Riders are rung
--    for the batch, not for each order.
--  • orders: quick flag and its charge (the charge is also inside
--    delivery_fee, so every total stays right), and the batch it rides in.
--
-- Rollback:
--   alter table orders drop column batch_id, drop column quick_fee, drop column is_quick;
--   drop table if exists delivery_batches;
--   alter table slot_windows drop column remind_min, drop column release_min;
--   alter table verticals drop column quick_enabled, drop column quick_fee, drop column quick_minutes, drop column batch_max;

alter table verticals
  add column if not exists quick_enabled boolean not null default false,
  add column if not exists quick_fee     numeric(10,2) not null default 0 check (quick_fee >= 0),
  add column if not exists quick_minutes int not null default 30 check (quick_minutes between 10 and 180),
  add column if not exists batch_max     int not null default 10 check (batch_max between 1 and 30);

alter table slot_windows
  add column if not exists remind_min  int not null default 45 check (remind_min between 0 and 240),
  add column if not exists release_min int not null default 30 check (release_min between 0 and 240);

create table if not exists delivery_batches (
  id          uuid primary key default gen_random_uuid(),
  dealer_id   uuid not null references dealers(id) on delete cascade,
  slot_start  timestamptz not null,
  slot_end    timestamptz not null,
  status      text not null default 'open' check (status in ('open', 'released', 'taken', 'done')),
  rider_id    uuid references delivery_partners(id) on delete set null,
  reminded_at timestamptz,          -- shop told to finish packing
  released_at timestamptz,          -- riders first rung
  rung_at     timestamptz,          -- riders last rung
  rings       int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists delivery_batches_live on delivery_batches (status, slot_start) where status <> 'done';
create index if not exists delivery_batches_shop on delivery_batches (dealer_id, slot_start);
drop trigger if exists delivery_batches_updated_at on delivery_batches;
create trigger delivery_batches_updated_at before update on delivery_batches for each row execute function set_updated_at();
alter table delivery_batches enable row level security;   -- through the API only
grant all on delivery_batches to service_role;

alter table orders
  add column if not exists is_quick  boolean not null default false,
  add column if not exists quick_fee numeric(10,2),
  add column if not exists batch_id  uuid references delivery_batches(id) on delete set null;
create index if not exists orders_batch on orders (batch_id) where batch_id is not null;
comment on column orders.quick_fee is 'Extra charge for quick delivery; already included in delivery_fee';

insert into supabase_migrations.schema_migrations (version, name)
values ('0059', 'quick_and_batches') on conflict (version) do nothing;
