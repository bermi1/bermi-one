import { useMemo, useState } from 'react';
import { Sheet } from '../../components/Sheet';
import { Icon } from '../../lib/icons';
import { useSettings } from '../../lib/useSettings';
import { useToast } from '../../state/ToastContext';
import { useParts, type CartLine } from '../../state/PartsContext';
import { leftOf, partLabel, type PayMethod } from '../../lib/parts';
import { PartFilters, PartTile, usePartFilter } from './PartPicker';

/**
 * The POS. Products as big tiles — search, or tap a category, bike model or
 * size — tap to add, choose how the customer pays, done. Stock goes down at
 * once. Prices are the owner's: staff cannot change them.
 */
export function Sell() {
  const { fmt, lang, owner } = useSettings();
  const { flash } = useToast();
  const { parts, customers, sell, openSales, saveCustomer, loaded } = useParts();
  const sw = lang === 'sw';
  const t = (en: string, swa: string) => (sw ? swa : en);
  const f = usePartFilter(parts, { pricedOnly: true });
  const [cart, setCart] = useState<CartLine[]>([]);
  const [pay, setPay] = useState<PayMethod>('cash');
  const [customerId, setCustomerId] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [limit, setLimit] = useState(60);
  const [done, setDone] = useState<{ total: number; lines: { label: string; qty: number; price: number }[]; pay: PayMethod; customer?: string } | null>(null);
  const [newCust, setNewCust] = useState<{ name: string; phone: string } | null>(null);

  const byId = useMemo(() => new Map(parts.map((p) => [p.id, p])), [parts]);
  // In-stock first; sold-out products sink to the end of the grid.
  const shown = useMemo(() => [...f.list].sort((a, b) => Number(leftOf(a) <= 0) - Number(leftOf(b) <= 0)), [f.list]);
  const qtyOf = useMemo(() => new Map(cart.map((l) => [l.product_id, l.qty])), [cart]);
  const total = cart.reduce((s, l) => s + l.qty * l.price, 0);
  const count = cart.reduce((s, l) => s + l.qty, 0);
  const todayTotal = openSales.reduce((s, x) => s + Number(x.total), 0);
  const payLabel = (p: PayMethod) => ({ cash: 'Cash', mobile: 'M-Pesa', bank: 'Bank', credit: t('Credit', 'Mkopo') })[p];

  function add(id: string) {
    const p = byId.get(id);
    if (!p) return;
    const inCart = qtyOf.get(id) || 0;
    if (inCart + 1 > leftOf(p)) { flash(t(`Only ${leftOf(p)} left`, `Zimebaki ${leftOf(p)} tu`)); return; }
    setCart((c) => (c.some((l) => l.product_id === id) ? c.map((l) => (l.product_id === id ? { ...l, qty: l.qty + 1 } : l)) : [...c, { product_id: id, qty: 1, price: Number(p.price) }]));
  }
  function setQty(id: string, qty: number) {
    const p = byId.get(id);
    if (p && qty > leftOf(p)) { flash(t(`Only ${leftOf(p)} left`, `Zimebaki ${leftOf(p)} tu`)); return; }
    setCart((c) => (qty <= 0 ? c.filter((l) => l.product_id !== id) : c.map((l) => (l.product_id === id ? { ...l, qty } : l))));
  }
  const setPrice = (id: string, price: number) => setCart((c) => c.map((l) => (l.product_id === id ? { ...l, price } : l)));

  async function complete() {
    if (!cart.length) return;
    if (pay === 'credit' && !customerId) { flash(t('Choose the credit customer', 'Chagua mteja wa mkopo')); return; }
    for (const l of cart) {
      const p = byId.get(l.product_id);
      if (p?.min_price && l.price < Number(p.min_price)) { flash(t(`${p.name}: lowest price is ${fmt(Number(p.min_price))}`, `${p.name}: bei ya chini ni ${fmt(Number(p.min_price))}`)); return; }
    }
    setBusy(true);
    const res = await sell(cart, pay, pay === 'credit' ? customerId : null);
    setBusy(false);
    if (res.error) {
      const [code, name, n] = res.error.split(':');
      flash(code === 'NOT_ENOUGH' ? t(`${name}: only ${n} left`, `${name}: zimebaki ${n}`) : code === 'BELOW_MIN' ? t(`${name}: lowest price ${fmt(Number(n))}`, `${name}: bei ya chini ${fmt(Number(n))}`) : res.error);
      return;
    }
    setDone({ total, pay, customer: customers.find((c) => c.id === customerId)?.name, lines: cart.map((l) => ({ label: partLabel(byId.get(l.product_id)!), qty: l.qty, price: l.price })) });
    setCart([]); setPay('cash'); setCustomerId(''); setSheet(false);
  }

  function receiptText() {
    if (!done) return '';
    const rows = done.lines.map((l) => `• ${l.label} × ${l.qty} = ${fmt(l.qty * l.price)}`).join('\n');
    return `${t('Receipt', 'Risiti')}\n${rows}\n${t('Total', 'Jumla')}: ${fmt(done.total)}\n${t('Paid by', 'Malipo')}: ${payLabel(done.pay)}${done.customer ? ` (${done.customer})` : ''}\n${new Date().toLocaleString('en-GB')}`;
  }

  async function addCustomer() {
    if (!newCust?.name.trim()) return;
    const err = await saveCustomer({ name: newCust.name, phone: newCust.phone });
    if (err) { flash(err); return; }
    setNewCust(null);
    flash(t('Customer added — pick them now', 'Mteja ameongezwa — mchague sasa'));
  }

  const cartBody = (
    <>
      <div className="pos-cart-lines">
        {cart.length === 0 ? <div className="pos-cart-empty"><Icon name="cart" size={22} /><span>{t('Tap a product to add it', 'Gusa bidhaa kuiongeza')}</span></div>
          : cart.map((l) => {
            const p = byId.get(l.product_id)!;
            return (
              <div key={l.product_id} className="pos-line">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="pos-line-name">{p.name}</div>
                  <div className="pos-line-sub">{[p.model === 'BM' ? 'Boxer' : p.model, p.variant].filter(Boolean).join(' · ')}{p.model || p.variant ? ' · ' : ''}
                    {owner ? <input className="cart-price" inputMode="numeric" value={l.price} onChange={(e) => setPrice(l.product_id, Number(e.target.value.replace(/[^0-9]/g, '')) || 0)} /> : fmt(l.price)}
                  </div>
                </div>
                <div className="pos-step">
                  <button className="tap" onClick={() => setQty(l.product_id, l.qty - 1)} aria-label="minus"><Icon name="minus" size={14} /></button>
                  <b>{l.qty}</b>
                  <button className="tap" onClick={() => setQty(l.product_id, l.qty + 1)} aria-label="plus"><Icon name="plus" size={14} /></button>
                </div>
                <div className="pos-line-total">{fmt(l.qty * l.price)}</div>
              </div>
            );
          })}
      </div>
      <div className="pos-cart-foot">
        <div className="pos-pay">
          {(['cash', 'mobile', 'bank', 'credit'] as PayMethod[]).map((m) => (
            <button key={m} className="tap" data-pay={m} aria-pressed={pay === m} onClick={() => setPay(m)}>{payLabel(m)}</button>
          ))}
        </div>
        {pay === 'credit' && (
          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            <select className="field credit-customer" value={customerId} onChange={(e) => setCustomerId(e.target.value)} style={{ flex: 1, padding: '10px 12px' }}>
              <option value="">{t('Choose customer…', 'Chagua mteja…')}</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.garage ? ` — ${c.garage}` : ''}</option>)}
            </select>
            <button className="chip tap" onClick={() => setNewCust({ name: '', phone: '' })}>+ {t('New', 'Mpya')}</button>
          </div>
        )}
        <div className="pos-total"><span>{t('Total', 'Jumla')} · {count} {t(count === 1 ? 'item' : 'items', 'vitu')}</span><b>{fmt(total)}</b></div>
        <button className="btn-primary tap sell-complete pos-complete" data-disabled={busy || cart.length === 0} onClick={() => void complete()}>
          {busy ? '…' : t('Complete sale', 'Kamilisha mauzo')}
        </button>
        {cart.length > 0 && <button className="tap pos-clear-cart" onClick={() => setCart([])}>{t('Clear', 'Futa yote')}</button>}
      </div>
    </>
  );

  return (
    <div className="screen sb parts-sell pos" style={{ paddingBottom: cart.length ? 180 : 100 }}>
      <div className="pos-layout">
        <div className="pos-main">
          <div className="pos-head">
            <div>
              <h1 className="pos-title">{t('Sell', 'Uza')}</h1>
              <div className="pos-today">{t(`Today: ${openSales.length} sales · ${fmt(todayTotal)}`, `Leo: mauzo ${openSales.length} · ${fmt(todayTotal)}`)}</div>
            </div>
          </div>
          <PartFilters f={f} sw={sw} />
          {f.list.length === 0 ? (
            <div className="card" style={{ padding: 26, textAlign: 'center', color: 'var(--ink3)', fontSize: 13.5 }}>
              {!loaded ? '…' : parts.length ? t('No product matches.', 'Hakuna bidhaa inayolingana.') : t('No products yet — the owner adds them under Parts.', 'Bado hakuna bidhaa — mmiliki aziongeze kwenye Vifaa.')}
            </div>
          ) : (
            <>
              <div className="pos-grid">
                {shown.slice(0, limit).map((p) => <PartTile key={p.id} p={p} qty={qtyOf.get(p.id) || 0} onTap={() => add(p.id)} fmt={fmt} sw={sw} />)}
              </div>
              {f.list.length > limit && <button className="btn-ghost tap" style={{ display: 'block', margin: '12px auto 0', padding: '11px 18px' }} onClick={() => setLimit((l) => l + 90)}>{t('Show more', 'Onyesha zaidi')} ({f.list.length - limit})</button>}
            </>
          )}
        </div>
        <aside className="pos-cart card">
          <div className="pos-cart-head">{t('Current sale', 'Mauzo haya')}</div>
          {cartBody}
        </aside>
      </div>

      {cart.length > 0 && (
        <button className="pos-bar tap" onClick={() => setSheet(true)}>
          <span className="pos-bar-count">{count}</span>
          <span style={{ flex: 1, textAlign: 'left' }}>{t('View sale', 'Ona mauzo')}</span>
          <b>{fmt(total)}</b>
        </button>
      )}

      <Sheet open={sheet} onClose={() => setSheet(false)} title={t('Current sale', 'Mauzo haya')}>
        <div className="pos-sheet">{cartBody}</div>
      </Sheet>

      <Sheet open={!!done} onClose={() => setDone(null)} title={t('Sale complete', 'Mauzo yamekamilika')}>
        {done && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ textAlign: 'center' }}>
              <div style={{ width: 52, height: 52, borderRadius: 18, background: 'var(--okSoft)', color: 'var(--ok)', display: 'grid', placeItems: 'center', margin: '0 auto' }}><Icon name="check" size={24} /></div>
              <div className="sale-total" style={{ fontSize: 26, fontWeight: 700, marginTop: 8, letterSpacing: -0.5 }}>{fmt(done.total)}</div>
              <div style={{ fontSize: 13, color: 'var(--ink3)', fontWeight: 500 }}>{payLabel(done.pay)}{done.customer ? ` · ${done.customer}` : ''}</div>
            </div>
            <button className="btn-ghost tap" onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(receiptText())}`, '_blank')}>{t('Send receipt on WhatsApp', 'Tuma risiti WhatsApp')}</button>
            <button className="btn-primary tap" onClick={() => setDone(null)}>{t('New sale', 'Mauzo mapya')}</button>
          </div>
        )}
      </Sheet>

      <Sheet open={!!newCust} onClose={() => setNewCust(null)} title={t('New credit customer', 'Mteja mpya wa mkopo')}>
        {newCust && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input className="field" autoFocus placeholder={t('Name (e.g. Fundi Musa)', 'Jina (mf. Fundi Musa)')} value={newCust.name} onChange={(e) => setNewCust({ ...newCust, name: e.target.value })} />
            <input className="field" inputMode="tel" placeholder={t('Phone', 'Simu')} value={newCust.phone} onChange={(e) => setNewCust({ ...newCust, phone: e.target.value })} />
            <button className="btn-primary tap" data-disabled={!newCust.name.trim()} onClick={() => void addCustomer()}>{t('Save', 'Hifadhi')}</button>
          </div>
        )}
      </Sheet>
    </div>
  );
}
