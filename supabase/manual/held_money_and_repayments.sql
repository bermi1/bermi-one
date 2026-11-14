-- Unbanked (held) money and staff-debt repayments.
-- Supabase → SQL Editor → New query → paste → Run. Safe to run more than once.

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

-- Check: both should be filled in.
select
  (select count(*) from information_schema.columns where table_name = 'accounts' and column_name = 'held') as accounts_held,
  (select count(*) from information_schema.columns where table_name = 'ledger_entries' and column_name = 'party') as ledger_party;
