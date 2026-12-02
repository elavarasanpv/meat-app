-- Meat orders for a later day are placed at today's price. Shops update their
-- prices early in the morning, so before such an order goes to the shop the
-- API compares it with the price now:
--   • price went down: the lower price applies and the customer is told;
--   • price went up: the order is held and the customer keeps it at the new
--     price or cancels free. No answer by the time it is due at the shop:
--     it is cancelled.
--
-- orders.price_state       'advance' = placed for a later day, still watched
--                          'asked'   = held, waiting for the customer's answer
--                          null      = price final (or not a later-day order)
-- orders.price_change      the last change shown to the customer: lines with
--                          old and new price, old and new total, kind
--                          (up / down / kept / kept_old)
-- orders.price_diff_seen_at  first time a change was noticed; the API waits a
--                          few quiet minutes so several changes go out as one
-- orders.price_asked_at / price_reminded_at  when the customer was asked / reminded
-- order_items.price_seen   the catalogue price last acted on (null = the
--                          price the line was ordered at)

alter table orders
  add column if not exists price_state text check (price_state in ('advance', 'asked')),
  add column if not exists price_change jsonb,
  add column if not exists price_diff_seen_at timestamptz,
  add column if not exists price_asked_at timestamptz,
  add column if not exists price_reminded_at timestamptz;

alter table order_items
  add column if not exists price_seen numeric(10,2);

create index if not exists orders_price_state_idx on orders (price_state) where price_state is not null;
