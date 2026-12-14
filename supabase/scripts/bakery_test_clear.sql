-- Removes everything bakery_test_data.sql added, every bakery order placed
-- while testing, every custom cake request made while testing, and switches
-- bakery off again.
-- Keeps: the test shop and its login (switched off and closed here, so it is
-- ready for the shop app phase; bakery_test_data.sql opens it again), the
-- bakery categories, tiles and timing rules, customers, and every meat and
-- grocery order.
-- Run it whole in the Supabase SQL editor. All or nothing (one transaction).

begin;

-- Bakery test orders and what hangs off them.
create temp table _o on commit drop as select id from orders where vertical_type = 'bakery';
delete from wallet_entries where order_id in (select id from _o);
delete from ticket_messages where ticket_id in (select id from tickets where order_id in (select id from _o));
delete from tickets where order_id in (select id from _o);
delete from payments where order_id in (select id from _o);
delete from trip_stops where order_id in (select id from _o);
update labels set order_id = null, linked_at = null where order_id in (select id from _o);
-- Custom cake requests (only there once 0076 has been run): let go of their orders first.
create temp table _c (id uuid) on commit drop;
do $$ begin
  if to_regclass('public.cake_requests') is not null then
    execute $q$insert into _c select id from cake_requests
               where order_id in (select id from _o)
                  or dealer_id in (select id from dealers where store_type = 'bakery' and shop_name ilike 'test%')$q$;
    execute $q$update cake_requests set order_id = null where id in (select id from _c)$q$;
  end if;
end $$;
delete from orders where id in (select id from _o);   -- items, status history, OTPs, assignments, ratings go with them
-- The requests themselves (their history goes with them), and the test shop stops taking custom cakes.
-- The design pictures and payment screenshots stay in private storage (order-proofs, folder "cake"); nobody can open them.
do $$ begin
  if to_regclass('public.cake_requests') is not null then
    execute $q$delete from cake_requests where id in (select id from _c)$q$;
    execute $q$update dealers set custom_cakes = false where store_type = 'bakery' and shop_name ilike 'test%'$q$;
  end if;
end $$;

-- Offers, then products (the combo first: its parts cannot go while it holds them).
delete from shop_offers where id::text like '7e570ff0%';
delete from master_products where id::text like '7e570000%' and is_combo;
delete from master_products where id::text like '7e570000%';   -- prices, tiles and timing rows go with them
-- Whatever was added from the shop app while testing (the test shop's own combos, then its own products).
delete from master_products where is_combo and owner_dealer_id in (select id from dealers where store_type = 'bakery' and shop_name ilike 'test%');
delete from master_products where vertical_type = 'bakery' and scope = 'store' and owner_dealer_id in (select id from dealers where store_type = 'bakery' and shop_name ilike 'test%');

-- The test delivery windows (the ones closed for meat and grocery).
delete from slot_windows where vertical_type = 'bakery' and meat_limit = 0 and grocery_limit = 0;

-- The test shop: off and closed (kept for the next phase).
update dealers set is_active = false, is_open = false where store_type = 'bakery' and shop_name ilike 'test%';

-- Bakery off again, everywhere.
update zone_pincodes set bakery_on = false where bakery_on;
update verticals set is_active = false where type = 'bakery';

select (select count(*) from orders where vertical_type = 'bakery') as bakery_orders_left,
       (select count(*) from master_products where id::text like '7e570000%') as test_products_left,
       (select count(*) from slot_windows where vertical_type = 'bakery') as bakery_windows_left,
       (select is_active from verticals where type = 'bakery') as bakery_on;

commit;
