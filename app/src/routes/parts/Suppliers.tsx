import { useMemo, useState } from 'react';
import { ScreenHeader } from '../../components/ScreenHeader';
import { Sheet } from '../../components/Sheet';
import { Icon } from '../../lib/icons';
import { useSettings } from '../../lib/useSettings';
import { useToast } from '../../state/ToastContext';
import { useParts } from '../../state/PartsContext';
import { leftOf, matchesPart, partLabel } from '../../lib/parts';

type Acct = 'cash' | 'mobile' | 'bank';
type Line = { product_id: string; qty: string; cost: string };

/** Suppliers, what is owed to each, receiving stock, and what to reorder. */
export function Suppliers() {
  const { fmt, lang, owner } = useSettings();
  const { flash } = useToast();
  const { parts, suppliers, deliveries, supplierPayments, saveSupplier, receive, paySupplier } = useParts();
  const sw = lang === 'sw';
  const [tab, setTab] = useState<'receive' | 'suppliers' | 'reorder'>('receive');
  const [supplierId, setSupplierId] = useState('');
  const [q, setQ] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [paid, setPaid] = useState('');
  const [paidFrom, setPaidFrom] = useState<Acct>('cash');
  const [arrived, setArrived] = useState(false);
  const [busy, setBusy] = useState(false);
  const [newSup, setNewSup] = useState<{ name: string; phone: string } | null>(null);
  const [pay, setPay] = useState<{ id: string; name: string; owed: number; amount: string; account: Acct } | null>(null);

  const byId = useMemo(() => new Map(parts.map((p) => [p.id, p])), [parts]);
  const found = q.trim() ? parts.filter((p) => matchesPart(p, q)).slice(0, 8) : [];
  const total = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.cost) || 0), 0);
  const balances = suppliers.map((s) => {
    const bought = deliveries.filter((d) => d.supplier_id === s.id).reduce((t, d) => t + Number(d.total), 0);
    const paidSum = supplierPayments.filter((p) => p.supplier_id === s.id).reduce((t, p) => t + Number(p.amount), 0);
    const last = deliveries.find((d) => d.supplier_id === s.id)?.received_at.slice(0, 10) || null;
    return { s, bought, paid: paidSum, owed: bought - paidSum, last };
  }).sort((a, b) => b.owed - a.owed);
  const reorder = parts.filter((p) => leftOf(p) <= Number(p.low) && Number(p.price) > 0)
    .map((p) => ({ p, left: leftOf(p), want: Math.max(1, Math.ceil(Number(p.low) * 3 - leftOf(p))) }))
    .sort((a, b) => a.left - b.left);

  function addLine(id: string) {
    const p = byId.get(id);
    if (!p || lines.some((l) => l.product_id === id)) return;
    setLines((ls) => [...ls, { product_id: id, qty: '', cost: String(p.cost || '') }]);
    setQ('');
  }
  async function save() {
    const valid = lines.filter((l) => Number(l.qty) > 0).map((l) => ({ product_id: l.product_id, qty: Number(l.qty), cost: Number(l.cost) || 0 }));
    if (!valid.length) { flash(sw ? 'Weka idadi' : 'Enter quantities'); return; }
    setBusy(true);
    const err = await receive(supplierId || null, valid, Number(paid) || 0, paidFrom, arrived);
    setBusy(false);
    if (err) { flash(err); return; }
    flash(arrived ? (sw ? `Mzigo umepokelewa · ${fmt(total)}` : `Stock received · ${fmt(total)}`) : (sw ? `Ununuzi umerekodiwa · ${fmt(total)} — wafanyakazi wathibitishe ukifika` : `Purchase recorded · ${fmt(total)} — staff confirm when it arrives`));
    setLines([]); setPaid('');
  }
  async function addSupplier() {
    if (!newSup?.name.trim()) return;
    const err = await saveSupplier(newSup);
    if (err) { flash(err); return; }
    setNewSup(null);
  }
  function shareReorder() {
    const text = `${sw ? 'Orodha ya kuagiza' : 'Order list'}\n` + reorder.map((r) => `• ${partLabel(r.p)} × ${r.want}`).join('\n');
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
  }

  const tabBtn = (t: typeof tab, label: string) => (
    <button key={t} className="tap" data-tab={t} onClick={() => setTab(t)} style={{ flex: 1, padding: '9px 0', borderRadius: 11, fontSize: 12.5, fontWeight: 700, border: 0, background: tab === t ? 'var(--card)' : 'transparent', color: tab === t ? 'var(--ink)' : 'var(--ink3)', boxShadow: tab === t ? 'var(--sh)' : 'none' }}>{label}</button>
  );

  return (
    <div className="screen sb parts-suppliers">
      <ScreenHeader title={sw ? 'Wasambazaji na mzigo' : 'Suppliers & stock'} back />
      <div style={{ display: 'flex', gap: 4, padding: 4, borderRadius: 14, background: 'var(--card2)', marginBottom: 14 }}>
        {tabBtn('receive', sw ? 'Pokea mzigo' : 'Receive')}
        {tabBtn('reorder', `${sw ? 'Agiza' : 'Reorder'}${reorder.length ? ` (${reorder.length})` : ''}`)}
        {owner && tabBtn('suppliers', sw ? 'Wasambazaji' : 'Suppliers')}
      </div>

      {tab === 'receive' && (
        <>
          <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
            <select className="field recv-supplier" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} style={{ flex: 1 }}>
              <option value="">{sw ? 'Msambazaji (si lazima)' : 'Supplier (optional)'}</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <button className="chip tap" onClick={() => setNewSup({ name: '', phone: '' })}>+ {sw ? 'Mpya' : 'New'}</button>
          </div>
          <input className="field recv-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={sw ? 'Tafuta kifaa cha kuongeza…' : 'Search a part to add…'} />
          {found.length > 0 && (
            <div className="card" style={{ padding: 4, marginTop: 6 }}>
              {found.map((p) => <button key={p.id} className="tap recv-found" onClick={() => addLine(p.id)} style={{ display: 'flex', width: '100%', justifyContent: 'space-between', padding: '9px 10px', background: 'none', border: 0, fontSize: 13, fontWeight: 600 }}><span>{partLabel(p)}</span><span style={{ color: 'var(--ink3)' }}>{leftOf(p)} {sw ? 'zipo' : 'left'}</span></button>)}
            </div>
          )}
          <div className="card" style={{ padding: 4, marginTop: 10 }}>
            {lines.length === 0 ? <div style={{ padding: 18, textAlign: 'center', color: 'var(--ink3)', fontSize: 13 }}>{sw ? 'Ongeza vifaa vilivyoletwa.' : 'Add the parts that arrived.'}</div>
              : lines.map((l, i) => (
                <div key={l.product_id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 10px', borderTop: i ? '1px solid var(--line)' : 'none' }}>
                  <div style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600 }}>{partLabel(byId.get(l.product_id)!)}</div>
                  <input className="recv-qty" inputMode="numeric" placeholder={sw ? 'Idadi' : 'Qty'} value={l.qty} onChange={(e) => setLines((ls) => ls.map((x) => (x.product_id === l.product_id ? { ...x, qty: e.target.value.replace(/[^0-9.]/g, '') } : x)))} style={{ width: 56, textAlign: 'right', padding: '7px', borderRadius: 9, border: '1px solid var(--line)', background: 'var(--card2)', fontWeight: 600 }} />
                  {owner && <input className="recv-cost" inputMode="numeric" placeholder={sw ? 'Bei' : 'Cost'} value={l.cost} onChange={(e) => setLines((ls) => ls.map((x) => (x.product_id === l.product_id ? { ...x, cost: e.target.value.replace(/[^0-9]/g, '') } : x)))} style={{ width: 80, textAlign: 'right', padding: '7px', borderRadius: 9, border: '1px solid var(--line)', background: 'var(--card2)', fontWeight: 600 }} />}
                  <button className="icon-btn tap" style={{ width: 26, height: 26 }} onClick={() => setLines((ls) => ls.filter((x) => x.product_id !== l.product_id))} aria-label="remove"><Icon name="x" size={12} /></button>
                </div>
              ))}
          </div>
          {lines.length > 0 && (
            <div className="card" style={{ padding: 14, marginTop: 10 }}>
              {owner && <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, fontWeight: 700, marginBottom: 10 }}><span>{sw ? 'Jumla' : 'Total'}</span><span className="recv-total">{fmt(total)}</span></div>}
              {owner && (
                <>
                  <input className="field recv-paid" inputMode="numeric" placeholder={sw ? 'Umelipa sasa (0 = deni)' : 'Paid now (0 = on credit)'} value={paid} onChange={(e) => setPaid(e.target.value.replace(/[^0-9]/g, ''))} />
                  <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                    {(['cash', 'mobile', 'bank'] as Acct[]).map((a) => <button key={a} className="tap" onClick={() => setPaidFrom(a)} style={{ flex: 1, padding: '8px 0', borderRadius: 10, fontSize: 12, fontWeight: 600, border: `1.5px solid ${paidFrom === a ? 'var(--brand)' : 'transparent'}`, background: paidFrom === a ? 'var(--brandSoft)' : 'var(--card2)', color: paidFrom === a ? 'var(--brand)' : 'var(--ink2)' }}>{a === 'cash' ? 'Cash' : a === 'mobile' ? 'M-Pesa' : 'Bank'}</button>)}
                  </div>
                  {supplierId && Number(paid) < total && <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--warn)', marginTop: 8 }}>{sw ? 'Deni kwa msambazaji' : 'Owed to supplier'}: {fmt(total - (Number(paid) || 0))}</div>}
                </>
              )}
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginTop: 12, fontSize: 13, fontWeight: 500 }}>
                <input type="checkbox" className="recv-arrived" checked={arrived} onChange={(e) => setArrived(e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} />
                <span>{sw ? 'Mzigo uko dukani tayari (ongeza stock sasa)' : 'Already at the shop (add to stock now)'}<br /><span style={{ fontSize: 11.5, color: 'var(--ink3)' }}>{sw ? 'Usipochagua: wafanyakazi wataurekodi ukifika, na kufunga wiki kutalinganisha.' : 'If not ticked: staff record it on arrival and the weekly close compares the two.'}</span></span>
              </label>
              <button className="btn-primary tap recv-save" style={{ width: '100%', marginTop: 10 }} data-disabled={busy} onClick={() => void save()}>{arrived ? (sw ? 'Pokea mzigo' : 'Receive stock') : (sw ? 'Rekodi ununuzi' : 'Record purchase')}</button>
            </div>
          )}
        </>
      )}

      {tab === 'reorder' && (
        <>
          <div className="card" style={{ padding: 4 }}>
            {reorder.length === 0 ? <div style={{ padding: 22, textAlign: 'center', color: 'var(--ok)', fontWeight: 600, fontSize: 13 }}>{sw ? 'Hakuna kilichopungua.' : 'Nothing is running low.'}</div>
              : reorder.map((r, i) => (
                <div key={r.p.id} className="reorder-row" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px', borderTop: i ? '1px solid var(--line)' : 'none' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>{partLabel(r.p)}</div>
                    <div style={{ fontSize: 11.5, fontWeight: 600, color: r.left <= 0 ? 'var(--bad)' : 'var(--warn)' }}>{r.left <= 0 ? (sw ? 'Imeisha' : 'Out of stock') : sw ? `zimebaki ${r.left}` : `${r.left} left`} · {sw ? 'kiwango' : 'low level'} {Number(r.p.low)}</div>
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>× {r.want}</div>
                </div>
              ))}
          </div>
          {reorder.length > 0 && <button className="btn-ghost tap" style={{ width: '100%', marginTop: 10 }} onClick={shareReorder}>{sw ? 'Tuma orodha WhatsApp' : 'Send list on WhatsApp'}</button>}
        </>
      )}

      {tab === 'suppliers' && owner && (
        <>
          <div className="card" style={{ padding: 4 }}>
            {balances.length === 0 ? <div style={{ padding: 22, textAlign: 'center', color: 'var(--ink3)', fontSize: 13 }}>{sw ? 'Bado hakuna msambazaji.' : 'No suppliers yet.'}</div>
              : balances.map((b, i) => (
                <div key={b.s.id} className="sup-row" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 10px', borderTop: i ? '1px solid var(--line)' : 'none' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 700 }}>{b.s.name}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 600 }}>{sw ? 'Ununuzi' : 'Bought'} {fmt(b.bought)} · {sw ? 'umelipa' : 'paid'} {fmt(b.paid)}{b.last ? ` · ${b.last}` : ''}</div>
                  </div>
                  <div className="sup-owed" style={{ fontSize: 13.5, fontWeight: 700, color: b.owed > 0 ? 'var(--warn)' : 'var(--ok)' }}>{fmt(b.owed)}</div>
                  {b.owed > 0 && <button className="chip tap" style={{ padding: '6px 9px', fontSize: 11.5, color: 'var(--brand)' }} onClick={() => setPay({ id: b.s.id, name: b.s.name, owed: b.owed, amount: String(b.owed), account: 'cash' })}>{sw ? 'Lipa' : 'Pay'}</button>}
                </div>
              ))}
          </div>
          <button className="btn-ghost tap" style={{ width: '100%', marginTop: 10 }} onClick={() => setNewSup({ name: '', phone: '' })}>+ {sw ? 'Msambazaji mpya' : 'New supplier'}</button>
        </>
      )}

      <Sheet open={!!newSup} onClose={() => setNewSup(null)} title={sw ? 'Msambazaji mpya' : 'New supplier'}>
        {newSup && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input className="field" autoFocus placeholder={sw ? 'Jina' : 'Name'} value={newSup.name} onChange={(e) => setNewSup({ ...newSup, name: e.target.value })} />
            <input className="field" inputMode="tel" placeholder={sw ? 'Simu' : 'Phone'} value={newSup.phone} onChange={(e) => setNewSup({ ...newSup, phone: e.target.value })} />
            <button className="btn-primary tap" data-disabled={!newSup.name.trim()} onClick={() => void addSupplier()}>{sw ? 'Hifadhi' : 'Save'}</button>
          </div>
        )}
      </Sheet>
      <Sheet open={!!pay} onClose={() => setPay(null)} title={pay ? (sw ? `Lipa ${pay.name}` : `Pay ${pay.name}`) : ''} sub={pay ? `${sw ? 'Deni' : 'Owed'} ${fmt(pay.owed)}` : undefined}>
        {pay && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input className="field" inputMode="numeric" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value.replace(/[^0-9]/g, '') })} />
            <div style={{ display: 'flex', gap: 8 }}>
              {(['cash', 'mobile', 'bank'] as Acct[]).map((a) => <button key={a} className="tap" onClick={() => setPay({ ...pay, account: a })} style={{ flex: 1, padding: '10px 0', borderRadius: 12, fontSize: 12.5, fontWeight: 600, border: `1.5px solid ${pay.account === a ? 'var(--brand)' : 'transparent'}`, background: pay.account === a ? 'var(--brandSoft)' : 'var(--card2)', color: pay.account === a ? 'var(--brand)' : 'var(--ink2)' }}>{a === 'cash' ? 'Cash' : a === 'mobile' ? 'M-Pesa' : 'Bank'}</button>)}
            </div>
            <button className="btn-primary tap" data-disabled={!(Number(pay.amount) > 0)} onClick={async () => { const err = await paySupplier(pay.id, Number(pay.amount), pay.account); if (err) flash(err); else setPay(null); }}>{sw ? 'Hifadhi' : 'Save'}</button>
          </div>
        )}
      </Sheet>
    </div>
  );
}
