/*
  What people still owe the business, and what they still hold for it.

  Staff debt and held money are both written at a closing against a person's
  name, and both are settled later: a debt is repaid, held money is handed in
  or banked. Names are matched across spellings (lib/debtors), so "Nema"
  repaying clears Neema's debt.
*/
import { groupDebtors, sameDebtor, type Debtor } from './debtors';

export interface OwedItem { kind: 'debt' | 'held'; name: string; amount: number; date: string; business?: string }
export interface OwedPayment { kind: 'repaid' | 'settle'; party: string; amount: number; date: string; business?: string }

export interface OwedPerson extends Debtor {
  /** Repaid (debt) or handed in (held), all time. */
  settled: number;
  outstanding: number;
  payments: { date: string; amount: number }[];
}

function settle(group: Debtor[], pays: OwedPayment[]): OwedPerson[] {
  const out: OwedPerson[] = group.map((d) => ({ ...d, settled: 0, outstanding: d.total, payments: [] }));
  for (const p of pays) {
    let who = out.find((d) => sameDebtor(p.party, d));
    if (!who) {
      // Paid by a name never written at a closing: show it rather than lose it.
      who = { name: p.party || '—', total: 0, times: 0, first: p.date, last: p.date, spellings: [], businesses: [], repeat: false, settled: 0, outstanding: 0, payments: [] };
      out.push(who);
    }
    who.settled += p.amount;
    who.outstanding = who.total - who.settled;
    who.payments.push({ date: p.date, amount: p.amount });
  }
  for (const d of out) d.payments.sort((a, b) => a.date.localeCompare(b.date));
  return out.sort((a, b) => b.outstanding - a.outstanding || b.total - a.total);
}

export function outstanding(items: OwedItem[], payments: OwedPayment[], unnamed = 'Unnamed'): { debts: OwedPerson[]; held: OwedPerson[] } {
  const debts = groupDebtors(items.filter((i) => i.kind === 'debt'), unnamed);
  const held = groupDebtors(items.filter((i) => i.kind === 'held'), unnamed);
  return {
    debts: settle(debts, payments.filter((p) => p.kind === 'repaid' && p.amount > 0)),
    held: settle(held, payments.filter((p) => p.kind === 'settle' && p.amount > 0)),
  };
}
