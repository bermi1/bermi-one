import { useNavigate } from 'react-router-dom';
import { Icon } from '../lib/icons';
import { useSettings } from '../lib/useSettings';
import { useShopOrders } from '../lib/shopOrders';

/** "2 new website orders" — shown on the home screen while customers' orders wait. */
export function NewOrdersBanner({ businessId }: { businessId: string }) {
  const nav = useNavigate();
  const { lang } = useSettings();
  const { newCount } = useShopOrders(businessId, { countOnly: true });
  if (!newCount) return null;
  const sw = lang === 'sw';
  return (
    <button className="tap card new-orders-banner" onClick={() => nav('/orders')} style={{ width: '100%', marginTop: 12, padding: '12px 14px', border: 0, textAlign: 'left', display: 'flex', alignItems: 'center', gap: 10, background: 'var(--brandSoft)', color: 'var(--brand)' }}>
      <span style={{ width: 32, height: 32, borderRadius: 10, background: 'var(--brand)', color: '#fff', display: 'grid', placeItems: 'center', flexShrink: 0 }}><Icon name="cart" size={15} /></span>
      <span style={{ flex: 1, fontSize: 13.5, fontWeight: 600 }}>
        {sw ? `Oda ${newCount} mpya kutoka tovuti — gusa kuona` : `${newCount} new website order${newCount > 1 ? 's' : ''} — tap to see`}
      </span>
      <Icon name="right" size={15} />
    </button>
  );
}
