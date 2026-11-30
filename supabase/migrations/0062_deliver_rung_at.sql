-- 0062: remember the last "deliver by" reminder sent to the rider for a slot
-- order, so a restart or a second server never sends the same one again
-- (the same idea as pack_rung_at for the shop).
--
-- Rollback: alter table orders drop column if exists deliver_rung_at;

alter table orders add column if not exists deliver_rung_at timestamptz;
