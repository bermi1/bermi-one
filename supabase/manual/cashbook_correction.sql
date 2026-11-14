-- Cash book correction: expenses, losses and staff debt were taken off cash twice.
--
-- At closing, staff enter all the money collected (cash, mobile, bank), and
-- expenses, losses and debts make up the rest of the sales. Verifying used to
-- take those items off cash again, so the cash balance was lower than the
-- drawer. The app now adds one line per closing, "Closing <day> — sales paid
-- out or owed", that carries them as sales before each one goes out.
--
-- This adds that same line to every past verified closing that does not have
-- it yet, and raises each business's cash balance by the same amount.
-- Supabase → SQL Editor → New query → paste → Run. Safe to run more than once.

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

-- Check: every business's cash balance should equal its cash-book cash lines.
select a.business_id, a.cash as balance,
       coalesce((select sum(amount) from public.ledger_entries l where l.business_id = a.business_id and l.account = 'cash'), 0) as cash_book
from public.accounts a;
