import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { supabase } from '../../lib/supabase';
import { Icon, IconSprite } from '../../lib/icons';
import './site.css';

/**
 * bermione.com/<name>: a business's own website, for customers with no account.
 *   Spare parts shops and bars — a listing / menu to order from. The order is
 *   saved in Bermi One (the shop's Orders screen) and sent to its WhatsApp.
 *   Barbershops — services and prices, with Book and WhatsApp buttons.
 * Shows names, prices and in stock / out of stock only — never costs or quantities.
 */

export interface SiteConfig {
  tagline?: string; about?: string; logo?: string; cover?: string; color?: string;
  address?: string; note?: string; delivery?: boolean;
  lipa?: { network?: string; number?: string; name?: string };
}
interface Item { id: string; name: string; cat: string | null; model: string | null; variant: string | null; unit?: string | null; price: number; in_stock: boolean | null }
interface Service { id: string; name: string; category: string; price: number; duration_min: number }
interface Site {
  name: string; type: string; city: string | null; slug: string; country_code?: string | null;
  phone: string | null; whatsapp: string | null; site: SiteConfig;
  hours?: Record<string, [string | null, string | null] | null> | null;
  items: Item[];
  services?: Service[]; bookings?: boolean; queue?: boolean;
}
type Placed = { ref: string | null; total: number; text: string; to: string };

const CUR: Record<string, string> = { TZ: 'TSh', KE: 'KSh', UG: 'USh', RW: 'RWF' };
const DAYS_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAYS_SW = ['Jtatu', 'Jnne', 'Jtano', 'Alh', 'Ijum', 'Jmos', 'Jpili'];
const WA_PATH = 'M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm5.8 14.2c-.2.7-1.4 1.3-2 1.4-.5.1-1.2.1-1.9-.1-.4-.1-1-.3-1.7-.6-3-1.3-4.9-4.3-5.1-4.5-.1-.2-1.2-1.6-1.2-3s.8-2.2 1-2.5c.3-.3.6-.4.8-.4h.6c.2 0 .4 0 .6.5l.9 2.1c.1.2.1.3 0 .5l-.3.5-.4.5c-.1.1-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.4 2.4 1.5.3.2.5.1.6-.1l.9-1c.2-.3.4-.2.6-.1l2 .9c.3.1.5.2.5.3.1.1.1.7-.1 1.3Z';

