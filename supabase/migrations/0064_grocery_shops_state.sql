-- Grocery shops for an address: how many serve it and how many are open now.
--
-- grocery_catalog() is empty both when no grocery shop serves the address and
-- when every shop that does is closed. The customer app needs to tell the two
-- apart: closed shows the "Sorry, we are closed" sign, with the time the shop
-- said it opens again (closed_until) when there is one.

create or replace function grocery_shops_state(p_pincode text, p_lat double precision default null, p_lng double precision default null)
returns table (shops bigint, open bigint, opens_at timestamptz)
language sql stable security definer set search_path = public as $$
  select count(*),
         count(*) filter (where d.is_open and (d.closed_until is null or d.closed_until <= now())),
         min(d.closed_until) filter (where d.is_open and d.closed_until > now())
    from dealers d
   where d.is_active and d.store_type = 'grocery'
     and vertical_is_active('grocery')
     and dealer_serves(d.id, p_pincode, p_lat, p_lng)
$$;
revoke all on function grocery_shops_state(text, double precision, double precision) from public, anon;
grant execute on function grocery_shops_state(text, double precision, double precision) to authenticated, service_role;
