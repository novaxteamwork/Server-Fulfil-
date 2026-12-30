import React, { useMemo, useState } from 'react';
import { api } from '../api.js';
import { copyText } from '../ui.jsx';
import { useData, qs, Card, Drawer, Field, TeamTag, StatusChip, Icon, num, when, Empty } from './common.jsx';

const ST = { unverified: ['warn', 'Chưa xác minh'], configured: ['info', 'Đã cấu hình'], received: ['good', 'Đã nhận email'], paused: ['neutral', 'Tạm dừng'], mapping_error: ['bad', 'Mapping lỗi'], archived: ['neutral', 'Archived'] };
const toLocal = iso => { const d = new Date(iso); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const param = k => new URLSearchParams(location.search).get(k) || '';

export default function AccountsPage({ notify, filter, tick, status }) {
  const [team, setTeam] = useState(() => param('team') || filter.team);
  const [seller, setSeller] = useState(param('seller')); const [st, setSt] = useState(param('review') ? 'unverified' : param('status')); const [q, setQ] = useState(param('q'));
  const { data, reload } = useData(`/api/mt/accounts?${qs({ team, seller, status: st === 'unreceived' ? '' : st, q })}`, [tick]);
  const sellers = useData('/api/mt/sellers').data || [];
  const teams = status?.teams || [];
  const [sel, setSel] = useState(new Set()); const [edit, setEdit] = useState(null); const [hist, setHist] = useState(null); const [imp, setImp] = useState(false); const [bulk, setBulk] = useState(false); const [tm, setTm] = useState(false); const [rv, setRv] = useState(null); const [bg, setBg] = useState(false);
  const rows = useMemo(() => (data || []).filter(a => st !== 'unreceived' || !a.last_received_at), [data, st]);
  const toggle = id => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const del = async a => {
    const msg = a.total_orders ? `Account "${a.acc_name}" đã có ${a.total_orders} đơn — sẽ KHÔNG xoá đơn/lịch sử, chỉ ẩn Account khỏi danh sách và ngừng nhận đơn.` : `Xoá hẳn Account "${a.acc_name}" (chưa có đơn nào)?`;
    const v = prompt(`${msg}\n\nGõ đúng tên Account để xác nhận:`); if (v == null) return;
    if (v.trim() !== a.acc_name) return notify('Tên không khớp — đã huỷ', 'error');
    try { const r = await api.post(`/api/mt/accounts/${a.id}/delete`, { confirm: v.trim() }); notify(r.mode === 'deleted' ? `Đã xoá Account ${a.acc_name}` : `Account ${a.acc_name} có đơn/nhãn lịch sử → đã ẩn (archive), giữ nguyên đơn`); setSel(new Set()); reload(); } catch (e) { notify(e.message, 'error'); }
  };
  const patch = async (a, b, msg) => { try { await api.patch(`/api/mt/accounts/${a.id}`, b); notify(msg); reload(); } catch (e) { notify(e.message, 'error'); } };
  return <div className="mt-page" data-testid="accounts-page">
    <div className="page-h"><div><h1>Accounts</h1><div className="muted small">Mỗi Account có ID nội bộ cố định và đúng một Team đang hoạt động. Trạng thái phản ánh email quan sát được qua Gmail tổng (không kiểm tra trực tiếp iCloud).</div></div><div className="grow" />
      <button onClick={() => setTm(true)}>Test Account Mapping</button>
      <a className="btn" href="/api/mt/accounts/export.csv">Export CSV</a>
      <button onClick={() => setImp(true)} data-testid="import-csv">Import CSV</button>
      <button className="primary" onClick={() => setEdit({})} data-testid="add-account"><Icon name="plus" />Add Account</button></div>
    <div className="filters">
      <input placeholder="Tìm Account, email, alias…" value={q} onChange={e => setQ(e.target.value)} />
      <select value={team} onChange={e => setTeam(e.target.value)}><option value="all">Tất cả Team</option>{teams.map(t => <option key={t.id} value={t.id}>{t.code}</option>)}<option value="none">Chưa phân Team</option></select>
      <select value={seller} onChange={e => setSeller(e.target.value)}><option value="">Tất cả Seller</option>{sellers.map(s => <option key={s.id} value={s.id}>{s.name} ({s.team_code || '—'})</option>)}</select>
      <select value={st} onChange={e => setSt(e.target.value)}><option value="">Tất cả trạng thái</option>{Object.entries(ST).map(([k, v]) => <option key={k} value={k}>{v[1]}</option>)}<option value="unreceived">Chưa nhận email</option></select>
      <div className="grow" />{sel.size > 0 && <><span className="muted">Đã chọn {sel.size}</span><button onClick={() => setBulk(true)} data-testid="bulk-assign">Bulk Assign Team / Seller</button><button onClick={() => setBg(true)} data-testid="bulk-gmail">Đổi Gmail</button></>}
    </div>
    <Card>{!data ? <div className="muted">Đang tải…</div> : !rows.length ? <Empty>Không có Account phù hợp</Empty> :
      <div className="tbl-wrap"><table className="tbl" data-testid="accounts-table"><thead><tr><th><input type="checkbox" checked={sel.size === rows.length} onChange={e => setSel(e.target.checked ? new Set(rows.map(a => a.id)) : new Set())} /></th>
        <th>Account ID</th><th>Account Name</th><th>Poshmark Username</th><th>iCloud Email</th><th>Gmail Alias</th><th>Gmail nhận đơn</th><th>Seller</th><th>Team</th><th>Status</th><th className="num">Hôm nay</th><th className="num">Tổng đơn</th><th>Email gần nhất</th><th>Last Sync</th><th>Last Error</th><th /></tr></thead>
        <tbody>{rows.map(a => { const [k, l] = ST[a.status] || ST.configured; return <tr key={a.id} className={sel.has(a.id) ? 'sel' : ''}>
          <td><input type="checkbox" checked={sel.has(a.id)} onChange={() => toggle(a.id)} /></td>
          <td className="mono small">{a.id}</td><td><b>{a.acc_name}</b></td><td>{a.poshmark_username || '—'}</td><td className="small">{a.source_email || '—'}</td>
          <td className="small nowrap">{a.alias ? <>{a.alias} <button className="link sm" title="Copy" onClick={async () => { await copyText(a.alias); notify('Đã copy alias'); }}>⧉</button></> : '—'}</td>
          <td className="small" title={a.gmail_email || ''}>{a.gmail_name || '—'}{a.gmail_override && <> <StatusChip kind="info">Ghi đè</StatusChip></>}</td>
          <td>{a.seller_name || '—'}</td><td><TeamTag code={a.team_code} color={a.team_color} /></td><td><StatusChip kind={k}>{a.status === 'configured' ? 'Chưa nhận email' : l}</StatusChip>{a.review_note && <div className="small muted" title={a.review_note}>{a.review_note.slice(0, 60)}</div>}</td>
          <td className="num">{a.orders_today}</td><td className="num">{num(a.total_orders)}</td><td className="small">{when(a.last_received_at)}</td><td className="small">{when(a.last_sync)}</td><td className="small err" title={a.last_error || ''}>{a.last_error ? a.last_error.slice(0, 40) : ''}</td>
          <td className="nowrap">{a.review_status === 'needs_review' && <button className="sm primary" onClick={() => setRv(a)} data-testid={'review-' + a.acc_name}>Sửa & xác nhận</button>}<button className="sm" onClick={() => setEdit(a)}>Sửa</button><button className="sm" onClick={() => patch(a, { enabled: !a.enabled }, a.enabled ? 'Đã tạm dừng' : 'Đã bật')}>{a.enabled ? 'Disable' : 'Enable'}</button><button className="sm" onClick={async () => setHist({ a, list: await api.get(`/api/mt/accounts/${a.id}/history`) })}>Lịch sử</button><button className="sm danger" onClick={() => del(a)} data-testid={'delete-' + a.acc_name}>Xoá</button></td>
        </tr>; })}</tbody></table></div>}</Card>
    {rv && <ReviewConfirm a={rv} onClose={() => setRv(null)} onDone={() => { setRv(null); reload(); }} notify={notify} />}
    {bg && <BulkGmail ids={[...sel]} conns={status?.connections || []} onClose={() => setBg(false)} onDone={() => { setBg(false); setSel(new Set()); reload(); }} notify={notify} />}
    {edit && <AccountForm a={edit} teams={teams} sellers={sellers} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} notify={notify} />}
    {hist && <Drawer title={`Lịch sử Account ${hist.a.acc_name}`} onClose={() => setHist(null)}>{!hist.list.length ? <Empty>Chưa có thay đổi Team/Seller</Empty> :
      <table className="tbl"><thead><tr><th>Hiệu lực</th><th>Team</th><th>Seller</th><th>Ghi chú</th></tr></thead><tbody>{hist.list.map(h => <tr key={h.id}><td className="small">{when(h.effective_at)}</td><td>{h.from_team || '—'} → <b>{h.to_team || '—'}</b></td><td>{h.from_seller || '—'} → <b>{h.to_seller || '—'}</b></td><td className="small">{h.note}</td></tr>)}</tbody></table>}
      <p className="small muted">Đơn đã nhận trước mốc chuyển giữ nguyên Team cũ.</p></Drawer>}
    {bulk && <BulkAssign ids={[...sel]} teams={teams} sellers={sellers} onClose={() => setBulk(false)} onDone={() => { setBulk(false); setSel(new Set()); reload(); }} notify={notify} />}
    {imp && <ImportCsv onClose={() => setImp(false)} onDone={() => { setImp(false); reload(); }} notify={notify} />}
    {tm && <TestMapping onClose={() => setTm(false)} />}
  </div>;
}
function AccountForm({ a, teams, sellers, onClose, onSaved, notify }) {
  const [f, setF] = useState({ acc_name: a.acc_name || '', poshmark_username: a.poshmark_username || '', source_email: a.source_email || '', alias: a.alias || '', team_id: a.team_id ?? '', seller_id: a.seller_id ?? '', note: '', activation_time: a.activation_time ? toLocal(a.activation_time) : '' });
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const sOpts = sellers.filter(s => !f.team_id || s.team_id === Number(f.team_id));
  const moving = a.id && Number(f.team_id || 0) !== Number(a.team_id || 0);
  const save = async () => {
    if (moving && !confirm('Chuyển Account sang Team khác?\n\n• Đơn đã nhận giữ nguyên Team cũ\n• Đơn mới từ bây giờ đi Team mới\n• Đơn đang chờ không tự chuyển Team')) return;
    const b = { ...f, team_id: f.team_id || null, seller_id: f.seller_id || null, activation_time: f.activation_time ? new Date(f.activation_time).toISOString() : undefined };
    try { a.id ? await api.patch(`/api/mt/accounts/${a.id}`, b) : await api.post('/api/mt/accounts', b); notify('Đã lưu Account'); onSaved(); } catch (e) { notify(e.message, 'error'); }
  };
  return <Drawer title={a.id ? `Sửa Account ${a.acc_name}` : 'Add Account'} onClose={onClose} width={500} testid="account-form" footer={<><div className="grow" /><button onClick={onClose}>Hủy</button><button className="primary" disabled={!f.acc_name} onClick={save} data-testid="account-save">Lưu</button></>}>
    <div className="form2">
      <Field label="Account Name *" hint="Tên acc (ghi vào cột E)"><input value={f.acc_name} onChange={e => set('acc_name', e.target.value)} data-testid="account-name" /></Field>
      <Field label="Poshmark Username"><input value={f.poshmark_username} onChange={e => set('poshmark_username', e.target.value)} /></Field>
      <Field label="iCloud Email (nguồn chuyển tiếp)"><input value={f.source_email} onChange={e => set('source_email', e.target.value)} /></Field>
      <Field label="Gmail Forwarding Alias" hint="vd. gmailtong+s001@gmail.com — gắn cố định với Account"><input value={f.alias} onChange={e => set('alias', e.target.value)} /></Field>
      <Field label="Team"><select value={f.team_id} onChange={e => { set('team_id', e.target.value); set('seller_id', ''); }} data-testid="account-team"><option value="">— Chưa phân Team —</option>{teams.map(t => <option key={t.id} value={t.id}>{t.code} — {t.name}</option>)}</select></Field>
      <Field label="Seller"><select value={f.seller_id} onChange={e => set('seller_id', e.target.value)}><option value="">— Chưa gán —</option>{sOpts.map(s => <option key={s.id} value={s.id}>{s.name} ({s.code})</option>)}</select></Field>
      <Field label="Thời điểm kích hoạt" hint="Email Gmail nhận trước mốc này bị bỏ qua (không tạo đơn lịch sử)"><input type="datetime-local" value={f.activation_time} onChange={e => set('activation_time', e.target.value)} /></Field>
      {moving && <Field label="Ghi chú chuyển" wide><input value={f.note} onChange={e => set('note', e.target.value)} /></Field>}
    </div>
    <p className="small muted">Không cần Apple ID password. Ứng dụng chỉ đọc email được chuyển tiếp tới Gmail tổng.</p>
  </Drawer>;
}
function BulkAssign({ ids, teams, sellers, onClose, onDone, notify }) {
  const [team, setTeam] = useState(''); const [seller, setSeller] = useState('');
  const go = async () => { if (!confirm(`Gán ${ids.length} Account? Đơn cũ giữ nguyên Team.`)) return; try { const r = await api.post('/api/mt/accounts/bulk-assign', { ids, team_id: team || null, seller_id: seller || undefined, note: 'Bulk assign' }); notify(`Đã cập nhật ${r.updated} Account`); onDone(); } catch (e) { notify(e.message, 'error'); } };
  return <Drawer title={`Bulk Assign — ${ids.length} Account`} onClose={onClose} width={420} footer={<><div className="grow" /><button onClick={onClose}>Hủy</button><button className="primary" onClick={go}>Áp dụng</button></>}>
    <Field label="Team"><select value={team} onChange={e => { setTeam(e.target.value); setSeller(''); }}><option value="">— Chưa phân Team —</option>{teams.map(t => <option key={t.id} value={t.id}>{t.code} — {t.name}</option>)}</select></Field>
    <Field label="Seller (tuỳ chọn)"><select value={seller} onChange={e => setSeller(e.target.value)}><option value="">— Giữ nguyên / không gán —</option>{sellers.filter(s => !team || s.team_id === Number(team)).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
  </Drawer>;
}
function ImportCsv({ onClose, onDone, notify }) {
  const [csv, setCsv] = useState(''); const [pv, setPv] = useState(null);
  const preview = async () => { try { setPv(await api.post('/api/mt/accounts/import/preview', { csv })); } catch (e) { notify(e.message, 'error'); } };
  const apply = async () => { try { const r = await api.post('/api/mt/accounts/import/apply', { csv }); notify(`Đã tạo ${r.created} Account, bỏ qua ${r.skipped} dòng lỗi`); onDone(); } catch (e) { notify(e.message, 'error'); } };
  const ok = pv?.filter(r => r.ok).length || 0;
  return <Drawer title="Import CSV Account" onClose={onClose} width={760} testid="import-drawer" footer={<><a className="btn" href="/api/mt/accounts/template.csv">Tải CSV mẫu</a><div className="grow" /><button onClick={onClose}>Hủy</button><button onClick={preview} disabled={!csv.trim()} data-testid="import-preview">Xem trước</button><button className="primary" disabled={!ok} onClick={apply} data-testid="import-apply">Import {ok} Account hợp lệ</button></>}>
    <p className="small">Cột: <span className="mono">account_name,icloud_email,gmail_alias,seller_code,team_code</span>. Account trùng không bị ghi đè.</p>
    <input type="file" accept=".csv,text/csv" onChange={async e => { const f = e.target.files[0]; if (f) { setCsv(await f.text()); setPv(null); } }} />
    <textarea rows={6} style={{ width: '100%', marginTop: 6 }} value={csv} onChange={e => { setCsv(e.target.value); setPv(null); }} placeholder="Hoặc dán nội dung CSV…" data-testid="import-text" />
    {pv && <table className="tbl"><thead><tr><th>Dòng</th><th>Account</th><th>iCloud</th><th>Alias</th><th>Seller</th><th>Team</th><th>Kết quả</th></tr></thead>
      <tbody>{pv.map(r => <tr key={r.line} className={r.ok ? '' : 'bad-row'}><td>{r.line}</td><td>{r.account_name}</td><td className="small">{r.icloud_email}</td><td className="small">{r.gmail_alias}</td><td>{r.seller_code}</td><td>{r.team_code}</td><td className={r.ok ? '' : 'err'}>{r.ok ? '✓ Hợp lệ' : r.errors.join('; ')}</td></tr>)}</tbody></table>}
  </Drawer>;
}
function TestMapping({ onClose }) {
  const [addr, setAddr] = useState(''); const [r, setR] = useState(null);
  return <Drawer title="Test Account Mapping" onClose={onClose} width={460}>
    <p className="small">Nhập địa chỉ người nhận (alias Gmail) hoặc email iCloud để xem email sẽ được định tuyến tới đâu. Không xử lý email nào.</p>
    <div className="btnrow"><input className="grow" value={addr} onChange={e => setAddr(e.target.value)} placeholder="gmailtong+s001@gmail.com" /><button onClick={async () => { try { setR(await api.post('/api/mt/accounts/test-mapping', { address: addr })); } catch (e) { setR({ ok: false, reason: e.message }); } }}>Kiểm tra</button></div>
    {r && <div className={'alert ' + (r.ok ? 'good' : 'warn')}>{r.account && <div>Account: <b>{r.account.acc_name}</b> {r.account.enabled ? '' : '(đang tắt)'}</div>}{r.seller && <div>Seller: <b>{r.seller.name}</b></div>}{r.team && <div>Team: <b>{r.team.code} — {r.team.name}</b></div>}{r.destination && <div>Nơi ghi: {r.destination}</div>}{r.reason && <div>{r.reason}</div>}</div>}
  </Drawer>;
}

// Account "Cần kiểm tra" (vd. email CSV sai chính tả): Admin sửa và xác nhận — hệ thống không tự sửa
function ReviewConfirm({ a, onClose, onDone, notify }) {
  const [email, setEmail] = useState(a.source_email || '');
  const ok = async () => { try { await api.post(`/api/mt/accounts/${a.id}/confirm-review`, { source_email: email }); notify(`Đã xác nhận ${a.acc_name}`); onDone(); } catch (e) { notify(e.message, 'error'); } };
  return <Drawer title={`Xác nhận Account ${a.acc_name}`} onClose={onClose} footer={<><button onClick={onClose}>Huỷ</button><button className="primary" onClick={ok} data-testid="review-confirm">Xác nhận & bật</button></>}>
    <p className="small">{a.review_note}</p>
    <Field label="Email iCloud đúng" hint="Kiểm tra kỹ tên miền (icloud.com). Sau khi xác nhận, Account được bật."><input value={email} onChange={e => setEmail(e.target.value)} data-testid="review-email" /></Field>
  </Drawer>;
}
// Đổi Gmail nhận đơn cho nhiều Account (ghi đè Gmail của Team). Account NovaX: dùng "Chuyển Gmail nhận đơn".
function BulkGmail({ ids, conns, onClose, onDone, notify }) {
  const [cid, setCid] = useState('');
  const ok = async () => { if (!confirm(`Đổi Gmail nhận đơn cho ${ids.length} Account? Đơn cũ giữ nguyên; nhớ đổi iCloud Rule.`)) return; try { const r = await api.post('/api/mt/accounts/bulk-gmail', { ids, gmail_connection_id: cid || null }); notify(`Đã cập nhật ${r.updated} Account`); onDone(); } catch (e) { notify(e.message, 'error'); } };
  return <Drawer title={`Đổi Gmail cho ${ids.length} Account`} onClose={onClose} footer={<><button onClick={onClose}>Huỷ</button><button className="primary" onClick={ok}>Lưu</button></>}>
    <Field label="Gmail nhận đơn"><select value={cid} onChange={e => setCid(e.target.value)}><option value="">Theo Team (bỏ ghi đè)</option>{conns.map(c => <option key={c.id} value={c.id}>{c.display_name} ({c.email})</option>)}</select></Field>
  </Drawer>;
}
