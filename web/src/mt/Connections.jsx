// Google Connections: mỗi Google Account là một card (Gmail / Drive / Sheets / OAuth độc lập). Không bao giờ hiển thị token.
import React, { useState } from 'react';
import { api } from '../api.js';
import { useData, Card, Drawer, Field, Icon, StatusChip, Kpi, num, when, Empty, Steps } from './common.jsx';

const ST = { connected: ['good', 'Đã kết nối'], not_connected: ['neutral', 'Chưa kết nối'], error: ['bad', 'Lỗi'], ok: ['good', 'OK'], demo: ['info', 'Demo'], scope: ['info', 'Có quyền'] };
const chip = v => { const [k, l] = ST[v] || ['neutral', v || 'Chưa kiểm tra']; return <StatusChip kind={k}>{l}</StatusChip>; };
const gb = b => (b ? (Number(b) / 1024 ** 3).toFixed(1) + ' GB' : '—');

const SVC_T = { connected: ['ok', '✓ Connected'], ok: ['ok', '✓ Connected'], scope: ['ok', '✓ Connected'], demo: ['muted', '– Demo'], permission_missing: ['bad', '✗ Permission Missing'], scope_missing: ['bad', '✗ Scope Missing'], api_disabled: ['bad', '✗ API Disabled'], auth_failed: ['bad', '✗ Authentication Failed'], not_configured: ['muted', '– Not Configured'], not_tested: ['muted', '– Not Tested'], scope_limited: ['warn', '! Giới hạn drive.file'], error: ['bad', '✗ Lỗi'] };
const SVC = v => SVC_T[v] || ['muted', '– Not Tested'];
const askEmail = (action, c) => { const e = c.verified_email || c.expected_email; const v = prompt(`${action} — tác động tới Google Account:\n\n${e}\n\nGõ lại đúng email này để xác nhận:`); if (v == null) return null; if (v.trim().toLowerCase() !== e.toLowerCase()) { alert('Email không khớp — đã huỷ, không thay đổi gì.'); return null; } return v.trim(); };
const dotOf = c => (c.oauth_status === 'connected' ? 'ok' : c.oauth_status === 'error' ? 'bad' : 'off');

