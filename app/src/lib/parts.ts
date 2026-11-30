/*
  Spare parts shop: types and the arithmetic every parts screen shares.

  Stock for a part is opening + added (+ incoming while a day waits for
  approval) − sold at the counter since the last verified close. The daily
  close checks a count against exactly that.
*/
import type { Product } from './types';

export type PayMethod = 'cash' | 'mobile' | 'bank' | 'credit';

export interface SaleLine { product_id: string; name: string; model?: string | null; variant?: string | null; qty: number; price: number; cost: number }
export interface PartsSale {
  id: string; business_id: string; sold_at: string; session_id: string | null; staff_name: string | null;
  payment: PayMethod; customer_id: string | null; customer_name: string | null; total: number; profit: number;
  lines: SaleLine[]; receipt_token: string; voided_at: string | null; void_reason: string | null;
}
export interface PartsCustomer { id: string; business_id: string; name: string; phone: string | null; garage: string | null; credit_limit: number; created_at: string }
export interface PartsPayment { id: string; business_id: string; customer_id: string; amount: number; account: 'cash' | 'mobile' | 'bank'; by_name: string | null; paid_at: string }
export interface PartsSupplier { id: string; business_id: string; name: string; phone: string | null; created_at: string }
export interface PartsDelivery { id: string; business_id: string; supplier_id: string | null; lines: { product_id: string; name: string; model?: string | null; qty: number; cost: number }[]; total: number; paid: number; by_name: string | null; received_at: string }
export interface SupplierPayment { id: string; business_id: string; supplier_id: string; amount: number; account: 'cash' | 'mobile' | 'bank'; by_name: string | null; paid_at: string }

const n = (v: unknown) => Number(v || 0);

/** What is on the shelf right now. */
export function leftOf(p: Product): number {
  return Math.round((n(p.opening) + n(p.added) + n(p.incoming) - n(p.counter_sold)) * 100) / 100;
}

/** The label staff read: "Brake pad · TVS · 125". */
export function partLabel(p: Pick<Product, 'name' | 'model' | 'variant'>): string {
  return [p.name, p.model, p.variant].filter(Boolean).join(' · ');
}

/** Profit per piece: the client's own two prices, selling − buying. */
export const unitProfit = (p: Pick<Product, 'price' | 'cost'>) => n(p.price) - n(p.cost);

/** Search that forgives order and case: "pad tvs" finds "BRAKE PAD · TVS". */
export function matchesPart(p: Product, q: string): boolean {
  const hay = `${p.name} ${p.model || ''} ${p.variant || ''} ${p.sku || ''} ${p.cat || ''}`.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

export const MODELS_KNOWN: Record<string, string> = { TVS: 'TVS', BM: 'Boxer (BM)', BOXER: 'Boxer (BM)' };

/* ------------------------------------------------------------- import
   The Wakwetu sheet: Aina ya Kifaa | Type | Idadi Iliyoingia | Idadi Iliyotoka |
   Iliyobakia | Bei ya Manunuzi | Bei ya Mauzo | (Faida …). A row with a name and
   nothing else (e.g. "VILAINISHI (LUBRICANTS)") starts a new category. */
export interface ImportedPart { name: string; cat: string; model: string | null; variant: string | null; opening: number; cost: number; price: number; low: number; issue?: string }

const SIZE = /^\d+(\.\d+)?\s*(l|ltr|litre|liter|ml|kg|g)$/i;

export function parsePartsSheet(rows: unknown[][]): { parts: ImportedPart[]; skipped: number } {
  const text = (v: unknown) => (v === null || v === undefined ? '' : String(v)).trim();
  const num = (v: unknown) => { const x = Number(String(v ?? '').replace(/[, ]/g, '')); return Number.isFinite(x) ? x : 0; };
  const head = rows.findIndex((r) => r.some((c) => /aina ya kifaa|item|name|bidhaa/i.test(text(c))));
  const H = (rows[head] || []).map((c) => text(c).toLowerCase());
  const col = (re: RegExp, fallback: number) => { const i = H.findIndex((h) => re.test(h)); return i >= 0 ? i : fallback; };
  const cName = col(/aina|item|name|bidhaa/, 0), cType = col(/^type|aina ya pikipiki|model/, 1);
  const cIn = col(/iliyoingia|in\b|received/, 2), cOut = col(/iliyotoka|out\b|sold/, 3), cLeft = col(/iliyobakia|left|remain|stock/, 4);
  const cBuy = col(/manunuzi|buy|cost/, 5), cSell = col(/mauzo|sell|price/, 6);
  let cat = 'Spare parts';
  const parts: ImportedPart[] = [];
  let skipped = 0;
  for (const r of rows.slice(head + 1)) {
    const name = text(r[cName]).replace(/\s+/g, ' ');
    if (!name) continue;
    const others = [cType, cIn, cOut, cLeft, cBuy, cSell].map((i) => text(r[i])).filter((v) => v && !v.startsWith('='));
    if (!others.length) { cat = name.replace(/\s*\(.*\)\s*$/, '') ? titleCat(name) : cat; continue; }
    const type = text(r[cType]).toUpperCase();
    let model: string | null = null, variant: string | null = null;
    if (SIZE.test(type)) variant = type.replace(/\s+/g, '').toUpperCase();
    else if (type) model = type === 'BOXER' ? 'BM' : type;
    const size = name.match(/\b(100|110|125|150|200)\b/);
    let base = name;
    if (size && !variant) { variant = size[1]; base = name.replace(size[0], '').replace(/\s+/g, ' ').trim(); }
    const inQ = num(r[cIn]), outQ = num(r[cOut]);
    const leftCell = text(r[cLeft]);
    // A formula cell (=C2-D2) or a blank: work it out from in − out.
    const opening = leftCell && !leftCell.startsWith('=') ? num(leftCell) : Math.max(0, inQ - outQ);
    const cost = num(r[cBuy]), price = num(r[cSell]);
    const issue = !price ? 'no selling price' : !cost ? 'no buying price' : !opening ? 'no stock' : undefined;
    if (!price && !cost && !opening && !inQ) skipped++;
    parts.push({ name: tidy(base), cat, model, variant, opening, cost, price, low: Math.max(1, Math.round((inQ || opening) * 0.2)), issue });
  }
  return { parts, skipped };
}

function tidy(s: string) { return s.replace(/\s+/g, ' ').trim().replace(/\b(\w)(\w*)/g, (_, a: string, b: string) => a.toUpperCase() + b.toLowerCase()); }
function titleCat(s: string) {
  const inner = s.match(/\(([^)]+)\)/)?.[1];
  return tidy(inner ? `${inner}` : s);
}

