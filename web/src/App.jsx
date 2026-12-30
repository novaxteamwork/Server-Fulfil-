import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { useToasts } from './ui.jsx';
import Order2027Page from './Order2027Page.jsx';
import InboxPage from './InboxPage.jsx';
import SettingsPage from './SettingsPage.jsx';
import { Icon, RANGES, when } from './mt/common.jsx';
import Dashboard from './mt/Dashboard.jsx';
import { TeamsPage, TeamDetail } from './mt/Teams.jsx';
import SellersPage from './mt/Sellers.jsx';
import AccountsPage from './mt/Accounts.jsx';
import AllOrders from './mt/AllOrders.jsx';
import SyncCenter from './mt/SyncCenter.jsx';
import ReviewPage from './mt/Review.jsx';
import Integrations from './mt/Integrations.jsx';
import ActivityPage from './mt/Activity.jsx';
import ConnectionsPage from './mt/Connections.jsx';
import ImportCsvPage from './mt/ImportCsv.jsx';
import SetupWizard from './mt/SetupWizard.jsx';

const NAV = [
  ['TỔNG QUAN', [['/', 'Dashboard', 'dashboard']]],
  ['VẬN HÀNH', [['/all-orders', 'All Orders', 'orders'], ['/inbox', 'Label Inbox', 'inbox'], ['/sync', 'Sync Center', 'sync'], ['/review', 'Needs Review', 'alert']]],
  ['QUẢN LÝ', [['/teams', 'Teams', 'teams'], ['/sellers', 'Sellers', 'seller'], ['/accounts', 'Accounts', 'account'], ['/import-csv', 'Import CSV', 'plus']]],
  ['TÍCH HỢP', [['/google-connections', 'Google Connections', 'mail'], ['/integrations/sheets', 'Google Sheets', 'sheet'], ['/integrations/drive', 'Google Drive', 'drive']]],
  ['HỆ THỐNG', [['/activity', 'Activity Logs', 'log'], ['/setup', 'Setup Wizard', 'check'], ['/settings', 'Settings', 'settings']]],
  ['ĐƠN THEO TEAM', [['/orders-2027', 'NovaX · Order 2027', 'legacy']]], // + một trang cho mỗi Team khác (thêm động theo danh sách Team)
];
const FULL = new Set(['/orders-2027']); const isFull = p => FULL.has(p) || /^\/orders-team\/\d+$/.test(p); // trang bảng tính toàn màn hình (giữ nguyên như cũ)
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => localStorage.setItem(k, JSON.stringify(v)) };

