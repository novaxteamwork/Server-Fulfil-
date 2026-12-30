import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { openDrive } from '../ui.jsx';
import { useData, qs, Card, Drawer, TeamTag, SyncBadge, Pager, money, num, when, dmy, Empty, SYNC } from './common.jsx';

const COLS = [['date', 'Date', true], ['team', 'Team', true], ['seller', 'Seller', true], ['account', 'Account', true], ['gmail', 'Gmail', true], ['buyer', 'Buyer', true], ['order', 'Order Number', false], ['tracking', 'Tracking', true], ['label', 'Label PDF', true],
  ['mockup', 'Mockup', true], ['type', 'Type', true], ['size', 'Size', true], ['color', 'Color', true], ['qty', 'Quantity', true], ['earning', 'Earning', true], ['sync', 'Sync Status', true], ['last', 'Last Sync', true]];
const SORTABLE = { date: 'date', team: 'team', seller: 'seller', account: 'account', buyer: 'buyer', tracking: 'tracking', earning: 'earning' };
const param = k => new URLSearchParams(location.search).get(k) || '';

export default function AllOrders({ notify, filter, tick, status }) {
  const [f, setF] = useState(() => ({ team: param('team') || filter.team, seller: param('seller'), account: param('account'), status: param('status'), q: '', page: 1, size: 50, sort: 'stt', dir: 'desc', useRange: true }));
  useEffect(() => { if (!param('team')) setF(x => ({ ...x, team: filter.team, page: 1 })); }, [filter.team]);
  const dates = f.useRange ? { range: filter.range, from: filter.range === 'custom' ? filter.from : '', to: filter.range === 'custom' ? filter.to : '' } : {};
  const query = qs({ gmail: filter.gmail, team: f.team, seller: f.seller, account: f.account, status: f.status, q: f.q, page: f.page, size: f.size, sort: f.sort, dir: f.dir, ...dates });
  const { data, reload } = useData(`/api/mt/orders?${query}`, [tick]);
  const sellers = useData('/api/mt/sellers').data || [];
  const [vis, setVis] = useState(() => { try { return JSON.parse(localStorage.getItem('pc.ordersCols')) || Object.fromEntries(COLS.map(c => [c[0], c[2]])); } catch { return Object.fromEntries(COLS.map(c => [c[0], c[2]])); } });
  const [colMenu, setColMenu] = useState(false); const [sel, setSel] = useState(new Set()); const [open, setOpen] = useState(() => Number(param('order')) || null);
  const set = p => setF(x => ({ ...x, page: 1, ...p }));
  const sortBy = k => setF(x => ({ ...x, sort: SORTABLE[k], dir: x.sort === SORTABLE[k] && x.dir === 'desc' ? 'asc' : 'desc' }));
  const v = k => vis[k] !== false;
  const retry = async () => { try { const r = await api.post('/api/mt/orders/retry', { orderIds: [...sel] }); notify(`Đã đưa ${r.queued} đơn vào hàng chờ đồng bộ (đúng nơi ghi của từng Team)`); setSel(new Set()); reload(); } catch (e) { notify(e.message, 'error'); } };
  const exportXlsx = async () => { try { const ids = sel.size ? [...sel] : (data?.rows || []).map(o => o.id); await api.download('/api/export', { ids }, 'orders.xlsx'); } catch (e) { notify(e.message, 'error'); } };
  return <div className="mt-page" data-testid="all-orders">
    <div className="page-h"><div><h1>All Orders</h1><div className="muted small">Toàn bộ đơn của mọi Team. Một đơn nhiều sản phẩm vẫn là một dòng.</div></div><div className="grow" />
      <a className="btn" href={`/api/mt/orders/export.csv?${qs({ team: f.team, seller: f.seller, status: f.status, q: f.q, ...dates })}`}>Export CSV</a>
      <button onClick={exportXlsx}>Export Excel</button>
      <div className="bell-wrap"><button onClick={() => setColMenu(!colMenu)}>Cột hiển thị</button>{colMenu && <div className="notif colmenu" onMouseLeave={() => setColMenu(false)}>{COLS.map(([k, l]) => <label key={k}><input type="checkbox" checked={v(k)} onChange={e => { const n = { ...vis, [k]: e.target.checked }; setVis(n); localStorage.setItem('pc.ordersCols', JSON.stringify(n)); }} /> {l}</label>)}</div>}</div>
    </div>
    <div className="filters">
      <input placeholder="Tìm Tracking, Buyer, Order Number…" value={f.q} onChange={e => set({ q: e.target.value })} data-testid="orders-search" />
      <select value={f.team} onChange={e => set({ team: e.target.value })}><option value="all">Tất cả Team</option>{(status?.teams || []).map(t => <option key={t.id} value={t.id}>{t.code}</option>)}<option value="none">Chưa phân Team</option></select>
      <select value={f.seller} onChange={e => set({ seller: e.target.value })}><option value="">Tất cả Seller</option>{sellers.map(s => <option key={s.id} value={s.id}>{s.name} ({s.team_code || '—'})</option>)}</select>
      <select value={f.status} onChange={e => set({ status: e.target.value })} data-testid="orders-status"><option value="">Mọi trạng thái Sync</option>{Object.entries(SYNC).map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}</select>
      <label className="small"><input type="checkbox" checked={f.useRange} onChange={e => set({ useRange: e.target.checked })} /> Theo khoảng ngày ở thanh trên</label>
      <div className="grow" />{sel.size > 0 && <><span className="muted">Đã chọn {sel.size}</span><button className="primary" onClick={retry} data-testid="bulk-retry">Bulk Retry Sync</button></>}
    </div>
    <Card className="flush">{!data ? <div className="pad muted">Đang tải…</div> : !data.rows.length ? <Empty>Không có đơn phù hợp</Empty> : <>
      <div className="tbl-wrap sticky"><table className="tbl resizable" data-testid="orders-table">
        <thead><tr><th><input type="checkbox" checked={data.rows.every(o => sel.has(o.id))} onChange={e => setSel(e.target.checked ? new Set(data.rows.map(o => o.id)) : new Set())} /></th><th>STT</th>
          {COLS.filter(c => v(c[0])).map(([k, l]) => <th key={k} className={SORTABLE[k] ? 'sortable' : ''} onClick={() => SORTABLE[k] && sortBy(k)}>{l}{f.sort === SORTABLE[k] ? (f.dir === 'asc' ? ' ▲' : ' ▼') : ''}</th>)}<th /></tr></thead>
        <tbody>{data.rows.map(o => <tr key={o.id} className={'click' + (sel.has(o.id) ? ' sel' : '')} onClick={() => setOpen(o.id)}>
          <td onClick={e => e.stopPropagation()}><input type="checkbox" checked={sel.has(o.id)} onChange={() => setSel(s => { const n = new Set(s); n.has(o.id) ? n.delete(o.id) : n.add(o.id); return n; })} /></td><td className="muted">{o.stt}</td>
          {v('date') && <td className="nowrap">{dmy(o.date)}</td>}{v('team') && <td><TeamTag code={o.team_code} color={o.team_color} /></td>}{v('seller') && <td>{o.seller || '—'}</td>}{v('account') && <td><b>{o.acc_name}</b></td>}{v('gmail') && <td className="small">{o.gmail_name || '—'}</td>}
          {v('buyer') && <td>{o.buyer_id}</td>}{v('order') && <td className="mono small">{o.marketplace_order_id || '—'}</td>}{v('tracking') && <td className="mono small">{o.tracking}</td>}
          {v('label') && <td onClick={e => e.stopPropagation()}>{o.label_url ? <button className="link sm pdf" onClick={() => openDrive(o.label_url)}>PDF</button> : '—'}</td>}
          {v('mockup') && <td>{o.mockup_id ? <img className="thumb" loading="lazy" src={`/api/o27/mockups/${o.mockup_id}/image`} alt="" /> : '—'}</td>}
          {v('type') && <td>{o.type || '—'}</td>}{v('size') && <td>{o.size || '—'}</td>}{v('color') && <td>{o.color || '—'}</td>}{v('qty') && <td className="num">{o.quantity ?? '—'}{o.items > 1 ? <span className="muted small"> ({o.items} SP)</span> : ''}</td>}
          {v('earning') && <td className="num">{money(o.earning)}</td>}{v('sync') && <td><SyncBadge s={o.sync_status} /></td>}{v('last') && <td className="small">{when(o.last_sync)}</td>}
          <td className="nowrap" onClick={e => e.stopPropagation()}>{o.sheet_row && o.dest && <a className="btn sm" target="_blank" rel="noopener noreferrer" href={`https://docs.google.com/spreadsheets/d/${o.dest.split(':')[0]}/edit#gid=${o.dest.split(':')[1]}&range=A${o.sheet_row}`}>Dòng {o.sheet_row}</a>}</td>
        </tr>)}</tbody></table></div>
      <Pager page={data.page} size={data.size} total={data.total} onPage={p => setF(x => ({ ...x, page: p }))} /></>}</Card>
    {open && <OrderDrawer id={open} onClose={() => setOpen(null)} notify={notify} onRetry={reload} />}
  </div>;
}

