// Import Account CSV: kéo-thả → xem trước (Gmail trong CSV vs Gmail thực tế, nơi ghi Sheets) → áp dụng. Không bật theo dõi Gmail, không lấy đơn lịch sử.
import React, { useState } from 'react';
import { api } from '../api.js';
import { Card, Icon, StatusChip, Kpi, Empty } from './common.jsx';

const ST = { new: ['good', 'Mới'], existing: ['neutral', 'Đã có'], conflict: ['bad', 'Xung đột'], review: ['warn', 'Cần kiểm tra'], invalid: ['bad', 'Không hợp lệ'] };

export default function ImportCsvPage({ notify, go }) {
  const [csv, setCsv] = useState(''); const [name, setName] = useState(''); const [pv, setPv] = useState(null); const [flt, setFlt] = useState('all'); const [busy, setBusy] = useState(false); const [drag, setDrag] = useState(false);
  const load = async file => {
    if (!file) return; const text = await file.text(); setCsv(text); setName(file.name); setBusy(true);
    try { setPv(await api.post('/api/accounts-import/preview', { csv: text })); } catch (e) { setPv(null); notify(e.message, 'error'); } finally { setBusy(false); }
  };
  const apply = async () => {
    const s = pv.summary;
    if (!confirm(`Tạo ${s.new} Account mới + ${s.review} Account "Cần kiểm tra" (đang tắt)? Bỏ qua ${s.existing + s.conflict + s.invalid} dòng. Không ghi đè Account có sẵn, không bật theo dõi Gmail.`)) return;
    setBusy(true);
    try { const r = await api.post('/api/accounts-import/apply', { csv }); notify(`Đã tạo ${r.created} Account, ${r.review} cần kiểm tra`); setPv(await api.post('/api/accounts-import/preview', { csv })); } catch (e) { notify(e.message, 'error'); } finally { setBusy(false); }
  };
  const rows = (pv?.rows || []).filter(r => flt === 'all' || r.status === flt || (flt === 'override' && r.override));
  const s = pv?.summary;
  return <div className="mt-page" data-testid="import-page">
    <div className="page-h"><div><h1>Import Account CSV</h1><div className="muted small">Cột: account_name, team_code, seller_code, icloud_email, gmail_alias — team/seller nhận mã hoặc tên (giữ nguyên dấu). Gmail thực tế lấy theo Gmail connection của Team.</div></div>
      <div className="grow" /><a className="btn" href="/api/accounts-import/template.csv" data-testid="template-dl"><Icon name="ext" />Tải file mẫu</a></div>
    <Card>
      <label className={'dropzone' + (drag ? ' on' : '')} onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); load(e.dataTransfer.files[0]); }}>
        <input type="file" accept=".csv,text/csv" hidden onChange={e => load(e.target.files[0])} data-testid="csv-input" />
        <b>{name || 'Kéo thả file CSV vào đây hoặc bấm để chọn'}</b><span className="muted small">UTF-8 (có/không BOM) · tối đa 1000 dòng · chỉ xem trước, chưa ghi gì</span>
      </label>
    </Card>
    {busy && <div className="muted">Đang xử lý…</div>}
    {s && <>
      <div className="kpis" data-testid="import-summary">
        <Kpi label="Tổng dòng" value={s.total} /><Kpi label="Team" value={s.team_count} /><Kpi label="Seller code" value={s.seller_count} />
        <Kpi label="Mới" value={s.new} kind="good" /><Kpi label="Đã có" value={s.existing} /><Kpi label="Cần kiểm tra" value={s.review} kind={s.review ? 'warn' : ''} />
        <Kpi label="Xung đột" value={s.conflict} kind={s.conflict ? 'bad' : ''} /><Kpi label="Không hợp lệ" value={s.invalid} kind={s.invalid ? 'bad' : ''} /><Kpi label="Gmail khác CSV" value={s.override} hint="Gmail thực tế ≠ cột gmail_alias" />
      </div>
      <Card title="Số Account theo Team" className="small">{Object.entries(s.teams).sort((a, b) => b[1] - a[1]).map(([k, v]) => <span key={k} className="tag">{k}: <b>{v}</b></span>)}</Card>
      <Card title="Xem trước" extra={<div className="btn-row">
        <select value={flt} onChange={e => setFlt(e.target.value)} data-testid="import-filter"><option value="all">Tất cả</option>{Object.entries(ST).map(([k, [, l]]) => <option key={k} value={k}>{l}</option>)}<option value="override">Gmail khác CSV</option></select>
        <button onClick={() => api.download('/api/accounts-import/errors.csv', { csv }, 'import_errors.csv').catch(e => notify(e.message, 'error'))}>Xuất lỗi</button>
        <button className="primary" disabled={busy || !(s.new + s.review)} onClick={apply} data-testid="import-apply">Áp dụng</button></div>}>
        {!rows.length ? <Empty>Không có dòng</Empty> : <div className="tbl-wrap"><table className="tbl" data-testid="import-table"><thead><tr>
          <th>Dòng</th><th>Account</th><th>Team</th><th>Seller</th><th>iCloud</th><th>Gmail trong CSV</th><th>Gmail được gán thực tế</th><th>Sheets</th><th>Trạng thái</th><th>Ghi chú</th></tr></thead>
          <tbody>{rows.map(r => <tr key={r.line} className={r.override ? 'hl' : ''}>
            <td className="muted">{r.line}</td><td><b>{r.account_name}</b></td><td>{r.team_name || <span className="err">{r.team_code || '—'}</span>}</td><td>{r.seller_name || r.seller_code || '—'}</td>
            <td className="small mono">{r.icloud_email}</td><td className="small">{r.gmail_csv || '—'}</td>
            <td className="small">{r.gmail_actual || '—'}{r.override && <> <StatusChip kind="info">Theo Team</StatusChip></>}</td>
            <td className="small">{r.destination ? <span title={r.destination.spreadsheet_id}>{r.destination.worksheet} · "{r.destination.team_value}"{r.destination.active ? '' : ' (chưa kích hoạt)'}</span> : r.team_name === 'NovaX' ? 'Order 2027 (giữ nguyên)' : '—'}</td>
            <td><StatusChip kind={ST[r.status][0]}>{ST[r.status][1]}</StatusChip></td><td className="small">{r.issues.join(' · ')}</td></tr>)}</tbody></table></div>}
      </Card>
      {s.review > 0 && <div className="muted small">Account "Cần kiểm tra" được tạo ở trạng thái TẮT. Sửa và xác nhận ở <a href="#" onClick={e => { e.preventDefault(); go('/accounts?review=1'); }}>Accounts → Cần kiểm tra</a>.</div>}
    </>}
  </div>;
}
