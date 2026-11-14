import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScreenHeader } from '../components/ScreenHeader';
import { Icon } from '../lib/icons';
import { useSettings } from '../lib/useSettings';
import { useData } from '../state/DataContext';
import { useToast } from '../state/ToastContext';
import { soldOf } from '../lib/calc';
import { tintVars } from '../lib/types';
import { buildReport, collectedOf, highlightsOf, presetRange, type PresetId, type ReportData } from '../lib/reporting';
import { outstanding, type OwedPerson } from '../lib/owed';
import { sameDebtor, type Debtor } from '../lib/debtors';
import { buildWhatsappSummary, openComprehensiveReport, openWhatsapp } from '../lib/reportDocs';

const PRESETS: PresetId[] = ['today', 'yesterday', 'last7', 'last30', 'thisMonth'];

export function Reports() {
  const { L, fmt, fmt0, short, lang } = useSettings();
  const { products, session, businesses, activeBusiness, fetchReportSource, fetchOutstanding } = useData();
  const { flash } = useToast();

  const [mode, setMode] = useState<'business' | 'products'>('business');
  const [picked, setPicked] = useState<string[]>(() => (activeBusiness ? [activeBusiness.id] : []));
  // Switching business starts over on the business switched to — the one
  // left behind is never carried along. Combining stays an explicit choice.
  const activeId = activeBusiness?.id;
  useEffect(() => { if (activeId) setPicked([activeId]); }, [activeId]);
  const [preset, setPreset] = useState<PresetId>('last7');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [phone, setPhone] = useState('');
  const [report, setReport] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(false);

  const range = useMemo(
    () => (preset === 'custom' && customFrom && customTo ? { from: customFrom, to: customTo } : presetRange(preset)),
    [preset, customFrom, customTo],
  );

  const presetLabel: Record<PresetId, string> = {
    today: L.today, yesterday: L.yesterday, last7: L.last7days, last30: L.last30days,
    thisMonth: L.thisMonth, custom: L.customRange,
  };

  const run = useCallback(async () => {
    if (picked.length === 0) { setReport(null); return; }
    setLoading(true);
    const [{ sessions, ledger }, owed] = await Promise.all([fetchReportSource(picked, range.from, range.to), fetchOutstanding(picked)]);
    const built = buildReport({
      businesses: businesses.filter((b) => picked.includes(b.id)),
      sessions, ledger, from: range.from, to: range.to,
    });
    built.now = outstanding(owed.items, owed.payments, lang === 'sw' ? 'Bila jina' : 'Unnamed');
    setReport(built);
    setLoading(false);
  }, [picked, range.from, range.to, fetchReportSource, fetchOutstanding, businesses, lang]);

  useEffect(() => { void run(); }, [run]);

  function toggleBusiness(id: string) {
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  }

  function downloadPdf() {
    if (!report) return;
    if (!openComprehensiveReport(report, lang)) flash(lang === 'sw' ? 'Ruhusu dirisha jipya' : 'Allow pop-ups');
  }

  function sendWhatsapp() {
    if (!report) return;
    openWhatsapp(buildWhatsappSummary(report, lang, fmt), phone);
  }

  const totals = report?.totals;
  const h = report ? highlightsOf(report) : null;
  const maxBar = report ? Math.max(1, ...report.days.map((d) => d.sales)) : 1;

  const counts = session?.counts || {};
  const productAnalysis = useMemo(
    () =>
      products
        .map((p) => {
          const units = soldOf(p, counts);
          const rev = units * p.price;
          const profit = units * p.profit;
          const rest = Math.max(0, rev - profit);
          return { p, units, rev, profit, costW: rev ? Math.round((rest / rev) * 100) : 0, profitW: rev ? Math.round((profit / rev) * 100) : 0 };
        })
        .sort((a, b) => b.units - a.units),
    [products, counts],
  );

  return (
    <div className="screen sb">
      <ScreenHeader title={L.reports} sub={L.reportsSub} />

      <div style={{ display: 'flex', background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 14, padding: 4, marginBottom: 14 }}>
        {([['business', L.wholeBusiness], ['products', L.perProduct]] as const).map(([id, label]) => (
          <button
            key={id}
            className="tap"
            onClick={() => setMode(id)}
            style={{ flex: 1, padding: '9px 0', borderRadius: 10, fontSize: 13, fontWeight: 700, background: mode === id ? 'var(--card2)' : 'transparent', color: mode === id ? 'var(--ink)' : 'var(--ink3)' }}
          >
            {label}
          </button>
        ))}
      </div>

      {mode === 'products' ? (
        <div className="card" style={{ padding: 6 }}>
          {productAnalysis.map(({ p, units, rev, profit, costW, profitW }, i) => {
            const tv = tintVars(i);
            return (
              <div key={p.id} style={{ padding: '12px 10px', borderBottom: i === productAnalysis.length - 1 ? 'none' : '1px solid var(--line)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                  <div style={{ width: 30, height: 30, borderRadius: 10, background: tv.soft, color: tv.ink, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
                    <Icon name={p.icon} size={14} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 700 }}>{p.name}</div>
                    <div style={{ fontSize: 11, color: 'var(--ink3)', fontWeight: 600 }}>{units} {L.unitsSold}</div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: 13, fontWeight: 800 }}>{short(rev)}</div>
                    <div style={{ fontSize: 11, fontWeight: 700, color: profit >= 0 ? 'var(--ok)' : 'var(--bad)' }}>{short(profit)}</div>
                  </div>
                </div>
                {rev > 0 && (
                  <div style={{ display: 'flex', height: 5, borderRadius: 3, overflow: 'hidden', background: 'var(--card2)' }}>
                    <div style={{ width: `${costW}%`, background: 'var(--ink3)' }} />
                    <div style={{ width: `${profitW}%`, background: 'var(--ok)' }} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <>
          {businesses.length > 1 && (
            <>
              <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--ink2)', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 8 }}>{L.businesses}</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 14 }}>
                {businesses.map((b) => {
                  const on = picked.includes(b.id);
                  return (
                    <button
                      key={b.id}
                      className="tap"
                      onClick={() => toggleBusiness(b.id)}
                      style={{ padding: '10px 12px', borderRadius: 12, fontSize: 12.5, fontWeight: 700, textAlign: 'left', background: on ? 'var(--brandSoft)' : 'var(--card)', color: on ? 'var(--brand)' : 'var(--ink2)', border: `1.5px solid ${on ? 'var(--brand)' : 'var(--line)'}` }}
                    >
                      {on ? '✓ ' : ''}{b.name}
                    </button>
                  );
                })}
              </div>
            </>
          )}

          <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--ink2)', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 8 }}>{L.dateRange}</div>
          <div className="sb" style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4, marginBottom: 10 }}>
            {PRESETS.map((p) => (
              <button
                key={p}
                className="tap"
                onClick={() => { setPreset(p); setCustomFrom(''); setCustomTo(''); }}
                style={{ flexShrink: 0, padding: '8px 14px', borderRadius: 12, fontSize: 12.5, fontWeight: 700, background: preset === p ? 'var(--brand)' : 'var(--card)', color: preset === p ? 'var(--brandInk)' : 'var(--ink2)', border: '1px solid var(--line)' }}
              >
                {presetLabel[p]}
              </button>
            ))}
            <button
              className="tap"
              onClick={() => setPreset('custom')}
              style={{ flexShrink: 0, padding: '8px 14px', borderRadius: 12, fontSize: 12.5, fontWeight: 700, background: preset === 'custom' ? 'var(--brand)' : 'var(--card)', color: preset === 'custom' ? 'var(--brandInk)' : 'var(--ink2)', border: '1px solid var(--line)' }}
            >
              {L.customRange}
            </button>
          </div>

          {preset === 'custom' && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 14 }}>
              <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="field"  />
              <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="field"  />
            </div>
          )}

          {loading || !totals ? (
            <div className="card" style={{ padding: 30, textAlign: 'center', color: 'var(--ink3)', fontSize: 13 }}>{L.loading}</div>
          ) : report && report.days.length === 0 ? (
            <div className="card" style={{ padding: 40, textAlign: 'center' }}>
              <div style={{ width: 46, height: 46, borderRadius: 15, margin: '0 auto 14px', background: 'var(--card2)', display: 'grid', placeItems: 'center', color: 'var(--ink3)' }}>
                <Icon name="chart" size={20} />
              </div>
              <div style={{ fontSize: 15, fontWeight: 800 }}>{L.noVerifiedClosings}</div>
              <div style={{ marginTop: 6, fontSize: 13, color: 'var(--ink2)' }}>{L.noVerifiedClosingsSub}</div>
            </div>
          ) : (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 14 }}>
                {[
                  { label: L.totalSales, value: fmt0(totals.sales), color: 'var(--ok)' },
                  { label: L.totalProfit, value: fmt0(totals.profit), color: 'var(--warn)' },
                  { label: L.cashPlusMobile, value: fmt0(collectedOf(totals)), color: 'var(--brand)' },
                  { label: L.amountToBank, value: fmt0(totals.banked), color: 'var(--vio)' },
                ].map((k) => (
                  <div key={k.label} className="card" style={{ padding: 14 }}>
                    <div style={{ fontSize: 10.5, color: 'var(--ink3)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.3 }}>{k.label}</div>
                    <div style={{ marginTop: 5, fontSize: 16, fontWeight: 800, color: k.color }}>{k.value}</div>
                  </div>
                ))}
              </div>

              {h && (
                <div className="card" style={{ padding: 14, marginBottom: 14 }}>
                  <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 8, textTransform: 'uppercase', letterSpacing: 0.4, color: 'var(--ink2)' }}>{L.keyHighlights}</div>
                  {[
                    { k: L.bestSalesDay, v: h.bestDay ? `${h.bestDay.date} · ${fmt(h.bestDay.sales)}` : '—' },
                    { k: L.avgDailyProfit, v: fmt0(h.avgDailyProfit) },
                    { k: L.profitMargin, v: `${h.profitMargin}%` },
                  ].map((r) => (
                    <div key={r.k} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', fontSize: 13 }}>
                      <span style={{ color: 'var(--ink2)', fontWeight: 600 }}>{r.k}</span>
                      <span style={{ fontWeight: 800 }}>{r.v}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="card" style={{ padding: 16, marginBottom: 14 }}>
                <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 12, textTransform: 'uppercase', letterSpacing: 0.4, color: 'var(--ink2)' }}>{L.dailyBreakdown}</div>
                <div className="sb" style={{ display: 'flex', gap: 6, alignItems: 'flex-end', height: 120, overflowX: 'auto' }}>
                  {report!.days.map((d) => (
                    <div key={d.date} style={{ flex: '1 0 26px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, minWidth: 26 }}>
                      <div style={{ fontSize: 8.5, color: 'var(--ink3)', fontWeight: 700 }}>{short(d.sales)}</div>
                      <div style={{ width: '100%', display: 'flex', gap: 2, alignItems: 'flex-end', height: 80 }}>
                        <div title={`${L.sales} ${fmt(d.sales)}`} style={{ flex: 1, height: `${Math.max(2, (d.sales / maxBar) * 100)}%`, background: 'var(--ok)', borderRadius: '3px 3px 0 0' }} />
                        <div title={`${L.profit} ${fmt(d.profit)}`} style={{ flex: 1, height: `${Math.max(2, (d.profit / maxBar) * 100)}%`, background: 'var(--warn)', borderRadius: '3px 3px 0 0' }} />
                        <div title={`${L.amountToBank} ${fmt(d.banked)}`} style={{ flex: 1, height: `${Math.max(2, (d.banked / maxBar) * 100)}%`, background: 'var(--vio)', borderRadius: '3px 3px 0 0' }} />
                      </div>
                      <div style={{ fontSize: 8.5, color: 'var(--ink3)', fontWeight: 600 }}>{d.date.slice(8)}/{d.date.slice(5, 7)}</div>
                    </div>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 12, marginTop: 10, fontSize: 10.5, color: 'var(--ink3)', fontWeight: 700 }}>
                  {[[L.sales, 'var(--ok)'], [L.profit, 'var(--warn)'], [L.amountToBank, 'var(--vio)']].map(([label, c]) => (
                    <span key={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <span style={{ width: 8, height: 8, borderRadius: 2, background: c }} />
                      {label}
                    </span>
                  ))}
                </div>
              </div>

              <div className="card" style={{ padding: 16, marginBottom: 14 }}>
                <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 10, textTransform: 'uppercase', letterSpacing: 0.4, color: 'var(--ink2)' }}>{L.incomeStatement}</div>
                {[
                  { k: L.totalSales, v: fmt0(totals.sales) },
                  { k: L.totalProfit, v: fmt0(totals.profit), c: 'var(--ok)' },
                  { k: L.cashReceived, v: fmt0(totals.cash) },
                  { k: L.mobileReceived, v: fmt0(totals.mobile) },
                  { k: L.bank, v: fmt0(totals.bankIn) },
                  { k: L.amountToBank, v: fmt0(totals.banked) },
                  { k: L.sessionExpenses, v: fmt0(totals.sessionExpenses) },
                  { k: L.staffDebtOutstanding, v: fmt0(totals.staffDebts), c: totals.staffDebts > 0 ? 'var(--warn)' : undefined },
                  ...(totals.credit > 0 ? [{ k: lang === 'sw' ? 'Mikopo ya wateja' : 'Customer credit', v: fmt(totals.credit), c: 'var(--warn)' }] : []),
                  ...(totals.held > 0 ? [{ k: lang === 'sw' ? 'Iko kwa watu (haijawekwa)' : 'Held / unbanked', v: fmt(totals.held), c: 'var(--warn)' }] : []),
                  { k: L.losses, v: fmt0(totals.losses), c: totals.losses > 0 ? 'var(--bad)' : undefined },
                  Math.round(totals.balance) !== 0
                    ? { k: L.balanceDifference, v: `${totals.balance > 0 ? L.shortWord : L.overWord} ${fmt(Math.abs(totals.balance))}`, c: totals.balance > 0 ? 'var(--bad)' : 'var(--warn)', big: true }
                    : { k: L.balanceDifference, v: L.balancedWord, c: 'var(--ok)', big: true },
                ].map((r, i) => (
                  <div key={r.k} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', fontSize: r.big ? 15 : 13.5, borderTop: i > 0 ? '1px solid var(--line)' : 'none' }}>
                    <span style={{ color: 'var(--ink2)', fontWeight: r.big ? 800 : 600 }}>{r.k}</span>
                    <span style={{ fontWeight: 800, color: r.c || 'var(--ink)' }}>{r.v}</span>
                  </div>
                ))}
              </div>

              <GapsCard gaps={report!.gaps} fmt={fmt} lang={lang} />
              <PeopleCard cls="who-owes" title={lang === 'sw' ? 'Nani anadaiwa' : 'Who owes'} total={totals.staffDebts} people={report!.debtors} now={report!.now?.debts}
                empty={lang === 'sw' ? 'Hakuna deni la mfanyakazi kipindi hiki.' : 'No staff debt in this period.'}
                nowLabel={lang === 'sw' ? 'bado anadaiwa' : 'still owes'} fmt={fmt} fmt0={fmt0} lang={lang} />
              {(totals.credit > 0 || (report!.now?.credit || []).some((p) => Math.round(p.outstanding) !== 0)) && (
                <PeopleCard cls="who-credit" title={lang === 'sw' ? 'Wateja wanaodaiwa' : 'Customers on credit'} total={totals.credit} people={report!.creditors} now={report!.now?.credit}
                  empty={lang === 'sw' ? 'Hakuna mkopo wa mteja kipindi hiki.' : 'No customer credit in this period.'}
                  nowLabel={lang === 'sw' ? 'bado anadaiwa' : 'still owes'} fmt={fmt} fmt0={fmt0} lang={lang} />
              )}
              {(totals.held > 0 || (report!.now?.held || []).some((p) => Math.round(p.outstanding) !== 0)) && (
                <PeopleCard cls="who-holds" title={lang === 'sw' ? 'Pesa iko kwa nani' : 'Who holds money'} total={totals.held} people={report!.holders} now={report!.now?.held}
                  empty={lang === 'sw' ? 'Hakuna pesa iliyobaki kwa mtu kipindi hiki.' : 'No money held in this period.'}
                  nowLabel={lang === 'sw' ? 'bado iko kwake' : 'still held'} fmt={fmt} fmt0={fmt0} lang={lang} />
              )}

              {report!.lossBreakdown.length > 0 && (
                <div className="card" style={{ padding: 16, marginBottom: 14 }}>
                  <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 10, textTransform: 'uppercase', letterSpacing: 0.4, color: 'var(--ink2)' }}>{L.lossesDamages}</div>
                  {report!.lossBreakdown.slice(0, 5).map((r) => (
                    <div key={r.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', fontSize: 13 }}>
                      <span style={{ color: 'var(--ink2)', fontWeight: 600 }}>{r.label}</span>
                      <span style={{ fontWeight: 800, color: 'var(--bad)' }}>{fmt(r.amount)}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="card" style={{ padding: 16, marginBottom: 14 }}>
                <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 10, textTransform: 'uppercase', letterSpacing: 0.4, color: 'var(--ink2)' }}>{L.exportShare}</div>
                <button className="btn-ghost tap" style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 10 }} onClick={downloadPdf}>
                  <Icon name="doc" size={15} />
                  {L.downloadPdf}
                </button>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    inputMode="tel"
                    placeholder={L.whatsappNumber}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="field"
                    style={{ flex: 1 }}
                  />
                  <button className="btn-primary tap" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 16px' }} onClick={sendWhatsapp}>
                    <Icon name="share" size={15} />
                    {L.send}
                  </button>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** Every closing that did not balance, by date — short in red, over in amber. */
function GapsCard({ gaps, fmt, lang }: { gaps: ReportData['gaps']; fmt: (n: number) => string; lang: string }) {
  const sw = lang === 'sw';
  const short = gaps.filter((g) => g.amount > 0).reduce((s, g) => s + g.amount, 0);
  const over = gaps.filter((g) => g.amount < 0).reduce((s, g) => s - g.amount, 0);
  return (
    <div className="card gaps-card" style={{ padding: 16, marginBottom: 14 }}>
      <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 10, textTransform: 'uppercase', letterSpacing: 0.4, color: 'var(--ink2)' }}>{sw ? 'Pungufu / ziada kwa siku' : 'Short / over by day'}</div>
      {gaps.length === 0 ? (
        <div style={{ fontSize: 12.5, color: 'var(--ok)', fontWeight: 700 }}>{sw ? 'Kila closing imelingana.' : 'Every closing balanced.'}</div>
      ) : (
        <>
          {gaps.map((g, i) => (
            <div key={g.date + (g.business || '') + i} className="gap-row" style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 0', borderTop: i ? '1px solid var(--line)' : 'none' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 800 }}>{g.date}</div>
                {(g.business || g.by) && <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 600 }}>{[g.business, g.by && (sw ? `imehesabiwa na ${g.by}` : `counted by ${g.by}`)].filter(Boolean).join(' · ')}</div>}
              </div>
              <div style={{ fontSize: 13, fontWeight: 800, color: g.amount > 0 ? 'var(--bad)' : 'var(--warn)', whiteSpace: 'nowrap' }}>
                {g.amount > 0 ? (sw ? 'Pungufu ' : 'Short ') : (sw ? 'Ziada ' : 'Over ')}{fmt(Math.abs(g.amount))}
              </div>
            </div>
          ))}
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, paddingTop: 9, marginTop: 4, borderTop: '1px solid var(--line)', fontSize: 12.5, fontWeight: 800 }}>
            <span style={{ color: 'var(--bad)' }}>{sw ? 'Pungufu' : 'Short'} {fmt(short)}</span>
            <span style={{ color: 'var(--warn)' }}>{sw ? 'Ziada' : 'Over'} {fmt(over)}</span>
            <span>{sw ? 'Jumla' : 'Net'} {short - over === 0 ? '—' : `${short > over ? (sw ? 'pungufu' : 'short') : (sw ? 'ziada' : 'over')} ${fmt(Math.abs(short - over))}`}</span>
          </div>
        </>
      )}
    </div>
  );
}

