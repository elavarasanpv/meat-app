-- 0072: Bakery, part 2 of 3: the grocery functions now take the section as input.
--
-- Until now every function that lists, prices or orders shop products had
-- "grocery" written inside it. Each one now has a twin that is told which
-- section to work for ('grocery' or 'bakery'), and the old name stays as a
-- short wrapper that asks the twin for 'grocery'. Installed apps and the API
-- that is live today keep calling the old names and get the same answers.
--
--   old name (kept)          new, takes the section
--   grocery_area_on          section_area_on
--   grocery_catalog          section_catalog       (also: weights, choices, veg mark, occasions, combo parts, timing)
--   grocery_live_offers      section_live_offers
--   grocery_open_days        section_open_days
--   grocery_shops_state      section_shops_state
--   grocery_split            section_split         (also: bulk price, eggless charge, combos)
--   create_grocery_order     create_section_order  (also: timing check, cancel rule, cake choices)
--   place_order_once         same name; any section other than meat goes to create_section_order
--   dealer_serves            same name; the area switch of the shop's own section
--
-- New: item_timing() and section_basket_timing() work out the earliest
-- delivery time of a basket from catalog_timing. Grocery has no timing rows,
-- so nothing changes for it.
--
-- One change outside these: delivery_slots. Two orders with the same start
-- time shared one slot row, and the later order overwrote its end time. A
-- bakery 12–1 order would have cut a meat 12–2 slot short. A slot row is now
-- one start AND end time. For that, create_order (meat) is issued again with
-- one line changed (the "on conflict" line); the rest is 0066 word for word.
--
-- Rollback:
--   re-run, in this order: the dealer_serves and grocery_area_on blocks of 0070;
--   grocery_catalog and grocery_live_offers of 0049 / 0051 (drop each first);
--   grocery_open_days, grocery_shops_state and grocery_split of 0065;
--   drop index delivery_slots_zone_start_end_uidx;
--   create unique index delivery_slots_zone_start_uidx on delivery_slots (zone_id, starts_at) nulls not distinct;
--   create_order and create_grocery_order of 0066; place_order_once of 0039
--   (drop function place_order_once(uuid, text, uuid, uuid, timestamptz, timestamptz, payment_mode, jsonb, text, text, jsonb) first); then
--   drop function if exists create_section_order(text, uuid, uuid, timestamptz, timestamptz, payment_mode, jsonb, text, text, jsonb);
--   drop function if exists section_split(text, text, double precision, double precision, jsonb, date);
--   drop function if exists section_basket_timing(text, jsonb, timestamptz), item_timing(uuid);
--   drop function if exists section_catalog(text, text, double precision, double precision), section_live_offers(text, text, double precision, double precision);
--   drop function if exists section_open_days(text, text, double precision, double precision, int), section_shops_state(text, text, double precision, double precision);
--   drop function if exists section_area_on(text, text);
--   delete from supabase_migrations.schema_migrations where version = '0072';

-- ───────────────────────── is the section open in this pincode? ─────────────────────────
-- The main switch must be on, and the pincode's own switch. A pincode that is
-- not on the delivery list follows the main switch.
create or replace function section_area_on(p_vertical text, p_pincode text default null) returns boolean
language sql stable security definer set search_path = public as $$
  select vertical_is_active(p_vertical)
     and not exists (
           select 1 from zone_pincodes zp
            where zp.pincode = p_pincode
              and not (case p_vertical when 'grocery' then zp.grocery_on when 'bakery' then zp.bakery_on else true end)
         )
$$;
revoke all on function section_area_on(text, text) from public, anon;
grant execute on function section_area_on(text, text) to authenticated, service_role;

create or replace function grocery_area_on(p_pincode text default null) returns boolean
language sql stable security definer set search_path = public as $$
  select section_area_on('grocery', p_pincode)
$$;
revoke all on function grocery_area_on(text) from public, anon;
grant execute on function grocery_area_on(text) to authenticated, service_role;

-- Same rule as 0070 (pincode on the shop's list, or the shop's pin within
-- shop_region_km() of the address pin), with the area switch of the shop's
-- own section: grocery as before, and now bakery. Meat shops are not touched.
create or replace function dealer_serves(p_dealer uuid, p_pincode text, p_lat double precision, p_lng double precision)
returns boolean
language sql stable security definer set search_path = public as $$
  select (
           exists (select 1 from dealer_pincodes dp where dp.dealer_id = p_dealer and dp.pincode = p_pincode)
        or exists (
             select 1 from dealers d
              where d.id = p_dealer and d.lat is not null and d.lng is not null
                and p_lat is not null and p_lng is not null
                and km_between(d.lat, d.lng, p_lat, p_lng) <= shop_region_km()
           )
         )
     and not exists (
           select 1 from dealers d
             join zone_pincodes zp on zp.pincode = p_pincode
            where d.id = p_dealer
              and ((d.store_type = 'grocery' and not zp.grocery_on) or (d.store_type = 'bakery' and not zp.bakery_on))
         )
$$;
revoke all on function dealer_serves(uuid, text, double precision, double precision) from public, anon, authenticated;
grant execute on function dealer_serves(uuid, text, double precision, double precision) to service_role;

-- ───────────────────────── timing of one product ─────────────────────────
-- The product's own value, else its category's, else the parent category's.
create or replace function item_timing(p_master uuid)
returns table (
  prep_minutes int, same_day_until time, first_delivery time, weight_notice jsonb, qty_notice jsonb,
  advance_days int, bulk_advance_days int, sell_from time, sell_until time,
  large_above_kg numeric, max_kg numeric, bulk_from_qty int, max_qty int
)
language sql stable security definer set search_path = public as $$
  select coalesce(p.prep_minutes, c.prep_minutes, pc.prep_minutes),
         coalesce(p.same_day_until, c.same_day_until, pc.same_day_until),
         coalesce(p.first_delivery, c.first_delivery, pc.first_delivery),
         coalesce(p.weight_notice, c.weight_notice, pc.weight_notice),
         coalesce(p.qty_notice, c.qty_notice, pc.qty_notice),
         coalesce(p.advance_days, c.advance_days, pc.advance_days),
         coalesce(p.bulk_advance_days, c.bulk_advance_days, pc.bulk_advance_days),
         coalesce(p.sell_from, c.sell_from, pc.sell_from),
         coalesce(p.sell_until, c.sell_until, pc.sell_until),
         coalesce(p.large_above_kg, c.large_above_kg, pc.large_above_kg),
         coalesce(p.max_kg, c.max_kg, pc.max_kg),
         coalesce(p.bulk_from_qty, c.bulk_from_qty, pc.bulk_from_qty),
         coalesce(p.max_qty, c.max_qty, pc.max_qty)
    from master_products m
    left join catalog_categories cat on cat.id = m.category_id
    left join catalog_timing p  on p.master_product_id = m.id
    left join catalog_timing c  on c.category_id = m.category_id
    left join catalog_timing pc on pc.category_id = cat.parent_id
   where m.id = p_master
