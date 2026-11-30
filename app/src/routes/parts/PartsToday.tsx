import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppHeader } from '../../components/AppHeader';
import { Sheet } from '../../components/Sheet';
import { Icon } from '../../lib/icons';
import { useSettings } from '../../lib/useSettings';
import { useData } from '../../state/DataContext';
import { useToast } from '../../state/ToastContext';
import { useParts } from '../../state/PartsContext';
import { leftOf, partLabel, stockInCompare, type PartsSale } from '../../lib/parts';
import { customerBalances } from './Customers';
import { NewOrdersBanner } from '../../components/NewOrdersBanner';

/** The shop's day at a glance, and the four things people do all day. */
export function PartsToday() {
  const nav = useNavigate();
  const { fmt, lang, owner } = useSettings();
  const { flash } = useToast();
  const { displayName, pendingReviews, activeBusiness } = useData();
  const { parts, openSales, customers, creditSales, payments, day, voidSale, lastCloseAt, stockIns } = useParts();
  const sw = lang === 'sw';
  const [voiding, setVoiding] = useState<PartsSale | null>(null);
  const [reason, setReason] = useState('');

  const total = openSales.reduce((s, x) => s + Number(x.total), 0);
  const profit = openSales.reduce((s, x) => s + Number(x.profit), 0);
  const credit = openSales.filter((s) => s.payment === 'credit').reduce((s, x) => s + Number(x.total), 0);
  const low = parts.filter((p) => Number(p.price) > 0 && leftOf(p) <= Number(p.low));
  const owed = useMemo(() => customerBalances(customers, creditSales, payments).filter((b) => b.balance > 0), [customers, creditSales, payments]);
  const owedTotal = owed.reduce((s, b) => s + b.balance, 0);
  const daysOpen = lastCloseAt ? Math.floor((Date.now() - new Date(lastCloseAt).getTime()) / 86400000) : null;
  const gaps = useMemo(() => stockInCompare(stockIns).filter((r) => r.sent > 0 && r.gap !== 0), [stockIns]);
  const arrivedToday = stockIns.filter((e) => e.kind === 'arrived' && new Date(e.created_at).toDateString() === new Date().toDateString()).reduce((s, e) => s + e.lines.reduce((t, l) => t + Number(l.qty), 0), 0);

  async function doVoid() {
    if (!voiding) return;
    const err = await voidSale(voiding.id, reason.trim() || 'cancelled');
    if (err) flash(err === 'DAY_SUBMITTED' ? (sw ? 'Siku hii imeshatumwa — haiwezi kufutwa' : 'This day is already submitted — cannot cancel') : err);
    else flash(sw ? 'Mauzo yamefutwa, stock imerudi' : 'Sale cancelled, stock returned');
    setVoiding(null); setReason('');
  }

  const action = (to: string, icon: string, label: string, cls: string) => (
    <button className={`tap card ${cls}`} onClick={() => nav(to)} style={{ padding: '14px 10px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 7, border: 0 }}>
      <span style={{ width: 38, height: 38, borderRadius: 12, background: 'var(--brandSoft)', color: 'var(--brand)', display: 'grid', placeItems: 'center' }}><Icon name={icon} size={18} /></span>
      <span style={{ fontSize: 12.5, fontWeight: 700 }}>{label}</span>
    </button>
  );

  return (
    <div className="screen sb parts-today desk-wide">
      <AppHeader />
      <div style={{ fontSize: 13.5, color: 'var(--ink2)', fontWeight: 500, marginTop: 6 }}>{sw ? 'Karibu' : 'Welcome'}, {displayName}</div>

      {owner && pendingReviews.length > 0 && (
        <button className="tap card" onClick={() => nav('/approval')} style={{ width: '100%', marginTop: 12, padding: '12px 14px', border: 0, textAlign: 'left', background: 'var(--warnSoft)', fontSize: 13, fontWeight: 700, color: 'var(--warn)' }}>
          {sw ? 'Siku inasubiri uhakiki wako — gusa kukagua' : 'A day is waiting for your approval — tap to review'}
        </button>
      )}
      {activeBusiness && <NewOrdersBanner businessId={activeBusiness.id} />}
      {owner && (
        <button className="tap card week-card" onClick={() => nav('/close')} style={{ width: '100%', marginTop: 12, padding: '12px 14px', border: 0, textAlign: 'left', display: 'flex', alignItems: 'center', gap: 10, background: daysOpen !== null && daysOpen >= 7 ? 'var(--warnSoft)' : 'var(--card)' }}>
          <span style={{ width: 34, height: 34, borderRadius: 11, background: 'var(--brandSoft)', color: 'var(--brand)', display: 'grid', placeItems: 'center', flexShrink: 0 }}><Icon name="check" size={16} /></span>
          <span style={{ flex: 1 }}>
            <span style={{ display: 'block', fontSize: 13.5, fontWeight: 600 }}>{sw ? 'Funga stock ya wiki' : 'Weekly stock close'}</span>
            <span style={{ display: 'block', fontSize: 12, color: 'var(--ink3)' }}>{daysOpen === null ? (sw ? 'Bado hujafunga wiki yoyote' : 'No week closed yet') : sw ? `Siku ${daysOpen} tangu kufunga mwisho` : `${daysOpen} day${daysOpen === 1 ? '' : 's'} since the last close`}{gaps.length ? (sw ? ` · bidhaa ${gaps.length} hazilingani` : ` · ${gaps.length} stock-in mismatch${gaps.length > 1 ? 'es' : ''}`) : ''}</span>
          </span>
          <Icon name="right" size={15} />
        </button>
      )}
      {day?.status === 'rejected' && (
        <button className="tap card" onClick={() => nav('/close')} style={{ width: '100%', marginTop: 12, padding: '12px 14px', border: 0, textAlign: 'left', background: 'var(--warnSoft)', fontSize: 13, fontWeight: 700, color: 'var(--warn)' }}>
          {sw ? 'Siku imerudishwa irekebishwe' : 'The day was returned for correction'}{day.owner_comments ? ` — ${day.owner_comments}` : ''}
        </button>
      )}

      <div style={{ marginTop: 14, borderRadius: 26, background: 'var(--grad)', padding: 20, color: '#fff', boxShadow: '0 20px 44px rgba(47,91,255,.3)' }}>
        <div style={{ fontSize: 11.5, fontWeight: 600, opacity: 0.8 }}>{sw ? 'Mauzo wiki hii' : 'Sales this week'}</div>
        <div className="today-total" style={{ fontSize: 28, fontWeight: 700, marginTop: 4, letterSpacing: -0.6 }}>{fmt(total)}</div>
        <div style={{ display: 'flex', gap: 18, marginTop: 8, fontSize: 12, fontWeight: 600, opacity: 0.9, flexWrap: 'wrap' }}>
          <span>{sw ? `Mauzo ${openSales.length}` : `${openSales.length} sales`}</span>
          {owner && <span>{sw ? 'Faida' : 'Profit'} {fmt(profit)}</span>}
          {credit > 0 && <span>{sw ? 'Mkopo' : 'On credit'} {fmt(credit)}</span>}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: owner ? 'repeat(4, 1fr)' : '1fr 1fr', gap: 8, marginTop: 14 }}>
        {action('/sell', 'cash', sw ? 'Uza' : 'Sell', 'act-sell')}
        {action('/stock-in', 'truck', sw ? 'Mzigo umefika' : 'Stock in', 'act-receive')}
        {owner && action('/close', 'check', sw ? 'Funga wiki' : 'Weekly close', 'act-close')}
        {owner && action('/customers', 'users', sw ? 'Mikopo' : 'Credit', 'act-credit')}
      </div>
      {!owner && arrivedToday > 0 && <div style={{ fontSize: 12.5, color: 'var(--ok)', fontWeight: 500, margin: '8px 2px 0' }}>{sw ? `Leo umerekodi vipande ${arrivedToday} vilivyofika` : `You recorded ${arrivedToday} pcs arriving today`}</div>}

      {owner && (
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 12 }}>
        <button className="tap card" onClick={() => nav('/parts')} style={{ padding: 14, border: 0, textAlign: 'left' }}>
          <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 600 }}>{sw ? 'Vimepungua' : 'Running low'}</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 3, color: low.length ? 'var(--warn)' : 'var(--ok)' }}>{low.length}</div>
          <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 500, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{low.slice(0, 2).map((p) => partLabel(p)).join(', ') || (sw ? 'Vyote vipo' : 'All stocked')}</div>
        </button>
        <button className="tap card" onClick={() => nav('/customers')} style={{ padding: 14, border: 0, textAlign: 'left' }}>
          <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 600 }}>{sw ? 'Wanadaiwa (mkopo)' : 'Owed on credit'}</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 3, color: owedTotal ? 'var(--warn)' : 'var(--ok)' }}>{fmt(owedTotal)}</div>
          <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 500, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{owed.slice(0, 2).map((b) => b.c.name).join(', ') || '—'}</div>
        </button>
      </div>
      )}

      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink2)', textTransform: 'uppercase', letterSpacing: 0.4, margin: '18px 2px 8px' }}>{sw ? 'Mauzo ya karibuni' : 'Recent sales'}</div>
      <div className="card" style={{ padding: 4 }}>
        {openSales.length === 0 ? <div style={{ padding: 20, textAlign: 'center', color: 'var(--ink3)', fontSize: 13 }}>{sw ? 'Bado hakuna mauzo.' : 'No sales yet.'}</div>
          : openSales.slice(0, 12).map((s, i) => (
            <div key={s.id} className="recent-sale" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px', borderTop: i ? '1px solid var(--line)' : 'none' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.lines.map((l) => `${l.name}${l.model ? ` ${l.model}` : ''} ×${l.qty}`).join(', ')}</div>
                <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 500 }}>
                  {new Date(s.sold_at).toLocaleTimeString(sw ? 'sw-TZ' : 'en-GB', { hour: '2-digit', minute: '2-digit' })} · {({ cash: 'Cash', mobile: 'M-Pesa', bank: 'Bank', credit: sw ? 'Mkopo' : 'Credit' } as const)[s.payment]}{s.customer_name ? ` · ${s.customer_name}` : ''}{s.staff_name ? ` · ${s.staff_name}` : ''}
                </div>
              </div>
              <div style={{ fontSize: 13, fontWeight: 700 }}>{fmt(Number(s.total))}</div>
              {owner && <button className="icon-btn tap" style={{ width: 28, height: 28 }} onClick={() => setVoiding(s)} aria-label="cancel"><Icon name="x" size={12} /></button>}
            </div>
          ))}
      </div>

      <Sheet open={!!voiding} onClose={() => setVoiding(null)} title={sw ? 'Futa mauzo haya?' : 'Cancel this sale?'} sub={voiding ? fmt(Number(voiding.total)) : undefined}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 13, color: 'var(--ink2)' }}>{sw ? 'Stock inarudi kwenye rafu.' : 'The parts go back into stock.'}</div>
          <input className="field" placeholder={sw ? 'Sababu (mf. kifaa kibaya)' : 'Reason (e.g. wrong part)'} value={reason} onChange={(e) => setReason(e.target.value)} />
          <button className="btn-primary tap" style={{ background: 'var(--bad)' }} onClick={() => void doVoid()}>{sw ? 'Futa mauzo' : 'Cancel sale'}</button>
        </div>
      </Sheet>
    </div>
  );
}
