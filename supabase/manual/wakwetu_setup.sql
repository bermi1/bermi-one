-- Wakwetu Spare Parts: account setup.
-- 1. Wakwetu signs up at bermione.com with their own email and password.
-- 2. Put that email on the line marked >>> below.
-- 3. Supabase -> SQL Editor -> New query -> paste -> Run.
-- Creates (or reuses) their spare parts shop, opens bermione.com/wakwetu and
-- loads all 134 parts from the Wakwetu sheet: stock, buying price and selling
-- price exactly as in the sheet. Safe to run more than once: parts already
-- there are left alone. Needs spare_parts_module.sql to have been run first.

do $$
declare
  v_email text := 'WAKWETU-EMAIL-HERE';   -- >>> their sign-up email
  v_uid uuid; v_biz uuid; v_added int;
begin
  if to_regclass('public.parts_sales') is null then
    raise exception 'Run spare_parts_module.sql first.';
  end if;
  select id into v_uid from auth.users where lower(email) = lower(btrim(v_email));
  if v_uid is null then
    raise exception 'No account with the email %. Wakwetu must sign up at bermione.com first, then run this again.', v_email;
  end if;

  -- Their shop: an existing spare parts business, or one already named Wakwetu, or a new one.
  select id into v_biz from public.businesses
  where owner_id = v_uid and (type = 'parts' or name ilike '%wakwetu%')
  order by (type = 'parts') desc, sort_order
  limit 1;
  if v_biz is null then
    insert into public.businesses (owner_id, name, type, country_code, answers, sort_order)
    values (v_uid, 'Wakwetu Spare Parts', 'parts', 'TZ', '{}'::jsonb,
            (select count(*) from public.businesses where owner_id = v_uid))
    returning id into v_biz;
  end if;
  if not exists (select 1 from public.accounts where business_id = v_biz) then
    insert into public.accounts (business_id, cash, mobile, bank) values (v_biz, 0, 0, 0);
  end if;

  update public.businesses set
    type = 'parts',
    slug = case when exists (select 1 from public.businesses o where lower(o.slug) = 'wakwetu' and o.id <> v_biz) then slug else 'wakwetu' end,
    settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{catalog}',
                 coalesce(settings->'catalog', '{}'::jsonb) || '{"public": true}'::jsonb)
  where id = v_biz;

  update public.profiles set onboarded = true, active_business_id = v_biz where id = v_uid;

  -- The parts, from the sheet.
  insert into public.products (business_id, name, cat, model, variant, unit, icon, opening, added, incoming, cost, price, profit, low, sort_order)
  select v_biz, p.name, p.cat, p.model, p.variant, 'pc', 'tool', p.opening, 0, 0, p.cost, p.price, p.price - p.cost, p.low,
         (select count(*) from public.products where business_id = v_biz) + e.ord
  from jsonb_array_elements(
    '[
  {"name": "Adjust Timing Chain", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 5, "cost": 3000, "price": 6000, "low": 1},
  {"name": "Adjust Timing Chain", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 3000, "price": 6000, "low": 1},
  {"name": "Bearing 6004", "cat": "Spare parts", "model": null, "variant": null, "opening": 20, "cost": 1000, "price": 2000, "low": 4},
  {"name": "Bearing 6202", "cat": "Spare parts", "model": null, "variant": null, "opening": 20, "cost": 1000, "price": 2000, "low": 4},
  {"name": "Bearing 6204", "cat": "Spare parts", "model": null, "variant": null, "opening": 20, "cost": 1200, "price": 2500, "low": 4},
  {"name": "Bearing 6205", "cat": "Spare parts", "model": null, "variant": null, "opening": 20, "cost": 2000, "price": 3000, "low": 4},
  {"name": "Bearing6301", "cat": "Spare parts", "model": null, "variant": null, "opening": 20, "cost": 2000, "price": 3000, "low": 4},
  {"name": "Bearing 6302", "cat": "Spare parts", "model": null, "variant": null, "opening": 20, "cost": 1000, "price": 2000, "low": 4},
  {"name": "Balb Holder", "cat": "Spare parts", "model": null, "variant": null, "opening": 10, "cost": 1500, "price": 3000, "low": 2},
  {"name": "Bolts 10,13,17", "cat": "Spare parts", "model": null, "variant": null, "opening": 3, "cost": 6000, "price": 8000, "low": 1},
  {"name": "Betry N5", "cat": "Spare parts", "model": null, "variant": null, "opening": 3, "cost": 20000, "price": 27000, "low": 1},
  {"name": "Brake Rod", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 10, "cost": 1500, "price": 3000, "low": 2},
  {"name": "Brake Rod", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 10, "cost": 1500, "price": 3000, "low": 2},
  {"name": "Brake Shoe", "cat": "Spare parts", "model": null, "variant": null, "opening": 20, "cost": 2500, "price": 3000, "low": 4},
  {"name": "Starter", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 10, "cost": 3000, "price": 5000, "low": 2},
  {"name": "Starter", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 10, "cost": 3000, "price": 5000, "low": 2},
  {"name": "Brake Handle", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 10, "cost": 1500, "price": 3000, "low": 2},
  {"name": "Brake Handle", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 10, "cost": 1500, "price": 3000, "low": 2},
  {"name": "Brake Pad", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 5, "cost": 6000, "price": 10000, "low": 1},
  {"name": "Brake Pad", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 6000, "price": 10000, "low": 1},
  {"name": "Chain Box", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 3, "cost": 16000, "price": 20000, "low": 1},
  {"name": "Chain Box", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 3, "cost": 16000, "price": 20000, "low": 1},
  {"name": "Chain Kit", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 5, "cost": 14000, "price": 20000, "low": 1},
  {"name": "Chain Kit", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 14000, "price": 20000, "low": 1},
  {"name": "Clutch Center", "cat": "Spare parts", "model": "TVS", "variant": "125", "opening": 4, "cost": 14000, "price": 20000, "low": 1},
  {"name": "Clutch Center", "cat": "Spare parts", "model": "TVS", "variant": "150", "opening": 4, "cost": 15000, "price": 20000, "low": 1},
  {"name": "Clutch Center", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 4, "cost": 14000, "price": 20000, "low": 1},
  {"name": "Clutch Plate", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 10, "cost": 3000, "price": 5500, "low": 2},
  {"name": "Clutch Plate", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 10, "cost": 3000, "price": 5500, "low": 2},
  {"name": "Clutch Wire", "cat": "Spare parts", "model": null, "variant": null, "opening": 20, "cost": 500, "price": 1000, "low": 4},
  {"name": "Chain Single", "cat": "Spare parts", "model": null, "variant": null, "opening": 10, "cost": 6000, "price": 10000, "low": 2},
  {"name": "Clutch Handle", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 10, "cost": 1500, "price": 3000, "low": 2},
  {"name": "Clutch Handle", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 10, "cost": 1500, "price": 3000, "low": 2},
  {"name": "Cam Shaft", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 3, "cost": 10000, "price": 15000, "low": 1},
  {"name": "Cam Shaft", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 3, "cost": 10000, "price": 15000, "low": 1},
  {"name": "Clutch Cable", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 20, "cost": 1800, "price": 3000, "low": 4},
  {"name": "Clutch Cable", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 10, "cost": 1800, "price": 3000, "low": 2},
  {"name": "Dash Board", "cat": "Spare parts", "model": "TVS", "variant": "125", "opening": 3, "cost": 17000, "price": 25000, "low": 1},
  {"name": "Dash Board", "cat": "Spare parts", "model": "TVS", "variant": "150", "opening": 3, "cost": 18000, "price": 25000, "low": 1},
  {"name": "Dash Board", "cat": "Spare parts", "model": "BM", "variant": "125", "opening": 3, "cost": 18000, "price": 25000, "low": 1},
  {"name": "Flasher", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 1500, "price": 3000, "low": 1},
  {"name": "Flasher", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 5, "cost": 2000, "price": 3500, "low": 1},
  {"name": "Foot Rest", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 3, "cost": 11000, "price": 15000, "low": 1},
  {"name": "Foot Rest", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 3, "cost": 13000, "price": 16000, "low": 1},
  {"name": "Fuel Cork", "cat": "Spare parts", "model": null, "variant": null, "opening": 10, "cost": 3000, "price": 5000, "low": 2},
  {"name": "Fuse", "cat": "Spare parts", "model": null, "variant": null, "opening": 100, "cost": 200, "price": 300, "low": 20},
  {"name": "Gear Lever", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 5, "cost": 3000, "price": 5000, "low": 1},
  {"name": "Gear Lever", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 3000, "price": 5000, "low": 1},
  {"name": "Gasket Full", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 5, "cost": 3000, "price": 5000, "low": 1},
  {"name": "Gasket Full", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 3000, "price": 5000, "low": 1},
  {"name": "Gear Lever Shaft", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 4, "cost": 5000, "price": 9000, "low": 1},
  {"name": "Gear Lever Shaft", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 4, "cost": 5000, "price": 9000, "low": 1},
  {"name": "Handle Switch", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 3, "cost": 10000, "price": 15000, "low": 1},
  {"name": "Handle Switch", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 3, "cost": 12000, "price": 17000, "low": 1},
  {"name": "Half Xl", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 5, "cost": 2500, "price": 4000, "low": 1},
  {"name": "Half Xl", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 2500, "price": 4000, "low": 1},
  {"name": "Indicator", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 5, "cost": 1800, "price": 4000, "low": 1},
  {"name": "Indicator", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 1800, "price": 4000, "low": 1},
  {"name": "Kick Starter", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 5, "cost": 6000, "price": 10000, "low": 1},
  {"name": "Kick Starter", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 6000, "price": 10000, "low": 1},
  {"name": "Koki", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 5, "cost": 3000, "price": 5000, "low": 1},
  {"name": "Koki", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 3000, "price": 5000, "low": 1},
  {"name": "Lock Set", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 2, "cost": 13000, "price": 17000, "low": 1},
  {"name": "Lock Set", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 2, "cost": 13000, "price": 17000, "low": 1},
  {"name": "Madgadi", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 2, "cost": 17000, "price": 25000, "low": 1},
  {"name": "Madgadi", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 2, "cost": 17000, "price": 25000, "low": 1},
  {"name": "Main Switch", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 5, "cost": 5000, "price": 10000, "low": 1},
  {"name": "Main Switch", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 5000, "price": 15000, "low": 1},
  {"name": "Mirror Holder", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 5, "cost": 3000, "price": 5000, "low": 1},
  {"name": "Mirror Holder", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 3000, "price": 5000, "low": 1},
  {"name": "Magneto Coil", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 3, "cost": 14000, "price": 18000, "low": 1},
  {"name": "Magneto Coil", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 3, "cost": 16000, "price": 20000, "low": 1},
  {"name": "Nari", "cat": "Spare parts", "model": null, "variant": null, "opening": 20, "cost": 500, "price": 1000, "low": 4},
  {"name": "Oil Cooler", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 4, "cost": 4000, "price": 7000, "low": 1},
  {"name": "Oil Pump", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 4, "cost": 5000, "price": 9000, "low": 1},
  {"name": "Oil Pump", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 4, "cost": 5000, "price": 9000, "low": 1},
  {"name": "Oil Seal Kit", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 5, "cost": 2000, "price": 3000, "low": 1},
  {"name": "Oil Seal Kit", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 2000, "price": 3000, "low": 1},
  {"name": "Oko (Ndogo)", "cat": "Spare parts", "model": null, "variant": null, "opening": 36, "cost": 1500, "price": 3000, "low": 7},
  {"name": "Oko (Kubwa)", "cat": "Spare parts", "model": null, "variant": null, "opening": 24, "cost": 2000, "price": 4000, "low": 5},
  {"name": "Piston Kit", "cat": "Spare parts", "model": "TVS", "variant": "125", "opening": 5, "cost": 6000, "price": 10000, "low": 1},
  {"name": "Piston Kit", "cat": "Spare parts", "model": "TVS", "variant": "150", "opening": 5, "cost": 6000, "price": 10000, "low": 1},
  {"name": "Piston Kit", "cat": "Spare parts", "model": "BM", "variant": "125", "opening": 5, "cost": 6000, "price": 10000, "low": 1},
  {"name": "Piston Kit", "cat": "Spare parts", "model": "BM", "variant": "150", "opening": 5, "cost": 6000, "price": 10000, "low": 1},
  {"name": "Plug", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 20, "cost": 1000, "price": 2000, "low": 4},
  {"name": "Plug", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 20, "cost": 1000, "price": 2000, "low": 4},
  {"name": "Ring +", "cat": "Spare parts", "model": "TVS", "variant": "125", "opening": 5, "cost": 3000, "price": 5000, "low": 1},
  {"name": "Ring ++", "cat": "Spare parts", "model": "TVS", "variant": "125", "opening": 5, "cost": 3000, "price": 5000, "low": 1},
  {"name": "Ring +", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 3000, "price": 5000, "low": 1},
  {"name": "Ring ++", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 3000, "price": 5000, "low": 1},
  {"name": "Relay", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 5, "cost": 6000, "price": 10000, "low": 1},
  {"name": "Relay", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 6000, "price": 10000, "low": 1},
  {"name": "Shock Up Ruber Boot", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 5, "cost": 3000, "price": 5000, "low": 1},
  {"name": "Shock Up Ruber Boot", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 3000, "price": 5000, "low": 1},
  {"name": "Shock Up", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 2, "cost": 32000, "price": 45000, "low": 1},
  {"name": "Shock Up", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 2, "cost": 32000, "price": 45000, "low": 1},
  {"name": "Speed Cable", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 10, "cost": 1800, "price": 3000, "low": 2},
  {"name": "Speed Cable", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 10, "cost": 1800, "price": 3000, "low": 2},
  {"name": "Speed Meter", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 18000, "price": 25000, "low": 1},
  {"name": "Speed Meter", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 5, "cost": 18000, "price": 25000, "low": 1},
  {"name": "Spoket Set", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 5, "cost": 6000, "price": 10000, "low": 1},
  {"name": "Spoket Set", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 6000, "price": 10000, "low": 1},
  {"name": "Starter Motor", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 5, "cost": 24000, "price": 30000, "low": 1},
  {"name": "Starter Motor", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 25000, "price": 30000, "low": 1},
  {"name": "Shaft Spoket", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 5, "cost": 5000, "price": 9000, "low": 1},
  {"name": "Shaft Spoket", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 5000, "price": 9000, "low": 1},
  {"name": "Sapresa", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 10, "cost": 1000, "price": 2000, "low": 2},
  {"name": "Show", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 2, "cost": 14000, "price": 19000, "low": 1},
  {"name": "Show", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 3, "cost": 9000, "price": 15000, "low": 1},
  {"name": "Spoket Complete", "cat": "Spare parts", "model": null, "variant": null, "opening": 5, "cost": 10000, "price": 20000, "low": 1},
  {"name": "Tapet", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 4, "cost": 10000, "price": 15000, "low": 1},
  {"name": "Tapet", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 4, "cost": 10000, "price": 15000, "low": 1},
  {"name": "Tank Cap", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 5, "cost": 6000, "price": 10000, "low": 1},
  {"name": "Tank Cap", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 5, "cost": 6000, "price": 10000, "low": 1},
  {"name": "Valve Seal", "cat": "Spare parts", "model": "TVS", "variant": null, "opening": 20, "cost": 1000, "price": 2000, "low": 4},
  {"name": "Valve Seal", "cat": "Spare parts", "model": "BM", "variant": null, "opening": 20, "cost": 1000, "price": 2000, "low": 4},
  {"name": "Wiring", "cat": "Spare parts", "model": "TVS", "variant": "125", "opening": 3, "cost": 13000, "price": 18000, "low": 1},
  {"name": "Wiring", "cat": "Spare parts", "model": "BM", "variant": "125", "opening": 3, "cost": 10000, "price": 16000, "low": 1},
  {"name": "Wiring", "cat": "Spare parts", "model": "TVS", "variant": "150", "opening": 3, "cost": 16000, "price": 20000, "low": 1},
  {"name": "Wiring", "cat": "Spare parts", "model": "BM", "variant": "150", "opening": 3, "cost": 16000, "price": 20000, "low": 1},
  {"name": "Oil Ya Mogas", "cat": "Lubricants", "model": null, "variant": "1L", "opening": 0, "cost": 0, "price": 10000, "low": 1},
  {"name": "Oil Ya Mogas", "cat": "Lubricants", "model": null, "variant": "4L", "opening": 0, "cost": 0, "price": 0, "low": 1},
  {"name": "Oil Ya Total", "cat": "Lubricants", "model": null, "variant": "1L", "opening": 0, "cost": 0, "price": 10000, "low": 1},
  {"name": "Oil Ya Total", "cat": "Lubricants", "model": null, "variant": "4L", "opening": 0, "cost": 0, "price": 0, "low": 1},
  {"name": "Oil Ya Danz", "cat": "Lubricants", "model": null, "variant": "1L", "opening": 0, "cost": 0, "price": 9000, "low": 1},
  {"name": "Oil Ya Danz", "cat": "Lubricants", "model": null, "variant": "4L", "opening": 0, "cost": 0, "price": 0, "low": 1},
  {"name": "Oil Ya Shell", "cat": "Lubricants", "model": null, "variant": "1L", "opening": 0, "cost": 0, "price": 0, "low": 1},
  {"name": "Oil Ya Shell", "cat": "Lubricants", "model": null, "variant": "4L", "opening": 0, "cost": 0, "price": 0, "low": 1},
  {"name": "Oil Ya Oryx", "cat": "Lubricants", "model": null, "variant": "1L", "opening": 0, "cost": 0, "price": 0, "low": 1},
  {"name": "Oil Ya Oryx", "cat": "Lubricants", "model": null, "variant": "4L", "opening": 0, "cost": 0, "price": 0, "low": 1},
  {"name": "Oil Ya Castrol", "cat": "Lubricants", "model": null, "variant": "1L", "opening": 0, "cost": 0, "price": 0, "low": 1},
  {"name": "Oil Ya Castrol", "cat": "Lubricants", "model": null, "variant": "4L", "opening": 0, "cost": 0, "price": 0, "low": 1},
  {"name": "Oil Ya Fuchs", "cat": "Lubricants", "model": null, "variant": "1L", "opening": 0, "cost": 0, "price": 0, "low": 1},
  {"name": "Oil Ya Fuchs", "cat": "Lubricants", "model": null, "variant": "4L", "opening": 0, "cost": 0, "price": 0, "low": 1}
    ]'::jsonb) with ordinality as e(j, ord)
  cross join lateral jsonb_to_record(e.j) as p(name text, cat text, model text, variant text, opening numeric, cost numeric, price numeric, low numeric)
  where not exists (
    select 1 from public.products x where x.business_id = v_biz
      and lower(x.name) = lower(p.name)
      and coalesce(lower(x.model), '') = coalesce(lower(p.model), '')
      and coalesce(lower(x.variant), '') = coalesce(lower(p.variant), ''));
  get diagnostics v_added = row_count;
  raise notice 'Wakwetu Spare Parts ready: % new parts added.', v_added;
end $$;

-- Check: the shop, its link, how many parts, and the ones still needing a selling price.
select b.name, b.type, b.slug, (b.settings->'catalog'->>'public') as public_list,
  (select count(*) from public.products p where p.business_id = b.id) as parts,
  (select string_agg(p.name || coalesce(' ' || p.variant, ''), ', ') from public.products p where p.business_id = b.id and coalesce(p.price, 0) = 0) as need_price
from public.businesses b
where b.slug = 'wakwetu';
