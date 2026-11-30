import { useMemo, useState } from 'react';
import { Sheet } from '../../components/Sheet';
import { Icon } from '../../lib/icons';
import { useSettings } from '../../lib/useSettings';
import { useToast } from '../../state/ToastContext';
import { useParts } from '../../state/PartsContext';
import { leftOf, partLabel, stockInCompare } from '../../lib/parts';
import { PartFilters, PartTile, usePartFilter } from './PartPicker';

/**
 * Stock in. Staff record what arrived at the shop — that raises stock. The
 * owner can record what they bought / sent (no change to stock) and the two
 * are compared item by item until the weekly close.
 */
export function StockIn() {
  const { fmt, lang, owner } = useSettings();
  const { flash } = useToast();
  const { parts, suppliers, stockIns, addStockIn, weeklyReady } = useParts();
  const sw = lang === 'sw';
  const t = (en: string, swa: string) => (sw ? swa : en);
  const f = usePartFilter(parts);
  const [kind, setKind] = useState<'arrived' | 'sent'>('arrived');
  const [lines, setLines] = useState<{ id: string; qty: number }[]>([]);
  const [note, setNote] = useState('');
  const [supplier, setSupplier] = useState('');
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [limit, setLimit] = useState(60);

  const byId = useMemo(() => new Map(parts.map((p) => [p.id, p])), [parts]);
  const qtyOf = useMemo(() => new Map(lines.map((l) => [l.id, l.qty])), [lines]);
  const pieces = lines.reduce((s, l) => s + l.qty, 0);
  const compare = useMemo(() => stockInCompare(stockIns).filter((r) => r.sent > 0), [stockIns]);
  const gaps = compare.filter((r) => r.gap !== 0);

  const add = (id: string) => setLines((ls) => (ls.some((l) => l.id === id) ? ls.map((l) => (l.id === id ? { ...l, qty: l.qty + 1 } : l)) : [...ls, { id, qty: 1 }]));
  const setQty = (id: string, qty: number) => setLines((ls) => (qty <= 0 ? ls.filter((l) => l.id !== id) : ls.map((l) => (l.id === id ? { ...l, qty } : l))));

  async function save() {
    if (!lines.length) return;
    setBusy(true);
    const err = await addStockIn(owner ? kind : 'arrived', lines.map((l) => ({ product_id: l.id, qty: l.qty })), note.trim() || undefined, supplier || null);
    setBusy(false);
    if (err) { flash(err === 'RUN_SQL' ? t('Stock in needs parts_weekly.sql run in Supabase', 'Endesha parts_weekly.sql kwenye Supabase kwanza') : err); return; }
    flash(kind === 'sent' && owner ? t(`Recorded ${pieces} pcs sent — staff confirm on arrival`, `Vipande ${pieces} vimerekodiwa — wafanyakazi wathibitishe vikifika`) : t(`${pieces} pcs added to stock`, `Vipande ${pieces} vimeongezwa kwenye stock`));
    setLines([]); setNote(''); setSupplier(''); setSheet(false);
  }

  const panel = (
    <>
      <div className="pos-cart-lines">
        {lines.length === 0 ? <div className="pos-cart-empty"><Icon name="truck" size={22} /><span>{t('Tap the products that arrived', 'Gusa bidhaa zilizofika')}</span></div>
          : lines.map((l) => {
            const p = byId.get(l.id)!;
            return (
              <div key={l.id} className="pos-line">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="pos-line-name">{p.name}</div>
                  <div className="pos-line-sub">{[p.model === 'BM' ? 'Boxer' : p.model, p.variant].filter(Boolean).join(' · ') || t('All models', 'Zote')} · {t(`now ${leftOf(p)}`, `sasa ${leftOf(p)}`)}</div>
                </div>
                <div className="pos-step">
                  <button className="tap" onClick={() => setQty(l.id, l.qty - 1)} aria-label="minus"><Icon name="minus" size={14} /></button>
                  <input className="stockin-qty" inputMode="numeric" value={l.qty} onChange={(e) => setQty(l.id, Number(e.target.value.replace(/[^0-9]/g, '')) || 0)}
                    style={{ width: 44, textAlign: 'center', border: 0, background: 'transparent', fontWeight: 700, fontSize: 14 }} />
                  <button className="tap" onClick={() => setQty(l.id, l.qty + 1)} aria-label="plus"><Icon name="plus" size={14} /></button>
                </div>
              </div>
            );
          })}
      </div>
      <div className="pos-cart-foot">
        {suppliers.length > 0 && (
          <select className="field" value={supplier} onChange={(e) => setSupplier(e.target.value)} style={{ width: '100%', padding: '10px 12px', marginBottom: 8 }}>
            <option value="">{t('Supplier (optional)', 'Msambazaji (si lazima)')}</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
        <input className="field" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('Note (e.g. delivery note no.)', 'Maelezo (mf. namba ya delivery note)')} style={{ width: '100%' }} />
        <div className="pos-total"><span>{lines.length} {t('products', 'bidhaa')}</span><b>{pieces} {t('pcs', 'vipande')}</b></div>
        <button className="btn-primary tap pos-complete stockin-save" data-disabled={busy || !lines.length} onClick={() => void save()}>
          {busy ? '…' : kind === 'sent' && owner ? t('Record as sent', 'Rekodi kama vimetumwa') : t('Add to stock', 'Ongeza kwenye stock')}
        </button>
      </div>
    </>
  );

  return (
    <div className="screen sb parts-stockin pos" style={{ paddingBottom: lines.length ? 180 : 100 }}>
      <div className="pos-layout">
        <div className="pos-main">
          <div className="pos-head">
            <div>
              <h1 className="pos-title">{t('Stock in', 'Mzigo umefika')}</h1>
              <div className="pos-today">{t('Record what arrived at the shop', 'Rekodi mzigo uliofika dukani')}</div>
            </div>
          </div>
          {!weeklyReady && <div className="card" style={{ padding: 12, marginBottom: 10, fontSize: 12.5, color: 'var(--warn)', background: 'var(--warnSoft)' }}>{t('Run parts_weekly.sql in Supabase to switch stock in on.', 'Endesha parts_weekly.sql kwenye Supabase kuwasha hii.')}</div>}
          {owner && (
            <div className="stockin-kind" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, background: 'var(--card2)', padding: 4, borderRadius: 14, marginBottom: 6 }}>
              {(['arrived', 'sent'] as const).map((k) => (
                <button key={k} className="tap" data-kind={k} onClick={() => setKind(k)} style={{ padding: '10px 6px', borderRadius: 11, fontSize: 13, fontWeight: kind === k ? 600 : 500, background: kind === k ? 'var(--card)' : 'transparent', color: kind === k ? 'var(--ink)' : 'var(--ink2)', boxShadow: kind === k ? 'var(--sh)' : 'none' }}>
                  {k === 'arrived' ? t('Arrived at the shop', 'Umefika dukani') : t('I bought / sent it', 'Nimenunua / nimetuma')}
                </button>
              ))}
            </div>
          )}
          {owner && kind === 'sent' && <div style={{ fontSize: 12, color: 'var(--ink3)', margin: '0 2px 6px' }}>{t('Does not change stock. Staff record it when it arrives; the weekly close compares the two.', 'Haibadilishi stock. Wafanyakazi wataurekodi ukifika; kufunga wiki kunalinganisha.')}</div>}

          {owner && compare.length > 0 && (
            <div className="card stockin-compare" style={{ padding: 14, marginBottom: 10, border: gaps.length ? '1px solid var(--warn)' : undefined }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}><Icon name={gaps.length ? 'alert' : 'check'} size={15} />{gaps.length ? t(`${gaps.length} item(s) don't match`, `Bidhaa ${gaps.length} hazilingani`) : t('Sent and arrived match', 'Vilivyotumwa na vilivyofika vinalingana')}</div>
              {compare.map((r) => (
                <div key={r.id} style={{ display: 'flex', fontSize: 12.5, padding: '6px 0', borderTop: '1px solid var(--line)', marginTop: 6, gap: 8 }}>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</span>
                  <span style={{ color: 'var(--ink3)' }}>{t('Sent', 'Imetumwa')} {r.sent} · {t('Arrived', 'Imefika')} {r.arrived}</span>
                  <b style={{ color: r.gap === 0 ? 'var(--ok)' : 'var(--bad)', minWidth: 30, textAlign: 'right' }}>{r.gap === 0 ? '✓' : r.gap > 0 ? `+${r.gap}` : r.gap}</b>
                </div>
              ))}
            </div>
          )}

          <PartFilters f={f} sw={sw} />
          <div className="pos-grid">
            {f.list.slice(0, limit).map((p) => <PartTile key={p.id} p={p} qty={qtyOf.get(p.id) || 0} onTap={() => add(p.id)} fmt={fmt} sw={sw} mode="stock" />)}
          </div>
          {f.list.length > limit && <button className="btn-ghost tap" style={{ display: 'block', margin: '12px auto 0', padding: '11px 18px' }} onClick={() => setLimit((l) => l + 90)}>{t('Show more', 'Onyesha zaidi')} ({f.list.length - limit})</button>}

          {stockIns.length > 0 && (
            <>
              <div className="section-label">{t('Recorded this week', 'Iliyorekodiwa wiki hii')}</div>
              <div className="card" style={{ padding: 4 }}>
                {stockIns.slice(0, 30).map((e, i) => (
                  <div key={e.id} className="stockin-entry" style={{ padding: '10px 12px', borderTop: i ? '1px solid var(--line)' : 'none' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--ink3)', fontWeight: 500 }}>
                      <span style={{ fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 999, background: e.kind === 'sent' ? 'var(--vioSoft)' : 'var(--okSoft)', color: e.kind === 'sent' ? 'var(--vio)' : 'var(--ok)' }}>{e.kind === 'sent' ? t('Sent', 'Imetumwa') : t('Arrived', 'Imefika')}</span>
                      <span>{e.by_name || (e.by_role === 'owner' ? t('Owner', 'Mmiliki') : t('Staff', 'Mfanyakazi'))} · {e.by_role === 'owner' ? t('owner', 'mmiliki') : t('staff', 'mfanyakazi')}</span>
                      <span style={{ marginLeft: 'auto' }}>{new Date(e.created_at).toLocaleString(sw ? 'sw-TZ' : 'en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    <div style={{ fontSize: 13, marginTop: 4 }}>{e.lines.map((l) => `${partLabel(l)} × ${l.qty}`).join(', ')}</div>
                    {e.note && <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 2 }}>{e.note}</div>}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
        <aside className="pos-cart card">
          <div className="pos-cart-head">{kind === 'sent' && owner ? t('Bought / sent', 'Vilivyonunuliwa / tumwa') : t('Arrived now', 'Vilivyofika sasa')}</div>
          {panel}
        </aside>
      </div>

      {lines.length > 0 && (
        <button className="pos-bar tap" onClick={() => setSheet(true)}>
          <span className="pos-bar-count">{lines.length}</span>
          <span style={{ flex: 1, textAlign: 'left' }}>{t('Review & save', 'Hakiki na hifadhi')}</span>
          <b>{pieces} {t('pcs', 'vipande')}</b>
        </button>
      )}
      <Sheet open={sheet} onClose={() => setSheet(false)} title={kind === 'sent' && owner ? t('Bought / sent', 'Vilivyonunuliwa / tumwa') : t('Arrived now', 'Vilivyofika sasa')}>
        <div className="pos-sheet">{panel}</div>
      </Sheet>
    </div>
  );
}
