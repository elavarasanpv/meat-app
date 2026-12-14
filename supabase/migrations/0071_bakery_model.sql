-- 0071: Bakery, part 1 of 3: the new section and where its facts are kept.
--
-- Bakery is a third section beside Meat and Grocery. It uses the grocery
-- tables (categories, products, shop listings, fee rules, shop offers) with
-- the section name 'bakery'. This file only adds: nothing that exists today
-- is changed or removed, and every new column is empty or has a fixed default
-- for the meat and grocery rows.
--
--   verticals            a 'bakery' row, switched OFF. order_prefix: the two
--                        letters order numbers start with (MT, GR, BK).
--   zone_pincodes        bakery_on: bakery opens pincode by pincode. Off by
--                        default, so nothing opens until the admin says so.
--   slot_windows         vertical_type: whose delivery window it is. Empty =
--                        the meat and grocery windows of today. order_limit:
--                        how many orders a section's own window takes.
--   master_products      variant_group: the sizes of one product (a cake in
--                        500 g, 1 kg; chips in 200 g, 500 g; juice in 250 ml,
--                        1 L). Each size stays its own product and listing,
--                        with its size in pack_size. weight_kg: its weight,
--                        when the size is a weight.
--                        options: choice groups (flavour, bread, ...), egg or
--                        eggless, message length.
--                        food_type: veg or non-veg. is_combo: made of parts.
--                        more_images: the second and third photo (the first
--                        stays in image_path), so a product has up to three.
--   catalog_categories   presets: the sizes and choice groups (flavours ...)
--                        the admin sets up for a category or sub-category, so
--                        the product form offers them. Changed in admin.
--   store_products       eggless_extra and the bulk prices, set by the shop.
--   catalog_tags, master_product_tags   picture tiles a product is ticked into:
--                        occasions (Birthday, Christmas ...), the flavours of a
--                        category (Cakes: Red Velvet, Chocolate ...) and home
--                        shelves (Hot this season).
--   combo_items          the parts of a combo.
--   catalog_timing       preparation time, last order time, notice, selling
--                        hours and bulk limits, for a category or one product.
--   order_items          choices made, egg choice, cake message, the eggless charge,
--                        and what a combo held when it was ordered.
--   orders               cancel_until ('accept' as today, or 'prepare' for
--                        large and bulk orders), when the customer agreed to
--                        that, and the preparation time of the order.
--   customer_door_refusals   a list (view) of customers who refused an order
--                        at the door, counted from the order history.
--
-- Rollback (only while no bakery shop, product or order exists):
--   drop view if exists customer_door_refusals;
--   alter table orders drop column cancel_until, drop column no_cancel_agreed_at, drop column prep_minutes;
--   alter table order_items drop column choices, drop column egg_choice, drop column cake_message, drop column egg_extra, drop column combo_parts;
--   drop table if exists catalog_timing, combo_items, master_product_tags, catalog_tags;
--   alter table store_products drop column eggless_extra, drop column bulk_shop_price, drop column bulk_selling_price;
--   alter table master_products drop column variant_group, drop column weight_kg, drop column options, drop column food_type, drop column is_combo, drop column more_images;
--   alter table catalog_categories drop column presets;
--   alter table slot_windows drop column vertical_type, drop column order_limit;
--   alter table zone_pincodes drop column bakery_on;
--   delete from verticals where type = 'bakery';
--   alter table verticals drop column order_prefix;
--   delete from supabase_migrations.schema_migrations where version = '0071';

-- ───────────────────────── the section ─────────────────────────
alter table verticals add column if not exists order_prefix text check (order_prefix ~ '^[A-Z]{2}$');
update verticals set order_prefix = 'MT' where type = 'meat' and order_prefix is null;
update verticals set order_prefix = 'GR' where type = 'grocery' and order_prefix is null;
insert into verticals (type, label, label_ta, sort, is_active, order_prefix)
values ('bakery', 'Bakery', 'பேக்கரி', 3, false, 'BK')
on conflict (type) do nothing;
comment on column verticals.order_prefix is 'The two letters an order number of this section starts with (MT-1204-0001).';