export default function ConnectionsPage({ notify, go, tick }) {
  const { data, reload } = useData('/api/connections', [tick]);
  const [add, setAdd] = useState(false); const [scan, setScan] = useState(null); const [detail, setDetail] = useState(null); const [busy, setBusy] = useState(''); const [perm, setPerm] = useState(null);
  const q = new URLSearchParams(location.search);
  const banner = q.get('google') === 'mismatch' ? ['bad', 'Sai Google Account: ' + (q.get('msg') || '')] : q.get('google') === 'error' ? ['bad', 'Kết nối thất bại: ' + (q.get('msg') || '')] : q.get('google') === 'connected' ? ['good', 'Đã kết nối và xác minh email Google'] : null;
  const live = data?.mode === 'live'; const items = data?.items || [];
  const run = async (key, fn) => { setBusy(key); try { await fn(); } catch (e) { notify(e.message, 'error'); } finally { setBusy(''); reload(); } };
  const test = c => run(c.id + 'test', async () => { const r = await api.post(`/api/connections/${c.id}/test`); notify(r.ok ? `${c.display_name}: kết nối hoạt động` : `${c.display_name}: ${(r.errors || []).join('; ')}`, r.ok ? undefined : 'error'); });
  const toggleMail = c => {
    if (!c.monitoring) return setScan({ c, mode: 'start' });
    if (!confirm(`TẮT nhận email tự động của ${c.display_name}?${c.is_legacy ? '\n\nĐây là Gmail NovaX đang vận hành — đơn mới sẽ KHÔNG được tạo cho tới khi bật lại.' : ''}`)) return;
    run(c.id + 'mail', async () => { await api.post(`/api/connections/${c.id}/monitoring`, { on: false }); notify('Đã tắt nhận email tự động'); });
  };
  const toggleSync = c => {
    const on = !c.order_sync?.on;
    const msg = c.is_legacy ? (on ? 'BẬT tự động đồng bộ Order 2027 (NovaX)?' : 'TẮT tự động đồng bộ Order 2027 (NovaX)? Đơn mới sẽ không tự ghi lên SAN PM.')
      : (on ? `BẬT tự động đồng bộ cho các Team của ${c.display_name} đã xác nhận nơi ghi (${c.order_sync?.teams?.ready || 0}/${c.order_sync?.teams?.total || 0} Team)?` : `TẮT tự động đồng bộ cho mọi Team của ${c.display_name}?`);
    if (!confirm(msg)) return;
    run(c.id + 'sync', async () => { const r = await api.post(`/api/connections/${c.id}/order-sync`, { on }); notify(`${on ? 'Đã bật' : 'Đã tắt'} đồng bộ đơn hàng${r.skipped?.length ? ` · bỏ qua (chưa xác nhận nơi ghi): ${r.skipped.join(', ')}` : ''}`, r.skipped?.length ? 'warn' : undefined); });
  };
  const pause = c => { const e = askEmail('TẠM DỪNG toàn bộ đồng bộ (nhận email, upload Drive, ghi Sheets)', c); if (!e) return; run(c.id + 'pause', async () => { await api.post(`/api/connections/${c.id}/pause`, { confirm_email: e }); notify(`Đã tạm dừng ${c.display_name}`); }); };
  const k = { total: items.length, connected: items.filter(c => c.oauth_status === 'connected').length, running: items.filter(c => c.monitoring).length };
  return <div className="mt-page" data-testid="connections-page">
    <div className="page-h"><div><h1>Cài đặt / Kết nối Google</h1><div className="muted small">Mỗi Google Account có OAuth, Gmail, Drive và quota riêng — lỗi của Account này không ảnh hưởng Account khác.</div></div>
      <div className="grow" /><button onClick={() => setAdd(true)} data-testid="add-connection"><Icon name="plus" />Thêm Google Account</button></div>
    {banner && <div className={'banner ' + banner[0]} data-testid="oauth-banner">{banner[1]}</div>}
    <div className="gc-kpis" data-testid="gc-kpis">
      <div><span>Tổng kết nối</span><b>{k.total}</b></div><div><span>Đang kết nối</span><b>{k.connected}</b></div><div><span>Đang xử lý</span><b>{k.running}</b></div>
    </div>
    {!data ? <div className="muted">Đang tải…</div> : !items.length ? <Empty>Chưa có Google connection</Empty> :
      <div className="gc-grid">{items.map(c => <section key={c.id} className="gc-card" data-testid={'conn-' + c.id}>
        <header><i className={'gc-dot ' + dotOf(c)} /><b className="gc-name">{c.display_name.toUpperCase()}</b><div className="grow" /><span className={'gc-state ' + (c.monitoring ? 'run' : 'wait')}>{c.monitoring ? 'Đang vận hành' : c.oauth_status === 'connected' ? 'Chờ thiết lập' : 'Chưa kết nối'}</span></header>
        <div className="gc-email">{c.verified_email || c.expected_email || '—'}</div>
        <dl className="gc-svc">{[['Gmail API', c.gmail_status], ['Google Drive', c.drive_status], ['Google Sheets', c.sheets_status]].map(([l, v]) => { const [cls, t] = SVC(v); return <React.Fragment key={l}><dt>{l}</dt><dd className={cls}>{t}</dd></React.Fragment>; })}</dl>
        <div className="gc-sw">
          <label><span>Nhận email tự động</span><button className={'gc-toggle ' + (c.monitoring ? 'on' : '')} disabled={!!busy} onClick={() => toggleMail(c)} data-testid={'mail-' + c.id}>{c.monitoring ? 'ON' : 'OFF'}</button></label>
          <label><span>Đồng bộ đơn hàng{c.order_sync?.teams ? <small className="muted"> · {c.order_sync.label}</small> : null}</span><button className={'gc-toggle ' + (c.order_sync?.on ? 'on' : '')} disabled={!!busy} onClick={() => toggleSync(c)} data-testid={'sync-' + c.id}>{c.order_sync?.on ? 'ON' : 'OFF'}</button></label>
        </div>
        <dl className="gc-info">
          {!c.is_legacy && <><dt>OAuth Client</dt><dd data-testid={'client-' + c.id}>{c.oauth_client?.configured ? <>Riêng · project <b>{c.oauth_client.project_id || '?'}</b> · {c.oauth_client.client_id_hint}</> : <span className="bad">Chưa nạp Client riêng</span>}{c.token_client_mismatch && <div className="warn small">Token hiện tại do Client NovaX cấp — bấm “Kết nối lại” để chuyển sang Client riêng</div>}</dd></>}
          {!!c.is_legacy && <><dt>OAuth Client</dt><dd>Client hiện tại (giữ nguyên)</dd></>}
          <dt>{c.is_legacy ? 'Đồng bộ gần nhất' : 'Kiểm tra gần nhất'}</dt><dd>{when(c.is_legacy ? (c.last_sync || c.stats.lastInbound) : c.checked_at) || '—'}</dd>
          <dt>{c.is_legacy ? 'Đơn đang chờ' : 'Team / iCloud liên kết'}</dt><dd>{c.is_legacy ? `${num(c.stats.review)} cần kiểm tra · ${num(c.stats.pending)} mockup chờ` : `${c.stats.teams.length} Team · ${num(c.stats.accounts)} tài khoản iCloud`}</dd>
          {!!c.is_legacy && <><dt>Team đang sử dụng</dt><dd>{c.stats.teams.map(t => t.name).join(', ') || '—'}</dd></>}
        </dl>
        {c.last_error && <div className="gc-err">⚠ {c.last_error}</div>}
        <footer>
          {!c.is_legacy && live && <a className={'btn' + (c.has_token && !c.token_client_mismatch ? '' : ' primary')} href={`/api/connections/${c.id}/auth`} data-testid={'connect-' + c.id}>{c.has_token ? 'Kết nối lại' : 'Kết nối Google'}</a>}
          <button disabled={!!busy} onClick={() => test(c)} data-testid={'test-' + c.id}>{busy === c.id + 'test' ? 'Đang kiểm tra…' : 'Kiểm tra kết nối'}</button>
          {!c.is_legacy && <button onClick={() => setPerm(c.id)} data-testid={'perm-' + c.id}>Xem quyền truy cập</button>}
          {!c.is_legacy && <button disabled={!!busy || !(c.monitoring || c.order_sync?.on || c.drive_upload_enabled)} onClick={() => pause(c)} data-testid={'pause-' + c.id}>Tạm dừng đồng bộ</button>}
          <div className="grow" /><button onClick={() => setDetail(c.id)} data-testid={'detail-' + c.id}>Chi tiết</button>
        </footer>
      </section>)}</div>}
    <GmailMigrationCard notify={notify} conns={items} />
    {add && <AddConn onClose={() => setAdd(false)} onSaved={() => { setAdd(false); reload(); }} notify={notify} />}
    {scan && <ScanDrawer {...scan} live={live} onClose={() => setScan(null)} onDone={() => { setScan(null); reload(); }} notify={notify} />}
    {perm && items.find(c => c.id === perm) && <PermDrawer c={items.find(c => c.id === perm)} onClose={() => setPerm(null)} />}
    {detail && items.find(c => c.id === detail) && <ConnDetail c={items.find(c => c.id === detail)} live={live} busy={busy} run={run} notify={notify} go={go} onScan={c => setScan({ c, mode: 'scan' })} onClose={() => setDetail(null)} />}
  </div>;
}

