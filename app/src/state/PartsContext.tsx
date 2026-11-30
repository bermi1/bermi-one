/*
  The spare parts shop's data: catalogue, counter sales since the last
  verified close, credit customers, suppliers, and the open day.

  Stock-changing actions go through server functions (parts_sell,
  parts_receive, parts_submit, parts_verify) so two phones selling the last
  piece at the same time cannot both get it.
*/
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import { useData } from './DataContext';
import { todayIso } from '../lib/calc';
import { logAction } from '../ontology/actions';
import type { ClosingItem, ClosingItemKind, Product, StockSession } from '../lib/types';
import type { ImportedPart, PartsCustomer, PartsDelivery, PartsPayment, PartsSale, PartsSupplier, PayMethod, SupplierPayment } from '../lib/parts';

type Acct = 'cash' | 'mobile' | 'bank';
export interface CartLine { product_id: string; qty: number; price: number }
export interface DayMoney { in: Record<Acct, number>; out: Record<Acct, number> }

interface PartsCtx {
  isParts: boolean;
  loaded: boolean;
  parts: Product[];
  /** Counter sales not yet in a submitted day. */
  openSales: PartsSale[];
  creditSales: PartsSale[];
  customers: PartsCustomer[];
  payments: PartsPayment[];
  suppliers: PartsSupplier[];
  deliveries: PartsDelivery[];
  supplierPayments: SupplierPayment[];
  /** The day being counted / waiting for approval (earliest not verified). */
  day: StockSession | null;
  /** When the last verified day was approved: money moves after it belong to the open day. */
  lastCloseAt: string | null;
  /** Customer payments in and supplier payments out since the last close, per account. */
  dayMoney: DayMoney;
  reload: () => Promise<void>;
  sell: (lines: CartLine[], payment: PayMethod, customerId?: string | null) => Promise<{ error?: string; sale?: { id: string; receipt_token: string; total: number } }>;
  voidSale: (id: string, reason: string) => Promise<string | null>;
  importParts: (rows: ImportedPart[]) => Promise<{ added: number; updated: number; error?: string }>;
  saveProduct: (id: string | null, patch: Partial<Product>) => Promise<string | null>;
  saveCustomer: (c: Partial<PartsCustomer> & { name: string }) => Promise<string | null>;
  recordPayment: (customerId: string, amount: number, account: Acct) => Promise<string | null>;
  saveSupplier: (s: Partial<PartsSupplier> & { name: string }) => Promise<string | null>;
  receive: (supplierId: string | null, lines: { product_id: string; qty: number; cost: number }[], paid: number, paidFrom: Acct) => Promise<string | null>;
  paySupplier: (supplierId: string, amount: number, account: Acct) => Promise<string | null>;
  ensureDay: () => Promise<StockSession | null>;
  setCount: (productId: string, qty: number | null) => Promise<void>;
  setDayMoney: (field: 'cash' | 'mobile' | 'bank_in', value: number) => Promise<void>;
  addDayItem: (kind: ClosingItemKind, amount: number, note: string) => Promise<void>;
  removeDayItem: (id: string) => Promise<void>;
  submitDay: () => Promise<string | null>;
  verifyDay: () => Promise<string | null>;
  returnDay: (comment: string) => Promise<void>;
}

const Ctx = createContext<PartsCtx | null>(null);
const ZERO: Record<Acct, number> = { cash: 0, mobile: 0, bank: 0 };

