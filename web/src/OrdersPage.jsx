import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import Grid from './Grid.jsx';
import { COLS, COL, VIEWS, ALL_KEYS, isEditable, cellText, sortValue, toTSV, fmtDate } from './columns.js';
import { Modal, Popover, PdfViewer, ImagePreview, copyText, openDrive } from './ui.jsx';
import { enrichOrder, normalizeField, driveId } from '../../server/logic.js';
import { useT12, T12Bar, T12PreviewModal, T12_COLOR } from './T12Sync.jsx';
const SYNC_COL = { ...COL.status, title: 'Đồng bộ', kind: 'sync', optionKey: null, width: 118 };
const SYNC_LABELS = ['Đã đồng bộ', 'Đang chờ', 'Đang đồng bộ', 'Chưa đồng bộ', 'Lỗi đồng bộ', 'Trùng đơn', 'Cần kiểm tra', 'Label cập nhật'];
const SYNC_SUMMARY = ['Đã đồng bộ', 'Đang chờ', 'Chưa đồng bộ', 'Lỗi đồng bộ', 'Cần kiểm tra'];

const PREF_KEY = 'pod.prefs.v1';
const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch { return {}; } };
const DEFAULT_FROZEN = { didon: 2, design: 3, finance: 2, all: 2 };
const EMPTY_F = { from: '', to: '', team: '', seller: '', acc: '', ff: '', status: '', q: '' };