// Chi tiết một Google Account: số liệu, Connect/Reconnect, Sync Now, quét email cũ, Team, Drive, log
const SCOPE_T = { openid: 'Định danh (openid)', 'https://www.googleapis.com/auth/userinfo.email': 'Xem địa chỉ email', 'https://www.googleapis.com/auth/gmail.readonly': 'Gmail — chỉ đọc', 'https://www.googleapis.com/auth/drive.file': 'Drive — chỉ file do ứng dụng tạo/được chọn', 'https://www.googleapis.com/auth/spreadsheets': 'Google Sheets — đọc/ghi' };
function PermDrawer({ c, onClose }) {
  const items = c.check?.items || [];
  return <Drawer title={`Quyền truy cập — ${c.verified_email || c.expected_email}`} onClose={onClose} width={620} testid="perm-drawer">
    <h4>Quyền đã cấp (theo token thực tế)</h4>
    {c.granted_scopes?.length ? <ul className="small">{c.granted_scopes.map(s => <li key={s}><b>{SCOPE_T[s] || s}</b> <span className="muted">{s}</span></li>)}</ul> : <Empty>Chưa có token — chưa cấp quyền</Empty>}
    <h4>Kết quả kiểm tra chỉ đọc {c.check?.at ? <span className="muted small">· {when(c.check.at)}</span> : null}</h4>
    {items.length ? <table className="tbl small"><thead><tr><th>API</th><th>Hạng mục</th><th>Kết quả</th><th>Chi tiết</th></tr></thead>
      <tbody>{items.map((i, n) => { const [cls, t] = SVC(i.status); return <tr key={n}><td>{i.api}</td><td>{i.name}</td><td className={cls}>{t}</td><td>{i.detail}</td></tr>; })}</tbody></table>
      : <Empty>Chưa kiểm tra — bấm “Kiểm tra kết nối”</Empty>}
    <p className="muted small">Kiểm tra chỉ đọc: không đánh dấu đã đọc, không đổi nhãn Gmail, không tạo/upload/chia sẻ Drive, không ghi Sheets.</p>
  </Drawer>;
}