export function PartsProvider({ children }: { children: ReactNode }) {
  const { activeBusiness, role, activeStaff, profile, addLedgerLines, refreshPending, refreshMoney } = useData();
  const isParts = activeBusiness?.type === 'parts';
  const bizId = isParts ? activeBusiness!.id : null;
  const actor = role === 'staff' && activeStaff ? activeStaff.name : (profile?.full_name || 'Owner');

  const [loaded, setLoaded] = useState(false);
  const [parts, setParts] = useState<Product[]>([]);
  const [openSales, setOpenSales] = useState<PartsSale[]>([]);
  const [creditSales, setCreditSales] = useState<PartsSale[]>([]);
  const [customers, setCustomers] = useState<PartsCustomer[]>([]);
  const [payments, setPayments] = useState<PartsPayment[]>([]);
  const [suppliers, setSuppliers] = useState<PartsSupplier[]>([]);
  const [deliveries, setDeliveries] = useState<PartsDelivery[]>([]);
  const [supplierPayments, setSupplierPayments] = useState<SupplierPayment[]>([]);
  const [day, setDay] = useState<StockSession | null>(null);
  const [lastCloseAt, setLastCloseAt] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!bizId) return;
    const [pr, os, cs, cu, pa, su, de, sp, dy, lv] = await Promise.all([
      supabase.from('products').select('*').eq('business_id', bizId).order('cat').order('name'),
      supabase.from('parts_sales').select('*').eq('business_id', bizId).is('session_id', null).is('voided_at', null).order('sold_at', { ascending: false }).limit(1000),
      supabase.from('parts_sales').select('*').eq('business_id', bizId).eq('payment', 'credit').is('voided_at', null).order('sold_at', { ascending: false }).limit(2000),
      supabase.from('parts_customers').select('*').eq('business_id', bizId).order('name').limit(1000),
      supabase.from('parts_payments').select('*').eq('business_id', bizId).order('paid_at', { ascending: false }).limit(2000),
      supabase.from('parts_suppliers').select('*').eq('business_id', bizId).order('name').limit(500),
      supabase.from('parts_deliveries').select('*').eq('business_id', bizId).order('received_at', { ascending: false }).limit(500),
      supabase.from('parts_supplier_payments').select('*').eq('business_id', bizId).order('paid_at', { ascending: false }).limit(1000),
      supabase.from('stock_sessions').select('*').eq('business_id', bizId).neq('status', 'verified').order('session_date', { ascending: true }).limit(1),
      supabase.from('stock_sessions').select('approved_at').eq('business_id', bizId).eq('status', 'verified').order('approved_at', { ascending: false }).limit(1),
    ]);
    setParts((pr.data || []) as Product[]);
    setOpenSales((os.data || []) as PartsSale[]);
    setCreditSales((cs.data || []) as PartsSale[]);
    setCustomers((cu.data || []) as PartsCustomer[]);
    setPayments((pa.data || []) as PartsPayment[]);
    setSuppliers((su.data || []) as PartsSupplier[]);
    setDeliveries((de.data || []) as PartsDelivery[]);
    setSupplierPayments((sp.data || []) as SupplierPayment[]);
    setDay(((dy.data || []) as StockSession[])[0] || null);
    setLastCloseAt(((lv.data || []) as { approved_at: string | null }[])[0]?.approved_at || null);
    setLoaded(true);
  }, [bizId]);

  useEffect(() => {
    setLoaded(false);
    setParts([]); setOpenSales([]); setCreditSales([]); setCustomers([]); setPayments([]); setSuppliers([]); setDeliveries([]); setSupplierPayments([]); setDay(null);
    if (bizId) void reload();
  }, [bizId, reload]);

  const dayMoney = useMemo<DayMoney>(() => {
    const after = (iso: string) => !lastCloseAt || iso > lastCloseAt;
    const inn = { ...ZERO }, out = { ...ZERO };
    for (const p of payments) if (after(p.paid_at)) inn[p.account] += Number(p.amount);
    for (const p of supplierPayments) if (after(p.paid_at)) out[p.account] += Number(p.amount);
    return { in: inn, out };
  }, [payments, supplierPayments, lastCloseAt]);

  const errText = (m: string) => m.replace(/^.*?(NOT_ENOUGH|BELOW_MIN|CUSTOMER_NEEDED|NOT_ALLOWED|OWNER_ONLY|DAY_SUBMITTED|ALREADY_VOIDED|EMPTY|BAD_QTY)/, '$1');

  const sell = useCallback<PartsCtx['sell']>(async (lines, payment, customerId) => {
    if (!bizId) return { error: 'No business' };
    const { data, error } = await supabase.rpc('parts_sell', { p_biz: bizId, p_lines: lines, p_payment: payment, p_customer: customerId || null, p_staff: actor });
    if (error) return { error: errText(error.message) };
    await reload();
    return { sale: data as { id: string; receipt_token: string; total: number } };
  }, [bizId, actor, reload]);

  const voidSale = useCallback<PartsCtx['voidSale']>(async (id, reason) => {
    const { error } = await supabase.rpc('parts_void', { p_sale: id, p_reason: reason });
    if (error) return errText(error.message);
    await reload();
    return null;
  }, [reload]);

  const importParts = useCallback<PartsCtx['importParts']>(async (rows) => {
    if (!bizId) return { added: 0, updated: 0, error: 'No business' };
    const key = (n: string, m?: string | null, v?: string | null) => `${n.toLowerCase()}|${(m || '').toLowerCase()}|${(v || '').toLowerCase()}`;
    const existing = new Map(parts.map((p) => [key(p.name, p.model, p.variant), p]));
    const fresh: Record<string, unknown>[] = [];
    let updated = 0;
    for (const r of rows) {
      const hit = existing.get(key(r.name, r.model, r.variant));
      const row = { name: r.name, cat: r.cat, model: r.model, variant: r.variant, cost: r.cost, price: r.price, profit: r.price - r.cost, low: r.low };
      if (hit) { await supabase.from('products').update(row).eq('id', hit.id); updated++; }
      else fresh.push({ ...row, business_id: bizId, unit: 'pc', icon: 'tool', opening: r.opening, added: 0, incoming: 0, sort_order: parts.length + fresh.length + 1 });
    }
    if (fresh.length) {
      const { error } = await supabase.from('products').insert(fresh);
      if (error) return { added: 0, updated, error: error.message };
    }
    void logAction({ businessId: bizId, actionType: 'stock.bulkImport', summary: `Imported ${fresh.length} parts, updated ${updated}`, payload: { added: fresh.length, updated }, actorName: actor });
    await reload();
    return { added: fresh.length, updated };
  }, [bizId, parts, actor, reload]);

  const saveProduct = useCallback<PartsCtx['saveProduct']>(async (id, patch) => {
    if (!bizId) return 'No business';
    const row: Record<string, unknown> = { ...patch };
    if (patch.price !== undefined || patch.cost !== undefined) {
      const cur = parts.find((p) => p.id === id);
      row.profit = Number(patch.price ?? cur?.price ?? 0) - Number(patch.cost ?? cur?.cost ?? 0);
    }
    const { error } = id
      ? await supabase.from('products').update(row).eq('id', id)
      : await supabase.from('products').insert({ business_id: bizId, unit: 'pc', icon: 'tool', cat: 'Spare parts', opening: 0, added: 0, incoming: 0, low: 1, sort_order: parts.length + 1, ...row });
    if (error) return error.message;
    await reload();
    return null;
  }, [bizId, parts, reload]);

  const saveCustomer = useCallback<PartsCtx['saveCustomer']>(async (c) => {
    if (!bizId) return 'No business';
    const row = { name: c.name.trim(), phone: c.phone?.trim() || null, garage: c.garage?.trim() || null, credit_limit: Math.max(0, Number(c.credit_limit) || 0) };
    const { error } = c.id ? await supabase.from('parts_customers').update(row).eq('id', c.id) : await supabase.from('parts_customers').insert({ ...row, business_id: bizId });
    if (error) return error.message;
    await reload();
    return null;
  }, [bizId, reload]);

  const recordPayment = useCallback<PartsCtx['recordPayment']>(async (customerId, amount, account) => {
    if (!bizId || !(amount > 0)) return 'BAD_AMOUNT';
    const cust = customers.find((c) => c.id === customerId);
    const { error } = await supabase.from('parts_payments').insert({ business_id: bizId, customer_id: customerId, amount, account, by_name: actor });
    if (error) return error.message;
    await addLedgerLines([{ kind: 'credit_paid', label: `Customer paid — ${cust?.name || 'customer'}`, amount, account, party: cust?.name || null }]);
    await reload();
    return null;
  }, [bizId, customers, actor, addLedgerLines, reload]);

  const saveSupplier = useCallback<PartsCtx['saveSupplier']>(async (s) => {
    if (!bizId) return 'No business';
    const row = { name: s.name.trim(), phone: s.phone?.trim() || null };
    const { error } = s.id ? await supabase.from('parts_suppliers').update(row).eq('id', s.id) : await supabase.from('parts_suppliers').insert({ ...row, business_id: bizId });
    if (error) return error.message;
    await reload();
    return null;
  }, [bizId, reload]);

  const paySupplier = useCallback<PartsCtx['paySupplier']>(async (supplierId, amount, account) => {
    if (!bizId || !(amount > 0)) return 'BAD_AMOUNT';
    const sup = suppliers.find((s) => s.id === supplierId);
    const { error } = await supabase.from('parts_supplier_payments').insert({ business_id: bizId, supplier_id: supplierId, amount, account, by_name: actor });
    if (error) return error.message;
    await addLedgerLines([{ kind: 'purchase', label: `Paid supplier — ${sup?.name || 'supplier'}`, amount: -amount, account, party: sup?.name || null }]);
    await reload();
    return null;
  }, [bizId, suppliers, actor, addLedgerLines, reload]);

  const receive = useCallback<PartsCtx['receive']>(async (supplierId, lines, paid, paidFrom) => {
    if (!bizId) return 'No business';
    const { error } = await supabase.rpc('parts_receive', { p_biz: bizId, p_supplier: supplierId, p_lines: lines, p_paid: 0, p_by: actor });
    if (error) return errText(error.message);
    if (paid > 0 && supplierId) return paySupplier(supplierId, paid, paidFrom);
    if (paid > 0) await addLedgerLines([{ kind: 'purchase', label: 'Stock bought', amount: -paid, account: paidFrom }]);
    await reload();
    return null;
  }, [bizId, actor, paySupplier, addLedgerLines, reload]);

  /* ---------------------------------------------------------- the day */
  const ensureDay = useCallback<PartsCtx['ensureDay']>(async () => {
    if (!bizId) return null;
    if (day) return day;
    const { data } = await supabase.from('stock_sessions')
      .insert({ business_id: bizId, session_date: todayIso(), status: 'open', counts: {}, closing_items: [], lines: [], amount_to_bank: 0, cash: 0, mobile: 0, bank_in: 0 })
      .select().single();
    const s = (data || null) as StockSession | null;
    setDay(s);
    return s;
  }, [bizId, day]);

  const patchDay = useCallback(async (patch: Partial<StockSession>) => {
    const s = await ensureDay();
    if (!s) return;
    setDay((d) => (d && d.id === s.id ? { ...d, ...patch } : { ...s, ...patch }));
    await supabase.from('stock_sessions').update(patch).eq('id', s.id);
  }, [ensureDay]);

  const setCount = useCallback<PartsCtx['setCount']>(async (productId, qty) => {
    const s = await ensureDay();
    if (!s) return;
    const counts = { ...(s.counts || {}), ...(day?.id === s.id ? day.counts : {}) } as Record<string, number>;
    if (qty === null) delete counts[productId]; else counts[productId] = qty;
    await patchDay({ counts });
  }, [ensureDay, patchDay, day]);

  const setDayMoney = useCallback<PartsCtx['setDayMoney']>(async (field, value) => {
    await patchDay({ [field]: Math.max(0, value) } as Partial<StockSession>);
  }, [patchDay]);

  const addDayItem = useCallback<PartsCtx['addDayItem']>(async (kind, amount, note) => {
    const s = await ensureDay();
    if (!s) return;
    const items: ClosingItem[] = [...((day?.id === s.id ? day.closing_items : s.closing_items) || []), { id: crypto.randomUUID(), kind, amount, note } as ClosingItem];
    await patchDay({ closing_items: items });
  }, [ensureDay, patchDay, day]);

  const removeDayItem = useCallback<PartsCtx['removeDayItem']>(async (id) => {
    if (!day) return;
    await patchDay({ closing_items: (day.closing_items || []).filter((i) => i.id !== id) });
  }, [day, patchDay]);

  const submitDay = useCallback<PartsCtx['submitDay']>(async () => {
    const s = await ensureDay();
    if (!s) return 'No day';
    const { error } = await supabase.rpc('parts_submit', { p_session: s.id, p_by: actor });
    if (error) return errText(error.message);
    if (bizId) void logAction({ businessId: bizId, actionType: 'session.submit', objectId: s.id, summary: 'Submitted the day (cash-up and stock check) for approval', payload: {}, actorName: actor });
    await reload();
    await refreshPending();
    return null;
  }, [ensureDay, actor, bizId, reload, refreshPending]);

  const verifyDay = useCallback<PartsCtx['verifyDay']>(async () => {
    if (!day || day.status !== 'submitted' || !bizId) return 'NOT_SUBMITTED';
    const { error } = await supabase.rpc('parts_verify', { p_session: day.id, p_by: actor });
    if (error) return errText(error.message);
    /*
      Into the cash book, dated on the day. Payments in and out recorded during
      the day are already in it, so only the rest of the money counted is the
      day's sales; expenses and staff debt go through as in the bar closing.
    */
    const label = new Date(`${day.session_date}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    const at = `${day.session_date}T12:00:00+03:00`;
    const lines: Parameters<typeof addLedgerLines>[0] = [];
    const counted: Record<Acct, number> = { cash: Number(day.cash || 0), mobile: Number(day.mobile || 0), bank: Number(day.bank_in || 0) };
    for (const a of ['cash', 'mobile', 'bank'] as Acct[]) {
      const net = counted[a] - dayMoney.in[a] + dayMoney.out[a];
      if (net !== 0) lines.push({ kind: 'sale', label: `Counter sales ${label} — ${a}`, amount: net, account: a });
    }
    const items = (day.closing_items || []).filter((i) => i.amount > 0);
    const covered = items.reduce((t, i) => t + Number(i.amount), 0);
    if (covered > 0) lines.push({ kind: 'sale', label: `Closing ${label} — sales paid out or owed`, amount: covered, account: 'cash' });
    for (const i of items) lines.push({ kind: i.kind, label: `${i.note || i.kind} (closing ${label})`, amount: -Number(i.amount), account: 'cash', party: i.kind === 'debt' ? (i.note || null) : null });
    if (lines.length) await addLedgerLines(lines, day.id, at);
    void logAction({ businessId: bizId, actionType: 'session.approve', objectId: day.id, summary: `Approved ${day.session_date} (counter sales and stock check)`, payload: {}, actorName: actor });
    await reload();
    await refreshPending();
    await refreshMoney();
    return null;
  }, [day, bizId, actor, dayMoney, addLedgerLines, reload, refreshPending, refreshMoney]);

  const returnDay = useCallback<PartsCtx['returnDay']>(async (comment) => {
    if (!day) return;
    await supabase.from('stock_sessions').update({ status: 'rejected', owner_comments: comment.trim() || null }).eq('id', day.id);
    await reload();
    await refreshPending();
  }, [day, reload, refreshPending]);

  const value: PartsCtx = {
    isParts, loaded, parts, openSales, creditSales, customers, payments, suppliers, deliveries, supplierPayments, day, lastCloseAt, dayMoney,
    reload, sell, voidSale, importParts, saveProduct, saveCustomer, recordPayment, saveSupplier, receive, paySupplier,
    ensureDay, setCount, setDayMoney, addDayItem, removeDayItem, submitDay, verifyDay, returnDay,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useParts() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useParts outside PartsProvider');
  return c;
}
