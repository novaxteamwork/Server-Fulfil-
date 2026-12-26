import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { COL } from './columns.js';
import { T12Settings } from './T12Sync.jsx';

const IMG_ADDONS = ['design_ms', 'sleeve_left', 'sleeve_right', 'cross_front', 'cross_back', 'special_1', 'hood'];

export default function SettingsPage({ state, refreshState, notify }) {
  const [s, setS] = useState(null);
  const [g, setG] = useState({ client_id: '', client_secret: '', api_key: '' });
  const load = () => api.get('/api/settings').then(x => { setS(x); setG({ client_id: x.google.client_id, client_secret: '', api_key: x.google.api_key }); });
  useEffect(() => { load(); const q = new URLSearchParams(location.search).get('google'); if (q) notify(q === 'connected' ? 'Đã kết nối Google' : 'Kết nối Google thất bại', q === 'connected' ? 'ok' : 'error'); }, []); // eslint-disable-line
  if (!s) return <div className="loading">Đang tải…</div>;
  const save = async (patch, msg = 'Đã lưu cài đặt') => { try { setS(await api.put('/api/settings', patch)); refreshState(); notify(msg); } catch (e) { notify(e.message, 'error'); } };
  const opt = s.options;
  const setList = (k, list) => save({ options: { ...opt, [k]: list } });
  const switchMode = async mode => {
    if (mode === state.mode) return;
    if (!confirm(mode === 'live' ? 'Chuyển sang LIVE? Dữ liệu Live được lưu tách biệt với Demo.' : 'Chuyển về DEMO?')) return;
    try { await api.post('/api/mode', { mode }); location.href = '/settings'; } catch (e) { notify(e.message, 'error'); }
  };

  return (
    <div className="pad settings">
      <h2>Settings</h2>

      <section>
        <h3>Chế độ</h3>
        <div className="row-gap">
          <button className={state.mode === 'demo' ? 'primary' : ''} onClick={() => switchMode('demo')}>Demo (dữ liệu hư cấu, không cần Google)</button>
          <button className={state.mode === 'live' ? 'primary' : ''} onClick={() => switchMode('live')}>Live (Gmail + Google Drive thật)</button>
        </div>
        <p className="muted small">Demo và Live dùng cơ sở dữ liệu, thư mục nhãn và Drive riêng (data/demo, data/live). Không bao giờ trộn dữ liệu.</p>
        <div className="form-grid narrow">
          <label>Múi giờ kinh doanh</label>
          <select value={s.timezone} onChange={e => save({ timezone: e.target.value })}>
            {['Asia/Ho_Chi_Minh', 'Asia/Bangkok', 'Asia/Singapore', 'UTC', 'America/Los_Angeles', 'America/New_York'].map(z => <option key={z}>{z}</option>)}
          </select>
        </div>
      </section>

      <section>
        <h3>Cắt nhãn PDF</h3>
        <label className="row-gap"><input type="checkbox" checked={s.crop.enabled} onChange={e => save({ crop: { enabled: e.target.checked } })} /> Tự cắt nhãn sát khung ngoài cùng trước khi lưu lên Drive (Drive chỉ lưu bản đã cắt)</label>
        <div className="form-grid narrow">
          <label>Biên an toàn (pt)</label>
          <input type="number" min={0} max={36} step={0.5} style={{ width: 80 }} value={s.crop.margin} onChange={e => setS({ ...s, crop: { ...s.crop, margin: e.target.value } })} onBlur={() => save({ crop: { margin: s.crop.margin } })} />
          <label>Chuẩn hoá khổ 4×6 inch</label>
          <label className="row-gap"><input type="checkbox" checked={s.crop.fit_4x6} onChange={e => save({ crop: { fit_4x6: e.target.checked } })} /> <span className="muted small">Tắt = giữ tỉ lệ 1:1 như file gốc. Bật = đặt vào trang 288×432 pt, căn giữa, không bóp méo</span></label>
        </div>
        <p className="muted small">Công cụ cắt (PyMuPDF): {s.crop.tool ? '✔ sẵn sàng' : '✖ chưa cài — chạy lại start.sh'} · Đọc mã vạch (Apple Vision): {s.crop.barcode ? '✔ sẵn sàng' : '✖ không khả dụng'}.
          Nội dung gốc được giữ nguyên (không nén lại), mã vạch được đọc lại sau khi cắt; nếu bản cắt mất mã vạch, ứng dụng dùng bản gốc. Tracking ưu tiên lấy từ mã vạch trên nhãn.</p>
      </section>

      <section>
        <h3>Danh sách lựa chọn (dropdown)</h3>
        <div className="opt-grid">
          <ListEditor title="Type (cột I)" list={opt.type} onChange={l => setList('type', l)} />
          <ListEditor title="Size (cột J)" list={opt.size} onChange={l => setList('size', l)} />
          <ListEditor title="Color (cột K)" list={opt.color} onChange={l => setList('color', l)} />
          <ListEditor title="FF — nhà in (cột R)" list={opt.ff} onChange={l => setList('ff', l)} hint='"DTG,OP" là một lựa chọn' />
          <StatusEditor list={opt.status} onChange={l => setList('status', l)} />
        </div>
      </section>

      <section>
        <h3>Bảng giá Cost (tuỳ chọn)</h3>
        <label className="row-gap"><input type="checkbox" checked={s.auto_cost} onChange={e => save({ auto_cost: e.target.checked })} /> Tự điền Cost khi chọn FF / Type / Size (chỉ khi Cost chưa được nhập tay)</label>
        <p className="muted small">Ứng dụng không tự bịa giá nhà in. Nhập giá thực tế của bạn. Quy tắc có Size cụ thể được ưu tiên hơn quy tắc “mọi size”. Phụ phí cộng thêm khi ô thiết kế tương ứng có dữ liệu.</p>
        <CostRules rules={s.cost_rules} opt={opt} onSave={rules => save({ cost_rules: rules }, 'Đã lưu bảng giá')} />
      </section>

      <T12Settings notify={notify} />

      <section>
        <h3>Google (chế độ Live)</h3>
        {state.mode !== 'live' && <p className="muted small">Đang ở Demo — phần này chỉ có hiệu lực khi chuyển sang Live.</p>}
        <div className="form-grid">
          <label>OAuth Client ID</label><input value={g.client_id} onChange={e => setG({ ...g, client_id: e.target.value })} placeholder="xxxx.apps.googleusercontent.com" />
          <label>OAuth Client Secret</label><input type="password" value={g.client_secret} onChange={e => setG({ ...g, client_secret: e.target.value })} placeholder={s.google.has_secret ? '•••••• (đã lưu — để trống để giữ nguyên)' : ''} />
          <label>API key (Google Picker, tuỳ chọn)</label><input value={g.api_key} onChange={e => setG({ ...g, api_key: e.target.value })} />
          <label>Redirect URI</label><code className="small">{s.google.redirect_uri}</code>
          <label>Bộ lọc Gmail</label><input value={s.gmail_query} onChange={e => setS({ ...s, gmail_query: e.target.value })} onBlur={() => save({ gmail_query: s.gmail_query })} />
          <label>Tự đồng bộ mỗi (phút)</label><input type="number" min={1} max={120} value={s.poll_minutes} onChange={e => setS({ ...s, poll_minutes: e.target.value })} onBlur={() => save({ poll_minutes: s.poll_minutes })} style={{ width: 80 }} />
        </div>
        <div className="row-gap">
          <button onClick={() => save({ google: g }, 'Đã lưu thông tin OAuth')}>Lưu thông tin OAuth</button>
          {state.mode === 'live' && (s.google.connected
            ? <><span className="badge" style={{ '--c': '#16a34a' }}>Đã kết nối</span>
              {s.google.sheets_scope ? <span className="badge" style={{ '--c': '#16a34a' }}>Có quyền Google Sheets</span>
                : <a className="btn primary" href="/api/google/auth" title="Giữ nguyên Client ID/Secret; chỉ xin thêm quyền Google Sheets">Kết nối lại Google (cấp quyền Google Sheets cho Order 2027)</a>}
              <button onClick={async () => { await api.post('/api/google/disconnect'); load(); refreshState(); }}>Ngắt kết nối</button></>
            : <a className="btn primary" href="/api/google/auth">Kết nối Google</a>)}
        </div>
        <p className="muted small">Scope: gmail.readonly (đọc email nhãn), drive.file (chỉ file do ứng dụng tạo hoặc bạn chọn qua Picker) và spreadsheets (Order 2027: đọc mẫu SAN PM; chỉ ghi đơn khi bạn bật đồng bộ trong Cấu hình Order 2027). Ứng dụng không đổi quyền chia sẻ file Drive và không ghi vào bảng "Poshmark US T12".
          {s.last_sync && <> Đồng bộ gần nhất: {new Date(s.last_sync.at).toLocaleString('vi-VN')} {s.last_sync.error ? `— lỗi: ${s.last_sync.error}` : ''}</>}</p>
        <p className="muted small">OCR dự phòng: {state.ocr ? 'đã có (tesseract + pdftoppm)' : 'chưa cài — cài bằng: brew install tesseract poppler (không bắt buộc)'}.</p>
      </section>
    </div>
  );
}

