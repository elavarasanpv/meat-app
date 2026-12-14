-- 0073: Bakery, part 3 of 3: the starting data. Bakery stays switched OFF.
--
-- Everything here is only a starting point. Categories, their sizes and
-- flavours, timing rules, occasions and home shelves can
-- all be added, changed, hidden or removed in admin > Bakery products.
--
--   • twelve bakery categories (one level, no sub-categories), with Tamil names;
--   • the sizes a category offers its products: cakes 500 g to 5 kg, pack
--     sizes for chips and sweets, cup sizes for juices;
--   • ten cake flavours (Chocolate, Red Velvet ...). A category that has
--     flavours asks for the flavour of every product, and the customer can
--     open the flavours as a full screen of picture tiles to choose from;
--   • six occasions (Birthday ...) and two home shelves;
--   • the timing rules agreed with the owner:
--       Cakes: 3 hours to prepare, same-day orders until 6 PM, first delivery
--         9 AM, above 2 kg one day's notice, above 5 kg two days (and above
--         5 kg is a party order), 15 days ahead, 30 for large cakes;
--       piece and pack items (pastries, hot snacks, breads, biscuits, sweets,
--         chips, drinks, sandwiches): from 25 pieces one day's notice, 100 at
--         most in one order;
--       Hot snacks: sold 4 PM to 8 PM;
--       Sandwiches and fresh food: 20 minutes to prepare; Fresh juices and
--         milk shakes: 15 minutes (first guesses; change them in admin);
--   • the bakery delivery rule: minimum ₹99, fee ₹20, free from ₹499 (the
--     grocery numbers; change them in admin > Delivery). The app charge
--     starts at "none".
-- Bakery delivery windows are not added here: add them in admin > Slots once
-- the new admin is live (the API that is live today would show them to meat
-- and grocery customers).
--
-- Safe to run twice: nothing is added a second time.
--
-- Rollback (only while no bakery product exists):
--   delete from delivery_fee_rules where vertical_type = 'bakery';
--   delete from catalog_tags where vertical_type = 'bakery';
--   delete from catalog_categories where vertical_type = 'bakery';   -- their timing rows go with them
--   delete from supabase_migrations.schema_migrations where version = '0073';

-- ───────────────────────── categories ─────────────────────────
insert into catalog_categories (vertical_type, name, name_ta, sort)
select 'bakery', v.name, v.name_ta, v.sort
  from (values
    ('Cakes',                         'கேக்குகள்',                   1),
    ('Piece cakes and pastries',      'பீஸ் கேக் & பேஸ்ட்ரி',         2),
    ('Hot snacks',                    'சூடான ஸ்நாக்ஸ்',              3),
    ('Sandwiches and fresh food',     'சாண்ட்விச் & புதிய உணவு',     4),
    ('Fresh juices and milk shakes',  'ஃப்ரெஷ் ஜூஸ் & மில்க் ஷேக்',   5),
    ('Soft drinks',                   'குளிர்பானங்கள்',              6),
    ('Breads and buns',               'பிரெட் & பன்',                7),
    ('Biscuits and cookies',          'பிஸ்கட் & குக்கீஸ்',           8),
    ('Sweets and savouries',          'இனிப்பு & காரம்',             9),
    ('Chips and packed snacks',       'சிப்ஸ் & பாக்கெட் ஸ்நாக்ஸ்',    10),
    ('Gift parcels',                  'பரிசுப் பெட்டிகள்',            11),
    ('Party items',                   'பார்ட்டி பொருட்கள்',           12)
  ) as v(name, name_ta, sort)
 where not exists (select 1 from catalog_categories c where c.vertical_type = 'bakery' and c.parent_id is null and c.name = v.name);

-- ───────────────────────── what a category offers: sizes and choices ─────────────────────────
-- Only where the admin has not set anything yet.
update catalog_categories c set presets = v.presets::jsonb
  from (values
    ('Cakes',                        '{"sizes":[{"qty":500,"unit":"g"},{"qty":1,"unit":"kg"},{"qty":1.5,"unit":"kg"},{"qty":2,"unit":"kg"},{"qty":3,"unit":"kg"},{"qty":4,"unit":"kg"},{"qty":5,"unit":"kg"}]}'),
    ('Chips and packed snacks',      '{"sizes":[{"qty":100,"unit":"g"},{"qty":200,"unit":"g"},{"qty":500,"unit":"g"},{"qty":1,"unit":"kg"}]}'),
    ('Sweets and savouries',         '{"sizes":[{"qty":250,"unit":"g"},{"qty":500,"unit":"g"},{"qty":1,"unit":"kg"}]}'),
    ('Fresh juices and milk shakes', '{"sizes":[{"qty":250,"unit":"ml"},{"qty":500,"unit":"ml"},{"qty":1,"unit":"L"}]}'),
    ('Soft drinks',                  '{"sizes":[{"qty":250,"unit":"ml"},{"qty":750,"unit":"ml"},{"qty":2,"unit":"L"}]}')
  ) as v(name, presets)
 where c.vertical_type = 'bakery' and c.parent_id is null and c.name = v.name and c.presets is null;

