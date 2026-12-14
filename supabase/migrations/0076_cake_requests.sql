-- 0076: Bakery: custom cakes. The customer asks, the bakery replies with a price, an advance is paid, then it is an order.
--
-- A custom cake cannot be bought from a list: the customer shows one or two
-- pictures of the design, says the flavour, weight and when it is needed, and
-- the bakery answers with what it costs. So it starts as a REQUEST, not as an
-- order:
--
--   sent       the customer has asked; the bakery has to reply
--   quoted     the bakery has replied: price, how much advance, the delivery
--              time it can do, a note. The customer accepts, asks for a change
--              (back to "sent"), or cancels
--   accepted   the customer agreed. The advance is to be paid to the bakery's
--              own UPI, and a screenshot of the payment attached
--   paid       the screenshot is attached; the bakery checks its UPI app
--   confirmed  the bakery said "money received": the request is now a normal
--              bakery order (orders.cake_request_id points back here), and the
--              rider collects only the rest
--   declined   the bakery cannot make it
--   cancelled  the customer (or an admin) closed it before the advance was confirmed
--   expired    closed by the app: the bakery stayed silent too long, or the day passed
--
-- There is no payment gateway: the advance goes straight from the customer's
-- UPI app to the bakery's UPI ID. The app only keeps the screenshot and the
-- bakery's "received".
--
-- New here:
--   dealers        custom_cakes (the bakery takes custom orders), upi_id and
--                  upi_name (where the advance is paid), custom_notice_hours
--                  (how far ahead a custom cake must be asked for),
--                  custom_reply_hours (silence after which a request is closed)
--   cake_requests, cake_request_events   the request and its history
--   orders         cake_request_id, advance_paid (already paid to the bakery;
--                  the rider collects the order amount minus this)
--   master_products  one hidden row, "Custom cake": the line of every custom order
--   create_cake_order()   turns a paid request into the order
--
-- Nothing changes for meat, grocery or a normal bakery order: advance_paid is 0
-- for every order that exists.
--
-- To undo:
--   drop function if exists create_cake_order(uuid, text, text);
--   alter table orders drop column cake_request_id, drop column advance_paid;
--   drop table cake_request_events; drop table cake_requests; drop sequence cake_request_seq;
--   alter table dealers drop column custom_cakes, drop column upi_id, drop column upi_name,
--     drop column custom_notice_hours, drop column custom_reply_hours;
--   delete from master_products where id = '00000000-0000-4000-8000-0000000cace0';
--   delete from supabase_migrations.schema_migrations where version = '0076';

begin;

-- ───────────────────────── the bakery's settings ─────────────────────────
alter table dealers
  add column if not exists custom_cakes        boolean not null default false,
  add column if not exists upi_id              text check (upi_id is null or upi_id ~ '^[A-Za-z0-9._-]{2,}@[A-Za-z0-9.-]{2,}$'),
  add column if not exists upi_name            text check (upi_name is null or char_length(upi_name) <= 60),
  add column if not exists custom_notice_hours int not null default 24 check (custom_notice_hours between 2 and 240),
  add column if not exists custom_reply_hours  int not null default 24 check (custom_reply_hours between 1 and 168);
comment on column dealers.custom_cakes is 'Bakery: takes custom cake requests (needs upi_id, where the advance is paid).';
comment on column dealers.upi_id is 'The shop''s own UPI ID. The advance of a custom cake is paid here, directly by the customer.';
comment on column dealers.upi_name is 'The name the customer sees in their UPI app when paying upi_id.';
comment on column dealers.custom_notice_hours is 'A custom cake must be asked for at least this many hours before it is needed.';
comment on column dealers.custom_reply_hours is 'A request the bakery has not answered for this many hours is closed, and the customer told to try later.';

-- ───────────────────────── the request ─────────────────────────
create sequence if not exists cake_request_seq;