function ListEditor({ title, list, onChange, hint }) {
  const [v, setV] = useState('');
  const add = () => { const x = v.trim(); if (x && !list.includes(x)) onChange([...list, x]); setV(''); };
  return (
    <div className="list-ed">
      <b>{title}</b>{hint && <span className="muted small"> · {hint}</span>}
      <div className="chips">{list.map((x, i) => (
        <span key={x} className="chip">
          <span onDoubleClick={() => { const n = prompt('Sửa lựa chọn:', x); if (n && n.trim() && !list.includes(n.trim())) onChange(list.map(y => (y === x ? n.trim() : y))); }} title="Nhấp đúp để sửa">{x}</span>
          {i > 0 && <button onClick={() => { const l = [...list]; [l[i - 1], l[i]] = [l[i], l[i - 1]]; onChange(l); }} title="Lên">↑</button>}
          <button onClick={() => onChange(list.filter(y => y !== x))} title="Xoá">✕</button>
        </span>))}
      </div>
      <div className="row-gap"><input value={v} onChange={e => setV(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()} placeholder="Thêm lựa chọn…" /><button className="sm" onClick={add}>Thêm</button></div>
    </div>
  );
}

function StatusEditor({ list, onChange }) {
  const [v, setV] = useState('');
  return (
    <div className="list-ed">
      <b>Status (cột P)</b><span className="muted small"> · màu badge</span>
      {list.map((s, i) => (
        <div key={s.value} className="row-gap">
          <input type="color" value={s.color} onChange={e => onChange(list.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))} />
          <span className="badge" style={{ '--c': s.color }}>{s.value}</span>
          {i === 0 && <span className="muted small">(mặc định cho đơn mới: “Chưa đi”)</span>}
          <div className="grow" />
          <button className="sm" disabled={list.length <= 1} onClick={() => onChange(list.filter((_, j) => j !== i))}>✕</button>
        </div>))}
      <div className="row-gap"><input value={v} onChange={e => setV(e.target.value)} placeholder="Thêm trạng thái…" /><button className="sm" onClick={() => { if (v.trim() && !list.some(s => s.value === v.trim())) onChange([...list, { value: v.trim(), color: '#64748b' }]); setV(''); }}>Thêm</button></div>
    </div>
  );
}