-- ───────────────────────── occasions ─────────────────────────
insert into catalog_tags (vertical_type, kind, name, name_ta, sort)
select 'bakery', 'occasion', v.name, v.name_ta, v.sort
  from (values
    ('Birthday',    'பிறந்தநாள்',     1),
    ('Anniversary', 'திருமண நாள்',   2),
    ('New Year',    'புத்தாண்டு',     3),
    ('Christmas',   'கிறிஸ்துமஸ்',   4),
    ('Wedding',     'திருமணம்',      5),
    ('Baby shower', 'வளைகாப்பு',     6)
  ) as v(name, name_ta, sort)
on conflict do nothing;

-- ───────────────────────── cake flavours ─────────────────────────
-- Picture tiles of the Cakes category. Add a photo to each in admin.
insert into catalog_tags (vertical_type, kind, category_id, name, name_ta, sort)
select 'bakery', 'taste', c.id, v.name, v.name_ta, v.sort
  from (values
    ('Chocolate',    'சாக்லேட்',        1),
    ('Black Forest', 'பிளாக் ஃபாரஸ்ட்',  2),
    ('Red Velvet',   'ரெட் வெல்வெட்',   3),
    ('Butterscotch', 'பட்டர்ஸ்காட்ச்',   4),
    ('Vanilla',      'வெண்ணிலா',       5),
    ('Pineapple',    'அன்னாசி',         6),
    ('Strawberry',   'ஸ்ட்ராபெர்ரி',     7),
    ('Mango',        'மாம்பழம்',        8),
    ('Blueberry',    'ப்ளூபெர்ரி',       9),
    ('Fruit cake',   'ஃப்ரூட் கேக்',     10)
  ) as v(name, name_ta, sort)
  join catalog_categories c on c.vertical_type = 'bakery' and c.parent_id is null and c.name = 'Cakes'
 where not exists (select 1 from catalog_tags t where t.kind = 'taste' and t.category_id = c.id)   -- only while Cakes has no flavour yet
on conflict do nothing;

-- ───────────────────────── home shelves ─────────────────────────
insert into catalog_tags (vertical_type, kind, name, name_ta, sort)
select 'bakery', 'shelf', v.name, v.name_ta, v.sort
  from (values
    ('Best sellers',    'அதிகம் விற்பவை', 1),
    ('Hot this season', 'சீசன் ஸ்பெஷல்',  2)
  ) as v(name, name_ta, sort)
 where not exists (select 1 from catalog_tags t where t.vertical_type = 'bakery' and t.kind = 'shelf')
on conflict do nothing;

-- ───────────────────────── timing ─────────────────────────
insert into catalog_timing (category_id, prep_minutes, same_day_until, first_delivery, weight_notice, advance_days, bulk_advance_days, large_above_kg, max_kg)
select c.id, 180, time '18:00', time '09:00',
       '[{"above_kg": 2, "days": 1}, {"above_kg": 5, "days": 2}]'::jsonb, 15, 30, 2, 5
  from catalog_categories c
 where c.vertical_type = 'bakery' and c.parent_id is null and c.name = 'Cakes'
on conflict (category_id) do nothing;

-- Piece and pack items. Food made when ordered also gets a short preparation time.
insert into catalog_timing (category_id, prep_minutes, first_delivery, qty_notice, advance_days, bulk_advance_days, bulk_from_qty, max_qty, sell_from, sell_until)
select c.id,
       case c.name when 'Sandwiches and fresh food' then 20 when 'Fresh juices and milk shakes' then 15 end,
       time '09:00', '[{"from_qty": 25, "days": 1}]'::jsonb, 15, 30, 25, 100,
       case when c.name = 'Hot snacks' then time '16:00' end,
       case when c.name = 'Hot snacks' then time '20:00' end
  from catalog_categories c
 where c.vertical_type = 'bakery' and c.parent_id is null
   and c.name in ('Piece cakes and pastries', 'Hot snacks', 'Breads and buns', 'Biscuits and cookies', 'Sweets and savouries',
                  'Chips and packed snacks', 'Fresh juices and milk shakes', 'Soft drinks', 'Sandwiches and fresh food')
on conflict (category_id) do nothing;

insert into catalog_timing (category_id, first_delivery, advance_days)
select c.id, time '09:00', 15
  from catalog_categories c
 where c.vertical_type = 'bakery' and c.parent_id is null and c.name in ('Gift parcels', 'Party items')
on conflict (category_id) do nothing;

-- ───────────────────────── delivery rule ─────────────────────────
insert into delivery_fee_rules (vertical_type, min_order, fee, free_above)
select 'bakery', 99, 20, 499
 where not exists (select 1 from delivery_fee_rules where vertical_type = 'bakery' and zone_id is null and pincode is null);

insert into supabase_migrations.schema_migrations (version, name)
values ('0073', 'bakery_seed') on conflict (version) do nothing;
