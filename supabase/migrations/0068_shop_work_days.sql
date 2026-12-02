-- Meat shops that work only on some days of the week.
--
-- 1. dealers.work_days: the week days (0 = Sunday … 6 = Saturday) a shop takes
--    orders for. Empty (null) = every day. Set by the admin. One shop can sell
--    chicken on week days and another mutton on the weekend.
-- 2. meat_catalog(): only what the shops working today list, so an app that
--    does not know about days shows today's products. A day on which no shop
--    works shows everything, as before.
-- 3. meat_catalog_days(): every product the shops near the address list, with
--    the days (today and the next 7) a shop sells it. The app shows today's
--    products and puts the ones that come tomorrow in their own banner.
-- 4. meat_open_days(): a shop counts only on the days it works.
-- 5. meat_cart_days(): the days one shop can do a whole basket. The cart
--    offers delivery times on those days only and the server refuses the rest.

alter table dealers add column if not exists work_days smallint[];
alter table dealers drop constraint if exists dealers_work_days_check;
alter table dealers add constraint dealers_work_days_check check (work_days is null or (cardinality(work_days) > 0 and work_days <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[]));
comment on column dealers.work_days is 'Week days the shop takes orders for (0=Sunday … 6=Saturday); null = every day';

create or replace function dealer_works(p_work_days smallint[], p_day date)
returns boolean
language sql immutable as $$
  select p_work_days is null or extract(dow from p_day)::smallint = any(p_work_days)
$$;

create or replace function meat_catalog(p_pincode text, p_lat double precision default null, p_lng double precision default null)
returns table (product_id uuid, in_stock boolean)
language sql stable security definer set search_path = public as $$
  with t as (select (now() at time zone 'Asia/Kolkata')::date as today),
  shops as (
    select d.id,
           dealer_works(d.work_days, t.today) as works_today,
           (d.is_open and (d.closed_until is null or d.closed_until <= now())
            and not exists (select 1 from dealer_closed_days c where c.dealer_id = d.id and c.day = t.today)) as open_now
      from dealers d, t
     where d.is_active and d.store_type = 'meat'
       and dealer_serves(d.id, p_pincode, p_lat, p_lng)
  )
  select dp.product_id,
         bool_or(s.works_today and s.open_now and (dp.out_of_stock_until is null or dp.out_of_stock_until <= now()))
    from dealer_products dp
    join shops s on s.id = dp.dealer_id
   where s.works_today or not exists (select 1 from shops x where x.works_today)
   group by dp.product_id
$$;
revoke all on function meat_catalog(text, double precision, double precision) from public, anon;
grant execute on function meat_catalog(text, double precision, double precision) to authenticated, service_role;

-- days: the India dates, today to today + 7, on which a shop that works that
-- day and has not marked it closed lists the product. Can be empty.
create or replace function meat_catalog_days(p_pincode text, p_lat double precision default null, p_lng double precision default null)
returns table (product_id uuid, in_stock boolean, days date[])
language sql stable security definer set search_path = public as $$
  with t as (select (now() at time zone 'Asia/Kolkata')::date as today),
  shops as (
    select d.id, d.work_days,
           (d.is_open and (d.closed_until is null or d.closed_until <= now())) as open_now
      from dealers d
     where d.is_active and d.store_type = 'meat'
       and dealer_serves(d.id, p_pincode, p_lat, p_lng)
  ),
  shop_days as (
    select s.id, g.day::date as day
      from shops s
      cross join t
      cross join generate_series(t.today::timestamp, (t.today + 7)::timestamp, interval '1 day') as g(day)
     where dealer_works(s.work_days, g.day::date)
       and not exists (select 1 from dealer_closed_days c where c.dealer_id = s.id and c.day = g.day::date)
  )
  select dp.product_id,
         bool_or(s.open_now and (dp.out_of_stock_until is null or dp.out_of_stock_until <= now())
                 and exists (select 1 from shop_days sd, t where sd.id = s.id and sd.day = t.today)),
         coalesce((select array_agg(distinct sd.day order by sd.day)
                     from shop_days sd
                     join dealer_products p2 on p2.dealer_id = sd.id
                    where p2.product_id = dp.product_id), '{}')
    from dealer_products dp
    join shops s on s.id = dp.dealer_id
   group by dp.product_id
$$;
revoke all on function meat_catalog_days(text, double precision, double precision) from public, anon;
grant execute on function meat_catalog_days(text, double precision, double precision) to authenticated, service_role;

-- No rows when no meat shop serves the address. Today is open only when a
-- shop is open right now; a later day when a shop works that day and has not
-- marked it closed.
create or replace function meat_open_days(p_pincode text, p_lat double precision default null, p_lng double precision default null)
returns table (day date, open boolean)
language sql stable security definer set search_path = public as $$
  with t as (select (now() at time zone 'Asia/Kolkata')::date as today),
  shops as (
    select d.id, d.work_days, (d.is_open and (d.closed_until is null or d.closed_until <= now())) as open_now
      from dealers d
     where d.is_active and d.store_type = 'meat'
       and dealer_serves(d.id, p_pincode, p_lat, p_lng)
  )
  select g.day::date,
         bool_or((g.day::date <> t.today or s.open_now)
                 and dealer_works(s.work_days, g.day::date)
                 and not exists (select 1 from dealer_closed_days c where c.dealer_id = s.id and c.day = g.day::date))
    from t
    cross join generate_series(t.today::timestamp, (t.today + 14)::timestamp, interval '1 day') as g(day)
    cross join shops s
   group by g.day
   order by g.day
$$;
revoke all on function meat_open_days(text, double precision, double precision) from public, anon;
grant execute on function meat_open_days(text, double precision, double precision) to authenticated, service_role;

-- Like meat_open_days(), for a basket: a day is open when one shop lists every
-- product in it and takes orders that day.
create or replace function meat_cart_days(p_pincode text, p_lat double precision, p_lng double precision, p_products uuid[])
returns table (day date, open boolean)
language sql stable security definer set search_path = public as $$
  with t as (select (now() at time zone 'Asia/Kolkata')::date as today),
  shops as (
    select d.id, d.work_days, (d.is_open and (d.closed_until is null or d.closed_until <= now())) as open_now,
           (select count(distinct dp.product_id) from dealer_products dp where dp.dealer_id = d.id and dp.product_id = any(p_products))
             = (select count(distinct x) from unnest(p_products) as x) as has_all
      from dealers d
     where d.is_active and d.store_type = 'meat'
       and dealer_serves(d.id, p_pincode, p_lat, p_lng)
  )
  select g.day::date,
         bool_or(s.has_all
                 and (g.day::date <> t.today or s.open_now)
                 and dealer_works(s.work_days, g.day::date)
                 and not exists (select 1 from dealer_closed_days c where c.dealer_id = s.id and c.day = g.day::date))
    from t
    cross join generate_series(t.today::timestamp, (t.today + 14)::timestamp, interval '1 day') as g(day)
    cross join shops s
   group by g.day
   order by g.day
$$;
revoke all on function meat_cart_days(text, double precision, double precision, uuid[]) from public, anon;
grant execute on function meat_cart_days(text, double precision, double precision, uuid[]) to authenticated, service_role;