function CostRules({ rules, opt, onSave }) {
  const [rs, setRs] = useState(rules);
  useEffect(() => setRs(rules), [rules]);
  const up = (i, k, v) => setRs(rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const upAdd = (i, k, v) => setRs(rs.map((r, j) => (j === i ? { ...r, addons: { ...r.addons, [k]: v } } : r)));
  return (
    <div className="table-scroll">
      <table className="simple">
        <thead><tr><th>FF</th><th>Type</th><th>Size</th><th>Giá gốc ($)</th>{IMG_ADDONS.map(k => <th key={k} className="small">+ {COL[k].title}</th>)}<th /></tr></thead>
        <tbody>
          {rs.map((r, i) => (
            <tr key={i}>
              <td><select value={r.ff} onChange={e => up(i, 'ff', e.target.value)}><option value="" />{opt.ff.map(x => <option key={x}>{x}</option>)}</select></td>
              <td><select value={r.type} onChange={e => up(i, 'type', e.target.value)}><option value="" />{opt.type.map(x => <option key={x}>{x}</option>)}</select></td>
              <td><select value={r.size} onChange={e => up(i, 'size', e.target.value)}><option value="">Mọi size</option>{opt.size.map(x => <option key={x}>{x}</option>)}</select></td>
              <td><input type="number" step="0.01" min="0" style={{ width: 70 }} value={r.base} onChange={e => up(i, 'base', e.target.value)} /></td>
              {IMG_ADDONS.map(k => <td key={k}><input type="number" step="0.01" min="0" style={{ width: 56 }} value={r.addons?.[k] ?? ''} onChange={e => upAdd(i, k, e.target.value)} /></td>)}
              <td><button className="sm" onClick={() => setRs(rs.filter((_, j) => j !== i))}>✕</button></td>
            </tr>))}
          {!rs.length && <tr><td colSpan={12} className="muted center">Chưa có quy tắc giá — Cost được nhập tay.</td></tr>}
        </tbody>
      </table>
      <div className="row-gap"><button className="sm" onClick={() => setRs([...rs, { ff: opt.ff[0] || '', type: opt.type[0] || '', size: '', base: '', addons: {} }])}>+ Thêm quy tắc</button><button className="sm primary" onClick={() => onSave(rs)}>Lưu bảng giá</button></div>
    </div>
  );
}