create table if not exists cake_requests (
  id            uuid primary key default gen_random_uuid(),
  display_id    text not null unique
                  default 'CK-' || to_char(now() at time zone 'Asia/Kolkata', 'MMDD') || '-' || lpad(nextval('cake_request_seq')::text, 4, '0'),
  customer_id   uuid not null references profiles(id),
  dealer_id     uuid not null references dealers(id),
  address_id    uuid not null references addresses(id),
  status        text not null default 'sent'
                  check (status in ('sent', 'quoted', 'accepted', 'paid', 'confirmed', 'declined', 'cancelled', 'expired')),
  -- what the customer wants
  flavour       text not null check (char_length(flavour) between 2 and 60),
  weight_kg     numeric(5,2) not null check (weight_kg > 0 and weight_kg <= 50),
  shape         text check (shape is null or char_length(shape) <= 40),
  egg_choice    text check (egg_choice in ('egg', 'eggless')),
  cake_message  text check (cake_message is null or char_length(cake_message) <= 30),
  note          text check (note is null or char_length(note) <= 500),
  photos        text[] not null default '{}' check (cardinality(photos) <= 2),
  need_start    timestamptz not null,
  need_end      timestamptz not null,
  -- the bakery's reply
  price         numeric(10,2) check (price is null or price > 0),
  advance       numeric(10,2) check (advance is null or advance >= 0),
  deliver_start timestamptz,           -- null: at the time the customer asked for
  deliver_end   timestamptz,
  shop_note     text check (shop_note is null or char_length(shop_note) <= 500),
  quoted_at     timestamptz,
  -- back and forth
  rounds        int not null default 0, -- how many times the customer asked for a change
  change_note   text check (change_note is null or char_length(change_note) <= 500),
  reply_by      timestamptz,            -- status 'sent': closed if the bakery is silent past this
  -- agreed
  delivery_fee  numeric(10,2),
  fee_free_above numeric(10,2),
  fee_rule_id   uuid,
  fee_reason    text,
  accepted_at   timestamptz,
  -- the advance
  advance_proof        text,            -- path of the payment screenshot (private storage)
  advance_sent_at      timestamptz,
  advance_confirmed_at timestamptz,
  advance_problem      text check (advance_problem is null or char_length(advance_problem) <= 300),
  admin_alerted_at     timestamptz,     -- a paid request the bakery left unanswered was shown to the admins
  -- the end
  order_id      uuid references orders(id),
  closed_reason text,
  closed_at     timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (need_end > need_start),
  check (advance is null or price is null or advance <= price)
);
create index if not exists cake_requests_customer_idx on cake_requests (customer_id, created_at desc);
create index if not exists cake_requests_dealer_idx on cake_requests (dealer_id, status, created_at desc);
create index if not exists cake_requests_open_idx on cake_requests (status) where status in ('sent', 'quoted', 'accepted', 'paid');
comment on table cake_requests is 'A custom cake a customer asked a bakery for. It becomes an order (order_id) once the bakery confirms the advance.';

