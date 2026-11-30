import { useMemo, useState } from 'react';
import { ScreenHeader } from '../../components/ScreenHeader';
import { Sheet } from '../../components/Sheet';
import { QtyInput } from '../../components/QtyInput';
import { Icon } from '../../lib/icons';
import { useSettings } from '../../lib/useSettings';
import { useToast } from '../../state/ToastContext';
import { useParts } from '../../state/PartsContext';
import { leftOf, partLabel } from '../../lib/parts';
import type { ClosingItemKind, Product } from '../../lib/types';

type Acct = 'cash' | 'mobile' | 'bank';
type ListMode = 'sold' | 'all' | 'value' | 'random';

/**
 * Close the day: the money counted against the counter sales, and a stock
 * count (all parts or a spot check) against what the counter says is left.
 * Staff submit; the owner approves or returns it.
 */
export function PartsClose() {
  const { fmt, lang, owner } = useSettings();
  const { flash } = useToast();
  const { parts, openSales, day, dayMoney, setCount, setDayMoney, addDayItem, removeDayItem, submitDay, verifyDay, returnDay } = useParts();
  const sw = lang === 'sw';
  const [mode, setMode] = useState<ListMode>('sold');
  const [busy, setBusy] = useState(false);
  const [item, setItem] = useState<{ kind: ClosingItemKind; amount: string; note: string } | null>(null);
  const [returning, setReturning] = useState<string | null>(null);

  const status = day?.status || 'open';
  const frozen = status === 'submitted';
  const counts = (day?.counts || {}) as Record<string, number>;
  const items = day?.closing_items || [];

  // What the counter sold in this day, per part and per payment.
  const sold = useMemo(() => {
    const per: Record<string, number> = { ...(day && day.status !== 'open' ? day.counter_totals?.per || {} : {}) };
    const by: Record<Acct | 'credit', number> = { cash: 0, mobile: 0, bank: 0, credit: 0 };
    if (day && day.status !== 'open' && day.counter_totals) { by.cash = day.counter_totals.cash; by.mobile = day.counter_totals.mobile; by.bank = day.counter_totals.bank; by.credit = day.counter_totals.credit; }
    if (!frozen) for (const s of openSales) {
      by[s.payment] += Number(s.total);
      for (const l of s.lines) per[l.product_id] = (per[l.product_id] || 0) + Number(l.qty);
    }
    return { per, by, total: by.cash + by.mobile + by.bank + by.credit };
  }, [day, openSales, frozen]);

  // Expected on the shelf: frozen day = opening + added − that day's sales; open day = what is left now.
  const expectedOf = (p: Product) => (frozen ? Number(p.opening) + Number(p.added) - (sold.per[p.id] || 0) : leftOf(p));

  const list = useMemo(() => {
    const withStock = parts.filter((p) => expectedOf(p) > 0 || counts[p.id] !== undefined || sold.per[p.id]);
    if (mode === 'all') return parts;
    if (mode === 'sold') return parts.filter((p) => sold.per[p.id] || counts[p.id] !== undefined);
    if (mode === 'value') return [...withStock].sort((a, b) => Number(b.price) - Number(a.price)).slice(0, 15);
    // A fixed "random" 15 for the day, so two phones counting see the same parts.
    const seed = (day?.session_date || '').split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
    return [...withStock].sort((a, b) => ((parseInt(a.id.slice(0, 8), 16) ^ seed) >>> 0) - ((parseInt(b.id.slice(0, 8), 16) ^ seed) >>> 0)).slice(0, 15);
  }, [parts, mode, sold, counts, day]); // eslint-disable-line react-hooks/exhaustive-deps

  const diffs = parts.filter((p) => counts[p.id] !== undefined).map((p) => ({ p, d: Math.round((Number(counts[p.id]) - expectedOf(p)) * 100) / 100 })).filter((x) => x.d !== 0);
  const missingValue = diffs.filter((x) => x.d < 0).reduce((s, x) => s - x.d * Number(x.p.price), 0);

  const collected: Record<Acct, number> = { cash: Number(day?.cash || 0), mobile: Number(day?.mobile || 0), bank: Number(day?.bank_in || 0) };
  const expectedMoney: Record<Acct, number> = {
    cash: sold.by.cash + dayMoney.in.cash - dayMoney.out.cash,
    mobile: sold.by.mobile + dayMoney.in.mobile - dayMoney.out.mobile,
    bank: sold.by.bank + dayMoney.in.bank - dayMoney.out.bank,
  };
  const itemsTotal = items.reduce((s, i) => s + Number(i.amount), 0);
  const moneyGap = (expectedMoney.cash + expectedMoney.mobile + expectedMoney.bank) - (collected.cash + collected.mobile + collected.bank) - itemsTotal;
  const gapText = (g: number) => (Math.round(g) === 0 ? (sw ? 'Imelingana' : 'Balanced') : g > 0 ? `${sw ? 'Pungufu' : 'Short'} ${fmt(g)}` : `${sw ? 'Ziada' : 'Over'} ${fmt(-g)}`);
  const dayLabel = day ? new Date(`${day.session_date}T12:00:00Z`).toLocaleDateString(sw ? 'sw-TZ' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' }) : (sw ? 'Leo' : 'Today');
  const acctLabel: Record<Acct, string> = { cash: 'Cash', mobile: 'M-Pesa', bank: 'Bank' };
  const field: Record<Acct, 'cash' | 'mobile' | 'bank_in'> = { cash: 'cash', mobile: 'mobile', bank: 'bank_in' };

  async function submit() {
    setBusy(true);
    const err = await submitDay();
    setBusy(false);
    flash(err || (sw ? 'Imetumwa kwa owner kuhakiki' : 'Sent to the owner to approve'));
  }
  async function approve() {
    setBusy(true);
    const err = await verifyDay();
    setBusy(false);
    flash(err ? (err === 'OWNER_ONLY' ? (sw ? 'Owner pekee' : 'Owner only') : err) : (sw ? 'Siku imefungwa' : 'Day closed'));
  }

  return (
    <div className="screen sb parts-close">
      <ScreenHeader title={frozen ? (sw ? 'Hakiki siku' : 'Review the day') : (sw ? 'Funga siku' : 'Close the day')} sub={`${dayLabel}${day?.submitted_by_name && frozen ? ` · ${day.submitted_by_name}` : ''}`} />

      {status === 'rejected' && day?.owner_comments && (
        <div className="card" style={{ padding: '11px 14px', marginBottom: 12, background: 'var(--warnSoft)', fontSize: 12.5, fontWeight: 600, color: 'var(--ink2)' }}>
          {sw ? 'Owner amerudisha: ' : 'Returned by the owner: '}{day.owner_comments}
        </div>
      )}

      {/* Money */}
      <div className="card" style={{ padding: 16, marginBottom: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10 }}>
          <div style={{ fontSize: 13, fontWeight: 700 }}>{sw ? 'Pesa' : 'Money'}</div>
          <div style={{ fontSize: 12, color: 'var(--ink3)', fontWeight: 600 }}>{sw ? 'Mauzo ya kaunta' : 'Counter sales'} {fmt(sold.total)}</div>
        </div>
        {(['cash', 'mobile', 'bank'] as Acct[]).map((a) => (
          <div key={a} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', borderTop: '1px solid var(--line)' }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 600 }}>{acctLabel[a]}</div>
              <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 500 }}>{sw ? 'Inatarajiwa' : 'Expected'} {fmt(expectedMoney[a])}</div>
            </div>
            <input className={`money-${a}`} inputMode="numeric" disabled={frozen} value={collected[a] || ''} placeholder="0"
              onChange={(e) => void setDayMoney(field[a], Number(e.target.value.replace(/[^0-9]/g, '')) || 0)}
              style={{ width: 120, textAlign: 'right', padding: '9px 10px', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--card2)', fontSize: 14, fontWeight: 600 }} />
          </div>
        ))}
        {sold.by.credit > 0 && <div style={{ fontSize: 12, color: 'var(--ink2)', fontWeight: 600, padding: '7px 0', borderTop: '1px solid var(--line)' }}>{sw ? 'Mauzo ya mkopo' : 'Sold on credit'} · {fmt(sold.by.credit)} <span style={{ color: 'var(--ink3)', fontWeight: 500 }}>{sw ? '(hayaingii kwenye pesa)' : '(not in the money)'}</span></div>}
        {items.map((i) => (
          <div key={i.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 0', borderTop: '1px solid var(--line)', fontSize: 12.5, fontWeight: 600 }}>
            <span style={{ flex: 1 }}>{i.kind === 'debt' ? (sw ? 'Deni la mfanyakazi' : 'Staff debt') : (sw ? 'Matumizi' : 'Expense')} — {i.note || '—'}</span>
            <span>{fmt(Number(i.amount))}</span>
            {!frozen && <button className="icon-btn tap" style={{ width: 26, height: 26 }} onClick={() => void removeDayItem(i.id)} aria-label="remove"><Icon name="x" size={12} /></button>}
          </div>
        ))}
        {!frozen && (
          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            <button className="chip tap" onClick={() => setItem({ kind: 'expense', amount: '', note: '' })}>+ {sw ? 'Matumizi' : 'Expense'}</button>
            <button className="chip tap" onClick={() => setItem({ kind: 'debt', amount: '', note: '' })}>+ {sw ? 'Deni la mfanyakazi' : 'Staff debt'}</button>
          </div>
        )}
        <div className="money-result" style={{ marginTop: 12, padding: '10px 12px', borderRadius: 12, background: Math.round(moneyGap) === 0 ? 'var(--okSoft)' : moneyGap > 0 ? 'var(--badSoft)' : 'var(--warnSoft)', fontSize: 14, fontWeight: 700, color: Math.round(moneyGap) === 0 ? 'var(--ok)' : moneyGap > 0 ? 'var(--bad)' : 'var(--warn)' }}>
          {gapText(moneyGap)}
        </div>
      </div>

      {/* Stock check */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', margin: '4px 2px 8px' }}>
        <div style={{ fontSize: 13, fontWeight: 700 }}>{sw ? 'Hakiki stock' : 'Stock check'}</div>
        <div style={{ fontSize: 12, color: 'var(--ink3)', fontWeight: 600 }}>{sw ? `Vimehesabiwa ${Object.keys(counts).length}` : `${Object.keys(counts).length} counted`}</div>
      </div>
      <div className="sb" style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 8 }}>
        {([['sold', sw ? 'Vilivyouzwa leo' : 'Sold today'], ['value', sw ? 'Vya thamani' : 'High value'], ['random', sw ? '15 bila mpangilio' : 'Random 15'], ['all', sw ? 'Vyote' : 'All parts']] as [ListMode, string][]).map(([m, l]) => (
          <button key={m} className="chip tap" data-mode={m} onClick={() => setMode(m)} style={{ flexShrink: 0, ...(mode === m ? { background: 'var(--brand)', color: 'var(--brandInk)', borderColor: 'var(--brand)' } : {}) }}>{l}</button>
        ))}
      </div>
      <div className="card" style={{ padding: 4, marginBottom: 12 }}>
        {list.length === 0 ? <div style={{ padding: 20, textAlign: 'center', color: 'var(--ink3)', fontSize: 13 }}>{sw ? 'Hakuna vifaa hapa.' : 'Nothing to count here.'}</div>
          : list.map((p, i) => {
            const exp = expectedOf(p);
            const c = counts[p.id];
            const d = c === undefined ? null : Math.round((Number(c) - exp) * 100) / 100;
            return (
              <div key={p.id} className="count-row" data-part={partLabel(p)} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 10px', borderTop: i ? '1px solid var(--line)' : 'none' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>{partLabel(p)}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 600 }}>
                    {sw ? 'Zinatarajiwa' : 'Expected'} {exp}{sold.per[p.id] ? ` · ${sw ? 'zimeuzwa' : 'sold'} ${sold.per[p.id]}` : ''}
                    {d !== null && d !== 0 && <span className="count-diff" style={{ color: d < 0 ? 'var(--bad)' : 'var(--warn)' }}> · {d < 0 ? (sw ? `zinakosekana ${-d}` : `missing ${-d}`) : (sw ? `ziada ${d}` : `extra ${d}`)}</span>}
                    {d === 0 && <span style={{ color: 'var(--ok)' }}> · ✓</span>}
                  </div>
                </div>
                <QtyInput value={c ?? null} disabled={frozen} onValue={(v) => void setCount(p.id, v)} placeholder={String(exp)}
                  style={{ width: 70, textAlign: 'right', padding: '8px 9px', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--card2)', fontSize: 14, fontWeight: 600 }} />
              </div>
            );
          })}
      </div>

      {diffs.length > 0 && (
        <div className="card count-summary" style={{ padding: 14, marginBottom: 14, background: missingValue > 0 ? 'var(--badSoft)' : 'var(--warnSoft)' }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: missingValue > 0 ? 'var(--bad)' : 'var(--warn)' }}>
            {missingValue > 0 ? (sw ? `Vinakosekana — thamani ${fmt(missingValue)}` : `Missing — worth ${fmt(missingValue)}`) : (sw ? 'Ziada kwenye hesabu' : 'Extra in the count')}
          </div>
          {diffs.map(({ p, d }) => (
            <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, fontWeight: 600, marginTop: 5, color: 'var(--ink2)' }}>
              <span>{partLabel(p)}</span>
              <span>{d < 0 ? `${sw ? 'zinakosekana' : 'missing'} ${-d} · ${fmt(-d * Number(p.price))}` : `${sw ? 'ziada' : 'extra'} ${d}`}</span>
            </div>
          ))}
          <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 500, marginTop: 6 }}>{sw ? 'Kinachokosekana mara nyingi ni kilichouzwa bila kurekodiwa kwenye kaunta.' : 'Missing usually means sold without being recorded at the counter.'}</div>
        </div>
      )}

      {!frozen && (
        <button className="btn-primary tap close-submit" style={{ width: '100%' }} data-disabled={busy} onClick={() => void submit()}>
          {sw ? 'Tuma kwa owner' : 'Submit for approval'}
        </button>
      )}
      {frozen && owner && (
        <div style={{ display: 'flex', gap: 10 }}>
          <button className="btn-ghost tap" style={{ flex: 1 }} onClick={() => setReturning('')}>{sw ? 'Rudisha' : 'Return'}</button>
          <button className="btn-primary tap close-approve" style={{ flex: 1 }} data-disabled={busy} onClick={() => void approve()}>{sw ? 'Hakiki na funga' : 'Approve & close'}</button>
        </div>
      )}
      {frozen && !owner && <div className="card" style={{ padding: 16, textAlign: 'center', fontSize: 13, fontWeight: 600, color: 'var(--ink2)' }}>{sw ? 'Inasubiri owner ahakiki.' : 'Waiting for the owner to approve.'}</div>}

      <Sheet open={!!item} onClose={() => setItem(null)} title={item?.kind === 'debt' ? (sw ? 'Deni la mfanyakazi' : 'Staff debt') : (sw ? 'Matumizi' : 'Expense')}>
        {item && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input className="field" autoFocus inputMode="numeric" placeholder={sw ? 'Kiasi' : 'Amount'} value={item.amount} onChange={(e) => setItem({ ...item, amount: e.target.value.replace(/[^0-9]/g, '') })} />
            <input className="field" placeholder={item.kind === 'debt' ? (sw ? 'Nani anadaiwa?' : 'Who owes it?') : (sw ? 'Maelezo' : 'Note')} value={item.note} onChange={(e) => setItem({ ...item, note: e.target.value })} />
            <button className="btn-primary tap" data-disabled={!Number(item.amount)} onClick={() => { void addDayItem(item.kind, Number(item.amount), item.note.trim()); setItem(null); }}>{sw ? 'Ongeza' : 'Add'}</button>
          </div>
        )}
      </Sheet>
      <Sheet open={returning !== null} onClose={() => setReturning(null)} title={sw ? 'Rudisha irekebishwe' : 'Return for correction'}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <input className="field" autoFocus placeholder={sw ? 'Nini kirekebishwe?' : 'What needs fixing?'} value={returning || ''} onChange={(e) => setReturning(e.target.value)} />
          <button className="btn-primary tap" onClick={() => { void returnDay(returning || ''); setReturning(null); }}>{sw ? 'Rudisha' : 'Return'}</button>
        </div>
      </Sheet>
    </div>
  );
}