export default function OrdersPage({ state, refreshState, notify }) {
  const [orders, setOrders] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [prefs, setPrefs] = useState(() => ({ view: 'didon', widths: {}, hidden: { all: ['reserved_y'] }, frozen: DEFAULT_FROZEN, zoom: 1, showLetters: false, demoBar: true, filters: EMPTY_F, sort: { key: null, dir: null }, ...loadPrefs() }));
  const [rowSel, setRowSel] = useState(new Set());
  const [saving, setSaving] = useState({ pending: 0, last: null, error: null });
  const [flashId, setFlashId] = useState(null);
  const [modal, setModal] = useState(null);
  const [menu, setMenu] = useState(null);
  const undoStack = useRef([]);
  const [t12, reloadT12] = useT12();
  const [t12Preview, setT12Preview] = useState(null);
  const opts = state.settings.options;
  const mode = state.mode;

  useEffect(() => { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); }, [prefs]);
  const setPref = (k, v) => setPrefs(p => ({ ...p, [k]: typeof v === 'function' ? v(p[k]) : v }));
  const f = prefs.filters || EMPTY_F;
  const setF = (k, v) => setPref('filters', x => ({ ...EMPTY_F, ...x, [k]: v }));

  const load = useCallback(async () => {
    try { setOrders(await api.get('/api/orders')); setLoaded(true); } catch (e) { notify(e.message, 'error'); }
  }, []); // eslint-disable-line
  useEffect(() => { load(); }, [load, mode]);

  // ---------- Lưu tự động + hoàn tác ----------
  const byId = useMemo(() => new Map(orders.map(o => [o.id, o])), [orders]);
  const applyLocal = (list) => setOrders(prev => { const m = new Map(list.map(o => [o.id, o])); return prev.map(o => m.get(o.id) || o); });
  const commit = useCallback(async (updates, meta = {}) => {
    if (!updates.length) return;
    const undo = [];
    const optimistic = [];
    for (const u of updates) {
      const cur = byId.get(u.id); if (!cur) continue;
      const before = {}, local = { ...cur };
      for (const [k, v] of Object.entries(u.changes)) {
        before[k] = k === 'date' ? (cur.date || '') : cur[k] ?? '';
        try { local[k] = normalizeField(k, v); } catch { local[k] = v; }
      }
      undo.push({ id: u.id, before, after: u.changes });
      optimistic.push(enrichOrder(local));
    }
    applyLocal(optimistic);
    if (!meta.isUndo) { undoStack.current.push(undo); if (undoStack.current.length > 100) undoStack.current.shift(); }
    setSaving(s => ({ ...s, pending: s.pending + 1, error: null }));
    try {
      const res = await api.post('/api/orders/bulk', { updates });
      applyLocal(res);
      setSaving(s => ({ pending: s.pending - 1, last: new Date(), error: null }));
    } catch (e) {
      applyLocal(updates.map(u => byId.get(u.id)).filter(Boolean)); // hoàn nguyên
      if (!meta.isUndo) undoStack.current.pop();
      setSaving(s => ({ ...s, pending: s.pending - 1, error: e.message }));
      notify('Lỗi lưu: ' + e.message, 'error');
    }
  }, [byId]); // eslint-disable-line
  const undo = useCallback(() => {
    const last = undoStack.current.pop();
    if (!last) { notify('Không có thao tác để hoàn tác', 'warn'); return; }
    commit(last.map(u => ({ id: u.id, changes: u.before })), { isUndo: true });
    notify(`Đã hoàn tác ${last.length} dòng`);
  }, [commit]); // eslint-disable-line

  // ---------- Lọc + sắp xếp ----------
  const view = VIEWS.find(v => v.id === prefs.view) || VIEWS[0];
  const hidden = new Set(prefs.hidden?.[view.id] ?? (view.id === 'all' ? ['reserved_y'] : []));
  // Cột P "Status" trên trang Order = cột BÁO ĐỒNG BỘ (Poshmark US T12) — chỉ xem, không sửa tay
  const columns = view.keys.filter(k => !hidden.has(k)).map(k => (k === 'status' ? SYNC_COL : COL[k]));
  const frozen = Math.min(prefs.frozen?.[view.id] ?? DEFAULT_FROZEN[view.id], columns.length);
  const pasteKeys = view.id === 'all' ? ALL_KEYS : columns.map(c => c.key);

  const syncSig = t12 ? Object.entries(t12.byOrder).map(([k, v]) => `${k}:${v.label}`).join('|') : '';
  const ordersView = useMemo(() => orders.map(o => ({ ...o, status: t12?.byOrder[o.id]?.label || 'Chưa đồng bộ' })), [orders, syncSig]); // eslint-disable-line react-hooks/exhaustive-deps
  const distinct = key => [...new Set(orders.map(o => o[key]).filter(Boolean))].sort();
  const rows = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    let r = ordersView.filter(o =>
      (!f.from || (o.date && o.date >= f.from)) && (!f.to || (o.date && o.date <= f.to)) &&
      (!f.team || o.team === f.team) && (!f.seller || o.seller === f.seller) && (!f.acc || o.acc_name === f.acc) &&
      (!f.ff || o.ff === f.ff) && (!f.status || !SYNC_LABELS.includes(f.status) || o.status === f.status) &&
      (!q || COLS.some(c => cellText(o, c).toLowerCase().includes(q))));
    const s = prefs.sort;
    if (s?.key && COL[s.key]) {
      const col = COL[s.key], dir = s.dir === 'desc' ? -1 : 1;
      r = [...r].sort((a, b) => { const x = sortValue(a, col), y = sortValue(b, col); if (x === y) return a.stt - b.stt; if (x === null) return 1; if (y === null) return -1; return (x < y ? -1 : 1) * dir; });
    }
    return r;
  }, [ordersView, f, prefs.sort]);
  const onSort = key => setPref('sort', s => (s.key !== key ? { key, dir: 'asc' } : s.dir === 'asc' ? { key, dir: 'desc' } : { key: null, dir: null }));

  const counts = useMemo(() => { const c = { total: rows.length }; for (const o of rows) c[o.status] = (c[o.status] || 0) + 1; return c; }, [rows]);
  const statusColor = useCallback(v => opts.status.find(s => s.value === v)?.color || '#6b7280', [opts]);
  const selectedRows = () => rows.filter(r => rowSel.has(r.id));

  // ---------- Thao tác ----------
  const flash = id => { setFlashId(id); setTimeout(() => setFlashId(null), 4000); };
  const afterInbound = async (r) => {
    await load(); refreshState();
    const kind = { processed: 'ok', updated: 'ok', duplicate: 'warn', needs_review: 'warn', ignored: 'warn', error: 'error' }[r.status] || 'ok';
    notify(r.message || r.status, kind);
    if (r.orderId && (r.status === 'processed' || r.status === 'updated')) flash(r.orderId);
  };
  const simulate = async kind => { try { await afterInbound(await api.post('/api/demo/simulate', { kind })); } catch (e) { notify(e.message, 'error'); } };
  const resetDemo = async () => {
    if (!confirm('Khôi phục toàn bộ dữ liệu Demo? Mọi thay đổi trong Demo sẽ bị xoá (dữ liệu Live không bị ảnh hưởng).')) return;
    try { await api.post('/api/demo/reset'); undoStack.current = []; setRowSel(new Set()); await load(); refreshState(); notify('Đã khôi phục dữ liệu Demo'); } catch (e) { notify(e.message, 'error'); }
  };
  const sync = async () => {
    try { const r = await api.post('/api/sync'); notify(r.message, r.ok ? 'ok' : 'warn'); await load(); refreshState(); } catch (e) { notify(e.message, 'error'); }
  };
  const exportXlsx = async scope => {
    const ids = scope === 'all' ? undefined : scope === 'filtered' ? rows.map(r => r.id) : selectedRows().map(r => r.id);
    if (scope === 'selected' && !ids.length) return notify('Chưa chọn dòng nào (bấm vào cột STT để chọn dòng)', 'warn');
    try { const name = await api.download('/api/export', { ids }, 'export.xlsx'); notify(`Đã xuất ${name}`); } catch (e) { notify(e.message, 'error'); }
  };
  const copyForSheets = async () => {
    const sel = selectedRows().length ? selectedRows() : rows;
    const m = sel.map(o => COLS.map(c => (c.key === 'reserved_y' ? '' : cellText(o, c))));
    await copyText(toTSV(m));
    notify(`Đã sao chép ${m.length} dòng (A:AH, 34 cột) — dán vào ô A của Google Sheets`);
  };
  const addRow = async () => { try { const o = await api.post('/api/orders'); setOrders(p => [...p, o]); flash(o.id); } catch (e) { notify(e.message, 'error'); } };
  const deleteRows = async () => {
    const sel = selectedRows(); if (!sel.length) return notify('Chọn dòng cần xoá bằng cách bấm cột STT', 'warn');
    if (!confirm(`Xoá ${sel.length} đơn đã chọn?`)) return;
    try { await api.post('/api/orders/delete', { ids: sel.map(o => o.id) }); setRowSel(new Set()); await load(); notify(`Đã xoá ${sel.length} đơn`); } catch (e) { notify(e.message, 'error'); }
  };

  const uploadImage = async (row, field, file) => {
    if (!/^image\/(png|jpeg)$/.test(file.type)) return notify('Chỉ hỗ trợ ảnh PNG hoặc JPG', 'error');
    const fd = new FormData(); fd.append('orderId', row.id); fd.append('field', field); fd.append('file', file);
    notify('Đang tải ảnh lên Drive…');
    try { const o = await api.form('/api/upload/image', fd); applyLocal([o]); undoStack.current.push([{ id: row.id, before: { [field]: row[field] || '' }, after: { [field]: o[field] } }]); notify('Đã tải ảnh lên và lưu link'); } catch (e) { notify(e.message, 'error'); }
  };
  const pickFromDrive = async (row, field) => {
    try {
      const p = await api.get('/api/google/picker');
      await loadGapi();
      const picker = new window.google.picker.PickerBuilder().addView(window.google.picker.ViewId.DOCS_IMAGES).setOAuthToken(p.token).setDeveloperKey(p.api_key).setAppId(p.app_id)
        .setCallback(d => { if (d.action === 'picked') commit([{ id: row.id, changes: { [field]: d.docs[0].url } }]); }).build();
      picker.setVisible(true);
    } catch (e) { notify(e.message, 'error'); }
  };
  const actions = {
    openLabel: row => setModal({ type: 'pdf', row }),
    previewImage: (value, row, field) => setModal({ type: 'img', value, title: `${COL[field]?.title} — STT ${row.stt}` }),
    copy: async (t, msg) => { await copyText(t); notify(msg || 'Đã sao chép'); },
    uploadImage,
    imageMenu: (anchor, row, field, pickFile) => setMenu({ anchor, row, field, pickFile }),
  };

  // Cột STT: chấm trạng thái đồng bộ Poshmark US T12 (không thêm cột, không đổi dữ liệu xuất)
  const renderSheetStt = useCallback((col, row) => {
    if (col.kind !== 'sync' || !t12) return undefined;
    const x = t12.byOrder[row.id]; const label = row.status;
    const miss = ['type', 'size', 'color', 'ff', 'design_mt'].filter(k => !row[k]).map(k => COL[k].title);
    const tip = `Poshmark US T12: ${label}${x?.row ? ` (dòng ${x.row})` : ''}${x?.origin === 'sheet' ? ' — có sẵn trên Sheet (seller nhập)' : ''}${x?.mockup === 'pending' ? '\nMockup MT: chờ upload — sẽ tự bổ sung cột U' : ''}${x?.error ? `\n${x.error}` : ''}\n${miss.length ? `Chưa đủ thông tin đi đơn: thiếu ${miss.join(', ')}` : 'Đủ thông tin đi đơn'}`;
    return <span className="badge" title={tip} data-t12={label} style={{ '--c': T12_COLOR[label] }}>{label}</span>;
  }, [t12]);
  const labelBtn = useRef(null), exportBtn = useRef(null);
  const savingText = saving.pending ? 'Đang lưu…' : saving.error ? `⚠ Lỗi lưu` : saving.last ? `✓ Đã lưu ${saving.last.toLocaleTimeString('vi-VN')}` : '✓ Tự động lưu';

  return (
    <div className="orders">
      <div className="toolbar">
        <div className="summary" data-testid="summary">
          <span>Tổng đơn <b>{counts.total}</b></span>
          {SYNC_SUMMARY.map(l => <span key={l} style={{ '--c': T12_COLOR[l] }} className="dot" data-testid={`sum-${l}`}>{l} <b>{counts[l] || 0}</b></span>)}
        </div>
        <div className="sep" />
        <label className="f">Từ <input type="date" value={f.from} onChange={e => setF('from', e.target.value)} aria-label="Từ ngày" /></label>
        <label className="f">Đến <input type="date" value={f.to} onChange={e => setF('to', e.target.value)} aria-label="Đến ngày" /></label>
        <button className="sm" onClick={() => { setF('from', state.today); setF('to', state.today); }} title="Lọc đơn hôm nay">Hôm nay</button>
        <Sel label="Team" v={f.team} on={v => setF('team', v)} list={distinct('team')} />
        <Sel label="Seller" v={f.seller} on={v => setF('seller', v)} list={distinct('seller')} />
        <Sel label="Tài khoản" v={f.acc} on={v => setF('acc', v)} list={distinct('acc_name')} />
        <Sel label="FF" v={f.ff} on={v => setF('ff', v)} list={[...new Set([...opts.ff, ...distinct('ff')])]} />
        <Sel label="Đồng bộ" v={f.status} on={v => setF('status', v)} list={SYNC_LABELS} />
        <input className="search" placeholder="Tìm kiếm (ID Cus., tracking, mã đơn…)" value={f.q} onChange={e => setF('q', e.target.value)} />
        {Object.values(f).some(Boolean) && <button className="sm link" onClick={() => setPref('filters', EMPTY_F)}>Xoá lọc</button>}
        <div className="grow" />
        <button onClick={sync} title={mode === 'demo' ? 'Demo: không có hộp thư thật' : 'Đồng bộ Gmail ngay'}>↻ Sync Now</button>
        <button onClick={() => setModal({ type: 'upload' })}>⤒ Upload Label</button>
        <button ref={exportBtn} onClick={() => setMenu({ type: 'export', anchor: exportBtn.current })}>⤓ Export Excel ▾</button>
        <button onClick={() => setModal({ type: 'cols' })} title="Cài đặt cột">Cài đặt cột</button>
      </div>

      <div className="viewbar">
        {VIEWS.map(v => <button key={v.id} className={'tab' + (v.id === view.id ? ' on' : '')} onClick={() => setPref('view', v.id)} data-view={v.id}>{v.name}</button>)}
        <div className="sep" />
        <button className="sm" onClick={addRow}>+ Thêm dòng</button>
        <button className="sm" onClick={() => rowSel.size ? setModal({ type: 'bulk' }) : notify('Chọn nhiều dòng bằng cách bấm/Shift/Ctrl vào cột STT', 'warn')}>Sửa hàng loạt{rowSel.size ? ` (${rowSel.size})` : ''}</button>
        <button className="sm" onClick={copyForSheets} title="Sao chép dòng đã chọn (hoặc đang lọc) theo đúng 34 cột A:AH">Sao chép cho Google Sheets</button>
        <button className="sm" onClick={undo} title="Ctrl+Z">↺ Hoàn tác</button>
        <button className="sm danger" onClick={deleteRows} disabled={!rowSel.size}>Xoá dòng</button>
        {rowSel.size > 0 && <span className="muted small">Đã chọn {rowSel.size} dòng</span>}
        <div className="grow" />
        <span className={'saving' + (saving.error ? ' err' : saving.pending ? ' busy' : '')} title={saving.error || ''} data-testid="saving">{savingText}</span>
      </div>

      <T12Bar t={t12} reload={reloadT12} selectedIds={[...rowSel]} notify={notify} onPreview={setT12Preview} />

      {mode === 'demo' && (prefs.demoBar ? (
        <div className="demobar">
          <b>Demo:</b>
          <button className="sm" onClick={() => simulate('new')}>Mô phỏng nhận Label</button>
          <button className="sm" onClick={() => simulate('duplicate')}>Mô phỏng Label trùng</button>
          <button className="sm" onClick={() => simulate('update')}>Mô phỏng Label cập nhật</button>
          <button className="sm" onClick={() => setModal({ type: 'upload' })}>Upload PDF thủ công</button>
          <button className="sm" onClick={resetDemo}>Khôi phục dữ liệu Demo</button>
          <div className="grow" />
          <button className="sm link" onClick={() => setPref('demoBar', false)}>Thu gọn</button>
        </div>) : <button className="demobar-mini" onClick={() => setPref('demoBar', true)}>Demo ▸</button>)}

      {loaded ? (
        <Grid rows={rows} columns={columns} frozen={frozen} widthOf={c => prefs.widths[c.key] || c.width}
          onResize={(k, w) => setPref('widths', ws => { const n = { ...ws }; if (w === null) delete n[k]; else n[k] = w; return n; })}
          sort={prefs.sort || {}} onSort={onSort} options={opts} onCommit={commit} onUndo={undo} rowSel={rowSel} setRowSel={setRowSel}
          actions={actions} pasteKeys={pasteKeys} zoom={prefs.zoom} flashId={flashId} statusColor={statusColor} showLetters={prefs.showLetters} notify={notify} renderCell={renderSheetStt} />
      ) : <div className="loading">Đang tải đơn…</div>}

      {menu?.type === 'export' && (
        <Popover anchor={menu.anchor} onClose={() => setMenu(null)}>
          <button onClick={() => exportXlsx('all')}>Xuất tất cả ({orders.length})</button>
          <button onClick={() => exportXlsx('filtered')}>Xuất dòng đang lọc ({rows.length})</button>
          <button onClick={() => exportXlsx('selected')}>Xuất dòng đã chọn ({rowSel.size})</button>
          <hr />
          <button onClick={copyForSheets}>Sao chép dòng để dán vào Google Sheets</button>
        </Popover>
      )}
      {menu?.field && (() => {
        const v = menu.row[menu.field] || ''; const id = driveId(v);
        return (
          <Popover anchor={menu.anchor} onClose={() => setMenu(null)}>
            <div className="pop-title">{COL[menu.field].title} — STT {menu.row.stt}</div>
            <button disabled={!v} onClick={() => actions.previewImage(v, menu.row, menu.field)}>Xem ảnh</button>
            <button disabled={!id} onClick={() => openDrive(v, mode)}>Mở Google Drive</button>
            <button disabled={!v} onClick={() => window.open(v, '_blank', 'noopener')}>Mở link gốc</button>
            <button disabled={!v} onClick={() => actions.copy(v, 'Đã sao chép link')}>Sao chép link</button>
            <hr />
            <button onClick={menu.pickFile}>{v ? 'Thay bằng ảnh tải lên (PNG/JPG)' : 'Tải ảnh lên (PNG/JPG)'}</button>
            <button onClick={() => { const n = prompt('Dán link Google Drive mới:', v); if (n !== null) commit([{ id: menu.row.id, changes: { [menu.field]: n.trim() } }]); }}>{v ? 'Thay link' : 'Nhập link'}</button>
            {mode === 'live' && <button onClick={() => pickFromDrive(menu.row, menu.field)}>Chọn từ Google Drive (cấp quyền)</button>}
            <button disabled={!v} className="danger" onClick={() => commit([{ id: menu.row.id, changes: { [menu.field]: '' } }])}>Xoá link</button>
          </Popover>
        );
      })()}

      {modal?.type === 'pdf' && <PdfViewer order={byId.get(modal.row.id) || modal.row} mode={mode} onClose={() => setModal(null)} notify={notify} />}
      {modal?.type === 'img' && <ImagePreview value={modal.value} title={modal.title} mode={mode} onClose={() => setModal(null)} notify={notify} />}
      {modal?.type === 'upload' && <UploadLabelModal state={state} onClose={() => setModal(null)} onDone={async results => { setModal(null); for (const r of results) await afterInbound(r); }} notify={notify} />}
      {t12Preview && <T12PreviewModal req={t12Preview} onClose={() => setT12Preview(null)} notify={notify} onDone={reloadT12} />}
      {modal?.type === 'bulk' && <BulkEditModal rows={selectedRows()} opts={opts} onClose={() => setModal(null)} onApply={(field, value) => { commit(selectedRows().map(r => ({ id: r.id, changes: { [field]: value } }))); setModal(null); notify(`Đã cập nhật ${COL[field].title} cho ${rowSel.size} dòng`); }} />}
      {modal?.type === 'cols' && <ColumnSettings view={view} prefs={prefs} setPrefs={setPrefs} onClose={() => setModal(null)} />}
    </div>
  );
}