export default function App() {
  const [path, setPath] = useState(location.pathname || '/');
  const [state, setState] = useState(null);
  const [status, setStatus] = useState(null);
  const [notify, toasts] = useToasts();
  const [collapsed, setCollapsed] = useState(() => store.get('pc.sidebar', false));
  const [mobileNav, setMobileNav] = useState(false);
  const [filter, setFilterRaw] = useState(() => store.get('pc.filter', { team: 'all', range: '30d', from: '', to: '' }));
  const [tick, setTick] = useState(0);
  const setFilter = p => setFilterRaw(f => { const n = { ...f, ...p }; store.set('pc.filter', n); return n; });
  const refreshState = useCallback(() => api.get('/api/state').then(setState).catch(e => notify(e.message, 'error')), []); // eslint-disable-line
  const refreshStatus = useCallback(() => api.get('/api/mt/status').then(setStatus).catch(() => {}), []);
  useEffect(() => { refreshState(); refreshStatus(); const t = setInterval(() => { refreshState(); refreshStatus(); }, 30000); return () => clearInterval(t); }, [refreshState, refreshStatus]);
  useEffect(() => { const p = () => setPath(location.pathname); window.addEventListener('popstate', p); return () => window.removeEventListener('popstate', p); }, []);
  const go = p => { history.pushState(null, '', p); setPath(p.split('?')[0]); setMobileNav(false); window.scrollTo(0, 0); };
  if (!state) return <div className="loading">Đang tải…</div>;
  const props = { state, refreshState, notify, go, filter, setFilter, status, tick, refreshStatus };
  const teamMatch = path.match(/^\/teams\/(\d+)$/); const teamPage = path.match(/^\/orders-team\/(\d+)$/);
  const nav = NAV.map(([sec, items]) => [sec, sec === 'ĐƠN THEO TEAM' ? [...items, ...(status?.teams || []).filter(t => t.code !== 'NOVAX').map(t => [`/orders-team/${t.id}`, t.name, 'legacy'])] : items]);
  const isActive = p => (p === '/' ? path === '/' : path === p || path.startsWith(p + '/'));
  return (
    <div className={'shell' + (collapsed ? ' collapsed' : '') + (mobileNav ? ' mnav' : '')}>
      <aside className="side" data-testid="sidebar">
        <div className="side-brand"><span className="logo">PC</span><b>POD Central</b></div>
        <nav>{nav.map(([sec, items]) => <div key={sec} className="side-sec"><div className="side-h">{sec}</div>
          {items.map(([p, name, ic]) => <a key={p} href={p} className={isActive(p) ? 'on' : ''} title={name} onClick={e => { e.preventDefault(); go(p); }}>
            <Icon name={ic} /><span className="side-t">{name}</span>
            {p === '/inbox' && state.inboxAttention > 0 && <span className="pill">{state.inboxAttention}</span>}
          </a>)}</div>)}</nav>
        <button className="side-col" onClick={() => { setCollapsed(!collapsed); store.set('pc.sidebar', !collapsed); }} title="Thu gọn / mở rộng">{collapsed ? '»' : '« Thu gọn'}</button>
      </aside>
      <div className="side-mask" onClick={() => setMobileNav(false)} />
      <div className="main">
        <TopBar {...props} onMenu={() => setMobileNav(!mobileNav)} onRefresh={() => { setTick(t => t + 1); refreshState(); refreshStatus(); }} />
        <main className={'page' + (isFull(path) ? '' : ' scroll')}>
          {path === '/' && <Dashboard {...props} />}
          {path === '/all-orders' && <AllOrders {...props} />}
          {path === '/sync' && <SyncCenter {...props} />}
          {path === '/review' && <ReviewPage {...props} />}
          {path === '/teams' && <TeamsPage {...props} />}
          {teamMatch && <TeamDetail id={Number(teamMatch[1])} {...props} />}
          {path === '/sellers' && <SellersPage {...props} />}
          {path === '/accounts' && <AccountsPage {...props} />}
          {path.startsWith('/integrations/') && <Integrations tab={path.split('/')[2]} {...props} />}
          {path === '/activity' && <ActivityPage {...props} />}
          {path === '/google-connections' && <ConnectionsPage {...props} />}
          {path === '/import-csv' && <ImportCsvPage {...props} />}
          {path === '/setup' && <SetupWizard {...props} />}
          {path === '/orders' && <Redirect go={go} to="/orders-2027" />}
          {teamPage && <Order2027Page key={teamPage[1]} team={Number(teamPage[1])} {...props} />}
          {path === '/orders-2027' && <Order2027Page key="novax" {...props} />}
          {path === '/inbox' && <div className="legacy-wrap"><InboxPage {...props} /></div>}
          {path === '/settings' && <div className="legacy-wrap"><SettingsPage {...props} /></div>}
          {!['/', '/all-orders', '/sync', '/review', '/teams', '/sellers', '/accounts', '/activity', '/orders', '/orders-2027', '/inbox', '/settings', '/google-connections', '/import-csv', '/setup'].includes(path) && !teamMatch && !teamPage && !path.startsWith('/integrations/') && <div className="pad"><h2>Không tìm thấy trang</h2><button onClick={() => go('/')}>Về Dashboard</button></div>}
        </main>
      </div>
      {toasts}
    </div>
  );
}

