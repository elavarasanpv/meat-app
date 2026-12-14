-- 0075: Bakery: a choice can add time and money, and a shop can keep pieces ready on the shelf.
--
-- Until now a choice (Shape: Round / Heart) was only a name, every size of a
-- made-to-order product needed its full preparation time, and the delivery
-- times of a basket did not say which item they were waiting for. New:
--
--   • A choice can carry "extra_minutes" (time to make it) and "extra_price"
--     (rupees per unit). They live with the choice, inside the product's
--     options. The time is added to the product's preparation time; the money
--     is added to what the customer pays and to what the shop gets, in full
--     (as the eggless charge is).
--   • A shop can say how many pieces of a size are ready on its shelf today
--     (store_products.ready_qty, ready_day). While some are left, an order for
--     the standard piece (the first choice of every group, and with egg where
--     both are offered) for today needs no preparation time, no notice, and
--     is not held back by the last same-day order time. Each such order takes
--     its pieces off the count. The count is for one day: the next day it
--     reads as none until the shop sets it again.
--   • An order line remembers the charge of its choices (choice_extra) and
--     whether it was taken from the shelf (from_ready). Each saved choice also
--     says what it added.
--   • section_basket_timing() also says which line the delivery time waits for
--     (slow_item); section_catalog() says how many pieces are ready (ready_qty);
--     section_split() says the choice charge and whether the line comes from
--     the shelf.
--
-- Grocery goes through the same functions and gets the same answers as
-- before: its products have no choices and no ready count. Every line of the
-- four functions that is not about the points above is 0072 word for word.
-- Nothing reads the new columns until the new API and apps are out.
--
-- Run it whole in the Supabase SQL editor. All or nothing (one transaction).
--
-- Rollback:
--   drop function if exists section_basket_timing(text, jsonb, timestamptz);
--   drop function if exists section_catalog(text, text, double precision, double precision);
--   drop function if exists section_split(text, text, double precision, double precision, jsonb, date);
--   then run again, from 0072: the section_basket_timing, section_catalog, section_split and create_section_order blocks; then
--   drop function if exists choice_extras(jsonb, jsonb);
--   alter table order_items drop column choice_extra, drop column from_ready;
--   alter table store_products drop column ready_qty, drop column ready_day;
--   delete from supabase_migrations.schema_migrations where version = '0075';

begin;

-- ───────────────────────── new columns ─────────────────────────
alter table store_products
  add column if not exists ready_qty int check (ready_qty >= 0),
  add column if not exists ready_day date;
comment on column store_products.ready_qty is 'Pieces of this size ready on the shop''s shelf on ready_day. Counts only while ready_day is today (Indian time); each order from the shelf takes its pieces off.';
comment on column store_products.ready_day is 'The day ready_qty was set for.';

alter table order_items
  add column if not exists choice_extra numeric(10,2),
  add column if not exists from_ready   boolean not null default false;
comment on column order_items.choice_extra is 'What the chosen choices add per unit (a heart shape ...); already inside unit_price_per_kg and shop_unit_price.';
comment on column order_items.from_ready is 'The shop had this ready on its shelf when it was ordered: nothing to make.';
comment on column order_items.choices is 'What the customer picked in each choice group, as it read when ordered: [{"name","name_ta","choice","choice_ta","extra","extra_minutes"}]. extra = rupees per unit the choice added, extra_minutes = time it added; both left out when none.';
comment on column master_products.options is 'Choices asked when ordering: {"groups":[{"name","name_ta","choices":[{"name","name_ta","extra_minutes","extra_price"}]}], "egg":"egg|eggless|both", "message_max":30}. The customer picks one choice in every group. extra_minutes = time the choice adds to the preparation time; extra_price = rupees per unit it adds (to the shop in full). The first choice of a group is the standard one: what a ready piece on the shelf is.';

-- ───────────────────────── what the chosen choices add ─────────────────────────
-- p_options: a product's options. p_choices: {"<group name>": "<choice name>"}.
-- price / minutes: the sum over the chosen choices. standard: every pick is the
-- first choice of its group (a group with no pick counts as standard).
create or replace function choice_extras(p_options jsonb, p_choices jsonb)
returns table (price numeric, minutes int, standard boolean)
language sql immutable set search_path = public as $$
  select coalesce(sum(x.price), 0), coalesce(sum(x.minutes), 0)::int, coalesce(bool_and(x.standard), true)
    from jsonb_array_elements(case when jsonb_typeof(p_options->'groups') = 'array' then p_options->'groups' else '[]'::jsonb end) g
    cross join lateral (
      select case when jsonb_typeof(g->'choices') = 'array' then g->'choices' else '[]'::jsonb end as list,
             case when jsonb_typeof(p_choices) = 'object' then nullif(btrim(p_choices->>(g->>'name')), '') end as pick
    ) k
    cross join lateral (
      select coalesce((select greatest(coalesce((c->>'extra_price')::numeric, 0), 0) from jsonb_array_elements(k.list) c where c->>'name' = k.pick limit 1), 0) as price,
             coalesce((select greatest(coalesce((c->>'extra_minutes')::numeric, 0), 0) from jsonb_array_elements(k.list) c where c->>'name' = k.pick limit 1), 0) as minutes,
             (k.pick is null or k.pick = k.list->0->>'name') as standard
    ) x
