-- Bakery test data: makes ONE dedicated test bakery shop, fills it, and
-- switches bakery on, so the bakery section can be tried in the customer app.
-- Nothing to prepare: run it whole in the Supabase SQL editor.
--
-- What it adds (bakery_test_clear.sql removes it again):
--   * The shop "Test Bakery", type Bakery, with the sample login number
--     90000 00099. It delivers to every pincode you serve and sits at the
--     centre of the first one. (If you already made a Bakery shop whose name
--     starts with "Test" in admin, that shop is used instead, as it is.)
--   * 25 products for that shop, already approved: cakes with sizes, choices,
--     egg or eggless and a cake message; puffs with a bulk price; bread; party
--     items; chips and milk shakes with sizes; a sandwich; a birthday combo.
--   * Their tiles: occasions, flavours, Best sellers, Hot this season.
--   * Two offers (10% off milk bread, buy 5 veg puffs get 1 free).
--   * One-hour bakery delivery windows from 9 AM to 9 PM.
--   * Bakery switched on, and on for the pincodes the test shop delivers to.
--   * The test shop set open, 6 AM to 10 PM.
--
-- To log in as the shop later (shop app, next phase): in Supabase >
-- Authentication > Sign In / Providers > Phone > "Test phone numbers and OTPs"
-- add 919000000099=123456. Not needed for trying the customer app.
--
-- The delivery windows are written so that the API that is live today (which
-- does not know bakery yet) never offers them to meat or grocery customers:
-- they are closed for meat and grocery (limit 0), and none has the same hours
-- as a meat and grocery window. Until the new API is deployed, do not add
-- bakery windows from admin > Slots; use only the ones made here.
--
-- Safe to run twice. All or nothing (one transaction).

begin;

-- ───────────────────────── the test shop ─────────────────────────
create temp table _bk (shop uuid) on commit drop;
insert into _bk
select d.id from dealers d
 where d.store_type = 'bakery' and d.shop_name ilike 'test%'
 order by d.created_at desc
 limit 1;

do $$
declare
  v_user  uuid := '7e57d000-0000-0000-0000-000000000001';
  v_shop  uuid := '7e57d000-0000-0000-0000-000000000002';
  v_phone text := '919000000099';
begin
  if exists (select 1 from _bk) then return; end if;   -- a test bakery shop is already there

  if not exists (select 1 from zone_pincodes) then
    raise exception 'No delivery pincodes are set up yet, so the test shop has nowhere to deliver.';
  end if;
  if exists (select 1 from profiles where phone = v_phone and id <> v_user) then
    raise exception 'The sample number 90000 00099 already belongs to another account. Tell Claude, and the script will use a different number.';
  end if;

  -- The login, the same shape the app makes on a phone sign-up (empty texts, never missing ones).
  if not exists (select 1 from auth.users where id = v_user) then
    insert into auth.users (instance_id, id, aud, role, phone, phone_confirmed_at, encrypted_password,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                            confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', v_user, 'authenticated', 'authenticated', v_phone, now(), '',
            '{"provider":"phone","providers":["phone"]}', '{}', now(), now(), '', '', '', '');
    insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
    values (v_user::text, v_user, jsonb_build_object('sub', v_user::text, 'phone', v_phone, 'phone_verified', true, 'email_verified', false), 'phone', now(), now());
  end if;
  insert into profiles (id, phone, role) values (v_user, v_phone, 'dealer') on conflict (id) do nothing;
  update profiles set role = 'dealer', full_name = 'Test Bakery' where id = v_user;

  insert into dealers (id, profile_id, shop_name, store_type, zone_id, lat, lng, is_open, is_active)
  select v_shop, v_user, 'Test Bakery', 'bakery', z.zone_id, z.lat, z.lng, true, true
    from (select zone_id, lat, lng from zone_pincodes order by (lat is null), pincode limit 1) z
  on conflict (id) do nothing;
  insert into dealer_pincodes (dealer_id, pincode)
  select v_shop, pincode from zone_pincodes
  on conflict do nothing;

  insert into _bk values (v_shop);
