import { useRef, useState } from 'react';
import { Icon } from '../lib/icons';
import { supabase } from '../lib/supabase';
import { resizeImage } from '../lib/imageResize';
import { useSettings } from '../lib/useSettings';
import { useData } from '../state/DataContext';
import { useToast } from '../state/ToastContext';
import type { BusinessSettings } from '../lib/types';

const COLORS = ['#2f5bff', '#0a8f5f', '#e0304f', '#f08a00', '#7b4bff', '#0f8fd8', '#111827', '#b45309'];
const NETWORKS = ['M-Pesa', 'Mixx by Yas', 'Airtel Money', 'HaloPesa', 'Lipa Namba', 'Bank'];
type Catalog = NonNullable<BusinessSettings['catalog']>;

/**
 * Owner: the business's website at bermione.com/<name> — the link, logo, cover
 * photo, words, contacts, Lipa number and colour, then publish and share.
 * Works for every business type.
 */
export function SiteCard() {
  const { lang } = useSettings();
  const { flash } = useToast();
  const { activeBusiness, updateBusiness } = useData();
  const sw = lang === 'sw';
  const t = (en: string, swa: string) => (sw ? swa : en);
  const saved: Catalog = activeBusiness?.settings?.catalog || {};
  const [slug, setSlug] = useState(activeBusiness?.slug || (activeBusiness?.name || '').toLowerCase().split(/\s+/)[0].replace(/[^a-z0-9-]/g, ''));
  const [c, setC] = useState<Catalog>({ ...saved, whatsapp: saved.whatsapp || saved.phone || activeBusiness?.alerts_phone || '', lipa: { ...(saved.lipa || {}) } });
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState<'logo' | 'cover' | null>(null);
  const [open, setOpen] = useState(!saved.public);
  const logoIn = useRef<HTMLInputElement>(null);
  const coverIn = useRef<HTMLInputElement>(null);
  if (!activeBusiness) return null;
  const ordering = activeBusiness.type === 'parts' || activeBusiness.type === 'bar';
  const url = activeBusiness.slug ? `${window.location.origin}/${activeBusiness.slug}` : null;
  const shortUrl = url?.replace(/^https?:\/\//, '');
  const set = (patch: Partial<Catalog>) => setC((x) => ({ ...x, ...patch }));
  const setLipa = (patch: Partial<NonNullable<Catalog['lipa']>>) => setC((x) => ({ ...x, lipa: { ...(x.lipa || {}), ...patch } }));

  async function upload(kind: 'logo' | 'cover', file: File | undefined) {
    if (!file) return;
    setUploading(kind);
    try {
      const blob = kind === 'logo' ? await resizeImage(file, 512, { square: true }) : await resizeImage(file, 1800, { maxH: 1100, quality: 0.82 });
      const ext = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/png' ? 'png' : 'jpg';
      const path = `${activeBusiness!.id}/${kind}-${Date.now()}.${ext}`;
      const { error } = await supabase.storage.from('shop-media').upload(path, blob, { contentType: blob.type, cacheControl: '31536000', upsert: false });
      if (error) throw new Error(/bucket/i.test(error.message) ? t('Run shop_website.sql in Supabase first', 'Endesha shop_website.sql kwenye Supabase kwanza') : error.message);
      const { data } = supabase.storage.from('shop-media').getPublicUrl(path);
      set({ [kind]: data.publicUrl } as Partial<Catalog>);
      flash(kind === 'logo' ? t('Logo added — press Save', 'Nembo imeongezwa — bonyeza Hifadhi') : t('Cover photo added — press Save', 'Picha ya juu imeongezwa — bonyeza Hifadhi'));
    } catch (e) {
      flash(e instanceof Error ? e.message : String(e));
    } finally { setUploading(null); }
  }

  async function save(publicOn: boolean) {
    setBusy(true);
    const { error } = await supabase.rpc('parts_set_slug', { p_biz: activeBusiness!.id, p_slug: slug });
    if (error) {
      setBusy(false);
      const code = error.message.match(/BAD_SLUG|RESERVED|TAKEN|OWNER_ONLY/)?.[0];
      flash(code === 'TAKEN' ? t('That name is taken', 'Jina hilo limeshachukuliwa') : code === 'RESERVED' ? t('That name is not allowed', 'Jina hilo haliruhusiwi') : code === 'BAD_SLUG' ? t('Use letters, numbers and - only', 'Tumia herufi, namba na - tu') : code === 'OWNER_ONLY' ? t('Only the owner can do this', 'Mmiliki pekee anaweza') : error.message);
      return;
    }
    const clean = (v?: string) => (v || '').trim() || undefined;
    const lipa = c.lipa?.number?.trim() ? { network: clean(c.lipa.network) || 'Lipa Namba', number: c.lipa.number.trim(), name: clean(c.lipa.name) } : undefined;
    const next: Catalog = {
      ...saved, public: publicOn,
      tagline: clean(c.tagline), about: clean(c.about), address: clean(c.address),
      whatsapp: clean(c.whatsapp), phone: clean(c.phone) || clean(c.whatsapp),
      logo: c.logo || undefined, cover: c.cover || undefined, color: c.color || undefined,
      delivery: ordering ? !!c.delivery : undefined, lipa,
    };
    await updateBusiness({ settings: { ...(activeBusiness!.settings || {}), catalog: next } });
    setBusy(false);
    if (publicOn) setOpen(false);
    flash(publicOn ? t('Your website is live', 'Tovuti yako iko hewani') : t('Website turned off', 'Tovuti imezimwa'));
  }

  const lbl = (s: string) => <label style={{ display: 'block', fontSize: 11.5, fontWeight: 500, color: 'var(--ink3)', margin: '12px 0 5px' }}>{s}</label>;
  const shareText = `${activeBusiness.name}${activeBusiness.type === 'parts' ? t(' — spare parts, order online', ' — vipuri, agiza mtandaoni') : activeBusiness.type === 'bar' ? t(' — our menu', ' — menyu yetu') : t(' — services and booking', ' — huduma na miadi')}: ${url}`;

  return (
    <div className="card site-card-owner parts-link" style={{ padding: 16, marginBottom: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        {c.logo ? <img src={c.logo} alt="" style={{ width: 40, height: 40, borderRadius: 12, objectFit: 'cover' }} />
          : <div style={{ width: 40, height: 40, borderRadius: 12, background: 'var(--brandSoft)', color: 'var(--brand)', display: 'grid', placeItems: 'center' }}><Icon name="globe" size={18} /></div>}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 15, fontWeight: 600 }}>{t('Your website', 'Tovuti yako')}</div>
          <div style={{ fontSize: 12, color: 'var(--ink3)', fontWeight: 500 }}>{ordering ? t('Customers see your products and order — straight to you and WhatsApp', 'Wateja wanaona bidhaa na kuagiza — moja kwa moja kwako na WhatsApp') : t('Customers see your services and book', 'Wateja wanaona huduma zako na kuweka miadi')}</div>
        </div>
        <span style={{ fontSize: 11, fontWeight: 600, padding: '3px 9px', borderRadius: 999, background: saved.public ? 'var(--okSoft)' : 'var(--card2)', color: saved.public ? 'var(--ok)' : 'var(--ink3)' }}>{saved.public ? t('Live', 'Iko hewani') : t('Off', 'Imezimwa')}</span>
      </div>

      {saved.public && url && (
        <div style={{ marginTop: 12, padding: '10px 12px', borderRadius: 12, background: 'var(--card2)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <div className="link-url" style={{ flex: '1 1 140px', minWidth: 0, fontSize: 13.5, fontWeight: 600, color: 'var(--brand)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{shortUrl}</div>
          <button className="chip tap" style={{ padding: '6px 10px', fontSize: 11.5 }} onClick={() => { void navigator.clipboard?.writeText(url); flash(t('Link copied', 'Kiungo kimenakiliwa')); }}><Icon name="copy" size={12} /> {t('Copy', 'Nakili')}</button>
          <button className="chip tap" style={{ padding: '6px 10px', fontSize: 11.5 }} onClick={() => { if (navigator.share) void navigator.share({ title: activeBusiness.name, text: shareText, url }).catch(() => {}); else window.open(`https://wa.me/?text=${encodeURIComponent(shareText)}`, '_blank'); }}><Icon name="share" size={12} /> {t('Share', 'Shiriki')}</button>
          <a className="chip tap" style={{ padding: '6px 10px', fontSize: 11.5, textDecoration: 'none' }} href={url} target="_blank" rel="noreferrer"><Icon name="globe" size={12} /> {t('Open', 'Fungua')}</a>
        </div>
      )}

      {!open ? (
        <button className="btn-ghost tap" style={{ width: '100%', marginTop: 10, padding: 12 }} onClick={() => setOpen(true)}><Icon name="edit" size={14} /> {t('Edit website', 'Hariri tovuti')}</button>
      ) : (
        <>
          {lbl(t('Link name', 'Jina la kiungo'))}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink3)' }}>bermione.com/</span>
            <input className="field link-slug" value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} style={{ flex: 1, padding: '10px 12px' }} />
          </div>

          {lbl(t('Logo and cover photo', 'Nembo na picha ya juu'))}
          <div style={{ display: 'grid', gridTemplateColumns: '96px 1fr', gap: 8 }}>
            <button className="tap site-logo-pick" onClick={() => logoIn.current?.click()} style={{ height: 96, borderRadius: 16, border: '1px dashed var(--line)', background: c.logo ? `center/cover no-repeat url("${c.logo}")` : 'var(--card2)', color: 'var(--ink3)', fontSize: 11.5, fontWeight: 500, display: 'grid', placeItems: 'center' }}>
              {!c.logo && <span style={{ display: 'grid', justifyItems: 'center', gap: 4 }}><Icon name={uploading === 'logo' ? 'refresh' : 'upload'} size={18} />{uploading === 'logo' ? '…' : t('Logo', 'Nembo')}</span>}
            </button>
            <button className="tap site-cover-pick" onClick={() => coverIn.current?.click()} style={{ height: 96, borderRadius: 16, border: '1px dashed var(--line)', background: c.cover ? `center/cover no-repeat url("${c.cover}")` : 'var(--card2)', color: 'var(--ink3)', fontSize: 11.5, fontWeight: 500, display: 'grid', placeItems: 'center' }}>
              {!c.cover && <span style={{ display: 'grid', justifyItems: 'center', gap: 4 }}><Icon name={uploading === 'cover' ? 'refresh' : 'image'} size={18} />{uploading === 'cover' ? '…' : t('Cover photo (shop front, products)', 'Picha ya juu (duka, bidhaa)')}</span>}
            </button>
          </div>
          {(c.logo || c.cover) && (
            <div style={{ display: 'flex', gap: 12, marginTop: 6, fontSize: 11.5 }}>
              {c.logo && <button className="tap" style={{ color: 'var(--bad)', fontWeight: 500 }} onClick={() => set({ logo: undefined })}>{t('Remove logo', 'Ondoa nembo')}</button>}
              {c.cover && <button className="tap" style={{ color: 'var(--bad)', fontWeight: 500 }} onClick={() => set({ cover: undefined })}>{t('Remove cover', 'Ondoa picha')}</button>}
            </div>
          )}
          <input ref={logoIn} className="site-logo-file" type="file" accept="image/*" hidden onChange={(e) => { void upload('logo', e.target.files?.[0]); e.target.value = ''; }} />
          <input ref={coverIn} className="site-cover-file" type="file" accept="image/*" hidden onChange={(e) => { void upload('cover', e.target.files?.[0]); e.target.value = ''; }} />

          {lbl(t('Short line under your name', 'Sentensi fupi chini ya jina'))}
          <input className="field site-tagline" value={c.tagline || ''} maxLength={120} onChange={(e) => set({ tagline: e.target.value })} placeholder={activeBusiness.type === 'parts' ? t('e.g. Genuine TVS & Boxer parts at fair prices', 'mf. Vipuri halisi vya TVS na Boxer kwa bei nzuri') : ''} />
          {lbl(t('About your business', 'Kuhusu biashara yako'))}
          <textarea className="field" rows={3} value={c.about || ''} maxLength={600} onChange={(e) => set({ about: e.target.value })} style={{ resize: 'vertical' }} />

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <div>{lbl(t('WhatsApp for orders', 'WhatsApp ya oda'))}<input className="field site-wa" inputMode="tel" value={c.whatsapp || ''} onChange={(e) => set({ whatsapp: e.target.value })} placeholder="07xx xxx xxx" /></div>
            <div>{lbl(t('Phone to call', 'Simu ya kupiga'))}<input className="field" inputMode="tel" value={c.phone || ''} onChange={(e) => set({ phone: e.target.value })} placeholder={t('same as WhatsApp', 'kama WhatsApp')} /></div>
          </div>
          {lbl(t('Location / address', 'Mahali / anwani'))}
          <input className="field" value={c.address || ''} onChange={(e) => set({ address: e.target.value })} placeholder={t('e.g. Mawenzi Road, near the market', 'mf. Barabara ya Mawenzi, karibu na soko')} />

          {ordering && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12, fontSize: 13.5, fontWeight: 500 }}>
              <input type="checkbox" checked={!!c.delivery} onChange={(e) => set({ delivery: e.target.checked })} style={{ width: 18, height: 18 }} />
              {t('We also deliver', 'Pia tunaleta (delivery)')}
            </label>
          )}

          {lbl(t('Lipa Namba / till (optional — shown after an order)', 'Lipa Namba (si lazima — inaonekana baada ya oda)'))}
          <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 4 }} className="sb">
            {NETWORKS.map((n) => <button key={n} className="chip tap" aria-pressed={(c.lipa?.network || '') === n} style={{ flexShrink: 0, padding: '6px 10px', fontSize: 11.5, ...((c.lipa?.network || '') === n ? { background: 'var(--brand)', color: '#fff', borderColor: 'var(--brand)' } : {}) }} onClick={() => setLipa({ network: n })}>{n}</button>)}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 6 }}>
            <input className="field site-lipa" inputMode="numeric" value={c.lipa?.number || ''} onChange={(e) => setLipa({ number: e.target.value })} placeholder={t('Number', 'Namba')} />
            <input className="field" value={c.lipa?.name || ''} onChange={(e) => setLipa({ name: e.target.value })} placeholder={t('Name on the account', 'Jina la akaunti')} />
          </div>

          {lbl(t('Colour', 'Rangi'))}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {COLORS.map((col) => (
              <button key={col} className="tap" aria-label={col} aria-pressed={(c.color || COLORS[0]) === col} onClick={() => set({ color: col })}
                style={{ width: 32, height: 32, borderRadius: 10, background: col, boxShadow: (c.color || COLORS[0]) === col ? `0 0 0 2px var(--card), 0 0 0 4px ${col}` : 'none' }} />
            ))}
          </div>

          <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
            <button className="btn-primary tap link-publish" style={{ flex: 1, padding: 12 }} data-disabled={busy || !!uploading || slug.length < 2} onClick={() => void save(true)}>{saved.public ? t('Save', 'Hifadhi') : t('Publish website', 'Weka tovuti hewani')}</button>
            {saved.public && <button className="btn-ghost tap" style={{ flex: 1, padding: 12 }} data-disabled={busy} onClick={() => void save(false)}>{t('Turn off', 'Zima')}</button>}
          </div>
        </>
      )}
    </div>
  );
}
