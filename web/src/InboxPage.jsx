import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { Modal } from './ui.jsx';

const ST = {
  processed: ['Đã tạo đơn', '#16a34a'], updated: ['Nhãn cập nhật', '#0ea5e9'], duplicate: ['Trùng — bỏ qua', '#a855f7'],
  needs_review: ['Cần duyệt', '#f59e0b'], partial: ['Xử lý một phần', '#f97316'], error: ['Lỗi', '#dc2626'], ignored: ['Bỏ qua', '#6b7280'], processing: ['Đang xử lý', '#6b7280'],
};

export default function InboxPage({ state, refreshState, notify, go }) {
  const [items, setItems] = useState([]);
  const [filter, setFilter] = useState('');
  const [accounts, setAccounts] = useState([]);
  const [assign, setAssign] = useState(null);
  const [pdf, setPdf] = useState(null);
  const load = () => api.get('/api/inbox').then(setItems).catch(e => notify(e.message, 'error'));
  useEffect(() => { load(); api.get('/api/accounts').then(setAccounts); }, []); // eslint-disable-line
  const simulate = async kind => { try { const r = await api.post('/api/demo/simulate', { kind }); notify(r.message, r.status === 'processed' || r.status === 'updated' ? 'ok' : 'warn'); load(); refreshState(); } catch (e) { notify(e.message, 'error'); } };
  const sync = async () => { try { const r = await api.post('/api/sync'); notify(r.message, r.ok ? 'ok' : 'warn'); load(); refreshState(); } catch (e) { notify(e.message, 'error'); } };
  const shown = items.filter(i => !filter || (filter === 'attention' ? ['needs_review', 'error', 'partial'].includes(i.status) : i.status === filter));
  const counts = s => items.filter(i => (s === 'attention' ? ['needs_review', 'error', 'partial'].includes(i.status) : i.status === s)).length;
  return (
    <div className="pad">
      <div className="toolbar plain">
        <h2>Label Inbox</h2>
        <select value={filter} onChange={e => setFilter(e.target.value)} aria-label="Lọc trạng thái">
          <option value="">Tất cả ({items.length})</option>
          <option value="attention">Cần xử lý ({counts('attention')})</option>
          {Object.entries(ST).map(([k, [n]]) => <option key={k} value={k}>{n} ({counts(k)})</option>)}
        </select>
        <button onClick={sync}>↻ Sync Now</button>
        {state.mode === 'demo' && <>
          <button className="sm" onClick={() => simulate('new')}>Mô phỏng nhận Label</button>
          <button className="sm" onClick={() => simulate('duplicate')}>Mô phỏng Label trùng</button>
          <button className="sm" onClick={() => simulate('update')}>Mô phỏng Label cập nhật</button>
          <button className="sm" onClick={() => simulate('unknown')}>Mô phỏng tài khoản không xác định</button>
        </>}
        <div className="grow" />
        {state.settings.last_sync && <span className="muted small">Đồng bộ gần nhất: {new Date(state.settings.last_sync.at).toLocaleString('vi-VN')}</span>}
      </div>
      <p className="muted small">Mọi email/PDF nhãn đi qua đây: đơn đã tạo, nhãn trùng bị chặn, nhãn cập nhật (tạo phiên bản mới), nhãn không xác định được tài khoản và lỗi xử lý.</p>
      <div className="table-scroll">
        <table className="simple inbox">
          <thead><tr><th>#</th><th>Nhận lúc</th><th>Nguồn</th><th>Tài khoản</th><th>Gửi tới</th><th>File</th><th>Trích xuất</th><th>Trạng thái</th><th>Ghi chú</th><th /></tr></thead>
          <tbody>
            {shown.map(i => {
              const [name, color] = ST[i.status] || [i.status, '#6b7280'];
              return (
                <tr key={i.id} data-status={i.status}>
                  <td className="muted">{i.id}</td>
                  <td className="nowrap small">{new Date(i.received_at).toLocaleString('vi-VN')}</td>
                  <td className="small">{i.source}</td>
                  <td>{i.acc_name || <span className="muted">—</span>}</td>
                  <td className="small mono">{i.to_addr || ''}</td>
                  <td className="small">{i.filename}</td>
                  <td className="small mono">{i.extracted?.labels?.length > 1 ? i.extracted.labels.map(l => <div key={l.page}>tr.{l.page}: {l.tracking || '—'} {l.buyerId ? '@' + l.buyerId : ''} {l.stt ? `→ STT ${l.stt}` : ''}</div>) : i.extracted ? <>{i.extracted.labels?.[0]?.tracking || i.extracted.tracking || <span className="warn-cell">không có tracking</span>}<br />{i.extracted.buyerId ? '@' + i.extracted.buyerId : <span className="muted">không có ID Cus.</span>}</> : ''}</td>
                  <td><span className="badge" style={{ '--c': color }}>{name}</span></td>
                  <td className="small">{i.message}{i.stt ? <> · <a href="/orders-2027" onClick={e => { e.preventDefault(); go('/orders-2027'); }}>STT {i.stt}</a></> : null}</td>
                  <td className="nowrap">
                    {i.status !== 'error' || i.extracted ? <button className="sm" onClick={() => setPdf(i)}>PDF</button> : null}
                    {['needs_review', 'error', 'partial'].includes(i.status) && <>
                      <button className="sm primary" onClick={() => setAssign({ item: i, accountId: i.account_id || accounts.find(a => a.enabled)?.id || '', buyerId: i.extracted?.buyerId || '' })}>Duyệt & tạo đơn</button>
                      <button className="sm" onClick={async () => { await api.post(`/api/inbox/${i.id}/dismiss`); load(); refreshState(); }}>Bỏ qua</button>
                    </>}
                  </td>
                </tr>
              );
            })}
            {!shown.length && <tr><td colSpan={10} className="muted center">Không có mục nào</td></tr>}
          </tbody>
        </table>
      </div>
      {assign && (
        <Modal title={`Duyệt nhãn #${assign.item.id}`} onClose={() => setAssign(null)} width={460}
          footer={<><button onClick={() => setAssign(null)}>Huỷ</button><button className="primary" disabled={!assign.accountId} onClick={async () => {
            try { const r = await api.post(`/api/inbox/${assign.item.id}/assign`, { accountId: assign.accountId, buyerId: assign.buyerId }); notify(r.message, r.status === 'processed' ? 'ok' : 'warn'); setAssign(null); load(); refreshState(); }
            catch (e) { notify(e.message, 'error'); }
          }}>Tạo đơn</button></>}>
          <div className="form-grid">
            <label>Tài khoản</label>
            <select value={assign.accountId} onChange={e => setAssign({ ...assign, accountId: e.target.value })}>
              <option value="">— chọn —</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.acc_name} · {a.seller} · {a.team}</option>)}
            </select>
            <label>ID Cus.</label><input value={assign.buyerId} onChange={e => setAssign({ ...assign, buyerId: e.target.value })} placeholder="tuỳ chọn" />
          </div>
        </Modal>
      )}
      {pdf && <Modal title={`PDF nhãn #${pdf.id}`} onClose={() => setPdf(null)} width={760}><iframe className="pdf-frame" title="PDF" src={`/api/inbox/${pdf.id}/pdf`} /></Modal>}
    </div>
  );
}
