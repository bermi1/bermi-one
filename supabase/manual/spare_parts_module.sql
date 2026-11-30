-- Spare parts module (business type 'parts') — first client: Wakwetu Spare Parts.
-- Counter sales, daily cash-up and stock check against the counter, credit to
-- mechanics/garages, suppliers and restocking, and a public price list at
-- bermione.com/<slug>.
-- Supabase → SQL Editor → New query → paste → Run. Safe to run more than once.

-- 1. Parts on the existing products table ---------------------------------
alter table public.products add column if not exists model text;          -- TVS, BM (Boxer) … null = all models
alter table public.products add column if not exists variant text;        -- 125, 150, 1L, 4L …
alter table public.products add column if not exists sku text;
alter table public.products add column if not exists min_price numeric;   -- lowest price a seller may give
alter table public.products add column if not exists counter_sold numeric not null default 0; -- sold at the counter since the last verified close

-- The day's counter totals, frozen when the day is submitted for checking.
alter table public.stock_sessions add column if not exists counter_totals jsonb;

-- Public link bermione.com/<slug>.
alter table public.businesses add column if not exists slug text;
do $$ begin
  create unique index if not exists businesses_slug_key on public.businesses (lower(slug)) where slug is not null;
exception when others then raise notice 'slug index not created (duplicate slugs?): %', sqlerrm;
end $$;

-- 2. Tables ------------------------------------------------------------------
create table if not exists public.parts_customers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null,
  phone text,
  garage text,
  credit_limit numeric not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists parts_customers_biz on public.parts_customers (business_id);

create table if not exists public.parts_sales (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  sold_at timestamptz not null default now(),
  session_id uuid references public.stock_sessions(id) on delete set null,
  staff_name text,
  payment text not null check (payment in ('cash', 'mobile', 'bank', 'credit')),
  customer_id uuid references public.parts_customers(id) on delete set null,
  customer_name text,
  total numeric not null default 0,
  profit numeric not null default 0,
  lines jsonb not null default '[]'::jsonb,
  receipt_token text unique default substr(md5(random()::text || clock_timestamp()::text), 1, 24),
  voided_at timestamptz,
  void_reason text
);
create index if not exists parts_sales_biz_time on public.parts_sales (business_id, sold_at desc);
create index if not exists parts_sales_open on public.parts_sales (business_id) where session_id is null;
create index if not exists parts_sales_customer on public.parts_sales (customer_id) where customer_id is not null;

create table if not exists public.parts_payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  customer_id uuid not null references public.parts_customers(id) on delete cascade,
  amount numeric not null check (amount > 0),
  account text not null check (account in ('cash', 'mobile', 'bank')),
  by_name text,
  paid_at timestamptz not null default now()
);
create index if not exists parts_payments_biz on public.parts_payments (business_id, paid_at desc);

create table if not exists public.parts_suppliers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null,
  phone text,
  created_at timestamptz not null default now()
);
create index if not exists parts_suppliers_biz on public.parts_suppliers (business_id);

create table if not exists public.parts_deliveries (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  supplier_id uuid references public.parts_suppliers(id) on delete set null,
  lines jsonb not null default '[]'::jsonb,       -- [{product_id, name, qty, cost}]
  total numeric not null default 0,
  paid numeric not null default 0,
  by_name text,
  received_at timestamptz not null default now()
);
create index if not exists parts_deliveries_biz on public.parts_deliveries (business_id, received_at desc);

create table if not exists public.parts_supplier_payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  supplier_id uuid not null references public.parts_suppliers(id) on delete cascade,
  amount numeric not null check (amount > 0),
  account text not null check (account in ('cash', 'mobile', 'bank')),
  by_name text,
  paid_at timestamptz not null default now()
);

-- Row level security: anyone who works in the business.
do $$
declare t text;
begin
  foreach t in array array['parts_customers', 'parts_sales', 'parts_payments', 'parts_suppliers', 'parts_deliveries', 'parts_supplier_payments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_rw', t);
    execute format('create policy %I on public.%I for all using (public.can_work_in(business_id)) with check (public.can_work_in(business_id))', t || '_rw', t);
  end loop;
end $$;