function ConnDetail({ c, live, busy, run, notify, go, onScan, onClose }) {
  return <Drawer title={`${c.display_name} — ${c.verified_email || c.expected_email}`} onClose={onClose} width={620} testid="conn-detail">
    <div className="conn-email">{c.verified_email ? <StatusChip kind="good">Email đã xác minh qua OAuth</StatusChip> : <StatusChip kind="warn">Chưa xác minh</StatusChip>} {c.is_legacy ? <StatusChip kind="info">Gmail đang vận hành (NovaX)</StatusChip> : null}</div>
    <div className="kpis sm">
      <Kpi label="Teams" value={c.stats.teams.length} /><Kpi label="Accounts" value={num(c.stats.accounts)} /><Kpi label="Đơn hôm nay" value={num(c.stats.ordersToday)} />
      <Kpi label="Lỗi / Cần kiểm tra" value={`${c.stats.failed} / ${c.stats.review}`} kind={c.stats.failed ? 'bad' : ''} /><Kpi label="Mockup chờ" value={num(c.stats.pending)} />
    </div>
    <div className="small conn-meta">
      <div>Nhận email: <b>{c.monitoring ? 'đang chạy' : 'tắt'}</b>{c.activation_at ? ` · từ ${when(c.activation_at)}` : ''}{c.running ? ' · đang đồng bộ…' : ''}</div>
      <div>Đồng bộ đơn hàng: <b>{c.order_sync?.on ? 'bật' : 'tắt'}</b> · {c.order_sync?.label}</div>
      <div>Email gần nhất: {when(c.last_sync || c.stats.lastInbound)} · Kiểm tra gần nhất: {when(c.checked_at)}</div>
      {c.quota && <div>Quota Sheets/phút: đọc {c.quota.read} · ghi {c.quota.write}</div>}
      {c.last_error && <div className="err">⚠ {c.last_error}</div>}
    </div>
    <div className="btn-row">
      {live && <a className="btn" href={`/api/connections/${c.id}/auth`} data-testid={'reconnect-' + c.id} onClick={e => { if (c.is_legacy && !confirm(`Kết nối lại Gmail đang vận hành ${c.verified_email}?\n\nChỉ cần khi kết nối thực sự lỗi. Token hiện tại giữ nguyên nếu đăng nhập sai tài khoản.`)) e.preventDefault(); }}>{c.has_token ? 'Kết nối lại (Reconnect)' : 'Kết nối (Connect)'}</a>}
      {!c.is_legacy && c.has_token && <button className="danger" onClick={() => { const e = askEmail('NGẮT KẾT NỐI (xoá token của connection này, không đụng NovaX)', c); if (e) run(c.id + 'dis', async () => { await api.post(`/api/connections/${c.id}/disconnect`, { confirm_email: e }); notify('Đã ngắt kết nối ' + e); }); }} data-testid={'disconnect-' + c.id}>Ngắt kết nối</button>}
      <button disabled={!!busy || !c.monitoring} onClick={() => run(c.id + 'now', async () => { const r = await api.post(`/api/connections/${c.id}/sync`); notify(r.message); })}>Quét email ngay</button>
      <button onClick={() => onScan(c)}>Quét email cũ (xem trước)</button>
      <a className="btn" href={c.drive_root_id ? `https://drive.google.com/drive/folders/${c.drive_root_id}` : 'https://drive.google.com/drive/my-drive'} target="_blank" rel="noreferrer">Mở Drive <Icon name="ext" /></a>
      <button onClick={() => go('/activity?q=connection')}>Xem log</button>
    </div>
    <h4>Team dùng Google Account này</h4>
    {c.stats.teams.length ? <div className="chips">{c.stats.teams.map(t => <a key={t.id} className="tag" href="#" onClick={e => { e.preventDefault(); go(t.code === 'NOVAX' ? '/orders-2027' : `/orders-team/${t.id}`); }}>{t.name}</a>)}</div> : <Empty>Chưa có Team</Empty>}
  </Drawer>;
}