/** Stock recorded as arriving (raises stock) or as bought / sent by the owner (for comparison). */
export interface StockIn {
  id: string; business_id: string; kind: 'arrived' | 'sent'; by_name: string | null; by_role: 'owner' | 'staff';
  supplier_id: string | null; note: string | null; session_id: string | null; created_at: string;
  lines: { product_id: string; name: string; model?: string | null; variant?: string | null; qty: number }[];
}

/** One part's line in a weekly close, kept for good when the week is closed. */
export interface WeekRow {
  id: string; name: string; cat: string | null; model: string | null; variant: string | null; price: number; cost: number;
  opening: number; added: number; sold: number; expected: number; counted: number | null; diff: number | null;
  arrived_staff: number; arrived_owner: number; sent: number;
}
export interface WeekTotals {
  from: string | null; to: string; parts_counted: number; added_qty: number; added_value: number; sold_qty: number;
  missing_qty: number; missing_value: number; over_qty: number; stock_qty: number; stock_cost: number; stock_price: number; sent_vs_arrived: number;
}

/** Per part this week: what the owner sent vs what arrived. Only parts where either happened. */
export function stockInCompare(entries: StockIn[]) {
  const m = new Map<string, { id: string; label: string; sent: number; arrivedStaff: number; arrivedOwner: number }>();
  for (const e of entries) for (const l of e.lines) {
    const r = m.get(l.product_id) || { id: l.product_id, label: partLabel(l), sent: 0, arrivedStaff: 0, arrivedOwner: 0 };
    const q = Number(l.qty) || 0;
    if (e.kind === 'sent') r.sent += q; else if (e.by_role === 'owner') r.arrivedOwner += q; else r.arrivedStaff += q;
    m.set(l.product_id, r);
  }
  return [...m.values()].map((r) => ({ ...r, arrived: r.arrivedStaff + r.arrivedOwner, gap: r.arrivedStaff + r.arrivedOwner - r.sent }));
}

/** A picture for a product tile, from its category and name. */
export function partIcon(cat: string | null | undefined, name: string, fallback = 'tool'): string {
  const h = `${cat || ''} ${name}`.toLowerCase();
  if (/oil|lubric|grease|mafuta/.test(h)) return 'droplet';
  if (/beer|bia|lager|cider/.test(h)) return 'bottle';
  if (/wine|whisk|vodka|gin|spirit|konyagi|rum|brandy/.test(h)) return 'glass';
  if (/soda|water|maji|juice|soft|energy|coffee|tea/.test(h)) return 'cup';
  if (/food|chakula|chips|nyama|kuku|grill|snack/.test(h)) return 'fork';
  if (/tyre|tire|tube|wheel|rim|bearing/.test(h)) return 'refresh';
  if (/light|bulb|balb|taa|battery|betri|betry|electr|wire|cdi|coil|starter|switch/.test(h)) return 'spark';
  if (/brake|break|clutch|cable|chain|kit|sprocket/.test(h)) return 'link';
  if (/bolt|nut|screw|washer/.test(h)) return 'grip';
  return fallback;
}
