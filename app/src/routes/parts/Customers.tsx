import { useMemo, useState } from 'react';
import { ScreenHeader } from '../../components/ScreenHeader';
import { Sheet } from '../../components/Sheet';
import { Icon } from '../../lib/icons';
import { useSettings } from '../../lib/useSettings';
import { useToast } from '../../state/ToastContext';
import { useParts } from '../../state/PartsContext';
import type { PartsCustomer } from '../../lib/parts';
import { todayIso } from '../../lib/calc';

export interface CustomerBalance { c: PartsCustomer; owed: number; paid: number; balance: number; since: string | null; last: string | null }

/** Each credit customer's balance: credit sales − payments, oldest unpaid first. */
export function customerBalances(customers: PartsCustomer[], creditSales: { customer_id: string | null; total: number; sold_at: string }[], payments: { customer_id: string; amount: number }[]): CustomerBalance[] {
  return customers.map((c) => {
    const sales = creditSales.filter((s) => s.customer_id === c.id).sort((a, b) => a.sold_at.localeCompare(b.sold_at));
    const owed = sales.reduce((t, s) => t + Number(s.total), 0);
    const paid = payments.filter((p) => p.customer_id === c.id).reduce((t, p) => t + Number(p.amount), 0);
    // Payments clear the oldest sales first; the first one not fully cleared is "since".
    let left = paid, since: string | null = null;
    for (const s of sales) { if (left >= Number(s.total)) { left -= Number(s.total); continue; } since = s.sold_at.slice(0, 10); break; }
    return { c, owed, paid, balance: owed - paid, since, last: sales.length ? sales[sales.length - 1].sold_at.slice(0, 10) : null };
  }).sort((a, b) => (b.balance > 0 ? 1 : 0) - (a.balance > 0 ? 1 : 0) || (a.since || '9').localeCompare(b.since || '9') || b.balance - a.balance);
}