function AddConn({ onClose, onSaved, notify }) {
  const [f, setF] = useState({ display_name: '', expected_email: '' });
  const save = async () => { try { await api.post('/api/connections', f); notify('Đã thêm — bấm Connect để xác thực OAuth'); onSaved(); } catch (e) { notify(e.message, 'error'); } };
  return <Drawer title="Add Google Account" onClose={onClose} footer={<><button onClick={onClose}>Huỷ</button><button className="primary" onClick={save} data-testid="save-connection">Lưu</button></>}>
    <Field label="Tên hiển thị"><input value={f.display_name} onChange={e => setF({ ...f, display_name: e.target.value })} placeholder="POD Central" /></Field>
    <Field label="Email Google dự kiến" hint="Sau khi OAuth, hệ thống kiểm tra email thực tế. Chọn sai tài khoản → không lưu token."><input value={f.expected_email} onChange={e => setF({ ...f, expected_email: e.target.value })} placeholder="ten@gmail.com" /></Field>
  </Drawer>;
}

// Bật theo dõi (mặc định: email MỚI từ bây giờ) + quét xem trước email cũ (CHỈ ĐỌC) → nhập bổ sung email đã chọn
function ScanDrawer({ c, mode, live, onClose, onDone, notify }) {
  const [opt, setOpt] = useState('now'); const [at, setAt] = useState(''); const [from, setFrom] = useState(''); const [items, setItems] = useState(null); const [sel, setSel] = useState(new Set()); const [busy, setBusy] = useState(false);
  const start = async () => {
    if (!confirm(`Bật theo dõi Gmail ${c.verified_email || c.expected_email}${opt === 'now' ? ' từ bây giờ' : ' từ ' + at}? Email trước mốc này sẽ KHÔNG được xử lý.`)) return;
    try { await api.post(`/api/connections/${c.id}/monitoring`, { on: true, activation_at: opt === 'at' && at ? new Date(at).toISOString() : undefined }); notify('Đã bật theo dõi'); onDone(); } catch (e) { notify(e.message, 'error'); }
  };
  const doScan = async () => { setBusy(true); try { const r = await api.post(`/api/connections/${c.id}/scan-preview`, { from: from || undefined }); setItems(r.items); if (r.demo) notify('Chế độ Demo: không có hộp thư thật để quét'); } catch (e) { notify(e.message, 'error'); } finally { setBusy(false); } };
  const doImport = async () => {
    if (!confirm(`Nhập ${sel.size} email đã chọn? Vẫn qua đủ bước chống trùng.`)) return;
    setBusy(true); try { const r = await api.post(`/api/connections/${c.id}/import`, { ids: [...sel] }); notify(`Đã xử lý: ${r.results.map(x => x.status).join(', ')}`); onDone(); } catch (e) { notify(e.message, 'error'); } finally { setBusy(false); }
  };
  return <Drawer title={mode === 'start' ? `Start Monitoring — ${c.display_name}` : `Scan email cũ — ${c.display_name}`} onClose={onClose} width={720}
    footer={mode === 'start' ? <><button onClick={onClose}>Huỷ</button><button className="primary" onClick={start} data-testid="confirm-start">Bật theo dõi</button></> : <><button onClick={onClose}>Đóng</button><button className="primary" disabled={!sel.size || busy} onClick={doImport}>Nhập {sel.size} email đã chọn</button></>}>
    {mode === 'start' && <>
      <label className="radio"><input type="radio" checked={opt === 'now'} onChange={() => setOpt('now')} /> Chỉ email mới từ thời điểm bật (khuyến nghị)</label>
      <label className="radio"><input type="radio" checked={opt === 'at'} onChange={() => setOpt('at')} /> Từ thời điểm chọn: <input type="datetime-local" value={at} onChange={e => { setAt(e.target.value); setOpt('at'); }} /></label>
      <p className="muted small">Mốc bắt đầu chỉ đặt một lần, không reset khi tạm dừng/bật lại. Email trước mốc có thể xem trước và nhập bổ sung bằng "Scan email cũ".</p>
    </>}
    {mode === 'scan' && <>
      <p className="muted small">Quét CHỈ ĐỌC: không tạo đơn, không tải PDF, không upload. Chọn email để nhập bổ sung.</p>
      <div className="btn-row"><label>Từ ngày <input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label><button onClick={doScan} disabled={busy || !live}>{busy ? 'Đang quét…' : 'Quét xem trước'}</button>{!live && <span className="muted small">Chỉ dùng ở chế độ Live</span>}</div>
      {items && (items.length ? <div className="tbl-wrap"><table className="tbl"><thead><tr><th /><th>Thời gian</th><th>Tiêu đề</th><th>Account</th><th>Team</th><th>Trạng thái</th></tr></thead>
        <tbody>{items.map(m => <tr key={m.id}><td><input type="checkbox" disabled={m.imported || m.wrongGmail} checked={sel.has(m.id)} onChange={e => { const s = new Set(sel); e.target.checked ? s.add(m.id) : s.delete(m.id); setSel(s); }} /></td>
          <td className="small">{when(m.receivedAt)}</td><td className="small">{m.subject}</td><td>{m.account || <span className="muted">?</span>}</td><td>{m.team || '—'}</td>
          <td>{m.imported ? <StatusChip kind="good">Đã xử lý</StatusChip> : m.wrongGmail ? <StatusChip kind="warn">Sai Gmail</StatusChip> : !m.account ? <StatusChip kind="warn">Chưa nhận diện</StatusChip> : <StatusChip>Chưa nhập</StatusChip>}</td></tr>)}</tbody></table></div> : <Empty>Không có email</Empty>)}
    </>}
  </Drawer>;
}