$$;
revoke all on function choice_extras(jsonb, jsonb) from public, anon;
grant execute on function choice_extras(jsonb, jsonb) to authenticated, service_role;

-- ───────────────────────── timing of a basket ─────────────────────────
-- As in 0072. New: a line of p_items may say "choices" ({"<group>": "<choice>"}),
-- whose extra minutes are added to its preparation time, and "ready": true when
-- the shop gives it from the shelf (set by create_section_order and by the API
-- from section_split): such a line needs no preparation time, no notice, and
-- is not held back by the last same-day order time. prep_minutes is now the
-- time of the slowest line with those two counted; slow_item is that line.
drop function if exists section_basket_timing(text, jsonb, timestamptz);
create function section_basket_timing(p_vertical text, p_items jsonb, p_now timestamptz default now())
returns table (
  earliest_at timestamptz, last_day date, day_from time, day_until time,
  prep_minutes int, large boolean, bulk boolean, blocked text, slow_item uuid
)
language sql stable security definer set search_path = public as $$
  with clock as (
    select (p_now at time zone 'Asia/Kolkata')::date as today, (p_now at time zone 'Asia/Kolkata')::time as tod
  ),
  lines as (
    select (e->>'master_product_id')::uuid as m, (e->>'qty')::numeric as q,
           coalesce((e->>'ready')::boolean, false) as ready,
           coalesce((select ce.minutes from master_products lm cross join lateral choice_extras(lm.options, e->'choices') ce
                      where lm.id = (e->>'master_product_id')::uuid), 0) as xmin
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
  ),
  parts as (
    select l.m as line, l.m as item, l.q as qty, l.ready, l.xmin from lines l
    union all
    select l.m, ci.part_id, l.q * ci.qty, false, l.xmin from lines l join combo_items ci on ci.combo_id = l.m
  ),
  t as (
    select pt.line, pt.ready, mp.name, mp.weight_kg, pt.qty, it.*,
           -- Minutes this line needs before it can leave the shop: nothing for a piece taken from the shelf.
           case when pt.ready then 0 else coalesce(it.prep_minutes, 0) + pt.xmin end as make_minutes,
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
             case when t.make_minutes > 0 then p_now + make_interval(mins => t.make_minutes) end,
             case when not t.ready and t.same_day_until is not null and k.tod > t.same_day_until
                  then ((k.today + 1) + coalesce(t.first_delivery, time '00:00')) at time zone 'Asia/Kolkata' end,
             case when not t.ready and t.notice_days > 0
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
         coalesce(max(e.make_minutes), 0),
         coalesce(bool_or(e.is_large), false),
         coalesce(bool_or(e.is_bulk), false),
         coalesce(
           min(format('%s above %s kg is a party order. Please send us a party order request.', e.name, trim(trailing '.' from trim(trailing '0' from e.max_kg::text))))
             filter (where e.weight_kg > e.max_kg),
           min(format('%s: at most %s in one order. For more, please send us a party order request.', e.name, e.max_qty))
             filter (where e.qty > e.max_qty)
         ),
         (select s.line from e s where s.make_minutes > 0 order by s.make_minutes desc, s.name limit 1)
    from e
$$;
revoke all on function section_basket_timing(text, jsonb, timestamptz) from public, anon;
grant execute on function section_basket_timing(text, jsonb, timestamptz) to authenticated, service_role;

-- ───────────────────────── the list for an address ─────────────────────────
-- As in 0072, with one more column at the end: ready_qty, the pieces ready
-- today at a shop that has the product in stock.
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
  more_images text[], ready_qty int
)
language sql stable security definer set search_path = public as $$
  with live as (
    select sp.master_product_id, sp.dealer_id, pn.selling as selling_price, pn.pct, sp.mrp,
           sp.eggless_extra, sp.bulk_selling_price,
           case when sp.ready_day = (now() at time zone 'Asia/Kolkata')::date then coalesce(sp.ready_qty, 0) else 0 end as ready,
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
           min(l.bulk_selling_price) filter (where l.ok) as bulk_price,
           coalesce(max(l.ready) filter (where l.ok), 0) as ready_qty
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
         m.more_images, b.ready_qty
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

-- ───────────────────────── which shop supplies each line ─────────────────────────
-- As in 0072. New: a line may say "choices"; what they cost is added to what the
-- customer pays and what the shop gets (choice_extra), and ready says the shop
-- gives the line from its shelf.
drop function if exists section_split(text, text, double precision, double precision, jsonb, date);
create function section_split(p_vertical text, p_pincode text, p_lat double precision, p_lng double precision, p_items jsonb, p_day date default null)
returns table (master uuid, dealer uuid, selling numeric, shop numeric, qty numeric, offer_id uuid, was_price numeric, egg_extra numeric, choice_extra numeric, ready boolean)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_dealer uuid;
  v_today  date := (now() at time zone 'Asia/Kolkata')::date;
  v_day    date := coalesce(p_day, nullif(current_setting('app.grocery_day', true), '')::date, (now() at time zone 'Asia/Kolkata')::date);
begin
  create temp table if not exists _xl (m uuid primary key, q numeric, eggless boolean, ch jsonb) on commit drop;
  truncate _xl;
  insert into _xl
  select (e->>'master_product_id')::uuid, (e->>'qty')::numeric, coalesce(e->>'egg_choice', '') = 'eggless', e->'choices'
    from jsonb_array_elements(p_items) e on conflict do nothing;

  create temp table if not exists _xc (m uuid, d uuid, sell numeric, sh numeric, oid uuid, was numeric, egg numeric, cx numeric, rdy boolean) on commit drop;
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
         not mm.is_combo and v_day = v_today and sp.ready_day = v_today and coalesce(sp.ready_qty, 0) >= g.q
           and ce.standard and not (g.eggless and mm.options->>'egg' = 'both')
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
    cross join lateral choice_extras(mm.options, g.ch) ce
   where not mm.is_combo
      or (mm.status = 'approved' and not exists (
            select 1 from combo_items ci
              left join store_products ps on ps.dealer_id = sp.dealer_id and ps.master_product_id = ci.part_id
               and ps.is_active and (ps.out_of_stock_until is null or ps.out_of_stock_until <= now())
             where ci.combo_id = mm.id and ps.dealer_id is null));

  create temp table if not exists _xa (m uuid primary key, d uuid, sell numeric, sh numeric, oid uuid, was numeric, egg numeric, cx numeric, rdy boolean) on commit drop;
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
    select distinct on (c.m) c.m, c.d, c.sell, c.sh, c.oid, c.was, c.egg, c.cx, c.rdy from _xc c
     where c.d = v_dealer and not exists (select 1 from _xa a where a.m = c.m)
     order by c.m;
    v_dealer := null;
  end loop;

  return query select a.m, a.d, a.sell, a.sh, g.q, a.oid, a.was, a.egg, a.cx, coalesce(a.rdy, false) from _xa a join _xl g on g.m = a.m;
end;
$$;
revoke all on function section_split(text, text, double precision, double precision, jsonb, date) from public, anon, authenticated;
grant execute on function section_split(text, text, double precision, double precision, jsonb, date) to service_role;

-- ───────────────────────── the order ─────────────────────────
-- As in 0072. New: the shops are picked before the timing is checked, so a line
-- from the shelf is not made to wait; a line saves its choice charge and
-- whether it came from the shelf; the shelf count goes down.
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
  create temp table if not exists _ob (master uuid primary key, dealer uuid, selling numeric, shop numeric, offer_id uuid, was_price numeric, egg_extra numeric, choice_extra numeric, ready boolean) on commit drop;
  truncate _ob;
  insert into _ob select s.master, s.dealer, s.selling, s.shop, s.offer_id, s.was_price, s.egg_extra, s.choice_extra, s.ready
    from section_split(p_vertical, v_pincode, v_lat, v_lng, p_items, v_start::date) s;

  select g.name into v_display from _ol g where not exists (select 1 from _ob b where b.master = g.master) limit 1;
  if v_display is not null then
    raise exception '% is not available right now', v_display using errcode = 'FC409';
  end if;

  -- Preparation time, last order time, notice and selling hours. A line the shop
  -- gives from its shelf needs no time to make.
  select jsonb_agg(e || jsonb_build_object('ready', coalesce(b.ready, false))) into v_timed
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

  select * into v_fee from delivery_charge(p_vertical, v_pincode, v_items, is_first_order(p_customer));
  if v_fee.below_min then
    raise exception 'Minimum order is ₹%', v_fee.min_order::int using errcode = 'P0001';
  end if;
  v_delivery := v_fee.charge;

  insert into delivery_slots (zone_id, starts_at, ends_at)
  values (null, p_slot_start, p_slot_end)
  on conflict (zone_id, starts_at, ends_at) do update set ends_at = excluded.ends_at
  returning id into v_slot_id;

  -- The pieces taken from the shelf are no longer ready for the next customer.
  update store_products sp
     set ready_qty = greatest(coalesce(sp.ready_qty, 0) - ceil(g.qty)::int, 0)
    from _ob b join _ol g on g.master = b.master
   where b.ready and sp.dealer_id = b.dealer and sp.master_product_id = b.master;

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
                             choices, egg_choice, cake_message, egg_extra, choice_extra, from_ready, combo_parts)
    select v_order_id, b.master, g.qty, 'standard', b.selling, b.shop, g.notes, b.offer_id, b.was_price,
           g.choices, g.egg, g.msg, b.egg_extra, b.choice_extra, coalesce(b.ready, false),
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

insert into supabase_migrations.schema_migrations (version, name)
values ('0075', 'bakery_choice_extras_ready') on conflict (version) do nothing;

commit;