export function WaIcon({ size = 18 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d={WA_PATH} /></svg>;
}

/** 0712 345 678 → 255712345678 (wa.me wants the country code, no plus). */
export function waNumber(raw: string | null | undefined, cc = '255') {
  const d = (raw || '').replace(/[^0-9]/g, '');
  if (!d) return '';
  if (d.startsWith('0')) return cc + d.slice(1);
  if (d.length === 9) return cc + d;
  return d;
}

function isSw() { try { return (localStorage.getItem('bermi:lang') || navigator.language || '').toLowerCase().startsWith('sw'); } catch { return false; } }
function initials(s: string) { return s.split(/\s+/).filter((w) => /[a-z0-9]/i.test(w)).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '•'; }
function iconFor(type: string, cat: string | null, name: string) {
  const h = `${cat || ''} ${name}`.toLowerCase();
  if (/oil|lubric|grease|mafuta/.test(h)) return 'droplet';
  if (/beer|bia|lager|cider/.test(h)) return 'bottle';
  if (/wine|whisk|vodka|gin|spirit|konyagi|rum|brandy/.test(h)) return 'glass';
  if (/soda|water|maji|juice|soft|energy|coffee|tea/.test(h)) return 'cup';
  if (/food|chakula|chips|nyama|kuku|grill|snack/.test(h)) return 'fork';
  if (/tyre|tire|tube|wheel|rim/.test(h)) return 'refresh';
  if (/light|bulb|taa|battery|betri|electr|wire/.test(h)) return 'spark';
  return type === 'bar' ? 'bottle' : 'tool';
}
function openNow(hours: Site['hours']) {
  if (!hours || !Object.keys(hours).length) return null;
  const now = new Date();
  const day = String(((now.getDay() + 6) % 7) + 1);
  const h = hours[day];
  if (!h || !h[0] || !h[1]) return false;
  const m = now.getHours() * 60 + now.getMinutes();
  const toM = (s: string) => { const [a, b] = s.split(':').map(Number); return a * 60 + (b || 0); };
  const o = toM(h[0]), c = toM(h[1]);
  return c > o ? m >= o && m < c : m >= o || m < c;
}

export function ShopSite({ slug, onMissing }: { slug: string; onMissing?: () => void }) {
  const sw = useMemo(isSw, []);
  const t = (en: string, swa: string) => (sw ? swa : en);
  const [site, setSite] = useState<Site | null | undefined>(undefined);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('all');
  const [model, setModel] = useState('all');
  const [limit, setLimit] = useState(40);
  const cartKey = `bermi:cart:${slug}`;
  const [cart, setCart] = useState<Record<string, number>>(() => { try { return JSON.parse(localStorage.getItem(cartKey) || '{}'); } catch { return {}; } });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(() => { try { return localStorage.getItem('bermi:buyer:name') || ''; } catch { return ''; } });
  const [phone, setPhone] = useState(() => { try { return localStorage.getItem('bermi:buyer:phone') || ''; } catch { return ''; } });
  const [delivery, setDelivery] = useState<'pickup' | 'delivery'>('pickup');
  const [address, setAddress] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [placed, setPlaced] = useState<Placed | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      let s: Site | null = null;
      const r = await supabase.rpc('shop_public', { p_slug: slug });
      if (!r.error && r.data) s = r.data as Site;
      if (r.error) {
        // Before shop_website.sql is run: the spare parts price list still works.
        const old = await supabase.rpc('parts_public', { p_slug: slug });
        const d = old.data as { name: string; city: string | null; slug: string; phone: string | null; whatsapp: string | null; note: string | null; parts: Item[] } | null;
        if (d) s = { name: d.name, type: 'parts', city: d.city, slug: d.slug, phone: d.phone, whatsapp: d.whatsapp, site: { tagline: d.note || undefined }, items: d.parts };
      }
      // Barbershops: services, hours and booking come from the booking page's data.
      if (!s || s.type === 'barber') {
        const b = await supabase.rpc('salon_public', { p_slug: slug });
        const d = b.data as { name: string; city: string | null; phone: string | null; hours: Site['hours']; services: Service[]; bookings_enabled?: boolean; queue_enabled?: boolean; country_code?: string } | null;
        if (d) s = { ...(s || { name: d.name, type: 'barber', city: d.city, slug, phone: d.phone, whatsapp: d.phone, site: {}, items: [] }), hours: s?.hours || d.hours, services: d.services, bookings: d.bookings_enabled !== false, queue: d.queue_enabled !== false, country_code: s?.country_code || d.country_code };
      }
      if (!alive) return;
      setSite(s);
      if (!s) { onMissing?.(); return; }
      document.title = `${s.name}${s.city ? ` · ${s.city}` : ''}`;
      const desc = s.site?.tagline || (s.type === 'parts' ? t('Spare parts — order online', 'Vipuri — agiza mtandaoni') : s.type === 'bar' ? t('Menu — order online', 'Menyu — agiza mtandaoni') : t('Services and booking', 'Huduma na kuweka miadi'));
      let m = document.querySelector('meta[name="description"]');
      if (!m) { m = document.createElement('meta'); m.setAttribute('name', 'description'); document.head.appendChild(m); }
      m.setAttribute('content', desc);
    })();
    return () => { alive = false; };
  }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { try { localStorage.setItem(cartKey, JSON.stringify(cart)); } catch { /* private mode */ } }, [cart, cartKey]);

  const fmt = (n: number) => `${CUR[(site?.country_code || 'TZ').toUpperCase()] || 'TSh'} ${Math.round(n).toLocaleString('en-US')}`;
  const items = site?.items || [];
  const cats = useMemo(() => [...new Set(items.map((i) => i.cat || '').filter(Boolean))], [items]);
  const models = useMemo(() => [...new Set(items.map((i) => i.model).filter(Boolean) as string[])].sort(), [items]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = useMemo(() => items
    .filter((i) => cat === 'all' || (i.cat || '') === cat)
    .filter((i) => model === 'all' || (model === 'none' ? !i.model : i.model === model))
    .filter((i) => { const h = `${i.name} ${i.model || ''} ${i.variant || ''} ${i.cat || ''}`.toLowerCase(); return words.every((w) => h.includes(w)); }),
  [items, cat, model, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const lines = Object.entries(cart).map(([id, n]) => ({ i: byId.get(id)!, n })).filter((x) => x.i && x.n > 0);
  const count = lines.reduce((s, x) => s + x.n, 0);
  const total = lines.reduce((s, x) => s + x.n * Number(x.i.price), 0);
  const setQty = (id: string, n: number) => setCart((c) => { const next = { ...c }; if (n <= 0) delete next[id]; else next[id] = Math.min(999, n); return next; });

  const style = { '--acc': site?.site?.color || '#2f5bff' } as CSSProperties;
  if (site === undefined) return <div className="site" style={{ display: 'grid', placeItems: 'center', color: '#8a93a6' }}><div style={{ width: 28, height: 28, borderRadius: '50%', border: '3px solid #e7eaf1', borderTopColor: '#2f5bff', animation: 'spin 0.8s linear infinite' }} /><style>{'@keyframes spin{to{transform:rotate(360deg)}}'}</style></div>;
  if (site === null) return (
    <div className="site" style={{ display: 'grid', placeItems: 'center', padding: 24, textAlign: 'center' }}>
      <div><div style={{ fontSize: 20, fontWeight: 700 }}>{t('This page does not exist', 'Ukurasa huu haupo')}</div><a href="/" style={{ color: '#2f5bff', fontWeight: 600, display: 'inline-block', marginTop: 10 }}>Bermi One</a></div>
    </div>
  );

  const cfg = site.site || {};
  const ordering = site.type === 'parts' || site.type === 'bar';
  const barber = site.type === 'barber';
  const waTo = waNumber(site.whatsapp || site.phone);
  const isOpen = openNow(site.hours);
  const kind = site.type === 'parts' ? t('Spare parts', 'Vipuri') : site.type === 'bar' ? t('Bar & lounge', 'Baa na lounge') : barber ? t('Barbershop & salon', 'Kinyozi na saluni') : t('Business', 'Biashara');
  const listTitle = site.type === 'bar' ? t('Menu', 'Menyu') : barber ? t('Services', 'Huduma') : t('Products', 'Bidhaa');
  const inStockCount = items.filter((i) => i.in_stock !== false).length;
  const logo = (cls: string) => cfg.logo ? <img className={cls} src={cfg.logo} alt={site.name} /> : <div className={cls}>{initials(site.name)}</div>;
  const hello = `${t('Hello', 'Habari')} ${site.name}`;

  function orderText(ref: string | null) {
    const body = lines.map((x) => `• ${[x.i.name, x.i.model, x.i.variant].filter(Boolean).join(' ')} × ${x.n} = ${fmt(x.n * Number(x.i.price))}`).join('\n');
    return [
      `${hello}, ${t('I ordered on', 'nimeagiza kupitia')} bermione.com/${site!.slug}`,
      ref ? `${t('Order', 'Oda')} #${ref}` : '',
      body,
      `${t('Total', 'Jumla')}: ${fmt(total)}`,
      `${t('Name', 'Jina')}: ${name.trim()} · ${phone.trim()}`,
      delivery === 'delivery' ? `${t('Deliver to', 'Niletewe')}: ${address.trim()}` : t('I will pick it up', 'Nitachukua dukani'),
      note.trim() ? `${t('Note', 'Maelezo')}: ${note.trim()}` : '',
    ].filter(Boolean).join('\n');
  }

  async function placeOrder() {
    setErr('');
    if (name.trim().length < 2) { setErr(t('Please enter your name', 'Tafadhali andika jina lako')); return; }
    if (phone.replace(/[^0-9]/g, '').length < 9) { setErr(t('Please enter your phone number', 'Tafadhali andika namba yako ya simu')); return; }
    if (delivery === 'delivery' && address.trim().length < 3) { setErr(t('Where should we deliver?', 'Tukuletee wapi?')); return; }
    setBusy(true);
    try { localStorage.setItem('bermi:buyer:name', name.trim()); localStorage.setItem('bermi:buyer:phone', phone.trim()); } catch { /* ignore */ }
    const { data, error } = await supabase.rpc('shop_order', {
      p_slug: site!.slug, p_lines: lines.map((x) => ({ product_id: x.i.id, qty: x.n })),
      p_name: name.trim(), p_phone: phone.trim(), p_delivery: delivery, p_address: address.trim() || null, p_note: note.trim() || null,
    });
    setBusy(false);
    const code = error?.message.match(/NAME_NEEDED|PHONE_NEEDED|ADDRESS_NEEDED|SLOW_DOWN|NOT_FOUND_ITEM|EMPTY/)?.[0];
    if (code) {
      setErr(code === 'SLOW_DOWN' ? t('Too many orders just now — please wait a few minutes.', 'Oda nyingi kwa sasa — subiri dakika chache.')
        : code === 'NOT_FOUND_ITEM' ? t('Something in your order is no longer available. Please refresh the page.', 'Kitu kimoja hakipo tena. Tafadhali fungua ukurasa upya.')
        : t('Please check your details.', 'Tafadhali hakiki taarifa zako.'));
      return;
    }
    // Saved (or the database could not be reached — then WhatsApp carries the order alone).
    const ref = error ? null : (data as { ref: string }).ref;
    const sent: Placed = { ref, total, text: orderText(ref), to: waTo };
    setPlaced(sent);
    setCart({});
    if (sent.to) window.open(`https://wa.me/${sent.to}?text=${encodeURIComponent(sent.text)}`, '_blank');
  }

  const closeDrawer = () => { setOpen(false); setErr(''); if (placed) setPlaced(null); };
  const shown = list.slice(0, limit);

  return (
    <div className="site" style={style}>
      <IconSprite />
      <header className="site-head">
        <div className="site-wrap site-head-in">
          <a className="site-brand" href={`#top`}>{logo('site-logo')}<span className="site-brand-name">{site.name}</span></a>
          <nav className="site-nav">
            <a href="#list">{listTitle}</a>
            {ordering && <a href="#how">{t('How to order', 'Jinsi ya kuagiza')}</a>}
            <a href="#contact">{t('Contact', 'Mawasiliano')}</a>
          </nav>
          {waTo && <a className="site-icon-btn" style={{ color: '#1fb855' }} href={`https://wa.me/${waTo}?text=${encodeURIComponent(hello)}`} target="_blank" rel="noreferrer" aria-label="WhatsApp"><WaIcon /></a>}
          {ordering && <button className="site-icon-btn site-cart-btn" onClick={() => setOpen(true)} aria-label={t('Your order', 'Oda yako')}><Icon name="cart" size={18} />{count > 0 && <span className="site-cart-count">{count}</span>}</button>}
        </div>
      </header>

      <main className="site-wrap" id="top">
        <section className={`site-hero${cfg.cover ? '' : ' no-img'}`}>
          {cfg.cover ? <img className="site-hero-img" src={cfg.cover} alt="" /> : <div className="site-hero-dots" />}
          <div className="site-hero-in">
            {logo('site-hero-logo')}
            <span className="site-pill">{isOpen !== null && <i style={{ background: isOpen ? '#35e39a' : '#ff8a8a' }} />}{isOpen === true ? t('Open now', 'Tuko wazi sasa') : isOpen === false ? t('Closed now', 'Tumefunga sasa') : kind}{site.city ? ` · ${site.city}` : ''}</span>
            <h1 className="site-title">{site.name}</h1>
            <p>{cfg.tagline || (site.type === 'parts' ? t('Genuine spare parts at fair prices. Choose what you need and order in seconds.', 'Vipuri halisi kwa bei nzuri. Chagua unachohitaji na uagize papo hapo.')
              : site.type === 'bar' ? t('See our menu and prices, and order ahead.', 'Ona menyu na bei zetu, na uagize mapema.')
              : t('See our services and prices, and book your visit.', 'Ona huduma na bei zetu, na uweke miadi.'))}</p>
            <div className="site-hero-cta">
              {barber && (site.bookings || site.queue) ? <a className="site-btn site-btn-light" href={`/book/${site.slug}`}><Icon name="calendar" size={17} />{t('Book now', 'Weka miadi')}</a>
                : <a className="site-btn site-btn-light" href="#list"><Icon name={ordering ? 'cart' : 'store'} size={17} />{site.type === 'bar' ? t('See the menu', 'Ona menyu') : t('Shop now', 'Nunua sasa')}</a>}
              {waTo && <a className="site-btn site-btn-glass" href={`https://wa.me/${waTo}?text=${encodeURIComponent(hello)}`} target="_blank" rel="noreferrer"><WaIcon size={17} />WhatsApp</a>}
            </div>
          </div>
        </section>

        <div className="site-facts">
          <div className="site-fact"><b>{barber ? (site.services?.length || 0) : items.length}</b><span>{barber ? t('services', 'huduma') : site.type === 'bar' ? t('on the menu', 'kwenye menyu') : t('products', 'bidhaa')}</span></div>
          {site.type === 'parts' ? <div className="site-fact"><b>{inStockCount}</b><span>{t('in stock now', 'zipo sasa')}</span></div>
            : <div className="site-fact"><b>{site.city || '—'}</b><span>{t('location', 'mahali')}</span></div>}
          <div className="site-fact"><b>{ordering ? (cfg.delivery ? t('Delivery', 'Tunaleta') : t('Pickup', 'Dukani')) : t('Booking', 'Miadi')}</b><span>{ordering ? (cfg.delivery ? t('or pickup', 'au chukua') : t('order online', 'agiza mtandaoni')) : t('online', 'mtandaoni')}</span></div>
        </div>

        <section className="site-sec" id="list">
          <div className="site-sec-head"><div><div className="site-kicker">{kind}</div><h2 className="site-h2">{listTitle}</h2></div></div>

          {barber ? (
            (site.services || []).length === 0 ? <div className="site-empty">{t('Services will appear here soon.', 'Huduma zitaonekana hapa hivi karibuni.')}</div> : (
              <div className="site-svc-list">
                {(site.services || []).map((s) => (
                  <div key={s.id} className="site-svc">
                    <div className="site-svc-ic"><Icon name="scissors" size={18} /></div>
                    <div style={{ flex: 1, minWidth: 0 }}><div className="site-card-name">{s.name}</div><div className="site-card-sub">{s.duration_min} {t('min', 'dak')}{s.category ? ` · ${s.category}` : ''}</div></div>
                    <div className="site-price">{fmt(Number(s.price))}</div>
                  </div>
                ))}
              </div>
            )
          ) : (
            <>
              <div className="site-search"><Icon name="search" size={18} /><input className="site-q" value={q} onChange={(e) => { setQ(e.target.value); setLimit(40); }} placeholder={site.type === 'bar' ? t('Search the menu…', 'Tafuta kwenye menyu…') : t('Search a part… e.g. brake pad', 'Tafuta kifaa… mf. brake pad')} /></div>
              {cats.length > 1 && (
                <div className="site-chips">
                  <button className="site-chip" aria-pressed={cat === 'all'} onClick={() => { setCat('all'); setLimit(40); }}>{t('All', 'Zote')}</button>
                  {cats.map((c) => <button key={c} className="site-chip" aria-pressed={cat === c} onClick={() => { setCat(c); setLimit(40); }}>{c}</button>)}
                </div>
              )}
              {models.length > 0 && (
                <div className="site-chips" style={{ paddingTop: 6 }}>
                  <button className="site-chip sub" aria-pressed={model === 'all'} onClick={() => setModel('all')}>{t('All models', 'Pikipiki zote')}</button>
                  {models.map((m) => <button key={m} className="site-chip sub" data-model={m} aria-pressed={model === m} onClick={() => setModel(m)}>{m === 'BM' ? 'Boxer (BM)' : m}</button>)}
                  <button className="site-chip sub" aria-pressed={model === 'none'} onClick={() => setModel('none')}>{t('Universal', 'Za jumla')}</button>
                </div>
              )}
              <div className="site-count">{list.length} {t(list.length === 1 ? 'item' : 'items', 'bidhaa')}</div>
              {list.length === 0 ? <div className="site-empty">{t('Nothing matches. Try another word, or ask us on WhatsApp.', 'Hakuna kinacholingana. Jaribu neno lingine, au tuulize WhatsApp.')}</div> : (
                <div className="site-grid">
                  {shown.map((i) => {
                    const n = cart[i.id] || 0;
                    const out = i.in_stock === false;
                    return (
                      <div key={i.id} className="site-card" data-item={[i.name, i.model].filter(Boolean).join(' · ')}>
                        <div className="site-tile">
                          <span className="site-tile-art"><Icon name={iconFor(site.type, i.cat, i.name)} size={30} /></span>
                          {i.in_stock !== null && i.in_stock !== undefined && <span className={`site-badge ${out ? 'out' : 'ok'}`}>{out ? t('Out of stock', 'Imeisha') : t('In stock', 'Ipo')}</span>}
                        </div>
                        <div className="site-card-body">
                          <div className="site-card-name">{i.name}</div>
                          <div className="site-card-sub">{[i.model === 'BM' ? 'Boxer' : i.model, i.variant].filter(Boolean).join(' · ') || (site.type === 'parts' ? t('Fits all models', 'Pikipiki zote') : i.cat || ' ')}</div>
                          <div className="site-card-foot">
                            <span className="site-price">{fmt(Number(i.price))}</span>
                            {!out && (n ? (
                              <span className="site-step"><button onClick={() => setQty(i.id, n - 1)} aria-label="−"><Icon name="minus" size={14} /></button><b>{n}</b><button onClick={() => setQty(i.id, n + 1)} aria-label="+"><Icon name="plus" size={14} /></button></span>
                            ) : <button className="site-add" onClick={() => setQty(i.id, 1)} aria-label={t('Add', 'Ongeza')}><Icon name="plus" size={18} strokeWidth={2.2} /><span>{t('Add', 'Ongeza')}</span></button>)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {list.length > limit && <button className="site-btn site-btn-ghost site-more" onClick={() => setLimit((l) => l + 60)}>{t('Show more', 'Onyesha zaidi')} ({list.length - limit})</button>}
            </>
          )}
        </section>

        {ordering && (
          <section className="site-sec" id="how">
            <div className="site-sec-head"><div><div className="site-kicker">{t('Simple', 'Rahisi')}</div><h2 className="site-h2">{t('How to order', 'Jinsi ya kuagiza')}</h2></div></div>
            <div className="site-steps">
              <div className="site-step-card"><span className="site-step-n">1</span><div><b>{t('Choose', 'Chagua')}</b><span>{t('Add what you need to your order.', 'Ongeza unachohitaji kwenye oda.')}</span></div></div>
              <div className="site-step-card"><span className="site-step-n">2</span><div><b>{t('Send your order', 'Tuma oda')}</b><span>{t('We receive it instantly, also on WhatsApp.', 'Tunaipokea papo hapo, pia kwa WhatsApp.')}</span></div></div>
              <div className="site-step-card"><span className="site-step-n">3</span><div><b>{cfg.lipa?.number ? t('Pay and collect', 'Lipa na chukua') : t('Collect and pay', 'Chukua na ulipe')}</b><span>{cfg.lipa?.number ? t(`Pay with ${cfg.lipa.network || 'Lipa Namba'} ${cfg.lipa.number}, or when you collect.`, `Lipa kwa ${cfg.lipa.network || 'Lipa Namba'} ${cfg.lipa.number}, au ukichukua.`) : t('Pay cash or mobile money when you collect.', 'Lipa taslimu au kwa simu ukichukua.')}</span></div></div>
            </div>
          </section>
        )}

        <section className="site-sec" id="contact">
          <div className="site-about">
            <div className="site-panel">
              <div className="site-kicker">{t('About us', 'Kuhusu sisi')}</div>
              <h2 className="site-h2">{site.name}</h2>
              <p>{cfg.about || cfg.note || (site.type === 'parts' ? t(`Motorcycle spare parts${site.city ? ` in ${site.city}` : ''}. Ask us for any part — if we don't have it, we'll find it.`, `Vipuri vya pikipiki${site.city ? ` ${site.city}` : ''}. Tuulize kifaa chochote — kama hatuna, tutakitafuta.`) : t('Welcome — we look forward to serving you.', 'Karibu — tunafurahi kukuhudumia.'))}</p>
              {site.hours && Object.keys(site.hours).length > 0 && (
                <div className="site-hours">
                  {(sw ? DAYS_SW : DAYS_EN).map((d, ix) => { const h = site.hours![String(ix + 1)]; return [<b key={d}>{d}</b>, <span key={d + 'h'}>{h && h[0] && h[1] ? `${h[0]} – ${h[1]}` : t('Closed', 'Tumefunga')}</span>]; })}
                </div>
              )}
            </div>
            <div className="site-panel">
              <div className="site-kicker">{t('Contact', 'Mawasiliano')}</div>
              <div style={{ marginTop: 6 }}>
                {site.phone && <a className="site-row" href={`tel:${site.phone}`}><span className="site-row-ic"><Icon name="phone" size={16} /></span><span><small>{t('Call us', 'Tupigie')}</small>{site.phone}</span></a>}
                {waTo && <a className="site-row" href={`https://wa.me/${waTo}?text=${encodeURIComponent(hello)}`} target="_blank" rel="noreferrer"><span className="site-row-ic" style={{ color: '#1fb855', background: '#e6f8ee' }}><WaIcon size={16} /></span><span><small>WhatsApp</small>{t('Chat with us', 'Ongea nasi')}</span></a>}
                {(cfg.address || site.city) && <a className="site-row" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${site.name} ${cfg.address || ''} ${site.city || ''}`)}`} target="_blank" rel="noreferrer"><span className="site-row-ic"><Icon name="globe" size={16} /></span><span><small>{t('Find us', 'Tupate')}</small>{[cfg.address, site.city].filter(Boolean).join(', ')}</span></a>}
                {cfg.lipa?.number && <div className="site-row"><span className="site-row-ic"><Icon name="cash" size={16} /></span><span><small>{cfg.lipa.network || 'Lipa Namba'}{cfg.lipa.name ? ` · ${cfg.lipa.name}` : ''}</small>{cfg.lipa.number}</span></div>}
              </div>
            </div>
          </div>
        </section>

        <footer className="site-foot">© {new Date().getFullYear()} {site.name} · {t('Powered by', 'Inaendeshwa na')} <a href="/">Bermi One</a></footer>
      </main>

      {ordering && count > 0 && !open && (
        <div className="site-bar">
          <div className="site-bar-t"><b>{fmt(total)}</b><span>{count} {t(count === 1 ? 'item' : 'items', 'bidhaa')}</span></div>
          <button className="site-btn site-btn-light site-view-order" onClick={() => setOpen(true)}>{t('View order', 'Ona oda')}</button>
        </div>
      )}

      {open && (
        <div className="site-scrim" onClick={(e) => { if (e.target === e.currentTarget) closeDrawer(); }}>
          <div className="site-drawer" role="dialog" aria-label={t('Your order', 'Oda yako')}>
            <div className="site-drawer-head"><h3>{placed ? t('Order sent', 'Oda imetumwa') : t('Your order', 'Oda yako')}</h3><button className="site-icon-btn" onClick={closeDrawer} aria-label="close"><Icon name="x" size={16} /></button></div>
            {placed ? (
              <>
                <div className="site-drawer-body">
                  <div className="site-done">
                    <div className="site-done-ic"><Icon name="check" size={30} /></div>
                    <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: -0.4 }}>{t('Thank you!', 'Asante!')}</div>
                    <div style={{ color: 'var(--ink2)', fontSize: 14, marginTop: 4 }}>{placed.ref ? t(`${site.name} has received your order and will contact you.`, `${site.name} wamepokea oda yako na watawasiliana nawe.`) : t('Send it on WhatsApp to complete your order.', 'Itume kwa WhatsApp kukamilisha oda yako.')}</div>
                    {placed.ref && <div className="site-ref site-order-ref">#{placed.ref}</div>}
                    <div style={{ marginTop: 10, fontSize: 15 }}>{t('Total', 'Jumla')}: <b>{fmt(placed.total)}</b></div>
                  </div>
                  {cfg.lipa?.number && (
                    <div className="site-lipa">
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink2)' }}>{t('Pay now (optional)', 'Lipa sasa (si lazima)')} · {cfg.lipa.network || 'Lipa Namba'}</div>
                      <div className="site-lipa-num"><b>{cfg.lipa.number}</b><button className="site-btn site-btn-ghost" style={{ height: 38, padding: '0 14px', fontSize: 13 }} onClick={() => { void navigator.clipboard?.writeText(cfg.lipa!.number!); setCopied(true); setTimeout(() => setCopied(false), 1500); }}><Icon name={copied ? 'check' : 'copy'} size={14} />{copied ? t('Copied', 'Imenakiliwa') : t('Copy', 'Nakili')}</button></div>
                      {cfg.lipa.name && <div style={{ fontSize: 13, color: 'var(--ink2)', marginTop: 4 }}>{t('Name', 'Jina')}: {cfg.lipa.name}</div>}
                      <div style={{ fontSize: 12.5, color: 'var(--ink3)', marginTop: 8 }}>{t(`Use your order number ${placed.ref ? '#' + placed.ref : ''} as the reference. You can also pay when you collect.`, `Tumia namba ya oda ${placed.ref ? '#' + placed.ref : ''} kama kumbukumbu. Unaweza pia kulipa ukichukua.`)}</div>
                    </div>
                  )}
                </div>
                <div className="site-drawer-foot" style={{ display: 'grid', gap: 8 }}>
                  {placed.to && <a className="site-btn site-btn-wa" href={`https://wa.me/${placed.to}?text=${encodeURIComponent(placed.text)}`} target="_blank" rel="noreferrer"><WaIcon />{t('Send on WhatsApp', 'Tuma kwa WhatsApp')}</a>}
                  <button className="site-btn site-btn-ghost" onClick={closeDrawer}>{t('Continue shopping', 'Endelea kununua')}</button>
                </div>
              </>
            ) : lines.length === 0 ? (
              <div className="site-drawer-body"><div className="site-empty" style={{ marginTop: 0 }}>{t('Your order is empty. Add items from the list.', 'Oda yako iko tupu. Ongeza bidhaa kutoka kwenye orodha.')}</div></div>
            ) : (
              <>
                <div className="site-drawer-body">
                  {lines.map((x) => (
                    <div key={x.i.id} className="site-line">
                      <div className="site-line-t"><b>{x.i.name}</b><span>{[x.i.model === 'BM' ? 'Boxer' : x.i.model, x.i.variant].filter(Boolean).join(' · ')}{x.i.model || x.i.variant ? ' · ' : ''}{fmt(Number(x.i.price))}</span></div>
                      <span className="site-step"><button onClick={() => setQty(x.i.id, x.n - 1)} aria-label="−"><Icon name="minus" size={14} /></button><b>{x.n}</b><button onClick={() => setQty(x.i.id, x.n + 1)} aria-label="+"><Icon name="plus" size={14} /></button></span>
                    </div>
                  ))}
                  <label className="site-label">{t('Your name', 'Jina lako')}</label>
                  <input className="site-input site-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
                  <label className="site-label">{t('Phone number', 'Namba ya simu')}</label>
                  <input className="site-input site-phone" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" placeholder="07xx xxx xxx" />
                  {cfg.delivery && (
                    <>
                      <label className="site-label">{t('How do you want it?', 'Unapendaje kupata?')}</label>
                      <div className="site-seg">
                        <button aria-pressed={delivery === 'pickup'} onClick={() => setDelivery('pickup')}>{t('Pick up', 'Nitachukua')}</button>
                        <button aria-pressed={delivery === 'delivery'} onClick={() => setDelivery('delivery')}>{t('Deliver to me', 'Niletewe')}</button>
                      </div>
                      {delivery === 'delivery' && <input className="site-input" style={{ marginTop: 8 }} value={address} onChange={(e) => setAddress(e.target.value)} placeholder={t('Area, street, landmark', 'Eneo, mtaa, alama')} />}
                    </>
                  )}
                  <label className="site-label">{t('Note (optional)', 'Maelezo (si lazima)')}</label>
                  <textarea className="site-input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={site.type === 'parts' ? t('e.g. bike model, year', 'mf. aina ya pikipiki, mwaka') : ''} />
                  {err && <div className="site-err">{err}</div>}
                </div>
                <div className="site-drawer-foot">
                  <div className="site-total"><span>{t('Total', 'Jumla')} · {count} {t(count === 1 ? 'item' : 'items', 'bidhaa')}</span><b>{fmt(total)}</b></div>
                  <button className="site-btn site-btn-acc site-place" style={{ width: '100%' }} disabled={busy} onClick={() => void placeOrder()}>{busy ? t('Sending…', 'Inatuma…') : t('Place order', 'Tuma oda')}</button>
                  <div style={{ textAlign: 'center', fontSize: 12, color: 'var(--ink3)', marginTop: 8 }}>{t('You pay when you collect', 'Utalipa ukichukua')}{cfg.lipa?.number ? t(' — or now by mobile money', ' — au sasa kwa simu') : ''}</div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