end $$;

do $$
begin
  if not exists (select 1 from dealer_pincodes p join _bk on p.dealer_id = _bk.shop) then
    raise exception 'The test bakery shop has no delivery pincodes yet. Tick at least one in admin > Shops, then run this again.';
  end if;
end $$;

-- The shop: open all day while testing, and placed at its first pincode if it has no location yet.
update dealers d
   set is_open = true, is_active = true, closed_until = null,
       open_windows = '[["06:00", "22:00"]]'::jsonb,
       lat = coalesce(d.lat, z.lat), lng = coalesce(d.lng, z.lng)
  from _bk
  left join lateral (
        select zp.lat, zp.lng from dealer_pincodes p join zone_pincodes zp on zp.pincode = p.pincode
         where p.dealer_id = _bk.shop and zp.lat is not null order by p.pincode limit 1) z on true
 where d.id = _bk.shop;

-- ───────────────────────── products ─────────────────────────
create temp table _p (n int, cat text, name text, name_ta text, pack text, kg numeric, grp int, opt jsonb, food text, combo boolean, descr text, price numeric, eggless numeric, bulk numeric) on commit drop;
insert into _p values
 -- cakes: sizes, a choice, egg or eggless, a message
 ( 1, 'Cakes', 'Black Forest Cake', 'பிளாக் ஃபாரஸ்ட் கேக்', '500 g', 0.5, 1, '{"groups":[{"name":"Shape","name_ta":"வடிவம்","choices":[{"name":"Round","name_ta":"வட்டம்"},{"name":"Heart","name_ta":"இதயம்"}]}],"egg":"both","message_max":30}', null, false, 'Chocolate sponge, fresh cream and cherries. Made after you order.', 350, 30, null),
 ( 2, 'Cakes', 'Black Forest Cake', 'பிளாக் ஃபாரஸ்ட் கேக்', '1 kg',  1,   1, '{"groups":[{"name":"Shape","name_ta":"வடிவம்","choices":[{"name":"Round","name_ta":"வட்டம்"},{"name":"Heart","name_ta":"இதயம்"}]}],"egg":"both","message_max":30}', null, false, 'Chocolate sponge, fresh cream and cherries. Made after you order.', 650, 50, null),
 ( 3, 'Cakes', 'Black Forest Cake', 'பிளாக் ஃபாரஸ்ட் கேக்', '3 kg',  3,   1, '{"groups":[{"name":"Shape","name_ta":"வடிவம்","choices":[{"name":"Round","name_ta":"வட்டம்"},{"name":"Heart","name_ta":"இதயம்"}]}],"egg":"both","message_max":30}', null, false, 'Chocolate sponge, fresh cream and cherries. Made after you order.', 1800, 150, null),
 ( 4, 'Cakes', 'Black Forest Cake', 'பிளாக் ஃபாரஸ்ட் கேக்', '6 kg',  6,   1, '{"groups":[{"name":"Shape","name_ta":"வடிவம்","choices":[{"name":"Round","name_ta":"வட்டம்"},{"name":"Heart","name_ta":"இதயம்"}]}],"egg":"both","message_max":30}', null, false, 'Chocolate sponge, fresh cream and cherries. Made after you order.', 3400, null, null),
 ( 5, 'Cakes', 'Chocolate Truffle Cake', 'சாக்லேட் ட்ரஃபிள் கேக்', '500 g', 0.5, 2, '{"egg":"eggless","message_max":30}', 'veg', false, 'Rich eggless chocolate cake.', 420, null, null),
 ( 6, 'Cakes', 'Chocolate Truffle Cake', 'சாக்லேட் ட்ரஃபிள் கேக்', '1 kg',  1,   2, '{"egg":"eggless","message_max":30}', 'veg', false, 'Rich eggless chocolate cake.', 780, null, null),
 ( 7, 'Cakes', 'Red Velvet Cake', 'ரெட் வெல்வெட் கேக்', '1 kg', 1, null, '{"egg":"both","message_max":30}', null, false, 'Red sponge with cream cheese frosting.', 850, 60, null),
 ( 8, 'Cakes', 'Butterscotch Cake', 'பட்டர்ஸ்காட்ச் கேக்', '1 kg', 1, null, '{"egg":"egg","message_max":30}', 'nonveg', false, null, 600, null, null),
 -- ready items
 (10, 'Piece cakes and pastries', 'Chocolate pastry', 'சாக்லேட் பேஸ்ட்ரி', null, null, null, null, 'nonveg', false, null, 45, null, null),
 (11, 'Piece cakes and pastries', 'Plum cake slice', 'பிளம் கேக் துண்டு', null, null, null, null, 'nonveg', false, null, 35, null, null),
 (12, 'Hot snacks', 'Veg puff', 'வெஜ் பஃப்', null, null, null, null, 'veg', false, 'Sold hot in the evening.', 15, null, 12),
 (13, 'Hot snacks', 'Egg puff', 'முட்டை பஃப்', null, null, null, null, 'nonveg', false, null, 20, null, 17),
 (14, 'Hot snacks', 'Samosa', 'சமோசா', null, null, null, null, 'veg', false, null, 12, null, 10),
 (15, 'Breads and buns', 'Milk bread', 'மில்க் பிரெட்', '400 g', 0.4, null, null, 'veg', false, null, 45, null, null),
 (16, 'Breads and buns', 'Sweet bun', 'இனிப்பு பன்', 'Pack of 4', null, null, null, 'veg', false, null, 30, null, null),
 (17, 'Party items', 'Birthday candles', 'பிறந்தநாள் மெழுகுவர்த்தி', 'Pack of 12', null, null, null, null, false, null, 30, null, null),
 (18, 'Party items', 'Party caps', 'பார்ட்டி தொப்பி', 'Pack of 10', null, null, null, null, false, null, 60, null, null),
 (19, 'Party items', 'Balloons', 'பலூன்', 'Pack of 20', null, null, null, null, false, null, 50, null, null),
 (20, 'Chips and packed snacks', 'Banana chips', 'வாழைக்காய் சிப்ஸ்', '200 g', 0.2, 3, null, 'veg', false, null, 60, null, null),
 (21, 'Chips and packed snacks', 'Banana chips', 'வாழைக்காய் சிப்ஸ்', '1 kg',  1,   3, null, 'veg', false, null, 280, null, null),
 (22, 'Fresh juices and milk shakes', 'Mango milk shake', 'மாம்பழ மில்க் ஷேக்', '250 ml', null, 4, '{"groups":[{"name":"Sugar","name_ta":"சர்க்கரை","choices":[{"name":"Normal","name_ta":"சாதாரணம்"},{"name":"Less","name_ta":"குறைவு"},{"name":"No sugar","name_ta":"இல்லை"}]}]}', 'veg', false, null, 50, null, null),
 (23, 'Fresh juices and milk shakes', 'Mango milk shake', 'மாம்பழ மில்க் ஷேக்', '500 ml', null, 4, '{"groups":[{"name":"Sugar","name_ta":"சர்க்கரை","choices":[{"name":"Normal","name_ta":"சாதாரணம்"},{"name":"Less","name_ta":"குறைவு"},{"name":"No sugar","name_ta":"இல்லை"}]}]}', 'veg', false, null, 90, null, null),
 (24, 'Sandwiches and fresh food', 'Grilled sandwich', 'கிரில்டு சாண்ட்விச்', null, null, null, '{"groups":[{"name":"Bread","name_ta":"பிரெட்","choices":[{"name":"White","name_ta":"வெள்ளை"},{"name":"Brown","name_ta":"பிரவுன்"}]},{"name":"Filling","name_ta":"உள்ளடக்கம்","choices":[{"name":"Paneer","name_ta":"பனீர்"},{"name":"Veg","name_ta":"காய்கறி"}]}]}', 'veg', false, null, 70, null, null),
 (25, 'Biscuits and cookies', 'Butter biscuits', 'பட்டர் பிஸ்கட்', '250 g', 0.25, null, null, 'veg', false, null, 80, null, null),
 -- combo: 1 kg Black Forest + 6 veg puffs + candles + caps
 (30, 'Party items', 'Birthday combo', 'பிறந்தநாள் காம்போ', null, null, null, '{"groups":[{"name":"Shape","name_ta":"வடிவம்","choices":[{"name":"Round","name_ta":"வட்டம்"},{"name":"Heart","name_ta":"இதயம்"}]}],"egg":"both","message_max":30}', null, true, '1 kg Black Forest cake, 6 veg puffs, candles and party caps.', 780, 50, null);

