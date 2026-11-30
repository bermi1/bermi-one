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

-- Check
select to_regclass('public.parts_stock_in') as stock_in_table,
       to_regprocedure('public.parts_close_week(uuid,text)') as weekly_close,
       to_regprocedure('public.parts_receive(uuid,uuid,jsonb,numeric,text,boolean)') as receive_fn;
