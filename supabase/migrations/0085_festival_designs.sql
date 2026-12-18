-- Festival drawings (0085).
--
-- A festival card (0084) can now say which festival it is, picked from a list:
-- Christmas, New Year, Pongal, Diwali, Valentine's Day, Ramzan. The customer app
-- then draws that festival on the card (trees and lights, the new year in big
-- figures, the Pongal pot and kolam ...). A card with no festival picked keeps
-- its plain colour.
--
-- Nothing changes for meat and grocery, nor for the other tiles.
-- Safe to run twice.

alter table catalog_tags add column if not exists design text;
alter table catalog_tags drop constraint if exists catalog_tags_design_check;
alter table catalog_tags add constraint catalog_tags_design_check check (design is null or design in ('christmas', 'newyear', 'pongal', 'diwali', 'valentine', 'ramzan'));
comment on column catalog_tags.design is 'For a festival card: the festival whose drawing it wears (christmas, newyear, pongal, diwali, valentine, ramzan); null = only its colour.';

-- The cards made already: told by their names.
update catalog_tags set design = case
    when lower(name) like '%christmas%' or lower(name) like '%xmas%' then 'christmas'
    when lower(name) like '%new year%' and lower(name) not like '%tamil%' then 'newyear'
    when lower(name) like '%pongal%' then 'pongal'
    when lower(name) like '%diwali%' or lower(name) like '%deepavali%' then 'diwali'
    when lower(name) like '%valentine%' then 'valentine'
    when lower(name) like '%ramzan%' or lower(name) like '%ramadan%' or lower(name) like '%eid%' then 'ramzan'
  end
 where kind = 'festival' and design is null;