-- Test ids all start with 7e570000 so the clear script finds exactly these.
insert into master_products (id, vertical_type, category_id, name, name_ta, pack_size, unit, weight_kg, variant_group, options, food_type, is_combo, description, status, scope, owner_dealer_id)
select ('7e570000-0000-0000-0000-' || lpad(p.n::text, 12, '0'))::uuid, 'bakery', c.id, p.name, p.name_ta, p.pack, 'piece', p.kg,
       case when p.grp is not null then ('7e57b000-0000-0000-0000-' || lpad(p.grp::text, 12, '0'))::uuid end,
       p.opt, p.food, p.combo, p.descr, 'approved', 'store', _bk.shop
  from _p p
  join catalog_categories c on c.vertical_type = 'bakery' and c.parent_id is null and c.name = p.cat
  cross join _bk
on conflict (id) do nothing;

insert into store_products (dealer_id, master_product_id, shop_price, selling_price, price_mode, eggless_extra, bulk_shop_price, bulk_selling_price)
select _bk.shop, m.id, p.price, p.price, 'same', p.eggless, p.bulk, p.bulk
  from _p p
  join master_products m on m.id = ('7e570000-0000-0000-0000-' || lpad(p.n::text, 12, '0'))::uuid
  cross join _bk
on conflict (dealer_id, master_product_id) do nothing;