$$;
revoke all on function item_timing(uuid) from public, anon;
grant execute on function item_timing(uuid) to authenticated, service_role;

-- ───────────────────────── timing of a basket ─────────────────────────
-- p_items: [{master_product_id, qty}]. Always one row.
--   earliest_at   no delivery before this (empty = no such limit). The latest of,
--                 per item: now + preparation time; tomorrow's first delivery when
--                 today's last order time has passed; and, for notice by weight or
--                 quantity, the first delivery that many days from today.
--   last_day      the last day it can be booked for (empty = no limit).
--   day_from, day_until   hours of the day it can be delivered in (first
--                 delivery and selling hours of every item together).
--   prep_minutes  preparation time of the slowest item.
--   large / bulk  a cake above the large weight / a line from the bulk quantity up.
--   blocked       a sentence for the customer when the basket cannot be ordered
--                 in the app at all (a party order).
-- A combo counts as its parts: the slowest part sets the time.
create or replace function section_basket_timing(p_vertical text, p_items jsonb, p_now timestamptz default now())
returns table (
  earliest_at timestamptz, last_day date, day_from time, day_until time,
  prep_minutes int, large boolean, bulk boolean, blocked text
)
language sql stable security definer set search_path = public as $$
  with clock as (
    select (p_now at time zone 'Asia/Kolkata')::date as today, (p_now at time zone 'Asia/Kolkata')::time as tod
  ),
  lines as (
    select (e->>'master_product_id')::uuid as m, (e->>'qty')::numeric as q
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
  ),
  parts as (
    select l.m as item, l.q as qty from lines l
    union all
    select ci.part_id, l.q * ci.qty from lines l join combo_items ci on ci.combo_id = l.m
  ),
  t as (
    select mp.name, mp.weight_kg, pt.qty, it.*,
           greatest(
             coalesce((select max((w->>'days')::int) from jsonb_array_elements(coalesce(it.weight_notice, '[]'::jsonb)) w
                        where mp.weight_kg > (w->>'above_kg')::numeric), 0),
             coalesce((select max((n->>'days')::int) from jsonb_array_elements(coalesce(it.qty_notice, '[]'::jsonb)) n
                        where pt.qty >= (n->>'from_qty')::numeric), 0)
           ) as notice_days,
           coalesce(mp.weight_kg > it.large_above_kg, false) as is_large,
           coalesce(pt.qty >= it.bulk_from_qty, false) as is_bulk
      from parts pt
      join master_products mp on mp.id = pt.item
      cross join lateral item_timing(pt.item) it
  ),
  e as (
    select t.*,
           greatest(
             case when t.prep_minutes > 0 then p_now + make_interval(mins => t.prep_minutes) end,
             case when t.same_day_until is not null and k.tod > t.same_day_until
                  then ((k.today + 1) + coalesce(t.first_delivery, time '00:00')) at time zone 'Asia/Kolkata' end,
             case when t.notice_days > 0
                  then ((k.today + t.notice_days) + coalesce(t.first_delivery, time '00:00')) at time zone 'Asia/Kolkata' end
           ) as earliest
      from t cross join clock k
  )
  select max(e.earliest),
         (select k.today from clock k)
           + case when bool_or(e.is_large or e.is_bulk)
                  then coalesce(max(e.bulk_advance_days) filter (where e.is_large or e.is_bulk), max(e.advance_days))
                  else min(e.advance_days) end,
         max(greatest(e.first_delivery, e.sell_from)),
         min(e.sell_until),
         coalesce(max(e.prep_minutes), 0),
         coalesce(bool_or(e.is_large), false),
         coalesce(bool_or(e.is_bulk), false),
         coalesce(
           min(format('%s above %s kg is a party order. Please send us a party order request.', e.name, trim(trailing '.' from trim(trailing '0' from e.max_kg::text))))
             filter (where e.weight_kg > e.max_kg),
           min(format('%s: at most %s in one order. For more, please send us a party order request.', e.name, e.max_qty))
             filter (where e.qty > e.max_qty)
         )
    from e
$$;
revoke all on function section_basket_timing(text, jsonb, timestamptz) from public, anon;
grant execute on function section_basket_timing(text, jsonb, timestamptz) to authenticated, service_role;