export function Customers() {
  const { fmt, lang, owner } = useSettings();
  const { flash } = useToast();
  const { customers, creditSales, payments, saveCustomer, recordPayment } = useParts();
  const sw = lang === 'sw';
  const [edit, setEdit] = useState<{ id?: string; name: string; phone: string; garage: string; credit_limit: string } | null>(null);
  const [pay, setPay] = useState<{ b: CustomerBalance; amount: string; account: 'cash' | 'mobile' | 'bank' } | null>(null);
  const today = todayIso();
  const rows = useMemo(() => customerBalances(customers, creditSales, payments), [customers, creditSales, payments]);
  const total = rows.reduce((s, r) => s + Math.max(0, r.balance), 0);
  const days = (d: string | null) => (d ? Math.max(0, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${d}T12:00:00Z`)) / 86_400_000)) : 0);

  async function save() {
    if (!edit?.name.trim()) return;
    const err = await saveCustomer({ id: edit.id, name: edit.name, phone: edit.phone, garage: edit.garage, credit_limit: Number(edit.credit_limit) || 0 });
    if (err) { flash(err); return; }
    setEdit(null);
  }
  async function savePay() {
    if (!pay) return;
    const err = await recordPayment(pay.b.c.id, Number(pay.amount), pay.account);
    if (err) { flash(err === 'BAD_AMOUNT' ? (sw ? 'Weka kiasi' : 'Enter an amount') : err); return; }
    flash(sw ? `${pay.b.c.name} amelipa ${fmt(Number(pay.amount))}` : `${pay.b.c.name} paid ${fmt(Number(pay.amount))}`);
    setPay(null);
  }
  function remind(b: CustomerBalance) {
    const text = sw
      ? `Habari ${b.c.name}, salio lako la mkopo ni ${fmt(b.balance)}${b.since ? ` tangu ${b.since}` : ''}. Asante kwa biashara.`
      : `Hello ${b.c.name}, your credit balance is ${fmt(b.balance)}${b.since ? ` since ${b.since}` : ''}. Thank you for your business.`;
    const phone = (b.c.phone || '').replace(/[^0-9]/g, '').replace(/^0/, '255');
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, '_blank');
  }

  return (
    <div className="screen sb parts-customers">
      <ScreenHeader title={sw ? 'Wateja wa mkopo' : 'Credit customers'} sub={sw ? `Wanadaiwa ${fmt(total)}` : `Owed to you ${fmt(total)}`}
        right={<button className="icon-btn tap" onClick={() => setEdit({ name: '', phone: '', garage: '', credit_limit: '' })} aria-label="add"><Icon name="plus" /></button>} />
      <div className="card" style={{ padding: 4 }}>
        {rows.length === 0 ? <div style={{ padding: 24, textAlign: 'center', color: 'var(--ink3)', fontSize: 13 }}>{sw ? 'Ongeza mafundi na gereji wanaochukua kwa mkopo.' : 'Add the mechanics and garages who take parts on credit.'}</div>
          : rows.map((b, i) => (
            <div key={b.c.id} className="cust-row" data-name={b.c.name} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 10px', borderTop: i ? '1px solid var(--line)' : 'none' }}>
              <button className="tap" onClick={() => setEdit({ id: b.c.id, name: b.c.name, phone: b.c.phone || '', garage: b.c.garage || '', credit_limit: String(b.c.credit_limit || '') })} style={{ flex: 1, minWidth: 0, textAlign: 'left', background: 'none', border: 0, padding: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 800 }}>{b.c.name}{b.c.garage ? <span style={{ color: 'var(--ink3)', fontWeight: 600 }}> · {b.c.garage}</span> : ''}</div>
                <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 700, marginTop: 2 }}>
                  {b.balance > 0 && b.since ? (sw ? `tangu ${b.since} (siku ${days(b.since)})` : `since ${b.since} (${days(b.since)} days)`) : b.owed ? (sw ? 'amemaliza' : 'all paid') : (sw ? 'hajachukua bado' : 'no credit yet')}
                  {b.c.credit_limit > 0 && b.balance > b.c.credit_limit && <span style={{ color: 'var(--bad)' }}> · {sw ? 'amepita kikomo' : 'over limit'}</span>}
                </div>
              </button>
              <div className="cust-balance" style={{ fontSize: 13.5, fontWeight: 800, color: b.balance > 0 ? (days(b.since) > 30 ? 'var(--bad)' : 'var(--warn)') : 'var(--ok)' }}>{fmt(b.balance)}</div>
              {b.balance > 0 && (
                <div style={{ display: 'flex', gap: 4 }}>
                  <button className="chip tap cust-pay" style={{ padding: '6px 9px', fontSize: 11.5, color: 'var(--brand)' }} onClick={() => setPay({ b, amount: String(b.balance), account: 'cash' })}>{sw ? 'Amelipa' : 'Paid'}</button>
                  {b.c.phone && <button className="chip tap" style={{ padding: '6px 9px', fontSize: 11.5 }} onClick={() => remind(b)} aria-label="remind"><Icon name="share" size={12} /></button>}
                </div>
              )}
            </div>
          ))}
      </div>

      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? (sw ? 'Mteja' : 'Customer') : (sw ? 'Mteja mpya' : 'New customer')}>
        {edit && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            <input className="field" placeholder={sw ? 'Jina' : 'Name'} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            <input className="field" inputMode="tel" placeholder={sw ? 'Simu' : 'Phone'} value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} />
            <input className="field" placeholder={sw ? 'Gereji / eneo' : 'Garage / area'} value={edit.garage} onChange={(e) => setEdit({ ...edit, garage: e.target.value })} />
            {owner && <input className="field" inputMode="numeric" placeholder={sw ? 'Kikomo cha mkopo (si lazima)' : 'Credit limit (optional)'} value={edit.credit_limit} onChange={(e) => setEdit({ ...edit, credit_limit: e.target.value.replace(/[^0-9]/g, '') })} />}
            <button className="btn-primary tap" data-disabled={!edit.name.trim()} onClick={() => void save()}>{sw ? 'Hifadhi' : 'Save'}</button>
          </div>
        )}
      </Sheet>
      <Sheet open={!!pay} onClose={() => setPay(null)} title={pay ? (sw ? `${pay.b.c.name} analipa` : `${pay.b.c.name} pays`) : ''} sub={pay ? `${sw ? 'Salio' : 'Balance'} ${fmt(pay.b.balance)}` : undefined}>
        {pay && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input className="field pay-amount" inputMode="numeric" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value.replace(/[^0-9]/g, '') })} />
            <div style={{ display: 'flex', gap: 8 }}>
              {(['cash', 'mobile', 'bank'] as const).map((a) => (
                <button key={a} className="tap" onClick={() => setPay({ ...pay, account: a })} style={{ flex: 1, padding: '10px 0', borderRadius: 12, fontSize: 12.5, fontWeight: 700, border: `1.5px solid ${pay.account === a ? 'var(--brand)' : 'transparent'}`, background: pay.account === a ? 'var(--brandSoft)' : 'var(--card2)', color: pay.account === a ? 'var(--brand)' : 'var(--ink2)' }}>{a === 'cash' ? 'Cash' : a === 'mobile' ? 'M-Pesa' : 'Bank'}</button>
              ))}
            </div>
            <button className="btn-primary tap pay-save" data-disabled={!(Number(pay.amount) > 0)} onClick={() => void savePay()}>{sw ? 'Hifadhi malipo' : 'Save payment'}</button>
          </div>
        )}
      </Sheet>
    </div>
  );
}