-- 3. Selling (atomic: stock is checked and taken in one step) ----------------
create or replace function public.parts_sell(p_biz uuid, p_lines jsonb, p_payment text, p_customer uuid default null, p_staff text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  it jsonb; pr public.products; qty numeric; price numeric; left_qty numeric;
  v_lines jsonb := '[]'::jsonb; v_total numeric := 0; v_profit numeric := 0;
  v_cust public.parts_customers; v_sale public.parts_sales;
begin
  if not public.can_work_in(p_biz) then raise exception 'NOT_ALLOWED'; end if;
  if p_payment not in ('cash', 'mobile', 'bank', 'credit') then raise exception 'BAD_PAYMENT'; end if;
  if p_payment = 'credit' then
    select * into v_cust from public.parts_customers where id = p_customer and business_id = p_biz;
    if v_cust.id is null then raise exception 'CUSTOMER_NEEDED'; end if;
  end if;
  if jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then raise exception 'EMPTY'; end if;

  for it in select * from jsonb_array_elements(p_lines) loop
    qty := (it->>'qty')::numeric;
    if qty is null or qty <= 0 then raise exception 'BAD_QTY'; end if;
    select * into pr from public.products where id = (it->>'product_id')::uuid and business_id = p_biz for update;
    if pr.id is null then raise exception 'NOT_FOUND'; end if;
    left_qty := pr.opening + pr.added + coalesce(pr.incoming, 0) - pr.counter_sold;
    if qty > left_qty then raise exception 'NOT_ENOUGH:%:%', pr.name, greatest(left_qty, 0); end if;
    price := coalesce((it->>'price')::numeric, pr.price);
    if pr.min_price is not null and price < pr.min_price then raise exception 'BELOW_MIN:%:%', pr.name, pr.min_price; end if;
    update public.products set counter_sold = counter_sold + qty where id = pr.id;
    v_lines := v_lines || jsonb_build_object('product_id', pr.id, 'name', pr.name, 'model', pr.model, 'variant', pr.variant,
      'qty', qty, 'price', price, 'cost', coalesce(pr.cost, 0));
    v_total := v_total + qty * price;
    v_profit := v_profit + qty * (price - coalesce(pr.cost, 0));
  end loop;

  insert into public.parts_sales (business_id, staff_name, payment, customer_id, customer_name, total, profit, lines)
  values (p_biz, p_staff, p_payment, v_cust.id, v_cust.name, v_total, v_profit, v_lines)
  returning * into v_sale;
  return jsonb_build_object('id', v_sale.id, 'receipt_token', v_sale.receipt_token, 'total', v_total);
end $$;
revoke all on function public.parts_sell(uuid, jsonb, text, uuid, text) from public, anon;
grant execute on function public.parts_sell(uuid, jsonb, text, uuid, text) to authenticated;

-- Owner cancels a sale not yet in a submitted day: stock goes back.
create or replace function public.parts_void(p_sale uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare s public.parts_sales; it jsonb;
begin
  select * into s from public.parts_sales where id = p_sale for update;
  if s.id is null then raise exception 'NOT_FOUND'; end if;
  if not exists (select 1 from public.businesses b where b.id = s.business_id and b.owner_id = auth.uid()) then raise exception 'OWNER_ONLY'; end if;
  if s.voided_at is not null then raise exception 'ALREADY_VOIDED'; end if;
  if s.session_id is not null then raise exception 'DAY_SUBMITTED'; end if;
  for it in select * from jsonb_array_elements(s.lines) loop
    update public.products set counter_sold = greatest(0, counter_sold - (it->>'qty')::numeric) where id = (it->>'product_id')::uuid;
  end loop;
  update public.parts_sales set voided_at = now(), void_reason = p_reason where id = s.id;
end $$;
revoke all on function public.parts_void(uuid, text) from public, anon;
grant execute on function public.parts_void(uuid, text) to authenticated;

-- 4. Receiving from a supplier ------------------------------------------------
create or replace function public.parts_receive(p_biz uuid, p_supplier uuid, p_lines jsonb, p_paid numeric, p_by text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare it jsonb; pr public.products; qty numeric; v_cost numeric; v_total numeric := 0; v_lines jsonb := '[]'::jsonb;
        frozen boolean; v_id uuid;
begin
  if not public.can_work_in(p_biz) then raise exception 'NOT_ALLOWED'; end if;
  -- A day waiting for approval is frozen: deliveries wait in `incoming`.
  frozen := exists (select 1 from public.stock_sessions where business_id = p_biz and status = 'submitted');
  for it in select * from jsonb_array_elements(p_lines) loop
    qty := (it->>'qty')::numeric;
    if qty is null or qty <= 0 then continue; end if;
    select * into pr from public.products where id = (it->>'product_id')::uuid and business_id = p_biz for update;
    if pr.id is null then raise exception 'NOT_FOUND'; end if;
    v_cost := coalesce((it->>'cost')::numeric, pr.cost, 0);
    if frozen then update public.products set incoming = coalesce(incoming, 0) + qty, cost = v_cost, profit = price - v_cost where id = pr.id;
    else update public.products set added = added + qty, cost = v_cost, profit = price - v_cost where id = pr.id; end if;
    v_lines := v_lines || jsonb_build_object('product_id', pr.id, 'name', pr.name, 'model', pr.model, 'qty', qty, 'cost', v_cost);
    v_total := v_total + qty * v_cost;
  end loop;
  insert into public.parts_deliveries (business_id, supplier_id, lines, total, paid, by_name)
  values (p_biz, p_supplier, v_lines, v_total, greatest(coalesce(p_paid, 0), 0), p_by) returning id into v_id;
  return v_id;
end $$;
revoke all on function public.parts_receive(uuid, uuid, jsonb, numeric, text) from public, anon;
grant execute on function public.parts_receive(uuid, uuid, jsonb, numeric, text) to authenticated;

-- 5. Daily close -------------------------------------------------------------
-- Submit: the counter sales since the last close are stamped to this day and
-- their totals frozen, so the count is checked against exactly these sales.
create or replace function public.parts_submit(p_session uuid, p_by text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.stock_sessions; v_totals jsonb;
begin
  select * into s from public.stock_sessions where id = p_session for update;
  if s.id is null then raise exception 'NOT_FOUND'; end if;
  if not public.can_work_in(s.business_id) then raise exception 'NOT_ALLOWED'; end if;
  if s.status = 'verified' then raise exception 'ALREADY_CLOSED'; end if;
  update public.parts_sales set session_id = s.id where business_id = s.business_id and session_id is null and voided_at is null;
  select jsonb_build_object(
    'cash',   coalesce(sum(total) filter (where payment = 'cash'), 0),
    'mobile', coalesce(sum(total) filter (where payment = 'mobile'), 0),
    'bank',   coalesce(sum(total) filter (where payment = 'bank'), 0),
    'credit', coalesce(sum(total) filter (where payment = 'credit'), 0),
    'profit', coalesce(sum(profit), 0),
    'count',  count(*),
    'per', coalesce((select jsonb_object_agg(pid, q) from (
              select l->>'product_id' as pid, sum((l->>'qty')::numeric) as q
              from public.parts_sales x, jsonb_array_elements(x.lines) l
              where x.session_id = s.id and x.voided_at is null group by 1) per), '{}'::jsonb))
  into v_totals from public.parts_sales where session_id = s.id and voided_at is null;
  -- What the counter says should be on the shelf for each counted part, kept for the reports.
  v_totals := v_totals || jsonb_build_object('expected', coalesce((
    select jsonb_object_agg(p.id::text, p.opening + p.added - coalesce((v_totals->'per'->>p.id::text)::numeric, 0))
    from public.products p where p.business_id = s.business_id and s.counts ? p.id::text), '{}'::jsonb));
  update public.stock_sessions set status = 'submitted', counter_totals = v_totals,
    total_calculated_sales = (v_totals->>'cash')::numeric + (v_totals->>'mobile')::numeric + (v_totals->>'bank')::numeric + (v_totals->>'credit')::numeric,
    total_calculated_profit = (v_totals->>'profit')::numeric,
    submitted_by_name = coalesce(p_by, submitted_by_name), submitted_at = now()
  where id = s.id;
  return v_totals;
end $$;
revoke all on function public.parts_submit(uuid, text) from public, anon;
grant execute on function public.parts_submit(uuid, text) to authenticated;

-- Verify (owner): stock rolls forward — counted parts open on their count,
-- the rest on what the counter says is left.
create or replace function public.parts_verify(p_session uuid, p_by text default null)
returns void language plpgsql security definer set search_path = public as $$
declare s public.stock_sessions; pr public.products; frozen numeric; counted jsonb;
begin
  select * into s from public.stock_sessions where id = p_session for update;
  if s.id is null then raise exception 'NOT_FOUND'; end if;
  if not exists (select 1 from public.businesses b where b.id = s.business_id and b.owner_id = auth.uid()) then raise exception 'OWNER_ONLY'; end if;
  if s.status <> 'submitted' then raise exception 'NOT_SUBMITTED'; end if;
  for pr in select * from public.products where business_id = s.business_id for update loop
    frozen := coalesce((s.counter_totals->'per'->>pr.id::text)::numeric, 0);
    counted := s.counts -> pr.id::text;
    update public.products set
      opening = case when counted is null or counted = 'null'::jsonb then pr.opening + pr.added - frozen else (counted #>> '{}')::numeric end,
      added = coalesce(pr.incoming, 0),
      incoming = 0,
      counter_sold = greatest(0, pr.counter_sold - frozen)
    where id = pr.id;
  end loop;
  update public.stock_sessions set status = 'verified', approved_by_name = coalesce(p_by, 'Owner'), approved_at = now() where id = s.id;
end $$;
revoke all on function public.parts_verify(uuid, text) from public, anon;
grant execute on function public.parts_verify(uuid, text) to authenticated;

-- 6. Public price list: bermione.com/<slug> ------------------------------------
create or replace function public.parts_public(p_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'name', b.name, 'city', b.city, 'slug', b.slug,
    'phone', coalesce(b.settings->'catalog'->>'phone', b.alerts_phone),
    'whatsapp', coalesce(b.settings->'catalog'->>'whatsapp', b.settings->'catalog'->>'phone', b.alerts_phone),
    'note', b.settings->'catalog'->>'note',
    'parts', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'cat', p.cat, 'model', p.model, 'variant', p.variant, 'price', p.price,
        'in_stock', (p.opening + p.added + coalesce(p.incoming, 0) - p.counter_sold) > 0)
        order by p.cat, p.name, p.model)
      from public.products p where p.business_id = b.id and coalesce(p.price, 0) > 0), '[]'::jsonb))
  from public.businesses b
  where lower(b.slug) = lower(p_slug) and b.type = 'parts' and coalesce((b.settings->'catalog'->>'public')::boolean, false);
$$;
revoke all on function public.parts_public(text) from public;
grant execute on function public.parts_public(text) to anon, authenticated;

-- Owner sets the link name (letters, numbers, dashes; not an app page).
create or replace function public.parts_set_slug(p_biz uuid, p_slug text)
returns text language plpgsql security definer set search_path = public as $$
declare v text := lower(btrim(p_slug));
begin
  if not exists (select 1 from public.businesses b where b.id = p_biz and b.owner_id = auth.uid()) then raise exception 'OWNER_ONLY'; end if;
  if v !~ '^[a-z0-9][a-z0-9-]{1,40}$' then raise exception 'BAD_SLUG'; end if;
  if v = any (array['home','stock','close','money','reports','manage','pricing','help','legal','hq','book','q','r','s','ai','staff',
                    'business','approval','diff','bookings','clients','services','payouts','login','signup','set-password','api',
                    'assets','icons','admin','www','app','sell','parts','customers','suppliers','catalogue','onboarding']) then raise exception 'RESERVED'; end if;
  if exists (select 1 from public.businesses where lower(slug) = v and id <> p_biz) then raise exception 'TAKEN'; end if;
  update public.businesses set slug = v where id = p_biz;
  return v;
end $$;
revoke all on function public.parts_set_slug(uuid, text) from public, anon;
grant execute on function public.parts_set_slug(uuid, text) to authenticated;

-- Check
select
  (select count(*) from information_schema.columns where table_name = 'products' and column_name = 'counter_sold') as products_ready,
  to_regclass('public.parts_sales') as sales_table,
  to_regprocedure('public.parts_sell(uuid,jsonb,text,uuid,text)') as sell_fn;
