import { useCallback, useEffect, useState } from 'react';
import { Sheet } from './Sheet';
import { Icon } from '../lib/icons';
import { useSettings } from '../lib/useSettings';
import { useData } from '../state/DataContext';
import { useToast } from '../state/ToastContext';
import { outstanding, type OwedPerson } from '../lib/owed';

type Pay = { mode: 'held' | 'debt'; person: OwedPerson };

/**
 * What people still hold for the business (money kept after a closing to bank
 * or hand in later) and what they still owe it (staff debt). Each can be
 * settled here, which moves the money into cash, mobile or bank.
 */
export function OwedCard({ businessIds, canSettle }: { businessIds: string[]; canSettle: boolean }) {
  const { fmt, lang } = useSettings();
  const { fetchOutstanding, handInHeld, repayDebt, heldBook, ledger } = useData();
  const { flash } = useToast();
  const sw = lang === 'sw';
  const [data, setData] = useState<{ debts: OwedPerson[]; held: OwedPerson[] } | null>(null);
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
  const held = data.held.filter((p) => Math.round(p.outstanding) !== 0);
  const debts = data.debts.filter((p) => Math.round(p.outstanding) !== 0);
  if (!held.length && !debts.length) return null;

  function open(mode: Pay['mode'], person: OwedPerson) {
    setPay({ mode, person });
    setAmount(String(Math.max(0, Math.round(person.outstanding))));
    setTo(mode === 'held' ? 'bank' : 'cash');
  }
  async function save() {
    if (!pay) return;
    const n = Number(amount);
    if (!(n > 0)) return;
    setBusy(true);
    const err = pay.mode === 'held' ? await handInHeld(pay.person.name, n, to) : await repayDebt(pay.person.name, n, to);
    setBusy(false);
    if (err) { flash(err === 'SETUP_NEEDED' ? (sw ? 'Endesha SQL ya pesa iliyo kwa watu kwanza' : 'Run the held-money SQL first') : err); return; }
    flash(pay.mode === 'held' ? (sw ? `Imerudishwa · ${fmt(n)}` : `Handed in · ${fmt(n)}`) : (sw ? `Deni limelipwa · ${fmt(n)}` : `Repaid · ${fmt(n)}`));
    setPay(null);
    void load();
  }

  const section = (title: string, rows: OwedPerson[], mode: Pay['mode']) => rows.length > 0 && (
    <div style={{ marginBottom: 6 }}>
      <div style={{ fontSize: 11, fontWeight: 800, color: 'var(--ink3)', textTransform: 'uppercase', letterSpacing: 0.4, margin: '6px 0 4px' }}>
        {title} · {fmt(rows.reduce((s, p) => s + p.outstanding, 0))}
      </div>
      {rows.map((p, i) => (
        <div key={p.name + i} className={`owed-${mode}`} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 0', borderTop: i ? '1px solid var(--line)' : 'none' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 800 }}>{p.name}</div>
            <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 600, marginTop: 2 }}>
              {p.times > 0 && (sw ? `mara ${p.times} · tangu ${p.first}` : `${p.times} time${p.times === 1 ? '' : 's'} · since ${p.first}`)}
              {p.settled > 0 && (mode === 'held'
                ? (sw ? ` · imerudishwa ${fmt(p.settled)}` : ` · handed in ${fmt(p.settled)}`)
                : (sw ? ` · amelipa ${fmt(p.settled)}` : ` · repaid ${fmt(p.settled)}`))}
              {p.businesses.length > 0 && ` · ${p.businesses.join(', ')}`}
            </div>
          </div>
          <div style={{ fontSize: 13.5, fontWeight: 800, color: p.outstanding < 0 ? 'var(--ok)' : 'var(--warn)', whiteSpace: 'nowrap' }}>{fmt(p.outstanding)}</div>
          {canSettle && heldBook && p.outstanding > 0 && (
            <button className="chip tap" data-settle={mode} onClick={() => open(mode, p)} style={{ padding: '6px 10px', fontSize: 11.5, color: 'var(--brand)' }}>
              {mode === 'held' ? (sw ? 'Rudisha' : 'Hand in') : (sw ? 'Amelipa' : 'Repaid')}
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
        <div style={{ fontSize: 13, fontWeight: 800 }}>{sw ? 'Pesa iliyo kwa watu' : 'Owed to the business'}</div>
      </div>
      {section(sw ? 'Haijawekwa (iko kwa mtu)' : 'Unbanked — held by', held, 'held')}
      {section(sw ? 'Madeni ya wafanyakazi' : 'Staff debt — still owed', debts, 'debt')}
      {!heldBook && (
        <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 600, marginTop: 6 }}>
          {sw ? 'Kurekodi malipo ya deni na pesa iliyorudishwa, endesha held_money_and_repayments.sql kwenye Supabase.' : 'To record repayments and hand-ins, run held_money_and_repayments.sql in Supabase.'}
        </div>
      )}

      <Sheet open={!!pay} onClose={() => setPay(null)} title={pay ? (pay.mode === 'held' ? (sw ? `${pay.person.name} anarudisha pesa` : `${pay.person.name} hands in money`) : (sw ? `${pay.person.name} analipa deni` : `${pay.person.name} repays debt`)) : ''}
        sub={pay ? (pay.mode === 'held' ? (sw ? `Bado iko kwake ${fmt(pay.person.outstanding)}` : `Still held ${fmt(pay.person.outstanding)}`) : (sw ? `Bado anadaiwa ${fmt(pay.person.outstanding)}` : `Still owes ${fmt(pay.person.outstanding)}`)) : undefined}>
        {pay && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <input className="field owed-amount" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))} placeholder={sw ? 'Kiasi' : 'Amount'} />
            <div style={{ fontSize: 11.5, fontWeight: 800, color: 'var(--ink3)' }}>{pay.mode === 'held' ? (sw ? 'Imewekwa wapi?' : 'Where did it go?') : (sw ? 'Imelipwa kupitia' : 'Paid into')}</div>
            <div style={{ display: 'flex', gap: 8 }}>
              {(['cash', 'mobile', 'bank'] as const).map((a) => (
                <button key={a} className="tap" data-to={a} onClick={() => setTo(a)}
                  style={{ flex: 1, padding: '10px 0', borderRadius: 12, fontSize: 12.5, fontWeight: 700, background: to === a ? 'var(--brandSoft)' : 'var(--card2)', color: to === a ? 'var(--brand)' : 'var(--ink2)', border: `1.5px solid ${to === a ? 'var(--brand)' : 'transparent'}` }}>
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