-- ───────────────────────── the list for an address ─────────────────────────
-- As grocery_catalog of 0049, for any section, plus what bakery needs. A combo
-- is listed only when it is approved and the shop has every part in stock.
drop function if exists section_catalog(text, text, double precision, double precision);
create function section_catalog(p_vertical text, p_pincode text, p_lat double precision default null, p_lng double precision default null)
returns table (
  master_product_id uuid, name text, name_ta text, brand text, pack_size text,
  unit text, min_qty numeric, qty_step numeric, image_path text, category_id uuid,
  selling_price numeric, mrp numeric, in_stock boolean, shops bigint, card_bg text,
  offer_pct numeric, bogo_buy int, bogo_free int, bogo_mix boolean,
  variant_group uuid, weight_kg numeric, options jsonb, food_type text, is_combo boolean,
  tag_ids uuid[], combo_parts jsonb, eggless_extra numeric, bulk_price numeric,
  prep_minutes int, same_day_until time, first_delivery time, sell_from time, sell_until time,
  advance_days int, bulk_advance_days int, large_above_kg numeric, max_kg numeric, bulk_from_qty int, max_qty int,
  weight_notice jsonb, qty_notice jsonb,
  more_images text[]
)
language sql stable security definer set search_path = public as $$
  with live as (
    select sp.master_product_id, sp.dealer_id, pn.selling as selling_price, pn.pct, sp.mrp,
           sp.eggless_extra, sp.bulk_selling_price,
           (sp.out_of_stock_until is null or sp.out_of_stock_until <= now())
           and (not lm.is_combo or not exists (
                 select 1 from combo_items ci
                   left join store_products ps on ps.dealer_id = sp.dealer_id and ps.master_product_id = ci.part_id
                    and ps.is_active and (ps.out_of_stock_until is null or ps.out_of_stock_until <= now())
                  where ci.combo_id = lm.id and ps.dealer_id is null)) as ok
      from store_products sp
      join dealers d on d.id = sp.dealer_id
      join master_products lm on lm.id = sp.master_product_id
      cross join lateral store_price_now(sp.dealer_id, sp.master_product_id, sp.selling_price, sp.shop_price, sp.mrp) pn
     where sp.is_active and d.is_active and d.store_type = p_vertical
       and d.is_open and (d.closed_until is null or d.closed_until <= now())
       and vertical_is_active(p_vertical)
       and dealer_serves(d.id, p_pincode, p_lat, p_lng)
  ),
  best as (
    select l.master_product_id,
           coalesce(min(l.selling_price) filter (where l.ok), min(l.selling_price)) as selling_price,
           bool_or(l.ok) as in_stock,
           count(*) as shops,
           max(l.mrp) as mrp,
           max(l.pct) filter (where l.ok) as offer_pct,
           min(l.eggless_extra) filter (where l.ok) as eggless_extra,
           min(l.bulk_selling_price) filter (where l.ok) as bulk_price
      from live l group by l.master_product_id
  ),
  bogo as (
    select distinct on (l.master_product_id) l.master_product_id, so.buy_qty, so.free_qty, so.mix
      from live l
      join shop_offers so on so.dealer_id = l.dealer_id and so.kind = 'bogo'
       and so.status = 'approved' and so.is_active and so.starts_at <= now() and so.ends_at > now()
       and shop_offer_covers(so, l.master_product_id)
     where l.ok
     order by l.master_product_id, so.free_qty::numeric / so.buy_qty desc
  ),
  tags as (
    select mt.master_product_id, array_agg(mt.tag_id) as ids
      from master_product_tags mt join catalog_tags ct on ct.id = mt.tag_id and ct.is_active
     group by mt.master_product_id
  ),
  combos as (
    select ci.combo_id,
           jsonb_agg(jsonb_build_object('master_product_id', pm.id, 'name', pm.name, 'name_ta', pm.name_ta, 'pack_size', pm.pack_size, 'qty', ci.qty) order by pm.name) as parts
      from combo_items ci join master_products pm on pm.id = ci.part_id
     group by ci.combo_id
  )
  select m.id, m.name, m.name_ta, m.brand, m.pack_size, m.unit, m.min_qty, m.qty_step, m.image_path, m.category_id,
         b.selling_price, coalesce(m.mrp, b.mrp), b.in_stock, b.shops, m.card_bg,
         b.offer_pct, g.buy_qty, g.free_qty, coalesce(g.mix, false),
         m.variant_group, m.weight_kg, m.options, m.food_type, m.is_combo,
         tg.ids, cb.parts, b.eggless_extra, b.bulk_price,
         coalesce(tp.prep_minutes, tc.prep_minutes, tpc.prep_minutes),
         coalesce(tp.same_day_until, tc.same_day_until, tpc.same_day_until),
         coalesce(tp.first_delivery, tc.first_delivery, tpc.first_delivery),
         coalesce(tp.sell_from, tc.sell_from, tpc.sell_from),
         coalesce(tp.sell_until, tc.sell_until, tpc.sell_until),
         coalesce(tp.advance_days, tc.advance_days, tpc.advance_days),
         coalesce(tp.bulk_advance_days, tc.bulk_advance_days, tpc.bulk_advance_days),
         coalesce(tp.large_above_kg, tc.large_above_kg, tpc.large_above_kg),
         coalesce(tp.max_kg, tc.max_kg, tpc.max_kg),
         coalesce(tp.bulk_from_qty, tc.bulk_from_qty, tpc.bulk_from_qty),
         coalesce(tp.max_qty, tc.max_qty, tpc.max_qty),
         coalesce(tp.weight_notice, tc.weight_notice, tpc.weight_notice),
         coalesce(tp.qty_notice, tc.qty_notice, tpc.qty_notice),
         m.more_images
    from best b
    join master_products m on m.id = b.master_product_id
    left join bogo g on g.master_product_id = b.master_product_id
    left join tags tg on tg.master_product_id = m.id
    left join combos cb on cb.combo_id = m.id
    left join catalog_categories cat on cat.id = m.category_id
    left join catalog_timing tp  on tp.master_product_id = m.id
    left join catalog_timing tc  on tc.category_id = m.category_id
    left join catalog_timing tpc on tpc.category_id = cat.parent_id
   where m.is_active and m.status <> 'rejected'
     and (not m.is_combo or (m.status = 'approved' and b.in_stock))
   order by m.name
$$;
revoke all on function section_catalog(text, text, double precision, double precision) from public, anon;
grant execute on function section_catalog(text, text, double precision, double precision) to authenticated, service_role;

-- The old name: the same nineteen columns as before.
create or replace function grocery_catalog(p_pincode text, p_lat double precision default null, p_lng double precision default null)
returns table (
  master_product_id uuid, name text, name_ta text, brand text, pack_size text,
  unit text, min_qty numeric, qty_step numeric, image_path text, category_id uuid,
  selling_price numeric, mrp numeric, in_stock boolean, shops bigint, card_bg text,
  offer_pct numeric, bogo_buy int, bogo_free int, bogo_mix boolean
)
language sql stable security definer set search_path = public as $$
  select c.master_product_id, c.name, c.name_ta, c.brand, c.pack_size, c.unit, c.min_qty, c.qty_step, c.image_path, c.category_id,
         c.selling_price, c.mrp, c.in_stock, c.shops, c.card_bg, c.offer_pct, c.bogo_buy, c.bogo_free, c.bogo_mix
    from section_catalog('grocery', p_pincode, p_lat, p_lng) c
$$;
revoke all on function grocery_catalog(text, double precision, double precision) from public, anon;
grant execute on function grocery_catalog(text, double precision, double precision) to authenticated, service_role;

