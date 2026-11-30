import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ScreenHeader } from '../../components/ScreenHeader';
import { Sheet } from '../../components/Sheet';
import { Icon } from '../../lib/icons';
import { useSettings } from '../../lib/useSettings';
import { useToast } from '../../state/ToastContext';
import { useParts } from '../../state/PartsContext';
import { leftOf, matchesPart, parsePartsSheet, partLabel, unitProfit, type ImportedPart } from '../../lib/parts';
import { isExcelFile, parseTable } from '../../lib/csv';
import type { Product } from '../../lib/types';

type Edit = { id: string | null; name: string; cat: string; model: string; variant: string; price: string; cost: string; min_price: string; low: string; sku: string };

/** Every part: what is left, prices, low level. The owner edits and imports here. */
export function Catalogue() {
  const nav = useNavigate();
  const { fmt, lang, owner } = useSettings();
  const { flash } = useToast();
  const { parts, saveProduct, importParts } = useParts();
  const sw = lang === 'sw';
  const [q, setQ] = useState('');
  const [model, setModel] = useState('all');
  const [view, setView] = useState<'all' | 'low' | 'out'>('all');
  const [edit, setEdit] = useState<Edit | null>(null);
  const [preview, setPreview] = useState<{ parts: ImportedPart[]; skipped: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const models = useMemo(() => [...new Set(parts.map((p) => p.model).filter(Boolean) as string[])].sort(), [parts]);
  const list = useMemo(() => parts
    .filter((p) => model === 'all' || (model === 'none' ? !p.model : p.model === model))
    .filter((p) => view === 'all' || (view === 'out' ? leftOf(p) <= 0 : leftOf(p) <= Number(p.low)))
    .filter((p) => !q.trim() || matchesPart(p, q)), [parts, model, view, q]);
  const value = parts.reduce((s, p) => ({ cost: s.cost + Math.max(0, leftOf(p)) * Number(p.cost || 0), price: s.price + Math.max(0, leftOf(p)) * Number(p.price || 0) }), { cost: 0, price: 0 });
  const low = parts.filter((p) => leftOf(p) <= Number(p.low)).length;

  function open(p: Product | null) {
    setEdit(p ? { id: p.id, name: p.name, cat: p.cat || 'Spare parts', model: p.model || '', variant: p.variant || '', price: String(p.price || ''), cost: String(p.cost || ''), min_price: p.min_price ? String(p.min_price) : '', low: String(p.low || ''), sku: p.sku || '' }
      : { id: null, name: '', cat: 'Spare parts', model: '', variant: '', price: '', cost: '', min_price: '', low: '2', sku: '' });
  }
  async function save() {
    if (!edit || !edit.name.trim()) return;
    const num = (s: string) => Number(s.replace(/[^0-9.]/g, '')) || 0;
    const err = await saveProduct(edit.id, {
      name: edit.name.trim(), cat: edit.cat.trim() || 'Spare parts', model: edit.model.trim().toUpperCase() || null, variant: edit.variant.trim().toUpperCase() || null,
      price: num(edit.price), cost: num(edit.cost), min_price: edit.min_price ? num(edit.min_price) : null, low: num(edit.low), sku: edit.sku.trim() || null,
    });
    if (err) { flash(err); return; }
    setEdit(null);
    flash(sw ? 'Imehifadhiwa' : 'Saved');
  }

  async function pick(f: File) {
    try {
      let rows: unknown[][];
      if (isExcelFile(f)) {
        const { readSheet } = await import('read-excel-file/browser');
        rows = (await readSheet(f)) as unknown[][];
      } else {
        const t = parseTable(await f.text());
        rows = t.headerCells ? [t.headerCells, ...t.rows] : t.rows;
      }
      const res = parsePartsSheet(rows);
      if (!res.parts.length) { flash(sw ? 'Sijapata vifaa kwenye faili' : 'No parts found in that file'); return; }
      setPreview(res);
    } catch (e) {
      flash(e instanceof Error ? e.message : String(e));
    }
  }
  async function doImport() {
    if (!preview) return;
    setBusy(true);
    const r = await importParts(preview.parts);
    setBusy(false);
    if (r.error) { flash(r.error); return; }
    setPreview(null);
    flash(sw ? `Vifaa ${r.added} vimeongezwa, ${r.updated} vimesasishwa` : `${r.added} parts added, ${r.updated} updated`);
  }

  const chip = (on: boolean) => ({ flexShrink: 0, padding: '7px 12px', borderRadius: 999, fontSize: 12, fontWeight: 800, border: on ? '1px solid var(--brand)' : '1px solid var(--line)', background: on ? 'var(--brand)' : 'var(--card)', color: on ? 'var(--brandInk)' : 'var(--ink2)' }) as const;

  return (
    <div className="screen sb parts-catalogue">
      <ScreenHeader title={sw ? 'Vifaa' : 'Parts'} sub={sw ? `Vifaa ${parts.length} · ${low} vimepungua` : `${parts.length} parts · ${low} running low`}
        right={owner ? <button className="icon-btn tap" onClick={() => open(null)} aria-label="add"><Icon name="plus" /></button> : undefined} />

      {owner && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
          <div className="card" style={{ padding: 12 }}><div style={{ fontSize: 11, color: 'var(--ink3)', fontWeight: 700 }}>{sw ? 'Thamani (bei ya kununua)' : 'Stock value (cost)'}</div><div style={{ fontSize: 16, fontWeight: 800, marginTop: 4 }}>{fmt(value.cost)}</div></div>
          <div className="card" style={{ padding: 12 }}><div style={{ fontSize: 11, color: 'var(--ink3)', fontWeight: 700 }}>{sw ? 'Thamani (bei ya kuuza)' : 'Stock value (price)'}</div><div style={{ fontSize: 16, fontWeight: 800, marginTop: 4 }}>{fmt(value.price)}</div></div>
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
        <button className="btn-ghost tap" style={{ flex: 1, padding: '11px 12px', fontSize: 13 }} onClick={() => nav('/suppliers')}>{sw ? 'Pokea mzigo' : 'Receive stock'}</button>
        {owner && <button className="btn-ghost tap import-btn" style={{ flex: 1, padding: '11px 12px', fontSize: 13 }} onClick={() => file.current?.click()}>{sw ? 'Ingiza (Excel/CSV)' : 'Import (Excel/CSV)'}</button>}
        <input ref={file} type="file" accept=".xlsx,.xlsm,.csv,.txt" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = ''; }} />
      </div>

      <input className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder={sw ? 'Tafuta kifaa…' : 'Search parts…'} style={{ marginBottom: 8 }} />
      <div className="sb" style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 6 }}>
        <button className="tap" style={chip(view === 'all')} onClick={() => setView('all')}>{sw ? 'Vyote' : 'All'}</button>
        <button className="tap" style={chip(view === 'low')} onClick={() => setView('low')}>{sw ? 'Vimepungua' : 'Low'}</button>
        <button className="tap" style={chip(view === 'out')} onClick={() => setView('out')}>{sw ? 'Vimeisha' : 'Out'}</button>
        <span style={{ width: 1, background: 'var(--line)', flexShrink: 0 }} />
        <button className="tap" style={chip(model === 'all')} onClick={() => setModel('all')}>{sw ? 'Modeli zote' : 'All models'}</button>
        {models.map((m) => <button key={m} className="tap" style={chip(model === m)} onClick={() => setModel(m)}>{m === 'BM' ? 'Boxer (BM)' : m}</button>)}
        <button className="tap" style={chip(model === 'none')} onClick={() => setModel('none')}>{sw ? 'Za jumla' : 'Universal'}</button>
      </div>

      <div className="card" style={{ padding: 4, marginTop: 6 }}>
        {list.length === 0 ? <div style={{ padding: 24, textAlign: 'center', color: 'var(--ink3)', fontSize: 13 }}>{sw ? 'Hakuna vifaa hapa.' : 'Nothing here.'}</div>
          : list.map((p, i) => {
            const left = leftOf(p);
            return (
              <button key={p.id} className="tap cat-row" onClick={() => owner && open(p)} style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 10, padding: '11px 10px', textAlign: 'left', background: 'transparent', border: 0, borderTop: i ? '1px solid var(--line)' : 'none' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 800 }}>{p.name}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 700, marginTop: 2 }}>
                    {[p.model === 'BM' ? 'Boxer' : p.model, p.variant, p.cat].filter(Boolean).join(' · ')}
                    {owner && Number(p.cost) > 0 && ` · ${sw ? 'faida' : 'profit'} ${fmt(unitProfit(p))}`}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 13, fontWeight: 800 }}>{Number(p.price) ? fmt(Number(p.price)) : <span style={{ color: 'var(--warn)' }}>{sw ? 'weka bei' : 'set price'}</span>}</div>
                  <div style={{ fontSize: 11.5, fontWeight: 800, color: left <= 0 ? 'var(--bad)' : left <= Number(p.low) ? 'var(--warn)' : 'var(--ink3)' }}>{left} {sw ? 'zipo' : 'left'}</div>
                </div>
              </button>
            );
          })}
      </div>

      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? (sw ? 'Badilisha kifaa' : 'Edit part') : (sw ? 'Kifaa kipya' : 'New part')}>
        {edit && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            <input className="field" placeholder={sw ? 'Jina (mf. Brake pad)' : 'Name (e.g. Brake pad)'} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            <div style={{ display: 'flex', gap: 8 }}>
              <input className="field" placeholder={sw ? 'Modeli (TVS / BM)' : 'Model (TVS / BM)'} value={edit.model} onChange={(e) => setEdit({ ...edit, model: e.target.value })} />
              <input className="field" placeholder={sw ? 'Saizi (125 / 150 / 1L)' : 'Size (125 / 150 / 1L)'} value={edit.variant} onChange={(e) => setEdit({ ...edit, variant: e.target.value })} />
            </div>
            <input className="field" placeholder={sw ? 'Aina (mf. Spare parts, Vilainishi)' : 'Category (e.g. Spare parts, Lubricants)'} value={edit.cat} onChange={(e) => setEdit({ ...edit, cat: e.target.value })} />
            <div style={{ display: 'flex', gap: 8 }}>
              <label style={{ flex: 1, fontSize: 11.5, fontWeight: 700, color: 'var(--ink3)' }}>{sw ? 'Bei ya kununua' : 'Buying price'}<input className="field" inputMode="numeric" value={edit.cost} onChange={(e) => setEdit({ ...edit, cost: e.target.value })} /></label>
              <label style={{ flex: 1, fontSize: 11.5, fontWeight: 700, color: 'var(--ink3)' }}>{sw ? 'Bei ya kuuza' : 'Selling price'}<input className="field" inputMode="numeric" value={edit.price} onChange={(e) => setEdit({ ...edit, price: e.target.value })} /></label>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <label style={{ flex: 1, fontSize: 11.5, fontWeight: 700, color: 'var(--ink3)' }}>{sw ? 'Bei ya chini kabisa' : 'Lowest price allowed'}<input className="field" inputMode="numeric" value={edit.min_price} onChange={(e) => setEdit({ ...edit, min_price: e.target.value })} /></label>
              <label style={{ flex: 1, fontSize: 11.5, fontWeight: 700, color: 'var(--ink3)' }}>{sw ? 'Kiwango cha chini' : 'Low stock level'}<input className="field" inputMode="numeric" value={edit.low} onChange={(e) => setEdit({ ...edit, low: e.target.value })} /></label>
            </div>
            <button className="btn-primary tap" data-disabled={!edit.name.trim()} onClick={() => void save()}>{sw ? 'Hifadhi' : 'Save'}</button>
          </div>
        )}
      </Sheet>

      <Sheet open={!!preview} onClose={() => setPreview(null)} title={sw ? 'Ingiza vifaa' : 'Import parts'}>
        {preview && (() => {
          const cats: Record<string, number> = {};
          for (const p of preview.parts) cats[p.cat] = (cats[p.cat] || 0) + 1;
          const issues = preview.parts.filter((p) => p.issue);
          return (
            <div className="import-preview" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 14, fontWeight: 800 }}>{sw ? `Vifaa ${preview.parts.length} vimepatikana` : `${preview.parts.length} parts found`}</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink2)', fontWeight: 600 }}>{Object.entries(cats).map(([c, n]) => `${c}: ${n}`).join(' · ')}</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink2)', fontWeight: 600 }}>
                {sw ? 'Thamani ya stock: ' : 'Stock value: '}{fmt(preview.parts.reduce((s, p) => s + p.opening * p.cost, 0))} {sw ? '(kununua)' : '(cost)'} · {fmt(preview.parts.reduce((s, p) => s + p.opening * p.price, 0))} {sw ? '(kuuza)' : '(price)'}
              </div>
              {issues.length > 0 && (
                <div style={{ background: 'var(--warnSoft)', borderRadius: 12, padding: '9px 12px', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', maxHeight: 150, overflowY: 'auto' }}>
                  <b style={{ color: 'var(--warn)' }}>{sw ? `Vifaa ${issues.length} vinahitaji bei au stock:` : `${issues.length} need a price or stock:`}</b>
                  {issues.map((p, i) => <div key={i}>{partLabel(p)} — {p.issue === 'no selling price' ? (sw ? 'hakuna bei ya kuuza' : 'no selling price') : p.issue === 'no buying price' ? (sw ? 'hakuna bei ya kununua' : 'no buying price') : (sw ? 'hakuna stock' : 'no stock')}</div>)}
                </div>
              )}
              <div style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 600 }}>{sw ? 'Vifaa vilivyopo tayari vinasasishwa bei; stock yake haibadilishwi.' : 'Parts already here get their prices updated; their stock is not changed.'}</div>
              <button className="btn-primary tap import-go" data-disabled={busy} onClick={() => void doImport()}>{sw ? 'Ingiza' : 'Import'}</button>
            </div>
          );
        })()}
      </Sheet>
    </div>
  );
}
