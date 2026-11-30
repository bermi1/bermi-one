import { useState } from 'react';
import { ScreenHeader } from '../components/ScreenHeader';
import { Sheet } from '../components/Sheet';
import { Icon } from '../lib/icons';
import { useSettings } from '../lib/useSettings';
import { useShopOrders, type ShopOrder } from '../lib/shopOrders';
import { useData } from '../state/DataContext';
import { useParts } from '../state/PartsContext';
import { useToast } from '../state/ToastContext';
import type { PayMethod } from '../lib/parts';

/** Orders customers placed on the business's website. Spare parts: a confirmed order becomes a counter sale in one tap. */
export function Orders() {
  const { fmt, lang } = useSettings();
  const { flash } = useToast();
  const { activeBusiness } = useData();
  const parts = useParts();
  const sw = lang === 'sw';
  const t = (en: string, swa: string) => (sw ? swa : en);
  const { orders, ready, missing, setStatus } = useShopOrders(activeBusiness?.id);
  const [tab, setTab] = useState<'open' | 'done' | 'cancelled'>('open');
  const [selling, setSelling] = useState<ShopOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const isParts = activeBusiness?.type === 'parts';

  const list = orders.filter((o) => (tab === 'open' ? o.status === 'new' || o.status === 'confirmed' : o.status === tab));
  const openCount = orders.filter((o) => o.status === 'new' || o.status === 'confirmed').length;
  const wa = (o: ShopOrder, msg: string) => {
    const d = o.customer_phone.replace(/[^0-9]/g, '');
    const to = d.startsWith('0') ? `255${d.slice(1)}` : d.length === 9 ? `255${d}` : d;
    window.open(`https://wa.me/${to}?text=${encodeURIComponent(msg)}`, '_blank');
  };
  const ago = (iso: string) => {
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 1) return t('just now', 'sasa hivi');
    if (m < 60) return t(`${m} min ago`, `dakika ${m} zilizopita`);
    const h = Math.round(m / 60);
    if (h < 24) return t(`${h} h ago`, `saa ${h} zilizopita`);
    return new Date(iso).toLocaleDateString(sw ? 'sw-TZ' : 'en-GB', { day: 'numeric', month: 'short' });
  };

  async function confirm(o: ShopOrder) {
    const err = await setStatus(o.id, 'confirmed');
    if (err) { flash(err); return; }
    flash(t('Order confirmed', 'Oda imethibitishwa'));
    wa(o, t(`Hello ${o.customer_name}, ${activeBusiness?.name} has confirmed your order #${o.ref} (${fmt(Number(o.total))}). ${o.delivery === 'delivery' ? 'We will bring it to you.' : 'It is ready for you to pick up.'}`,
      `Habari ${o.customer_name}, ${activeBusiness?.name} tumethibitisha oda yako #${o.ref} (${fmt(Number(o.total))}). ${o.delivery === 'delivery' ? 'Tutakuletea.' : 'Iko tayari, karibu uichukue.'}`));
  }

  async function sell(payment: PayMethod) {
    if (!selling) return;
    setBusy(true);
    const r = await parts.sell(selling.lines.map((l) => ({ product_id: l.product_id, qty: Number(l.qty), price: Number(l.price) })), payment);
    if (r.error) { setBusy(false); flash(r.error); return; }
    await setStatus(selling.id, 'done', r.sale?.id || null);
    setBusy(false);
    setSelling(null);
    flash(t('Sold — stock and cash updated', 'Imeuzwa — stock na pesa zimesasishwa'));
  }

  const statusChip = (s: ShopOrder['status']) => {
    const m = { new: [t('New', 'Mpya'), 'var(--brand)', 'var(--brandSoft)'], confirmed: [t('Confirmed', 'Imethibitishwa'), 'var(--warn)', 'var(--warnSoft)'], done: [t('Done', 'Imekamilika'), 'var(--ok)', 'var(--okSoft)'], cancelled: [t('Cancelled', 'Imeghairiwa'), 'var(--ink3)', 'var(--card2)'] }[s];
    return <span style={{ fontSize: 11, fontWeight: 600, padding: '3px 9px', borderRadius: 999, color: m[1], background: m[2] }}>{m[0]}</span>;
  };

  return (
    <div className="screen sb orders-screen">
      <ScreenHeader title={t('Website orders', 'Oda za tovuti')} sub={activeBusiness?.slug ? `bermione.com/${activeBusiness.slug}` : t('Publish your website under Manage', 'Weka tovuti hewani kwenye Simamia')} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, background: 'var(--card2)', padding: 4, borderRadius: 14, marginBottom: 12 }}>
        {(['open', 'done', 'cancelled'] as const).map((k) => (
          <button key={k} className="tap" onClick={() => setTab(k)} style={{ padding: '9px 6px', borderRadius: 11, fontSize: 13, fontWeight: tab === k ? 600 : 500, background: tab === k ? 'var(--card)' : 'transparent', color: tab === k ? 'var(--ink)' : 'var(--ink2)', boxShadow: tab === k ? 'var(--sh)' : 'none' }}>
            {k === 'open' ? `${t('Open', 'Zinazosubiri')}${openCount ? ` (${openCount})` : ''}` : k === 'done' ? t('Done', 'Zimekamilika') : t('Cancelled', 'Zimeghairiwa')}
          </button>
        ))}
      </div>

      {missing ? (
        <div className="card" style={{ padding: 20, textAlign: 'center', color: 'var(--ink3)', fontSize: 13.5 }}>{t('Website orders are not switched on yet. Run shop_website.sql in Supabase.', 'Oda za tovuti bado hazijawashwa. Endesha shop_website.sql kwenye Supabase.')}</div>
      ) : !ready ? (
        <div className="card" style={{ padding: 20, textAlign: 'center', color: 'var(--ink3)' }}>…</div>
      ) : list.length === 0 ? (
        <div className="card" style={{ padding: 26, textAlign: 'center' }}>
          <div style={{ width: 48, height: 48, borderRadius: 14, background: 'var(--brandSoft)', color: 'var(--brand)', display: 'grid', placeItems: 'center', margin: '0 auto 10px' }}><Icon name="cart" size={20} /></div>
          <div style={{ fontWeight: 600 }}>{tab === 'open' ? t('No orders waiting', 'Hakuna oda zinazosubiri') : t('Nothing here yet', 'Bado hakuna kitu')}</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink3)', marginTop: 4 }}>{t('Share your website link — new orders appear here and on WhatsApp.', 'Shiriki kiungo cha tovuti — oda mpya zinaonekana hapa na WhatsApp.')}</div>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          {list.map((o) => (
            <div key={o.id} className="card order-card" data-ref={o.ref} style={{ padding: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontWeight: 700, letterSpacing: 0.6 }}>#{o.ref}</span>
                {statusChip(o.status)}
                <span style={{ marginLeft: 'auto', fontSize: 11.5, color: 'var(--ink3)', fontWeight: 500 }}>{ago(o.created_at)}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>{o.customer_name}</div>
                  <div style={{ fontSize: 12, color: 'var(--ink3)', fontWeight: 500 }}>{o.customer_phone} · {o.delivery === 'delivery' ? `${t('Deliver', 'Kuletewa')}: ${o.address || ''}` : t('Pick up', 'Atachukua')}</div>
                </div>
                <a className="icon-btn tap" href={`tel:${o.customer_phone}`} aria-label="call" style={{ width: 36, height: 36 }}><Icon name="phone" size={15} /></a>
                <button className="icon-btn tap" onClick={() => wa(o, `${t('Hello', 'Habari')} ${o.customer_name}, ${t('about your order', 'kuhusu oda yako')} #${o.ref}: `)} aria-label="WhatsApp" style={{ width: 36, height: 36, color: '#1fb855' }}><Icon name="chat" size={15} /></button>
              </div>
              <div style={{ marginTop: 10, borderTop: '1px solid var(--line)', paddingTop: 8 }}>
                {o.lines.map((l, i) => (
                  <div key={i} style={{ display: 'flex', fontSize: 13, padding: '3px 0', gap: 8 }}>
                    <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{[l.name, l.model, l.variant].filter(Boolean).join(' ')} × {l.qty}</span>
                    <span style={{ fontWeight: 500 }}>{fmt(Number(l.qty) * Number(l.price))}</span>
                  </div>
                ))}
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6, fontSize: 14, fontWeight: 700 }}><span>{t('Total', 'Jumla')}</span><span>{fmt(Number(o.total))}</span></div>
                {o.note && <div style={{ marginTop: 6, fontSize: 12.5, color: 'var(--ink2)', background: 'var(--card2)', borderRadius: 10, padding: '7px 10px' }}>{o.note}</div>}
              </div>
              {(o.status === 'new' || o.status === 'confirmed') && (
                <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                  {o.status === 'new' && <button className="btn-primary tap order-confirm" style={{ flex: 1, padding: 11 }} onClick={() => void confirm(o)}>{t('Confirm', 'Thibitisha')}</button>}
                  {o.status === 'confirmed' && (isParts
                    ? <button className="btn-primary tap order-sell" style={{ flex: 1, padding: 11 }} onClick={() => setSelling(o)}>{t('Sell now', 'Uza sasa')}</button>
                    : <button className="btn-primary tap order-done" style={{ flex: 1, padding: 11 }} onClick={() => void setStatus(o.id, 'done').then(() => flash(t('Marked done', 'Imekamilika')))}>{t('Mark done', 'Imekamilika')}</button>)}
                  <button className="btn-ghost tap order-cancel" style={{ padding: '11px 14px' }} onClick={() => void setStatus(o.id, 'cancelled').then(() => flash(t('Order cancelled', 'Oda imeghairiwa')))}>{t('Cancel', 'Ghairi')}</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <Sheet open={!!selling} onClose={() => setSelling(null)} title={t('How did they pay?', 'Amelipaje?')} sub={selling ? `#${selling.ref} · ${fmt(Number(selling.total))}` : undefined}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          {(['cash', 'mobile', 'bank'] as PayMethod[]).map((p) => (
            <button key={p} className="btn-ghost tap order-pay" data-pay={p} data-disabled={busy} onClick={() => void sell(p)} style={{ padding: 14 }}>{p === 'cash' ? 'Cash' : p === 'mobile' ? 'M-Pesa' : 'Bank'}</button>
          ))}
        </div>
        <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 10 }}>{t('This records the sale: stock goes down and the money goes into today’s close.', 'Hii inarekodi mauzo: stock inapungua na pesa inaingia kwenye kufunga leo.')}</div>
      </Sheet>
    </div>
  );
}
