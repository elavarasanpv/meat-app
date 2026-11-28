-- 0058: delivery time slots set by the admin.
-- Each row is a daily window in Indian time, whole hours (e.g. 7–9, or 7–8 and
-- 8–9). Customers see today's and tomorrow's windows that start at least an
-- hour from now. A window can hold at most meat_limit meat orders and
-- grocery_limit grocery orders (null = no limit). Seeded with today's 3 slots.
--
-- Rollback:
--   drop table if exists slot_windows;

create table if not exists slot_windows (
  id            uuid primary key default gen_random_uuid(),
  start_hour    int not null check (start_hour between 0 and 23),
  end_hour      int not null check (end_hour between 1 and 24),
  is_active     boolean not null default true,
  meat_limit    int check (meat_limit >= 0),
  grocery_limit int check (grocery_limit >= 0),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (end_hour > start_hour)
);
drop trigger if exists slot_windows_updated_at on slot_windows;
create trigger slot_windows_updated_at before update on slot_windows for each row execute function set_updated_at();
alter table slot_windows enable row level security;   -- through the API only
grant all on slot_windows to service_role;

insert into slot_windows (start_hour, end_hour)
select * from (values (7, 9), (12, 14), (17, 19)) v(s, e)
 where not exists (select 1 from slot_windows);

insert into supabase_migrations.schema_migrations (version, name)
values ('0058', 'slot_windows') on conflict (version) do nothing;