function Sel({ label, v, on, list }) {
  return (
    <select className={'fsel' + (v ? ' on' : '')} value={v} onChange={e => on(e.target.value)} aria-label={label} title={label}>
      <option value="">{label}: Tất cả</option>
      {list.map(x => <option key={x} value={x}>{x}</option>)}
    </select>
  );
}

let gapiPromise;
function loadGapi() {
  if (window.google?.picker) return Promise.resolve();
  gapiPromise ||= new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = 'https://apis.google.com/js/api.js';
    s.onload = () => window.gapi.load('picker', { callback: res }); s.onerror = () => rej(new Error('Không tải được Google Picker')); document.head.appendChild(s);
  });
  return gapiPromise;
}

export function UploadLabelModal({ state, onClose, onDone, notify }) {
  const [files, setFiles] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [accountId, setAccountId] = useState('');
  const [date, setDate] = useState(state.today);
  const [buyerId, setBuyerId] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get('/api/accounts').then(a => { setAccounts(a); if (a[0]) setAccountId(a.find(x => x.enabled)?.id || ''); }); }, []);
  const submit = async () => {
    if (!files.length) return notify('Chọn ít nhất một file PDF', 'warn');
    const fd = new FormData(); files.forEach(f => fd.append('files', f));
    if (accountId) fd.append('accountId', accountId); if (date) fd.append('date', date); if (buyerId.trim()) fd.append('buyerId', buyerId.trim());
    setBusy(true);
    try { onDone(await api.form('/api/labels/upload', fd)); } catch (e) { notify(e.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title="Upload nhãn PDF thủ công" onClose={onClose} testid="upload-modal"
      footer={<><button onClick={onClose}>Huỷ</button><button className="primary" onClick={submit} disabled={busy}>{busy ? 'Đang xử lý…' : 'Tải lên & tạo đơn'}</button></>}>
      <div className="drop-zone" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); setFiles([...e.dataTransfer.files].filter(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name))); }}>
        <input type="file" accept="application/pdf,.pdf" multiple onChange={e => setFiles([...e.target.files])} data-testid="upload-input" />
        <div className="muted small">hoặc kéo thả file PDF vào đây</div>
        {files.map(f => <div key={f.name} className="small mono">{f.name} ({Math.round(f.size / 1024)} KB)</div>)}
      </div>
      <div className="form-grid">
        <label>Tài khoản</label>
        <select value={accountId} onChange={e => setAccountId(e.target.value)}>
          <option value="">— Chưa rõ (đưa vào Label Inbox để duyệt) —</option>
          {accounts.map(a => <option key={a.id} value={a.id}>{a.acc_name} · {a.seller} · {a.team}{a.enabled ? '' : ' (đang tắt)'}</option>)}
        </select>
        <label>Ngày (Date)</label><input type="date" value={date} onChange={e => setDate(e.target.value)} />
        <label>ID Cus. (tuỳ chọn)</label><input value={buyerId} onChange={e => setBuyerId(e.target.value)} placeholder="Để trống nếu PDF đã có thông tin người mua" />
      </div>
      <p className="muted small">Ứng dụng tự trích xuất Tracking, Poshmark Order ID, ID Cus. (nếu có trong PDF), tải PDF lên Drive và tạo dòng mới với SL = 1, Status = Chưa đi. PDF trùng sẽ bị chặn.</p>
    </Modal>
  );
}

