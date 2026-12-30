import React, { useState } from 'react';
import { api } from '../api.js';
import { useData, Card, Drawer, Field, TeamTag, Icon, money, num, dmy, Empty } from './common.jsx';

export default function SellersPage({ notify, go, filter, tick, status }) {
  const { data, reload } = useData(`/api/mt/sellers?team=${filter.team}`, [tick]);
  const [edit, setEdit] = useState(null); const [q, setQ] = useState('');
  const teams = status?.teams || [];
  const rows = (data || []).filter(s => !q || [s.name, s.code, s.contact_email].some(x => String(x || '').toLowerCase().includes(q.toLowerCase())));
  const archive = async s => { if (!confirm(`Archive Seller ${s.name}?`)) return; try { await api.post(`/api/mt/sellers/${s.id}/archive`); notify('Đã archive'); reload(); } catch (e) { notify(e.message, 'error'); } };
  return <div className="mt-page" data-testid="sellers-page">
    <div className="page-h"><div><h1>Sellers</h1><div className="muted small">Seller là đối tượng quản lý nghiệp vụ — không cần tài khoản đăng nhập website. Một Seller quản lý nhiều Account.</div></div><div className="grow" />
      <input placeholder="Tìm Seller…" value={q} onChange={e => setQ(e.target.value)} />
      <button className="primary" onClick={() => setEdit({ team_id: filter.team !== 'all' && filter.team !== 'none' ? Number(filter.team) : '' })} data-testid="add-seller"><Icon name="plus" />Thêm Seller</button></div>
    <Card>{!data ? <div className="muted">Đang tải…</div> : !rows.length ? <Empty>Chưa có Seller{filter.team !== 'all' ? ' trong Team đang chọn' : ''}</Empty> :
      <div className="tbl-wrap"><table className="tbl" data-testid="sellers-table"><thead><tr><th>Seller ID</th><th>Code</th><th>Seller Name</th><th>Team</th><th>Email liên hệ</th><th className="num">Accounts</th><th className="num">Orders</th><th className="num">Earning</th><th>Trạng thái</th><th>Ngày tạo</th><th>Notes</th><th /></tr></thead>
        <tbody>{rows.map(s => <tr key={s.id}><td className="muted">#{s.id}</td><td className="mono">{s.code}</td><td><b>{s.name}</b></td><td><TeamTag code={s.team_code} color={s.team_color} /></td><td>{s.contact_email || '—'}</td>
          <td className="num"><a href="#" onClick={e => { e.preventDefault(); go(`/accounts?seller=${s.id}`); }}>{s.accounts}</a></td><td className="num"><a href="#" onClick={e => { e.preventDefault(); go(`/all-orders?seller=${s.id}`); }}>{num(s.orders)}</a></td><td className="num">{money(s.earning)}</td>
          <td>{s.status === 'archived' ? 'Archived' : 'Active'}</td><td className="small">{dmy(s.created_at)}</td><td className="small muted">{s.notes}</td>
          <td className="nowrap"><button className="sm" onClick={() => setEdit(s)}>Sửa / Chuyển Team</button>{s.status !== 'archived' && <button className="sm" onClick={() => archive(s)}>Archive</button>}</td></tr>)}</tbody></table></div>}</Card>
    {edit && <SellerForm s={edit} teams={teams} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} notify={notify} />}
  </div>;
}
function SellerForm({ s, teams, onClose, onSaved, notify }) {
  const [f, setF] = useState({ name: s.name || '', code: s.code || '', team_id: s.team_id ?? '', contact_email: s.contact_email || '', notes: s.notes || '', note: '' });
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const moving = s.id && Number(f.team_id || 0) !== Number(s.team_id || 0);
  const save = async () => {
    if (moving && !confirm('Chuyển Seller sang Team khác? Các Account của Seller sẽ đi theo (có lịch sử). Đơn cũ giữ nguyên Team; đơn mới dùng Team mới.')) return;
    try { s.id ? await api.patch(`/api/mt/sellers/${s.id}`, { name: f.name, contact_email: f.contact_email, notes: f.notes, team_id: f.team_id || null, note: f.note }) : await api.post('/api/mt/sellers', { ...f, team_id: f.team_id || null }); notify('Đã lưu Seller'); onSaved(); } catch (e) { notify(e.message, 'error'); }
  };
  return <Drawer title={s.id ? `Sửa Seller ${s.name}` : 'Thêm Seller'} onClose={onClose} width={480} testid="seller-form" footer={<><div className="grow" /><button onClick={onClose}>Hủy</button><button className="primary" disabled={!f.name} onClick={save} data-testid="seller-save">Lưu</button></>}>
    <div className="form2">
      <Field label="Seller Name *"><input value={f.name} onChange={e => set('name', e.target.value)} data-testid="seller-name" /></Field>
      <Field label="Seller Code" hint="Để trống → tự tạo (S001…)"><input value={f.code} disabled={!!s.id} onChange={e => set('code', e.target.value.toUpperCase())} /></Field>
      <Field label="Team"><select value={f.team_id} onChange={e => set('team_id', e.target.value)} data-testid="seller-team"><option value="">— Chưa phân Team —</option>{teams.map(t => <option key={t.id} value={t.id}>{t.code} — {t.name}</option>)}</select></Field>
      <Field label="Email liên hệ (nếu có)"><input value={f.contact_email} onChange={e => set('contact_email', e.target.value)} /></Field>
      <Field label="Notes" wide><textarea rows={2} value={f.notes} onChange={e => set('notes', e.target.value)} /></Field>
      {moving && <Field label="Ghi chú chuyển Team" wide><input value={f.note} onChange={e => set('note', e.target.value)} /></Field>}
    </div>
  </Drawer>;
}