create table if not exists cake_request_events (
  id          bigint generated always as identity primary key,
  request_id  uuid not null references cake_requests(id) on delete cascade,
  actor       text not null check (actor in ('customer', 'shop', 'admin', 'system')),
  kind        text not null,   -- sent, quoted, change, accepted, advance_sent, advance_ok, advance_missing, declined, cancelled, expired
  note        text,
  data        jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists cake_request_events_idx on cake_request_events (request_id, id);
comment on table cake_request_events is 'What happened on a custom cake request, in order: who did what, with the price and time of each reply.';

-- The apps read and write requests through the API. Reading directly is allowed
-- only to the people of the request, so a live update can be added later.
alter table cake_requests enable row level security;
alter table cake_request_events enable row level security;
drop policy if exists "cake request parties read" on cake_requests;
create policy "cake request parties read" on cake_requests for select to authenticated
  using (customer_id = auth.uid() or dealer_id = my_dealer_id() or is_admin());
drop policy if exists "cake request parties read events" on cake_request_events;
create policy "cake request parties read events" on cake_request_events for select to authenticated
  using (exists (select 1 from cake_requests r where r.id = request_id and (r.customer_id = auth.uid() or r.dealer_id = my_dealer_id() or is_admin())));

-- ───────────────────────── the order of a custom cake ─────────────────────────
alter table orders
  add column if not exists cake_request_id uuid references cake_requests(id),
  add column if not exists advance_paid    numeric(10,2) not null default 0 check (advance_paid >= 0);
comment on column orders.cake_request_id is 'Custom cake: the request this order came from. Null for every other order.';
comment on column orders.advance_paid is 'Already paid to the shop before delivery (custom cake advance). The rider collects the order amount minus this.';
create unique index if not exists orders_cake_request_uidx on orders (cake_request_id) where cake_request_id is not null;

-- The line of every custom order. It is not in any shop's list, so it is never
-- shown for sale; it only gives the order line a name.
insert into master_products (id, vertical_type, name, name_ta, unit, scope, status, is_active)
values ('00000000-0000-4000-8000-0000000cace0', 'bakery', 'Custom cake', 'கஸ்டம் கேக்', 'piece', 'shared', 'approved', true)
on conflict (id) do nothing;

-- A paid request becomes the order. Called by the API when the bakery says the
-- advance has arrived. The bakery has already agreed to make it, so the order
-- is created accepted; the customer pays the rest at the door.
create or replace function create_cake_order(p_request uuid, p_otp_hash text, p_otp text)
returns table (order_id uuid, display_id text, est_amount numeric, dealer_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  r          cake_requests%rowtype;
  v_section  verticals%rowtype;
  v_start    timestamptz;
  v_end      timestamptz;
  v_slot_id  uuid;
  v_total    numeric;
  v_order_id uuid;
  v_display  text;
  v_choices  jsonb;
  v_weight   text;
begin
  select * into r from cake_requests c where c.id = p_request for update;
  if not found then
    raise exception 'request not found' using errcode = 'P0002';
  end if;
  if r.order_id is not null then
    -- Asked twice (a retry after a lost reply): the same order again.
    return query select o.id, o.display_id, o.est_amount, o.dealer_id from orders o where o.id = r.order_id;
    return;
  end if;
  if r.status <> 'paid' or r.price is null then
    raise exception 'This request is not waiting for its advance to be confirmed.' using errcode = 'FC409';
  end if;
  select * into v_section from verticals v where v.type = 'bakery';

  v_start := coalesce(r.deliver_start, r.need_start);
  v_end   := coalesce(r.deliver_end, r.need_end);
  insert into delivery_slots (zone_id, starts_at, ends_at)
  values (null, v_start, v_end)
  on conflict (zone_id, starts_at, ends_at) do update set ends_at = excluded.ends_at
  returning id into v_slot_id;

  v_total := r.price + coalesce(r.delivery_fee, 0);
  v_display := coalesce(v_section.order_prefix, 'OR') || '-' || to_char(now() at time zone 'Asia/Kolkata', 'MMDD') || '-' || lpad(nextval('order_daily_seq')::text, 4, '0');

  insert into orders (display_id, customer_id, dealer_id, address_id, slot_id, status, payment_mode, payment_status, est_amount, otp_hash, vertical_type, group_id,
                      delivery_fee, fee_free_above, fee_rule_id, fee_reason, cancel_until, cake_request_id, advance_paid, ready_by)
  values (v_display, r.customer_id, r.dealer_id, r.address_id, v_slot_id, 'ACCEPTED', 'cod', 'pending', v_total, p_otp_hash, 'bakery', gen_random_uuid(),
          coalesce(r.delivery_fee, 0), r.fee_free_above, r.fee_rule_id, r.fee_reason, 'accept', r.id, least(coalesce(r.advance, 0), v_total),
          v_start - interval '30 minutes')
  returning id into v_order_id;

  -- Flavour, weight and shape read on the order as the choices of a cake do.
  v_weight := trim(trailing '.' from trim(trailing '0' from r.weight_kg::text)) || ' kg';
  v_choices := jsonb_build_array(
    jsonb_build_object('name', 'Flavour', 'name_ta', 'சுவை', 'choice', r.flavour, 'choice_ta', null),
    jsonb_build_object('name', 'Weight', 'name_ta', 'எடை', 'choice', v_weight, 'choice_ta', replace(v_weight, 'kg', 'கிலோ')));
  if r.shape is not null then
    v_choices := v_choices || jsonb_build_object('name', 'Shape', 'name_ta', 'வடிவம்', 'choice', r.shape, 'choice_ta', null);
  end if;

  insert into order_items (order_id, master_product_id, requested_kg, cut, unit_price_per_kg, shop_unit_price, notes, choices, egg_choice, cake_message, from_ready)
  values (v_order_id, '00000000-0000-4000-8000-0000000cace0', 1, 'standard', r.price, r.price, r.note, v_choices, r.egg_choice, r.cake_message, false);

  insert into order_status_history (order_id, from_status, to_status, actor_id, note)
  values (v_order_id, null, 'PLACED', r.customer_id, 'Custom cake ' || r.display_id || ': asked for by the customer');
  insert into order_status_history (order_id, from_status, to_status, actor_id, note)
  select v_order_id, 'PLACED', 'ACCEPTED', d.profile_id, 'Custom cake: the bakery agreed the price and confirmed the advance'
    from dealers d where d.id = r.dealer_id;
  insert into order_otps (order_id, otp) values (v_order_id, p_otp);

  update cake_requests c
     set status = 'confirmed', order_id = v_order_id, advance_confirmed_at = now(), advance_problem = null, updated_at = now()
   where c.id = r.id;

  order_id := v_order_id; display_id := v_display; est_amount := v_total; dealer_id := r.dealer_id;
  return next;
  return;
end;
$$;
revoke all on function create_cake_order(uuid, text, text) from public, anon, authenticated;
grant execute on function create_cake_order(uuid, text, text) to service_role;

insert into supabase_migrations.schema_migrations (version, name)
values ('0076', 'cake_requests') on conflict (version) do nothing;

commit;
