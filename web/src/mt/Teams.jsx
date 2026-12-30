import React, { useState } from 'react';
import { api } from '../api.js';
import { useData, qs, Kpi, Card, Drawer, Field, Toggle, Steps, TeamTag, StatusChip, Icon, money, num, pct, when, Empty, TEAM_COLORS, BarChart, SyncBadge } from './common.jsx';

const SHEET_ST = { unconfigured: ['neutral', 'Chưa cấu hình'], unchecked: ['warn', 'Chưa kiểm tra'], failed: ['bad', 'Kiểm tra lỗi'], checked: ['info', 'Đã kiểm tra — chờ xác nhận'], active: ['good', 'Đang dùng'], paused: ['bad', 'Tạm dừng'] };
export function sheetState(t) { const c = t.sheet_check; return !t.sheet_spreadsheet_id ? 'unconfigured' : t.paused ? 'paused' : t.dest_active ? 'active' : c?.ok ? 'checked' : c ? 'failed' : 'unchecked'; }
export const SheetChip = ({ t }) => { const [k, l] = SHEET_ST[sheetState(t)]; return <StatusChip kind={k}>{l}</StatusChip>; };

const connName = (conns, id) => (conns || []).find(c => c.id === id)?.display_name || (id ? id : '—');
export function TeamsPage({ notify, go, tick, refreshStatus, state, status }) {
  const conns = status?.connections || [];
  const isDemo = state?.mode === 'demo';
  const [view, setView] = useState(() => localStorage.getItem('pc.teamsView') || 'table');
  const [archived, setArchived] = useState(false);
  const { data, reload } = useData(`/api/mt/teams?archived=${archived ? 1 : 0}`, [tick]);
  const [edit, setEdit] = useState(null);
  const act = async (fn, msg) => { try { await fn(); if (msg) notify(msg); reload(); refreshStatus?.(); } catch (e) { notify(e.message, 'error'); } };
  return <div className="mt-page" data-testid="teams-page">
    <div className="page-h"><div><h1>Teams</h1><div className="muted small">Mỗi Team có Google Sheets (SAN PM) và thư mục Drive riêng. Thêm Team mới bất kỳ lúc nào — không giới hạn số lượng.</div></div><div className="grow" />
      <label className="small"><input type="checkbox" checked={archived} onChange={e => setArchived(e.target.checked)} /> Hiện Team đã archive</label>
      <div className="seg"><button className={view === 'table' ? 'on' : ''} onClick={() => { setView('table'); localStorage.setItem('pc.teamsView', 'table'); }}>Bảng</button><button className={view === 'card' ? 'on' : ''} onClick={() => { setView('card'); localStorage.setItem('pc.teamsView', 'card'); }}>Thẻ</button></div>
      <button className="primary" onClick={() => setEdit({})} data-testid="add-team"><Icon name="plus" />Thêm Team</button></div>
    <MigrationBox notify={notify} onDone={() => { reload(); refreshStatus?.(); }} />
    {!data ? <div className="muted">Đang tải…</div> : !data.length ? <Card><Empty>Chưa có Team nào. Bấm <b>Thêm Team</b> hoặc dùng <b>Migration Preview</b> ở trên để tạo từ dữ liệu cũ.</Empty>{isDemo && <p className="center"><button onClick={() => act(() => api.post('/api/mt/demo/seed'), 'Đã tạo dữ liệu Demo 8 Team')} data-testid="demo-seed">Tạo dữ liệu Demo 8 Team (hư cấu)</button></p>}</Card> :
      view === 'card' ? <div className="cards">{data.map(t => <div key={t.id} className="tcard" style={{ borderTopColor: t.color }} onClick={() => go(`/teams/${t.id}`)}>
        <div className="tcard-h"><TeamTag code={t.code} color={t.color} /><b>{t.name}</b><div className="grow" />{t.status !== 'active' && <StatusChip kind="neutral">{t.status === 'archived' ? 'Archived' : 'Tạm dừng'}</StatusChip>}</div>
        <div className="muted small">Leader: {t.leader || '—'}</div>
        <div className="tcard-s"><span><b>{t.sellers}</b> Sellers</span><span><b>{t.accounts}</b> Accounts</span><span><b>{t.orders_today}</b> hôm nay</span><span><b>{t.orders_month}</b> tháng này</span></div>
        <div className="tcard-s"><SheetChip t={t} /><StatusChip kind={t.auto_sync ? 'good' : 'neutral'}>Auto Sync {t.auto_sync ? 'bật' : 'tắt'}</StatusChip>{t.failed_jobs > 0 && <StatusChip kind="bad">{t.failed_jobs} lỗi</StatusChip>}</div>
      </div>)}</div> :
      <Card><div className="tbl-wrap"><table className="tbl" data-testid="teams-table">
        <thead><tr><th>Team</th><th>Leader</th><th className="num">Sellers</th><th className="num">Accounts</th><th className="num">Hôm nay</th><th className="num">Tháng này</th><th className="num">Tổng Earning</th><th>Gmail</th><th>Drive conn.</th><th>Sheets conn.</th><th>Google Sheets</th><th>Drive</th><th>Auto Sync</th><th className="num">Chờ</th><th className="num">Lỗi</th><th>Sync gần nhất</th><th /></tr></thead>
        <tbody>{data.map(t => <tr key={t.id} className="click" onClick={() => go(`/teams/${t.id}`)}>
          <td><TeamTag code={t.code} color={t.color} /> <b>{t.name}</b>{t.status !== 'active' && <span className="muted small"> ({t.status === 'archived' ? 'archived' : 'tạm dừng'})</span>}</td>
          <td>{t.leader || '—'}</td><td className="num">{t.sellers}</td><td className="num">{t.accounts}</td><td className="num">{t.orders_today}</td><td className="num">{t.orders_month}</td><td className="num">{money(t.earning_total)}</td>
          <td className="small">{connName(conns, t.gmail_connection_id)}</td><td className="small">{connName(conns, t.drive_connection_id)}</td><td className="small">{connName(conns, t.sheets_connection_id)}</td>
          <td><SheetChip t={t} /></td><td>{t.drive_enabled && t.drive_root_id ? <StatusChip kind="good">Thư mục Team</StatusChip> : <StatusChip kind="neutral">Thư mục chung</StatusChip>}</td>
          <td>{t.auto_sync ? <StatusChip kind="good">Bật</StatusChip> : <StatusChip kind="neutral">Tắt</StatusChip>}</td>
          <td className="num">{t.pending_jobs}</td><td className="num">{t.failed_jobs}</td><td className="small">{when(t.last_success)}</td>
          <td className="nowrap" onClick={e => e.stopPropagation()}>
            <button className="sm" onClick={() => setEdit(t)}>Sửa</button>
            {t.sheet_url && <a className="btn sm" href={t.sheet_url} target="_blank" rel="noopener noreferrer">Sheet</a>}
          </td></tr>)}</tbody></table></div></Card>}
    {edit && <TeamForm conns={conns} team={edit} onClose={() => setEdit(null)} onSaved={t => { setEdit(null); reload(); refreshStatus?.(); if (!edit.id) go(`/teams/${t.id}`); }} notify={notify} />}
    <div className="muted small" style={{ marginTop: 8 }}>{act && ''}</div>
  </div>;
}

