-- Testing only: moves your NEWEST bakery order one step forward, as the shop
-- would from its app (the shop app for bakery is the next phase).
--   Order received  ->  Accepted  ->  Preparing  ->  Ready
-- Run it once per step in the Supabase SQL editor; it shows the new step.
-- It stops at Ready. Note: at Ready the riders who are online are rung for a
-- pickup, like any real order, so stop at Preparing unless you want that.

with o as (
  select id, status::text as was,
         case status::text when 'PLACED' then 'ACCEPTED' when 'DEALER_ASSIGNED' then 'ACCEPTED'
                           when 'ACCEPTED' then 'PACKING' when 'PACKING' then 'PACKED' end as next
    from orders
   where vertical_type = 'bakery'
   order by created_at desc
   limit 1
), a as (
  update order_assignments x set outcome = 'accepted', responded_at = now()
    from o where x.order_id = o.id and x.outcome = 'pending' and o.next = 'ACCEPTED'
), u as (
  update orders r set status = o.next::order_status
    from o where r.id = o.id and o.next is not null
  returning r.id, r.display_id, o.was, o.next
), h as (
  insert into order_status_history (order_id, from_status, to_status, note)
  select id, was::order_status, next::order_status, 'bakery test' from u
)
select display_id as "order", was, next as now from u;
