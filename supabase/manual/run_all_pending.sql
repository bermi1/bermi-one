-- Bermi One — everything waiting to be run, in one go.
-- Supabase → SQL Editor → New query → paste all of this → Run.
-- Safe to run more than once.

-- =========================================================================
-- 1. Closings: reopen / delete / restart a verified day
--    (the app does the work; reopening clears who approved it, so these
--    two columns must accept empty values — harmless if they already do)
-- =========================================================================
alter table public.stock_sessions alter column approved_by_name drop not null;
alter table public.stock_sessions alter column approved_at drop not null;

-- =========================================================================
-- 2. Bermi AI (Claude) — usage counter and key storage
-- =========================================================================

create table if not exists public.ai_usage (
  owner_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  questions integer not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  primary key (owner_id, day)
);
alter table public.ai_usage enable row level security;
drop policy if exists ai_usage_own on public.ai_usage;
create policy ai_usage_own on public.ai_usage for select using (owner_id = (select auth.uid()) or (select public.is_platform_admin()));

-- One more question for this account today (called by the ask-ai function).
create or replace function public.ai_count(p_owner uuid, p_day date, p_in bigint, p_out bigint)
returns void language sql security definer set search_path = public as $$
  insert into public.ai_usage (owner_id, day, questions, input_tokens, output_tokens)
  values (p_owner, p_day, 1, p_in, p_out)
  on conflict (owner_id, day) do update
    set questions = ai_usage.questions + 1,
        input_tokens = ai_usage.input_tokens + excluded.input_tokens,
        output_tokens = ai_usage.output_tokens + excluded.output_tokens;
$$;
revoke all on function public.ai_count(uuid, date, bigint, bigint) from public, anon, authenticated;

-- The key, for the function only (service role).
create or replace function public.ai_config() returns jsonb
language sql security definer set search_path = public as $$
  select jsonb_build_object('api_key', (select decrypted_secret from vault.decrypted_secrets where name = 'ai_api_key'));
$$;
revoke all on function public.ai_config() from public, anon, authenticated;

