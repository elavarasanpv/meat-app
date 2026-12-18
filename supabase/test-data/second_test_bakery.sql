-- Test data, not a migration. Makes "Test Cake House" (login 9000000098) a copy
-- of Test Bakery (login 9000000099), so a bakery cart can hold items from two
-- shops and custom cake requests can move from one bakery to the next.
--
-- First, in the admin: Shops → Add shop
--   phone 9000000098, owner "Test Owner", shop "Test Cake House",
--   type Bakery, any pincode and location (this script copies Test Bakery's).
-- Then run this whole script in the Supabase SQL editor. Safe to run again.
--
-- What it does to Test Cake House:
--   • same location (a little to one side), opening hours and pincodes as Test Bakery;
--   • open now, takes custom cakes (test UPI testcakehouse@okaxis, 6 hours notice);
--   • sells everything Test Bakery sells, each ₹10 dearer;
--   • for every shared pincode: Test Bakery first, Test Cake House second.
-- Nothing of Test Bakery is changed.
--
-- To undo:
--   delete from shop_priority  where dealer_id = (select d.id from dealers d join profiles p on p.id = d.profile_id where p.phone = '919000000098');
--   delete from store_products where dealer_id = (select d.id from dealers d join profiles p on p.id = d.profile_id where p.phone = '919000000098');
--   update dealers set is_active = false where profile_id = (select id from profiles where phone = '919000000098');

do $$
declare
  v_one uuid;   -- Test Bakery
  v_two uuid;   -- Test Cake House
  v_n   int;
  v_login uuid;
begin
  select d.id into v_one from dealers d join profiles p on p.id = d.profile_id where p.phone = '919000000099' and d.store_type = 'bakery';
  if v_one is null then raise exception 'Test Bakery (9000000099) is not a bakery shop here'; end if;
  -- the login however its number was saved (919000000098, +919000000098, 9000000098), else the shop's name
  select d.id into v_two from dealers d join profiles p on p.id = d.profile_id
   where right(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g'), 10) = '9000000098' or lower(d.shop_name) = 'test cake house'
   order by d.created_at desc limit 1;
  -- No shop yet, but the number has a login (it signed in once): make that login the shop.
  if v_two is null then
    select p.id into v_login from profiles p where right(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g'), 10) = '9000000098' order by p.created_at desc limit 1;
    if v_login is null then
      raise exception 'The number 9000000098 has no login yet. Sign in once with it in the customer app (add 919000000098=123456 under Supabase, Authentication, Phone, Test phone numbers), then run this again.';
    end if;
    update profiles set role = 'dealer', full_name = coalesce(nullif(full_name, ''), 'Test Owner') where id = v_login;
    insert into dealers (profile_id, shop_name, store_type) values (v_login, 'Test Cake House', 'bakery') returning id into v_two;
  end if;
  if v_two = v_one then raise exception 'Both logins point at the same shop'; end if;

  update dealers t
     set store_type = 'bakery',
         shop_name = 'Test Cake House',
         lat = s.lat + 0.004,
         lng = s.lng + 0.004,
         open_windows = s.open_windows,
         weekly_off = null,
         closed_until = null,
         is_open = true,
         is_active = true,
         custom_cakes = true,
         upi_id = 'testcakehouse@okaxis',
         upi_name = 'Test Cake House',
         custom_notice_hours = 6,
         custom_reply_hours = 24,
         about = 'Test shop. Fresh cream cakes and custom cakes made to order.'
    from dealers s
   where t.id = v_two and s.id = v_one;

  -- the same pincodes, and only those
  delete from dealer_pincodes where dealer_id = v_two and pincode not in (select pincode from dealer_pincodes where dealer_id = v_one);
  insert into dealer_pincodes (dealer_id, pincode)
  select v_two, pincode from dealer_pincodes where dealer_id = v_one
  on conflict do nothing;

  -- everything Test Bakery sells, ₹10 dearer (a product already listed keeps its stock settings, takes the new price)
  insert into store_products (dealer_id, master_product_id, shop_price, selling_price, mrp, price_mode, selling_set_by, is_active, eggless_extra, bulk_shop_price, bulk_selling_price)
  select v_two, master_product_id, shop_price + 10, selling_price + 10, mrp, price_mode, selling_set_by, is_active, eggless_extra,
         bulk_shop_price + 10, bulk_selling_price + 10
    from store_products where dealer_id = v_one
  on conflict (dealer_id, master_product_id) do update
     set shop_price = excluded.shop_price, selling_price = excluded.selling_price, mrp = excluded.mrp, price_mode = excluded.price_mode,
         is_active = excluded.is_active, eggless_extra = excluded.eggless_extra,
         bulk_shop_price = excluded.bulk_shop_price, bulk_selling_price = excluded.bulk_selling_price,
         out_of_stock_until = null, updated_at = now();
  get diagnostics v_n = row_count;

  -- who comes first: Test Bakery, then Test Cake House
  insert into shop_priority (pincode, dealer_id, rank)
  select pincode, v_one, 1 from dealer_pincodes where dealer_id = v_one
  on conflict (pincode, dealer_id) do update set rank = 1;
  insert into shop_priority (pincode, dealer_id, rank)
  select pincode, v_two, 2 from dealer_pincodes where dealer_id = v_one
  on conflict (pincode, dealer_id) do update set rank = 2;

  raise notice 'Test Cake House is ready: % products listed', v_n;
end $$;

-- What it looks like now
select d.shop_name, p.phone, d.is_open, d.custom_cakes, d.upi_id,
       (select string_agg(pincode, ', ' order by pincode) from dealer_pincodes x where x.dealer_id = d.id) as pincodes,
       (select count(*) from store_products s where s.dealer_id = d.id and s.is_active) as products,
       (select string_agg(pincode || ' #' || rank, ', ' order by pincode) from shop_priority r where r.dealer_id = d.id) as priority
  from dealers d join profiles p on p.id = d.profile_id
 where right(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g'), 10) in ('9000000099', '9000000098') or lower(d.shop_name) = 'test cake house'
 order by p.phone desc;
