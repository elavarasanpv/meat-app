-- Festival cards (0084).
--
-- The admin makes a festival card (Christmas, New Year, Pongal ...) with its
-- day and the day it starts showing. From that day until the festival, the
-- customer's Bakery home shows a card with the festival's products.
--
-- Which products are on a card:
--   • the admin ticks products into it, as into any tile (every shop that
--     sells such a product shows it there);
--   • a shop puts any product it sells on it from the shop app (a special New
--     Year sweet). That counts only for that shop's own listing.
--
-- A festival card is a tile (catalog_tags) of the new kind 'festival'.
-- Nothing changes for meat and grocery, nor for the other tiles.
--
-- Safe to run twice.

-- ───────────────────────── the festival card ─────────────────────────
alter table catalog_tags drop constraint if exists catalog_tags_kind_check;
alter table catalog_tags add constraint catalog_tags_kind_check check (kind in ('occasion', 'taste', 'shelf', 'festival'));
alter table catalog_tags add column if not exists festival_day date;
alter table catalog_tags add column if not exists show_from date;
alter table catalog_tags add column if not exists theme text;
alter table catalog_tags drop constraint if exists catalog_tags_theme_check;
alter table catalog_tags add constraint catalog_tags_theme_check check (theme is null or theme in ('green', 'blue', 'orange', 'pink', 'gold', 'brown'));
alter table catalog_tags drop constraint if exists catalog_tags_festival_check;
alter table catalog_tags add constraint catalog_tags_festival_check check (kind <> 'festival' or (festival_day is not null and (show_from is null or show_from <= festival_day)));
comment on column catalog_tags.festival_day is 'For a festival card: the festival''s day. The card shows until the end of it.';
comment on column catalog_tags.show_from is 'For a festival card: the first day the card shows on Bakery home (null = 10 days before festival_day).';
comment on column catalog_tags.theme is 'For a festival card: its colour (green, blue, orange, pink, gold, brown).';

-- ───────────────────────── a shop's own products on a festival card ─────────────────────────
-- One row for a shop, a festival and a product (all the sizes of a product
-- share it: product_key is the product's size group, or the product itself).
create table if not exists shop_festival_products (
  dealer_id         uuid not null references dealers(id) on delete cascade,
  tag_id            uuid not null references catalog_tags(id) on delete cascade,
  product_key       uuid not null,
  master_product_id uuid not null references master_products(id) on delete cascade,
  added_at          timestamptz not null default now(),
  primary key (dealer_id, tag_id, product_key)
);
create index if not exists shop_festival_products_tag on shop_festival_products (tag_id);
alter table shop_festival_products enable row level security;
grant all on shop_festival_products to service_role;
comment on table shop_festival_products is 'Products a bakery put on a festival card itself (0084). Only that bakery''s listing of the product shows on the card.';

-- ───────────────────────── the list for an address, shop by shop ─────────────────────────
-- As in 0083. New: a product carries the festival cards its shop put it on.
create or replace function section_shop_catalog(p_vertical text, p_pincode text, p_lat double precision default null, p_lng double precision default null)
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
  more_images text[], ready_qty int,
  stock_left int, stock_later boolean,
  dealer_id uuid, dealer_name text
)
language sql stable security definer set search_path = public as $$
  with live as (
    select sp.master_product_id, sp.dealer_id, pn.selling as selling_price, pn.pct, sp.mrp,
           sp.eggless_extra, sp.bulk_selling_price,
           coalesce(sp.ready_qty, 0) as ready,
           sp.limit_on as lim,
           -- Sold out today, it can still be ordered from a later batch.
           sp.limit_next = 'tomorrow' as nxt,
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
    select l.master_product_id, l.dealer_id,
           coalesce(min(l.selling_price) filter (where l.ok), min(l.selling_price)) as selling_price,
           -- A limited item is in stock while pieces are left, or a later batch can be ordered.
           bool_or(l.ok and (not l.lim or l.ready > 0 or l.nxt)) as in_stock,
           count(*) as shops,
           max(l.mrp) as mrp,
           max(l.pct) filter (where l.ok) as offer_pct,
           min(l.eggless_extra) filter (where l.ok) as eggless_extra,
           min(l.bulk_selling_price) filter (where l.ok) as bulk_price,
           coalesce(max(l.ready) filter (where l.ok), 0) as ready_qty,
           -- Pieces left today where every shop that has it sells a limited number; null = not limited.
           case when bool_or(l.ok and not l.lim) then null else max(l.ready) filter (where l.ok and l.lim) end as stock_left,
           coalesce(not bool_or(l.ok and (not l.lim or l.ready > 0)) and bool_or(l.ok and l.lim and l.nxt), false) as stock_later
      from live l group by l.master_product_id, l.dealer_id
  ),
  bogo as (
    select distinct on (l.master_product_id, l.dealer_id) l.master_product_id, l.dealer_id, so.buy_qty, so.free_qty, so.mix
      from live l
      join shop_offers so on so.dealer_id = l.dealer_id and so.kind = 'bogo'
       and so.status = 'approved' and so.is_active and so.starts_at <= now() and so.ends_at > now()
       and shop_offer_covers(so, l.master_product_id)
     where l.ok
     order by l.master_product_id, l.dealer_id, so.free_qty::numeric / so.buy_qty desc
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
  select m.id, m.name, m.name_ta, m.brand, m.pack_size, m.unit, m.min_qty, m.qty_step, coalesce(sph.images[1], m.image_path), m.category_id,
         b.selling_price, coalesce(m.mrp, b.mrp), b.in_stock, b.shops, m.card_bg,
         b.offer_pct, g.buy_qty, g.free_qty, coalesce(g.mix, false),
         m.variant_group, m.weight_kg, m.options, m.food_type, m.is_combo,
         -- The admin's tiles, and the festival cards this shop put its own product on.
         case when sf.ids is null then tg.ids else array(select distinct x from unnest(coalesce(tg.ids, '{}'::uuid[]) || sf.ids) x) end,
         cb.parts, b.eggless_extra, b.bulk_price,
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
         case when sph.dealer_id is null then m.more_images else sph.images[2:] end, b.ready_qty,
         b.stock_left, b.stock_later,
         b.dealer_id, dl.shop_name
    from best b
    join master_products m on m.id = b.master_product_id
    join dealers dl on dl.id = b.dealer_id
    left join bogo g on g.master_product_id = b.master_product_id and g.dealer_id = b.dealer_id
    left join shop_product_photos sph on sph.dealer_id = b.dealer_id and sph.product_key = coalesce(m.variant_group, m.id) and cardinality(sph.images) > 0
    left join tags tg on tg.master_product_id = m.id
    left join lateral (
      select array_agg(f.tag_id) as ids
        from shop_festival_products f
        join catalog_tags ft on ft.id = f.tag_id and ft.is_active
       where f.dealer_id = b.dealer_id and f.product_key = coalesce(m.variant_group, m.id)
    ) sf on true
    left join combos cb on cb.combo_id = m.id
    left join catalog_categories cat on cat.id = m.category_id
    left join catalog_timing tp  on tp.master_product_id = m.id
    left join catalog_timing tc  on tc.category_id = m.category_id
    left join catalog_timing tpc on tpc.category_id = cat.parent_id
   where m.is_active and m.status <> 'rejected'
     and (not m.is_combo or (m.status = 'approved' and b.in_stock))
   order by m.name, dl.shop_name
$$;
revoke all on function section_shop_catalog(text, text, double precision, double precision) from public, anon;
grant execute on function section_shop_catalog(text, text, double precision, double precision) to authenticated, service_role;