export function OrderDrawer({ id, onClose, notify, onRetry }) {
  const { data } = useData(`/api/mt/orders/${id}`);
  const o = data?.order;
  return <Drawer title={o ? `Đơn STT ${o.stt} — ${o.acc_name}` : 'Đơn hàng'} onClose={onClose} width={640} testid="order-drawer"
    footer={o && <><div className="grow" /><button className="primary" onClick={async () => { try { await api.post('/api/mt/orders/retry', { orderIds: [o.id] }); notify('Đã đưa vào hàng chờ'); onRetry?.(); } catch (e) { notify(e.message, 'error'); } }}>Thử lại đồng bộ</button></>}>
    {!data ? <div className="muted">Đang tải…</div> : <>
      <h4>Thông tin đơn</h4>
      <div className="kv"><span>Ngày</span><span>{dmy(o.date)}{o.sale_date && o.sale_date !== o.date ? ` (Order Date ${dmy(o.sale_date)})` : ''}</span><span>Buyer</span><span>{o.buyer_id}</span><span>Order Number</span><span className="mono">{o.marketplace_order_id || '—'}</span>
        <span>Tracking</span><span className="mono">{o.tracking}</span><span>Earning</span><span>{money(o.earning)}</span><span>Trạng thái Sync</span><span><SyncBadge s={o.sync_status} /></span></div>
      <h4>Team · Seller · Account</h4>
      <div className="kv"><span>Team (lúc nhận đơn)</span><span>{data.team ? <><TeamTag code={data.team.code} color={data.team.color} /> {o.team}</> : <span className="err">Chưa phân Team — không ghi Google Sheets</span>}</span>
        <span>Seller</span><span>{o.seller || '—'}</span><span>Account</span><span>{data.account ? `${data.account.acc_name} (${data.account.id})` : o.acc_name}</span>
        <span>Nơi ghi</span><span>{data.team?.dest_active ? `Sheet của Team (${data.team.sheet_name})` : 'Nơi ghi Order 2027 hiện tại'}</span></div>
      <h4>Sản phẩm ({data.items.length})</h4>
      {data.items.length ? <table className="tbl"><thead><tr><th>#</th><th>Loại</th><th>Size</th><th>Color</th><th>SL</th></tr></thead><tbody>{data.items.map(i => <tr key={i.id}><td>{i.pos + 1}</td><td>{i.loai_ao || '—'}</td><td>{i.size || '—'}</td><td>{i.color || '—'}</td><td>{i.qty ?? '—'}</td></tr>)}</tbody></table> : <Empty />}
      <h4>Shipping Label</h4>
      {data.labels.map(l => <div key={l.id} className="small">V{l.version} · {l.filename} {l.active ? <b>(đang dùng)</b> : ''} <button className="link sm" onClick={() => openDrive(l.drive_link)}>Mở PDF</button> <a className="link sm" href={`/api/labels/${l.id}/pdf`} target="_blank" rel="noopener noreferrer">Xem bản lưu</a></div>)}
      <h4>Mockup</h4>
      {data.mockups.length ? <div className="mk-row">{data.mockups.map(m => <div key={m.id} className="small">{m.status === 'uploaded' ? <img className="thumb lg" loading="lazy" src={`/api/o27/mockups/${m.id}/image`} alt="" /> : <span className={m.status === 'failed' ? 'err' : 'muted'}>{m.status}{m.error ? ` — ${m.error}` : ''}</span>}</div>)}</div> : <Empty>Không có mockup</Empty>}
      <h4>Email nguồn</h4>
      {data.email.length ? data.email.map(e => <div key={e.id} className="small">{when(e.received_at)} · {e.subject} · ref {e.gmail_message_id || '—'} · {e.status}</div>) : <Empty>Nhập tay / không có email</Empty>}
      <h4>Google Sheets destination & lịch sử Sync</h4>
      {data.sync.length ? data.sync.map((s, i) => <div key={i} className="syncrow"><SyncBadge s={s.status === 'writing' || s.status === 'verify' ? 'pending' : s.status === 'duplicate' ? 'review' : s.status} /> <a href={s.url} target="_blank" rel="noopener noreferrer" className="small mono">{s.sid.slice(0, 10)}… GID {s.gid}{s.row ? ` · dòng ${s.row}` : ''}</a>
        {s.last_error && <div className="small err">{s.last_error}</div>}{s.fix && <div className="small muted">Cách khắc phục: {s.fix.fix}</div>}<div className="small muted">Retry {s.retry_count} · lần tới {when(s.next_attempt_at)} · đồng bộ {when(s.synced_at)}</div></div>) : <Empty>Chưa đồng bộ</Empty>}
      {data.sync_log.length > 0 && <details><summary className="small">Nhật ký đồng bộ ({data.sync_log.length})</summary>{data.sync_log.map((l, i) => <div key={i} className="small">{when(l.at)} · {l.action} · {l.ok ? '✓' : '✗'} {l.message}</div>)}</details>}
      <h4>Audit</h4>{data.audit.length ? data.audit.map((l, i) => <div key={i} className="small">{when(l.at)} · {l.action} · {l.result}</div>) : <Empty>Không có</Empty>}
    </>}
  </Drawer>;
}
