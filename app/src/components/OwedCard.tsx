import { useCallback, useEffect, useState } from 'react';
import { Sheet } from './Sheet';
import { Icon } from '../lib/icons';
import { useSettings } from '../lib/useSettings';
import { useData } from '../state/DataContext';
import { useToast } from '../state/ToastContext';
import { daysSince, outstanding, type Outstanding, type OwedPerson } from '../lib/owed';
import { todayIso } from '../lib/calc';

type Mode = 'held' | 'debt' | 'credit';
type Pay = { mode: Mode; person: OwedPerson };

/**
 * What people still hold for the business (money kept after a closing to bank
 * or hand in later) and what they still owe it (staff debt). Each can be
 * settled here, which moves the money into cash, mobile or bank.
 */
export function OwedCard({ businessIds, canSettle, compact = false }: { businessIds: string[]; canSettle: boolean; /** Closing screen: a short read-only list. */ compact?: boolean }) {
  const { fmt, lang } = useSettings();
  const { fetchOutstanding, handInHeld, repayDebt, receiveCredit, heldBook, ledger } = useData();
  const { flash } = useToast();
  const sw = lang === 'sw';
  const [data, setData] = useState<Outstanding | null>(null);
  const today = todayIso();
  const [pay, setPay] = useState<Pay | null>(null);
  const [amount, setAmount] = useState('');
  const [to, setTo] = useState<'cash' | 'mobile' | 'bank'>('cash');
  const [busy, setBusy] = useState(false);
  const key = businessIds.join(',');

  const load = useCallback(async () => {
    const { items, payments } = await fetchOutstanding(businessIds);
    setData(outstanding(items, payments, sw ? 'Bila jina' : 'Unnamed'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, fetchOutstanding, sw]);
  // Reload when the cash book changes (a hand-in, a repayment, a verified closing).
  useEffect(() => { void load(); }, [load, ledger.length]);

  if (!data) return null;
  const open0 = (xs: OwedPerson[]) => xs.filter((p) => Math.round(p.outstanding) !== 0);
  const held = open0(data.held), debts = open0(data.debts), credit = open0(data.credit);
  if (!held.length && !debts.length && !credit.length) return null;

  function open(mode: Mode, person: OwedPerson) {
    setPay({ mode, person });
    setAmount(String(Math.max(0, Math.round(person.outstanding))));
    setTo(mode === 'held' ? 'bank' : 'cash');
  }
  async function save() {
    if (!pay) return;
    const n = Number(amount);
    if (!(n > 0)) return;
    setBusy(true);
    const err = pay.mode === 'held' ? await handInHeld(pay.person.name, n, to) : pay.mode === 'credit' ? await receiveCredit(pay.person.name, n, to) : await repayDebt(pay.person.name, n, to);
    setBusy(false);
    if (err) { flash(err === 'SETUP_NEEDED' ? (sw ? 'Endesha SQL ya pesa iliyo kwa watu kwanza' : 'Run the held-money SQL first') : err); return; }
    flash(pay.mode === 'held' ? (sw ? `Imerudishwa · ${fmt(n)}` : `Handed in · ${fmt(n)}`) : pay.mode === 'credit' ? (sw ? `Mteja amelipa · ${fmt(n)}` : `Customer paid · ${fmt(n)}`) : (sw ? `Deni limelipwa · ${fmt(n)}` : `Repaid · ${fmt(n)}`));
    setPay(null);
    void load();
  }

  // Held money is meant to reach the bank the next day: amber after a day, red after three.
  const age = (p: OwedPerson) => daysSince(p.since, today);
  const ageTone = (mode: Mode, p: OwedPerson) => (mode !== 'held' ? 'var(--warn)' : age(p) >= 3 ? 'var(--bad)' : age(p) >= 1 ? 'var(--warn)' : 'var(--ink2)');
  const ageText = (p: OwedPerson) => {
    const d = age(p);
    return !p.since ? '' : d === 0 ? (sw ? 'leo' : 'today') : sw ? `siku ${d}` : `${d} day${d === 1 ? '' : 's'}`;
  };
  const section = (title: string, rows: OwedPerson[], mode: Mode) => rows.length > 0 && (
    <div style={{ marginBottom: 6 }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', letterSpacing: 0.4, margin: '6px 0 4px' }}>
        {title} · {fmt(rows.reduce((s, p) => s + p.outstanding, 0))}
      </div>
      {rows.map((p, i) => (
        <div key={p.name + i} className={`owed-${mode}`} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 0', borderTop: i ? '1px solid var(--line)' : 'none' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700 }}>{p.name}</div>
            <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 500, marginTop: 2 }}>
              {p.times > 0 && (sw ? `mara ${p.times} · tangu ${p.since || p.first} (${ageText(p)})` : `${p.times} time${p.times === 1 ? '' : 's'} · since ${p.since || p.first} (${ageText(p)})`)}
              {p.settled > 0 && (mode === 'held'
                ? (sw ? ` · imerudishwa ${fmt(p.settled)}` : ` · handed in ${fmt(p.settled)}`)
                : (sw ? ` · amelipa ${fmt(p.settled)}` : ` · repaid ${fmt(p.settled)}`))}
              {p.businesses.length > 0 && ` · ${p.businesses.join(', ')}`}
            </div>
          </div>
          <div className="owed-amount-txt" data-age={age(p)} style={{ fontSize: 13.5, fontWeight: 700, color: p.outstanding < 0 ? 'var(--ok)' : ageTone(mode, p), whiteSpace: 'nowrap' }}>{fmt(p.outstanding)}</div>
          {!compact && canSettle && heldBook && p.outstanding > 0 && (
            <button className="chip tap" data-settle={mode} onClick={() => open(mode, p)} style={{ padding: '6px 10px', fontSize: 11.5, color: 'var(--brand)' }}>
              {mode === 'held' ? (sw ? 'Rudisha' : 'Hand in') : mode === 'credit' ? (sw ? 'Amelipa' : 'Paid') : (sw ? 'Amelipa' : 'Repaid')}
            </button>
          )}
        </div>
      ))}
    </div>
  );

  return (
    <div className="card owed-card" style={{ padding: 16, marginBottom: 18 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <Icon name="user" size={14} style={{ color: 'var(--brand)' }} />
        <div style={{ fontSize: 13, fontWeight: 700 }}>{compact ? (sw ? 'Bado iko kwa watu' : 'Still with people') : sw ? 'Pesa iliyo kwa watu' : 'Owed to the business'}</div>
      </div>
      {section(sw ? 'Haijawekwa (iko kwa mtu)' : 'Unbanked — held by', held, 'held')}
      {section(sw ? 'Madeni ya wafanyakazi' : 'Staff debt — still owed', debts, 'debt')}
      {section(sw ? 'Mikopo ya wateja' : 'Customer credit — still owed', credit, 'credit')}
      {compact && (
        <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 500, marginTop: 4 }}>
          {sw ? 'Owner anarekodi pesa iliyorudishwa na malipo kwenye Cash book.' : 'The owner records hand-ins and payments in the Cash book.'}
        </div>
      )}
      {!compact && !heldBook && (
        <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 500, marginTop: 6 }}>
          {sw ? 'Kurekodi malipo ya deni na pesa iliyorudishwa, endesha held_money_and_repayments.sql kwenye Supabase.' : 'To record repayments and hand-ins, run held_money_and_repayments.sql in Supabase.'}
        </div>
      )}

      <Sheet open={!!pay} onClose={() => setPay(null)} title={pay ? (pay.mode === 'held' ? (sw ? `${pay.person.name} anarudisha pesa` : `${pay.person.name} hands in money`) : pay.mode === 'credit' ? (sw ? `${pay.person.name} analipa mkopo` : `${pay.person.name} pays credit`) : (sw ? `${pay.person.name} analipa deni` : `${pay.person.name} repays debt`)) : ''}
        sub={pay ? (pay.mode === 'held' ? (sw ? `Bado iko kwake ${fmt(pay.person.outstanding)}` : `Still held ${fmt(pay.person.outstanding)}`) : (sw ? `Bado anadaiwa ${fmt(pay.person.outstanding)}` : `Still owes ${fmt(pay.person.outstanding)}`)) : undefined}>
        {pay && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <input className="field owed-amount" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))} placeholder={sw ? 'Kiasi' : 'Amount'} />
            <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink3)' }}>{pay.mode === 'held' ? (sw ? 'Imewekwa wapi?' : 'Where did it go?') : (sw ? 'Imelipwa kupitia' : 'Paid into')}</div>
            <div style={{ display: 'flex', gap: 8 }}>
              {(['cash', 'mobile', 'bank'] as const).map((a) => (
                <button key={a} className="tap" data-to={a} onClick={() => setTo(a)}
                  style={{ flex: 1, padding: '10px 0', borderRadius: 12, fontSize: 12.5, fontWeight: 600, background: to === a ? 'var(--brandSoft)' : 'var(--card2)', color: to === a ? 'var(--brand)' : 'var(--ink2)', border: `1.5px solid ${to === a ? 'var(--brand)' : 'transparent'}` }}>
                  {a === 'cash' ? 'Cash' : a === 'mobile' ? 'Mobile' : 'Bank'}
                </button>
              ))}
            </div>
            <button className="btn-primary tap owed-save" data-disabled={busy || !(Number(amount) > 0)} onClick={save}>{sw ? 'Hifadhi' : 'Save'}</button>
          </div>
        )}
      </Sheet>
    </div>
  );
}

