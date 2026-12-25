import React, { useEffect, useState } from 'react';
import { api } from './api.js';

const toLocal = iso => { if (!iso) return ''; const d = new Date(iso); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const FIELDS = [['id', 'Account ID', 80], ['source_email', 'Source Email (iCloud)', 200], ['alias', 'Gmail Forwarding Alias', 210], ['team', 'Team', 70], ['seller', 'Seller', 100], ['acc_name', 'Tên acc', 80]];

export default function AccountsPage({ notify, refreshState }) {
  const [list, setList] = useState([]);
  const [draft, setDraft] = useState({});
  const load = () => api.get('/api/accounts').then(a => { setList(a); setDraft({}); }).catch(e => notify(e.message, 'error'));
  useEffect(() => { load(); }, []); // eslint-disable-line
  const val = (a, k) => (draft[a.id]?.[k] !== undefined ? draft[a.id][k] : a[k]);
  const set = (a, k, v) => setDraft(d => ({ ...d, [a.id]: { ...d[a.id], [k]: v } }));
  const save = async a => {
    const ch = { ...draft[a.id] }; if (!Object.keys(ch).length) return;
    if (ch.activation_time) ch.activation_time = new Date(ch.activation_time).toISOString();
    try { await api.patch(`/api/accounts/${a.id}`, ch); notify(`Đã lưu ${a.acc_name}`); load(); refreshState(); } catch (e) { notify(e.message, 'error'); }
  };
  const add = async () => {
    try { const r = await api.post('/api/accounts', { team: '', seller: '', acc_name: '', enabled: false, activation_time: new Date().toISOString() }); notify(`Đã thêm ${r.id} — điền thông tin rồi bật`); load(); } catch (e) { notify(e.message, 'error'); }
  };
  const del = async a => { if (!confirm(`Xoá tài khoản ${a.acc_name || a.id}? Đơn đã có không bị xoá.`)) return; await api.del(`/api/accounts/${a.id}`); load(); };
  return (
    <div className="pad">
      <div className="toolbar plain"><h2>Accounts</h2><button onClick={add}>+ Thêm tài khoản</button></div>
      <p className="muted small">Mỗi tài khoản iCloud chuyển tiếp email nhãn về Gmail trung tâm qua alias riêng. Khi nhận nhãn, Team / Seller / Tên acc được điền tự động. Chỉ xử lý email nhận <b>sau</b> thời điểm kích hoạt. Thay đổi chỉ áp dụng cho đơn mới.</p>
      <div className="table-scroll">
        <table className="simple accounts">
          <thead><tr>{FIELDS.map(([k, t]) => <th key={k}>{t}</th>)}<th>Bật</th><th>Kích hoạt từ</th><th>Email gần nhất</th><th>Lỗi gần nhất</th><th>Tổng đơn</th><th /></tr></thead>
          <tbody>{list.map(a => {
            const dirty = !!draft[a.id];
            return (
              <tr key={a.id} className={dirty ? 'dirty' : ''}>
                {FIELDS.map(([k, , w]) => <td key={k}>{k === 'id' ? <b className="mono">{a.id}</b> : <input style={{ width: w }} value={val(a, k) ?? ''} onChange={e => set(a, k, e.target.value)} onKeyDown={e => e.key === 'Enter' && save(a)} aria-label={k} />}</td>)}
                <td><input type="checkbox" checked={!!val(a, 'enabled')} onChange={e => set(a, 'enabled', e.target.checked)} /></td>
                <td><input type="datetime-local" value={draft[a.id]?.activation_time ?? toLocal(a.activation_time)} onChange={e => set(a, 'activation_time', e.target.value)} /></td>
                <td className="small nowrap">{a.last_received_at ? new Date(a.last_received_at).toLocaleString('vi-VN') : '—'}</td>
                <td className="small err">{a.last_error || ''}</td>
                <td className="num">{a.total_orders}</td>
                <td className="nowrap"><button className={'sm' + (dirty ? ' primary' : '')} disabled={!dirty} onClick={() => save(a)}>Lưu</button> <button className="sm danger" onClick={() => del(a)}>Xoá</button></td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
    </div>
  );
}
