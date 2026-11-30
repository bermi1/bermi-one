import { NavLink } from 'react-router-dom';
import { Icon } from '../lib/icons';
import { useSettings } from '../lib/useSettings';
import { useData } from '../state/DataContext';
import { chunkForPath, preload } from '../lib/routeChunks';

export function BottomNav() {
  const { owner, L, lang } = useSettings();
  const { activeBusiness, pendingReviews } = useData();
  // Closings waiting for the owner, shown on the Home tab so they are never missed.
  const waitingCount = pendingReviews.length;
  const sw = lang === 'sw';
  const salon = activeBusiness?.type === 'barber';
  const partsShop = activeBusiness?.type === 'parts';

  const items = partsShop
    ? [
        { to: '/home', icon: 'home', label: sw ? 'Leo' : 'Today' },
        { to: '/sell', icon: 'cash', label: sw ? 'Uza' : 'Sell' },
        { to: '/parts', icon: 'box', label: sw ? 'Vifaa' : 'Parts' },
        ...(owner
          ? [{ to: '/reports', icon: 'chart', label: L.reports }, { to: '/manage', icon: 'grid', label: L.manage }]
          : [{ to: '/close', icon: 'check', label: L.closeDay }, { to: '/customers', icon: 'users', label: sw ? 'Mikopo' : 'Credit' }]),
      ]
    : salon
    ? [
        { to: '/home', icon: 'home', label: sw ? 'Leo' : 'Today' },
        ...(activeBusiness?.settings?.bookings_enabled ? [{ to: '/bookings', icon: 'calendar', label: sw ? 'Miadi' : 'Bookings' }] : []),
        { to: '/clients', icon: 'users', label: sw ? 'Wateja' : 'Clients' },
        { to: '/money', icon: owner ? 'wallet' : 'receipt', label: owner ? L.money : L.myEntries },
        ...(owner && !activeBusiness?.settings?.bookings_enabled ? [{ to: '/reports', icon: 'chart', label: L.reports }] : []),
        ...(owner ? [{ to: '/manage', icon: 'grid', label: L.manage }] : []),
      ]
    : owner
    ? [
        { to: '/home', icon: 'home', label: L.home },
        { to: '/stock', icon: 'box', label: L.stock },
        { to: '/money', icon: 'wallet', label: L.money },
        { to: '/reports', icon: 'chart', label: L.reports },
        { to: '/manage', icon: 'grid', label: L.manage },
      ]
    : [
        { to: '/home', icon: 'home', label: L.home },
        { to: '/stock', icon: 'box', label: L.stock },
        { to: '/close', icon: 'check', label: L.closeDay },
        { to: '/money', icon: 'receipt', label: L.myEntries },
      ];

  return (
    <nav className="bottom-nav">
      <div className="bottom-nav-inner">
        {items.map((it) => (
          <NavLink
            key={it.to}
            to={it.to}
            onPointerDown={() => { const c = chunkForPath(it.to, salon); if (c) preload(c); }}
            className="nav-item"
            style={({ isActive }) => ({
              position: 'relative',
              background: isActive ? 'var(--brandSoft)' : 'transparent',
              color: isActive ? 'var(--brand)' : 'var(--ink3)',
            })}
          >
            <Icon name={it.icon} size={19} />
            <span>{it.label}</span>
            {owner && it.to === '/home' && waitingCount > 0 && (
              <span className="nav-badge" aria-label={`${waitingCount} waiting`} style={{ position: 'absolute', top: 4, right: '50%', marginRight: -18, minWidth: 16, height: 16, padding: '0 4px', borderRadius: 8, background: 'var(--bad)', color: '#fff', fontSize: 10, fontWeight: 800, lineHeight: '16px', textAlign: 'center' }}>{waitingCount}</span>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