/** People with money against their name in the period (debt or held), with dates and what is still open today. */
function PeopleCard({ cls, title, total, people, now, empty, nowLabel, fmt, fmt0, lang }: {
  cls: string; title: string; total: number; people: Debtor[]; now?: OwedPerson[]; empty: string; nowLabel: string;
  fmt: (n: number) => string; fmt0: (n: number) => string; lang: string;
}) {
  const sw = lang === 'sw';
  const nowOf = (d: Debtor) => now?.find((p) => p.name === d.name || sameDebtor(d.name, p));
  return (
    <div className={`card ${cls}`} style={{ padding: 16, marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 10 }}>
        <div style={{ fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 0.4, color: 'var(--ink2)' }}>{title}</div>
        <div style={{ fontSize: 13, fontWeight: 800, color: total > 0 ? 'var(--warn)' : 'var(--ink3)' }}>{fmt0(total)}</div>
      </div>
      {people.length === 0 ? (
        <div style={{ fontSize: 12.5, color: 'var(--ink3)', fontWeight: 600 }}>{empty}</div>
      ) : people.map((d, i) => {
        const n = nowOf(d);
        return (
          <div key={d.name + i} className="debtor" style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '9px 0', borderTop: i > 0 ? '1px solid var(--line)' : 'none' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13.5, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {d.name}
                {d.repeat && (
                  <span style={{ fontSize: 10, fontWeight: 800, padding: '2px 6px', borderRadius: 6, background: 'var(--warnSoft)', color: 'var(--warn)' }}>
                    {sw ? `mara ${d.times}` : `${d.times}×`}
                  </span>
                )}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 600, marginTop: 2 }}>
                {sw ? `mara ${d.times}` : `${d.times} time${d.times === 1 ? '' : 's'}`} · {d.first === d.last ? d.last : `${d.first} → ${d.last}`}
                {d.businesses.length > 0 && ` · ${d.businesses.join(', ')}`}
              </div>
              {d.spellings.length > 0 && (
                <div style={{ fontSize: 11, color: 'var(--ink3)', fontWeight: 600, marginTop: 2 }}>{sw ? 'Pia imeandikwa: ' : 'Also written: '}{d.spellings.join(', ')}</div>
              )}
              {n && n.settled > 0 && (
                <div className="person-now" style={{ fontSize: 11.5, fontWeight: 700, marginTop: 2, color: n.outstanding > 0 ? 'var(--warn)' : 'var(--ok)' }}>
                  {n.outstanding > 0 ? `${nowLabel} ${fmt(n.outstanding)}` : (sw ? 'Imemalizika' : 'Settled')} · {sw ? 'imelipwa' : 'paid back'} {fmt(n.settled)}
                </div>
              )}
            </div>
            <div style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--warn)', whiteSpace: 'nowrap' }}>{fmt(d.total)}</div>
          </div>
        );
      })}
    </div>
  );
}
