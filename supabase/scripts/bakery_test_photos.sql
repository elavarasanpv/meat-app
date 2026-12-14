-- Puts the photos back on the bakery test products after bakery_test_clear.sql (or
-- test_orders_clear.sql) and bakery_test_data.sql. The clear scripts remove the product rows,
-- and with them the link to their photos; the photo files stay in storage
-- (bucket product-images, folder master/<product id>/), and the test products come back with
-- the same ids. A photo replaced in admin or the shop app is deleted from storage, so what is
-- left in a product's folder is its current photos.
-- First photo uploaded = main photo, the next two = the second and third. If the order is not
-- what you had, change it in admin > Bakery products.
-- Touches only test products (ids starting 7e570000) that have no photo now.
-- Safe to run twice. All or nothing (one transaction).

begin;

with files as (
  select m.id, o.name,
         row_number() over (partition by m.id order by o.created_at, o.name) as n
    from master_products m
    join storage.objects o
      on o.bucket_id = 'product-images'
     and o.name like 'master/' || m.id::text || '/%'
     and o.name not like '%-300.webp'
     and o.name not like '%-160.webp'
   where m.id::text like '7e570000%'
     and m.image_path is null
), pick as (
  select id,
         (array_agg(name order by n))[1] as main,
         coalesce((array_agg(name order by n))[2:3], '{}') as more
    from files
   group by id
)
update master_products m
   set image_path = p.main, more_images = p.more
  from pick p
 where p.id = m.id;

select count(*) filter (where image_path is not null) as test_products_with_photo,
       count(*) filter (where image_path is null)     as test_products_without_photo,
       coalesce(sum(cardinality(more_images)), 0)      as extra_photos
  from master_products
 where id::text like '7e570000%';

commit;
