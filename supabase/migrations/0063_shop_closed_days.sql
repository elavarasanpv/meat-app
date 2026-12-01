-- Shop closed days, and orders a shop says it cannot do.
--
-- 1. dealer_closed_days: the days (India dates) a shop said it is closed:
--    today, tomorrow or any later date. A day with a row takes no new orders.
--    The shop's open switch stays as it is, so the shop is open again by
--    itself the day after.
-- 2. shop_order_issues: "I cannot do this order", sent by a shop that is
--    closing with orders in hand. The admin sees it and decides what to do.
-- 3. meat_catalog(): a shop closed today does not count as open.
-- 4. meat_open_days(): for an address, the next 15 days and whether a meat
--    shop serving it takes orders on each. The customer app hides the closed
--    days and the server refuses an order for one.

create table if not exists dealer_closed_days (
  dealer_id uuid not null references dealers(id) on delete cascade,
  day date not null,
  created_at timestamptz not null default now(),
  primary key (dealer_id, day)
);
create index if not exists dealer_closed_days_day on dealer_closed_days (day);
-- Read and written by the API only.
alter table dealer_closed_days enable row level security;

create table if not exists shop_order_issues (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  dealer_id uuid not null references dealers(id) on delete cascade,
  reason text not null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references profiles(id)
);
-- One open issue per order and shop.
create unique index if not exists shop_order_issues_open on shop_order_issues (order_id, dealer_id) where resolved_at is null;
alter table shop_order_issues enable row level security;

create or replace function meat_catalog(p_pincode text, p_lat double precision default null, p_lng double precision default null)
returns table (product_id uuid, in_stock boolean)
language sql stable security definer set search_path = public as $$
  select dp.product_id,
         bool_or(d.is_open and (d.closed_until is null or d.closed_until <= now())
                 and not exists (select 1 from dealer_closed_days c where c.dealer_id = d.id and c.day = (now() at time zone 'Asia/Kolkata')::date)
                 and (dp.out_of_stock_until is null or dp.out_of_stock_until <= now()))
    from dealer_products dp
    join dealers d on d.id = dp.dealer_id
   where d.is_active and d.store_type = 'meat'
     and dealer_serves(d.id, p_pincode, p_lat, p_lng)
   group by dp.product_id
$$;
revoke all on function meat_catalog(text, double precision, double precision) from public, anon;
grant execute on function meat_catalog(text, double precision, double precision) to authenticated, service_role;

-- No rows when no meat shop serves the address. Today is open only when a
-- shop is open right now; a later day when a shop has not marked it closed.
create or replace function meat_open_days(p_pincode text, p_lat double precision default null, p_lng double precision default null)
returns table (day date, open boolean)
language sql stable security definer set search_path = public as $$
  with t as (select (now() at time zone 'Asia/Kolkata')::date as today),
  shops as (
    select d.id, (d.is_open and (d.closed_until is null or d.closed_until <= now())) as open_now
      from dealers d
     where d.is_active and d.store_type = 'meat'
       and dealer_serves(d.id, p_pincode, p_lat, p_lng)
  )
  select g.day::date,
         bool_or((g.day::date <> t.today or s.open_now)
                 and not exists (select 1 from dealer_closed_days c where c.dealer_id = s.id and c.day = g.day::date))
    from t
    cross join generate_series(t.today::timestamp, (t.today + 14)::timestamp, interval '1 day') as g(day)
    cross join shops s
   group by g.day
   order by g.day
$$;
revoke all on function meat_open_days(text, double precision, double precision) from public, anon;
grant execute on function meat_open_days(text, double precision, double precision) to authenticated, service_role;