-- ───────────────────────── live offers near an address ─────────────────────────
-- As grocery_live_offers of 0051, for any section.
drop function if exists section_live_offers(text, text, double precision, double precision);
create function section_live_offers(p_vertical text, p_pincode text, p_lat double precision default null, p_lng double precision default null)
returns table (
  id uuid, kind text, pct numeric, buy_qty int, free_qty int, min_order numeric, max_discount numeric, valid_days int, ends_at timestamptz,
  master_product_id uuid, name text, name_ta text, pack_size text, image_path text, card_bg text, mrp numeric, price numeric, was_price numeric,
  scope text, category_id uuid, category_name text, category_name_ta text, product_ids uuid[], banner_path text, mix boolean, color text,
  free_product_id uuid, free_name text, free_name_ta text
)
language sql stable security definer set search_path = public as $$
  select so.id, so.kind, so.pct, so.buy_qty, so.free_qty, so.min_order, so.max_discount, so.valid_days, so.ends_at,
         m.id, m.name, m.name_ta, m.pack_size, m.image_path, m.card_bg, coalesce(m.mrp, sp.mrp),
         case when so.scope = 'product' then pn.selling end, case when so.scope = 'product' then pn.was_price end,
         so.scope, so.category_id, cc.name, cc.name_ta, cov.ids, so.banner_path, so.mix, so.color,
         fm.id, fm.name, fm.name_ta
    from shop_offers so
    join dealers d on d.id = so.dealer_id and d.is_active and d.store_type = p_vertical
     and d.is_open and (d.closed_until is null or d.closed_until <= now())
    left join master_products m on m.id = so.master_product_id
    left join store_products sp on sp.dealer_id = so.dealer_id and sp.master_product_id = so.master_product_id
    left join lateral store_price_now(sp.dealer_id, sp.master_product_id, sp.selling_price, sp.shop_price, sp.mrp) pn on sp.dealer_id is not null
    left join catalog_categories cc on cc.id = so.category_id
    left join master_products fm on fm.id = so.free_product_id and so.kind = 'bogo' and so.mix
    left join lateral (
      select array_agg(x.master_product_id) as ids
        from store_products x
        join master_products xm on xm.id = x.master_product_id and xm.is_active and xm.status <> 'rejected'
        cross join lateral store_price_now(x.dealer_id, x.master_product_id, x.selling_price, x.shop_price, x.mrp) xp
       where so.kind in ('price', 'bogo') and x.dealer_id = so.dealer_id and x.is_active
         and (x.out_of_stock_until is null or x.out_of_stock_until <= now())
         and shop_offer_covers(so, x.master_product_id)
         and (so.kind <> 'price' or xp.offer_id = so.id)
    ) cov on true
   where so.status = 'approved' and so.is_active and so.starts_at <= now() and so.ends_at > now()
     and vertical_is_active(p_vertical)
     and dealer_serves(d.id, p_pincode, p_lat, p_lng)
     and (so.kind = 'next_order'
          or (so.kind = 'free_gift' and sp.is_active and (sp.out_of_stock_until is null or sp.out_of_stock_until <= now()))
          or (so.kind in ('price', 'bogo') and cardinality(cov.ids) >= 1))
   order by case so.kind when 'price' then 1 when 'bogo' then 2 when 'free_gift' then 3 else 4 end, so.created_at desc
$$;
revoke all on function section_live_offers(text, text, double precision, double precision) from public, anon;
grant execute on function section_live_offers(text, text, double precision, double precision) to authenticated, service_role;

create or replace function grocery_live_offers(p_pincode text, p_lat double precision default null, p_lng double precision default null)
returns table (
  id uuid, kind text, pct numeric, buy_qty int, free_qty int, min_order numeric, max_discount numeric, valid_days int, ends_at timestamptz,
  master_product_id uuid, name text, name_ta text, pack_size text, image_path text, card_bg text, mrp numeric, price numeric, was_price numeric,
  scope text, category_id uuid, category_name text, category_name_ta text, product_ids uuid[], banner_path text, mix boolean, color text,
  free_product_id uuid, free_name text, free_name_ta text
)
language sql stable security definer set search_path = public as $$
  select * from section_live_offers('grocery', p_pincode, p_lat, p_lng)
$$;
revoke all on function grocery_live_offers(text, double precision, double precision) from public, anon;
grant execute on function grocery_live_offers(text, double precision, double precision) to authenticated, service_role;

-- ───────────────────────── days a shop takes orders ─────────────────────────
-- As grocery_open_days of 0065, for any section and for as many days as asked
-- (bakery orders are placed up to 30 days ahead).
create or replace function section_open_days(p_vertical text, p_pincode text, p_lat double precision default null, p_lng double precision default null, p_days int default 15)
returns table (day date, open boolean)
language sql stable security definer set search_path = public as $$
  with t as (select (now() at time zone 'Asia/Kolkata')::date as today),
  shops as (
    select d.id, (d.is_open and (d.closed_until is null or d.closed_until <= now())) as open_now
      from dealers d
     where d.is_active and d.store_type = p_vertical
       and vertical_is_active(p_vertical)
       and dealer_serves(d.id, p_pincode, p_lat, p_lng)
  )
  select g.day::date,
         bool_or(s.open_now
                 and not exists (select 1 from dealer_closed_days c where c.dealer_id = s.id and c.day = g.day::date))
    from t
    cross join generate_series(t.today::timestamp, (t.today + greatest(least(coalesce(p_days, 15), 60), 1) - 1)::timestamp, interval '1 day') as g(day)
    cross join shops s
   group by g.day
   order by g.day
$$;
revoke all on function section_open_days(text, text, double precision, double precision, int) from public, anon;
grant execute on function section_open_days(text, text, double precision, double precision, int) to authenticated, service_role;

create or replace function grocery_open_days(p_pincode text, p_lat double precision default null, p_lng double precision default null)
returns table (day date, open boolean)
language sql stable security definer set search_path = public as $$
  select * from section_open_days('grocery', p_pincode, p_lat, p_lng, 15)
$$;
revoke all on function grocery_open_days(text, double precision, double precision) from public, anon;
grant execute on function grocery_open_days(text, double precision, double precision) to authenticated, service_role;

-- ───────────────────────── are the shops open right now? ─────────────────────────
create or replace function section_shops_state(p_vertical text, p_pincode text, p_lat double precision default null, p_lng double precision default null)
returns table (shops bigint, open bigint, opens_at timestamptz)
language sql stable security definer set search_path = public as $$
  select count(*),
         count(*) filter (where d.is_open and (d.closed_until is null or d.closed_until <= now())
                          and not exists (select 1 from dealer_closed_days c where c.dealer_id = d.id and c.day = (now() at time zone 'Asia/Kolkata')::date)),
         min(d.closed_until) filter (where d.is_open and d.closed_until > now())
    from dealers d
   where d.is_active and d.store_type = p_vertical
     and vertical_is_active(p_vertical)
     and dealer_serves(d.id, p_pincode, p_lat, p_lng)
$$;
revoke all on function section_shops_state(text, text, double precision, double precision) from public, anon;
grant execute on function section_shops_state(text, text, double precision, double precision) to authenticated, service_role;

create or replace function grocery_shops_state(p_pincode text, p_lat double precision default null, p_lng double precision default null)
returns table (shops bigint, open bigint, opens_at timestamptz)
language sql stable security definer set search_path = public as $$
  select * from section_shops_state('grocery', p_pincode, p_lat, p_lng)
$$;
revoke all on function grocery_shops_state(text, double precision, double precision) from public, anon;
grant execute on function grocery_shops_state(text, double precision, double precision) to authenticated, service_role;