insert into combo_items (combo_id, part_id, qty)
select ('7e570000-0000-0000-0000-' || lpad('30', 12, '0'))::uuid, m.id, v.qty
  from (values (2, 1), (12, 6), (17, 1), (18, 1)) v(n, qty)
  join master_products m on m.id = ('7e570000-0000-0000-0000-' || lpad(v.n::text, 12, '0'))::uuid
 where exists (select 1 from master_products where id = ('7e570000-0000-0000-0000-' || lpad('30', 12, '0'))::uuid)
on conflict do nothing;

-- ───────────────────────── tiles ─────────────────────────
insert into master_product_tags (master_product_id, tag_id)
select m.id, t.id
  from (values
    (1,'occasion','Birthday'), (2,'occasion','Birthday'), (3,'occasion','Birthday'), (4,'occasion','Birthday'),
    (5,'occasion','Birthday'), (6,'occasion','Birthday'), (7,'occasion','Birthday'), (30,'occasion','Birthday'),
    (17,'occasion','Birthday'), (18,'occasion','Birthday'), (19,'occasion','Birthday'),
    (5,'occasion','Anniversary'), (6,'occasion','Anniversary'), (7,'occasion','Anniversary'),
    (11,'occasion','Christmas'), (19,'occasion','New Year'),
    (1,'taste','Black Forest'), (2,'taste','Black Forest'), (3,'taste','Black Forest'), (4,'taste','Black Forest'),
    (5,'taste','Chocolate'), (6,'taste','Chocolate'), (7,'taste','Red Velvet'), (8,'taste','Butterscotch'),
    (2,'shelf','Best sellers'), (7,'shelf','Best sellers'), (12,'shelf','Best sellers'), (15,'shelf','Best sellers'), (18,'shelf','Best sellers'),
    (5,'shelf','Hot this season'), (11,'shelf','Hot this season'), (22,'shelf','Hot this season'), (24,'shelf','Hot this season')
  ) v(n, kind, tag)
  join master_products m on m.id = ('7e570000-0000-0000-0000-' || lpad(v.n::text, 12, '0'))::uuid
  join catalog_tags t on t.vertical_type = 'bakery' and t.kind = v.kind and t.name = v.tag
