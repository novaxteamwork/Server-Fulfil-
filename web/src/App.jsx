import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import { useToasts } from './ui.jsx';
import OrdersPage from './OrdersPage.jsx';
import Order2027Page from './Order2027Page.jsx';
import InboxPage from './InboxPage.jsx';
import AccountsPage from './AccountsPage.jsx';
import SettingsPage from './SettingsPage.jsx';

const PAGES = [
  { path: '/orders', name: 'Orders', vi: 'Đơn hàng' },
  { path: '/orders-2027', name: 'Order 2027', vi: 'Order 2027 → SAN PM' },
  { path: '/inbox', name: 'Label Inbox', vi: 'Hộp nhãn' },
  { path: '/accounts', name: 'Accounts', vi: 'Tài khoản' },
  { path: '/settings', name: 'Settings', vi: 'Cài đặt' },
];

export default function App() {
  const [path, setPath] = useState(() => (PAGES.some(p => p.path === location.pathname) ? location.pathname : '/orders'));
  const [state, setState] = useState(null);
  const [notify, toasts] = useToasts();
  const refreshState = useCallback(() => api.get('/api/state').then(setState).catch(e => notify(e.message, 'error')), []); // eslint-disable-line
  useEffect(() => { refreshState(); const t = setInterval(refreshState, 30000); return () => clearInterval(t); }, [refreshState]);
  useEffect(() => { const p = () => setPath(PAGES.some(x => x.path === location.pathname) ? location.pathname : '/orders'); window.addEventListener('popstate', p); return () => window.removeEventListener('popstate', p); }, []);
  useEffect(() => { if (location.pathname !== path) history.replaceState(null, '', path + location.search); }, []); // eslint-disable-line
  const go = p => { history.pushState(null, '', p); setPath(p); };
  if (!state) return <div className="loading">Đang tải…</div>;
  const props = { state, refreshState, notify, go };
  return (
    <div className="app">
      <nav className="topnav">
        <div className="brand">POD Orders</div>
        {PAGES.map(p => (
          <a key={p.path} href={p.path} className={path === p.path ? 'on' : ''} onClick={e => { e.preventDefault(); go(p.path); }}>
            {p.name}{p.path === '/inbox' && state.inboxAttention > 0 && <span className="pill">{state.inboxAttention}</span>}
          </a>
        ))}
        <div className="spacer" />
        <span className={'mode ' + state.mode} title="Đổi chế độ trong Settings">{state.mode === 'demo' ? 'DEMO — dữ liệu hư cấu' : 'LIVE'}</span>
      </nav>
      <main className="page">
        {path === '/orders' && <OrdersPage {...props} />}
        {path === '/orders-2027' && <Order2027Page {...props} />}
        {path === '/inbox' && <InboxPage {...props} />}
        {path === '/accounts' && <AccountsPage {...props} />}
        {path === '/settings' && <SettingsPage {...props} />}
      </main>
      {toasts}
    </div>
  );
}