-- ───────────────────────── which shop supplies each line ─────────────────────────
-- As grocery_split of 0065, for any section. p_items lines may also say
-- egg_choice. New for a line:
--   • a bulk price, when the shop has one and the quantity reaches the bulk
--     quantity (and it is lower than today's price);
--   • the shop's eggless charge, when the product offers both and the customer
--     picked eggless (added to what the customer pays and what the shop gets);
--   • a combo only from a shop that has every part in stock, once approved.
-- p_day: the delivery day; shops closed that day are left out.
create or replace function section_split(p_vertical text, p_pincode text, p_lat double precision, p_lng double precision, p_items jsonb, p_day date default null)
returns table (master uuid, dealer uuid, selling numeric, shop numeric, qty numeric, offer_id uuid, was_price numeric, egg_extra numeric)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_dealer uuid;
  v_day    date := coalesce(p_day, nullif(current_setting('app.grocery_day', true), '')::date, (now() at time zone 'Asia/Kolkata')::date);
begin
  create temp table if not exists _xl (m uuid primary key, q numeric, eggless boolean) on commit drop;
  truncate _xl;
  insert into _xl
  select (e->>'master_product_id')::uuid, (e->>'qty')::numeric, coalesce(e->>'egg_choice', '') = 'eggless'
    from jsonb_array_elements(p_items) e on conflict do nothing;

  create temp table if not exists _xc (m uuid, d uuid, sell numeric, sh numeric, oid uuid, was numeric, egg numeric) on commit drop;
  truncate _xc;
  insert into _xc
  select sp.master_product_id, dl.id,
         case when bk.on then sp.bulk_selling_price else pn.selling end + ex.egg,
         case when bk.on then sp.bulk_shop_price else pn.shop end + ex.egg,
         case when bk.on then null else pn.offer_id end,
         case when bk.on then null else pn.was_price end,
         nullif(ex.egg, 0)
    from _xl g
    join store_products sp on sp.master_product_id = g.m and sp.is_active
     and (sp.out_of_stock_until is null or sp.out_of_stock_until <= now())
    join master_products mm on mm.id = sp.master_product_id
    join dealers dl on dl.id = sp.dealer_id and dl.is_active and dl.store_type = p_vertical
     and dl.is_open and (dl.closed_until is null or dl.closed_until <= now())
     and dealer_serves(dl.id, p_pincode, p_lat, p_lng)
     -- Not a shop that marked the delivery day closed.
     and not exists (select 1 from dealer_closed_days c where c.dealer_id = dl.id and c.day = v_day)
    cross join lateral store_price_now(sp.dealer_id, sp.master_product_id, sp.selling_price, sp.shop_price, sp.mrp) pn
    cross join lateral (
      select coalesce(sp.bulk_selling_price is not null
                      and sp.bulk_selling_price < pn.selling
                      and g.q >= (select it.bulk_from_qty from item_timing(sp.master_product_id) it), false) as on
    ) bk
    cross join lateral (
      select case when g.eggless and mm.options->>'egg' = 'both' then coalesce(sp.eggless_extra, 0) else 0 end as egg
    ) ex
   where not mm.is_combo
      or (mm.status = 'approved' and not exists (
            select 1 from combo_items ci
              left join store_products ps on ps.dealer_id = sp.dealer_id and ps.master_product_id = ci.part_id
               and ps.is_active and (ps.out_of_stock_until is null or ps.out_of_stock_until <= now())
             where ci.combo_id = mm.id and ps.dealer_id is null));

  create temp table if not exists _xa (m uuid primary key, d uuid, sell numeric, sh numeric, oid uuid, was numeric, egg numeric) on commit drop;
  truncate _xa;
  loop
    select c.d into v_dealer
      from _xc c
      join _xl g on g.m = c.m
     where not exists (select 1 from _xa a where a.m = c.m)
     group by c.d
     order by count(*) desc, sum(c.sell * g.q) asc
     limit 1;
    exit when v_dealer is null;
    insert into _xa
    select distinct on (c.m) c.m, c.d, c.sell, c.sh, c.oid, c.was, c.egg from _xc c
     where c.d = v_dealer and not exists (select 1 from _xa a where a.m = c.m)
     order by c.m;
    v_dealer := null;
  end loop;

  return query select a.m, a.d, a.sell, a.sh, g.q, a.oid, a.was, a.egg from _xa a join _xl g on g.m = a.m;
end;
$$;
revoke all on function section_split(text, text, double precision, double precision, jsonb, date) from public, anon, authenticated;
grant execute on function section_split(text, text, double precision, double precision, jsonb, date) to service_role;

-- The old name: the same seven columns.
create or replace function grocery_split(p_pincode text, p_lat double precision, p_lng double precision, p_items jsonb)
returns table (master uuid, dealer uuid, selling numeric, shop numeric, qty numeric, offer_id uuid, was_price numeric)
language sql security definer set search_path = public as $$
  select s.master, s.dealer, s.selling, s.shop, s.qty, s.offer_id, s.was_price
    from section_split('grocery', p_pincode, p_lat, p_lng, p_items, null) s
$$;
revoke all on function grocery_split(text, double precision, double precision, jsonb) from public, anon, authenticated;
grant execute on function grocery_split(text, double precision, double precision, jsonb) to service_role;

-- ───────────────────────── one slot row per start and end time ─────────────────────────
drop index if exists delivery_slots_zone_start_uidx;
create unique index if not exists delivery_slots_zone_start_end_uidx on delivery_slots (zone_id, starts_at, ends_at) nulls not distinct;

-- create_order (meat): 0066 word for word, except the "on conflict" line, which now names the slot's end time too.
create or replace function create_order(
  p_customer    uuid,
  p_address     uuid,
  p_slot_start  timestamptz,
  p_slot_end    timestamptz,
  p_payment     payment_mode,
  p_items       jsonb,
  p_otp_hash    text,
  p_otp         text
) returns table (order_id uuid, display_id text, est_amount numeric)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_id   uuid;
  v_display    text;
  v_slot_id    uuid;
  v_items      numeric := 0;
  v_delivery   numeric;
  v_item       jsonb;
  v_product    products%rowtype;
  v_qty        numeric;
  v_pincode    text;
  v_sell       numeric;
  v_q          record;
  v_lat        double precision;
  v_lng        double precision;
begin
  select pincode, lat, lng into v_pincode, v_lat, v_lng from addresses where id = p_address and user_id = p_customer;
  if v_pincode is null then
    raise exception 'address not found' using errcode = 'P0002';
  end if;
  -- A slot can be picked after it starts (until near its end, checked by the API); only one that is over is refused.
  if p_slot_end <= now() then
    raise exception 'slot is in the past' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p_items) = 0 then
    raise exception 'no items' using errcode = 'P0001';
  end if;

  insert into delivery_slots (zone_id, starts_at, ends_at)
  values (null, p_slot_start, p_slot_end)
  on conflict (zone_id, starts_at, ends_at) do update set ends_at = excluded.ends_at
  returning id into v_slot_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    select * into v_product from products where id = (v_item->>'product_id')::uuid and is_active;
    if not found then
      raise exception 'product % not available', v_item->>'product_id' using errcode = 'P0002';
    end if;
    -- Region rule: some active meat shop serving this address must list the item.
    if not exists (
      select 1 from dealer_products dp
        join dealers d on d.id = dp.dealer_id
       where dp.product_id = v_product.id and d.is_active and d.store_type = 'meat'
         and dealer_serves(d.id, v_pincode, v_lat, v_lng)
    ) then
      raise exception '% is not delivered to this address', v_product.name using errcode = 'FC409';
    end if;
    v_qty := (v_item->>'qty')::numeric;
    if v_qty <= 0 or v_qty > 50 then
      raise exception 'bad quantity' using errcode = 'P0001';
    end if;
    select price_per_kg into v_sell from product_prices where product_id = v_product.id and pincode = v_pincode;
    v_items := v_items + round(coalesce(v_sell, v_product.base_price_per_kg) * v_qty);
  end loop;
  -- Delivery terms come from the admin's rules (pincode rule, else the default).
  select * into v_q from delivery_charge('meat', v_pincode, v_items, is_first_order(p_customer));
  if v_q.below_min then
    raise exception 'Minimum order is ₹%', v_q.min_order::int using errcode = 'P0001';
  end if;
  v_delivery := v_q.charge;

  v_display := 'MT-' || to_char(now() at time zone 'Asia/Kolkata', 'MMDD') || '-' || lpad(nextval('order_daily_seq')::text, 4, '0');

  insert into orders (display_id, customer_id, address_id, slot_id, status, payment_mode, payment_status, est_amount, otp_hash,
                      delivery_fee, fee_free_above, fee_rule_id, fee_reason)
  values (v_display, p_customer, p_address, v_slot_id, 'PLACED', p_payment, 'pending', v_items + v_delivery, p_otp_hash,
          v_delivery, v_q.free_above, v_q.rule_id, v_q.reason)
  returning id into v_order_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    select * into v_product from products where id = (v_item->>'product_id')::uuid;
    select price_per_kg into v_sell from product_prices where product_id = v_product.id and pincode = v_pincode;
    insert into order_items (order_id, product_id, requested_kg, cut, size, unit_price_per_kg, notes)
    values (
      v_order_id,
      v_product.id,
      (v_item->>'qty')::numeric,
      coalesce(v_item->>'size', 'standard'),
      v_item->>'size',
      coalesce(v_sell, v_product.base_price_per_kg),
      nullif(v_item->>'notes', '')
    );
  end loop;

  insert into order_status_history (order_id, from_status, to_status, actor_id, note)
  values (v_order_id, null, 'PLACED', p_customer, 'Order placed from app');

  insert into order_otps (order_id, otp) values (v_order_id, p_otp);

  return query select v_order_id, v_display, v_items + v_delivery;
