import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';

/** An order a customer placed on the business's website (bermione.com/<slug>). */
export interface ShopOrder {
  id: string; business_id: string; ref: string;
  customer_name: string; customer_phone: string;
  delivery: 'pickup' | 'delivery'; address: string | null; note: string | null;
  lines: { product_id: string; name: string; model: string | null; variant: string | null; qty: number; price: number }[];
  total: number; status: 'new' | 'confirmed' | 'done' | 'cancelled'; sale_id: string | null;
  created_at: string; updated_at: string;
}

/** Website orders for one business, refreshed every 30 s and whenever the app comes back to the front. */
export function useShopOrders(bizId: string | null | undefined, opts: { countOnly?: boolean } = {}) {
  const [orders, setOrders] = useState<ShopOrder[]>([]);
  const [newCount, setNewCount] = useState(0);
  const [ready, setReady] = useState(false);
  const [missing, setMissing] = useState(false);

  const load = useCallback(async () => {
    if (!bizId) return;
    if (opts.countOnly) {
      const { count, error } = await supabase.from('shop_orders').select('id', { count: 'exact', head: true }).eq('business_id', bizId).eq('status', 'new');
      if (!error) setNewCount(count || 0);
      setMissing(!!error); setReady(true);
      return;
    }
    const { data, error } = await supabase.from('shop_orders').select('*').eq('business_id', bizId).order('created_at', { ascending: false }).limit(200);
    setMissing(!!error);
    const list = (data as ShopOrder[] | null) || [];
    setOrders(list);
    setNewCount(list.filter((o) => o.status === 'new').length);
    setReady(true);
  }, [bizId, opts.countOnly]);

  useEffect(() => {
    void load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 30000);
    const onVis = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, [load]);

  const setStatus = useCallback(async (id: string, status: ShopOrder['status'], saleId?: string | null) => {
    const patch: Record<string, unknown> = { status, updated_at: new Date().toISOString() };
    if (saleId !== undefined) patch.sale_id = saleId;
    setOrders((os) => os.map((o) => (o.id === id ? { ...o, ...patch } as ShopOrder : o)));
    const { error } = await supabase.from('shop_orders').update(patch).eq('id', id);
    if (error) { void load(); return error.message; }
    setNewCount((n) => (status === 'new' ? n : Math.max(0, n - (orders.find((o) => o.id === id)?.status === 'new' ? 1 : 0))));
    return null;
  }, [load, orders]);

  return { orders, newCount, ready, missing, reload: load, setStatus };
}
