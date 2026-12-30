import React, { useState } from 'react';
import { api } from '../api.js';
import { useData, Card, TeamTag, StatusChip, Field, when, Empty } from './common.jsx';
import { SheetChip } from './Teams.jsx';

export default function Integrations({ tab, status, go, notify, state, tick }) {
  const teams = useData('/api/mt/teams', [tick]).data;
  const cfg = useData('/api/mt/settings').data;
  const [quota, setQuota] = useState(null);
  const g = status?.google || {};
  const titles = { sheets: 'Google Sheets', drive: 'Google Drive', gmail: 'Gmail Connection' };
  return <div className="mt-page" data-testid={`integration-${tab}`}>
    <div className="page-h"><div><h1>{titles[tab] || 'Tích hợp'}</h1><div className="muted small">Một Google Account duy nhất (Gmail tổng) cho Gmail, Sheets và Drive của mọi Team.</div></div></div>
    <Card title="Google Account đang kết nối">
      <div className="kv"><span>Chế độ</span><span>{state.mode === 'demo' ? 'DEMO — không gọi Google thật' : 'LIVE'}</span>
        <span>Trạng thái</span><span>{state.mode === 'demo' ? '—' : g.connected ? <StatusChip kind="good">Đã kết nối</StatusChip> : <StatusChip kind="bad">Chưa kết nối</StatusChip>}</span>
        <span>Email (xác minh từ OAuth)</span><span>{g.email || '—'}</span><span>Quyền Google Sheets</span><span>{g.sheets_scope === null ? '—' : g.sheets_scope ? 'Có' : 'Thiếu — kết nối lại trong Settings'}</span>
        <span>Gmail đồng bộ gần nhất</span><span>{when(status?.last_gmail_sync?.at || status?.last_gmail_sync)}</span></div>
      <p className="small muted">Token và client secret không bao giờ hiển thị trên giao diện. Đổi/kết nối lại tài khoản trong <a href="/settings" onClick={e => { e.preventDefault(); go('/settings'); }}>Settings</a>.</p>
    </Card>
    {tab === 'gmail' && <Card title="Một Gmail tổng cho mọi Team">
      <ul className="small"><li>Một worker đọc Gmail duy nhất (không có worker riêng từng Team); mỗi email chỉ xử lý một lần (chống trùng theo Message ID, Attachment, PDF hash, Tracking).</li>
        <li>Account được nhận diện qua alias chuyển tiếp (Delivered-To / To / X-Original-To) và email iCloud nguồn — không dựa riêng vào alias.</li>
        <li>Email không xác định được Account → Needs Review, không gán Team bất kỳ.</li>
        <li>Cấu hình iCloud: Settings của iCloud Mail → Forwarding → chuyển tới alias của Account (vd. <span className="mono">{g.email ? g.email.replace('@', '+s001@') : 'gmailtong+s001@gmail.com'}</span>).</li></ul>
    </Card>}
    {tab === 'sheets' && <><Card title="Nơi ghi SAN PM theo Team">{!teams ? '…' : !teams.length ? <Empty>Chưa có Team</Empty> : <table className="tbl"><thead><tr><th>Team</th><th>Spreadsheet</th><th>Worksheet</th><th>Trạng thái</th><th>Auto Sync</th><th>Ghi thực tế</th><th /></tr></thead>
      <tbody>{teams.map(t => <tr key={t.id}><td><TeamTag code={t.code} color={t.color} /> {t.name}</td><td className="mono small">{t.sheet_spreadsheet_id ? t.sheet_spreadsheet_id.slice(0, 16) + '…' : '—'}</td><td>{t.sheet_name} {t.sheet_gid !== null ? `(GID ${t.sheet_gid})` : ''}</td><td><SheetChip t={t} /></td><td>{t.auto_sync ? 'Bật' : 'Tắt'}</td><td>{t.last_success ? when(t.last_success) : 'Chưa xác minh'}</td><td><button className="sm" onClick={() => go(`/teams/${t.id}`)}>Cấu hình</button></td></tr>)}</tbody></table>}
      <p className="small muted">Nơi ghi Order 2027 hiện tại vẫn hoạt động như cũ cho các đơn chưa thuộc Team có nơi ghi riêng — xem <a href="/orders-2027" onClick={e => { e.preventDefault(); go('/orders-2027'); }}>Order 2027</a>.</p></Card>
      <Card title="Quota Google Sheets (dùng chung mọi Team)">
        <p className="small">Một bộ giới hạn chung cho cùng tài khoản Google. Mặc định an toàn 45 đọc + 45 ghi mỗi phút; 429 → chờ theo Retry-After + jitter rồi thử lại.</p>
        {cfg && <div className="btnrow"><Field label="Đọc / phút"><input type="number" defaultValue={cfg.quota.read} onChange={e => setQuota(q => ({ ...(q || cfg.quota), read: e.target.value }))} /></Field>
          <Field label="Ghi / phút"><input type="number" defaultValue={cfg.quota.write} onChange={e => setQuota(q => ({ ...(q || cfg.quota), write: e.target.value }))} /></Field>
          <button disabled={!quota} onClick={async () => { try { await api.post('/api/mt/settings', quota); notify('Đã lưu quota'); } catch (e) { notify(e.message, 'error'); } }}>Lưu</button></div>}
      </Card></>}
    {tab === 'drive' && <Card title="Thư mục Drive theo Team">{!teams ? '…' : <table className="tbl"><thead><tr><th>Team</th><th>Trạng thái</th><th>Root folder</th><th>Upload Label / Mockup</th><th /></tr></thead>
      <tbody>{teams.map(t => <tr key={t.id}><td><TeamTag code={t.code} color={t.color} /> {t.name}</td><td>{t.drive_enabled && t.drive_root_id ? <StatusChip kind="good">Thư mục Team</StatusChip> : <StatusChip kind="neutral">Thư mục chung (cũ)</StatusChip>}</td><td className="mono small">{t.drive_root_id || '—'}</td><td>{t.upload_label ? 'Bật' : 'Tắt'} / {t.upload_mockup ? 'Bật' : 'Tắt'}</td>
        <td>{t.drive_url && <a className="btn sm" href={t.drive_url} target="_blank" rel="noopener noreferrer">Open</a>} <button className="sm" onClick={() => go(`/teams/${t.id}`)}>Cấu hình</button></td></tr>)}</tbody></table>}
      <p className="small muted">Cấu trúc đơn mới: POD MANAGEMENT/{'{TEAM_CODE} - {TEAM_NAME}'}/LABELS|MOCKUPS/YYYY/MM/YYYY-MM-DD/{'{ACCOUNT}'}/. Liên kết theo Folder ID (đổi tên vẫn giữ). Không di chuyển file cũ, không chia sẻ công khai, không thêm quyền cho Seller.</p></Card>}
  </div>;
}