end;
$$;
revoke all on function create_order(uuid, uuid, timestamptz, timestamptz, payment_mode, jsonb, text, text) from public, anon, authenticated;
grant execute on function create_order(uuid, uuid, timestamptz, timestamptz, payment_mode, jsonb, text, text) to service_role;

-- ───────────────────────── the order, for any section but meat ─────────────────────────
-- As create_grocery_order of 0066. New:
--   • the section is an input; the order number wears its two letters;
--   • the delivery time must fit the basket's timing (section_basket_timing);
--   • a large or bulk order is marked cancel_until = 'prepare' and is refused
--     unless the customer agreed (p_extra: {"agree_no_cancel": true});
--   • a line saves the choices made (one in every choice group of the product),
--     egg choice and the message on the cake, checked against the product's
--     options; a combo line saves its parts.
-- p_items: [{master_product_id, qty, notes, choices: {"<group name>": "<choice name>"}, egg_choice, cake_message}]
create or replace function create_section_order(
  p_vertical    text,
  p_customer    uuid,
  p_address     uuid,
  p_slot_start  timestamptz,
  p_slot_end    timestamptz,
  p_payment     payment_mode,
  p_items       jsonb,
  p_otp_hash    text,
  p_otp         text,
  p_extra       jsonb default null
) returns table (order_id uuid, display_id text, est_amount numeric, dealer_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_section   verticals%rowtype;
  v_pincode   text;
  v_lat       double precision;
  v_lng       double precision;
  v_group     uuid := gen_random_uuid();
  v_slot_id   uuid;
  v_item      jsonb;
  v_master    master_products%rowtype;
  v_qty       numeric;
  v_max       numeric;
  v_egg       text;
  v_choices   jsonb;
  v_grp       jsonb;
  v_pick      jsonb;
  v_msg       text;
  v_msg_max   int;
  v_seen      uuid[] := '{}';
  v_fee       record;
  v_t         record;
  v_start     timestamp;   -- the slot in Indian time
  v_end       timestamp;
  v_end_t     time;
  v_cancel    text := 'accept';
  v_agreed    timestamptz;
  v_items     numeric := 0;
  v_delivery  numeric := 0;
  v_order_id  uuid;
  v_display   text;
  v_sub       numeric;
  v_first     boolean := true;
  r           record;
begin
  select * into v_section from verticals v where v.type = p_vertical;
  if not found or p_vertical = 'meat' then
    raise exception 'unknown section %', p_vertical using errcode = 'P0001';
  end if;
  if not v_section.is_active then
    raise exception '% ordering is not open yet', v_section.label using errcode = 'P0001';
  end if;
  select a.pincode, a.lat, a.lng into v_pincode, v_lat, v_lng from addresses a where a.id = p_address and a.user_id = p_customer;
  if v_pincode is null then
    raise exception 'address not found' using errcode = 'P0002';
  end if;
  -- A slot can be picked after it starts (until near its end, checked by the API); only one that is over is refused.
  if p_slot_end <= now() then
    raise exception 'slot is in the past' using errcode = 'P0001';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'no items' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p_items) > 40 then
    raise exception 'too many items' using errcode = 'P0001';
  end if;

  create temp table if not exists _ol (master uuid primary key, qty numeric, notes text, name text, choices jsonb, egg text, msg text) on commit drop;
  truncate _ol;
  for v_item in select * from jsonb_array_elements(p_items) loop
    if (v_item->>'master_product_id')::uuid = any (v_seen) then
      raise exception 'duplicate item' using errcode = 'P0001';
    end if;
    v_seen := v_seen || (v_item->>'master_product_id')::uuid;
    select * into v_master from master_products
     where id = (v_item->>'master_product_id')::uuid and is_active and status <> 'rejected';
    if not found then
      raise exception 'product % not available', v_item->>'master_product_id' using errcode = 'P0002';
    end if;
    v_qty := (v_item->>'qty')::numeric;
    -- The most in one order: the product's own limit (bakery), else 50 kg / 99 units.
    select it.max_qty into v_max from item_timing(v_master.id) it;
    if v_max is not null and v_qty > v_max then
      raise exception '%: at most % in one order. For more, please send us a party order request.', v_master.name, v_max using errcode = 'P0001';
    end if;
    v_max := coalesce(v_max, case when v_master.unit = 'kg' then 50 else 99 end);
    if v_qty is null or v_qty < v_master.min_qty or v_qty > v_max then
      raise exception 'bad quantity for %', v_master.name using errcode = 'P0001';
    end if;
    if abs(v_qty / v_master.qty_step - round(v_qty / v_master.qty_step)) > 0.001 then
      raise exception 'bad quantity for %', v_master.name using errcode = 'P0001';
    end if;

    -- What the customer chose, against what the product offers.
    v_egg := null; v_choices := null; v_msg := null;
    if v_master.options is not null then
      v_egg := nullif(v_item->>'egg_choice', '');
      case coalesce(v_master.options->>'egg', '')
        when 'both' then
          if v_egg is null or v_egg not in ('egg', 'eggless') then
            raise exception 'Please choose egg or eggless for %', v_master.name using errcode = 'P0001';
          end if;
        when 'egg' then v_egg := 'egg';
        when 'eggless' then v_egg := 'eggless';
        else v_egg := null;
      end case;
      -- One choice in every group the product has (flavour, bread, ...).
      if jsonb_typeof(v_master.options->'groups') = 'array' then
        for v_grp in select * from jsonb_array_elements(v_master.options->'groups') loop
          continue when jsonb_typeof(v_grp->'choices') <> 'array' or jsonb_array_length(v_grp->'choices') = 0;
          v_pick := null;
          select c into v_pick from jsonb_array_elements(v_grp->'choices') c
           where c->>'name' = nullif(btrim(v_item->'choices'->>(v_grp->>'name')), '') limit 1;
          if v_pick is null then
            raise exception 'Please choose the % for %', lower(v_grp->>'name'), v_master.name using errcode = 'P0001';
          end if;
          v_choices := coalesce(v_choices, '[]'::jsonb) || jsonb_build_object(
            'name', v_grp->>'name', 'name_ta', v_grp->>'name_ta', 'choice', v_pick->>'name', 'choice_ta', v_pick->>'name_ta');
        end loop;
      end if;
      v_msg_max := least(coalesce((v_master.options->>'message_max')::int, 0), 30);
      v_msg := nullif(btrim(v_item->>'cake_message'), '');
      if v_msg_max = 0 then
        v_msg := null;
      elsif char_length(v_msg) > v_msg_max then
        raise exception 'The message on % can be up to % letters', v_master.name, v_msg_max using errcode = 'P0001';
      end if;
    end if;
    insert into _ol values (v_master.id, v_qty, nullif(v_item->>'notes', ''), v_master.name, v_choices, v_egg, v_msg);
  end loop;

  -- Preparation time, last order time, notice and selling hours.
  select * into v_t from section_basket_timing(p_vertical, p_items, now());
  if v_t.blocked is not null then
    raise exception '%', v_t.blocked using errcode = 'P0001';
  end if;
  v_start := p_slot_start at time zone 'Asia/Kolkata';
  v_end   := p_slot_end at time zone 'Asia/Kolkata';
  v_end_t := case when v_end::date > v_start::date then time '24:00' else v_end::time end;
  if v_t.earliest_at is not null and p_slot_start < v_t.earliest_at then
    raise exception 'That delivery time is too soon for this order. The earliest is %.',
      to_char(v_t.earliest_at at time zone 'Asia/Kolkata', 'FMDD Mon, FMHH12:MI AM') using errcode = 'FC409';
  end if;
  if v_t.last_day is not null and v_start::date > v_t.last_day then
    raise exception 'This order can be placed for % at the latest.', to_char(v_t.last_day, 'FMDD Mon') using errcode = 'FC409';
  end if;
  if v_t.day_from is not null and v_start::time < v_t.day_from then
    raise exception 'These items are delivered from % each day. Please pick a later time.', to_char(v_t.day_from, 'FMHH12:MI AM') using errcode = 'FC409';
  end if;
  if v_t.day_until is not null and v_end_t > v_t.day_until then
    raise exception 'These items are delivered until % each day. Please pick an earlier time.', to_char(v_t.day_until, 'FMHH12:MI AM') using errcode = 'FC409';
  end if;
  -- Large and bulk orders: free to cancel only until the shop starts preparing, and the customer must have agreed.
  if v_t.large or v_t.bulk then
    v_cancel := 'prepare';
    if not coalesce((p_extra->>'agree_no_cancel')::boolean, false) then
      raise exception 'Please agree that this order cannot be cancelled once the shop starts preparing it.' using errcode = 'P0001';
    end if;
    v_agreed := now();
  end if;

  -- Which shop supplies each line, at today's (offer) prices; shops closed on the delivery day are left out.
  create temp table if not exists _ob (master uuid primary key, dealer uuid, selling numeric, shop numeric, offer_id uuid, was_price numeric, egg_extra numeric) on commit drop;
  truncate _ob;
  insert into _ob select s.master, s.dealer, s.selling, s.shop, s.offer_id, s.was_price, s.egg_extra
    from section_split(p_vertical, v_pincode, v_lat, v_lng, p_items, v_start::date) s;

  select g.name into v_display from _ol g where not exists (select 1 from _ob b where b.master = g.master) limit 1;
  if v_display is not null then
    raise exception '% is not available right now', v_display using errcode = 'FC409';
  end if;

  select sum(round(b.selling * g.qty)) into v_items from _ob b join _ol g on g.master = b.master;

  select * into v_fee from delivery_charge(p_vertical, v_pincode, v_items, is_first_order(p_customer));
  if v_fee.below_min then
    raise exception 'Minimum order is ₹%', v_fee.min_order::int using errcode = 'P0001';
  end if;
  v_delivery := v_fee.charge;

  insert into delivery_slots (zone_id, starts_at, ends_at)
  values (null, p_slot_start, p_slot_end)
  on conflict (zone_id, starts_at, ends_at) do update set ends_at = excluded.ends_at
  returning id into v_slot_id;

  -- One order per shop. The delivery fee rides on the first (largest) one.
  for r in
    select b.dealer, sum(round(b.selling * g.qty)) as sub, count(*) as n
      from _ob b join _ol g on g.master = b.master
     group by b.dealer order by n desc, sub desc
  loop
    v_sub := r.sub + case when v_first then v_delivery else 0 end;
    v_display := coalesce(v_section.order_prefix, 'OR') || '-' || to_char(now() at time zone 'Asia/Kolkata', 'MMDD') || '-' || lpad(nextval('order_daily_seq')::text, 4, '0');
    insert into orders (display_id, customer_id, dealer_id, address_id, slot_id, status, payment_mode, payment_status, est_amount, otp_hash, vertical_type, group_id,
                        delivery_fee, fee_free_above, fee_rule_id, fee_reason, cancel_until, no_cancel_agreed_at, prep_minutes)
    values (v_display, p_customer, r.dealer, p_address, v_slot_id, 'PLACED', p_payment, 'pending', v_sub, p_otp_hash, p_vertical, v_group,
            case when v_first then v_delivery else 0 end, v_fee.free_above, v_fee.rule_id, case when v_first then v_fee.reason else 'group' end,
            v_cancel, v_agreed, nullif(v_t.prep_minutes, 0))
    returning id into v_order_id;

    insert into order_items (order_id, master_product_id, requested_kg, cut, unit_price_per_kg, shop_unit_price, notes, shop_offer_id, was_price,
                             choices, egg_choice, cake_message, egg_extra, combo_parts)
    select v_order_id, b.master, g.qty, 'standard', b.selling, b.shop, g.notes, b.offer_id, b.was_price,
           g.choices, g.egg, g.msg, b.egg_extra,
           (select jsonb_agg(jsonb_build_object('master_product_id', pm.id, 'name', pm.name, 'name_ta', pm.name_ta, 'pack_size', pm.pack_size, 'qty', ci.qty) order by pm.name)
              from combo_items ci join master_products pm on pm.id = ci.part_id where ci.combo_id = b.master)
      from _ob b join _ol g on g.master = b.master where b.dealer = r.dealer;

    insert into order_status_history (order_id, from_status, to_status, actor_id, note)
    values (v_order_id, null, 'PLACED', p_customer, 'Order placed from app');
    insert into order_otps (order_id, otp) values (v_order_id, p_otp);

    order_id := v_order_id; display_id := v_display; est_amount := v_sub; dealer_id := r.dealer;
    return next;
    v_first := false;
  end loop;
  return;