-- ───────────────────────── opens pincode by pincode ─────────────────────────
alter table zone_pincodes add column if not exists bakery_on boolean not null default false;
comment on column zone_pincodes.bakery_on is 'Bakery is open to customers whose delivery address is in this pincode (the main bakery switch must be on too).';

-- ───────────────────────── delivery windows per section ─────────────────────────
alter table slot_windows
  add column if not exists vertical_type text references verticals(type),
  add column if not exists order_limit   int check (order_limit >= 0);
comment on column slot_windows.vertical_type is 'Whose window this is. Empty = shared by meat and grocery (meat_limit, grocery_limit). A section name = that section only (order_limit).';
create index if not exists slot_windows_section on slot_windows (vertical_type, start_hour);

-- ───────────────────────── products: weights, choices, veg mark, combos ─────────────────────────
alter table master_products
  add column if not exists variant_group uuid,
  add column if not exists weight_kg     numeric(6,3) check (weight_kg > 0),
  add column if not exists options       jsonb check (options is null or jsonb_typeof(options) = 'object'),
  add column if not exists food_type     text check (food_type in ('veg', 'nonveg')),
  add column if not exists is_combo      boolean not null default false,
  add column if not exists more_images   text[] not null default '{}' check (cardinality(more_images) <= 2);
comment on column master_products.variant_group is 'The same id on every size of one product (500 g, 1 kg, 250 ml, 6 pcs ...), so the app shows them as one product page with a size picker. The size itself is in pack_size. Empty = a product on its own.';
comment on column master_products.weight_kg is 'Weight of this size in kg (0.5, 1, 1.5 ...) when the size is a weight; empty for ml, L and pieces. Notice and the large-order rule read it.';
comment on column master_products.options is 'Choices asked when ordering: {"groups":[{"name","name_ta","choices":[{"name","name_ta"}]}], "egg":"egg|eggless|both", "message_max":30}. The customer picks one choice in every group.';
comment on column master_products.food_type is 'veg or nonveg (egg counts as non-veg). Empty = no mark.';
comment on column master_products.more_images is 'The second and third photo of the product, in order. The first (main) photo is image_path. Same file naming as image_path.';
comment on column master_products.is_combo is 'One product made of other products (combo_items) at one price. Sold only once approved.';
create index if not exists master_products_variant_group on master_products (variant_group) where variant_group is not null;

-- What a category offers its products, set up by the admin: the sizes to tick
-- and the choice groups to use. A product keeps its own copy of what it uses
-- (pack_size on each size, options), so changing a preset later does not change
-- products already made.
alter table catalog_categories
  add column if not exists presets jsonb check (presets is null or jsonb_typeof(presets) = 'object');
comment on column catalog_categories.presets is 'Offered to products of this category in the admin product form: {"sizes":[{"qty":500,"unit":"g"}], "groups":[{"name","name_ta","choices":[{"name","name_ta"}]}]}. A sub-category without its own uses its parent''s.';

alter table store_products
  add column if not exists eggless_extra      numeric(10,2) check (eggless_extra >= 0),
  add column if not exists bulk_shop_price    numeric(10,2) check (bulk_shop_price > 0),
  add column if not exists bulk_selling_price numeric(10,2);
alter table store_products drop constraint if exists store_products_bulk_ck;
alter table store_products add constraint store_products_bulk_ck check (
  (bulk_shop_price is null and bulk_selling_price is null)
  or (bulk_shop_price is not null and bulk_selling_price is not null
      and bulk_selling_price >= bulk_shop_price and bulk_selling_price <= selling_price)
);
comment on column store_products.eggless_extra is 'Extra per unit when the customer picks eggless. Goes to the shop in full.';
comment on column store_products.bulk_selling_price is 'Customer price per unit from the bulk quantity up (catalog_timing.bulk_from_qty). bulk_shop_price is what the shop gets.';

