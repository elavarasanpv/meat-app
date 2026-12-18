-- Rider region, "bring bakery to my area".
--
-- 1. dealer_serves(): put back exactly as in 0072 (pincode on the shop's
--    list, or the shop within shop_region_km() of the address), for every
--    kind of shop. An earlier draft of this file made bakeries pincode-only;
--    a customer at the edge of a pincode would then lose the bakery next
--    door. Running this restores the rule if that draft was run.
--
-- 2. delivery_partners.pincodes: the pincodes a rider usually delivers in,
--    set by the admin. Used ONLY when the rider's phone has no location:
--    then the rider is offered the orders going to these pincodes instead of
--    "within 5 km of the shop". Empty = the server uses the pincodes of the
--    rider's own recent deliveries.
--
-- 3. area_requests: a customer in a pincode where the section is switched on
--    but no shop serves them yet taps "I want this in my area". One row per
--    customer, pincode and section; the admin sees the count per pincode.
--
-- 4. One order of the bakeries for everywhere, instead of one per pincode.
--    shop_priority keeps its shape; the general order is the rows with
--    pincode '*'. section_shops() reads those: the bakeries that serve an
--    address come out in that order, then the nearest first. Rows of the old
--    per-pincode order are no longer read.
--
-- To undo:
--   re-run the section_shops block of 0079;
--   alter table delivery_partners drop column if exists pincodes;
--   drop table if exists area_requests;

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

alter table delivery_partners add column if not exists pincodes text[] not null default '{}';
comment on column delivery_partners.pincodes is 'Pincodes the rider usually delivers in (admin). Used only when the rider has no location.';

create table if not exists area_requests (
  id uuid primary key default gen_random_uuid(),
  vertical text not null,
  pincode text not null,
  customer_id uuid not null references profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (vertical, pincode, customer_id)
);
comment on table area_requests is 'Customers asking for a section (bakery) in a pincode no shop serves yet.';
create index if not exists area_requests_pincode on area_requests (vertical, pincode);
alter table area_requests enable row level security;
grant all on area_requests to service_role;

-- ───────────────────────── the shops serving an address, in the general order ─────────────────────────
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
    left join shop_priority pr on pr.dealer_id = d.id and pr.pincode = '*'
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

