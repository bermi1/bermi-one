import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ScreenHeader } from '../components/ScreenHeader';
import { Sheet } from '../components/Sheet';
import { Icon } from '../lib/icons';
import { useSettings } from '../lib/useSettings';
import { useData } from '../state/DataContext';
import { useToast } from '../state/ToastContext';
import { diffOf, expectedSales, profitOf, soldOf, pricedForDay } from '../lib/calc';
import { tintVars } from '../lib/types';
import { openSessionReport } from '../lib/sessionReport';

export function Approval() {
  const nav = useNavigate();
  const { L, fmt, owner, lang } = useSettings();
  const { products, session, activeBusiness, approveSession, returnSession, pendingReviews, refreshPending, resumeSession } = useData();
  // Ask the database what is waiting — a day submitted on a staff phone is not in this phone's memory yet.
  const [checked, setChecked] = useState(false);
  useEffect(() => { void refreshPending().then(() => setChecked(true)); }, [refreshPending]);
  // Open on the oldest day waiting, when the day in memory is not the one to review.
  useEffect(() => {
    if (!owner || !pendingReviews.length) return;
    if (!session || session.status !== 'submitted') resumeSession(pendingReviews[0]);
  }, [owner, pendingReviews, session, resumeSession]);
  const dayName = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(lang === 'sw' ? 'sw-TZ' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'short' });
  const { flash } = useToast();
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectNote, setRejectNote] = useState('');

  function printReport() {
    if (!activeBusiness || !session) return;
    const ok = openSessionReport({ business: activeBusiness, products, session, lang, includeProfit: owner });
    if (!ok) flash(lang === 'sw' ? 'Ruhusu dirisha jipya' : 'Allow pop-ups to open the report');
  }

  const counts = session?.counts || {};
  const sessionMoney = { cash: session?.cash || 0, mobile: session?.mobile || 0, bank_in: session?.bank_in || 0, amount_to_bank: session?.amount_to_bank || 0, closing_items: session?.closing_items || [] };
  const dayProducts = pricedForDay(products, session);
  const expected = expectedSales(dayProducts, counts);
  const gross = profitOf(dayProducts, counts);
  const diff = diffOf(dayProducts, counts, sessionMoney);

  const reasonLabel: Record<string, string> = { expense: L.rExpense, loss: L.rLoss, debt: L.rDebt, short: L.rShort, other: L.rOther };

  if (!session || session.status === 'open' || (session.status === 'submitted' && !owner)) {
    const looking = !checked || (owner && pendingReviews.length > 0);
    return (
      <div className="screen sb">
        <ScreenHeader title={L.reviewClosing} />
        {looking ? (
          <div className="card approval-checking" style={{ padding: 30, textAlign: 'center', color: 'var(--ink3)', fontSize: 13, fontWeight: 600 }}>
            {lang === 'sw' ? 'Inaangalia closing zinazosubiri…' : 'Checking for closings waiting…'}
          </div>
        ) : (
        <div className="card" style={{ padding: 40, textAlign: 'center' }}>
          <div style={{ width: 46, height: 46, borderRadius: 15, margin: '0 auto 14px', background: 'var(--card2)', display: 'grid', placeItems: 'center', color: 'var(--ink3)' }}>
            <Icon name="lock" size={20} />
          </div>
          <div style={{ fontSize: 15, fontWeight: 800 }}>{L.nothingPending}</div>
          <div style={{ marginTop: 6, fontSize: 13, color: 'var(--ink2)' }}>{L.nothingPendingSub}</div>
        </div>
        )}
      </div>
    );
  }

  const approved = session.status === 'verified';
  const closingItems = session.closing_items || [];
  const itemsByKind = { expense: 0, loss: 0, debt: 0, held: 0, credit: 0 };
  for (const it of closingItems) itemsByKind[it.kind] += it.amount;

  const summaryRows = [
    { label: L.sales, value: fmt(expected) },
    { label: L.cash, value: fmt(session.cash || 0) },
    { label: L.mobileMoney, value: fmt(session.mobile || 0) },
    { label: L.bank, value: fmt(session.bank_in || 0) },
    { label: L.amountToBank, value: fmt(session.amount_to_bank || 0) },
    ...(itemsByKind.expense > 0 ? [{ label: L.rExpense, value: fmt(itemsByKind.expense) }] : []),
    ...(itemsByKind.loss > 0 ? [{ label: L.rLoss, value: fmt(itemsByKind.loss) }] : []),
    ...(itemsByKind.debt > 0 ? [{ label: L.rDebt, value: fmt(itemsByKind.debt) }] : []),
    ...closingItems.filter((it) => it.kind === 'credit').map((it) => ({ label: `${L.rCredit}${it.note ? ` — ${it.note}` : ''}`, value: fmt(it.amount) })),
    ...closingItems.filter((it) => it.kind === 'held').map((it) => ({ label: `${L.rHeld}${it.note ? ` — ${it.note}` : ''}`, value: fmt(it.amount) })),
    { label: L.difference, value: fmt(Math.abs(diff)), color: diff === 0 ? 'var(--ok)' : 'var(--bad)' },
    ...(owner ? [{ label: L.grossProfit, value: fmt(gross), color: 'var(--ok)' }] : []),
  ];

  return (
    <div className="screen sb">
      <ScreenHeader title={approved ? L.closed : L.reviewClosing} sub={`${dayName(session.session_date)}${session.submitted_by_name ? ` · ${session.submitted_by_name}` : ''}`} />

      {owner && pendingReviews.length > 1 && (
        <div className="approval-days" style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink2)', marginBottom: 8 }}>
            {lang === 'sw' ? `Closing ${pendingReviews.length} zinasubiri — hakiki kwa mpangilio, ya zamani kwanza.` : `${pendingReviews.length} closings waiting — verify in order, oldest first.`}
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {pendingReviews.map((r, i) => (
              <button key={r.id} className="chip tap" data-day={r.session_date} onClick={() => resumeSession(r)}
                style={{ padding: '7px 12px', fontSize: 12, fontWeight: 800, ...(r.id === session.id ? { background: 'var(--brand)', color: 'var(--brandInk)', borderColor: 'var(--brand)' } : {}) }}>
                {i + 1}. {dayName(r.session_date)}
              </button>
            ))}
          </div>
        </div>
      )}

      {approved && (
        <div className="card" style={{ padding: 18, marginBottom: 16, background: 'var(--okSoft)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Icon name="lock" size={18} style={{ color: 'var(--ok)' }} />
            <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--ok)' }}>{L.closed}</div>
          </div>
          <div style={{ marginTop: 8, fontSize: 12.5, color: 'var(--ink2)' }}>{L.closedNote}</div>
          {session.approved_by_name && (
            <div style={{ marginTop: 6, fontSize: 11.5, color: 'var(--ink3)', fontWeight: 600 }}>
              {lang === 'sw' ? 'Imethibitishwa na' : 'Verified by'} {session.approved_by_name}
            </div>
          )}
        </div>
      )}

      <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--ink2)', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 10 }}>{L.stockCount}</div>
      <div className="card" style={{ padding: 6, marginBottom: 16 }}>
        {dayProducts.map((p, i) => {
          const tv = tintVars(i);
          const sold = soldOf(p, counts);
          const closing = counts[p.id];
          return (
            <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 8px', borderBottom: i === products.length - 1 ? 'none' : '1px solid var(--line)' }}>
              <div style={{ width: 30, height: 30, borderRadius: 10, background: tv.soft, color: tv.ink, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
                <Icon name={p.icon} size={14} />
              </div>
              <div style={{ flex: 1, fontSize: 13, fontWeight: 700 }}>{p.name}</div>
              <div style={{ fontSize: 12, color: 'var(--ink3)', fontWeight: 600, width: 50, textAlign: 'right' }}>{closing ?? '—'}</div>
              <div style={{ fontSize: 12.5, fontWeight: 800, width: 70, textAlign: 'right' }}>{fmt(sold * p.price)}</div>
            </div>
          );
        })}
      </div>

      <div className="card" style={{ padding: 16, marginBottom: 16 }}>
        {summaryRows.map((r) => (
          <div key={r.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 0', fontSize: 13.5 }}>
            <span style={{ color: 'var(--ink2)', fontWeight: 600 }}>{r.label}</span>
            <span style={{ fontWeight: 800, color: r.color || 'var(--ink)' }}>{r.value}</span>
          </div>
        ))}
        {session.reason && (
          <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--line)' }}>
            <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 700 }}>{L.reasonGiven}</div>
            <div style={{ marginTop: 3, fontSize: 13.5, fontWeight: 700 }}>{reasonLabel[session.reason] || session.reason}</div>
            {session.note && <div style={{ marginTop: 4, fontSize: 12.5, color: 'var(--ink2)' }}>{session.note}</div>}
          </div>
        )}
      </div>

      {!approved ? (
        <div style={{ display: 'flex', gap: 10 }}>
          <button
            className="btn-ghost tap"
            style={{ flex: 1 }}
            onClick={() => setRejectOpen(true)}
          >
            {L.returnCorrection}
          </button>
          <button
            className="btn-primary tap"
            style={{ flex: 1 }}
            onClick={async () => {
              const err = await approveSession();
              if (err) { flash(lang === 'sw' ? `Hakiki closing ya ${dayName(err.split(':')[1])} kwanza.` : `Verify ${dayName(err.split(':')[1])} first.`); return; }
              const left = await refreshPending();
              flash(left.length ? (lang === 'sw' ? `Imefungwa · inayofuata: ${dayName(left[0].session_date)}` : `Closed · next: ${dayName(left[0].session_date)}`) : L.closed);
            }}
          >
            {L.approve}
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 10 }}>
          <button className="btn-ghost tap" style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }} onClick={printReport}>
            <Icon name="doc" size={15} />
            {L.report}
          </button>
          <button className="btn-primary tap" style={{ flex: 1 }} onClick={() => nav('/reports')}>
            {L.seeReports}
          </button>
        </div>
      )}

      <Sheet open={rejectOpen} onClose={() => setRejectOpen(false)} title={L.returnCorrection} sub={L.returnCorrectionSub}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <textarea
            autoFocus
            rows={3}
            placeholder={L.whatNeedsFixing}
            value={rejectNote}
            onChange={(e) => setRejectNote(e.target.value)}
            className="field"
            style={{ width: '100%', resize: 'vertical' }}
          />
          <button
            className="btn-primary tap"
            style={{ width: '100%' }}
            onClick={async () => {
              await returnSession(rejectNote);
              setRejectOpen(false);
              flash(L.returnCorrection);
              nav('/home');
            }}
          >
            {L.returnCorrection}
          </button>
        </div>
      </Sheet>
    </div>
  );
}
