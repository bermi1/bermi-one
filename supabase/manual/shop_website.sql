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

-- Check
select to_regclass('public.shop_orders') as orders_table,
       to_regprocedure('public.shop_order(text,jsonb,text,text,text,text,text)') as order_fn,
       (select public from storage.buckets where id = 'shop-media') as media_bucket_public;
