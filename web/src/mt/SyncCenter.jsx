import React, { useState } from 'react';
import { api } from '../api.js';
import { useData, Kpi, Card, Drawer, TeamTag, StatusChip, money, num, pct, when, Empty } from './common.jsx';
import { OrderDrawer } from './AllOrders.jsx';

const SH = { unconfigured: ['neutral', 'Chưa cấu hình'], unchecked: ['warn', 'Chưa kiểm tra'], failed: ['bad', 'Lỗi kiểm tra'], checked: ['info', 'Chờ xác nhận'], active: ['good', 'Hoạt động'], paused: ['bad', 'Tạm dừng'] };
export default function SyncCenter({ notify, go, tick, status }) {
  const [view, setView] = useState(() => (new URLSearchParams(location.search).get('status') === 'pending' ? 'pending' : 'error'));
  const { data, reload } = useData(`/api/mt/sync-center?status=${view}`, [tick]);
  const [err, setErr] = useState(null); const [order, setOrder] = useState(null); const [pv, setPv] = useState(null);
  const act = async (fn, msg) => { try { const r = await fn(); notify(typeof msg === 'function' ? msg(r) : msg); reload(); } catch (e) { notify(e.message, 'error'); } };
  if (!data) return <div className="pad muted">Đang tải…</div>;
  const t = data.totals; const q = data.quota;
  const rows = [...data.teams, data.legacy];
  return <div className="mt-page" data-testid="sync-center">
    <div className="page-h"><div><h1>Sync Center</h1><div className="muted small">Web Local → Google Sheets (một chiều). Một hàng chờ bền vững cho mọi Team, xoay vòng công bằng, dùng chung quota: đọc {q.read}/{q.limit.read}, ghi {q.write}/{q.limit.write} request/phút.{status?.cooldownUntil ? ` Đang chờ quota tới ${when(status.cooldownUntil)}.` : ''}</div></div><div className="grow" />
      <button className="primary" onClick={() => act(() => api.post('/api/mt/sync/retry-all'), r => `Đã đưa ${r.queued} đơn lỗi có thể khôi phục vào hàng chờ`)} data-testid="retry-all">Retry All Recoverable Errors</button></div>
    <div className="kpis">
      <Kpi label="Total Received" value={num(t.received)} /><Kpi kind="good" label="Total Synced" value={num(t.synced)} /><Kpi kind="warn" label="Pending" value={num(t.pending)} /><Kpi label="Processing" value={num(t.processing)} />
      <Kpi kind="bad" label="Failed" value={num(t.failed)} /><Kpi kind="warn" label="Duplicate" value={num(t.duplicate)} /><Kpi kind="warn" label="Needs Review" value={num(t.review)} />
    </div>
    <Card title="Theo Team / nơi ghi" testid="sync-teams"><div className="tbl-wrap"><table className="tbl">
      <thead><tr><th>Team</th><th>Gmail</th><th>Drive</th><th>Sheets</th><th className="num">Nhận hôm nay</th><th className="num">Sync hôm nay</th><th className="num">Chờ</th><th className="num">Lỗi</th><th className="num">Tỷ lệ</th><th>Sync thành công gần nhất</th><th>Lỗi gần nhất</th><th>Retry tiếp</th><th /></tr></thead>
      <tbody>{rows.map(r => { const [k, l] = SH[r.sheets_status] || SH.unchecked; return <tr key={r.id}>
        <td>{r.id ? <a href="#" onClick={e => { e.preventDefault(); go(`/teams/${r.id}`); }}><TeamTag code={r.code} color={r.color} /> {r.name}</a> : <><TeamTag code={r.code} color={r.color} /> {r.name}</>}</td>
        <td><StatusChip kind="info">Gmail tổng</StatusChip></td><td>{r.drive_status === 'active' ? <StatusChip kind="good">Thư mục Team</StatusChip> : <StatusChip kind="neutral">Thư mục chung</StatusChip>}</td>
        <td><StatusChip kind={k}>{l}</StatusChip>{r.auto_sync ? <span className="muted small"> · Auto</span> : ''}</td>
        <td className="num">{r.received_today}</td><td className="num">{r.synced_today}</td><td className="num">{r.pending}</td><td className="num">{r.failed}</td><td className="num">{pct(r.rate)}</td><td className="small">{when(r.last_success)}</td>
        <td className="small err" title={r.last_error || ''}>{r.paused || (r.last_error || '').slice(0, 60)}</td><td className="small">{when(r.next_retry)}</td>
        <td className="nowrap">{r.id ? <>
          <button className="sm" onClick={() => act(() => api.post(`/api/mt/teams/${r.id}/retry-failed`), x => `Đã đưa ${x.queued} đơn vào hàng chờ`)}>Retry Team</button>
          {r.paused || !r.sync_enabled ? <button className="sm" onClick={() => act(() => api.post(`/api/mt/teams/${r.id}/resume`), 'Đã tiếp tục')}>Resume</button> : <button className="sm" onClick={() => act(() => api.patch(`/api/mt/teams/${r.id}`, { sync_enabled: false }), 'Đã tạm dừng — đơn vẫn lưu trong hàng chờ')}>Pause</button>}
          <button className="sm" onClick={() => act(() => api.post(`/api/mt/teams/${r.id}/test`), x => (x.ok ? 'Kết nối hợp lệ' : 'Kết nối có lỗi — xem Team'))}>Verify</button>
          <button className="sm" onClick={async () => { try { setPv({ team: r, data: await api.post(`/api/mt/teams/${r.id}/preview`, {}) }); } catch (e) { notify(e.message, 'error'); } }}>Preview Next Write</button>
        </> : <button className="sm" onClick={() => go('/orders-2027')}>Mở Order 2027</button>}
          {r.sheet_url && <a className="btn sm" href={r.sheet_url} target="_blank" rel="noopener noreferrer">Sheet</a>}</td></tr>; })}</tbody></table></div></Card>
    <Card title={view === 'pending' ? 'Đơn đang chờ' : 'Lỗi & cần kiểm tra'} extra={<div className="seg"><button className={view === 'error' ? 'on' : ''} onClick={() => setView('error')}>Lỗi</button><button className={view === 'pending' ? 'on' : ''} onClick={() => setView('pending')}>Đang chờ</button></div>} testid="sync-errors">
      {!data.errors.length ? <Empty>Không có đơn</Empty> : <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Team</th><th>Account</th><th>Đơn</th><th>Tracking</th><th>Trạng thái</th><th>Mô tả</th><th>Mã</th><th className="num">Retry</th><th>Lần tới</th><th /></tr></thead>
        <tbody>{data.errors.map(e => <tr key={e.order_id} className="click" onClick={() => setErr(e)}><td><TeamTag code={e.team_code} color={e.team_color} /></td><td>{e.acc_name}</td><td>STT {e.stt}</td><td className="mono small">{e.tracking}</td><td>{e.status}</td><td className="small">{(e.last_error || '').slice(0, 80)}</td><td className="mono small">{e.code}</td><td className="num">{e.retry_count}</td><td className="small">{when(e.next_attempt_at)}</td>
          <td onClick={ev => ev.stopPropagation()}><button className="sm" onClick={() => act(() => api.post('/api/mt/orders/retry', { orderIds: [e.order_id] }), 'Đã đưa vào hàng chờ')}>Thử lại</button></td></tr>)}</tbody></table></div>}
    </Card>
    {err && <Drawer title={`Lỗi đồng bộ — STT ${err.stt}`} onClose={() => setErr(null)} width={520} testid="error-detail" footer={<><button onClick={() => { setOrder(err.order_id); setErr(null); }}>Mở đơn</button><div className="grow" /><button className="primary" onClick={() => { act(() => api.post('/api/mt/orders/retry', { orderIds: [err.order_id] }), 'Đã đưa vào hàng chờ'); setErr(null); }}>Thử lại</button></>}>
      <div className="kv"><span>Team</span><span>{err.team_name || 'Chưa phân Team'}</span><span>Account</span><span>{err.acc_name}</span><span>Order ID</span><span>#{err.order_id} (STT {err.stt})</span><span>Tracking</span><span className="mono">{err.tracking}</span>
        <span>Thời gian</span><span>{when(err.updated_at)}</span><span>Mô tả lỗi</span><span className="err">{err.last_error}</span><span>Mã lỗi API</span><span className="mono">{err.code}</span><span>Số lần retry</span><span>{err.retry_count}</span><span>Retry tiếp theo</span><span>{when(err.next_attempt_at)}</span></div>
      <div className="alert info"><b>Cách khắc phục:</b> {err.fix}</div>
    </Drawer>}
    {order && <OrderDrawer id={order} onClose={() => setOrder(null)} notify={notify} onRetry={reload} />}
    {pv && <Drawer title={`Preview Next Write — Team ${pv.team.code}`} onClose={() => setPv(null)} width={640}>
      <p className="small muted">Chỉ đọc — không ghi gì lên Google Sheets.</p>
      {!pv.data.plans.length ? <Empty>Không có đơn mới cần ghi</Empty> : pv.data.plans.map(p => <div key={p.orderId} className="pv"><b>Đơn STT {p.stt}</b>{p.blocking?.length ? <span className="err"> — {p.blocking.join('; ')}</span> : null}
        {p.items.map((it, i) => <div key={i} className="small">Dòng {it.row ?? '?'}: {it.cells.filter(c => c.category === 'write').map(c => `${c.letter}=${String(c.value ?? '').slice(0, 30)}`).join(' · ')}</div>)}</div>)}
    </Drawer>}
    <span hidden>{money(0)}</span>
  </div>;
}