/** Owner's Home: money still with people for more than a day — it should be in the bank by now. */
export function HeldAlert({ businessId }: { businessId: string }) {
  const { lang, fmt } = useSettings();
  const { fetchOutstanding, ledger } = useData();
  const [late, setLate] = useState<{ name: string; amount: number; days: number }[]>([]);
  const sw = lang === 'sw';
  useEffect(() => {
    let live = true;
    void fetchOutstanding([businessId]).then(({ items, payments }) => {
      if (!live) return;
      const today = todayIso();
      setLate(outstanding(items, payments).held.filter((p) => p.outstanding > 0 && daysSince(p.since, today) >= 1)
        .map((p) => ({ name: p.name, amount: p.outstanding, days: daysSince(p.since, today) })).sort((a, b) => b.days - a.days));
    });
    return () => { live = false; };
  }, [businessId, fetchOutstanding, ledger.length]);
  if (!late.length) return null;
  const red = late.some((x) => x.days >= 3);
  return (
    <div className="card held-alert" style={{ padding: '12px 14px', marginTop: 12, background: red ? 'var(--badSoft)' : 'var(--warnSoft)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, color: red ? 'var(--bad)' : 'var(--warn)' }}>
        <Icon name="lock" size={14} />
        {sw ? 'Pesa bado haijawekwa bank' : 'Money not yet banked'}
      </div>
      {late.slice(0, 4).map((x) => (
        <div key={x.name} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 6, fontSize: 12.5, fontWeight: 600, color: 'var(--ink2)' }}>
          <span>{x.name} · {sw ? `siku ${x.days}` : `${x.days} day${x.days === 1 ? '' : 's'}`}</span>
          <span style={{ color: x.days >= 3 ? 'var(--bad)' : 'var(--warn)' }}>{fmt(x.amount)}</span>
        </div>
      ))}
    </div>
  );
}
