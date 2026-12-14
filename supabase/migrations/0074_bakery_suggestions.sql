-- 0074: Bakery: occasions as search help, and "You might also need".
--
-- Two small facts the customer app will read (nothing changes for customers
-- today; bakery stays switched off):
--
-- 1. catalog_categories.suggest_addons: the items of this category are offered
--    under "You might also need" (party caps, candles, knives). The app shows
--    them below a product or in the cart: first the ones ticked with the same
--    occasion as what the customer is buying (a Birthday cake brings Birthday
--    caps), then the rest. Switched on here for "Party items"; change it in
--    admin > Bakery products > Categories.
--
-- 2. catalog_tags.search_words: other words customers type for an occasion,
--    flavour or shelf ("bday", "b'day", "பர்த்டே"). An occasion is not a
--    category: it is a mark on products that search and suggestions use. A
--    customer who types "birthday cake" gets the cakes ticked Birthday.
--    Starting words are filled for the six occasions; change them in admin >
--    Bakery products > Flavours and occasions.
--
-- Safe to run twice.
--
-- Rollback:
--   alter table catalog_tags drop column search_words;
--   alter table catalog_categories drop column suggest_addons;
--   delete from supabase_migrations.schema_migrations where version = '0074';

alter table catalog_categories add column if not exists suggest_addons boolean not null default false;
comment on column catalog_categories.suggest_addons is 'Offer this category''s items under "You might also need" (party caps, candles): first those ticked with the same occasion as the product or cart, then the rest.';

alter table catalog_tags add column if not exists search_words text check (char_length(search_words) <= 300);
comment on column catalog_tags.search_words is 'Other words customers type for this occasion, flavour or shelf, separated by commas ("bday, b''day, பர்த்டே"). Search matches them like the name.';

-- Starting points, only where nothing is set yet.
update catalog_categories set suggest_addons = true
 where vertical_type = 'bakery' and parent_id is null and name = 'Party items'
   and not exists (select 1 from catalog_categories c where c.vertical_type = 'bakery' and c.suggest_addons);

update catalog_tags t set search_words = v.words
  from (values
    ('Birthday',    'bday, b''day, birth day, happy birthday, பர்த்டே, பிறந்த நாள்'),
    ('Anniversary', 'wedding day, wedding anniversary, anniversery, ஆனிவர்சரி'),
    ('New Year',    'newyear, happy new year, நியூ இயர்'),
    ('Christmas',   'xmas, x-mas, christmas cake, plum cake, கிறிஸ்மஸ்'),
    ('Wedding',     'marriage, reception, engagement, கல்யாணம்'),
    ('Baby shower', 'seemantham, valaikappu, baby, சீமந்தம்')
  ) as v(name, words)
 where t.vertical_type = 'bakery' and t.kind = 'occasion' and t.name = v.name and t.search_words is null;

insert into supabase_migrations.schema_migrations (version, name)
values ('0074', 'bakery_suggestions') on conflict (version) do nothing;