function TopBar({ state, status, filter, setFilter, go, onMenu, onRefresh, refreshStatus, notify }) {
  const [q, setQ] = useState(''); const [res, setRes] = useState(null); const [bell, setBell] = useState(false);
  useEffect(() => { if (q.trim().length < 2) { setRes(null); return; } const t = setTimeout(() => api.get('/api/mt/search?q=' + encodeURIComponent(q)).then(setRes).catch(() => {}), 250); return () => clearTimeout(t); }, [q]);
  const g = status?.google;
  const sys = state.mode === 'demo' ? { k: 'warn', t: 'DEMO — dữ liệu hư cấu' } : !g?.connected ? { k: 'bad', t: 'Google chưa kết nối' } : status?.cooldownUntil ? { k: 'warn', t: 'Đang chờ quota Google' } : { k: 'ok', t: 'Hệ thống hoạt động' };
  return <header className="top">
    <button className="icon-btn menu-btn" onClick={onMenu} aria-label="Menu"><Icon name="menu" /></button>
    <div className="gsearch"><Icon name="search" /><input placeholder="Tìm Tracking, Buyer, Order, Account…" value={q} onChange={e => setQ(e.target.value)} data-testid="global-search" />
      {res && <div className="gs-res" onMouseDown={e => e.preventDefault()}>
        {!res.orders.length && !res.accounts.length && !res.teams.length && !res.sellers.length && <div className="muted pad">Không có kết quả</div>}
        {res.orders.map(o => <a key={'o' + o.id} onClick={() => { setQ(''); go(`/all-orders?order=${o.id}`); }}>Đơn STT {o.stt} · {o.acc_name} · <span className="mono">{o.tracking}</span></a>)}
        {res.accounts.map(a => <a key={'a' + a.id} onClick={() => { setQ(''); go(`/accounts?q=${encodeURIComponent(a.acc_name)}`); }}>Account {a.acc_name}</a>)}
        {res.teams.map(t => <a key={'t' + t.id} onClick={() => { setQ(''); go(`/teams/${t.id}`); }}>Team {t.code} — {t.name}</a>)}
        {res.sellers.map(s => <a key={'s' + s.id} onClick={() => { setQ(''); go('/sellers'); }}>Seller {s.name} ({s.code})</a>)}
      </div>}
    </div>
    <select value={filter.team} onChange={e => setFilter({ team: e.target.value })} data-testid="team-selector" title="Lọc theo Team">
      <option value="all">Tất cả Team</option>{(status?.teams || []).map(t => <option key={t.id} value={t.id}>{t.code} — {t.name}</option>)}<option value="none">Chưa phân Team</option>
    </select>
    <select value={filter.gmail || 'all'} onChange={e => setFilter({ gmail: e.target.value })} data-testid="gmail-selector" title="Lọc theo Google Account nhận đơn">
      <option value="all">Tất cả Google Account</option>{(status?.connections || []).map(c => <option key={c.id} value={c.id}>{c.display_name}</option>)}
    </select>
    <select value={filter.range} onChange={e => setFilter({ range: e.target.value })} data-testid="range-selector">{RANGES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
    {filter.range === 'custom' && <><input type="date" value={filter.from} onChange={e => setFilter({ from: e.target.value })} /><input type="date" value={filter.to} onChange={e => setFilter({ to: e.target.value })} /></>}
    <div className="grow" />
    <span className={'sys ' + sys.k} title={g?.email ? `Google: ${g.email}` : ''} data-testid="system-status"><i />{sys.t}</span>
    <button className="icon-btn" onClick={onRefresh} title="Làm mới" data-testid="refresh"><Icon name="refresh" /></button>
    <div className="bell-wrap"><button className="icon-btn" onClick={() => setBell(!bell)} title="Thông báo" data-testid="bell"><Icon name="bell" />{status?.unread > 0 && <span className="bdot">{status.unread}</span>}</button>
      {bell && <Notifications onClose={() => { setBell(false); refreshStatus(); }} go={go} notify={notify} />}</div>
    <span className="admin" title={g?.email || 'Admin'}><Icon name="user" /><span className="admin-t">Admin</span></span>
  </header>;
}

function Notifications({ onClose, go, notify }) {
  const [list, setList] = useState(null); const ref = useRef(null);
  const load = () => api.get('/api/mt/notifications').then(setList).catch(e => notify(e.message, 'error'));
  useEffect(() => { load(); const d = e => { if (ref.current && !ref.current.contains(e.target) && !e.target.closest('.bell-wrap')) onClose(); }; window.addEventListener('mousedown', d); return () => window.removeEventListener('mousedown', d); }, []); // eslint-disable-line
  const act = async (id, a) => { await api.post(`/api/mt/notifications/${id}/${a}`); load(); };
  return <div className="notif" ref={ref} data-testid="notifications">
    <div className="notif-h"><b>Thông báo</b><div className="grow" /><button className="link sm" onClick={async () => { await api.post('/api/mt/notifications/read-all'); load(); }}>Đánh dấu đã đọc</button></div>
    {!list ? <div className="pad muted">Đang tải…</div> : !list.length ? <div className="pad muted">Không có cảnh báo nào 🎉</div> :
      list.map(n => <div key={n.id} className={'notif-i ' + n.level + (n.read_at ? ' read' : '')}>
        <div><b>{n.title}</b>{n.count > 1 && <span className="muted"> ×{n.count}</span>}</div>
        <div className="small muted">{n.message}</div>
        <div className="notif-a"><span className="small muted">{when(n.last_at)}</span><div className="grow" />
          {n.link && <button className="sm" onClick={() => { act(n.id, 'read'); onClose(); go(n.link); }}>Xem</button>}
          {!n.read_at && <button className="sm" onClick={() => act(n.id, 'read')}>Đã đọc</button>}
          <button className="sm" onClick={() => act(n.id, 'resolve')}>Đã xử lý</button></div>
      </div>)}
  </div>;
}

function Redirect({ go, to }) { useEffect(() => { go(to); }, []); return null; } // eslint-disable-line
