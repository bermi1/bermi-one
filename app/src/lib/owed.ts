/*
  What people still owe the business, and what they still hold for it.

  Staff debt and held money are both written at a closing against a person's
  name, and both are settled later: a debt is repaid, held money is handed in
  or banked. Names are matched across spellings (lib/debtors), so "Nema"
  repaying clears Neema's debt.
*/
import { groupDebtors, sameDebtor, type Debtor } from './debtors';

export interface OwedItem { kind: 'debt' | 'held' | 'credit'; name: string; amount: number; date: string; business?: string }
export interface OwedPayment { kind: 'repaid' | 'settle' | 'credit_paid'; party: string; amount: number; date: string; business?: string }

export interface OwedPerson extends Debtor {
  /** Repaid (debt) or handed in (held), all time. */
  settled: number;
  outstanding: number;
  payments: { date: string; amount: number }[];
  /** Date of the oldest amount not yet paid back (payments clear the oldest first). */
  since: string | null;
}

function settle(group: Debtor[], pays: OwedPayment[]): OwedPerson[] {
  const out: OwedPerson[] = group.map((d) => ({ ...d, settled: 0, outstanding: d.total, payments: [], since: d.first || null }));
  for (const p of pays) {
    let who = out.find((d) => sameDebtor(p.party, d));
    if (!who) {
      // Paid by a name never written at a closing: show it rather than lose it.
      who = { name: p.party || '—', total: 0, times: 0, first: p.date, last: p.date, spellings: [], businesses: [], repeat: false, entries: [], settled: 0, outstanding: 0, payments: [], since: null };
      out.push(who);
    }
    who.settled += p.amount;
    who.outstanding = who.total - who.settled;
    who.payments.push({ date: p.date, amount: p.amount });
  }
  for (const d of out) {
    d.payments.sort((a, b) => a.date.localeCompare(b.date));
    let left = d.settled;
    d.since = null;
    for (const e of d.entries) { if (left >= e.amount) { left -= e.amount; continue; } d.since = e.date; break; }
  }
  return out.sort((a, b) => b.outstanding - a.outstanding || b.total - a.total);
}

/** Whole days from a date to today (Tanzanian calendar dates, YYYY-MM-DD). */
export function daysSince(date: string | null, today: string): number {
  if (!date) return 0;
  return Math.max(0, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${date}T12:00:00Z`)) / 86_400_000));
}

export interface Outstanding { debts: OwedPerson[]; held: OwedPerson[]; credit: OwedPerson[] }

export function outstanding(items: OwedItem[], payments: OwedPayment[], unnamed = 'Unnamed'): Outstanding {
  const group = (k: OwedItem['kind']) => groupDebtors(items.filter((i) => i.kind === k), unnamed);
  const paid = (k: OwedPayment['kind']) => payments.filter((p) => p.kind === k && p.amount > 0);
  return {
    debts: settle(group('debt'), paid('repaid')),
    held: settle(group('held'), paid('settle')),
    credit: settle(group('credit'), paid('credit_paid')),
  };
}
