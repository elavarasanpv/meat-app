-- Grocery opens area by area.
--
-- Until now one switch (verticals.is_active for 'grocery') opened grocery for
-- every customer. Each delivery pincode now has its own switch as well: a
-- customer sees and orders grocery only when the main switch is on AND the
-- pincode of their delivery address is switched on.
--
-- 1. zone_pincodes.grocery_on: on by default, so nothing changes for the
--    pincodes served today until the admin switches one off.
-- 2. grocery_area_on(pincode): what the customer app asks. A pincode that is
--    not on the list follows the main switch.
-- 3. dealer_serves(): a grocery shop does not serve a pincode where grocery is
--    switched off. Every grocery lookup (catalogue, offers, open days, shop
--    state, basket split, the order itself) finds its shops through this, so
--    they all come back empty there and an order is refused with the usual
--    "not available right now". Meat shops are not touched.
--
-- Undo:
--   re-run the dealer_serves block of 0040, then
--   drop function if exists grocery_area_on(text);
--   alter table zone_pincodes drop column if exists grocery_on;

alter table zone_pincodes add column if not exists grocery_on boolean not null default true;
comment on column zone_pincodes.grocery_on is 'Grocery is open to customers whose delivery address is in this pincode (the main grocery switch must be on too).';

create or replace function grocery_area_on(p_pincode text default null) returns boolean
language sql stable security definer set search_path = public as $$
  select vertical_is_active('grocery')
     and not exists (select 1 from zone_pincodes zp where zp.pincode = p_pincode and not zp.grocery_on)
$$;
revoke all on function grocery_area_on(text) from public, anon;
grant execute on function grocery_area_on(text) to authenticated, service_role;

-- Same rule as 0040 (pincode on the shop's list, or the shop's pin within
-- shop_region_km() of the address pin), plus the area switch for grocery shops.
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
            where d.id = p_dealer and d.store_type = 'grocery' and not zp.grocery_on
         )
$$;
revoke all on function dealer_serves(uuid, text, double precision, double precision) from public, anon, authenticated;
grant execute on function dealer_serves(uuid, text, double precision, double precision) to service_role;
