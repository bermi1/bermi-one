import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';

interface PublicPart { id: string; name: string; cat: string | null; model: string | null; variant: string | null; price: number; in_stock: boolean }
interface PublicShop { name: string; city: string | null; slug: string; phone: string | null; whatsapp: string | null; note: string | null; parts: PublicPart[] }

const fmt = (n: number) => `TSh ${Math.round(n).toLocaleString('en-US')}`;

/**
 * bermione.com/<slug>: a parts shop's price list for its customers, who have
 * no account. Search, filter by bike model, add to a list, send it on WhatsApp.
 * Only names, prices and in stock / out of stock — never quantities or costs.
 */
export function CatalogPage({ slug, onMissing }: { slug: string; onMissing?: () => void }) {
  const [shop, setShop] = useState<PublicShop | null | undefined>(undefined);
  const [q, setQ] = useState('');
  const [model, setModel] = useState('all');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [name, setName] = useState('');
  const sw = (() => { try { return (localStorage.getItem('bermi:lang') || navigator.language || '').toLowerCase().startsWith('sw'); } catch { return false; } })();

  useEffect(() => {
    void supabase.rpc('parts_public', { p_slug: slug }).then(({ data, error }) => {
      const s = error ? null : (data as PublicShop | null);
      setShop(s);
      if (!s) onMissing?.();
      else document.title = `${s.name} — ${sw ? 'Bei za vipuri' : 'Spare parts prices'}`;
    });
  }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps

  const models = useMemo(() => [...new Set((shop?.parts || []).map((p) => p.model).filter(Boolean) as string[])].sort(), [shop]);
  const list = useMemo(() => (shop?.parts || [])
    .filter((p) => model === 'all' || (model === 'none' ? !p.model : p.model === model))
    .filter((p) => { const h = `${p.name} ${p.model || ''} ${p.variant || ''} ${p.cat || ''}`.toLowerCase(); return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => h.includes(w)); }), [shop, model, q]);
  const byId = useMemo(() => new Map((shop?.parts || []).map((p) => [p.id, p])), [shop]);
  const items = Object.entries(cart).filter(([, n]) => n > 0).map(([id, n]) => ({ p: byId.get(id)!, n })).filter((x) => x.p);
  const total = items.reduce((s, x) => s + x.n * Number(x.p.price), 0);

  function order() {
    if (!shop) return;
    const lines = items.map((x) => `• ${[x.p.name, x.p.model, x.p.variant].filter(Boolean).join(' ')} × ${x.n} = ${fmt(x.n * Number(x.p.price))}`).join('\n');
    const text = `${sw ? 'Habari' : 'Hello'} ${shop.name},\n${sw ? 'Ningependa kuagiza:' : "I'd like to order:"}\n${lines}\n${sw ? 'Jumla' : 'Total'}: ${fmt(total)}${name.trim() ? `\n${sw ? 'Jina' : 'Name'}: ${name.trim()}` : ''}`;
    const to = (shop.whatsapp || shop.phone || '').replace(/[^0-9]/g, '').replace(/^0/, '255');
    window.open(`https://wa.me/${to}?text=${encodeURIComponent(text)}`, '_blank');
  }

  const C = { bg: '#f4f7ff', ink: '#101a33', ink2: '#475069', ink3: '#8a93a8', line: '#e3e8f2', brand: '#0757e8', soft: '#eaf1ff' };
  if (shop === undefined) return <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: C.bg, color: C.ink3, fontFamily: 'Inter, system-ui, sans-serif' }}>…</div>;
  if (shop === null) return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: C.bg, fontFamily: 'Inter, system-ui, sans-serif', padding: 24, textAlign: 'center' }}>
      <div><div style={{ fontSize: 18, fontWeight: 700, color: C.ink }}>{sw ? 'Ukurasa huu haupo' : 'This page does not exist'}</div><a href="/" style={{ color: C.brand, fontWeight: 600, display: 'inline-block', marginTop: 10 }}>Bermi One</a></div>
    </div>
  );

  const chip = (on: boolean) => ({ flexShrink: 0, padding: '8px 13px', borderRadius: 999, fontSize: 12.5, fontWeight: 700, border: `1px solid ${on ? C.brand : C.line}`, background: on ? C.brand : '#fff', color: on ? '#fff' : C.ink2, cursor: 'pointer' }) as const;
  return (
    <div className="catalog-page" style={{ minHeight: '100vh', background: C.bg, fontFamily: 'Inter, system-ui, sans-serif', color: C.ink, paddingBottom: items.length ? 190 : 40 }}>
      <header style={{ background: 'linear-gradient(135deg, #0433cf, #0757e8 45%, #029dff)', color: '#fff', padding: '28px 18px 22px', textAlign: 'center' }}>
        <div className="catalog-name" style={{ fontSize: 24, fontWeight: 700, letterSpacing: -0.5 }}>{shop.name}</div>
        <div style={{ fontSize: 13, opacity: 0.85, marginTop: 4, fontWeight: 600 }}>{sw ? 'Vipuri vya pikipiki' : 'Motorcycle spare parts'}{shop.city ? ` · ${shop.city}` : ''}</div>
        {shop.note && <div style={{ fontSize: 12.5, opacity: 0.9, marginTop: 8 }}>{shop.note}</div>}
        {shop.phone && <a href={`tel:${shop.phone}`} style={{ display: 'inline-block', marginTop: 12, padding: '8px 16px', borderRadius: 999, background: 'rgba(255,255,255,.18)', color: '#fff', fontWeight: 700, fontSize: 13, textDecoration: 'none' }}>{sw ? 'Piga simu' : 'Call'} {shop.phone}</a>}
      </header>
      <div style={{ maxWidth: 640, margin: '0 auto', padding: '14px 14px 0' }}>
        <input className="catalog-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={sw ? 'Tafuta kifaa… (mf. brake pad)' : 'Search a part… (e.g. brake pad)'}
          style={{ width: '100%', boxSizing: 'border-box', padding: '13px 14px', borderRadius: 14, border: `1px solid ${C.line}`, fontSize: 15, fontWeight: 600, background: '#fff', color: C.ink }} />
        <div style={{ display: 'flex', gap: 6, overflowX: 'auto', padding: '10px 0' }}>
          <button style={chip(model === 'all')} onClick={() => setModel('all')}>{sw ? 'Zote' : 'All'}</button>
          {models.map((m) => <button key={m} style={chip(model === m)} onClick={() => setModel(m)}>{m === 'BM' ? 'Boxer (BM)' : m}</button>)}
          <button style={chip(model === 'none')} onClick={() => setModel('none')}>{sw ? 'Za jumla' : 'Universal'}</button>
        </div>
        <div style={{ background: '#fff', borderRadius: 18, border: `1px solid ${C.line}`, overflow: 'hidden' }}>
          {list.length === 0 ? <div style={{ padding: 26, textAlign: 'center', color: C.ink3 }}>{sw ? 'Hakuna kinacholingana.' : 'Nothing matches.'}</div>
            : list.map((p, i) => {
              const n = cart[p.id] || 0;
              return (
                <div key={p.id} className="catalog-row" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', borderTop: i ? `1px solid ${C.line}` : 'none' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 700 }}>{p.name}</div>
                    <div style={{ fontSize: 12, color: C.ink3, fontWeight: 600, marginTop: 2 }}>{[p.model === 'BM' ? 'Boxer' : p.model, p.variant].filter(Boolean).join(' · ') || (sw ? 'Zote' : 'All models')} · <span style={{ color: p.in_stock ? '#067a4b' : '#c0322b' }}>{p.in_stock ? (sw ? 'Ipo' : 'In stock') : (sw ? 'Imeisha' : 'Out of stock')}</span></div>
                  </div>
                  <div style={{ fontSize: 14, fontWeight: 700 }}>{fmt(Number(p.price))}</div>
                  {p.in_stock && (n ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <button onClick={() => setCart((c) => ({ ...c, [p.id]: n - 1 }))} style={{ width: 28, height: 28, borderRadius: 9, border: `1px solid ${C.line}`, background: '#fff', fontWeight: 700 }}>−</button>
                      <b>{n}</b>
                      <button onClick={() => setCart((c) => ({ ...c, [p.id]: n + 1 }))} style={{ width: 28, height: 28, borderRadius: 9, border: `1px solid ${C.line}`, background: '#fff', fontWeight: 700 }}>+</button>
                    </div>
                  ) : <button className="catalog-add" onClick={() => setCart((c) => ({ ...c, [p.id]: 1 }))} style={{ padding: '7px 12px', borderRadius: 10, border: 0, background: C.soft, color: C.brand, fontWeight: 700, fontSize: 12.5 }}>{sw ? 'Ongeza' : 'Add'}</button>)}
                </div>
              );
            })}
        </div>
        <div style={{ textAlign: 'center', fontSize: 11.5, color: C.ink3, marginTop: 18 }}>{sw ? 'Bei zinaweza kubadilika. Inaendeshwa na' : 'Prices may change. Powered by'} <a href="/" style={{ color: C.brand, fontWeight: 600 }}>Bermi One</a></div>
      </div>
      {items.length > 0 && (
        <div style={{ position: 'fixed', left: 0, right: 0, bottom: 0, padding: 12, background: 'rgba(244,247,255,.96)', borderTop: `1px solid ${C.line}` }}>
          <div style={{ maxWidth: 640, margin: '0 auto' }}>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={sw ? 'Jina lako (si lazima)' : 'Your name (optional)'} style={{ width: '100%', boxSizing: 'border-box', padding: '11px 13px', borderRadius: 12, border: `1px solid ${C.line}`, fontSize: 14, marginBottom: 8 }} />
            <button className="catalog-order" onClick={order} style={{ width: '100%', padding: '14px', borderRadius: 14, border: 0, background: '#25d366', color: '#fff', fontWeight: 700, fontSize: 15 }}>
              {sw ? 'Agiza kwa WhatsApp' : 'Order on WhatsApp'} · {fmt(total)}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