on conflict do nothing;

-- ───────────────────────── offers ─────────────────────────
insert into shop_offers (id, dealer_id, kind, master_product_id, pct, starts_at, ends_at, status)
select '7e570ff0-0000-0000-0000-000000000001', _bk.shop, 'price', m.id, 10, now() - interval '1 hour', now() + interval '30 day', 'approved'
  from _bk join master_products m on m.id = ('7e570000-0000-0000-0000-' || lpad('15', 12, '0'))::uuid
on conflict (id) do nothing;
insert into shop_offers (id, dealer_id, kind, master_product_id, buy_qty, free_qty, starts_at, ends_at, status)
select '7e570ff0-0000-0000-0000-000000000002', _bk.shop, 'bogo', m.id, 5, 1, now() - interval '1 hour', now() + interval '30 day', 'approved'
  from _bk join master_products m on m.id = ('7e570000-0000-0000-0000-' || lpad('12', 12, '0'))::uuid
on conflict (id) do nothing;

-- ───────────────────────── delivery windows ─────────────────────────
-- One hour each, 9 AM to 9 PM. Closed for meat and grocery (limit 0) and never
-- the same hours as one of their windows, so today's live API cannot offer
-- them to meat or grocery customers. Reminder minutes copied from the meat and
-- grocery window that starts at the same hour, so nothing changes for it.
insert into slot_windows (start_hour, end_hour, is_active, vertical_type, meat_limit, grocery_limit, remind_min, release_min)
select h, h + 1, true, 'bakery', 0, 0, coalesce(s.remind_min, 45), coalesce(s.release_min, 30)
  from generate_series(9, 20) h
  left join lateral (
        select w.remind_min, w.release_min from slot_windows w
         where w.vertical_type is null and w.start_hour = h order by w.is_active desc limit 1) s on true
 where not exists (select 1 from slot_windows w where w.vertical_type is null and w.start_hour = h and w.end_hour = h + 1)
   and not exists (select 1 from slot_windows w where w.vertical_type = 'bakery');

-- ───────────────────────── switch on ─────────────────────────
update verticals set is_active = true where type = 'bakery';
update zone_pincodes z set bakery_on = true
 where z.pincode in (select p.pincode from dealer_pincodes p join _bk on p.dealer_id = _bk.shop);
-- Custom cakes on for the test shop (only there once 0076 has been run). The advance goes to its UPI ID:
-- a made-up one unless the shop already has its own.
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'dealers' and column_name = 'custom_cakes') then
    execute $q$update dealers set custom_cakes = true,
                       upi_id = coalesce(upi_id, 'thanjoztest@testupi'),
                       upi_name = coalesce(upi_name, 'Test Bakery')
                 where id in (select shop from _bk)$q$;
  end if;
end $$;

-- What you now have
select d.shop_name as test_shop,
       (select string_agg(p.pincode, ', ' order by p.pincode) from dealer_pincodes p where p.dealer_id = d.id) as bakery_on_in,
       (select count(*) from store_products s where s.dealer_id = d.id and s.master_product_id::text like '7e570000%') as products,
       (select count(*) from slot_windows where vertical_type = 'bakery') as delivery_windows
  from dealers d join _bk on d.id = _bk.shop;

commit;