-- HQ saves the key (write-only: nothing comes back but whether one is set).
create or replace function public.hq_set_ai_config(p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_platform_admin() then raise exception 'NOT_ALLOWED'; end if;
  if coalesce(btrim(p_key), '') = '' then raise exception 'EMPTY_KEY'; end if;
  select id into v_id from vault.secrets where name = 'ai_api_key';
  if v_id is null then perform vault.create_secret(btrim(p_key), 'ai_api_key');
  else perform vault.update_secret(v_id, btrim(p_key)); end if;
  return jsonb_build_object('key_set', true);
end $$;
revoke all on function public.hq_set_ai_config(text) from public, anon;
grant execute on function public.hq_set_ai_config(text) to authenticated;

-- HQ: is a key set, and who used how much in the last 7 days.
create or replace function public.hq_ai_overview() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'NOT_ALLOWED'; end if;
  return jsonb_build_object(
    'key_set', exists (select 1 from vault.secrets where name = 'ai_api_key'),
    'usage', coalesce((select jsonb_agg(row_to_json(t) order by t.day desc, t.questions desc) from (
      select u.day, u.questions, u.input_tokens, u.output_tokens, coalesce(p.full_name, '') as owner_name
      from public.ai_usage u left join public.profiles p on p.id = u.owner_id
      where u.day >= current_date - 7) t), '[]'::jsonb));
end $$;
revoke all on function public.hq_ai_overview() from public, anon;
grant execute on function public.hq_ai_overview() to authenticated;

-- =========================================================================
-- 3. Undo a stock transfer between businesses
-- =========================================================================

alter table public.stock_transfers add column if not exists undone_at timestamptz;
alter table public.stock_transfers add column if not exists undone_by text;

create or replace function public.undo_stock_transfer(p_id uuid, p_by text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  t public.stock_transfers;
  it jsonb;
  qty numeric;
  rp public.products;      -- the receiver's product
  sp public.products;      -- the sender's product
  r_sub public.stock_sessions;
  s_sub public.stock_sessions;
  shelf numeric;
  c jsonb;
  from_name text;
  to_name text;
  summary text := '';
begin
  select * into t from public.stock_transfers where id = p_id for update;
  if t.id is null then raise exception 'NOT_FOUND'; end if;
  if t.undone_at is not null then raise exception 'ALREADY_UNDONE'; end if;
  if not (public.can_work_in(t.from_business) or public.can_work_in(t.to_business)) then raise exception 'NOT_ALLOWED'; end if;

  select name into from_name from public.businesses where id = t.from_business;
  select name into to_name from public.businesses where id = t.to_business;
  -- A day waiting for review is frozen: movements park in `incoming`, as transfer_stock does.
  select * into r_sub from public.stock_sessions where business_id = t.to_business and status = 'submitted' order by session_date desc limit 1;
  select * into s_sub from public.stock_sessions where business_id = t.from_business and status = 'submitted' order by session_date desc limit 1;

  -- First check the receiver still has every item; change nothing unless all can go back.
  for it in select * from jsonb_array_elements(t.items) loop
    qty := (it->>'qty')::numeric;
    select * into rp from public.products where id = (it->>'to_product_id')::uuid and business_id = t.to_business;
    if rp.id is null then raise exception 'NOT_ENOUGH:%:0', it->>'name'; end if;
    if r_sub.id is not null then
      c := r_sub.counts -> rp.id::text;
      shelf := (case when c is null or c = 'null'::jsonb then rp.opening + rp.added else (c #>> '{}')::numeric end) + coalesce(rp.incoming, 0);
    else
      shelf := rp.opening + rp.added;
    end if;
    if shelf < qty then raise exception 'NOT_ENOUGH:%:%', rp.name, greatest(shelf, 0); end if;
  end loop;

  for it in select * from jsonb_array_elements(t.items) loop
    qty := (it->>'qty')::numeric;
    if r_sub.id is not null then
      update public.products set incoming = coalesce(incoming, 0) - qty where id = (it->>'to_product_id')::uuid;
    else
      update public.products set added = added - qty where id = (it->>'to_product_id')::uuid;
    end if;
    select * into sp from public.products where id = (it->>'product_id')::uuid and business_id = t.from_business;
    if sp.id is not null then
      if s_sub.id is not null then
        update public.products set incoming = coalesce(incoming, 0) + qty where id = sp.id;
      else
        update public.products set added = added + qty where id = sp.id;
      end if;
    end if;
    summary := summary || case when summary = '' then '' else ', ' end || qty::text || ' × ' || (it->>'name');
  end loop;

  insert into public.ledger_entries (business_id, kind, label, amount, account, who_name)
  values (t.from_business, 'stock', 'Transfer undone — ' || summary || ' back from ' || coalesce(to_name, 'other business'), 0, 'cash', p_by),
         (t.to_business, 'stock', 'Transfer undone — ' || summary || ' returned to ' || coalesce(from_name, 'other business'), 0, 'cash', p_by);

  update public.stock_transfers set undone_at = now(), undone_by = p_by where id = t.id;
end $$;

revoke all on function public.undo_stock_transfer(uuid, text) from public, anon;
grant execute on function public.undo_stock_transfer(uuid, text) to authenticated;

-- =========================================================================
-- 4. Unbanked (held) money and staff-debt repayments
-- =========================================================================
-- 1. A fourth account: money someone holds after a closing, not yet in cash, mobile or bank.
alter table public.accounts add column if not exists held numeric not null default 0;

-- 2. The person a cash-book line is about (who holds the money, who repaid a debt).
alter table public.ledger_entries add column if not exists party text;

-- 3. Allow the new account and kinds wherever a check constraint limits them.
do $$
declare r record;
begin
  for r in
    select conname, pg_get_constraintdef(oid) as def
    from pg_constraint
    where conrelid = 'public.ledger_entries'::regclass and contype = 'c'
  loop
    if r.def ilike '%account%' or r.def ilike '%kind%' then
      execute format('alter table public.ledger_entries drop constraint %I', r.conname);
    end if;
  end loop;
end $$;

-- The new lists keep every value already in use, so existing rows never block this.
do $$
declare accts text; kinds text;
begin
  select string_agg(quote_literal(v), ', ') into accts from (
    select unnest(array['cash', 'mobile', 'bank', 'held']) as v
    union select distinct account from public.ledger_entries where account is not null) x;
  select string_agg(quote_literal(v), ', ') into kinds from (
    select unnest(array['sale', 'purchase', 'expense', 'payment', 'withdrawal', 'loss', 'stock', 'debt', 'transfer', 'held', 'settle', 'repaid', 'credit', 'credit_paid']) as v
    union select distinct kind from public.ledger_entries where kind is not null) x;
  execute format('alter table public.ledger_entries add constraint ledger_entries_account_check check (account in (%s))', accts);
  execute format('alter table public.ledger_entries add constraint ledger_entries_kind_check check (kind in (%s))', kinds);
end $$;

create index if not exists ledger_entries_party_idx on public.ledger_entries (business_id, kind) where party is not null;


-- =========================================================================
-- 5. Cash book correction: expenses, losses and staff debt were taken off cash twice
--    (adds one 'sales paid out or owed' line per past closing; safe to re-run)
-- =========================================================================
do $$
declare
  b record;
  v_before numeric;
  v_after numeric;
  v_total numeric;
begin
  for b in
    select distinct l.business_id
    from public.ledger_entries l
    join public.stock_sessions s on s.id = l.session_id and s.status = 'verified'
    where l.kind in ('expense', 'loss', 'debt', 'credit') and l.account = 'cash' and l.amount < 0
  loop
    select cash into v_before from public.accounts where business_id = b.business_id;

    with missing as (
      select l.session_id, min(l.created_at) as at, -sum(l.amount) as amount
      from public.ledger_entries l
      join public.stock_sessions s on s.id = l.session_id and s.status = 'verified'
      where l.business_id = b.business_id
        and l.kind in ('expense', 'loss', 'debt', 'credit') and l.account = 'cash' and l.amount < 0
        and not exists (
          select 1 from public.ledger_entries x
          where x.session_id = l.session_id and x.label like '%— sales paid out or owed')
      group by l.session_id
    ), ins as (
      insert into public.ledger_entries (business_id, kind, label, amount, account, who_name, session_id, created_at)
      select b.business_id, 'sale',
             'Closing ' || extract(day from s.session_date)::int || ' ' || to_char(s.session_date, 'Mon') || ' — sales paid out or owed',
             m.amount, 'cash', 'Correction', m.session_id, m.at
      from missing m join public.stock_sessions s on s.id = m.session_id
      returning amount
    )
    select coalesce(sum(amount), 0) into v_total from ins;

    -- Raise the balance, unless a trigger on the cash book already did.
    select cash into v_after from public.accounts where business_id = b.business_id;
    if v_total > 0 and v_after = v_before then
      update public.accounts set cash = cash + v_total where business_id = b.business_id;
    end if;
    raise notice 'business %: added % to cash', b.business_id, v_total;
  end loop;
end $$;


-- =========================================================================
-- 6. Spare parts module (business type 'parts') — Wakwetu Spare Parts
-- =========================================================================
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


-- =========================================================================
-- 7. Business websites (bermione.com/<name>) and website orders
-- =========================================================================
-- Business websites at bermione.com/<name> — for every business type.
--   Spare parts shops and bars: a product listing / menu customers order from.
--   Barbershops: services and prices, with a Book button.
-- An order is saved in Bermi One (Orders screen) AND sent to the shop's WhatsApp.
-- The shop's logo and cover photo live in the public storage bucket 'shop-media'.
-- Supabase → SQL Editor → New query → paste → Run. Safe to run more than once.
-- Run spare_parts_module.sql first (it adds businesses.slug and parts_set_slug).

-- 1. Orders from the website -------------------------------------------------
create table if not exists public.shop_orders (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  ref text not null,                                  -- short code the customer quotes, e.g. 7KQ2M
  customer_name text not null,
  customer_phone text not null,
  delivery text not null default 'pickup' check (delivery in ('pickup', 'delivery')),
  address text,
  note text,
  lines jsonb not null default '[]'::jsonb,           -- [{product_id, name, model, variant, qty, price}]
  total numeric not null default 0,
  status text not null default 'new' check (status in ('new', 'confirmed', 'done', 'cancelled')),
  sale_id uuid,                                       -- the counter sale it became (spare parts)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists shop_orders_biz on public.shop_orders (business_id, created_at desc);
create index if not exists shop_orders_open on public.shop_orders (business_id) where status in ('new', 'confirmed');
create index if not exists shop_orders_phone on public.shop_orders (customer_phone, created_at desc);

alter table public.shop_orders enable row level security;
drop policy if exists shop_orders_rw on public.shop_orders;
create policy shop_orders_rw on public.shop_orders for all
  using (public.can_work_in(business_id)) with check (public.can_work_in(business_id));

-- 2. What the website shows (no costs, no quantities, ever) -------------------
create or replace function public.shop_public(p_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', b.id, 'name', b.name, 'type', b.type, 'city', b.city, 'slug', b.slug, 'country_code', b.country_code,
    'phone',    coalesce(nullif(b.settings->'catalog'->>'phone', ''), nullif(b.settings->>'public_phone', ''), b.alerts_phone),
    'whatsapp', coalesce(nullif(b.settings->'catalog'->>'whatsapp', ''), nullif(b.settings->'catalog'->>'phone', ''), nullif(b.settings->>'public_phone', ''), b.alerts_phone),
    'site', coalesce(b.settings->'catalog', '{}'::jsonb) - 'public',
    'hours', b.settings->'hours',
    'items', case when b.type in ('parts', 'bar') then coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', p.id, 'name', p.name, 'cat', p.cat, 'model', p.model, 'variant', p.variant, 'unit', p.unit, 'price', p.price,
          'in_stock', case when b.type = 'parts' then (p.opening + p.added + coalesce(p.incoming, 0) - coalesce(p.counter_sold, 0)) > 0 end)
          order by p.cat, p.sort_order, p.name, p.model)
      from public.products p where p.business_id = b.id and coalesce(p.price, 0) > 0), '[]'::jsonb) else '[]'::jsonb end)
  from public.businesses b
  where b.slug is not null and lower(b.slug) = lower(btrim(p_slug))
    and coalesce((b.settings->'catalog'->>'public')::boolean, false)
    and not coalesce(b.suspended, false);
$$;
revoke all on function public.shop_public(text) from public;
grant execute on function public.shop_public(text) to anon, authenticated;

-- 3. Placing an order (anyone with the link) ---------------------------------
-- Prices are taken from the shop's own list, never from the browser.
create or replace function public.shop_order(p_slug text, p_lines jsonb, p_name text, p_phone text,
  p_delivery text default 'pickup', p_address text default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b public.businesses; it jsonb; pr public.products; qty numeric;
  v_lines jsonb := '[]'::jsonb; v_total numeric := 0; v_ref text; v_phone text; v_id uuid;
begin
  select * into b from public.businesses
   where slug is not null and lower(slug) = lower(btrim(p_slug))
     and coalesce((settings->'catalog'->>'public')::boolean, false) and not coalesce(suspended, false);
  if b.id is null then raise exception 'NOT_FOUND'; end if;
  if b.type not in ('parts', 'bar') then raise exception 'NO_ORDERS'; end if;
  if length(btrim(coalesce(p_name, ''))) < 2 then raise exception 'NAME_NEEDED'; end if;
  v_phone := regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g');
  if length(regexp_replace(v_phone, '[^0-9]', '', 'g')) < 9 then raise exception 'PHONE_NEEDED'; end if;
  if coalesce(p_delivery, 'pickup') not in ('pickup', 'delivery') then raise exception 'BAD_DELIVERY'; end if;
  if p_delivery = 'delivery' and length(btrim(coalesce(p_address, ''))) < 3 then raise exception 'ADDRESS_NEEDED'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'EMPTY'; end if;
  if jsonb_array_length(p_lines) > 60 then raise exception 'TOO_MANY'; end if;
  -- A little protection from someone flooding a shop with fake orders.
  if (select count(*) from public.shop_orders where business_id = b.id and customer_phone = v_phone and created_at > now() - interval '10 minutes') >= 5
     or (select count(*) from public.shop_orders where business_id = b.id and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'SLOW_DOWN';
  end if;

  for it in select * from jsonb_array_elements(p_lines) loop
    qty := floor(coalesce((it->>'qty')::numeric, 0));
    if qty <= 0 then continue; end if;
    if qty > 999 then raise exception 'BAD_QTY'; end if;
    select * into pr from public.products where id = (it->>'product_id')::uuid and business_id = b.id and coalesce(price, 0) > 0;
    if pr.id is null then raise exception 'NOT_FOUND_ITEM'; end if;
    v_lines := v_lines || jsonb_build_object('product_id', pr.id, 'name', pr.name, 'model', pr.model, 'variant', pr.variant, 'qty', qty, 'price', pr.price);
    v_total := v_total + qty * pr.price;
  end loop;
  if jsonb_array_length(v_lines) = 0 then raise exception 'EMPTY'; end if;

  v_ref := upper(translate(substr(md5(random()::text || clock_timestamp()::text), 1, 5), '01', 'XY'));
  insert into public.shop_orders (business_id, ref, customer_name, customer_phone, delivery, address, note, lines, total)
  values (b.id, v_ref, left(btrim(p_name), 80), left(v_phone, 20), coalesce(p_delivery, 'pickup'),
          nullif(left(btrim(coalesce(p_address, '')), 200), ''), nullif(left(btrim(coalesce(p_note, '')), 300), ''), v_lines, v_total)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'ref', v_ref, 'total', v_total, 'lines', v_lines);
end $$;
revoke all on function public.shop_order(text, jsonb, text, text, text, text, text) from public;
grant execute on function public.shop_order(text, jsonb, text, text, text, text, text) to anon, authenticated;

-- 4. Link names: 'orders' and 'site' are app pages now --------------------------
create or replace function public.parts_set_slug(p_biz uuid, p_slug text)
returns text language plpgsql security definer set search_path = public as $$
declare v text := lower(btrim(p_slug));
begin
  if not exists (select 1 from public.businesses b where b.id = p_biz and b.owner_id = auth.uid()) then raise exception 'OWNER_ONLY'; end if;
  if v !~ '^[a-z0-9][a-z0-9-]{1,40}$' then raise exception 'BAD_SLUG'; end if;
  if v = any (array['home','stock','close','money','reports','manage','pricing','help','legal','hq','book','q','r','s','ai','staff',
                    'business','approval','diff','bookings','clients','services','payouts','login','signup','set-password','api',
                    'assets','icons','admin','www','app','sell','parts','customers','suppliers','catalogue','onboarding',
                    'orders','site','shop','website']) then raise exception 'RESERVED'; end if;
  if exists (select 1 from public.businesses where lower(slug) = v and id <> p_biz) then raise exception 'TAKEN'; end if;
  update public.businesses set slug = v where id = p_biz;
  return v;
end $$;
revoke all on function public.parts_set_slug(uuid, text) from public, anon;
grant execute on function public.parts_set_slug(uuid, text) to authenticated;

-- 5. Logo and cover photo: public bucket 'shop-media' ---------------------------
-- Files live at <business id>/<name>. Anyone can view; only the owner uploads.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('shop-media', 'shop-media', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = 2097152, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists shop_media_read on storage.objects;
create policy shop_media_read on storage.objects for select using (bucket_id = 'shop-media');
drop policy if exists shop_media_write on storage.objects;
create policy shop_media_write on storage.objects for insert to authenticated with check (
  bucket_id = 'shop-media' and exists (select 1 from public.businesses b where b.id::text = (storage.foldername(name))[1] and b.owner_id = auth.uid()));
drop policy if exists shop_media_update on storage.objects;
create policy shop_media_update on storage.objects for update to authenticated using (
  bucket_id = 'shop-media' and exists (select 1 from public.businesses b where b.id::text = (storage.foldername(name))[1] and b.owner_id = auth.uid()));
drop policy if exists shop_media_delete on storage.objects;
create policy shop_media_delete on storage.objects for delete to authenticated using (
  bucket_id = 'shop-media' and exists (select 1 from public.businesses b where b.id::text = (storage.foldername(name))[1] and b.owner_id = auth.uid()));


-- =========================================================================
-- 8. Spare parts: stock in by staff, weekly stock close by the owner
-- =========================================================================
-- Spare parts: staff record arriving stock, the owner closes the stock weekly.
--   * Stock in: staff (and the owner, when at the shop) record what ARRIVED — that
--     raises stock. The owner can also record what they BOUGHT / SENT — that does
--     not change stock; the weekly close compares the two item by item.
--   * Weekly close (owner only): one step that locks the week's sales, keeps a
--     permanent report (opening, added, sold, expected, counted, missing, sales,
--     profit) and opens the next week on the count.
-- Supabase → SQL Editor → New query → paste → Run. Safe to run more than once.
-- Run spare_parts_module.sql first.

-- 1. Stock in ------------------------------------------------------------------
create table if not exists public.parts_stock_in (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  kind text not null check (kind in ('arrived', 'sent')),
  by_name text,
  by_role text not null default 'staff' check (by_role in ('owner', 'staff')),
  supplier_id uuid references public.parts_suppliers(id) on delete set null,
  note text,
  lines jsonb not null default '[]'::jsonb,          -- [{product_id, name, model, variant, qty}]
  session_id uuid references public.stock_sessions(id) on delete set null,  -- the weekly close it belongs to
  created_at timestamptz not null default now()
);
create index if not exists parts_stock_in_biz on public.parts_stock_in (business_id, created_at desc);
create index if not exists parts_stock_in_open on public.parts_stock_in (business_id) where session_id is null;
alter table public.parts_stock_in enable row level security;
drop policy if exists parts_stock_in_rw on public.parts_stock_in;
create policy parts_stock_in_rw on public.parts_stock_in for all
  using (public.can_work_in(business_id)) with check (public.can_work_in(business_id));

create or replace function public.parts_stock_in_add(p_biz uuid, p_kind text, p_lines jsonb, p_note text default null,
  p_by text default null, p_supplier uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  it jsonb; pr public.products; qty numeric; v_lines jsonb := '[]'::jsonb; v_owner boolean; frozen boolean; v_id uuid;
begin
  if not public.can_work_in(p_biz) then raise exception 'NOT_ALLOWED'; end if;
  if p_kind not in ('arrived', 'sent') then raise exception 'BAD_KIND'; end if;
  v_owner := exists (select 1 from public.businesses b where b.id = p_biz and b.owner_id = auth.uid());
  if p_kind = 'sent' and not v_owner then raise exception 'OWNER_ONLY'; end if;
  frozen := exists (select 1 from public.stock_sessions where business_id = p_biz and status = 'submitted');
  for it in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    qty := (it->>'qty')::numeric;
    if qty is null or qty <= 0 then continue; end if;
    if qty > 100000 then raise exception 'BAD_QTY'; end if;
    select * into pr from public.products where id = (it->>'product_id')::uuid and business_id = p_biz for update;
    if pr.id is null then raise exception 'NOT_FOUND'; end if;
    if p_kind = 'arrived' then
      if frozen then update public.products set incoming = coalesce(incoming, 0) + qty where id = pr.id;
      else update public.products set added = added + qty where id = pr.id; end if;
    end if;
    v_lines := v_lines || jsonb_build_object('product_id', pr.id, 'name', pr.name, 'model', pr.model, 'variant', pr.variant, 'qty', qty);
  end loop;
  if jsonb_array_length(v_lines) = 0 then raise exception 'EMPTY'; end if;
  insert into public.parts_stock_in (business_id, kind, by_name, by_role, supplier_id, note, lines)
  values (p_biz, p_kind, p_by, case when v_owner then 'owner' else 'staff' end, p_supplier, nullif(btrim(coalesce(p_note, '')), ''), v_lines)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.parts_stock_in_add(uuid, text, jsonb, text, text, uuid) from public, anon;
grant execute on function public.parts_stock_in_add(uuid, text, jsonb, text, text, uuid) to authenticated;

-- 2. Buying from a supplier: optionally "staff will confirm it arrived" -----------
-- Replaces the 5-argument version (same name, one more argument with a default).
drop function if exists public.parts_receive(uuid, uuid, jsonb, numeric, text);
create or replace function public.parts_receive(p_biz uuid, p_supplier uuid, p_lines jsonb, p_paid numeric, p_by text default null, p_arrived boolean default true)
returns uuid language plpgsql security definer set search_path = public as $$
declare it jsonb; pr public.products; qty numeric; v_cost numeric; v_total numeric := 0; v_lines jsonb := '[]'::jsonb;
        v_stock jsonb := '[]'::jsonb; frozen boolean; v_id uuid; v_owner boolean;
begin
  if not public.can_work_in(p_biz) then raise exception 'NOT_ALLOWED'; end if;
  v_owner := exists (select 1 from public.businesses b where b.id = p_biz and b.owner_id = auth.uid());
  frozen := exists (select 1 from public.stock_sessions where business_id = p_biz and status = 'submitted');
  for it in select * from jsonb_array_elements(p_lines) loop
    qty := (it->>'qty')::numeric;
    if qty is null or qty <= 0 then continue; end if;
    select * into pr from public.products where id = (it->>'product_id')::uuid and business_id = p_biz for update;
    if pr.id is null then raise exception 'NOT_FOUND'; end if;
    v_cost := coalesce((it->>'cost')::numeric, pr.cost, 0);
    update public.products set cost = v_cost, profit = price - v_cost where id = pr.id;
    if coalesce(p_arrived, true) then
      if frozen then update public.products set incoming = coalesce(incoming, 0) + qty where id = pr.id;
      else update public.products set added = added + qty where id = pr.id; end if;
    end if;
    v_lines := v_lines || jsonb_build_object('product_id', pr.id, 'name', pr.name, 'model', pr.model, 'qty', qty, 'cost', v_cost);
    v_stock := v_stock || jsonb_build_object('product_id', pr.id, 'name', pr.name, 'model', pr.model, 'variant', pr.variant, 'qty', qty);
    v_total := v_total + qty * v_cost;
  end loop;
  insert into public.parts_deliveries (business_id, supplier_id, lines, total, paid, by_name)
  values (p_biz, p_supplier, v_lines, v_total, greatest(coalesce(p_paid, 0), 0), p_by) returning id into v_id;
  -- Every arrival and every "sent" goes in the stock-in log, so the week can be compared.
  if jsonb_array_length(v_stock) > 0 then
    insert into public.parts_stock_in (business_id, kind, by_name, by_role, supplier_id, note, lines)
    values (p_biz, case when coalesce(p_arrived, true) then 'arrived' else 'sent' end, p_by,
            case when v_owner then 'owner' else 'staff' end, p_supplier, 'supplier delivery', v_stock);
  end if;
  return v_id;
end $$;
revoke all on function public.parts_receive(uuid, uuid, jsonb, numeric, text, boolean) from public, anon;
grant execute on function public.parts_receive(uuid, uuid, jsonb, numeric, text, boolean) to authenticated;

-- 3. The weekly close (owner) ------------------------------------------------------
create or replace function public.parts_close_week(p_session uuid, p_by text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.stock_sessions; v_from timestamptz; v_rows jsonb; v_week jsonb; v_tot jsonb;
begin
  select * into s from public.stock_sessions where id = p_session;
  if s.id is null then raise exception 'NOT_FOUND'; end if;
  if not exists (select 1 from public.businesses b where b.id = s.business_id and b.owner_id = auth.uid()) then raise exception 'OWNER_ONLY'; end if;
  if s.status = 'verified' then raise exception 'ALREADY_CLOSED'; end if;

  -- a) lock the week's counter sales and their totals
  perform public.parts_submit(p_session, p_by);
  select * into s from public.stock_sessions where id = p_session;
  select max(approved_at) into v_from from public.stock_sessions where business_id = s.business_id and status = 'verified';

  -- b) this week's stock-in entries belong to this close
  update public.parts_stock_in set session_id = s.id where business_id = s.business_id and session_id is null;

  -- c) the permanent report, one row per part
  with log as (
    select (l->>'product_id') as pid,
           sum(case when i.kind = 'arrived' then (l->>'qty')::numeric else 0 end) as arrived,
           sum(case when i.kind = 'arrived' and i.by_role = 'staff' then (l->>'qty')::numeric else 0 end) as arrived_staff,
           sum(case when i.kind = 'arrived' and i.by_role = 'owner' then (l->>'qty')::numeric else 0 end) as arrived_owner,
           sum(case when i.kind = 'sent' then (l->>'qty')::numeric else 0 end) as sent
    from public.parts_stock_in i, jsonb_array_elements(i.lines) l
    where i.session_id = s.id group by 1
  ), r as (
    select p.id, p.name, p.cat, p.model, p.variant, p.price, coalesce(p.cost, 0) as cost,
           p.opening, p.added,
           coalesce((s.counter_totals->'per'->>p.id::text)::numeric, 0) as sold,
           p.opening + p.added - coalesce((s.counter_totals->'per'->>p.id::text)::numeric, 0) as expected,
           case when s.counts ? p.id::text and jsonb_typeof(s.counts->p.id::text) = 'number' then (s.counts->>p.id::text)::numeric end as counted,
           coalesce(g.arrived_staff, 0) as arrived_staff, coalesce(g.arrived_owner, 0) as arrived_owner, coalesce(g.sent, 0) as sent
    from public.products p left join log g on g.pid = p.id::text
    where p.business_id = s.business_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'name', name, 'cat', cat, 'model', model, 'variant', variant, 'price', price, 'cost', cost,
           'opening', opening, 'added', added, 'sold', sold, 'expected', expected, 'counted', counted,
           'diff', case when counted is null then null else counted - expected end,
           'arrived_staff', arrived_staff, 'arrived_owner', arrived_owner, 'sent', sent)
           order by cat, name, model), '[]'::jsonb),
         jsonb_build_object(
           'from', v_from, 'to', now(),
           'parts_counted', count(counted),
           'added_qty', coalesce(sum(added), 0), 'added_value', coalesce(sum(added * cost), 0),
           'sold_qty', coalesce(sum(sold), 0),
           'missing_qty', coalesce(sum(case when counted < expected then expected - counted else 0 end), 0),
           'missing_value', coalesce(sum(case when counted < expected then (expected - counted) * price else 0 end), 0),
           'over_qty', coalesce(sum(case when counted > expected then counted - expected else 0 end), 0),
           'stock_qty', coalesce(sum(greatest(coalesce(counted, expected), 0)), 0),
           'stock_cost', coalesce(sum(greatest(coalesce(counted, expected), 0) * cost), 0),
           'stock_price', coalesce(sum(greatest(coalesce(counted, expected), 0) * price), 0),
           'sent_vs_arrived', coalesce(sum(case when sent > 0 and sent <> arrived_staff + arrived_owner then 1 else 0 end), 0))
    into v_rows, v_week
  from r;

  v_tot := coalesce(s.counter_totals, '{}'::jsonb) || jsonb_build_object('rows', v_rows, 'week', v_week);
  update public.stock_sessions set counter_totals = v_tot where id = s.id;

  -- d) next week opens on the count (uncounted parts on what is expected)
  perform public.parts_verify(p_session, p_by);
  return v_tot;
