-- Storage clean-up (admin Settings → Storage clean-up).
--
-- Lists picture files that nothing in the database points at any more, with
-- the reason, so the admin can see them before anything is deleted. It only
-- reads. The files themselves are deleted by the server through Supabase's
-- storage delete (deleting rows here would leave the files behind).
--
-- Cautious on purpose:
--   * every row of every table in the app is searched, so a picture mentioned
--     anywhere at all is kept;
--   * the three sizes of a picture (main, -300, -160) count as one;
--   * files newer than min_age_days are never listed (an upload being saved).
create or replace function public.unused_storage_files(min_age_days int default 2)
returns table (bucket text, name text, uploaded timestamptz, bytes bigint, why text)
language sql
stable
security definer
set search_path = public, storage, pg_temp
as $$
  with every_row as (
    select string_agg(
             query_to_xml(format('select to_jsonb(t)::text as j from %I.%I t', table_schema, table_name), false, false, '')::text,
             ' ') as txt
    from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE'
  ),
  files as (
    select o.bucket_id::text as bucket, o.name::text as name, o.created_at,
           coalesce((o.metadata->>'size')::bigint, 0) as bytes,
           regexp_replace(o.name, '(-300|-160)?\.[A-Za-z0-9]+$', '') as stem,
           split_part(o.name, '/', 1) as first_part,
           split_part(o.name, '/', 2) as second_part
    from storage.objects o
    where o.bucket_id in ('product-images', 'order-proofs')
      and o.name not like '%.emptyFolderPlaceholder'
      and o.created_at <= now() - make_interval(days => greatest(min_age_days, 1))
  )
  select f.bucket, f.name, f.created_at, f.bytes,
         case
           when f.first_part ~ '^[0-9a-f-]{36}$' and not exists (select 1 from orders o where o.id::text = f.first_part)
             then 'Its order no longer exists'
           when f.first_part ~ '^[0-9a-f-]{36}$' and f.name like '%/door-%'
             then 'Door photo that was retaken or never saved'
           when f.first_part ~ '^[0-9a-f-]{36}$'
             then 'Packing photo that was retaken or never saved'
           when f.first_part = 'cake' and not exists (select 1 from cake_requests c where c.id::text = f.second_part)
             then 'Its custom cake request no longer exists'
           when f.first_part = 'cake'
             then 'Cake picture that was replaced or never saved'
           when f.first_part = 'support' and not exists (select 1 from tickets t where t.id::text = f.second_part)
             then 'Its support ticket no longer exists'
           when f.first_part = 'support'
             then 'Support photo that was never saved'
           else 'Picture that was replaced or removed'
         end
  from files f
  where strpos((select txt from every_row), f.stem) = 0
  order by f.bucket, f.name;
$$;

revoke all on function public.unused_storage_files(int) from public, anon, authenticated;
grant execute on function public.unused_storage_files(int) to service_role;
