import { useEffect, useMemo, useState } from 'react';
import { ScreenHeader } from '../../components/ScreenHeader';
import { useSettings } from '../../lib/useSettings';
import { useData } from '../../state/DataContext';
import { useToast } from '../../state/ToastContext';
import { useParts } from '../../state/PartsContext';
import { supabase } from '../../lib/supabase';
import { presetRange, type PresetId } from '../../lib/reporting';
import { leftOf, partLabel, type PartsSale } from '../../lib/parts';
import { customerBalances } from './Customers';
import { brandCover, brandCss, brandFooter, esc, openPrintable, printButton, printCss } from '../../lib/printKit';
import type { StockSession } from '../../lib/types';
import { Sheet } from '../../components/Sheet';
import { WeekReport } from './WeekReport';

const PRESETS: PresetId[] = ['today', 'last7', 'last30', 'thisMonth'];

/** Sales, profit, what sells and what sits, by bike model, count differences, credit and suppliers. */
export function PartsReports() {
  const { fmt, lang } = useSettings();
  const { flash } = useToast();
  const { activeBusiness } = useData();
  const { parts, customers, creditSales, payments, suppliers, deliveries, supplierPayments, closes } = useParts();
  const [openClose, setOpenClose] = useState<StockSession | null>(null);
  const sw = lang === 'sw';
  const [preset, setPreset] = useState<PresetId>('last30');
  const [sales, setSales] = useState<PartsSale[] | null>(null);
  const [days, setDays] = useState<StockSession[]>([]);
  const range = presetRange(preset);

  useEffect(() => {
    if (!activeBusiness) return;
    let live = true;
    setSales(null);
    const to = new Date(`${range.to}T23:59:59+03:00`).toISOString(), from = new Date(`${range.from}T00:00:00+03:00`).toISOString();
    void Promise.all([
      supabase.from('parts_sales').select('*').eq('business_id', activeBusiness.id).is('voided_at', null).gte('sold_at', from).lte('sold_at', to).order('sold_at').limit(5000),
      supabase.from('stock_sessions').select('*').eq('business_id', activeBusiness.id).eq('status', 'verified').gte('session_date', range.from).lte('session_date', range.to).order('session_date'),
    ]).then(([s, d]) => { if (!live) return; setSales((s.data || []) as PartsSale[]); setDays((d.data || []) as StockSession[]); });
    return () => { live = false; };
  }, [activeBusiness, range.from, range.to]);

  const r = useMemo(() => {
    const list = sales || [];
    const total = list.reduce((s, x) => s + Number(x.total), 0);
    const profit = list.reduce((s, x) => s + Number(x.profit), 0);
    const byPay: Record<string, number> = { cash: 0, mobile: 0, bank: 0, credit: 0 };
    const byDay = new Map<string, { sales: number; profit: number; n: number }>();
    const byPart = new Map<string, { name: string; qty: number; revenue: number; profit: number }>();
    const byModel = new Map<string, { revenue: number; profit: number; qty: number }>();
    const byStaff = new Map<string, { revenue: number; n: number }>();
    for (const s of list) {
      byPay[s.payment] += Number(s.total);
      const d = new Date(s.sold_at).toLocaleDateString('en-CA', { timeZone: 'Africa/Dar_es_Salaam' });
      const e = byDay.get(d) || { sales: 0, profit: 0, n: 0 }; e.sales += Number(s.total); e.profit += Number(s.profit); e.n++; byDay.set(d, e);
      const st = byStaff.get(s.staff_name || '—') || { revenue: 0, n: 0 }; st.revenue += Number(s.total); st.n++; byStaff.set(s.staff_name || '—', st);
      for (const l of s.lines) {
        const label = [l.name, l.model, l.variant].filter(Boolean).join(' · ');
        const p = byPart.get(l.product_id) || { name: label, qty: 0, revenue: 0, profit: 0 };
        p.qty += Number(l.qty); p.revenue += l.qty * l.price; p.profit += l.qty * (l.price - l.cost); byPart.set(l.product_id, p);
        const mk = l.model || (sw ? 'Za jumla' : 'Universal');
        const m = byModel.get(mk) || { revenue: 0, profit: 0, qty: 0 }; m.revenue += l.qty * l.price; m.profit += l.qty * (l.price - l.cost); m.qty += Number(l.qty); byModel.set(mk, m);
      }
    }
    const best = [...byPart.values()].sort((a, b) => b.revenue - a.revenue);
    const slow = parts.filter((p) => leftOf(p) > 0 && !byPart.has(p.id)).sort((a, b) => leftOf(b) * Number(b.cost) - leftOf(a) * Number(a.cost));
    const gaps: { date: string; by: string | null; part: string; diff: number; value: number }[] = [];
    for (const d of days) {
      const exp = d.counter_totals?.expected || {};
      for (const [pid, c] of Object.entries(d.counts || {})) {
        if (exp[pid] === undefined) continue;
        const diff = Math.round((Number(c) - Number(exp[pid])) * 100) / 100;
        if (!diff) continue;
        const p = parts.find((x) => x.id === pid);
        gaps.push({ date: d.session_date, by: d.submitted_by_name, part: p ? partLabel(p) : '—', diff, value: diff * Number(p?.price || 0) });
      }
    }
    const cust = customerBalances(customers, creditSales, payments).filter((b) => b.balance > 0);
    const sup = suppliers.map((s) => ({ name: s.name, owed: deliveries.filter((x) => x.supplier_id === s.id).reduce((t, x) => t + Number(x.total), 0) - supplierPayments.filter((x) => x.supplier_id === s.id).reduce((t, x) => t + Number(x.amount), 0) })).filter((x) => x.owed > 0);
    const stock = parts.reduce((s, p) => ({ cost: s.cost + Math.max(0, leftOf(p)) * Number(p.cost || 0), price: s.price + Math.max(0, leftOf(p)) * Number(p.price || 0) }), { cost: 0, price: 0 });
    return { list, total, profit, byPay, byDay: [...byDay].sort(), best, slow, byModel: [...byModel].sort((a, b) => b[1].revenue - a[1].revenue), byStaff: [...byStaff].sort((a, b) => b[1].revenue - a[1].revenue), gaps, cust, sup, stock };
  }, [sales, days, parts, customers, creditSales, payments, suppliers, deliveries, supplierPayments, sw]);

  const margin = r.total ? Math.round((r.profit / r.total) * 100) : 0;
  const missing = r.gaps.filter((g) => g.diff < 0).reduce((s, g) => s - g.value, 0);
  const label: Record<string, string> = sw ? { today: 'Leo', last7: 'Siku 7', last30: 'Siku 30', thisMonth: 'Mwezi huu' } : { today: 'Today', last7: '7 days', last30: '30 days', thisMonth: 'This month' };

  function pdf() {
    const name = activeBusiness?.name || '';
    const t = (en: string, s: string) => (sw ? s : en);
    const rows = (head: string[], body: string[][], tot?: string[]) => `<table><thead><tr>${head.map((h, i) => `<th${i ? ' class="n"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${body.map((r0) => `<tr>${r0.map((c, i) => `<td${i ? ' class="n"' : ''}>${c}</td>`).join('')}</tr>`).join('')}${tot ? `<tr class="tot">${tot.map((c, i) => `<td${i ? ' class="n"' : ''}>${c}</td>`).join('')}</tr>` : ''}</tbody></table>`;
    const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${esc(name)} — ${t('Sales report', 'Ripoti ya mauzo')}</title><style>${printCss('portrait')}${brandCss()} .kpis{grid-template-columns:repeat(4,1fr)}</style></head>
<body class="brand-report">${printButton(t('Download PDF / Print', 'Pakua PDF / Chapisha'))}
${brandCover({ business: name, title: t('Sales report — spare parts', 'Ripoti ya mauzo — vipuri'), period: `${range.from} – ${range.to}`, badge: `${r.list.length} ${t('sales', 'mauzo')}`, prepared: `${t('Prepared', 'Imeandaliwa')} ${new Date().toLocaleDateString('en-GB')}` })}
<h2>${t('Summary', 'Muhtasari')}</h2><div class="kpis">
${[[t('Sales', 'Mauzo'), fmt(r.total)], [t('Profit', 'Faida'), fmt(r.profit), 'ok'], [t('Margin', 'Kiwango'), `${margin}%`], [t('On credit', 'Mkopo'), fmt(r.byPay.credit), 'warn'], ['Cash', fmt(r.byPay.cash)], ['M-Pesa', fmt(r.byPay.mobile)], ['Bank', fmt(r.byPay.bank)], [t('Missing in counts', 'Vilivyokosekana'), fmt(missing), missing ? 'bad' : '']].map(([k, v, c]) => `<div class="kpi"><div class="k">${k}</div><div class="v ${c || ''}">${v}</div></div>`).join('')}</div>
<h2>${t('By day', 'Kwa siku')}</h2>${rows([t('Date', 'Tarehe'), t('Sales', 'Mauzo'), t('Profit', 'Faida'), t('No.', 'Idadi')], r.byDay.map(([d, e]) => [d, fmt(e.sales), fmt(e.profit), String(e.n)]), [t('Total', 'Jumla'), fmt(r.total), fmt(r.profit), String(r.list.length)])}
<h2>${t('Best sellers', 'Vinavyouzwa zaidi')}</h2>${rows([t('Part', 'Kifaa'), t('Qty', 'Idadi'), t('Sales', 'Mauzo'), t('Profit', 'Faida')], r.best.slice(0, 20).map((b) => [esc(b.name), String(b.qty), fmt(b.revenue), fmt(b.profit)]))}
<h2>${t('By bike model', 'Kwa modeli ya pikipiki')}</h2>${rows([t('Model', 'Modeli'), t('Qty', 'Idadi'), t('Sales', 'Mauzo'), t('Profit', 'Faida')], r.byModel.map(([m, e]) => [esc(m), String(e.qty), fmt(e.revenue), fmt(e.profit)]))}
<h2>${t('Count differences', 'Tofauti za hesabu')}</h2>${r.gaps.length ? rows([t('Date', 'Tarehe'), t('Part', 'Kifaa'), t('Difference', 'Tofauti'), t('Value', 'Thamani')], r.gaps.map((g) => [`${g.date}${g.by ? ` · ${esc(g.by)}` : ''}`, esc(g.part), String(g.diff), fmt(g.value)])) : `<div class="note">${t('Every count matched the counter.', 'Kila hesabu ililingana na kaunta.')}</div>`}
<h2>${t('Not selling (stock with no sales)', 'Haviuzwi (stock bila mauzo)')}</h2>${rows([t('Part', 'Kifaa'), t('Left', 'Zipo'), t('Value at cost', 'Thamani')], r.slow.slice(0, 20).map((p) => [esc(partLabel(p)), String(leftOf(p)), fmt(leftOf(p) * Number(p.cost || 0))]))}
<div class="cols"><div><h2>${t('Customers owing', 'Wateja wanaodaiwa')}</h2>${rows([t('Customer', 'Mteja'), t('Since', 'Tangu'), t('Owes', 'Deni')], r.cust.map((b) => [esc(b.c.name), b.since || '—', fmt(b.balance)]))}</div>
<div><h2>${t('Owed to suppliers', 'Deni kwa wasambazaji')}</h2>${rows([t('Supplier', 'Msambazaji'), t('Owed', 'Deni')], r.sup.map((s) => [esc(s.name), fmt(s.owed)]))}</div></div>
<h2>${t('Stock value', 'Thamani ya stock')}</h2><div class="note">${t('At buying price', 'Kwa bei ya kununua')} <b>${fmt(r.stock.cost)}</b> · ${t('at selling price', 'kwa bei ya kuuza')} <b>${fmt(r.stock.price)}</b></div>
${brandFooter(name, `${range.from} – ${range.to}`, lang)}</body></html>`;
    if (!openPrintable(html)) flash(sw ? 'Ruhusu dirisha jipya' : 'Allow pop-ups');
  }
  function whatsapp() {
    const lines = [`*${activeBusiness?.name}* — ${range.from} → ${range.to}`, `${sw ? 'Mauzo' : 'Sales'}: ${fmt(r.total)}`, `${sw ? 'Faida' : 'Profit'}: ${fmt(r.profit)} (${margin}%)`, `${sw ? 'Mkopo' : 'Credit'}: ${fmt(r.byPay.credit)}`,
      '', `*${sw ? 'Vinavyouzwa zaidi' : 'Best sellers'}*`, ...r.best.slice(0, 5).map((b) => `• ${b.name} × ${b.qty} = ${fmt(b.revenue)}`),
      ...(missing ? ['', `*${sw ? 'Vilivyokosekana kwenye hesabu' : 'Missing in counts'}*: ${fmt(missing)}`] : []),
      '', `${sw ? 'Wateja wanadaiwa' : 'Customers owe'}: ${fmt(r.cust.reduce((s, b) => s + b.balance, 0))}`];
    window.open(`https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`, '_blank');
  }

  const card = (title: string, body: React.ReactNode, cls = '') => (
    <div className={`card ${cls}`} style={{ padding: 16, marginBottom: 14 }}>
      <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, color: 'var(--ink2)', marginBottom: 10 }}>{title}</div>
      {body}
    </div>
  );
  const row = (k: React.ReactNode, v: React.ReactNode, color?: string) => <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '6px 0', fontSize: 13, borderTop: '1px solid var(--line)' }}><span style={{ color: 'var(--ink2)', fontWeight: 500, minWidth: 0 }}>{k}</span><b style={{ color, whiteSpace: 'nowrap' }}>{v}</b></div>;

  return (
    <div className="screen sb parts-reports desk-wide">
      <ScreenHeader title={sw ? 'Ripoti' : 'Reports'} sub={`${range.from} → ${range.to}`} />
      <div style={{ display: 'flex', gap: 6, marginBottom: 14 }}>
        {PRESETS.map((p) => <button key={p} className="chip tap" onClick={() => setPreset(p)} style={preset === p ? { background: 'var(--brand)', color: 'var(--brandInk)', borderColor: 'var(--brand)' } : {}}>{label[p]}</button>)}
      </div>
      {closes.some((c) => c.counter_totals?.week) && (
        <div className="card rep-weeks" style={{ padding: 14, marginBottom: 14 }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>{sw ? 'Kufunga kwa wiki' : 'Weekly closes'}</div>
          {closes.filter((c) => c.counter_totals?.week).map((c) => {
            const ct = c.counter_totals!; const w = ct.week!;
            const salesW = Number(ct.cash) + Number(ct.mobile) + Number(ct.bank) + Number(ct.credit);
            const d = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(sw ? 'sw-TZ' : 'en-GB', { day: 'numeric', month: 'short' }) : (sw ? 'mwanzo' : 'start'));
            return (
              <button key={c.id} className="tap week-close-row" onClick={() => setOpenClose(c)} style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 10, padding: '10px 0', borderTop: '1px solid var(--line)', textAlign: 'left' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 600 }}>{d(w.from)} → {d(w.to)}</div>
                  <div style={{ fontSize: 12, color: 'var(--ink3)' }}>{sw ? 'Mauzo' : 'Sales'} {fmt(salesW)} · {sw ? 'Faida' : 'Profit'} {fmt(Number(ct.profit))} · {sw ? 'Mzigo' : 'In'} {w.added_qty}</div>
                </div>
                <span style={{ fontSize: 12, fontWeight: 600, color: w.missing_qty ? 'var(--bad)' : 'var(--ok)' }}>{w.missing_qty ? `−${w.missing_qty} · ${fmt(w.missing_value)}` : '✓'}</span>
              </button>
            );
          })}
        </div>
      )}
      <Sheet open={!!openClose} onClose={() => setOpenClose(null)} title={sw ? 'Ripoti ya wiki' : 'Weekly report'}>
        {openClose && <WeekReport session={openClose} fmt={fmt} sw={sw} shopName={activeBusiness?.name} />}
      </Sheet>
      {sales === null ? <div className="card" style={{ padding: 30, textAlign: 'center', color: 'var(--ink3)' }}>{sw ? 'Inapakia…' : 'Loading…'}</div> : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 14 }}>
            {[[sw ? 'Mauzo' : 'Sales', fmt(r.total)], [sw ? 'Faida' : 'Profit', `${fmt(r.profit)} · ${margin}%`, 'var(--ok)'], [sw ? 'Mkopo' : 'On credit', fmt(r.byPay.credit), 'var(--warn)'], [sw ? 'Vilivyokosekana' : 'Missing in counts', fmt(missing), missing ? 'var(--bad)' : undefined]].map(([k, v, c]) => (
              <div key={k} className="card rep-kpi" style={{ padding: 12 }}><div style={{ fontSize: 11, color: 'var(--ink3)', fontWeight: 600 }}>{k}</div><div style={{ fontSize: 16, fontWeight: 700, marginTop: 4, color: c }}>{v}</div></div>
            ))}
          </div>
          {card(sw ? 'Vinavyouzwa zaidi' : 'Best sellers', r.best.length ? r.best.slice(0, 8).map((b) => row(`${b.name} × ${b.qty}`, fmt(b.revenue))) : <div style={{ color: 'var(--ink3)', fontSize: 13 }}>—</div>, 'rep-best')}
          {card(sw ? 'Kwa modeli ya pikipiki' : 'By bike model', r.byModel.map(([m, e]) => row(`${m === 'BM' ? 'Boxer (BM)' : m} · ${e.qty}`, `${fmt(e.revenue)} · ${sw ? 'faida' : 'profit'} ${fmt(e.profit)}`)), 'rep-model')}
          {card(sw ? 'Tofauti za hesabu (kwa siku)' : 'Count differences (by day)', r.gaps.length ? r.gaps.map((g) => row(`${g.date} · ${g.part}${g.by ? ` · ${g.by}` : ''}`, `${g.diff > 0 ? '+' : ''}${g.diff} · ${fmt(g.value)}`, g.diff < 0 ? 'var(--bad)' : 'var(--warn)')) : <div style={{ color: 'var(--ok)', fontSize: 13, fontWeight: 600 }}>{sw ? 'Kila hesabu ililingana na kaunta.' : 'Every count matched the counter.'}</div>, 'rep-gaps')}
          {card(sw ? 'Mauzo kwa muuzaji' : 'Sales by seller', r.byStaff.map(([n, e]) => row(`${n} · ${e.n}`, fmt(e.revenue))))}
          {card(sw ? 'Haviuzwi' : 'Not selling', r.slow.length ? r.slow.slice(0, 8).map((p) => row(`${partLabel(p)} · ${leftOf(p)}`, fmt(leftOf(p) * Number(p.cost || 0)))) : <div style={{ color: 'var(--ok)', fontSize: 13 }}>—</div>)}
          {card(sw ? 'Wateja wanaodaiwa' : 'Customers owing', r.cust.length ? r.cust.slice(0, 8).map((b) => row(`${b.c.name}${b.since ? ` · ${b.since}` : ''}`, fmt(b.balance), 'var(--warn)')) : <div style={{ color: 'var(--ok)', fontSize: 13 }}>—</div>)}
          {card(sw ? 'Deni kwa wasambazaji' : 'Owed to suppliers', r.sup.length ? r.sup.map((s) => row(s.name, fmt(s.owed), 'var(--warn)')) : <div style={{ color: 'var(--ok)', fontSize: 13 }}>—</div>)}
          {card(sw ? 'Thamani ya stock' : 'Stock value', <>{row(sw ? 'Kwa bei ya kununua' : 'At buying price', fmt(r.stock.cost))}{row(sw ? 'Kwa bei ya kuuza' : 'At selling price', fmt(r.stock.price))}</>)}
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn-ghost tap" style={{ flex: 1 }} onClick={pdf}>{sw ? 'Pakua PDF' : 'Download PDF'}</button>
            <button className="btn-primary tap" style={{ flex: 1 }} onClick={whatsapp}>WhatsApp</button>
          </div>
        </>
      )}
    </div>
  );
}
