-- Grocery shops close by the day too (today, tomorrow, a date or a run of
-- dates), the same as meat shops in 0063. Mostly one grocery shop serves a
-- region, so when it is closed today customers can still order for a later
-- day it is open.
--
-- 1. grocery_open_days(): for an address, the next 15 days and whether a
--    grocery shop serving it takes orders on each. A shop switched off (or
--    paused with closed_until) counts closed on every day, as the grocery
--    catalogue already hides it.
-- 2. grocery_shops_state(): a shop closed today does not count as open.
-- 3. grocery_split() / create_grocery_order(): an order never goes to a shop
--    that marked its delivery day closed. Same as 0046 otherwise.
--
-- grocery_catalog() is unchanged: a shop closed today keeps is_open on, so
-- its items stay listed for ordering ahead.

create or replace function grocery_open_days(p_pincode text, p_lat double precision default null, p_lng double precision default null)
returns table (day date, open boolean)
language sql stable security definer set search_path = public as $$
  with t as (select (now() at time zone 'Asia/Kolkata')::date as today),
  shops as (
    select d.id, (d.is_open and (d.closed_until is null or d.closed_until <= now())) as open_now
      from dealers d
     where d.is_active and d.store_type = 'grocery'
       and vertical_is_active('grocery')
       and dealer_serves(d.id, p_pincode, p_lat, p_lng)
  )
  select g.day::date,
         bool_or(s.open_now
                 and not exists (select 1 from dealer_closed_days c where c.dealer_id = s.id and c.day = g.day::date))
    from t
    cross join generate_series(t.today::timestamp, (t.today + 14)::timestamp, interval '1 day') as g(day)
    cross join shops s
   group by g.day
   order by g.day
$$;
revoke all on function grocery_open_days(text, double precision, double precision) from public, anon;
grant execute on function grocery_open_days(text, double precision, double precision) to authenticated, service_role;

create or replace function grocery_shops_state(p_pincode text, p_lat double precision default null, p_lng double precision default null)
returns table (shops bigint, open bigint, opens_at timestamptz)
language sql stable security definer set search_path = public as $$
  select count(*),
         count(*) filter (where d.is_open and (d.closed_until is null or d.closed_until <= now())
                          and not exists (select 1 from dealer_closed_days c where c.dealer_id = d.id and c.day = (now() at time zone 'Asia/Kolkata')::date)),
         min(d.closed_until) filter (where d.is_open and d.closed_until > now())
    from dealers d
   where d.is_active and d.store_type = 'grocery'
     and vertical_is_active('grocery')
     and dealer_serves(d.id, p_pincode, p_lat, p_lng)
$$;
revoke all on function grocery_shops_state(text, double precision, double precision) from public, anon;
grant execute on function grocery_shops_state(text, double precision, double precision) to authenticated, service_role;

create or replace function grocery_split(p_pincode text, p_lat double precision, p_lng double precision, p_items jsonb)
returns table (master uuid, dealer uuid, selling numeric, shop numeric, qty numeric, offer_id uuid, was_price numeric)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_dealer uuid;
begin
  create temp table if not exists _sl (m uuid primary key, q numeric) on commit drop;
  truncate _sl;
  insert into _sl select (e->>'master_product_id')::uuid, (e->>'qty')::numeric from jsonb_array_elements(p_items) e on conflict do nothing;

  create temp table if not exists _sc (m uuid, d uuid, sell numeric, sh numeric, oid uuid, was numeric) on commit drop;
  truncate _sc;
  insert into _sc
  select sp.master_product_id, dl.id, pn.selling, pn.shop, pn.offer_id, pn.was_price
    from _sl g
    join store_products sp on sp.master_product_id = g.m and sp.is_active
     and (sp.out_of_stock_until is null or sp.out_of_stock_until <= now())
    join dealers dl on dl.id = sp.dealer_id and dl.is_active and dl.store_type = 'grocery'
     and dl.is_open and (dl.closed_until is null or dl.closed_until <= now())
     and dealer_serves(dl.id, p_pincode, p_lat, p_lng)
     -- Not a shop that marked the delivery day closed (create_grocery_order sets the day).
     and not exists (select 1 from dealer_closed_days c
                      where c.dealer_id = dl.id
                        and c.day = coalesce(nullif(current_setting('app.grocery_day', true), '')::date, (now() at time zone 'Asia/Kolkata')::date))
    cross join lateral store_price_now(sp.dealer_id, sp.master_product_id, sp.selling_price, sp.shop_price, sp.mrp) pn;

  create temp table if not exists _sa (m uuid primary key, d uuid, sell numeric, sh numeric, oid uuid, was numeric) on commit drop;
  truncate _sa;
  loop
    select c.d into v_dealer
      from _sc c
      join _sl g on g.m = c.m
     where not exists (select 1 from _sa a where a.m = c.m)
     group by c.d
     order by count(*) desc, sum(c.sell * g.q) asc
     limit 1;
    exit when v_dealer is null;
    insert into _sa
    select distinct on (c.m) c.m, c.d, c.sell, c.sh, c.oid, c.was from _sc c
     where c.d = v_dealer and not exists (select 1 from _sa a where a.m = c.m)
     order by c.m;
    v_dealer := null;
  end loop;

  return query select a.m, a.d, a.sell, a.sh, g.q, a.oid, a.was from _sa a join _sl g on g.m = a.m;
end;
$$;
revoke all on function grocery_split(text, double precision, double precision, jsonb) from public, anon, authenticated;
grant execute on function grocery_split(text, double precision, double precision, jsonb) to service_role;