// Chuyển Gmail nhận đơn (tương lai): xem trước → áp dụng/hẹn giờ → rollback. KHÔNG đổi đơn cũ, KHÔNG tự đổi iCloud Rule.
function GmailMigrationCard({ notify, conns }) {
  const { data: hist, reload } = useData('/api/gmail-migrations', []);
  const { data: teams } = useData('/api/mt/teams', []);
  const [f, setF] = useState({ scope: 'team', team_id: '', account_names: '', to_connection: '', move_drive: false, effective_at: '', confirm_novax: '' });
  const [pv, setPv] = useState(null);
  const body = () => ({ ...f, account_ids: undefined, effective_at: f.effective_at ? new Date(f.effective_at).toISOString() : undefined, ...(f.scope === 'accounts' ? { account_ids: f.account_names.split(/[\s,]+/).filter(Boolean) } : {}) });
  const preview = async () => { try { setPv(await api.post('/api/gmail-migrations/preview', body())); } catch (e) { notify(e.message, 'error'); } };
  const apply = async () => { if (!confirm(`Áp dụng chuyển Gmail cho ${pv.changing} Account? Đơn cũ giữ nguyên. Nhớ đổi iCloud Rule theo danh sách.`)) return; try { await api.post('/api/gmail-migrations', body()); notify('Đã lưu lần chuyển Gmail'); setPv(null); reload(); } catch (e) { notify(e.message, 'error'); } };
  const rollback = async id => { if (!confirm('Rollback lần chuyển này?')) return; try { await api.post(`/api/gmail-migrations/${id}/rollback`); notify('Đã rollback'); reload(); } catch (e) { notify(e.message, 'error'); } };
  return <Card title="Chuyển Gmail nhận đơn" testid="gmail-migration" extra={<span className="muted small">Dùng khi cần chuyển Account/Team sang Gmail khác — có xem trước & rollback</span>}>
    <div className="form-grid">
      <Field label="Phạm vi"><select value={f.scope} onChange={e => setF({ ...f, scope: e.target.value })}><option value="team">Cả Team</option><option value="accounts">Một / nhiều Account (ID nội bộ)</option></select></Field>
      {f.scope === 'team' ? <Field label="Team"><select value={f.team_id} onChange={e => setF({ ...f, team_id: e.target.value })}><option value="">— chọn —</option>{(teams || []).map(t => <option key={t.id} value={t.id}>{t.code} — {t.name}</option>)}</select></Field>
        : <Field label="Account ID" hint="Lấy ID ở trang Accounts, cách nhau bởi dấu phẩy"><input value={f.account_names} onChange={e => setF({ ...f, account_names: e.target.value })} /></Field>}
      <Field label="Gmail mới"><select value={f.to_connection} onChange={e => setF({ ...f, to_connection: e.target.value })}><option value="">— chọn —</option>{conns.map(c => <option key={c.id} value={c.id}>{c.display_name} ({c.verified_email || c.expected_email})</option>)}</select></Field>
      <Field label="Thời điểm hiệu lực" hint="Để trống = ngay khi áp dụng"><input type="datetime-local" value={f.effective_at} onChange={e => setF({ ...f, effective_at: e.target.value })} /></Field>
      {f.scope === 'team' && <Field label="Drive"><label className="radio"><input type="checkbox" checked={f.move_drive} onChange={e => setF({ ...f, move_drive: e.target.checked })} /> Chuyển Drive cho đơn MỚI (mặc định giữ Drive hiện tại)</label></Field>}
    </div>
    <div className="btn-row"><button onClick={preview} data-testid="migration-preview">Xem trước</button></div>
    {pv && <div className="mig-pv">
      <Steps steps={pv.checks.map(c => ({ ok: c.ok, name: c.name, detail: c.warn && !c.ok ? 'cảnh báo' : '' }))} />
      {pv.novax > 0 && <Field label={`Có ${pv.novax} Account NovaX — gõ CHUYEN NOVAX để xác nhận`}><input value={f.confirm_novax} onChange={e => setF({ ...f, confirm_novax: e.target.value })} /></Field>}
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Account</th><th>Team</th><th>Gmail hiện tại</th><th>Gmail mới</th><th>iCloud Rule cần đổi (Admin tự đổi)</th></tr></thead>
        <tbody>{pv.rows.map(r => <tr key={r.id}><td>{r.acc_name}</td><td>{r.team}</td><td className="small">{r.from_email}</td><td className="small">{r.unchanged ? '(không đổi)' : r.to_email}</td><td className="small">{r.icloud_rule}</td></tr>)}</tbody></table></div>
      <p className="muted small">{pv.note}</p>
      <button className="primary" onClick={apply} disabled={!pv.changing}>Áp dụng</button>
    </div>}
    {!!hist?.length && <><h4>Lịch sử</h4><table className="tbl"><thead><tr><th>#</th><th>Phạm vi</th><th>Gmail mới</th><th>Hiệu lực</th><th>Trạng thái</th><th /></tr></thead>
      <tbody>{hist.map(m => <tr key={m.id}><td>{m.id}</td><td>{m.scope}{m.team_id ? ' #' + m.team_id : ''} · {JSON.parse(m.account_ids || '[]').length} acc</td><td>{m.to_connection}</td><td className="small">{when(m.effective_at)}</td><td>{m.status}</td>
        <td>{m.status !== 'rolled_back' && <button className="sm" onClick={() => rollback(m.id)}>Rollback</button>}</td></tr>)}</tbody></table></>}
  </Card>;
}