function MigrationBox({ notify, onDone }) {
  const [open, setOpen] = useState(false); const [pv, setPv] = useState(null); const [sel, setSel] = useState(null);
  const load = async () => { try { const p = await api.get('/api/mt/migration/preview'); setPv(p); setSel(new Set(p.teams.filter(t => !t.exists).map(t => t.name))); setOpen(true); } catch (e) { notify(e.message, 'error'); } };
  const apply = async () => {
    if (!confirm(`Tạo Team/Seller và gán Account cho ${sel.size} Team đã chọn theo dữ liệu hiện có?\n\nKhông đổi trạng thái đồng bộ, không đẩy lại đơn cũ, không kích hoạt nơi ghi mới.`)) return;
    try { const r = await api.post('/api/mt/migration/apply', { confirm: true, teams: [...sel] }); notify(`Đã tạo ${r.teams} Team, ${r.sellers} Seller, gán ${r.accounts} Account, gắn Team cho ${r.orders} đơn cũ`); setOpen(false); onDone(); } catch (e) { notify(e.message, 'error'); }
  };
  if (!open) return <div className="mig-bar"><Icon name="alert" /><span>Chuyển dữ liệu Account/Seller/Team cũ sang mô hình Multi-Team</span><div className="grow" /><button onClick={load} data-testid="migration-preview">Migration Preview</button></div>;
  return <Card title="Migration Preview — dữ liệu hiện có" extra={<button className="sm" onClick={() => setOpen(false)}>Đóng</button>} testid="migration-box">
    <div className="kpis sm">
      <Kpi label="Account" value={num(pv.accounts)} /><Kpi label="Seller (theo tên)" value={num(pv.sellers)} /><Kpi label="Team phát hiện" value={num(pv.teams.length)} />
      <Kpi label="Order" value={num(pv.orders)} /><Kpi label="Đơn đã đồng bộ" value={num(pv.synced)} /><Kpi label="Account chưa có Team" value={num(pv.noTeam.length)} /><Kpi label="Đã có mapping" value={num(pv.alreadyMapped)} />
    </div>
    <p className="small">Đề xuất chỉ dựa trên cột Team/Seller đã lưu của từng Account. Account không có Team → nhóm <b>Chưa phân Team</b>. Đơn cũ chỉ được gắn Team khi Team của đơn trùng với Team của Account nguồn.</p>
    <table className="tbl"><thead><tr><th /><th>Team đề xuất</th><th>Code</th><th>Sellers</th><th className="num">Accounts</th><th>Trạng thái</th></tr></thead>
      <tbody>{pv.teams.map(t => <tr key={t.name}><td><input type="checkbox" checked={sel.has(t.name)} disabled={t.exists} onChange={e => { const s = new Set(sel); e.target.checked ? s.add(t.name) : s.delete(t.name); setSel(s); }} /></td>
        <td><b>{t.name}</b></td><td className="mono">{t.code}</td><td className="small">{t.sellers.map(s => `${s.name} (${s.accounts})`).join(', ') || '—'}</td><td className="num">{t.accounts}</td><td>{t.exists ? <StatusChip kind="good">Đã có</StatusChip> : <StatusChip kind="info">Sẽ tạo</StatusChip>}</td></tr>)}</tbody></table>
    {pv.ambiguous.length > 0 && <p className="small">Account có Team nhưng chưa có Seller: {pv.ambiguous.join(', ')}</p>}
    {pv.noTeam.length > 0 && <p className="small">Chưa phân Team: {pv.noTeam.join(', ')}</p>}
    <p className="small">Order theo Team cũ: {pv.orderTeams.map(o => `${o.team || '(trống)'}: ${o.n} (khớp Account: ${o.verified})`).join(' · ')}</p>
    <p className="small">Nơi ghi Order 2027 hiện tại: <span className="mono">{pv.destinations.order2027?.spreadsheet_id}</span> · {pv.destinations.order2027?.sheet} (GID {pv.destinations.order2027?.gid}) · Auto Sync {pv.destinations.order2027?.auto_sync ? 'bật' : 'tắt'} — <b>giữ nguyên</b>.</p>
    <button className="primary" disabled={!sel.size} onClick={apply} data-testid="migration-apply">Áp dụng cho {sel.size} Team</button>
  </Card>;
}

