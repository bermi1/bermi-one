import { useState } from 'react';
import { Icon } from '../lib/icons';
import { supabase } from '../lib/supabase';
import { useSettings } from '../lib/useSettings';
import { useData } from '../state/DataContext';
import { useToast } from '../state/ToastContext';

/** Owner: publish the shop's price list at bermione.com/<name>, pick the name, share it. */
export function PartsLinkCard() {
  const { lang } = useSettings();
  const { flash } = useToast();
  const { activeBusiness, updateBusiness } = useData();
  const sw = lang === 'sw';
  const cat = activeBusiness?.settings?.catalog || {};
  const [slug, setSlug] = useState(activeBusiness?.slug || (activeBusiness?.name || '').toLowerCase().split(/\s+/)[0].replace(/[^a-z0-9-]/g, ''));
  const [phone, setPhone] = useState(cat.whatsapp || cat.phone || activeBusiness?.alerts_phone || '');
  const [busy, setBusy] = useState(false);
  if (!activeBusiness) return null;
  const live = activeBusiness.slug ? `${window.location.origin.replace(/^https?:\/\//, '')}/${activeBusiness.slug}` : null;
  const url = activeBusiness.slug ? `${window.location.origin}/${activeBusiness.slug}` : null;

  async function save(publicOn: boolean) {
    setBusy(true);
    const { error } = await supabase.rpc('parts_set_slug', { p_biz: activeBusiness!.id, p_slug: slug });
    if (error) {
      setBusy(false);
      const code = error.message.match(/BAD_SLUG|RESERVED|TAKEN|OWNER_ONLY/)?.[0];
      flash(code === 'TAKEN' ? (sw ? 'Jina hilo limeshachukuliwa' : 'That name is taken') : code === 'RESERVED' ? (sw ? 'Jina hilo haliruhusiwi' : 'That name is not allowed') : code === 'BAD_SLUG' ? (sw ? 'Tumia herufi, namba na - tu' : 'Use letters, numbers and - only') : error.message);
      return;
    }
    await updateBusiness({ settings: { ...(activeBusiness!.settings || {}), catalog: { ...cat, public: publicOn, whatsapp: phone.trim() || undefined, phone: phone.trim() || undefined } } });
    setBusy(false);
    flash(publicOn ? (sw ? 'Orodha ya bei iko hewani' : 'Price list is live') : (sw ? 'Imehifadhiwa' : 'Saved'));
  }

  return (
    <div className="card parts-link" style={{ padding: 16, marginBottom: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
        <div style={{ width: 36, height: 36, borderRadius: 11, background: 'var(--brandSoft)', color: 'var(--brand)', display: 'grid', placeItems: 'center' }}><Icon name="share" size={16} /></div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 14, fontWeight: 700 }}>{sw ? 'Orodha ya bei mtandaoni' : 'Online price list'}</div>
          <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 500 }}>{sw ? 'Wateja wanaona bei na kuagiza kwa WhatsApp' : 'Customers see prices and order on WhatsApp'}</div>
        </div>
        <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 9px', borderRadius: 999, background: cat.public ? 'var(--okSoft)' : 'var(--card2)', color: cat.public ? 'var(--ok)' : 'var(--ink3)' }}>{cat.public ? (sw ? 'Iko hewani' : 'Live') : (sw ? 'Imezimwa' : 'Off')}</span>
      </div>
      <label style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--ink3)' }}>{sw ? 'Jina la kiungo' : 'Link name'}</label>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink3)' }}>bermione.com/</span>
        <input className="field link-slug" value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} style={{ flex: 1, padding: '10px 12px' }} />
      </div>
      <input className="field" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={sw ? 'Namba ya WhatsApp ya kupokea oda' : 'WhatsApp number for orders'} style={{ marginTop: 8 }} />
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <button className="btn-primary tap link-publish" style={{ flex: 1, padding: '12px' }} data-disabled={busy || slug.length < 2} onClick={() => void save(true)}>{cat.public ? (sw ? 'Hifadhi' : 'Save') : (sw ? 'Weka hewani' : 'Publish')}</button>
        {cat.public && <button className="btn-ghost tap" style={{ flex: 1, padding: '12px' }} data-disabled={busy} onClick={() => void save(false)}>{sw ? 'Zima' : 'Turn off'}</button>}
      </div>
      {cat.public && url && (
        <div style={{ marginTop: 12, padding: '10px 12px', borderRadius: 12, background: 'var(--card2)', display: 'flex', alignItems: 'center', gap: 8 }}>
          <div className="link-url" style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 700, color: 'var(--brand)', overflow: 'hidden', textOverflow: 'ellipsis' }}>{live}</div>
          <button className="chip tap" style={{ padding: '6px 10px', fontSize: 11.5 }} onClick={() => { void navigator.clipboard?.writeText(url); flash(sw ? 'Kiungo kimenakiliwa' : 'Link copied'); }}>{sw ? 'Nakili' : 'Copy'}</button>
          <button className="chip tap" style={{ padding: '6px 10px', fontSize: 11.5 }} onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(`${activeBusiness.name} — ${sw ? 'bei za vipuri' : 'spare parts prices'}: ${url}`)}`, '_blank')}>{sw ? 'Shiriki' : 'Share'}</button>
          <a className="chip tap" style={{ padding: '6px 10px', fontSize: 11.5, textDecoration: 'none' }} href={url} target="_blank" rel="noreferrer">{sw ? 'Fungua' : 'Open'}</a>
        </div>
      )}
    </div>
  );
}