end $$;
revoke all on function public.parts_close_week(uuid, text) from public, anon;
grant execute on function public.parts_close_week(uuid, text) to authenticated;

-- 4. 'stock-in' is an app page, not a shop link --------------------------------------
create or replace function public.parts_set_slug(p_biz uuid, p_slug text)
returns text language plpgsql security definer set search_path = public as $$
declare v text := lower(btrim(p_slug));
begin
  if not exists (select 1 from public.businesses b where b.id = p_biz and b.owner_id = auth.uid()) then raise exception 'OWNER_ONLY'; end if;
  if v !~ '^[a-z0-9][a-z0-9-]{1,40}$' then raise exception 'BAD_SLUG'; end if;
  if v = any (array['home','stock','close','money','reports','manage','pricing','help','legal','hq','book','q','r','s','ai','staff',
                    'business','approval','diff','bookings','clients','services','payouts','login','signup','set-password','api',
                    'assets','icons','admin','www','app','sell','parts','customers','suppliers','catalogue','onboarding',
                    'orders','site','shop','website','stock-in']) then raise exception 'RESERVED'; end if;
  if exists (select 1 from public.businesses where lower(slug) = v and id <> p_biz) then raise exception 'TAKEN'; end if;
  update public.businesses set slug = v where id = p_biz;
  return v;
end $$;
revoke all on function public.parts_set_slug(uuid, text) from public, anon;
grant execute on function public.parts_set_slug(uuid, text) to authenticated;


-- =========================================================================
-- Check: all four values below should be filled in (not null / 1).
-- =========================================================================
select to_regclass('public.ai_usage') as ai_usage_table,
       to_regprocedure('public.undo_stock_transfer(uuid,text)') as undo_transfer_function,
       (select count(*) from information_schema.columns where table_name = 'accounts' and column_name = 'held') as accounts_held,
       (select count(*) from information_schema.columns where table_name = 'ledger_entries' and column_name = 'party') as ledger_party;

-- Optional, separate files (they delete old data, run only if you want):
--   free_tier_cleanup.sql   — frees database space (old logs, duplicate indexes)
--   remove_shop_module.sql  — drops the empty shop tables
