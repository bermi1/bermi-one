import { useMemo, useState } from 'react';
import { ScreenHeader } from '../../components/ScreenHeader';
import { Sheet } from '../../components/Sheet';
import { QtyInput } from '../../components/QtyInput';
import { Icon } from '../../lib/icons';
import { useSettings } from '../../lib/useSettings';
import { useToast } from '../../state/ToastContext';
import { useData } from '../../state/DataContext';
import { useParts } from '../../state/PartsContext';
import { leftOf, matchesPart, partLabel, stockInCompare } from '../../lib/parts';
import type { ClosingItemKind, Product, StockSession } from '../../lib/types';
import { WeekReport } from './WeekReport';

type Acct = 'cash' | 'mobile' | 'bank';
type ListMode = 'moved' | 'all' | 'value' | 'random';

/**
 * The owner's weekly stock close. For every part: what the week started with,
 * what came in, what the counter sold, what should be left — against the
 * count. Money counted against the week's sales. Closing keeps the report
 * and opens next week on the count.
 */
export function PartsClose() {
  const { fmt, lang } = useSettings();
  const { flash } = useToast();
  const { activeBusiness } = useData();
  const { parts, openSales, day, dayMoney, lastCloseAt, stockIns, setCount, setDayMoney, addDayItem, removeDayItem, closeWeek } = useParts();
  const sw = lang === 'sw';
  const t = (en: string, swa: string) => (sw ? swa : en);
  const [mode, setMode] = useState<ListMode>('moved');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [report, setReport] = useState<StockSession | null>(null);
  const [item, setItem] = useState<{ kind: ClosingItemKind; amount: string; note: string } | null>(null);

  const counts = (day?.counts || {}) as Record<string, number>;
  const items = day?.closing_items || [];

  // This week's counter sales, per part and per payment.
  const sold = useMemo(() => {
    const per: Record<string, number> = {};
    const by: Record<Acct | 'credit', number> = { cash: 0, mobile: 0, bank: 0, credit: 0 };
    let profit = 0;
    for (const s of openSales) {
      by[s.payment] += Number(s.total);
      profit += Number(s.profit);
      for (const l of s.lines) per[l.product_id] = (per[l.product_id] || 0) + Number(l.qty);
    }
    return { per, by, profit, total: by.cash + by.mobile + by.bank + by.credit };
  }, [openSales]);
  const addedOf = (p: Product) => Number(p.added) + Number(p.incoming || 0);
  const expectedOf = (p: Product) => leftOf(p);
  const addedQty = parts.reduce((s, p) => s + addedOf(p), 0);
  const addedValue = parts.reduce((s, p) => s + addedOf(p) * Number(p.cost || 0), 0);
  const soldQty = Object.values(sold.per).reduce((s, n) => s + n, 0);
  const mismatches = useMemo(() => stockInCompare(stockIns).filter((r) => r.sent > 0 && r.gap !== 0), [stockIns]);

  const list = useMemo(() => {
    let base = parts;
    if (q.trim()) base = base.filter((p) => matchesPart(p, q));
    else if (mode === 'moved') base = parts.filter((p) => sold.per[p.id] || addedOf(p) || counts[p.id] !== undefined);
    else if (mode === 'value') base = [...parts].filter((p) => expectedOf(p) > 0).sort((a, b) => Number(b.price) * expectedOf(b) - Number(a.price) * expectedOf(a)).slice(0, 20);
    else if (mode === 'random') {
      const seed = (lastCloseAt || 'start').split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
      base = [...parts].filter((p) => expectedOf(p) > 0).sort((a, b) => ((parseInt(a.id.slice(0, 8), 16) ^ seed) >>> 0) - ((parseInt(b.id.slice(0, 8), 16) ^ seed) >>> 0)).slice(0, 20);
    }
    return base;
  }, [parts, mode, q, sold, counts, lastCloseAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const diffs = parts.filter((p) => counts[p.id] !== undefined).map((p) => ({ p, d: Math.round((Number(counts[p.id]) - expectedOf(p)) * 100) / 100 })).filter((x) => x.d !== 0);
  const missingQty = diffs.filter((x) => x.d < 0).reduce((s, x) => s - x.d, 0);
  const missingValue = diffs.filter((x) => x.d < 0).reduce((s, x) => s - x.d * Number(x.p.price), 0);

  const collected: Record<Acct, number> = { cash: Number(day?.cash || 0), mobile: Number(day?.mobile || 0), bank: Number(day?.bank_in || 0) };
  const expectedMoney: Record<Acct, number> = {
    cash: sold.by.cash + dayMoney.in.cash - dayMoney.out.cash,
    mobile: sold.by.mobile + dayMoney.in.mobile - dayMoney.out.mobile,
    bank: sold.by.bank + dayMoney.in.bank - dayMoney.out.bank,
  };
  const itemsTotal = items.reduce((s, i) => s + Number(i.amount), 0);
  const counted = collected.cash + collected.mobile + collected.bank;
  const moneyGap = (expectedMoney.cash + expectedMoney.mobile + expectedMoney.bank) - counted - itemsTotal;
  const gapText = (g: number) => (Math.round(g) === 0 ? t('Balanced', 'Imelingana') : g > 0 ? `${t('Short', 'Pungufu')} ${fmt(g)}` : `${t('Over', 'Ziada')} ${fmt(-g)}`);
  const acctLabel: Record<Acct, string> = { cash: 'Cash', mobile: 'M-Pesa', bank: 'Bank' };
  const field: Record<Acct, 'cash' | 'mobile' | 'bank_in'> = { cash: 'cash', mobile: 'mobile', bank: 'bank_in' };
  const since = lastCloseAt ? new Date(lastCloseAt) : null;
  const days = since ? Math.max(1, Math.round((Date.now() - since.getTime()) / 86400000)) : null;
  const period = since ? t(`Since ${since.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })} · ${days} day${days === 1 ? '' : 's'}`, `Tangu ${since.toLocaleDateString('sw-TZ', { weekday: 'short', day: 'numeric', month: 'short' })} · siku ${days}`) : t('First close', 'Kufunga kwa kwanza');

  async function close() {
    setBusy(true);
    const r = await closeWeek();
    setBusy(false);
    setConfirm(false);
    if (r.error) { flash(r.error === 'RUN_SQL' ? t('Run parts_weekly.sql in Supabase first', 'Endesha parts_weekly.sql kwenye Supabase kwanza') : r.error === 'OWNER_ONLY' ? t('Owner only', 'Mmiliki pekee') : r.error); return; }
    flash(t('Week closed — next week starts from your count', 'Wiki imefungwa — wiki ijayo inaanza na hesabu yako'));
    if (r.session) setReport(r.session);
  }

  const kpi = (label: string, value: string, sub?: string, tone?: string) => (
    <div className="card" style={{ padding: '12px 14px' }}>
      <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 500 }}>{label}</div>
      <div style={{ fontSize: 18, fontWeight: 700, marginTop: 2, letterSpacing: -0.4, color: tone }}>{value}</div>
      {sub && <div style={{ fontSize: 11.5, color: 'var(--ink3)', marginTop: 1 }}>{sub}</div>}
    </div>
  );

  return (
    <div className="screen sb parts-close desk-wide">
      <ScreenHeader title={t('Weekly stock close', 'Kufunga stock ya wiki')} sub={period} />

      <div className="week-kpis" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, marginBottom: 12 }}>
        {kpi(t('Sales this week', 'Mauzo wiki hii'), fmt(sold.total), t(`${openSales.length} sales · ${soldQty} pcs`, `mauzo ${openSales.length} · vipande ${soldQty}`))}
        {kpi(t('Profit', 'Faida'), fmt(sold.profit), undefined, 'var(--ok)')}
        {kpi(t('Stock in', 'Mzigo ulioingia'), `${addedQty} ${t('pcs', 'vipande')}`, fmt(addedValue))}
        {kpi(t('Missing in count', 'Vinakosekana'), `${missingQty} ${t('pcs', 'vipande')}`, fmt(missingValue), missingQty ? 'var(--bad)' : undefined)}
      </div>

      {mismatches.length > 0 && (
        <div className="card" style={{ padding: 14, marginBottom: 12, background: 'var(--warnSoft)' }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--warn)', display: 'flex', gap: 6, alignItems: 'center' }}><Icon name="alert" size={15} />{t('Stock sent vs arrived does not match', 'Mzigo uliotumwa na uliofika haulingani')}</div>
          {mismatches.map((r) => <div key={r.id} style={{ fontSize: 12.5, marginTop: 4 }}>{r.label}: {t('sent', 'umetumwa')} {r.sent} · {t('arrived', 'umefika')} {r.arrived} <b style={{ color: 'var(--bad)' }}>({r.gap > 0 ? `+${r.gap}` : r.gap})</b></div>)}
        </div>
      )}

      <div className="desk even">
        <div className="desk-main">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', margin: '4px 2px 8px' }}>
            <div style={{ fontSize: 14, fontWeight: 600 }}>{t('Count the stock', 'Hesabu stock')}</div>
            <div style={{ fontSize: 12, color: 'var(--ink3)', fontWeight: 500 }}>{t(`${Object.keys(counts).length} counted`, `Vimehesabiwa ${Object.keys(counts).length}`)}</div>
          </div>
          <input className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Find a part to count…', 'Tafuta kifaa cha kuhesabu…')} style={{ width: '100%', marginBottom: 8 }} />
          {!q && (
            <div className="sb" style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 8 }}>
              {([['moved', t('Moved this week', 'Vilivyoguswa wiki hii')], ['value', t('High value', 'Vya thamani')], ['random', t('Spot check 20', 'Hakiki 20')], ['all', t('All parts', 'Vyote')]] as [ListMode, string][]).map(([m, l]) => (
                <button key={m} className="chip tap" data-mode={m} onClick={() => setMode(m)} style={{ flexShrink: 0, ...(mode === m ? { background: 'var(--brand)', color: 'var(--brandInk)', borderColor: 'var(--brand)' } : {}) }}>{l}</button>
              ))}
            </div>
          )}
          <div className="card" style={{ padding: 4, marginBottom: 12 }}>
            {list.length === 0 ? <div style={{ padding: 20, textAlign: 'center', color: 'var(--ink3)', fontSize: 13 }}>{t('Nothing here.', 'Hakuna kitu hapa.')}</div>
              : list.map((p, i) => {
                const exp = expectedOf(p);
                const c = counts[p.id];
                const d = c === undefined ? null : Math.round((Number(c) - exp) * 100) / 100;
                return (
                  <div key={p.id} className="count-row" data-part={partLabel(p)} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px', borderTop: i ? '1px solid var(--line)' : 'none' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13.5, fontWeight: 600 }}>{partLabel(p)}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 500, marginTop: 1 }}>
                        {t('Start', 'Mwanzo')} {Number(p.opening)} · {t('In', 'Ingia')} {addedOf(p)} · {t('Sold', 'Uzwa')} {sold.per[p.id] || 0} · <b style={{ color: 'var(--ink2)', fontWeight: 600 }}>{t('Left', 'Baki')} {exp}</b>
                        {d !== null && d !== 0 && <span className="count-diff" style={{ color: d < 0 ? 'var(--bad)' : 'var(--warn)', fontWeight: 600 }}> · {d < 0 ? t(`missing ${-d}`, `zinakosekana ${-d}`) : t(`extra ${d}`, `ziada ${d}`)}</span>}
                        {d === 0 && <span style={{ color: 'var(--ok)' }}> · ✓</span>}
                      </div>
                    </div>
                    <QtyInput value={c ?? null} onValue={(v) => void setCount(p.id, v)} placeholder={String(exp)}
                      style={{ width: 72, textAlign: 'right', padding: '9px 10px', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--card2)', fontSize: 14, fontWeight: 600 }} />
                  </div>
                );
              })}
          </div>
          {diffs.length > 0 && (
            <div className="card count-summary" style={{ padding: 14, marginBottom: 14, background: missingValue > 0 ? 'var(--badSoft)' : 'var(--warnSoft)' }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: missingValue > 0 ? 'var(--bad)' : 'var(--warn)' }}>
                {missingValue > 0 ? t(`Missing — worth ${fmt(missingValue)}`, `Vinakosekana — thamani ${fmt(missingValue)}`) : t('Extra in the count', 'Ziada kwenye hesabu')}
              </div>
              {diffs.map(({ p, d }) => (
                <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, fontWeight: 500, marginTop: 5, color: 'var(--ink2)' }}>
                  <span>{partLabel(p)}</span>
                  <span>{d < 0 ? `${t('missing', 'zinakosekana')} ${-d} · ${fmt(-d * Number(p.price))}` : `${t('extra', 'ziada')} ${d}`}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="desk-side">
          <div className="card" style={{ padding: 16, marginBottom: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10 }}>
              <div style={{ fontSize: 14, fontWeight: 600 }}>{t('Money this week', 'Pesa ya wiki')}</div>
              <div style={{ fontSize: 12, color: 'var(--ink3)', fontWeight: 500 }}>{t('Sales', 'Mauzo')} {fmt(sold.total)}</div>
            </div>
            {(['cash', 'mobile', 'bank'] as Acct[]).map((a) => (
              <div key={a} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', borderTop: '1px solid var(--line)' }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{acctLabel[a]}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 500 }}>{t('Expected', 'Inatarajiwa')} {fmt(expectedMoney[a])}</div>
                </div>
                <input className={`money-${a}`} inputMode="numeric" value={collected[a] || ''} placeholder="0"
                  onChange={(e) => void setDayMoney(field[a], Number(e.target.value.replace(/[^0-9]/g, '')) || 0)}
                  style={{ width: 120, textAlign: 'right', padding: '9px 10px', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--card2)', fontSize: 14, fontWeight: 600 }} />
              </div>
            ))}
            {sold.by.credit > 0 && <div style={{ fontSize: 12, color: 'var(--ink2)', fontWeight: 500, padding: '7px 0', borderTop: '1px solid var(--line)' }}>{t('Sold on credit', 'Mauzo ya mkopo')} · {fmt(sold.by.credit)} <span style={{ color: 'var(--ink3)' }}>{t('(not in the money)', '(hayaingii kwenye pesa)')}</span></div>}
            {items.map((i) => (
              <div key={i.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 0', borderTop: '1px solid var(--line)', fontSize: 12.5, fontWeight: 500 }}>
                <span style={{ flex: 1 }}>{i.kind === 'debt' ? t('Staff debt', 'Deni la mfanyakazi') : t('Expense', 'Matumizi')} — {i.note || '—'}</span>
                <span>{fmt(Number(i.amount))}</span>
                <button className="icon-btn tap" style={{ width: 26, height: 26 }} onClick={() => void removeDayItem(i.id)} aria-label="remove"><Icon name="x" size={12} /></button>
              </div>
            ))}
            <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
              <button className="chip tap" onClick={() => setItem({ kind: 'expense', amount: '', note: '' })}>+ {t('Expense', 'Matumizi')}</button>
              <button className="chip tap" onClick={() => setItem({ kind: 'debt', amount: '', note: '' })}>+ {t('Staff debt', 'Deni la mfanyakazi')}</button>
            </div>
            {counted > 0 && (
              <div className="money-result" style={{ marginTop: 12, padding: '10px 12px', borderRadius: 12, background: Math.round(moneyGap) === 0 ? 'var(--okSoft)' : moneyGap > 0 ? 'var(--badSoft)' : 'var(--warnSoft)', fontSize: 14, fontWeight: 600, color: Math.round(moneyGap) === 0 ? 'var(--ok)' : moneyGap > 0 ? 'var(--bad)' : 'var(--warn)' }}>
                {gapText(moneyGap)}
              </div>
            )}
          </div>
          <button className="btn-primary tap close-week" style={{ width: '100%' }} data-disabled={busy} onClick={() => setConfirm(true)}>{t('Close the week', 'Funga wiki')}</button>
          <div style={{ fontSize: 12, color: 'var(--ink3)', textAlign: 'center', marginTop: 8 }}>{t('Uncounted parts carry on with what should be left.', 'Visivyohesabiwa vinaendelea na kinachotarajiwa.')}</div>
        </div>
      </div>

      <Sheet open={confirm} onClose={() => setConfirm(false)} title={t('Close the week?', 'Funga wiki?')} sub={period}>
        <div style={{ display: 'grid', gap: 6, fontSize: 13.5 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{t('Sales', 'Mauzo')}</span><b>{fmt(sold.total)}</b></div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{t('Profit', 'Faida')}</span><b style={{ color: 'var(--ok)' }}>{fmt(sold.profit)}</b></div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{t('Parts counted', 'Vilivyohesabiwa')}</span><b>{Object.keys(counts).length}</b></div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{t('Missing', 'Vinakosekana')}</span><b style={{ color: missingQty ? 'var(--bad)' : undefined }}>{missingQty} · {fmt(missingValue)}</b></div>
          <button className="btn-primary tap close-week-go" style={{ marginTop: 10 }} data-disabled={busy} onClick={() => void close()}>{busy ? '…' : t('Close the week', 'Funga wiki')}</button>
        </div>
      </Sheet>

      <Sheet open={!!report} onClose={() => setReport(null)} title={t('Week closed', 'Wiki imefungwa')}>
        {report && <WeekReport session={report} fmt={fmt} sw={sw} shopName={activeBusiness?.name} />}
      </Sheet>

      <Sheet open={!!item} onClose={() => setItem(null)} title={item?.kind === 'debt' ? t('Staff debt', 'Deni la mfanyakazi') : t('Expense', 'Matumizi')}>
        {item && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input className="field" autoFocus inputMode="numeric" placeholder={t('Amount', 'Kiasi')} value={item.amount} onChange={(e) => setItem({ ...item, amount: e.target.value.replace(/[^0-9]/g, '') })} />
            <input className="field" placeholder={item.kind === 'debt' ? t('Who owes it?', 'Nani anadaiwa?') : t('Note', 'Maelezo')} value={item.note} onChange={(e) => setItem({ ...item, note: e.target.value })} />
            <button className="btn-primary tap" data-disabled={!Number(item.amount)} onClick={() => { void addDayItem(item.kind, Number(item.amount), item.note.trim()); setItem(null); }}>{t('Add', 'Ongeza')}</button>
          </div>
        )}
      </Sheet>
    </div>
  );
}
