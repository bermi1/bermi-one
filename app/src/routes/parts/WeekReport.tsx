import { useMemo, useState } from 'react';
import { Icon } from '../../lib/icons';
import { partLabel, type WeekRow } from '../../lib/parts';
import type { StockSession } from '../../lib/types';

/** A closed week's kept report: money, profit, stock in, sold, left, counted, missing — per part. */
export function WeekReport({ session, fmt, sw, shopName }: { session: StockSession; fmt: (n: number) => string; sw: boolean; shopName?: string }) {
  const t = (en: string, swa: string) => (sw ? swa : en);
  const ct = session.counter_totals;
  const w = ct?.week;
  const [all, setAll] = useState(false);
  const rows = useMemo(() => {
    const r = (ct?.rows || []) as WeekRow[];
    return all ? r : r.filter((x) => x.added || x.sold || x.counted !== null || x.sent);
  }, [ct, all]);
  if (!ct || !w) return <div style={{ padding: 20, color: 'var(--ink3)', fontSize: 13 }}>{t('No report kept for this close.', 'Hakuna ripoti iliyohifadhiwa.')}</div>;
  const sales = Number(ct.cash) + Number(ct.mobile) + Number(ct.bank) + Number(ct.credit);
  const d = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(sw ? 'sw-TZ' : 'en-GB', { day: 'numeric', month: 'short' }) : t('start', 'mwanzo'));
  const period = `${d(w.from)} → ${d(w.to)}`;
  const mismatches = (ct.rows || []).filter((x) => x.sent > 0 && x.sent !== x.arrived_staff + x.arrived_owner);

  function share() {
    const missing = (ct!.rows || []).filter((x) => x.diff !== null && x.diff < 0).map((x) => `• ${partLabel(x)}: ${t('missing', 'zinakosekana')} ${-x.diff!} (${fmt(-x.diff! * x.price)})`).join('\n');
    const text = [
      `${shopName || ''} — ${t('Weekly stock close', 'Kufunga stock ya wiki')} ${period}`,
      `${t('Sales', 'Mauzo')}: ${fmt(sales)} (Cash ${fmt(Number(ct!.cash))} · M-Pesa ${fmt(Number(ct!.mobile))} · Bank ${fmt(Number(ct!.bank))} · ${t('Credit', 'Mkopo')} ${fmt(Number(ct!.credit))})`,
      `${t('Profit', 'Faida')}: ${fmt(Number(ct!.profit))}`,
      `${t('Stock in', 'Mzigo ulioingia')}: ${w!.added_qty} ${t('pcs', 'vipande')} (${fmt(w!.added_value)})`,
      `${t('Sold', 'Vilivyouzwa')}: ${w!.sold_qty} ${t('pcs', 'vipande')}`,
      `${t('Missing', 'Vinakosekana')}: ${w!.missing_qty} ${t('pcs', 'vipande')} (${fmt(w!.missing_value)})`,
      missing,
      `${t('Stock left', 'Stock iliyobaki')}: ${w!.stock_qty} ${t('pcs', 'vipande')} · ${fmt(w!.stock_cost)} ${t('at cost', 'kwa bei ya kununua')}`,
    ].filter(Boolean).join('\n');
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
  }

  const k = (label: string, value: string, tone?: string) => (
    <div className="card" style={{ padding: '12px 14px' }}>
      <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 500 }}>{label}</div>
      <div style={{ fontSize: 17, fontWeight: 700, marginTop: 2, letterSpacing: -0.3, color: tone }}>{value}</div>
    </div>
  );

  return (
    <div className="week-report">
      <div style={{ fontSize: 12.5, color: 'var(--ink3)', fontWeight: 500, marginBottom: 10 }}>{period}{session.approved_by_name ? ` · ${session.approved_by_name}` : ''}</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        {k(t('Sales', 'Mauzo'), fmt(sales))}
        {k(t('Profit', 'Faida'), fmt(Number(ct.profit)), 'var(--ok)')}
        {k(t('Stock in', 'Mzigo ulioingia'), `${w.added_qty} · ${fmt(w.added_value)}`)}
        {k(t('Missing', 'Vinakosekana'), `${w.missing_qty} · ${fmt(w.missing_value)}`, w.missing_qty ? 'var(--bad)' : 'var(--ok)')}
        {k(t('Sold', 'Vilivyouzwa'), `${w.sold_qty} ${t('pcs', 'vipande')}`)}
        {k(t('Stock left (cost)', 'Stock iliyobaki (gharama)'), fmt(w.stock_cost))}
      </div>
      <div style={{ fontSize: 12, color: 'var(--ink2)', marginTop: 8 }}>Cash {fmt(Number(ct.cash))} · M-Pesa {fmt(Number(ct.mobile))} · Bank {fmt(Number(ct.bank))} · {t('Credit', 'Mkopo')} {fmt(Number(ct.credit))}</div>
      {mismatches.length > 0 && (
        <div className="card" style={{ padding: 12, marginTop: 10, background: 'var(--warnSoft)' }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--warn)' }}>{t('Sent vs arrived did not match', 'Vilivyotumwa na vilivyofika havikulingana')}</div>
          {mismatches.map((x) => <div key={x.id} style={{ fontSize: 12.5, marginTop: 4 }}>{partLabel(x)}: {t('sent', 'vimetumwa')} {x.sent} · {t('arrived', 'vimefika')} {x.arrived_staff + x.arrived_owner}</div>)}
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '16px 2px 8px' }}>
        <div style={{ fontSize: 13, fontWeight: 600 }}>{t('Item by item', 'Kila bidhaa')}</div>
        <button className="chip tap" onClick={() => setAll((a) => !a)} style={{ fontSize: 11.5, padding: '5px 10px' }}>{all ? t('Only moved items', 'Zilizoguswa tu') : t('Show all', 'Onyesha zote')}</button>
      </div>
      <div className="card week-table" style={{ padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5, minWidth: 520 }}>
          <thead>
            <tr style={{ color: 'var(--ink3)', textAlign: 'right' }}>
              <th style={{ textAlign: 'left', padding: '10px 12px', fontWeight: 500 }}>{t('Item', 'Bidhaa')}</th>
              <th style={{ padding: '10px 6px', fontWeight: 500 }}>{t('Start', 'Mwanzo')}</th>
              <th style={{ padding: '10px 6px', fontWeight: 500 }}>{t('In', 'Ingia')}</th>
              <th style={{ padding: '10px 6px', fontWeight: 500 }}>{t('Sold', 'Uzwa')}</th>
              <th style={{ padding: '10px 6px', fontWeight: 500 }}>{t('Left', 'Baki')}</th>
              <th style={{ padding: '10px 6px', fontWeight: 500 }}>{t('Counted', 'Hesabu')}</th>
              <th style={{ padding: '10px 12px 10px 6px', fontWeight: 500 }}>{t('Diff', 'Tofauti')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.id} className="week-row" style={{ borderTop: '1px solid var(--line)', textAlign: 'right' }}>
                <td style={{ textAlign: 'left', padding: '8px 12px', fontWeight: 500, maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{partLabel(x)}</td>
                <td style={{ padding: '8px 6px' }}>{x.opening}</td>
                <td style={{ padding: '8px 6px', color: x.added ? 'var(--brand)' : undefined }}>{x.added || '—'}</td>
                <td style={{ padding: '8px 6px' }}>{x.sold || '—'}</td>
                <td style={{ padding: '8px 6px' }}>{x.expected}</td>
                <td style={{ padding: '8px 6px' }}>{x.counted ?? '—'}</td>
                <td style={{ padding: '8px 12px 8px 6px', fontWeight: 600, color: x.diff === null ? 'var(--ink3)' : x.diff < 0 ? 'var(--bad)' : x.diff > 0 ? 'var(--warn)' : 'var(--ok)' }}>{x.diff === null ? '—' : x.diff === 0 ? '✓' : x.diff > 0 ? `+${x.diff}` : x.diff}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button className="btn-ghost tap" style={{ width: '100%', marginTop: 12 }} onClick={share}><Icon name="share" size={14} /> {t('Send report on WhatsApp', 'Tuma ripoti WhatsApp')}</button>
    </div>
  );
}