function BulkEditModal({ rows, opts, onClose, onApply }) {
  const fields = COLS.filter(c => isEditable(c) && !['label_url', 'status'].includes(c.key)); // Status = cột báo đồng bộ (không sửa tay)
  const [field, setField] = useState('type');
  const [value, setValue] = useState('');
  const col = COL[field];
  const list = col.kind === 'status' ? opts.status.map(s => s.value) : col.optionKey ? opts[col.optionKey] : null;
  let err = ''; try { normalizeField(field, value); } catch (e) { err = e.message; }
  return (
    <Modal title={`Sửa hàng loạt — ${rows.length} dòng`} onClose={onClose} width={460} testid="bulk-modal"
      footer={<><button onClick={onClose}>Huỷ</button><button className="primary" disabled={!!err} onClick={() => onApply(field, value)}>Áp dụng</button></>}>
      <div className="form-grid">
        <label>Cột</label>
        <select value={field} onChange={e => { setField(e.target.value); setValue(''); }}>{fields.map(c => <option key={c.key} value={c.key}>{c.letter} — {c.title}</option>)}</select>
        <label>Giá trị</label>
        {list ? <select value={value} onChange={e => setValue(e.target.value)}><option value="">(để trống)</option>{list.map(o => <option key={o}>{o}</option>)}</select>
          : <input value={value} onChange={e => setValue(e.target.value)} placeholder={col.kind === 'date' ? 'DD/MM/YYYY' : ''} />}
      </div>
      {err && <div className="err small">{err}</div>}
      <p className="muted small">STT áp dụng: {rows.slice(0, 20).map(r => r.stt).join(', ')}{rows.length > 20 ? '…' : ''}</p>
    </Modal>
  );
}