create or replace function create_grocery_order(
  p_customer    uuid,
  p_address     uuid,
  p_slot_start  timestamptz,
  p_slot_end    timestamptz,
  p_payment     payment_mode,
  p_items       jsonb,      -- [{master_product_id, qty, notes}]
  p_otp_hash    text,
  p_otp         text
) returns table (order_id uuid, display_id text, est_amount numeric, dealer_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pincode   text;
  v_lat       double precision;
  v_lng       double precision;
  v_group     uuid := gen_random_uuid();
  v_slot_id   uuid;
  v_item      jsonb;
  v_master    master_products%rowtype;
  v_qty       numeric;
  v_seen      uuid[] := '{}';
  v_fee       record;
  v_items     numeric := 0;
  v_delivery  numeric := 0;
  v_order_id  uuid;
  v_display   text;
  v_sub       numeric;
  v_first     boolean := true;
  r           record;
begin
  if not vertical_is_active('grocery') then
    raise exception 'Grocery ordering is not open yet' using errcode = 'P0001';
  end if;
  select a.pincode, a.lat, a.lng into v_pincode, v_lat, v_lng from addresses a where a.id = p_address and a.user_id = p_customer;
  if v_pincode is null then
    raise exception 'address not found' using errcode = 'P0002';
  end if;
  if p_slot_start <= now() then
    raise exception 'slot is in the past' using errcode = 'P0001';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'no items' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p_items) > 40 then
    raise exception 'too many items' using errcode = 'P0001';
  end if;

  create temp table if not exists _gl (master uuid primary key, qty numeric, notes text, name text) on commit drop;
  truncate _gl;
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
    if v_qty is null or v_qty < v_master.min_qty or v_qty > (case when v_master.unit = 'kg' then 50 else 99 end) then
      raise exception 'bad quantity for %', v_master.name using errcode = 'P0001';
    end if;
    if abs(v_qty / v_master.qty_step - round(v_qty / v_master.qty_step)) > 0.001 then
      raise exception 'bad quantity for %', v_master.name using errcode = 'P0001';
    end if;
    insert into _gl values (v_master.id, v_qty, nullif(v_item->>'notes', ''), v_master.name);
  end loop;

  -- Which shop supplies each line, at today's (offer) prices.
  create temp table if not exists _gb (master uuid primary key, dealer uuid, selling numeric, shop numeric, offer_id uuid, was_price numeric) on commit drop;
  truncate _gb;
  -- The delivery day, for grocery_split: shops closed that day are left out.
  perform set_config('app.grocery_day', ((p_slot_start at time zone 'Asia/Kolkata')::date)::text, true);
  insert into _gb select s.master, s.dealer, s.selling, s.shop, s.offer_id, s.was_price from grocery_split(v_pincode, v_lat, v_lng, p_items) s;

  select g.name into v_display from _gl g where not exists (select 1 from _gb b where b.master = g.master) limit 1;
  if v_display is not null then
    raise exception '% is not available right now', v_display using errcode = 'FC409';
  end if;

  select sum(round(b.selling * g.qty)) into v_items from _gb b join _gl g on g.master = b.master;

  select * into v_fee from delivery_charge('grocery', v_pincode, v_items, is_first_order(p_customer));
  if v_fee.below_min then
    raise exception 'Minimum order is ₹%', v_fee.min_order::int using errcode = 'P0001';
  end if;
  v_delivery := v_fee.charge;

  insert into delivery_slots (zone_id, starts_at, ends_at)
  values (null, p_slot_start, p_slot_end)
  on conflict (zone_id, starts_at) do update set ends_at = excluded.ends_at
  returning id into v_slot_id;

  -- One order per shop. The delivery fee rides on the first (largest) one.
  for r in
    select b.dealer, sum(round(b.selling * g.qty)) as sub, count(*) as n
      from _gb b join _gl g on g.master = b.master
     group by b.dealer order by n desc, sub desc
  loop
    v_sub := r.sub + case when v_first then v_delivery else 0 end;
    v_display := 'GR-' || to_char(now() at time zone 'Asia/Kolkata', 'MMDD') || '-' || lpad(nextval('order_daily_seq')::text, 4, '0');
    insert into orders (display_id, customer_id, dealer_id, address_id, slot_id, status, payment_mode, payment_status, est_amount, otp_hash, vertical_type, group_id,
                        delivery_fee, fee_free_above, fee_rule_id, fee_reason)
    values (v_display, p_customer, r.dealer, p_address, v_slot_id, 'PLACED', p_payment, 'pending', v_sub, p_otp_hash, 'grocery', v_group,
            case when v_first then v_delivery else 0 end, v_fee.free_above, v_fee.rule_id, case when v_first then v_fee.reason else 'group' end)
    returning id into v_order_id;

    insert into order_items (order_id, master_product_id, requested_kg, cut, unit_price_per_kg, shop_unit_price, notes, shop_offer_id, was_price)
    select v_order_id, b.master, g.qty, 'standard', b.selling, b.shop, g.notes, b.offer_id, b.was_price
      from _gb b join _gl g on g.master = b.master where b.dealer = r.dealer;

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
revoke all on function create_grocery_order(uuid, uuid, timestamptz, timestamptz, payment_mode, jsonb, text, text) from public, anon, authenticated;
grant execute on function create_grocery_order(uuid, uuid, timestamptz, timestamptz, payment_mode, jsonb, text, text) to service_role;
