import { useMemo, useState } from 'react';
import { ScreenHeader } from '../../components/ScreenHeader';
import { Sheet } from '../../components/Sheet';
import { Icon } from '../../lib/icons';
import { useSettings } from '../../lib/useSettings';
import { useToast } from '../../state/ToastContext';
import { useParts, type CartLine } from '../../state/PartsContext';
import { leftOf, matchesPart, partLabel, type PayMethod } from '../../lib/parts';

/**
 * The counter. Find the part (search, or tap TVS / BM / 125 / 150), tap to add,
 * choose how the customer pays, done. Stock goes down at once.
 */
export function Sell() {
  const { fmt, lang, owner } = useSettings();
  const { flash } = useToast();
  const { parts, customers, sell, openSales, saveCustomer } = useParts();
  const sw = lang === 'sw';
  const [q, setQ] = useState('');
  const [model, setModel] = useState<string>('all');
  const [variant, setVariant] = useState<string>('all');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [pay, setPay] = useState<PayMethod>('cash');
  const [customerId, setCustomerId] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ total: number; lines: { label: string; qty: number; price: number }[]; pay: PayMethod; customer?: string } | null>(null);
  const [newCust, setNewCust] = useState<{ name: string; phone: string } | null>(null);

  const models = useMemo(() => [...new Set(parts.map((p) => p.model).filter(Boolean) as string[])].sort(), [parts]);
  const variants = useMemo(() => [...new Set(parts.filter((p) => model === 'all' || p.model === model).map((p) => p.variant).filter(Boolean) as string[])].sort(), [parts, model]);
  const list = useMemo(() => parts
    .filter((p) => Number(p.price) > 0)
    .filter((p) => model === 'all' || (model === 'none' ? !p.model : p.model === model))
    .filter((p) => variant === 'all' || p.variant === variant)
    .filter((p) => !q.trim() || matchesPart(p, q))
    .slice(0, 80), [parts, model, variant, q]);
  const byId = useMemo(() => new Map(parts.map((p) => [p.id, p])), [parts]);
  const total = cart.reduce((s, l) => s + l.qty * l.price, 0);
  const todayTotal = openSales.reduce((s, x) => s + Number(x.total), 0);

  function add(id: string) {
    const p = byId.get(id);
    if (!p) return;
    const inCart = cart.find((l) => l.product_id === id)?.qty || 0;
    if (inCart + 1 > leftOf(p)) { flash(sw ? `Zimebaki ${leftOf(p)} tu` : `Only ${leftOf(p)} left`); return; }
    setCart((c) => (c.some((l) => l.product_id === id) ? c.map((l) => (l.product_id === id ? { ...l, qty: l.qty + 1 } : l)) : [...c, { product_id: id, qty: 1, price: Number(p.price) }]));
  }
  function setQty(id: string, qty: number) {
    const p = byId.get(id);
    if (p && qty > leftOf(p)) { flash(sw ? `Zimebaki ${leftOf(p)} tu` : `Only ${leftOf(p)} left`); return; }
    setCart((c) => (qty <= 0 ? c.filter((l) => l.product_id !== id) : c.map((l) => (l.product_id === id ? { ...l, qty } : l))));
  }
  function setPrice(id: string, price: number) {
    setCart((c) => c.map((l) => (l.product_id === id ? { ...l, price } : l)));
  }

  async function complete() {
    if (!cart.length) return;
    if (pay === 'credit' && !customerId) { flash(sw ? 'Chagua mteja wa mkopo' : 'Choose the credit customer'); return; }
    for (const l of cart) {
      const p = byId.get(l.product_id);
      if (p?.min_price && l.price < Number(p.min_price)) { flash(sw ? `${p.name}: bei ya chini ni ${fmt(Number(p.min_price))}` : `${p.name}: lowest price is ${fmt(Number(p.min_price))}`); return; }
    }
    setBusy(true);
    const res = await sell(cart, pay, pay === 'credit' ? customerId : null);
    setBusy(false);
    if (res.error) {
      const [code, name, n] = res.error.split(':');
      flash(code === 'NOT_ENOUGH' ? (sw ? `${name}: zimebaki ${n}` : `${name}: only ${n} left`) : code === 'BELOW_MIN' ? (sw ? `${name}: bei ya chini ${fmt(Number(n))}` : `${name}: lowest price ${fmt(Number(n))}`) : res.error);
      return;
    }
    setDone({ total, pay, customer: customers.find((c) => c.id === customerId)?.name, lines: cart.map((l) => ({ label: partLabel(byId.get(l.product_id)!), qty: l.qty, price: l.price })) });
    setCart([]); setPay('cash'); setCustomerId('');
  }

  function receiptText() {
    if (!done) return '';
    const rows = done.lines.map((l) => `• ${l.label} × ${l.qty} = ${fmt(l.qty * l.price)}`).join('\n');
    return `${sw ? 'Risiti' : 'Receipt'}\n${rows}\n${sw ? 'Jumla' : 'Total'}: ${fmt(done.total)}\n${sw ? 'Malipo' : 'Paid by'}: ${payLabel(done.pay)}${done.customer ? ` (${done.customer})` : ''}\n${new Date().toLocaleString('en-GB')}`;
  }
  const payLabel = (p: PayMethod) => ({ cash: 'Cash', mobile: 'M-Pesa', bank: 'Bank', credit: sw ? 'Mkopo' : 'Credit' })[p];

  async function addCustomer() {
    if (!newCust?.name.trim()) return;
    const err = await saveCustomer({ name: newCust.name, phone: newCust.phone });
    if (err) { flash(err); return; }
    setNewCust(null);
    flash(sw ? 'Mteja ameongezwa — mchague sasa' : 'Customer added — pick them now');
  }

  const chip = (on: boolean) => ({ flexShrink: 0, padding: '7px 12px', borderRadius: 999, fontSize: 12, fontWeight: 700, border: on ? '1px solid var(--brand)' : '1px solid var(--line)', background: on ? 'var(--brand)' : 'var(--card)', color: on ? 'var(--brandInk)' : 'var(--ink2)' }) as const;

  return (
    <div className="screen sb parts-sell" style={{ paddingBottom: cart.length ? 330 : 100 }}>
      <ScreenHeader title={sw ? 'Uza' : 'Sell'} sub={sw ? `Leo: mauzo ${openSales.length} · ${fmt(todayTotal)}` : `Today: ${openSales.length} sales · ${fmt(todayTotal)}`} />

      <input className="field sell-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={sw ? 'Tafuta kifaa… (mf. brake pad tvs)' : 'Search a part… (e.g. brake pad tvs)'} style={{ marginBottom: 10 }} />
      <div className="sb" style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 6 }}>
        <button className="tap" style={chip(model === 'all')} onClick={() => { setModel('all'); setVariant('all'); }}>{sw ? 'Zote' : 'All'}</button>
        {models.map((m) => <button key={m} className="tap" data-model={m} style={chip(model === m)} onClick={() => { setModel(m); setVariant('all'); }}>{m === 'BM' ? 'Boxer (BM)' : m}</button>)}
        <button className="tap" style={chip(model === 'none')} onClick={() => { setModel('none'); setVariant('all'); }}>{sw ? 'Za jumla' : 'Universal'}</button>
      </div>
      {variants.length > 0 && (
        <div className="sb" style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 6 }}>
          <button className="tap" style={chip(variant === 'all')} onClick={() => setVariant('all')}>{sw ? 'Saizi zote' : 'All sizes'}</button>
          {variants.map((v) => <button key={v} className="tap" data-variant={v} style={chip(variant === v)} onClick={() => setVariant(v)}>{v}</button>)}
        </div>
      )}

      <div className="card" style={{ padding: 4, marginTop: 6 }}>
        {list.length === 0 ? (
          <div style={{ padding: 24, textAlign: 'center', color: 'var(--ink3)', fontSize: 13 }}>{parts.length ? (sw ? 'Hakuna kifaa kinacholingana.' : 'No part matches.') : (sw ? 'Bado hakuna vifaa — ingiza orodha kwenye Vifaa.' : 'No parts yet — import your list in Parts.')}</div>
        ) : list.map((p, i) => {
          const left = leftOf(p);
          const inCart = cart.find((l) => l.product_id === p.id)?.qty || 0;
          return (
            <button key={p.id} className="tap sell-row" data-part={partLabel(p)} disabled={left <= 0} onClick={() => add(p.id)}
              style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 10, padding: '11px 10px', textAlign: 'left', background: inCart ? 'var(--brandSoft)' : 'transparent', border: 0, borderTop: i ? '1px solid var(--line)' : 'none', borderRadius: 12, opacity: left <= 0 ? 0.45 : 1 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 700 }}>{p.name}</div>
                <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 600, marginTop: 2 }}>
                  {[p.model === 'BM' ? 'Boxer' : p.model, p.variant].filter(Boolean).join(' · ') || (sw ? 'Zote' : 'All models')} · <span style={{ color: left <= 0 ? 'var(--bad)' : left <= Number(p.low) ? 'var(--warn)' : 'var(--ink3)' }}>{left <= 0 ? (sw ? 'Imeisha' : 'Out of stock') : sw ? `zimebaki ${left}` : `${left} left`}</span>
                </div>
              </div>
              <div style={{ fontSize: 13.5, fontWeight: 700 }}>{fmt(Number(p.price))}</div>
              {inCart > 0 && <span style={{ minWidth: 22, height: 22, borderRadius: 11, background: 'var(--brand)', color: '#fff', fontSize: 11, fontWeight: 700, display: 'grid', placeItems: 'center' }}>{inCart}</span>}
            </button>
          );
        })}
      </div>

      {cart.length > 0 && (
        <div className="sell-cart" style={{ position: 'fixed', left: 0, right: 0, bottom: 'calc(78px + env(safe-area-inset-bottom))', padding: '0 12px', zIndex: 30 }}>
          <div className="card" style={{ padding: 14, maxWidth: 560, margin: '0 auto', boxShadow: '0 -10px 30px rgba(10,20,50,.18)' }}>
            <div style={{ maxHeight: 150, overflowY: 'auto' }}>
              {cart.map((l) => {
                const p = byId.get(l.product_id)!;
                return (
                  <div key={l.product_id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0' }}>
                    <div style={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{partLabel(p)}</div>
                    <button className="icon-btn tap" style={{ width: 28, height: 28 }} onClick={() => setQty(l.product_id, l.qty - 1)} aria-label="minus">−</button>
                    <b style={{ minWidth: 18, textAlign: 'center' }}>{l.qty}</b>
                    <button className="icon-btn tap" style={{ width: 28, height: 28 }} onClick={() => setQty(l.product_id, l.qty + 1)} aria-label="plus">+</button>
                    <input className="cart-price" inputMode="numeric" value={l.price} disabled={!owner && !p.min_price}
                      onChange={(e) => setPrice(l.product_id, Number(e.target.value.replace(/[^0-9]/g, '')) || 0)}
                      style={{ width: 74, textAlign: 'right', padding: '5px 6px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--card2)', fontSize: 12, fontWeight: 600 }} />
                  </div>
                );
              })}
            </div>
            <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
              {(['cash', 'mobile', 'bank', 'credit'] as PayMethod[]).map((m) => (
                <button key={m} className="tap" data-pay={m} onClick={() => setPay(m)}
                  style={{ flex: 1, padding: '9px 0', borderRadius: 11, fontSize: 12, fontWeight: 700, border: `1.5px solid ${pay === m ? 'var(--brand)' : 'transparent'}`, background: pay === m ? 'var(--brandSoft)' : 'var(--card2)', color: pay === m ? 'var(--brand)' : 'var(--ink2)' }}>
                  {payLabel(m)}
                </button>
              ))}
            </div>
            {pay === 'credit' && (
              <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                <select className="field credit-customer" value={customerId} onChange={(e) => setCustomerId(e.target.value)} style={{ flex: 1, padding: '10px 12px' }}>
                  <option value="">{sw ? 'Chagua mteja…' : 'Choose customer…'}</option>
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.garage ? ` — ${c.garage}` : ''}</option>)}
                </select>
                <button className="chip tap" onClick={() => setNewCust({ name: '', phone: '' })}>+ {sw ? 'Mpya' : 'New'}</button>
              </div>
            )}
            <button className="btn-primary tap sell-complete" style={{ width: '100%', marginTop: 10 }} data-disabled={busy} onClick={() => void complete()}>
              {sw ? 'Kamilisha mauzo' : 'Complete sale'} · {fmt(total)}
            </button>
          </div>
        </div>
      )}

      <Sheet open={!!done} onClose={() => setDone(null)} title={sw ? 'Mauzo yamekamilika' : 'Sale complete'}>
        {done && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ textAlign: 'center' }}>
              <div style={{ width: 48, height: 48, borderRadius: 16, background: 'var(--okSoft)', color: 'var(--ok)', display: 'grid', placeItems: 'center', margin: '0 auto' }}><Icon name="check" size={22} /></div>
              <div className="sale-total" style={{ fontSize: 24, fontWeight: 700, marginTop: 8 }}>{fmt(done.total)}</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink3)', fontWeight: 600 }}>{payLabel(done.pay)}{done.customer ? ` · ${done.customer}` : ''}</div>
            </div>
            <button className="btn-ghost tap" onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(receiptText())}`, '_blank')}>{sw ? 'Tuma risiti WhatsApp' : 'Send receipt on WhatsApp'}</button>
            <button className="btn-primary tap" onClick={() => setDone(null)}>{sw ? 'Mauzo mapya' : 'New sale'}</button>
          </div>
        )}
      </Sheet>

      <Sheet open={!!newCust} onClose={() => setNewCust(null)} title={sw ? 'Mteja mpya wa mkopo' : 'New credit customer'}>
        {newCust && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input className="field" autoFocus placeholder={sw ? 'Jina (mf. Fundi Musa)' : 'Name (e.g. Fundi Musa)'} value={newCust.name} onChange={(e) => setNewCust({ ...newCust, name: e.target.value })} />
            <input className="field" inputMode="tel" placeholder={sw ? 'Simu' : 'Phone'} value={newCust.phone} onChange={(e) => setNewCust({ ...newCust, phone: e.target.value })} />
            <button className="btn-primary tap" data-disabled={!newCust.name.trim()} onClick={() => void addCustomer()}>{sw ? 'Hifadhi' : 'Save'}</button>
          </div>
        )}
      </Sheet>
    </div>
  );
}
