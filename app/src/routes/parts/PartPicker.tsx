import { useMemo, useState } from 'react';
import { Icon } from '../../lib/icons';
import { leftOf, matchesPart, partIcon } from '../../lib/parts';
import type { Product } from '../../lib/types';

/** Search + category + bike model + size filters over the parts list — shared by the POS and Stock in. */
export function usePartFilter(parts: Product[], opts: { pricedOnly?: boolean } = {}) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('all');
  const [model, setModel] = useState('all');
  const [variant, setVariant] = useState('all');
  const base = useMemo(() => (opts.pricedOnly ? parts.filter((p) => Number(p.price) > 0) : parts), [parts, opts.pricedOnly]);
  const cats = useMemo(() => [...new Set(base.map((p) => p.cat || '').filter(Boolean))], [base]);
  const models = useMemo(() => [...new Set(base.filter((p) => cat === 'all' || p.cat === cat).map((p) => p.model).filter(Boolean) as string[])].sort(), [base, cat]);
  const variants = useMemo(() => [...new Set(base.filter((p) => (cat === 'all' || p.cat === cat) && (model === 'all' || p.model === model)).map((p) => p.variant).filter(Boolean) as string[])].sort(), [base, cat, model]);
  const list = useMemo(() => base
    .filter((p) => cat === 'all' || p.cat === cat)
    .filter((p) => model === 'all' || (model === 'none' ? !p.model : p.model === model))
    .filter((p) => variant === 'all' || p.variant === variant)
    .filter((p) => !q.trim() || matchesPart(p, q)), [base, cat, model, variant, q]);
  return { q, setQ, cat, setCat, model, setModel, variant, setVariant, cats, models, variants, list };
}
export type PartFilter = ReturnType<typeof usePartFilter>;

export function PartFilters({ f, sw, placeholder }: { f: PartFilter; sw: boolean; placeholder?: string }) {
  return (
    <div className="pos-filters">
      <div className="pos-search">
        <Icon name="search" size={18} />
        <input className="field pos-q sell-search" value={f.q} onChange={(e) => f.setQ(e.target.value)} placeholder={placeholder || (sw ? 'Tafuta kifaa… (mf. brake pad tvs)' : 'Search a part… (e.g. brake pad tvs)')} />
        {f.q && <button className="tap pos-clear" onClick={() => f.setQ('')} aria-label="clear"><Icon name="x" size={14} /></button>}
      </div>
      {f.cats.length > 1 && (
        <div className="pos-tabs sb">
          <button className="pos-tab tap" aria-pressed={f.cat === 'all'} onClick={() => { f.setCat('all'); f.setModel('all'); f.setVariant('all'); }}>{sw ? 'Zote' : 'All'}</button>
          {f.cats.map((c) => <button key={c} className="pos-tab tap" data-cat={c} aria-pressed={f.cat === c} onClick={() => { f.setCat(c); f.setModel('all'); f.setVariant('all'); }}>{c}</button>)}
        </div>
      )}
      {f.models.length > 0 && (
        <div className="pos-chips sb">
          <button className="pos-chip tap" aria-pressed={f.model === 'all'} onClick={() => { f.setModel('all'); f.setVariant('all'); }}>{sw ? 'Pikipiki zote' : 'All models'}</button>
          {f.models.map((m) => <button key={m} className="pos-chip tap" data-model={m} aria-pressed={f.model === m} onClick={() => { f.setModel(m); f.setVariant('all'); }}>{m === 'BM' ? 'Boxer (BM)' : m}</button>)}
          <button className="pos-chip tap" aria-pressed={f.model === 'none'} onClick={() => { f.setModel('none'); f.setVariant('all'); }}>{sw ? 'Za jumla' : 'Universal'}</button>
          {f.variants.length > 0 && <span className="pos-sep" />}
          {f.variants.map((v) => <button key={v} className="pos-chip tap" data-variant={v} aria-pressed={f.variant === v} onClick={() => f.setVariant(f.variant === v ? 'all' : v)}>{v}</button>)}
        </div>
      )}
    </div>
  );
}

/** One product as a big tappable tile. */
export function PartTile({ p, qty, onTap, fmt, sw, mode = 'sell' }: { p: Product; qty: number; onTap: () => void; fmt: (n: number) => string; sw: boolean; mode?: 'sell' | 'stock' }) {
  const left = leftOf(p);
  const out = mode === 'sell' && left <= 0;
  const low = !out && left <= Number(p.low || 0);
  const sub = [p.model === 'BM' ? 'Boxer' : p.model, p.variant].filter(Boolean).join(' · ') || (sw ? 'Zote' : 'All models');
  return (
    <button className="pos-tile tap sell-row" data-part={[p.name, p.model, p.variant].filter(Boolean).join(' · ')} data-on={qty > 0 || undefined} data-out={out || undefined} disabled={out} onClick={onTap}>
      <span className="pos-tile-top">
        <span className="pos-tile-ic"><Icon name={partIcon(p.cat, p.name)} size={18} /></span>
        <span className={`pos-left${out ? ' out' : low ? ' low' : ''}`}>{out ? (sw ? 'Imeisha' : 'Out') : `${left} ${sw ? 'zipo' : 'left'}`}</span>
      </span>
      <span className="pos-tile-name">{p.name}</span>
      <span className="pos-tile-sub">{sub}</span>
      <span className="pos-tile-price">{Number(p.price) > 0 ? fmt(Number(p.price)) : (sw ? 'Hakuna bei' : 'No price')}</span>
      {qty > 0 && <span className="pos-qty">{qty}</span>}
    </button>
  );
}