export function TeamForm({ team, onClose, onSaved, notify, conns = [] }) {
  const isNew = !team.id;
  const [f, setF] = useState(() => ({ code: '', name: '', leader: '', color: TEAM_COLORS[0], description: '', status: 'active', sheet_url: team.sheet_spreadsheet_id ? `https://docs.google.com/spreadsheets/d/${team.sheet_spreadsheet_id}/edit#gid=${team.sheet_gid ?? ''}` : '',
    sheet_gid: team.sheet_gid ?? '', sheet_name: 'SAN PM', sheet_team_value: '', drive_enabled: false, drive_root_id: '', drive_label_id: '', drive_mockup_id: '', upload_label: true, upload_mockup: true,
    intake_enabled: true, sync_enabled: true, retry_max: 8, warn_pending_minutes: 30, notes: '', ...Object.fromEntries(Object.entries(team).filter(([, v]) => v !== null && v !== undefined)) }));
  const [busy, setBusy] = useState(false); const [shared, setShared] = useState(false);
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const idFromUrl = (f.sheet_url.match(/\/spreadsheets\/d\/([\w-]{20,100})/) || [])[1] || (/^[\w-]{20,100}$/.test(f.sheet_url.trim()) ? f.sheet_url.trim() : '');
  const save = async () => {
    setBusy(true);
    try {
      const body = { code: f.code, name: f.name, leader: f.leader, color: f.color, description: f.description, status: f.status, sheet_name: f.sheet_name, sheet_team_value: f.sheet_team_value || f.name,
        drive_enabled: f.drive_enabled, drive_root_id: f.drive_root_id || null, drive_label_id: f.drive_label_id || null, drive_mockup_id: f.drive_mockup_id || null, upload_label: f.upload_label, upload_mockup: f.upload_mockup,
        intake_enabled: f.intake_enabled, sync_enabled: f.sync_enabled, retry_max: f.retry_max, warn_pending_minutes: f.warn_pending_minutes, notes: f.notes, allow_shared_destination: shared,
        ...(conns.length ? { gmail_connection_id: f.gmail_connection_id || null, drive_connection_id: f.drive_connection_id || null, sheets_connection_id: f.sheets_connection_id || null, drive_folder_name: f.drive_folder_name || null } : {}) };
      if (f.sheet_url) { body.sheet_url = f.sheet_url; body.sheet_gid = f.sheet_gid === '' ? null : Number(f.sheet_gid); } else body.sheet_spreadsheet_id = null;
      const t = isNew ? await api.post('/api/mt/teams', body) : await api.patch(`/api/mt/teams/${team.id}`, body);
      notify(isNew ? `Đã tạo Team ${t.code}` : `Đã lưu Team ${t.code}`); onSaved(t);
    } catch (e) { notify(e.message, 'error'); } finally { setBusy(false); }
  };
  return <Drawer title={isNew ? 'Thêm Team' : `Sửa Team ${team.code}`} onClose={onClose} width={620} testid="team-form"
    footer={<><div className="grow" /><button onClick={onClose}>Hủy</button><button className="primary" disabled={busy || !f.name || !f.code} onClick={save} data-testid="team-save">{isNew ? 'Tạo Team' : 'Lưu'}</button></>}>
    <h4>A. Thông tin chung</h4>
    <div className="form2">
      <Field label="Team Name *"><input value={f.name} onChange={e => set('name', e.target.value)} data-testid="team-name" /></Field>
      <Field label="Team Code *" hint="Chữ, số, - _ (vd. NVX)"><input value={f.code} onChange={e => set('code', e.target.value.toUpperCase())} data-testid="team-code" /></Field>
      <Field label="Team Leader"><input value={f.leader} onChange={e => set('leader', e.target.value)} /></Field>
      <Field label="Team Color"><div className="colors">{TEAM_COLORS.map(c => <button key={c} type="button" className={'cdot' + (f.color === c ? ' on' : '')} style={{ background: c }} onClick={() => set('color', c)} aria-label={c} />)}<input type="color" value={f.color} onChange={e => set('color', e.target.value)} /></div></Field>
      <Field label="Description" wide><textarea rows={2} value={f.description} onChange={e => set('description', e.target.value)} /></Field>
      <Field label="Trạng thái"><select value={f.status} onChange={e => set('status', e.target.value)}><option value="active">Active</option><option value="inactive">Inactive</option></select></Field>
    </div>
    {conns.length > 0 && <><h4>Google Connections</h4>
    <div className="form2">
      {[['gmail_connection_id', 'Gmail nhận đơn'], ['drive_connection_id', 'Google Drive'], ['sheets_connection_id', 'Google Sheets']].map(([k, l]) => <Field key={k} label={l}><select value={f[k] || ''} onChange={e => set(k, e.target.value)} data-testid={'team-' + k}>
        <option value="">— Gmail cũ (mặc định) —</option>{conns.map(c => <option key={c.id} value={c.id}>{c.display_name} ({c.email})</option>)}</select></Field>)}
      <Field label="Tên thư mục Drive" hint="Trong POD MANAGEMENT của Drive đã chọn, vd. Team Đức"><input value={f.drive_folder_name || ''} onChange={e => set('drive_folder_name', e.target.value)} /></Field>
      {!isNew && f.gmail_connection_id !== (team.gmail_connection_id || '') && <Field label="Lưu ý" wide><span className="small muted">Đổi Gmail của Team chỉ áp dụng cho email MỚI; đơn cũ giữ nguyên. Cần đổi iCloud Rule của các Account tương ứng.</span></Field>}
    </div></>}
    <h4>B. Google Sheets (template SAN PM)</h4>
    <div className="form2">
      <Field label="Spreadsheet URL" wide hint={idFromUrl ? <>Spreadsheet ID: <span className="mono">{idFromUrl}</span></> : 'Dán link Google Sheets của Team'}><input value={f.sheet_url} onChange={e => { set('sheet_url', e.target.value); const g = e.target.value.match(/[#&?]gid=(\d+)/); if (g) set('sheet_gid', g[1]); }} placeholder="https://docs.google.com/spreadsheets/d/…/edit#gid=…" data-testid="team-sheet-url" /></Field>
      <Field label="Worksheet" hint="Luôn là SAN PM"><input value={f.sheet_name} onChange={e => set('sheet_name', e.target.value)} /></Field>
      <Field label="Worksheet GID" hint="Để trống → tự tìm worksheet SAN PM khi Test Connection"><input value={f.sheet_gid} onChange={e => set('sheet_gid', e.target.value.replace(/\D/g, ''))} /></Field>
      <Field label="Giá trị cột C (Team)" hint="Đúng như dropdown trong file của Team, vd. NovaX hoặc Team Đức"><input value={f.sheet_team_value} placeholder={f.name} onChange={e => set('sheet_team_value', e.target.value)} /></Field>
      {!isNew && <Field label="Đổi nơi ghi"><span className="small muted">Đổi URL/GID → phải Test Connection và xác nhận lại; Auto Sync tự tắt.</span></Field>}
    </div>
    <label className="small"><input type="checkbox" checked={shared} onChange={e => setShared(e.target.checked)} /> Cho phép dùng chung nơi ghi với Team khác (xác nhận quản trị đặc biệt)</label>
    <h4>C. Google Drive</h4>
    <div className="form2">
      <Toggle checked={f.drive_enabled} onChange={v => set('drive_enabled', v)} label="Lưu file đơn mới vào thư mục riêng của Team" />
      <span className="small muted">Tắt → giữ thư mục chung hiện tại (POD MANAGEMENT/LABELS…). File cũ không bị di chuyển.</span>
      <Field label="Team root folder (URL hoặc Folder ID)"><input value={f.drive_root_id || ''} onChange={e => set('drive_root_id', e.target.value)} /></Field>
      <Field label="Label folder (tuỳ chọn)"><input value={f.drive_label_id || ''} onChange={e => set('drive_label_id', e.target.value)} /></Field>
      <Field label="Mockup folder (tuỳ chọn)"><input value={f.drive_mockup_id || ''} onChange={e => set('drive_mockup_id', e.target.value)} /></Field>
      <div><Toggle checked={f.upload_label} onChange={v => set('upload_label', v)} label="Upload Label" /><Toggle checked={f.upload_mockup} onChange={v => set('upload_mockup', v)} label="Upload Mockup" /></div>
    </div>
    <h4>D. Cấu hình nâng cao</h4>
    <div className="form2">
      <Toggle checked={f.intake_enabled} onChange={v => set('intake_enabled', v)} label="Order processing enabled" />
      <Toggle checked={f.sync_enabled} onChange={v => set('sync_enabled', v)} label="Sync enabled" />
      <Field label="Số lần retry tối đa"><input type="number" value={f.retry_max} onChange={e => set('retry_max', e.target.value)} /></Field>
      <Field label="Cảnh báo khi đơn chờ quá (phút)"><input type="number" value={f.warn_pending_minutes} onChange={e => set('warn_pending_minutes', e.target.value)} /></Field>
      <Field label="Notes" wide><textarea rows={2} value={f.notes} onChange={e => set('notes', e.target.value)} /></Field>
    </div>
    <p className="small muted">Mỗi Team chọn Google Account riêng cho Gmail / Drive / Sheets (trang Google Connections). Để trống = Google Account cũ đang vận hành.</p>
  </Drawer>;
}

const TABS = [['overview', 'Overview'], ['orders', 'Orders'], ['sellers', 'Sellers'], ['accounts', 'Accounts'], ['sheets', 'Google Sheets'], ['drive', 'Google Drive'], ['history', 'Sync History'], ['settings', 'Settings']];
export function TeamDetail({ id, notify, go, filter, tick, refreshStatus, status }) {
  const [tab, setTab] = useState('overview');
  const { data, reload, err } = useData(`/api/mt/teams/${id}?${qs({ range: filter.range, from: filter.from, to: filter.to })}`, [tick]);
  const [edit, setEdit] = useState(false);
  if (err) return <div className="pad err">{err}</div>;
  if (!data) return <div className="pad muted">Đang tải…</div>;
  const t = data.team; const k = data.overview.kpis;
  const act = async (fn, msg) => { try { const r = await fn(); if (msg) notify(typeof msg === 'function' ? msg(r) : msg); reload(); refreshStatus?.(); return r; } catch (e) { notify(e.message, 'error'); } };
  return <div className="mt-page" data-testid="team-detail">
    <div className="page-h"><button className="sm" onClick={() => go('/teams')}>‹ Teams</button><TeamTag code={t.code} color={t.color} /><h1>{t.name}</h1><SheetChip t={t} />
      {t.status === 'archived' && <StatusChip kind="neutral">Archived</StatusChip>}<div className="grow" />
      {t.sheet_url && <a className="btn" href={t.sheet_url} target="_blank" rel="noopener noreferrer"><Icon name="sheet" />Mở Google Sheet</a>}
      {t.drive_url && <a className="btn" href={t.drive_url} target="_blank" rel="noopener noreferrer"><Icon name="drive" />Mở Drive</a>}
      <button onClick={() => setEdit(true)}>Sửa Team</button></div>
    {t.paused && <div className="alert bad">Đồng bộ của Team đang tạm dừng: {t.paused} <button className="sm" onClick={() => act(() => api.post(`/api/mt/teams/${id}/resume`), 'Đã tiếp tục')}>Tiếp tục</button></div>}
    <div className="tabs">{TABS.map(([k2, l]) => <button key={k2} className={tab === k2 ? 'on' : ''} onClick={() => setTab(k2)}>{l}</button>)}</div>
    {tab === 'overview' && <>
      <div className="kpis">
        <Kpi label="Tổng Order (kỳ)" value={num(k.orders)} prev={k.prev?.orders} /><Kpi label="Tổng Earning" value={money(k.earning)} /><Kpi label="Seller" value={num(data.sellers.length)} /><Kpi label="Account" value={num(data.accounts.length)} />
        <Kpi kind="good" label="Đơn đã đồng bộ" value={num(k.synced)} /><Kpi kind="bad" label="Đơn thất bại" value={num(k.failed)} /><Kpi kind="warn" label="Đang chờ" value={num(k.pending)} />
      </div>
      <div className="grid2"><Card title="Orders theo ngày"><BarChart data={data.overview.days} value={d => d.orders} label={d => d.d.slice(8, 10) + '/' + d.d.slice(5, 7)} color={t.color} /></Card>
        <Card title="Xếp hạng Seller"><SellerRank rows={data.sellers} /></Card></div>
    </>}
    {tab === 'orders' && <Card><p className="small">Danh sách đầy đủ ở All Orders (đã lọc theo Team này).</p><button onClick={() => go(`/all-orders?team=${id}`)}>Mở All Orders — Team {t.code}</button></Card>}
    {tab === 'sellers' && <Card title="Sellers"><SellerRank rows={data.sellers} /></Card>}
    {tab === 'accounts' && <Card title={`Accounts (${data.accounts.length})`} extra={<button className="sm" onClick={() => go(`/accounts?team=${id}`)}>Quản lý</button>}>
      <table className="tbl"><thead><tr><th>Account</th><th>Seller</th><th>Trạng thái</th><th>Email gần nhất</th></tr></thead><tbody>{data.accounts.map(a => <tr key={a.id}><td><b>{a.acc_name}</b></td><td>{a.seller || '—'}</td><td>{a.enabled ? 'Đang bật' : 'Tạm dừng'}</td><td className="small">{when(a.last_received_at)}</td></tr>)}</tbody></table></Card>}
    {tab === 'sheets' && <SheetsTab t={t} id={id} act={act} legacySame={data.legacy_same_dest} />}
    {tab === 'drive' && <DriveTab t={t} id={id} act={act} />}
    {tab === 'history' && <Card title="Sync History">{!data.history.length ? <Empty /> : <table className="tbl"><thead><tr><th>Thời gian</th><th>Sự kiện</th><th>Kết quả</th><th>Đơn</th><th>Chi tiết</th></tr></thead>
      <tbody>{data.history.map(h => <tr key={h.id}><td className="small nowrap">{when(h.at)}</td><td>{h.action}</td><td>{h.result === 'ok' ? '✓' : <span className="err">✗ {h.error_code || ''}</span>}</td><td>{h.order_id || ''}</td><td className="small muted">{h.details?.slice(0, 160)}</td></tr>)}</tbody></table>}</Card>}
    {tab === 'settings' && <Card title="Thao tác">
      <div className="btnrow">
        {t.intake_enabled ? <button onClick={() => act(() => api.patch(`/api/mt/teams/${id}`, { intake_enabled: false }), 'Đã tạm dừng nhận đơn (đơn vẫn được lưu, không ghi Sheet)')}>Tạm dừng nhận đơn</button> : <button onClick={() => act(() => api.patch(`/api/mt/teams/${id}`, { intake_enabled: true }), 'Đã bật nhận đơn')}>Bật nhận đơn</button>}
        {t.sync_enabled ? <button onClick={() => act(() => api.patch(`/api/mt/teams/${id}`, { sync_enabled: false }), 'Đã tạm dừng đồng bộ — đơn vẫn lưu trong hàng chờ')} data-testid="pause-sync">Tạm dừng đồng bộ</button> : <button onClick={() => act(() => api.post(`/api/mt/teams/${id}/resume`), 'Đã tiếp tục')}>Tiếp tục hoạt động</button>}
        <button onClick={() => act(() => api.post(`/api/mt/teams/${id}/retry-failed`), r => `Đã đưa ${r.queued} đơn vào hàng chờ`)}>Retry Failed Orders</button>
        {t.status !== 'archived' && <button className="danger" onClick={() => confirm(`Archive Team ${t.code}? Team đã có đơn sẽ không bị xoá.`) && act(() => api.post(`/api/mt/teams/${id}/archive`), 'Đã archive')}>Archive Team</button>}
      </div>
      <p className="small muted">Tạm dừng đồng bộ không bỏ qua email và không mất đơn — đơn vẫn được lưu và ở trong hàng chờ.</p>
    </Card>}
    {edit && <TeamForm conns={status?.connections || []} team={t} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); refreshStatus?.(); }} notify={notify} />}
  </div>;
}
function SellerRank({ rows }) {
  if (!rows.length) return <Empty>Chưa có Seller</Empty>;
  return <table className="tbl"><thead><tr><th>#</th><th>Seller</th><th className="num">Orders</th><th className="num">Earning</th><th className="num">Accounts</th><th className="num">Sync OK</th></tr></thead>
    <tbody>{rows.map((s, i) => <tr key={s.id}><td>{i + 1}</td><td><b>{s.name}</b> <span className="muted small">{s.code}</span></td><td className="num">{num(s.orders)}</td><td className="num">{money(s.earning)}</td><td className="num">{s.accounts}</td><td className="num">{pct(s.rate)}</td></tr>)}</tbody></table>;
}
function SheetsTab({ t, id, act, legacySame }) {
  const [preview, setPreview] = useState(null); const [busy, setBusy] = useState('');
  const chk = t.sheet_check;
  const run = async (k, fn) => { setBusy(k); try { return await fn(); } finally { setBusy(''); } };
  return <Card title="Google Sheets — SAN PM của Team" testid="team-sheets">
    {!t.sheet_spreadsheet_id ? <Empty>Chưa nhập Spreadsheet URL — bấm "Sửa Team".</Empty> : <>
      <div className="kv"><span>Spreadsheet ID</span><span className="mono">{t.sheet_spreadsheet_id}</span><span>Worksheet</span><span>{t.sheet_name} (GID {t.sheet_gid ?? 'chưa xác định'})</span><span>Giá trị cột C</span><span>{t.sheet_team_value || t.name}</span>
        <span>Xác nhận nơi ghi</span><span>{t.dest_active ? `Đã xác nhận ${when(t.confirmed_at)}` : 'Chưa'}</span><span>Auto Sync</span><span>{t.auto_sync ? `Bật — chỉ đơn tạo sau ${when(t.activation_at)}` : 'Tắt'}</span>
        <span>Ghi thực tế</span><span>{t.last_success ? `Đã xác minh (lần cuối ${when(t.last_success)})` : 'Chưa xác minh ghi thực tế'}</span></div>
      {legacySame && <div className="alert info">File này cũng là nơi ghi Order 2027 hiện tại. Hai module dùng chung bản ghi đồng bộ và một khoá ghi → một đơn không bao giờ bị ghi hai lần.</div>}
      <div className="btnrow">
        <button disabled={!!busy} onClick={() => run('test', () => act(() => api.post(`/api/mt/teams/${id}/test`), r => (r.ok ? 'Kết nối hợp lệ (chỉ đọc, không ghi thử)' : 'Kiểm tra có lỗi — xem chi tiết')))} data-testid="team-test">{busy === 'test' ? 'Đang kiểm tra…' : 'Test Connection (chỉ đọc)'}</button>
        <button disabled={!!busy || !t.has_template} onClick={() => run('pv', async () => { try { setPreview(await api.post(`/api/mt/teams/${id}/preview`, {})); } catch (e) { alert(e.message); } })}>Preview Mapping</button>
        {t.mapping_note && !t.mapping_confirmed_at && <div className="alert warn" data-testid="mapping-note">⚠ {t.mapping_note} <button className="sm" onClick={() => confirm('Xác nhận mapping: ' + t.mapping_note + '?') && act(() => api.post(`/api/mt/teams/${id}/confirm-mapping`), 'Đã xác nhận mapping')}>Xác nhận mapping</button></div>}
        {!t.dest_active && <button className="primary" disabled={!chk?.ok} onClick={() => confirm('Xác nhận dùng file này làm nơi ghi của Team?\nTừ lúc này đơn của Team chỉ ghi vào file này (không ghi vào nơi ghi Order 2027 cũ).') && act(() => api.post(`/api/mt/teams/${id}/confirm`), 'Đã xác nhận nơi ghi')} data-testid="team-confirm">Xác nhận nơi ghi</button>}
        {t.dest_active && <Toggle checked={t.auto_sync} label="Auto Sync (chỉ đơn mới)" testid="team-auto" onChange={on => (!on || confirm('Bật Auto Sync cho Team? Chỉ đơn tạo SAU thời điểm bật lần đầu được tự ghi; đơn lịch sử không bị đẩy.')) && act(() => api.post(`/api/mt/teams/${id}/auto-sync`, { on }), on ? 'Đã bật Auto Sync' : 'Đã tắt Auto Sync')} />}
      </div>
      {chk && <><h4>Kết quả kiểm tra {when(chk.at)}</h4>
        <div className="kv"><span>Có quyền đọc</span><span>{chk.canRead ? '✓ Có' : '✗ Không'}</span><span>Quyền chỉnh sửa (metadata)</span><span>{chk.canEditMeta === null ? 'Chưa xác định được' : chk.canEditMeta ? '✓ Có' : '✗ Bị vùng bảo vệ chặn'}</span>
          <span>Template hợp lệ</span><span>{chk.templateOk ? '✓ Hợp lệ' : '✗ Chưa hợp lệ'}</span><span>Đã xác minh ghi thực tế</span><span>{t.last_success ? '✓ Đã xác minh' : 'Chưa'}</span></div>
        <Steps steps={chk.steps} />
        {chk.findings?.length > 0 && <details><summary className="small">Ghi chú mẫu ({chk.findings.length})</summary><ul className="small">{chk.findings.map((x, i) => <li key={i}>{x}</li>)}</ul></details>}
        {chk.steps?.some(s => !s.ok && /quyền đọc/.test(s.name)) && <div className="alert warn">Google Account đang kết nối chưa có quyền với file này. Mở file → Share → thêm đúng email Google đang kết nối (xem ở Gmail Connection) với quyền <b>Editor</b>, rồi Test Connection lại.</div>}
      </>}
      {preview && <><h4>Preview dữ liệu sẽ ghi (không ghi gì)</h4>{!preview.plans.length ? <Empty>Không có đơn mới của Team để xem trước</Empty> : preview.plans.map(p => <div key={p.orderId} className="pv">
        <b>Đơn STT {p.stt}</b> {p.blocking?.length ? <span className="err">— {p.blocking.join('; ')}</span> : null}
        {p.items.map((it, i) => <div key={i} className="small">Dòng {it.row ?? '?'}: {it.cells.filter(c => c.category === 'write').map(c => `${c.letter}=${String(c.value ?? '').slice(0, 40)}`).join(' · ')}</div>)}
      </div>)}</>}
    </>}
  </Card>;
}
function DriveTab({ t, id, act }) {
  return <Card title="Google Drive của Team">
    <div className="kv"><span>Trạng thái</span><span>{t.drive_enabled && t.drive_root_id ? 'Đơn mới lưu vào thư mục Team' : 'Đang dùng thư mục chung (cấu trúc cũ)'}</span>
      <span>Root folder</span><span className="mono">{t.drive_root_id || '—'}</span><span>LABELS</span><span className="mono">{t.drive_label_id || '—'}</span><span>MOCKUPS</span><span className="mono">{t.drive_mockup_id || '—'}</span>
      <span>Upload Label / Mockup</span><span>{t.upload_label ? 'Bật' : 'Tắt'} / {t.upload_mockup ? 'Bật' : 'Tắt'}</span>
      <span>Thư mục nằm trên Google Account</span><span data-testid="team-folder-conn">{t.drive_folder_connection_id || (t.drive_root_id ? 'chưa xác định' : '—')}</span></div>
    <p className="small">Thư mục luôn được tạo trên Drive của Google Account nhận label của Team (connection Drive của Team). Nếu chưa có, hệ thống tự tạo khi nhận đơn đầu tiên.</p>
    <p className="small">Cấu trúc đơn mới: POD MANAGEMENT/{t.code} - {t.name}/LABELS/YYYY/MM/YYYY-MM-DD/ACCOUNT/. File cũ và URL cũ giữ nguyên. Hệ thống không chia sẻ công khai và không thêm quyền cho Seller.</p>
    <div className="btnrow">
      <button onClick={() => confirm(`Tạo (hoặc tìm lại) thư mục cho Team ${t.code} trên Google Drive của Account nhận label của Team?\n\nChỉ tạo thư mục, không upload file, không chia sẻ.`) && act(() => api.post(`/api/mt/teams/${id}/drive-folders`, { confirm: true }), 'Đã tạo/tìm thấy thư mục Team — bật "Lưu file vào thư mục Team" trong Sửa Team')}>Tạo cấu trúc thư mục Team</button>
      {t.drive_url && <a className="btn" href={t.drive_url} target="_blank" rel="noopener noreferrer">Open Folder</a>}
    </div>
  </Card>;
}
export { SyncBadge };
