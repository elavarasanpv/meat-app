-- 0060: adding items to a quick order keeps the quick delivery charge.
-- add_order_items() drops the delivery fee when the basket crosses the
-- free-delivery amount. The quick charge sits inside delivery_fee, so it was
-- dropped too. Now only the normal part goes; the quick charge stays.
--
-- Rollback: run the add_order_items() block of 0037_delivery_settings.sql again.

create or replace function add_order_items(
  p_order    uuid,
  p_customer uuid,
  p_items    jsonb
) returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status    order_status;
  v_customer  uuid;
  v_discount  numeric;
  v_item      jsonb;
  v_product   products%rowtype;
  v_qty       numeric;
  v_line      uuid;
  v_items     numeric;
  v_est       numeric;
  v_added     int := 0;
  v_pincode   text;
  v_sell      numeric;
  v_fee       numeric;
  v_free      numeric;
  v_reason    text;
  v_quick     numeric;
begin
  select o.status, o.customer_id, coalesce(o.discount_amount, 0), a.pincode, o.delivery_fee, o.fee_free_above, o.fee_reason, coalesce(o.quick_fee, 0)
    into v_status, v_customer, v_discount, v_pincode, v_fee, v_free, v_reason, v_quick
    from orders o join addresses a on a.id = o.address_id
   where o.id = p_order for update of o;
  if not found or v_customer <> p_customer then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;
  if v_status not in ('PLACED', 'DEALER_ASSIGNED') then
    raise exception 'The shop has already started on this order' using errcode = 'FC409';
  end if;
  if jsonb_array_length(p_items) = 0 then
    raise exception 'no items' using errcode = 'P0001';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    select * into v_product from products where id = (v_item->>'product_id')::uuid and is_active;
    if not found then
      raise exception 'product % not available', v_item->>'product_id' using errcode = 'P0002';
    end if;
    v_qty := (v_item->>'qty')::numeric;
    if v_qty <= 0 or v_qty > 50 then
      raise exception 'bad quantity' using errcode = 'P0001';
    end if;

    select id into v_line from order_items
     where order_id = p_order and product_id = v_product.id and not unavailable
       and coalesce(size, '') = coalesce(v_item->>'size', '')
     limit 1;
    if found then
      update order_items set requested_kg = least(50, requested_kg + v_qty) where id = v_line;
    else
      select price_per_kg into v_sell from product_prices where product_id = v_product.id and pincode = v_pincode;
      insert into order_items (order_id, product_id, requested_kg, cut, size, unit_price_per_kg, notes)
      values (p_order, v_product.id, v_qty, coalesce(v_item->>'size', 'standard'), v_item->>'size', coalesce(v_sell, v_product.base_price_per_kg), nullif(v_item->>'notes', ''));
    end if;
    v_added := v_added + 1;
  end loop;

  select coalesce(sum(round(unit_price_per_kg * requested_kg)), 0) into v_items
    from order_items where order_id = p_order and not unavailable;
  -- The fee was fixed when the order was placed. Adding items can only take
  -- it away (the basket crossed the free-delivery amount saved on the order).
  if v_fee is null then
    v_fee := case when v_items >= 499 then 0 else 20 end;   -- order from before fees were saved
  elsif v_fee > v_quick and v_free is not null and v_items >= v_free then
    v_fee := v_quick;   -- the quick delivery charge is never waived
    v_reason := 'free_above';
  end if;
  v_est := greatest(0, v_items - v_discount) + v_fee;

  update orders set est_amount = v_est, delivery_fee = v_fee, fee_reason = v_reason, items_added_at = now() where id = p_order;
  insert into order_status_history (order_id, from_status, to_status, actor_id, note)
  values (p_order, v_status, v_status, p_customer, 'customer added ' || v_added || ' item(s)');

  return v_est;
end;
$$;
revoke all on function add_order_items(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function add_order_items(uuid, uuid, jsonb) to service_role;
