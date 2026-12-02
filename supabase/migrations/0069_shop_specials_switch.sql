-- The Home "Specials" banner shows only what the admin switches on.
--
-- 1. dealers.show_specials: off by default. On, a part-week shop's products
--    appear in the customer app's Specials banner ("Thursday Special",
--    "Weekend Special"), and the ones it sells tomorrow can be ordered a day
--    ahead. Off, the shop's products just show on the days it works, like any
--    shop's (for example a shop covering for another one's closed day).
-- 2. meat_catalog_days() also says, per product, whether a switched-on shop
--    sells it. The return type changes, so the function is dropped first; only
--    the new customer app calls it.

alter table dealers add column if not exists show_specials boolean not null default false;
comment on column dealers.show_specials is 'Meat shop: show its part-week products in the customer app''s Specials banner';

drop function if exists meat_catalog_days(text, double precision, double precision);

create function meat_catalog_days(p_pincode text, p_lat double precision default null, p_lng double precision default null)
returns table (product_id uuid, in_stock boolean, days date[], special boolean)
language sql stable security definer set search_path = public as $$
  with t as (select (now() at time zone 'Asia/Kolkata')::date as today),
  shops as (
    select d.id, d.work_days, d.show_specials,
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
                    where p2.product_id = dp.product_id), '{}'),
         bool_or(s.show_specials)
    from dealer_products dp
    join shops s on s.id = dp.dealer_id
   group by dp.product_id
$$;
revoke all on function meat_catalog_days(text, double precision, double precision) from public, anon;
grant execute on function meat_catalog_days(text, double precision, double precision) to authenticated, service_role;
