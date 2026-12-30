import React, { useState } from 'react';
import { api } from '../api.js';
import { useData, Card, Empty, when, num } from './common.jsx';
import { OrderDrawer } from './AllOrders.jsx';

export default function ReviewPage({ notify, go, tick }) {
  const { data, reload } = useData('/api/mt/review', [tick]);
  const [group, setGroup] = useState(() => new URLSearchParams(location.search).get('group') || '');
  const [order, setOrder] = useState(null); const [sel, setSel] = useState(new Set());
  if (!data) return <div className="pad muted">Đang tải…</div>;
  const groups = data.groups; const cur = groups.find(g => g.key === group) || groups.find(g => g.count) || groups[0];
  const assignTeam = async () => { try { const r = await api.post('/api/mt/review/assign-team', { orderIds: [...sel] }); notify(`Đã gán Team cho ${r.updated} đơn theo mapping hiện tại của Account`); setSel(new Set()); reload(); } catch (e) { notify(e.message, 'error'); } };
  return <div className="mt-page" data-testid="review-page">
    <div className="page-h"><div><h1>Cần kiểm tra</h1><div className="muted small">Đơn/email chưa thể xử lý tự động. Không có đơn nào bị tự chuyển sang Team khác — Admin xác nhận từng trường hợp.</div></div></div>
    <div className="rv-groups">{groups.map(g => <button key={g.key} className={'rv-g' + (cur?.key === g.key ? ' on' : '') + (g.count ? ' has' : '')} onClick={() => { setGroup(g.key); setSel(new Set()); }}><b>{num(g.count)}</b><span>{g.title}</span></button>)}</div>
    {cur && <Card title={cur.title} extra={<span className="small muted">{cur.hint}</span>}>
      {!cur.items.length ? <Empty>Không có mục nào ✓</Empty> : <>
        {['unknown_account', 'label', 'account_paused'].includes(cur.key) && <><table className="tbl"><thead><tr><th>Nhận lúc</th><th>Tiêu đề email</th><th>Người nhận</th><th>Account</th><th>Trạng thái</th><th>Lý do</th></tr></thead>
          <tbody>{cur.items.map(i => <tr key={i.id}><td className="small nowrap">{when(i.received_at)}</td><td className="small">{i.subject}</td><td className="small">{i.to_addr}</td><td>{i.acc_name || '—'}</td><td>{i.status}</td><td className="small err">{i.message}</td></tr>)}</tbody></table>
          <p><button className="primary" onClick={() => go('/inbox')}>Xử lý trong Label Inbox (chọn Account, xem PDF, Retry, Ignore)</button></p></>}
        {cur.key === 'missing_team' && <><table className="tbl"><thead><tr><th><input type="checkbox" onChange={e => setSel(e.target.checked ? new Set(cur.items.map(i => i.order_id)) : new Set())} /></th><th>Đơn</th><th>Account</th><th>Tracking</th><th>Ngày</th></tr></thead>
          <tbody>{cur.items.map(i => <tr key={i.order_id}><td><input type="checkbox" checked={sel.has(i.order_id)} onChange={() => setSel(s => { const n = new Set(s); n.has(i.order_id) ? n.delete(i.order_id) : n.add(i.order_id); return n; })} /></td><td><a href="#" onClick={e => { e.preventDefault(); setOrder(i.order_id); }}>STT {i.stt}</a></td><td>{i.acc_name}</td><td className="mono small">{i.tracking}</td><td>{i.date}</td></tr>)}</tbody></table>
          <div className="btnrow"><button onClick={() => go('/accounts?team=none')}>Gán Team cho Account</button><button className="primary" disabled={!sel.size} onClick={assignTeam}>Gán Team cho {sel.size} đơn đã chọn (theo Account)</button></div></>}
        {['sync', 'drive'].includes(cur.key) && <table className="tbl"><thead><tr><th>Đơn</th><th>Account</th><th>Trạng thái</th><th>Lý do</th><th>Cách khắc phục</th></tr></thead>
          <tbody>{cur.items.map((i, k) => <tr key={k} className="click" onClick={() => setOrder(i.order_id)}><td>STT {i.stt}</td><td>{i.acc_name}</td><td>{i.status || 'failed'}</td><td className="small err">{i.last_error}</td><td className="small">{i.fix || ''}</td></tr>)}</tbody></table>}
        {cur.key === 'missing_dest' && <table className="tbl"><thead><tr><th>Team</th><th /></tr></thead><tbody>{cur.items.map(t => <tr key={t.team_id}><td><b>{t.code}</b> — {t.name}</td><td><button className="sm" onClick={() => go(`/teams/${t.team_id}`)}>Cấu hình Google Sheets</button></td></tr>)}</tbody></table>}
      </>}
    </Card>}
    {order && <OrderDrawer id={order} onClose={() => setOrder(null)} notify={notify} onRetry={reload} />}
  </div>;
}
