import React, { useState } from 'react';
import { useData, qs, Card, Empty, when, TeamTag } from './common.jsx';

const TYPES = [['', 'Mọi sự kiện'], ['team.', 'Team'], ['seller.', 'Seller'], ['account.', 'Account'], ['sync.', 'Sync'], ['order.', 'Order'], ['migration.', 'Migration'], ['settings.', 'Settings']];
export default function ActivityPage({ filter, tick, status }) {
  const [f, setF] = useState({ team: filter.team === 'none' ? 'all' : filter.team, action: '', from: '', to: '' });
  const { data } = useData(`/api/mt/activity?${qs(f)}`, [tick]);
  const set = p => setF(x => ({ ...x, ...p }));
  return <div className="mt-page" data-testid="activity-page">
    <div className="page-h"><div><h1>Activity Logs</h1><div className="muted small">Thao tác quan trọng (không ghi mật khẩu, token hay dữ liệu cá nhân không cần thiết).</div></div></div>
    <div className="filters">
      <select value={f.team} onChange={e => set({ team: e.target.value })}><option value="all">Tất cả Team</option>{(status?.teams || []).map(t => <option key={t.id} value={t.id}>{t.code}</option>)}</select>
      <select value={f.action} onChange={e => set({ action: e.target.value })}>{TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <input type="date" value={f.from} onChange={e => set({ from: e.target.value })} /><input type="date" value={f.to} onChange={e => set({ to: e.target.value })} />
    </div>
    <Card>{!data ? '…' : !data.length ? <Empty /> : <div className="tbl-wrap"><table className="tbl" data-testid="activity-table"><thead><tr><th>Thời gian</th><th>Sự kiện</th><th>Team</th><th>Account</th><th>Đơn</th><th>Kết quả</th><th>Mã lỗi</th><th>Chi tiết</th></tr></thead>
      <tbody>{data.map(l => <tr key={l.id}><td className="small nowrap">{when(l.at)}</td><td className="mono small">{l.action}</td><td>{l.team_code ? <TeamTag code={l.team_code} /> : '—'}</td><td className="small mono">{l.account_id || ''}</td><td>{l.order_id || ''}</td><td>{l.result === 'ok' ? '✓' : <span className="err">✗</span>}</td><td className="mono small">{l.error_code || ''}</td><td className="small muted" title={l.details || ''}>{(l.details || '').slice(0, 140)}</td></tr>)}</tbody></table></div>}</Card>
  </div>;
}
