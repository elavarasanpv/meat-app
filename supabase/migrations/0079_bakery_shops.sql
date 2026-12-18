-- 0079: Bakery: the customer sees the shops and chooses whose product to buy.
--
-- Until now a bakery customer never saw a shop: the list was what all the
-- bakeries near the address sell, and the server picked the shop of each line.
-- New, for the app build that comes with this:
--
--   • A shop has a face: a cover photo and a few words about it (dealers.cover_path,
--     dealers.about) and photos of its cakes (dealer_photos).
--   • The admin orders the shops of a pincode (shop_priority: 1 is first). That
--     order is the order of "Bakeries near you", and of who is asked first for a
--     custom cake.
--   • section_shops() lists the shops serving an address, open or not, in that order.
--   • section_shop_catalog() is section_catalog() with one row for each shop that
--     sells a product (its own price, stock and offer), and the shop's name.
--   • A line of a basket may say which shop it is bought from (dealer_id in
--     p_items). section_split() then gives the line to that shop only, and
--     create_section_order() makes one order for each shop as before, but:
--       - two shops at most in one checkout;
--       - each shop's order has its own minimum and pays its own delivery charge,
--         as an order of its own would.
--     Lines that name no shop work exactly as before (the server picks; one
--     delivery charge). Installed apps name no shop, so nothing changes for them.
--   • section_live_offers() also says whose offer it is and who pays for it
--     (dealer_id, dealer_name, paid_by), so the app can show "shop offer" and
--     "Thanjozmart offer" apart.
--   • A rating can carry stars for the shop (order_ratings.shop_stars).
--   • order_shop_names() gives the customer the shop's name of their own orders.
--   • Custom cakes go to one shop at a time. cake_requests says how the request
--     travels (route: 'chosen' = the customer picked the bakery, 'priority' = by
--     the admin's order), until when the shop it is with has to say yes or no
--     (offer_until) and when it said yes (taken_at). cake_request_offers keeps
--     every shop that was asked and what it answered. verticals.cake_offer_minutes
--     is how long a shop has to answer (20 minutes to start with).
--
-- Meat is not touched. Grocery goes through section_split() and
-- create_section_order() and gets the same answers as before: its apps name no
-- shop. Every line of the four functions that is not about the points above is
-- 0078 (0072 for the offers list) word for word.
--
-- Run it whole in the Supabase SQL editor. All or nothing (one transaction).
--
-- Rollback:
--   run again, from 0078: the section_split and create_section_order blocks;
--   from 0072: the section_live_offers and grocery_live_offers blocks (drop each first);
--   drop function if exists order_shop_names(uuid[]);
--   drop function if exists section_shop_catalog(text, text, double precision, double precision), section_shops(text, text, double precision, double precision);
--   drop table if exists cake_request_offers, dealer_photos, shop_priority;
--   alter table cake_requests drop column route, drop column offer_until, drop column taken_at;
--   alter table verticals drop column cake_offer_minutes;
--   alter table order_ratings drop column shop_stars, drop column shop_note;
--   alter table dealers drop column cover_path, drop column about;
--   delete from supabase_migrations.schema_migrations where version = '0079';

begin;

-- ───────────────────────── the shop's face ─────────────────────────
alter table dealers
  add column if not exists cover_path text,
  add column if not exists about      text check (about is null or char_length(about) <= 300);
comment on column dealers.cover_path is 'The shop''s photo on its card and its page (a path in the images store).';
comment on column dealers.about is 'A few words about the shop, shown to customers.';

create table if not exists dealer_photos (
  id         uuid primary key default gen_random_uuid(),
  dealer_id  uuid not null references dealers(id) on delete cascade,
  path       text not null,
  sort       int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists dealer_photos_dealer_idx on dealer_photos (dealer_id, sort);
comment on table dealer_photos is 'Photos of a shop''s work (cakes it made), shown on its page.';
alter table dealer_photos enable row level security;
grant all on dealer_photos to service_role;

-- ───────────────────────── the admin's order of the shops of a pincode ─────────────────────────
create table if not exists shop_priority (
  pincode   text not null,
  dealer_id uuid not null references dealers(id) on delete cascade,
  rank      int  not null check (rank > 0),
  primary key (pincode, dealer_id)
);
comment on table shop_priority is 'Admin: the order of the shops serving a pincode (1 first). Shops without a row come after, nearest first.';
alter table shop_priority enable row level security;
grant all on shop_priority to service_role;

-- ───────────────────────── stars for the shop ─────────────────────────
alter table order_ratings
  add column if not exists shop_stars smallint check (shop_stars between 1 and 5),
  add column if not exists shop_note  text check (shop_note is null or char_length(shop_note) <= 300);

-- ───────────────────────── custom cakes: one shop at a time ─────────────────────────
alter table verticals
  add column if not exists cake_offer_minutes int not null default 20 check (cake_offer_minutes between 5 and 720);
comment on column verticals.cake_offer_minutes is 'Bakery: minutes a shop has to say yes or no to a custom cake request before it goes to the next shop.';

alter table cake_requests
  add column if not exists route       text not null default 'chosen' check (route in ('chosen', 'priority')),
  add column if not exists offer_until timestamptz,
  add column if not exists taken_at    timestamptz;
comment on column cake_requests.route is 'chosen: the customer picked the bakery. priority: it goes from shop to shop in the admin''s order.';
comment on column cake_requests.offer_until is 'The shop it is with (dealer_id) has until now to say yes or no; empty while that shop is closed, or once it said yes.';
comment on column cake_requests.taken_at is 'When the shop it is with said yes. Empty: that shop has not answered yet.';
-- Every request that exists was sent to a bakery the customer picked, under the old way: it counts as taken.
update cake_requests set taken_at = created_at where taken_at is null;

create table if not exists cake_request_offers (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references cake_requests(id) on delete cascade,
  dealer_id   uuid not null references dealers(id) on delete cascade,
  offered_at  timestamptz not null default now(),
  answer      text check (answer in ('accepted', 'rejected', 'missed', 'passed')),
  answered_at timestamptz,
  note        text
);
create index if not exists cake_request_offers_request_idx on cake_request_offers (request_id, offered_at);
create index if not exists cake_request_offers_dealer_idx on cake_request_offers (dealer_id, offered_at desc);
comment on table cake_request_offers is 'Every shop a custom cake request was sent to, and its answer: accepted, rejected, missed (no answer in time), passed (the customer asked for another bakery).';
alter table cake_request_offers enable row level security;
grant all on cake_request_offers to service_role;

-- ───────────────────────── the shops serving an address ─────────────────────────
-- Open or not, in the admin's order for the pincode, then the nearest first.
create or replace function section_shops(p_vertical text, p_pincode text, p_lat double precision default null, p_lng double precision default null)
returns table (
  dealer_id uuid, name text, cover_path text, about text, open boolean, opens_at timestamptz, custom_cakes boolean,
  items int, km numeric, rank int, stars numeric, ratings int, photos text[]
)
language sql stable security definer set search_path = public as $$
  select d.id, d.shop_name, d.cover_path, d.about,
         d.is_open and (d.closed_until is null or d.closed_until <= now())
           and not exists (select 1 from dealer_closed_days c where c.dealer_id = d.id and c.day = (now() at time zone 'Asia/Kolkata')::date),
         case when d.is_open and d.closed_until > now() then d.closed_until end,
         d.custom_cakes and d.upi_id is not null,
         (select count(*)::int from store_products sp
            join master_products m on m.id = sp.master_product_id and m.is_active and m.status <> 'rejected'
           where sp.dealer_id = d.id and sp.is_active),
         case when d.lat is not null and d.lng is not null and p_lat is not null and p_lng is not null
              then round(km_between(d.lat, d.lng, p_lat, p_lng)::numeric, 1) end,
         pr.rank,
         rt.stars, coalesce(rt.n, 0),
         (select array_agg(ph.path order by ph.sort, ph.created_at) from dealer_photos ph where ph.dealer_id = d.id)
    from dealers d
    left join shop_priority pr on pr.dealer_id = d.id and pr.pincode = p_pincode
    left join lateral (
      select round(avg(r.shop_stars), 1) as stars, count(*)::int as n
        from order_ratings r join orders o on o.id = r.order_id
       where o.dealer_id = d.id and r.shop_stars is not null
    ) rt on true
   where d.is_active and d.store_type = p_vertical
     and vertical_is_active(p_vertical)
     and dealer_serves(d.id, p_pincode, p_lat, p_lng)
   order by pr.rank nulls last, 9 nulls last, d.shop_name
$$;
revoke all on function section_shops(text, text, double precision, double precision) from public, anon;
grant execute on function section_shops(text, text, double precision, double precision) to authenticated, service_role;

-- ───────────────────────── the list for an address, shop by shop ─────────────────────────
-- section_catalog() of 0078 with one row for each shop that sells the product:
-- that shop's price, stock, offer and ready count, and two more columns at the
-- end (dealer_id, dealer_name). section_catalog() itself stays for installed apps.
drop function if exists section_shop_catalog(text, text, double precision, double precision);
create function section_shop_catalog(p_vertical text, p_pincode text, p_lat double precision default null, p_lng double precision default null)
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
         m.more_images, b.ready_qty,
         b.stock_left, b.stock_later,
         b.dealer_id, dl.shop_name
    from best b
    join master_products m on m.id = b.master_product_id
    join dealers dl on dl.id = b.dealer_id
    left join bogo g on g.master_product_id = b.master_product_id and g.dealer_id = b.dealer_id
    left join tags tg on tg.master_product_id = m.id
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

-- ───────────────────────── which shop supplies each line ─────────────────────────
-- As in 0078. New: a line that names a shop (dealer_id) is given to that shop only.
create or replace function section_split(p_vertical text, p_pincode text, p_lat double precision, p_lng double precision, p_items jsonb, p_day date default null)
returns table (master uuid, dealer uuid, selling numeric, shop numeric, qty numeric, offer_id uuid, was_price numeric, egg_extra numeric, choice_extra numeric, ready boolean, later_at timestamptz, booked boolean)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_dealer uuid;
  v_today  date := (now() at time zone 'Asia/Kolkata')::date;
  v_day    date := coalesce(p_day, nullif(current_setting('app.grocery_day', true), '')::date, (now() at time zone 'Asia/Kolkata')::date);
  -- No day asked for (the cart, before a delivery time is picked): a limited item that is sold out
  -- today is still offered, from its next batch, and later_at says from when.
  v_flex   boolean := p_day is null and nullif(current_setting('app.grocery_day', true), '') is null;
begin
  create temp table if not exists _xw (m uuid primary key, q numeric, eggless boolean, ch jsonb, want uuid) on commit drop;
  truncate _xw;
  insert into _xw
  select (e->>'master_product_id')::uuid, (e->>'qty')::numeric, coalesce(e->>'egg_choice', '') = 'eggless', e->'choices', nullif(e->>'dealer_id', '')::uuid
    from jsonb_array_elements(p_items) e on conflict do nothing;

  create temp table if not exists _xc (m uuid, d uuid, sell numeric, sh numeric, oid uuid, was numeric, egg numeric, cx numeric, rdy boolean, lat timestamptz, bk boolean) on commit drop;
  truncate _xc;
  insert into _xc
  select sp.master_product_id, dl.id,
         case when bk.on then sp.bulk_selling_price else pn.selling end + ex.egg + ce.price,
         case when bk.on then sp.bulk_shop_price else pn.shop end + ex.egg + ce.price,
         case when bk.on then null else pn.offer_id end,
         case when bk.on then null else pn.was_price end,
         nullif(ex.egg, 0),
         nullif(ce.price, 0),
         -- From the shelf: the shop has that many ready today, the delivery is today, and it is the
         -- standard piece (the first choice of every group, and with egg where both are offered).
         -- A limited item: any piece of today's count. The count is kept from day to day (0078).
         case when sp.limit_on then lm.from_count
              else not mm.is_combo and v_day = v_today and coalesce(sp.ready_qty, 0) >= g.q
                   and ce.standard and not (g.eggless and mm.options->>'egg' = 'both') end,
         -- Not from today's count: from the batch of lm.day, not before that batch is ready.
         case when sp.limit_on and not lm.from_count then (lm.day + sp.limit_time) at time zone 'Asia/Kolkata' end,
         sp.limit_on and not lm.from_count
    from _xw g
    join store_products sp on sp.master_product_id = g.m and sp.is_active
     and (sp.out_of_stock_until is null or sp.out_of_stock_until <= now())
    join master_products mm on mm.id = sp.master_product_id
    join dealers dl on dl.id = sp.dealer_id and dl.is_active and dl.store_type = p_vertical
     and dl.is_open and (dl.closed_until is null or dl.closed_until <= now())
     and dealer_serves(dl.id, p_pincode, p_lat, p_lng)
     -- The customer chose the shop of this line (0079): no other shop supplies it.
     and (g.want is null or dl.id = g.want)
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
    cross join lateral choice_extras(mm.options, g.ch) ce
    -- A limited item (0078). from_count: today's count covers the line. Else it is booked on a batch:
    -- today's, while a "same every day" count is not set for today yet (pend), or a later day's.
    cross join lateral (
      select sp.limit_on and sp.limit_mode = 'daily' and sp.limit_daily is not null and (sp.ready_day is null or sp.ready_day < v_today) as pend
    ) lp
    cross join lateral (
      select v_day = v_today and coalesce(sp.ready_qty, 0) >= g.q as from_count,
             case when not v_flex then v_day when lp.pend then v_today else v_today + 1 end as day
    ) lm
   where (not sp.limit_on
          or lm.from_count
          or (sp.limit_next = 'tomorrow' and (lm.day > v_today or lp.pend)
              and (sp.limit_mode <> 'daily' or sp.limit_daily is null
                   or coalesce((select sb.qty from stock_bookings sb
                                 where sb.dealer_id = sp.dealer_id and sb.master_product_id = sp.master_product_id and sb.day = lm.day), 0)
                      + ceil(g.q) <= sp.limit_daily)))
     and (not mm.is_combo
      or (mm.status = 'approved' and not exists (
            select 1 from combo_items ci
              left join store_products ps on ps.dealer_id = sp.dealer_id and ps.master_product_id = ci.part_id
               and ps.is_active and (ps.out_of_stock_until is null or ps.out_of_stock_until <= now())
             where ci.combo_id = mm.id and ps.dealer_id is null)));

  create temp table if not exists _xa (m uuid primary key, d uuid, sell numeric, sh numeric, oid uuid, was numeric, egg numeric, cx numeric, rdy boolean, lat timestamptz, bk boolean) on commit drop;
  truncate _xa;
  loop
    select c.d into v_dealer
      from _xc c
      join _xw g on g.m = c.m
     where not exists (select 1 from _xa a where a.m = c.m)
     group by c.d
     order by count(*) desc, sum(c.sell * g.q) asc
     limit 1;
    exit when v_dealer is null;
    insert into _xa
    select distinct on (c.m) c.m, c.d, c.sell, c.sh, c.oid, c.was, c.egg, c.cx, c.rdy, c.lat, c.bk from _xc c
     where c.d = v_dealer and not exists (select 1 from _xa a where a.m = c.m)
     order by c.m;
    v_dealer := null;
  end loop;

  return query select a.m, a.d, a.sell, a.sh, g.q, a.oid, a.was, a.egg, a.cx, coalesce(a.rdy, false), a.lat, coalesce(a.bk, false) from _xa a join _xw g on g.m = a.m;
end;
$$;
revoke all on function section_split(text, text, double precision, double precision, jsonb, date) from public, anon, authenticated;
grant execute on function section_split(text, text, double precision, double precision, jsonb, date) to service_role;

-- ───────────────────────── the order ─────────────────────────
-- As in 0078. New, only when a line names its shop: two shops at most, and each
-- shop's order has its own minimum and its own delivery charge.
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
  v_timed     jsonb;       -- the lines, each saying whether it comes from the shelf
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
  v_n         int;
  v_chosen    boolean := false;   -- the customer chose the shop of a line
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
          -- With what the choice adds, as it was when ordered: "extra" in rupees per unit, "extra_minutes" to make.
          v_choices := coalesce(v_choices, '[]'::jsonb) || (jsonb_build_object(
            'name', v_grp->>'name', 'name_ta', v_grp->>'name_ta', 'choice', v_pick->>'name', 'choice_ta', v_pick->>'name_ta')
            || case when coalesce((v_pick->>'extra_price')::numeric, 0) > 0 then jsonb_build_object('extra', (v_pick->>'extra_price')::numeric) else '{}'::jsonb end
            || case when coalesce((v_pick->>'extra_minutes')::numeric, 0) > 0 then jsonb_build_object('extra_minutes', (v_pick->>'extra_minutes')::int) else '{}'::jsonb end);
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

  v_start := p_slot_start at time zone 'Asia/Kolkata';
  v_end   := p_slot_end at time zone 'Asia/Kolkata';
  v_end_t := case when v_end::date > v_start::date then time '24:00' else v_end::time end;

  -- Which shop supplies each line, at today's (offer) prices; shops closed on the delivery day are left out.
  create temp table if not exists _ob (master uuid primary key, dealer uuid, selling numeric, shop numeric, offer_id uuid, was_price numeric, egg_extra numeric, choice_extra numeric, ready boolean, later_at timestamptz, booked boolean) on commit drop;
  truncate _ob;
  insert into _ob select s.master, s.dealer, s.selling, s.shop, s.offer_id, s.was_price, s.egg_extra, s.choice_extra, s.ready, s.later_at, s.booked
    from section_split(p_vertical, v_pincode, v_lat, v_lng, p_items, v_start::date) s;

  select g.name into v_display from _ol g where not exists (select 1 from _ob b where b.master = g.master) limit 1;
  if v_display is not null then
    -- A limited item with nothing left for that day says so; anything else is simply not on sale now.
    if exists (select 1 from _ol g join store_products sp on sp.master_product_id = g.master and sp.is_active and sp.limit_on
                where g.name = v_display and not exists (select 1 from _ob b where b.master = g.master)) then
      raise exception '% is sold out for that day. Please pick another day, or take it out of the cart.', v_display using errcode = 'FC409';
    end if;
    raise exception '% is not available right now', v_display using errcode = 'FC409';
  end if;

  -- Preparation time, last order time, notice and selling hours. A line the shop
  -- gives from its shelf needs no time to make.
  select jsonb_agg(e || jsonb_build_object('ready', coalesce(b.ready, false), 'later_at', b.later_at)) into v_timed
    from jsonb_array_elements(p_items) e
    left join _ob b on b.master = (e->>'master_product_id')::uuid;
  select * into v_t from section_basket_timing(p_vertical, v_timed, now());
  if v_t.blocked is not null then
    raise exception '%', v_t.blocked using errcode = 'P0001';
  end if;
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

  select sum(round(b.selling * g.qty)) into v_items from _ob b join _ol g on g.master = b.master;

  -- The customer chose the shops (0079): two at most, and each shop's order has its own
  -- minimum and its own delivery charge (worked out where the orders are made, below).
  v_chosen := exists (select 1 from jsonb_array_elements(p_items) e where nullif(e->>'dealer_id', '') is not null);
  if v_chosen and (select count(distinct b.dealer) from _ob b) > 2 then
    raise exception 'You can order from two shops at a time. Please take the items of one shop out of the cart.' using errcode = 'P0001';
  end if;

  if not v_chosen then
    select * into v_fee from delivery_charge(p_vertical, v_pincode, v_items, is_first_order(p_customer));
    if v_fee.below_min then
      raise exception 'Minimum order is ₹%', v_fee.min_order::int using errcode = 'P0001';
    end if;
    v_delivery := v_fee.charge;
  else
    for r in
      select d.shop_name, sum(round(b.selling * g.qty)) as sub
        from _ob b join _ol g on g.master = b.master join dealers d on d.id = b.dealer
       group by d.id, d.shop_name
    loop
      select * into v_fee from delivery_charge(p_vertical, v_pincode, r.sub, false);
      if v_fee.below_min then
        raise exception 'Minimum order from % is ₹%', r.shop_name, v_fee.min_order::int using errcode = 'P0001';
      end if;
    end loop;
  end if;

  insert into delivery_slots (zone_id, starts_at, ends_at)
  values (null, p_slot_start, p_slot_end)
  on conflict (zone_id, starts_at, ends_at) do update set ends_at = excluded.ends_at
  returning id into v_slot_id;

  -- The pieces taken from the shelf are no longer there for the next customer. A limited item is
  -- taken from today's count, or booked on the batch of the delivery day; if another order took the
  -- last ones in the same moment, this one is refused (the row is locked, so only one can win).
  for r in
    select b.master, b.dealer, ceil(g.qty)::int as n, g.name, b.ready, b.booked, sp.limit_on, sp.limit_mode, sp.limit_daily
      from _ob b join _ol g on g.master = b.master
      join store_products sp on sp.dealer_id = b.dealer and sp.master_product_id = b.master
     where b.ready or b.booked
  loop
    if r.booked then
      insert into stock_bookings (dealer_id, master_product_id, day, qty) values (r.dealer, r.master, v_start::date, r.n)
      on conflict on constraint stock_bookings_pkey do update set qty = stock_bookings.qty + excluded.qty
      returning stock_bookings.qty into v_n;
      if r.limit_mode = 'daily' and r.limit_daily is not null and v_n > r.limit_daily then
        raise exception '% is sold out for that day. Please pick another day, or take it out of the cart.', r.name using errcode = 'FC409';
      end if;
    elsif r.limit_on then
      update store_products sp set ready_qty = sp.ready_qty - r.n
       where sp.dealer_id = r.dealer and sp.master_product_id = r.master and coalesce(sp.ready_qty, 0) >= r.n;
      if not found then
        raise exception '% was just sold out. Please take it out of the cart, or pick another day.', r.name using errcode = 'FC409';
      end if;
    else
      update store_products sp set ready_qty = greatest(coalesce(sp.ready_qty, 0) - r.n, 0)
       where sp.dealer_id = r.dealer and sp.master_product_id = r.master;
    end if;
  end loop;

  -- One order per shop. The server chose the shops: the delivery fee rides on the first (largest)
  -- one. The customer chose them (0079): each order pays its own, as an order of its own would.
  for r in
    select b.dealer, sum(round(b.selling * g.qty)) as sub, count(*) as n
      from _ob b join _ol g on g.master = b.master
     group by b.dealer order by n desc, sub desc
  loop
    if v_chosen then
      select * into v_fee from delivery_charge(p_vertical, v_pincode, r.sub, v_first and is_first_order(p_customer));
      v_delivery := v_fee.charge;
    end if;
    v_sub := r.sub + case when v_first or v_chosen then v_delivery else 0 end;
    v_display := coalesce(v_section.order_prefix, 'OR') || '-' || to_char(now() at time zone 'Asia/Kolkata', 'MMDD') || '-' || lpad(nextval('order_daily_seq')::text, 4, '0');
    insert into orders (display_id, customer_id, dealer_id, address_id, slot_id, status, payment_mode, payment_status, est_amount, otp_hash, vertical_type, group_id,
                        delivery_fee, fee_free_above, fee_rule_id, fee_reason, cancel_until, no_cancel_agreed_at, prep_minutes)
    values (v_display, p_customer, r.dealer, p_address, v_slot_id, 'PLACED', p_payment, 'pending', v_sub, p_otp_hash, p_vertical, v_group,
            case when v_first or v_chosen then v_delivery else 0 end, v_fee.free_above, v_fee.rule_id, case when v_first or v_chosen then v_fee.reason else 'group' end,
            v_cancel, v_agreed, nullif(v_t.prep_minutes, 0))
    returning id into v_order_id;

    insert into order_items (order_id, master_product_id, requested_kg, cut, unit_price_per_kg, shop_unit_price, notes, shop_offer_id, was_price,
                             choices, egg_choice, cake_message, egg_extra, choice_extra, from_ready, booked_day, combo_parts)
    select v_order_id, b.master, g.qty, 'standard', b.selling, b.shop, g.notes, b.offer_id, b.was_price,
           g.choices, g.egg, g.msg, b.egg_extra, b.choice_extra, coalesce(b.ready, false), case when b.booked then v_start::date end,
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

-- ───────────────────────── the offers of an address ─────────────────────────
-- As in 0072, with three more columns at the end: whose offer, and who pays for it.
drop function if exists section_live_offers(text, text, double precision, double precision);
create function section_live_offers(p_vertical text, p_pincode text, p_lat double precision default null, p_lng double precision default null)
returns table (
  id uuid, kind text, pct numeric, buy_qty int, free_qty int, min_order numeric, max_discount numeric, valid_days int, ends_at timestamptz,
  master_product_id uuid, name text, name_ta text, pack_size text, image_path text, card_bg text, mrp numeric, price numeric, was_price numeric,
  scope text, category_id uuid, category_name text, category_name_ta text, product_ids uuid[], banner_path text, mix boolean, color text,
  free_product_id uuid, free_name text, free_name_ta text,
  dealer_id uuid, dealer_name text, paid_by text
)
language sql stable security definer set search_path = public as $$
  select so.id, so.kind, so.pct, so.buy_qty, so.free_qty, so.min_order, so.max_discount, so.valid_days, so.ends_at,
         m.id, m.name, m.name_ta, m.pack_size, m.image_path, m.card_bg, coalesce(m.mrp, sp.mrp),
         case when so.scope = 'product' then pn.selling end, case when so.scope = 'product' then pn.was_price end,
         so.scope, so.category_id, cc.name, cc.name_ta, cov.ids, so.banner_path, so.mix, so.color,
         fm.id, fm.name, fm.name_ta,
         d.id, d.shop_name, so.paid_by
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

-- The old name: the same twenty-nine columns as before.
create or replace function grocery_live_offers(p_pincode text, p_lat double precision default null, p_lng double precision default null)
returns table (
  id uuid, kind text, pct numeric, buy_qty int, free_qty int, min_order numeric, max_discount numeric, valid_days int, ends_at timestamptz,
  master_product_id uuid, name text, name_ta text, pack_size text, image_path text, card_bg text, mrp numeric, price numeric, was_price numeric,
  scope text, category_id uuid, category_name text, category_name_ta text, product_ids uuid[], banner_path text, mix boolean, color text,
  free_product_id uuid, free_name text, free_name_ta text
)
language sql stable security definer set search_path = public as $$
  select o.id, o.kind, o.pct, o.buy_qty, o.free_qty, o.min_order, o.max_discount, o.valid_days, o.ends_at,
         o.master_product_id, o.name, o.name_ta, o.pack_size, o.image_path, o.card_bg, o.mrp, o.price, o.was_price,
         o.scope, o.category_id, o.category_name, o.category_name_ta, o.product_ids, o.banner_path, o.mix, o.color,
         o.free_product_id, o.free_name, o.free_name_ta
    from section_live_offers('grocery', p_pincode, p_lat, p_lng) o
$$;
revoke all on function grocery_live_offers(text, double precision, double precision) from public, anon;
grant execute on function grocery_live_offers(text, double precision, double precision) to authenticated, service_role;

-- ───────────────────────── the shop of an order, for its customer ─────────────────────────
-- A customer cannot read the shops table. This gives the shop's name for the
-- customer's own orders, so an order can say which bakery it comes from.
create or replace function order_shop_names(p_orders uuid[])
returns table (order_id uuid, dealer_id uuid, shop_name text)
language sql stable security definer set search_path = public as $$
  select o.id, d.id, d.shop_name
    from orders o join dealers d on d.id = o.dealer_id
   where o.id = any (p_orders) and o.customer_id = auth.uid()
$$;
revoke all on function order_shop_names(uuid[]) from public, anon;
grant execute on function order_shop_names(uuid[]) to authenticated, service_role;

insert into supabase_migrations.schema_migrations (version, name)
values ('0079', 'bakery_shops') on conflict (version) do nothing;

commit;