end;
$$;
revoke all on function create_section_order(text, uuid, uuid, timestamptz, timestamptz, payment_mode, jsonb, text, text, jsonb) from public, anon, authenticated;
grant execute on function create_section_order(text, uuid, uuid, timestamptz, timestamptz, payment_mode, jsonb, text, text, jsonb) to service_role;

-- The old name.
create or replace function create_grocery_order(
  p_customer    uuid,
  p_address     uuid,
  p_slot_start  timestamptz,
  p_slot_end    timestamptz,
  p_payment     payment_mode,
  p_items       jsonb,
  p_otp_hash    text,
  p_otp         text
) returns table (order_id uuid, display_id text, est_amount numeric, dealer_id uuid)
language sql
security definer
set search_path = public
as $$
  select * from create_section_order('grocery', p_customer, p_address, p_slot_start, p_slot_end, p_payment, p_items, p_otp_hash, p_otp, null)
$$;
revoke all on function create_grocery_order(uuid, uuid, timestamptz, timestamptz, payment_mode, jsonb, text, text) from public, anon, authenticated;
grant execute on function create_grocery_order(uuid, uuid, timestamptz, timestamptz, payment_mode, jsonb, text, text) to service_role;

-- ───────────────────────── one checkout, one set of orders ─────────────────────────
-- As 0039, with one more input at the end (p_extra, optional: callers that do
-- not send it work as before). 'meat' goes to create_order; a section that
-- sells shop listings (grocery, bakery) goes to create_section_order.
drop function if exists place_order_once(uuid, text, uuid, uuid, timestamptz, timestamptz, payment_mode, jsonb, text, text);
create or replace function place_order_once(
  p_request     uuid,       -- null from older app builds: no protection, plain create
  p_vertical    text,       -- 'meat' | 'grocery' | 'bakery'
  p_customer    uuid,
  p_address     uuid,
  p_slot_start  timestamptz,
  p_slot_end    timestamptz,
  p_payment     payment_mode,
  p_items       jsonb,
  p_otp_hash    text,
  p_otp         text,
  p_extra       jsonb default null
) returns table (order_id uuid, display_id text, est_amount numeric, dealer_id uuid, otp text, replayed boolean)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  r record;
begin
  if p_request is not null then
    -- Two copies of the same checkout arriving together run one after the other.
    perform pg_advisory_xact_lock(hashtextextended(p_customer::text || ':' || p_request::text, 0));
    if exists (select 1 from orders o where o.customer_id = p_customer and o.client_request_id = p_request) then
      return query
        select o.id, o.display_id, o.est_amount, o.dealer_id, t.otp, true
          from orders o
          left join order_otps t on t.order_id = o.id
         where o.customer_id = p_customer and o.client_request_id = p_request
         order by o.display_id;
      return;
    end if;
  end if;

  if p_vertical is distinct from 'meat' and exists (select 1 from verticals v where v.type = p_vertical) then
    for r in select * from create_section_order(p_vertical, p_customer, p_address, p_slot_start, p_slot_end, p_payment, p_items, p_otp_hash, p_otp, p_extra) loop
      update orders o set client_request_id = p_request where o.id = r.order_id;
      order_id := r.order_id; display_id := r.display_id; est_amount := r.est_amount; dealer_id := r.dealer_id; otp := p_otp; replayed := false;
      return next;
    end loop;
  else
    for r in select * from create_order(p_customer, p_address, p_slot_start, p_slot_end, p_payment, p_items, p_otp_hash, p_otp) loop
      update orders o set client_request_id = p_request where o.id = r.order_id;
      order_id := r.order_id; display_id := r.display_id; est_amount := r.est_amount; dealer_id := null; otp := p_otp; replayed := false;
      return next;
    end loop;
  end if;
  return;
end;
$$;
revoke all on function place_order_once(uuid, text, uuid, uuid, timestamptz, timestamptz, payment_mode, jsonb, text, text, jsonb) from public, anon, authenticated;
grant execute on function place_order_once(uuid, text, uuid, uuid, timestamptz, timestamptz, payment_mode, jsonb, text, text, jsonb) to service_role;

insert into supabase_migrations.schema_migrations (version, name)
values ('0072', 'section_functions') on conflict (version) do nothing;