function ColumnSettings({ view, prefs, setPrefs, onClose }) {
  const hidden = new Set(prefs.hidden?.[view.id] ?? (view.id === 'all' ? ['reserved_y'] : []));
  const setHidden = s => setPrefs(p => ({ ...p, hidden: { ...p.hidden, [view.id]: [...s] } }));
  const frozen = prefs.frozen?.[view.id] ?? DEFAULT_FROZEN[view.id];
  return (
    <Modal title={`Cài đặt cột — view ${view.name}`} onClose={onClose} width={520} testid="cols-modal" footer={<button className="primary" onClick={onClose}>Xong</button>}>
      <div className="form-grid">
        <label>Cố định cột trái</label>
        <select value={frozen} onChange={e => setPrefs(p => ({ ...p, frozen: { ...p.frozen, [view.id]: Number(e.target.value) } }))}>
          {Array.from({ length: 8 }, (_, i) => <option key={i} value={i}>{i === 0 ? 'Không cố định' : `${i} cột đầu (đến ${COL[view.keys[i - 1]]?.title || ''})`}</option>)}
        </select>
        <label>Thu phóng bảng</label>
        <select value={prefs.zoom} onChange={e => setPrefs(p => ({ ...p, zoom: Number(e.target.value) }))}>
          {[0.8, 0.9, 1, 1.1, 1.25, 1.4].map(z => <option key={z} value={z}>{Math.round(z * 100)}%</option>)}
        </select>
        <label>Hiện chữ cột (A, B…)</label>
        <input type="checkbox" checked={!!prefs.showLetters} onChange={e => setPrefs(p => ({ ...p, showLetters: e.target.checked }))} />
      </div>
      <div className="col-list">
        {view.keys.map(k => (
          <label key={k} className="col-item">
            <input type="checkbox" checked={!hidden.has(k)} disabled={k === 'stt'} onChange={e => { const s = new Set(hidden); e.target.checked ? s.delete(k) : s.add(k); setHidden(s); }} />
            <span className="mono small muted">{COL[k].letter}</span> {k === 'reserved_y' ? '(Cột Y — để trống, ẩn mặc định)' : COL[k].title}
          </label>
        ))}
      </div>
      <div className="row-gap">
        <button onClick={() => setPrefs(p => ({ ...p, widths: {} }))}>Đặt lại độ rộng cột</button>
        <button onClick={() => setHidden(view.id === 'all' ? new Set(['reserved_y']) : new Set())}>Hiện tất cả cột</button>
      </div>
    </Modal>
  );
}
