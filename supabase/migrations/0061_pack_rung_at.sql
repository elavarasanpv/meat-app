-- 0061: remember the last "time to pack" reminder rung for a slot order.
-- The API kept it in memory, so a restart (a deploy, or Render waking up)
-- rang the same reminder again. Now it is kept on the order.
--
-- Rollback: alter table orders drop column if exists pack_rung_at;

alter table orders add column if not exists pack_rung_at timestamptz;