-- ───────────────────────── occasions ─────────────────────────
create table if not exists catalog_tags (
  id            uuid primary key default gen_random_uuid(),
  vertical_type text not null references verticals(type),
  kind          text not null default 'occasion' check (kind in ('occasion', 'taste', 'shelf')),
  name          text not null,
  name_ta       text,
  image_path    text,
  sort          int not null default 0,
  is_active     boolean not null default true,   -- the admin switches seasonal ones on and off
  created_at    timestamptz not null default now()
);
-- A flavour tile belongs to one category (Mango can be a cake flavour and a juice flavour).
alter table catalog_tags add column if not exists category_id uuid references catalog_categories(id) on delete cascade;
drop index if exists catalog_tags_name_uq;   -- from an earlier copy of this file
create unique index if not exists catalog_tags_name_cat_uq
  on catalog_tags (vertical_type, kind, coalesce(category_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
create index if not exists catalog_tags_category on catalog_tags (category_id) where category_id is not null;
-- In case an earlier copy of this file was run, when only occasions existed.
alter table catalog_tags drop constraint if exists catalog_tags_kind_check;
alter table catalog_tags add constraint catalog_tags_kind_check check (kind in ('occasion', 'taste', 'shelf'));
comment on table catalog_tags is 'Picture tiles that narrow the product list: occasions (Birthday, Christmas ...), the flavours of a category (Red Velvet, Chocolate ...) and home shelves (Hot this season ...). Not categories: a product can be in several.';
comment on column catalog_tags.kind is 'occasion = the "by occasion" row; taste = a flavour of one category (category_id), shown as a full screen of picture tiles to choose from; shelf = a row of products on the bakery home.';
comment on column catalog_tags.category_id is 'For a flavour (kind taste): the category whose flavour it is. Every product of a category that has flavours must be given at least one (checked by the API).';

create table if not exists master_product_tags (
  master_product_id uuid not null references master_products(id) on delete cascade,
  tag_id            uuid not null references catalog_tags(id) on delete cascade,
  primary key (master_product_id, tag_id)
);
create index if not exists master_product_tags_tag on master_product_tags (tag_id);

-- ───────────────────────── combos ─────────────────────────
create table if not exists combo_items (
  combo_id uuid not null references master_products(id) on delete cascade,
  part_id  uuid not null references master_products(id) on delete restrict,
  qty      int not null default 1 check (qty between 1 and 100),
  primary key (combo_id, part_id),
  check (combo_id <> part_id)
);
create index if not exists combo_items_part on combo_items (part_id);
comment on table combo_items is 'What a combo product is made of. The combo has its own listing and price; it shows only while every part is in stock in that shop.';

-- ───────────────────────── timing, notice and bulk rules ─────────────────────────
-- One row for a category, and (only where it differs) one for a product. An
-- empty value on the product row means "same as its category"; an empty value
-- on the category row means "no such rule".
create table if not exists catalog_timing (
  id                uuid primary key default gen_random_uuid(),
  category_id       uuid unique references catalog_categories(id) on delete cascade,
  master_product_id uuid unique references master_products(id) on delete cascade,
  prep_minutes      int check (prep_minutes between 0 and 20160),          -- made to order: minutes needed before delivery
  same_day_until    time,                                                   -- orders after this are for tomorrow
  first_delivery    time,                                                   -- no delivery before this time of day
  weight_notice     jsonb check (weight_notice is null or jsonb_typeof(weight_notice) = 'array'),  -- [{"above_kg":2,"days":1},{"above_kg":5,"days":2}]
  qty_notice        jsonb check (qty_notice is null or jsonb_typeof(qty_notice) = 'array'),        -- [{"from_qty":25,"days":1}]
  advance_days      int check (advance_days between 0 and 90),              -- how far ahead it can be ordered
  bulk_advance_days int check (bulk_advance_days between 0 and 90),         -- the same for large and bulk orders
  sell_from         time,                                                   -- selling hours (hot snacks: 16:00 to 20:00)
  sell_until        time,
  large_above_kg    numeric(6,3) check (large_above_kg > 0),                -- above this a cake is a large order
  max_kg            numeric(6,3) check (max_kg > 0),                        -- above this it is a party order, not sold in the app
  bulk_from_qty     int check (bulk_from_qty >= 2),                         -- from this many pieces it is a bulk order
  max_qty           int check (max_qty >= 1),                               -- most pieces in one order
  updated_at        timestamptz not null default now(),
  updated_by        uuid references profiles(id),
  check ((category_id is null) <> (master_product_id is null)),
  check (sell_from is null or sell_until is null or sell_until > sell_from)
);
comment on table catalog_timing is 'Preparation time, last same-day order time, notice by weight and quantity, selling hours and bulk limits. One row per category; a product row overrides its category value by value.';
drop trigger if exists catalog_timing_updated_at on catalog_timing;
create trigger catalog_timing_updated_at before update on catalog_timing for each row execute function set_updated_at();

-- ───────────────────────── what the customer chose, on the order ─────────────────────────
alter table order_items drop column if exists flavour;   -- from an earlier copy of this file; replaced by choices
alter table order_items
  add column if not exists choices      jsonb check (choices is null or jsonb_typeof(choices) = 'array'),
  add column if not exists egg_choice   text check (egg_choice in ('egg', 'eggless')),
  add column if not exists cake_message text check (char_length(cake_message) <= 30),
  add column if not exists egg_extra    numeric(10,2),
  add column if not exists combo_parts  jsonb;
comment on column order_items.choices is 'What the customer picked in each choice group, as it read when ordered: [{"name","name_ta","choice","choice_ta"}].';
comment on column order_items.cake_message is 'The words to write on the cake, Tamil or English, 30 characters at most.';
comment on column order_items.egg_extra is 'Eggless charge per unit; already inside unit_price_per_kg and shop_unit_price.';
comment on column order_items.combo_parts is 'What the combo held when it was ordered: [{"master_product_id","name","name_ta","pack_size","qty"}].';

alter table orders
  add column if not exists cancel_until        text not null default 'accept' check (cancel_until in ('accept', 'prepare')),
  add column if not exists no_cancel_agreed_at timestamptz,
  add column if not exists prep_minutes        int;
comment on column orders.cancel_until is 'accept: the customer can cancel until the shop accepts (every order until now). prepare: large and bulk orders, free until the shop starts preparing.';
comment on column orders.no_cancel_agreed_at is 'When the customer agreed at checkout that a large or bulk order cannot be cancelled once the shop starts preparing.';
comment on column orders.prep_minutes is 'Preparation time of the slowest item, saved when the order was placed.';

-- ───────────────────────── refused at the door ─────────────────────────
-- Payment is at the door, so a customer who refuses an order costs the shop.
-- Counted from the order history; nothing in the delivery flow changes.
create or replace view customer_door_refusals with (security_invoker = true) as
  select o.customer_id, count(*)::int as refusals, max(h.created_at) as last_refused_at
    from order_status_history h
    join orders o on o.id = h.order_id
   where h.to_status = 'DELIVERY_FAILED' and h.note = 'refused'
   group by o.customer_id;
revoke all on customer_door_refusals from public, anon, authenticated;
grant select on customer_door_refusals to service_role;

-- ───────────────────────── who can read the new tables ─────────────────────────
-- Same as the grocery tables: the apps only read, and only once the section is
-- switched on (the admin always); every write goes through the API.
alter table catalog_tags        enable row level security;
alter table master_product_tags enable row level security;
alter table combo_items         enable row level security;
alter table catalog_timing      enable row level security;
grant select on catalog_tags, master_product_tags, combo_items, catalog_timing to authenticated;
grant all on catalog_tags, master_product_tags, combo_items, catalog_timing to service_role;

drop policy if exists "read tags of live verticals" on catalog_tags;
create policy "read tags of live verticals" on catalog_tags
  for select using (auth.uid() is not null and ((is_active and vertical_is_active(vertical_type)) or my_store_type() = vertical_type or is_admin()));
drop policy if exists "read product tags" on master_product_tags;
create policy "read product tags" on master_product_tags for select using (auth.uid() is not null);
drop policy if exists "read combo parts" on combo_items;
create policy "read combo parts" on combo_items for select using (auth.uid() is not null);
drop policy if exists "read timing" on catalog_timing;
create policy "read timing" on catalog_timing for select using (auth.uid() is not null);

insert into supabase_migrations.schema_migrations (version, name)
values ('0071', 'bakery_model') on conflict (version) do nothing;
