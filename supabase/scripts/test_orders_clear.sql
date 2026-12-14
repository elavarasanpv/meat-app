-- A fresh start for testing: removes EVERY order (meat, grocery and bakery) and
-- everything that hangs off an order, every custom cake request, and the bakery
-- test data; switches bakery off again.
-- Cannot be undone. Run it whole in the Supabase SQL editor. All or nothing (one transaction).
--
-- Removed: orders and their items, status history, OTPs, photos (the rows; the files stay
-- in storage), ratings, payments, shop and rider assignments, rider calls, delivery trips,
-- support tickets about orders, wallet credits given for orders or tickets, coupons earned
-- from orders, rider cash handed in, custom cake requests, the bakery test products, offers
-- and delivery windows.
-- Rider "cash in hand" goes back to 0 (it was the cash of the removed orders).
-- Kept: customers and their addresses, shops, riders, products and prices, offers set up
-- for meat and grocery, delivery windows for meat and grocery, settings, admin history.

begin;

-- Custom cake requests let go of their orders, and orders of their requests, so both can go.
do $$ begin
  if to_regclass('public.cake_requests') is not null then
    execute 'update cake_requests set order_id = null where order_id is not null';
    execute 'update orders set cake_request_id = null where cake_request_id is not null';
  end if;
end $$;

-- What points at an order without going with it.
delete from wallet_entries where order_id is not null or ticket_id is not null;
delete from tickets where order_id is not null or order_item_id is not null;   -- their messages go with them
delete from payments;
delete from trip_stops;
update labels set order_id = null, linked_at = null where order_id is not null;

-- The orders. Items, status history, OTPs, photos, ratings, assignments, rider calls,
-- delivery attempts, shop issues, offer uses and coupons earned from them go with them.
delete from orders;

-- Delivery trips and the rider side of the money.
delete from trips;                                         -- rider location points stay, without a trip
delete from delivery_batches;
delete from cash_submissions;
update delivery_partners set cash_balance = 0 where cash_balance <> 0;

-- Custom cake requests (their history goes with them); the test shop stops taking custom cakes.
do $$ begin
  if to_regclass('public.cake_requests') is not null then
    execute 'delete from cake_requests';
    execute $q$update dealers set custom_cakes = false where store_type = 'bakery' and shop_name ilike 'test%'$q$;
  end if;
end $$;

-- Bakery test data (as bakery_test_clear.sql): offers, then products (combos first).
delete from shop_offers where id::text like '7e570ff0%';
delete from master_products where id::text like '7e570000%' and is_combo;
delete from master_products where id::text like '7e570000%';   -- prices, tiles and timing rows go with them
delete from master_products where is_combo and owner_dealer_id in (select id from dealers where store_type = 'bakery' and shop_name ilike 'test%');
delete from master_products where vertical_type = 'bakery' and scope = 'store' and owner_dealer_id in (select id from dealers where store_type = 'bakery' and shop_name ilike 'test%');

-- The bakery test delivery windows (the ones closed for meat and grocery).
delete from slot_windows where vertical_type = 'bakery' and meat_limit = 0 and grocery_limit = 0;

-- The test bakery: off and closed (bakery_test_data.sql opens it again).
update dealers set is_active = false, is_open = false where store_type = 'bakery' and shop_name ilike 'test%';

-- Bakery off again, everywhere.
update zone_pincodes set bakery_on = false where bakery_on;
update verticals set is_active = false where type = 'bakery';

select (select count(*) from orders) as orders_left,
       (select count(*) from delivery_batches) as trips_left,
       (select count(*) from tickets where order_id is not null or order_item_id is not null) as order_tickets_left,
       (select count(*) from master_products where id::text like '7e570000%') as bakery_test_products_left,
       (select is_active from verticals where type = 'bakery') as bakery_on;

commit;
