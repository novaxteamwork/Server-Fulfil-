// Trang "Order 2027": bảng theo mẫu SAN PM (A:AM) + đồng bộ một chiều lên Google Sheets.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import Grid, { Thumb } from './Grid.jsx';
import { Modal, PdfViewer, copyText } from './ui.jsx';
import { toTSV } from './columns.js';
import { UploadLabelModal } from './OrdersPage.jsx';
import { fmtDateBy, parseDateBy, humanPattern } from '../../server/o27/fmt.js';

const PREF_KEY = 'pod.o27.prefs.v1';
const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch { return {}; } };
const EMPTY_F = { from: '', to: '', team: '', seller: '', acc: '', status: '', printer: '', sync: '', q: '' };
// key nội bộ theo vị trí cột A..AM (khớp server/o27/template.js — bố cục SAN PM 28/12/2026, Tracking ở AK)
const KEYS = ['month', 'date', 'team', 'seller', 'acc_name', 'id_pm', 'buyer_id', 'id_order', 'loai_ao', 'size', 'so_mat', 'color', 'qty', 'earning', 'base_cost', 'handle_fee',
  'phi_phat_sinh', 'total_cost', 'roi', 'trang_thai', 'cong_nghe', 'nha_in', 'key', 'ma_code', 'label', 'design_mt', 'design_ms', 'mockup_mt', 'mockup_ms', 'image_mt', 'image_ms', 'sleeve_left', 'sleeve_right', 'special_design', 'variant', 'seller_note_ff', 'tracking', 'id_pressify', 'base_code_ff'];
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', 'AA', 'AB', 'AC', 'AD', 'AE', 'AF', 'AG', 'AH', 'AI', 'AJ', 'AK', 'AL', 'AM'];
const AUTO = new Set(['id_order', 'base_cost', 'handle_fee', 'total_cost', 'roi', 'key', 'ma_code']);
const SHEET_ONLY = new Set(['sleeve_left', 'sleeve_right', 'special_design', 'seller_note_ff', 'id_pressify', 'base_code_ff']); // người bán điền trên SAN PM
const DROPDOWN = new Set(['C', 'D', 'I', 'J', 'K', 'L', 'T', 'U', 'V']);
const IMG = new Set(['design_mt', 'design_ms', 'mockup_mt', 'mockup_ms', 'image_mt', 'image_ms']);
const DEFAULT_W = { A: 52, B: 92, C: 104, D: 80, E: 78, F: 200, G: 128, H: 92, I: 104, J: 56, K: 58, L: 90, M: 62, N: 76, O: 80, P: 78, Q: 82, R: 82, S: 70, T: 96, U: 116, V: 104, W: 92, X: 150, Y: 70, Z: 110, AA: 110, AB: 110, AC: 110, AD: 110, AE: 110, AF: 100, AG: 100, AH: 110, AI: 120, AJ: 160, AK: 200, AL: 110, AM: 110 };
const VIEWS = [
  { id: 'all', name: 'Tất cả', letters: LETTERS },
  { id: 'info', name: 'Thông tin đơn', letters: ['B', 'C', 'D', 'E', 'F', 'G', 'N', 'T', 'Y', 'AK'] },
  { id: 'product', name: 'Sản phẩm', letters: ['E', 'G', 'I', 'J', 'K', 'L', 'M', 'Q', 'T', 'U', 'V', 'AI'] },
  { id: 'cost', name: 'Chi phí', letters: ['A', 'B', 'E', 'G', 'N', 'O', 'P', 'Q', 'R', 'S', 'V', 'X'] },
  { id: 'design', name: 'Design', letters: ['E', 'G', 'I', 'Z', 'AA', 'AB', 'AC', 'AD', 'AE', 'AF', 'AG', 'AH', 'AI'] },
  { id: 'sync', name: 'Đồng bộ', letters: ['B', 'E', 'F', 'G', 'Y', 'AK'] },
];
const SYNC_COLOR = { 'Chưa đồng bộ': '#9ca3af', 'Chờ đồng bộ': '#3b82f6', 'Đã đồng bộ': '#16a34a', 'Lỗi đồng bộ': '#dc2626', 'Trùng đơn': '#7c3aed', 'Cần kiểm tra': '#f59e0b', 'Label cập nhật': '#ea580c' };
let DATE_PATTERN = 'dd/mm/yyyy'; // theo định dạng cột B của SAN PM (cập nhật khi đọc mẫu)
const fmtDate = iso => fmtDateBy(iso, DATE_PATTERN);
const ptToPx = pt => Math.round(pt * 4 / 3 * 10) / 10;

function buildColumns(tpl) {
  const prot = new Set(tpl.protectedCols || []);
  return LETTERS.map((L, i) => {
    const t = tpl.columns[i] || {}; const key = KEYS[i];
    const hasDd = DROPDOWN.has(L) && t.validation?.values?.length;
    const kind = prot.has(L) || AUTO.has(key) || SHEET_ONLY.has(key) || (t.formula && !['month'].includes(key) && !AUTO.has(key) && key !== 'month') ? 'auto'
      : key === 'month' ? 'computed' : key === 'date' ? 'date' : key === 'label' ? 'label' : key === 'tracking' ? 'tracking' : key === 'id_pm' ? 'idpm'
        : ['qty'].includes(key) ? 'int' : ['earning', 'phi_phat_sinh'].includes(key) ? 'currency' : hasDd ? 'select' : IMG.has(key) ? 'img' : 'text';
    const h = t.headerFormat || {};
    const thStyle = { background: h.bg || undefined, color: h.color || undefined, fontFamily: h.fontFamily ? `${h.fontFamily}, sans-serif` : undefined, fontSize: h.fontSize ? ptToPx(h.fontSize) : undefined,
      fontWeight: h.bold ? 700 : undefined, fontStyle: h.italic ? 'italic' : undefined, textAlign: h.hAlign ? h.hAlign.toLowerCase() : undefined, whiteSpace: h.wrap === 'WRAP' || !h.wrap ? 'normal' : 'nowrap' };
    const cf = t.cellFormat || {};
    const tdStyle = cf.hAlign ? { textAlign: cf.hAlign.toLowerCase() } : undefined;
    return { key, letter: L, title: t.header || key, kind, placeholder: key === 'date' ? humanPattern(DATE_PATTERN) : undefined, width: L === 'Y' ? Math.max(t.width || 0, 165) : (L === 'F' || L === 'AK') ? Math.max(t.width || 0, 216) : (t.width || DEFAULT_W[L]), hiddenInSheet: !!t.hidden, optionKey: hasDd ? L : null, strict: hasDd ? t.validation.strict !== false : false,
      required: /\(\*\)/.test(t.header || ''), formula: t.formula, thStyle, tdStyle, numberFormat: cf.numberFormat };
  });
}
const SYNC_COL = { key: '_sync', letter: '', title: 'Đồng bộ', kind: 'stt', width: 150, thStyle: { background: '#f3f4f6' } };

function normalizeFor(cols) {
  return (key, raw) => {
    const s = raw === null || raw === undefined ? '' : String(raw).trim();
    const col = cols.find(c => c.key === key);
    if (key === 'date') return parseDateBy(s, DATE_PATTERN);
    if (key === 'qty') { if (s && (!/^\d+$/.test(s) || Number(s) < 1)) throw new Error('Số lượng phải là số nguyên dương'); return s; }
    if (key === 'earning' || key === 'phi_phat_sinh') { if (s && !isFinite(Number(s.replace(/[$,\s]/g, '')))) throw new Error('Phải là số, dùng dấu chấm thập phân'); return s; }
    if (col?.kind === 'select' && col.strict && s && !(col._options || []).some(o => o.toLowerCase().trim() === s.toLowerCase())) throw new Error(`"${s}" không có trong dropdown cột ${col.letter}`);
    return s;
  };
}
const textOf = (row, col) => {
  if (col.key === '_sync') return row.sync?.label || '';
  const v = row[col.key];
  if (col.kind === 'auto') return '';
  if (col.kind === 'date') return fmtDate(v);
  if (col.kind === 'currency') return v === null || v === undefined ? '' : Number(v).toFixed(2);
  return v === null || v === undefined ? '' : String(v);
};

// Định dạng có điều kiện (các loại phổ biến) từ mẫu SAN PM
function condStyle(rules, letterIdx, value) {
  for (const r of rules || []) {
    if (!r.format || !r.ranges?.some(g => letterIdx >= (g.startColumnIndex ?? 0) && letterIdx < (g.endColumnIndex ?? 999))) continue;
    const v = String(value ?? ''); const x = String(r.values?.[0] ?? '');
    const hit = r.type === 'TEXT_EQ' ? v === x : r.type === 'TEXT_CONTAINS' ? x && v.includes(x) : r.type === 'NOT_BLANK' ? v !== '' : r.type === 'BLANK' ? v === '' : r.type === 'TEXT_STARTS_WITH' ? v.startsWith(x) : false;
    if (hit) return { background: r.format.bg || undefined, color: r.format.color || undefined, fontWeight: r.format.bold ? 700 : undefined };
  }
  return null;
}

// Trang dùng chung cho mọi Team: không có team (hoặc NovaX) = Order 2027 cũ; team=<id> = SAN PM riêng của Team đó
let TEAMQ = '';
const T = p => (TEAMQ ? p + (p.includes('?') ? '&' : '?') + 'team=' + TEAMQ : p);
export default function Order2027Page({ state: appState, refreshState, notify, team = null, go }) {
  TEAMQ = team ? String(team) : '';
  const BASE = team ? `/orders-team/${team}` : '/orders-2027';
  const [tab, setTab] = useState(() => (location.hash === '#cau-hinh' ? 'config' : 'table'));
  const [st, setSt] = useState(null);
  const [rows, setRows] = useState([]);
  const [merge, setMerge] = useState([]);
  const [prefs, setPrefs] = useState(() => ({ view: 'all', widths: {}, hidden: null, frozen: null, zoom: 1, showLetters: true, filters: EMPTY_F, sort: { key: null, dir: null }, ...loadPrefs() }));
  const [rowSel, setRowSel] = useState(new Set());
  const [saving, setSaving] = useState({ pending: 0, last: null, error: null });
  const [modal, setModal] = useState(null);
  const undoStack = useRef([]);
  useEffect(() => { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); }, [prefs]);
  const setPref = (k, v) => setPrefs(p => ({ ...p, [k]: typeof v === 'function' ? v(p[k]) : v }));
  const f = { ...EMPTY_F, ...prefs.filters }; const setF = (k, v) => setPref('filters', x => ({ ...EMPTY_F, ...x, [k]: v }));

  const loadState = useCallback(() => api.get(T('/api/o27/state')).then(setSt).catch(e => notify(e.message, 'error')), []); // eslint-disable-line
  const loadRows = useCallback(() => api.get(T('/api/o27/rows')).then(r => { setRows(r.rows); setMerge(r.merge); }).catch(e => notify(e.message, 'error')), []); // eslint-disable-line
  const reload = useCallback(() => Promise.all([loadState(), loadRows()]), [loadState, loadRows]);
  useEffect(() => { reload(); }, [reload, appState.mode]);
  const queueBusy = (st?.stats?.pending || 0) > 0 || (st?.stats?.mockups?.pending || 0) > 0;
  useEffect(() => { const t = setInterval(reload, queueBusy ? 3000 : 15000); return () => clearInterval(t); }, [reload, queueBusy]);
  // Hàng chờ vừa chạy xong → báo kết quả (không còn "dừng im lặng")
  const prevQ = useRef(null);
  useEffect(() => {
    const S = st?.stats; if (!S) return;
    const was = prevQ.current; prevQ.current = { pending: S.pending, synced: S.synced, failed: S.failed, review: S.review };
    if (was && was.pending > 0 && S.pending === 0) {
      const ok = S.synced - was.synced, bad = (S.failed - was.failed) + (S.review - was.review);
      notify(`Đồng bộ Google Sheets xong: ${ok} đơn đã ghi${bad > 0 ? `, ${bad} đơn lỗi/cần kiểm tra — xem cột "Đồng bộ"` : ''}`, bad > 0 ? 'warn' : 'ok');
    }
  }, [st]); // eslint-disable-line

  const tpl = st?.template;
  const cols = useMemo(() => {
    if (!tpl) return [];
    DATE_PATTERN = tpl.columns?.[1]?.cellFormat?.numberFormat?.pattern || 'dd/mm/yyyy';
    const cs = buildColumns(tpl);
    for (const c of cs) c._options = c.optionKey ? tpl.columns[LETTERS.indexOf(c.letter)].validation.values.map(String) : null;
    return cs;
  }, [tpl]);
  const options = useMemo(() => Object.fromEntries(cols.filter(c => c._options).map(c => [c.letter, c._options])), [cols]);
  const colMap = useMemo(() => Object.fromEntries([SYNC_COL, ...cols].map(c => [c.key, c])), [cols]);
  const normalize = useMemo(() => normalizeFor(cols), [cols]);

  const view = VIEWS.find(v => v.id === prefs.view) || VIEWS[0];
  const hiddenDefault = cols.filter(c => c.hiddenInSheet).map(c => c.letter);
  const hidden = new Set(prefs.hidden?.[view.id] ?? (view.id === 'all' ? hiddenDefault : []));
  const columns = [SYNC_COL, ...view.letters.filter(L => !hidden.has(L)).map(L => cols.find(c => c.letter === L)).filter(Boolean)];
  const frozen = Math.min(prefs.frozen?.[view.id] ?? (view.id === 'all' ? 1 + Math.max(2, tpl?.sheet?.frozenCols || 0) : 1), columns.length);
  const pasteKeys = view.id === 'all' ? ['_sync', ...KEYS] : columns.map(c => c.key);

  const distinct = key => [...new Set(rows.map(r => r[key]).filter(Boolean))].sort();
  const shown = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    let r = rows.filter(o => (!f.from || (o.date && o.date >= f.from)) && (!f.to || (o.date && o.date <= f.to)) && (!f.team || o.team === f.team) && (!f.seller || o.seller === f.seller)
      && (!f.acc || o.acc_name === f.acc) && (!f.status || o.trang_thai === f.status) && (!f.printer || o.nha_in === f.printer)
      && (!f.sync || (f.sync === 'Thiếu thông tin' ? o.missing.length > 0 : o.sync.label === f.sync))
      && (!q || [o.buyer_id, o.tracking, o.id_pm, o.acc_name, o.marketplace_order_id, o.variant, String(o.stt)].some(x => String(x || '').toLowerCase().includes(q))));
    const s = prefs.sort;
    if (s?.key && colMap[s.key]) { const dir = s.dir === 'desc' ? -1 : 1; r = [...r].sort((a, b) => { const x = textOf(a, colMap[s.key]).toLowerCase(), y = textOf(b, colMap[s.key]).toLowerCase(); if (x === y) return a.stt - b.stt || a.pos - b.pos; if (!x) return 1; if (!y) return -1; return (x < y ? -1 : 1) * dir; }); }
    return r;
  }, [rows, f, prefs.sort, colMap]);
  const onSort = key => setPref('sort', s => (s.key !== key ? { key, dir: 'asc' } : s.dir === 'asc' ? { key, dir: 'desc' } : { key: null, dir: null }));

  const orderSet = rs => [...new Set(rs.map(r => r.order_id))];
  const counts = useMemo(() => {
    const by = new Map(); for (const r of shown) { const o = by.get(r.order_id) || { s: new Set(), miss: false }; o.s.add(r.sync.label); o.miss ||= r.missing.length > 0; by.set(r.order_id, o); }
    const all = [...by.values()]; const has = l => all.filter(o => o.s.has(l)).length;
    return { total: all.length, synced: has('Đã đồng bộ'), pending: has('Chờ đồng bộ'), missing: all.filter(o => o.miss).length, error: has('Lỗi đồng bộ') + has('Cần kiểm tra') + has('Trùng đơn'), labelUp: has('Label cập nhật') };
  }, [shown]);
  const selRows = () => rows.filter(r => rowSel.has(r.id));
  const selOrders = () => orderSet(selRows());

  // ---------- Lưu tự động + hoàn tác ----------
  const byId = useMemo(() => new Map(rows.map(r => [r.id, r])), [rows]);
  const applyRows = list => setRows(prev => { const m = new Map(list.map(r => [r.id, r])); const orders = new Set(list.map(r => r.order_id)); const kept = prev.filter(r => !orders.has(r.order_id) || m.has(r.id)); const out = kept.map(r => m.get(r.id) || r); for (const r of list) if (!prev.some(p => p.id === r.id)) out.push(r); return out.sort((a, b) => a.stt - b.stt || a.pos - b.pos || a.id - b.id); });
  const commit = useCallback(async (updates, meta = {}) => {
    if (!updates.length) return;
    const undo = updates.map(u => ({ id: u.id, before: Object.fromEntries(Object.keys(u.changes).map(k => [k, k === 'date' ? fmtDate(byId.get(u.id)?.[k]) : byId.get(u.id)?.[k] ?? ''])) }));
    if (!meta.isUndo) { undoStack.current.push(undo); if (undoStack.current.length > 100) undoStack.current.shift(); }
    setSaving(s => ({ ...s, pending: s.pending + 1, error: null }));
    const toIso = u => ('date' in u.changes ? { ...u, changes: { ...u.changes, date: parseDateBy(u.changes.date, DATE_PATTERN) || '' } } : u);
    try { applyRows(await api.post(T('/api/o27/rows/bulk'), { updates: updates.map(toIso) })); setSaving(s => ({ pending: s.pending - 1, last: new Date(), error: null })); }
    catch (e) { if (!meta.isUndo) undoStack.current.pop(); setSaving(s => ({ ...s, pending: s.pending - 1, error: e.message })); notify('Lỗi lưu: ' + e.message, 'error'); }
  }, [byId]); // eslint-disable-line
  const undo = useCallback(() => { const last = undoStack.current.pop(); if (!last) return notify('Không có thao tác để hoàn tác', 'warn'); commit(last.map(u => ({ id: u.id, changes: u.before })), { isUndo: true }); notify(`Đã hoàn tác ${last.length} dòng`); }, [commit]); // eslint-disable-line

  const editable = useCallback((col, row) => !row.locked && !['auto', 'computed', 'label', 'idpm', 'stt'].includes(col.kind) && (col.key !== 'earning' || row.first), []);
  const condRules = tpl?.conditionalFormats;
  const cellExtra = useCallback((col, row) => {
    if (col.key === '_sync') return null;
    const s = condStyle(condRules, LETTERS.indexOf(col.letter), textOf(row, col));
    if (s) return s;
    if (col.required && !row.locked && col.kind !== 'auto' && (row[col.key] === null || row[col.key] === '' || row[col.key] === undefined) && !(col.key === 'earning' && !row.first) && !(['design_ms', 'mockup_ms', 'image_ms'].includes(col.key) && row.so_mat !== '2')) return { boxShadow: 'inset 0 -2px 0 #fbbf24' };
    return null;
  }, [condRules]);
  const actions = {
    openLabel: row => setModal({ type: 'pdf', row: { id: row.order_id, stt: row.stt, label_url: row.label, label_versions: row.label_versions } }),
    copy: async (t, msg) => { await copyText(t); notify(msg || 'Đã sao chép'); },
    previewImage: () => {}, uploadImage: () => notify('Dán link Google Drive vào ô', 'warn'), imageMenu: () => {},
  };
  const renderCell = useCallback((col, row) => {
    if (col.key === '_sync') {
      const c = SYNC_COLOR[row.sync.label] || '#9ca3af';
      return <span className="o27-sync" title={[row.sync.label, row.sync.row ? `dòng ${row.sync.row}` : '', row.sync.error || '', row.missing.length ? 'Thiếu: ' + row.missing.join(', ') : '', ...row.warnings, row.hint ? 'Email: ' + row.hint : ''].filter(Boolean).join('\n')}>
        <span className="stt">{row.stt}{row.pos > 1 ? <sub>.{row.pos}</sub> : ''}</span>
        <span className="badge" style={{ '--c': c }}>{row.sync.label}</span>
        {row.missing.length > 0 && <span className="o27-miss" title={'Thiếu thông tin: ' + row.missing.join(', ')}>!</span>}
      </span>;
    }
    if (col.kind === 'auto') return <span className="o27-auto" title={col.formula ? 'Công thức: ' + col.formula.text : 'Tự động trên Google Sheets'}>Tự tính trên Google Sheets</span>;
    if (col.kind === 'idpm' || col.key === 'buyer_id') { const v = row[col.key]; return v ? <span className="trk"><span className={col.kind === 'idpm' ? 'mono' : ''}>{v}</span><button className="icon-btn" tabIndex={-1} onMouseDown={e => e.stopPropagation()} onClick={() => actions.copy(v, col.kind === 'idpm' ? 'Đã sao chép ID POSHMARK' : 'Đã sao chép ID Cus.')} title="Sao chép">⧉</button></span> : null; }
    if (col.key === 'mockup_mt' && row.mockup?.auto && row.mockup.thumb) {
      const m = row.mockup;
      return <span className="mk-cell" data-testid="o27-mockup-thumb"><img src={m.thumb} loading="lazy" alt="Mockup MT" title={`${m.filename || 'Mockup MT'}${m.width ? ` · ${m.width}×${m.height}px` : ''} — bấm để xem ảnh lớn`}
        onMouseDown={e => e.stopPropagation()} onClick={() => setModal({ type: 'mockup', row })} /></span>;
    }
    if (col.key === 'mockup_mt' && !row.mockup_mt && row.mockup && row.mockup.status !== 'uploaded') return <span className="mk-cell" title={`Mockup MT: ${row.mockup.status === 'pending' ? 'đang chờ tải/thử lại' : 'chưa lấy được'} — ${row.mockup.error || ''}`} />;
    if (col.kind === 'img') { const v = row[col.key]; return v ? <span className="img-cell"><Thumb value={v} onClick={() => window.open(v, '_blank', 'noopener')} /><span className="img-link" title={v}>{v.replace(/^https?:\/\/(www\.)?/, '').slice(0, 30)}</span></span> : null; }
    if (col.kind === 'date') return <span>{fmtDate(row.date)}</span>;
    if (col.kind === 'currency') { const v = row[col.key]; return <span className="num">{v === null || v === undefined ? '' : Number(v).toFixed(2)}</span>; }
    if (col.key === 'earning' && !row.first) return <span className="muted small">—</span>;
    return undefined;
  }, []); // eslint-disable-line

  const startSync = async ids => {
    if (!ids.length) return notify('Chọn đơn (bấm cột Đồng bộ ở đầu dòng) để đồng bộ', 'warn');
    setModal({ type: 'preview', ids });
  };
  const addItem = async () => { const ids = selOrders(); if (ids.length !== 1) return notify('Chọn đúng một đơn để thêm dòng sản phẩm', 'warn'); try { const r = await api.post(T('/api/o27/items'), { orderId: ids[0] }); applyRows(r.rows); notify('Đã thêm dòng sản phẩm'); } catch (e) { notify(e.message, 'error'); } };
  const delItems = async () => { const sel = selRows(); if (!sel.length) return notify('Chọn dòng sản phẩm cần xoá', 'warn'); if (!confirm(`Xoá ${sel.length} dòng sản phẩm (chỉ dòng chưa đồng bộ)?`)) return; for (const r of sel) { try { await api.post(T(`/api/o27/items/${r.id}/delete`)); } catch (e) { notify(`Dòng STT ${r.stt}.${r.pos}: ${e.message}`, 'error'); } } setRowSel(new Set()); loadRows(); };
  const openRow = async () => { const ids = selOrders(); if (ids.length !== 1) return notify('Chọn một đơn đã đồng bộ', 'warn'); try { const r = await api.get(T(`/api/o27/orders/${ids[0]}/locate`)); if (!r.found) return notify(r.message, 'warn'); if (r.moved) notify(`Dòng đã thay đổi vị trí — hiện ở dòng ${r.rows.join(', ')}`, 'warn'); window.open(r.url, '_blank', 'noopener'); } catch (e) { notify(e.message, 'error'); } };
  const labelUpdate = () => { const ids = selOrders(); if (ids.length !== 1) return notify('Chọn một đơn có trạng thái "Label cập nhật"', 'warn'); setModal({ type: 'label', id: ids[0] }); };
  const backfillMockup = async () => {
    const ids = selOrders(); if (!ids.length) return notify('Chọn các đơn cần bổ sung Mockup MT (bấm ô cột "Đồng bộ" đầu dòng)', 'warn');
    try {
      const r = await api.post(T('/api/o27/mockups/backfill'), { orderIds: ids });
      const why = r.skipped.length ? ` · bỏ qua ${r.skipped.length}: ${[...new Set(r.skipped.map(x => x.reason))].join('; ')}` : '';
      notify(r.queued ? `Đang bổ sung Mockup MT cho ${r.queued} đơn (chạy nền)${why}` : `Không có đơn cần bổ sung${why}`, r.queued ? 'ok' : 'warn'); reload();
    } catch (e) { notify(e.message, 'error'); }
  };
  const retryFailed = async () => { try { const r = await api.post(T('/api/o27/retry-failed')); notify(r.queued ? `Đã đưa ${r.queued} đơn lỗi vào hàng chờ đồng bộ lại` : 'Không có đơn lỗi'); reload(); } catch (e) { notify(e.message, 'error'); } };
  const copySel = async () => { const sel = selRows().length ? selRows() : shown; await copyText(toTSV(sel.map(r => cols.map(c => textOf(r, c))))); notify(`Đã sao chép ${sel.length} dòng (A:AM)`); };
  const savingText = saving.pending ? 'Đang lưu…' : saving.error ? '⚠ Lỗi lưu' : saving.last ? `✓ Đã lưu ${saving.last.toLocaleTimeString('vi-VN')}` : '✓ Tự động lưu';

  if (!st) return <div className="loading">Đang tải…</div>;
  const cfg = st.cfg; const tm = st.team;
  const banner = team && tm && !tm.ready ? `Team ${tm.name}: chưa Test Connection Google Sheets — dữ liệu chỉ lưu cục bộ, chưa ghi lên SAN PM của Team.`
    : team && tm && !tm.dest_active ? `Team ${tm.name}: chưa xác nhận nơi ghi — vào tab Cấu hình để xác nhận.`
    : !st.google.connected ? 'Chưa kết nối Google — vào Settings → Kết nối Google.'
    : !st.google.sheetsScope ? 'Tài khoản Google chưa cấp quyền Google Sheets. Vào Settings → "Kết nối lại Google" (thông tin OAuth được giữ nguyên).'
      : tpl.source === 'spec' ? 'Chưa đọc mẫu SAN PM — đang hiển thị theo cấu trúc đặc tả. Vào tab Cấu hình → "Đọc mẫu SAN PM".'
        : cfg.paused ? 'Đồng bộ tạm dừng: ' + cfg.paused
          : st.stats.pending > 0 ? queueText(st.stats) : null;

  return (
    <div className="orders o27">
      <div className="subtabs">
        <button className={'tab' + (tab === 'table' ? ' on' : '')} onClick={() => { setTab('table'); history.replaceState(null, '', BASE); }}>Bảng đơn</button>
        <button className={'tab' + (tab === 'config' ? ' on' : '')} onClick={() => { setTab('config'); history.replaceState(null, '', BASE + '#cau-hinh'); }} data-testid="o27-config-tab">{team ? `Cấu hình Team ${st.team?.name || ''}` : 'Cấu hình Order 2027 · NovaX'}</button>
        <span className="muted small">Nơi ghi: <b>{team ? (tm?.check?.title || `file của Team ${tm?.name || ''} (${(cfg.spreadsheet_id || '').slice(0, 10)}…)`) : (tpl.spreadsheet?.title || cfg.spreadsheet_id)}</b> → <b>{cfg.sheet_name}</b> (GID {cfg.gid}) · {appState.mode === 'demo' ? 'DEMO: bảng giả lập' : cfg.auto_sync ? 'Tự động đồng bộ: BẬT' : 'Tự động đồng bộ: TẮT'}</span>
      </div>
      {banner && <div className="o27-banner" data-testid="o27-banner">{banner}</div>}
      {tab === 'config' && team ? <TeamConfig st={st} reload={reload} notify={notify} go={go} /> : tab === 'config' ? <O27Config st={st} reload={reload} notify={notify} openPreview={ids => setModal({ type: 'preview', ids })} rows={rows} selected={selOrders()} mode={appState.mode} /> : <>
        <div className="toolbar">
          <div className="summary" data-testid="o27-summary">
            <span>Tổng đơn <b>{counts.total}</b></span>
            <span className="dot" style={{ '--c': SYNC_COLOR['Đã đồng bộ'] }}>Đã đồng bộ <b>{counts.synced}</b></span>
            <span className="dot" style={{ '--c': SYNC_COLOR['Chờ đồng bộ'] }}>Chờ đồng bộ <b>{counts.pending}</b></span>
            <span className="dot" style={{ '--c': '#fbbf24' }}>Thiếu thông tin <b>{counts.missing}</b></span>
            <span className="dot" style={{ '--c': SYNC_COLOR['Lỗi đồng bộ'] }}>Lỗi đồng bộ <b>{counts.error}</b></span>
            {counts.labelUp > 0 && <span className="dot" style={{ '--c': SYNC_COLOR['Label cập nhật'] }}>Label cập nhật <b>{counts.labelUp}</b></span>}
          </div>
          <div className="sep" />
          <label className="f">Từ <input type="date" value={f.from} onChange={e => setF('from', e.target.value)} aria-label="Từ ngày" /></label>
          <label className="f">Đến <input type="date" value={f.to} onChange={e => setF('to', e.target.value)} aria-label="Đến ngày" /></label>
          <Sel label="Team" v={f.team} on={v => setF('team', v)} list={distinct('team')} />
          <Sel label="Seller" v={f.seller} on={v => setF('seller', v)} list={distinct('seller')} />
          <Sel label="Tên acc" v={f.acc} on={v => setF('acc', v)} list={distinct('acc_name')} />
          <Sel label="Trạng Thái" v={f.status} on={v => setF('status', v)} list={[...new Set([...(options.T || []), ...distinct('trang_thai')])]} />
          <Sel label="Nhà in" v={f.printer} on={v => setF('printer', v)} list={[...new Set([...(options.V || []), ...distinct('nha_in')])]} />
          <Sel label="Đồng bộ" v={f.sync} on={v => setF('sync', v)} list={[...Object.keys(SYNC_COLOR), 'Thiếu thông tin']} />
          <input className="search" placeholder="Tìm (ID Cus., tracking, acc…)" value={f.q} onChange={e => setF('q', e.target.value)} />
          {Object.values(f).some(Boolean) && <button className="sm link" onClick={() => setPref('filters', EMPTY_F)}>Xoá lọc</button>}
          <div className="grow" />
          <button onClick={() => setModal({ type: 'upload' })}>⤒ Upload Label</button>
          <button className="primary" onClick={() => startSync(selOrders())} data-testid="o27-sync-btn">⇪ Đồng bộ Google Sheets{rowSel.size ? ` (${selOrders().length})` : ''}</button>
          <button onClick={() => window.open(st.sheetUrl, '_blank', 'noopener')}>Mở Google Sheets</button>
          <button onClick={() => { reload(); notify('Đã làm mới'); }}>↻ Refresh</button>
          <button onClick={() => setModal({ type: 'cols' })}>Cột</button>
        </div>
        <div className="viewbar">
          {VIEWS.map(v => <button key={v.id} className={'tab' + (v.id === view.id ? ' on' : '')} onClick={() => setPref('view', v.id)} data-view={v.id}>{v.name}</button>)}
          <div className="sep" />
          <button className="sm" onClick={addItem}>+ Dòng sản phẩm</button>
          <button className="sm" onClick={delItems} disabled={!rowSel.size}>Xoá dòng SP</button>
          <button className="sm" onClick={openRow}>Mở dòng trên Google Sheets</button>
          <button className="sm" onClick={labelUpdate}>Cập nhật Label & Tracking</button>
          <button className="sm" onClick={backfillMockup} data-testid="o27-mockup-backfill" title="Chọn các đơn chưa có Mockup MT: lấy ảnh sản phẩm từ email gốc → Google Drive → chỉ điền cột AB còn trống">Bổ sung Mockup MT{rowSel.size ? ` (${selOrders().length})` : ''}</button>
          <button className="sm" onClick={retryFailed}>Đồng bộ lại đơn lỗi</button>
          <button className="sm" onClick={copySel}>Sao chép A:AM</button>
          <button className="sm" onClick={undo}>↺ Hoàn tác</button>
          {rowSel.size > 0 && <span className="muted small">Đã chọn {rowSel.size} dòng · {selOrders().length} đơn</span>}
          {merge.length > 0 && <span className="warn-cell small" title="RULE 1: cùng loại/size/màu/số mặt nên gộp một dòng và cộng số lượng">⚠ {merge.length} đơn có dòng nên gộp</span>}
          <div className="grow" />
          <span className={'saving' + (saving.error ? ' err' : saving.pending ? ' busy' : '')} data-testid="saving">{savingText}</span>
        </div>
        <Grid rows={shown} columns={columns} frozen={frozen} widthOf={c => prefs.widths[c.key] || c.width}
          onResize={(k, w) => setPref('widths', ws => { const n = { ...ws }; if (w === null) delete n[k]; else n[k] = w; return n; })}
          sort={prefs.sort || {}} onSort={onSort} options={options} onCommit={commit} onUndo={undo} rowSel={rowSel} setRowSel={setRowSel}
          actions={actions} pasteKeys={pasteKeys} zoom={prefs.zoom} statusColor={() => '#6b7280'} showLetters={prefs.showLetters} notify={notify}
          colMap={colMap} editable={editable} normalize={normalize} textOf={textOf} renderCell={renderCell} cellExtra={cellExtra} fmtDateFn={fmtDate}
          headerHeight={Math.max(34, Math.min(80, tpl.headerHeight || 42))} rowHeight={columns.some(c => c.key === 'mockup_mt') && shown.some(r => r.mockup?.auto && r.mockup.thumb) ? 56 : Math.max(30, Math.min(60, (tpl.rowHeight || 21) + 9))} emptyText="Chưa có đơn nào." />
      </>}
      {modal?.type === 'pdf' && <PdfViewer order={modal.row} mode={appState.mode} onClose={() => setModal(null)} notify={notify} />}
      {modal?.type === 'upload' && <UploadLabelModal state={appState} onClose={() => setModal(null)} onDone={async results => { setModal(null); for (const r of results) notify(r.message || r.status, r.status === 'error' ? 'error' : 'ok'); await reload(); refreshState(); }} notify={notify} />}
      {modal?.type === 'mockup' && <MockupModal row={modal.row} onClose={() => setModal(null)} notify={notify} />}
      {modal?.type === 'preview' && <PreviewModal ids={modal.ids} cfg={cfg} mode={appState.mode} onClose={() => setModal(null)} notify={notify} onDone={() => { reload(); }} />}
      {modal?.type === 'label' && <LabelUpdateModal id={modal.id} onClose={() => setModal(null)} notify={notify} onDone={() => { setModal(null); reload(); }} />}
      {modal?.type === 'cols' && <ColsModal cols={cols} view={view} prefs={prefs} setPrefs={setPrefs} hiddenDefault={hiddenDefault} onClose={() => setModal(null)} />}
    </div>
  );
}

function Sel({ label, v, on, list }) {
  return <select className={'fsel' + (v ? ' on' : '')} value={v} onChange={e => on(e.target.value)} aria-label={label} title={label}><option value="">{label}: Tất cả</option>{list.map(x => <option key={x} value={x}>{x}</option>)}</select>;
}

const CAT = { write: ['Sẽ ghi', 'cat-write'], missing: ['Thiếu thông tin', 'cat-missing'], formula: ['Giữ công thức', 'cat-formula'], auto: ['Tự động', 'cat-formula'], empty: ['Người bán nhập / để trống', 'cat-empty'], invalid: ['Không khớp dropdown', 'cat-conflict'], conflict: ['Xung đột', 'cat-conflict'] };

function MockupModal({ row, onClose, notify }) {
  const m = row.mockup;
  const copy = async () => { try { await navigator.clipboard.writeText(m.url); notify('Đã sao chép link Google Drive'); } catch { notify('Không sao chép được', 'error'); } };
  return (
    <Modal title={`Mockup MT — STT ${row.stt}${row.pos > 1 ? '.' + row.pos : ''} · ${row.acc_name}`} onClose={onClose} width={720} testid="o27-mockup-modal"
      footer={<><span className="muted small grow mono">{m.filename}</span><button onClick={copy}>⧉ Sao chép link</button><button className="primary" onClick={() => window.open(m.url, '_blank', 'noopener')}>Mở Google Drive</button></>}>
      <div className="mk-big"><img src={m.thumb} alt="Mockup MT" /></div>
      <div className="muted small">{m.width ? `${m.width}×${m.height}px · ` : ''}{row.hint || ''}</div>
    </Modal>
  );
}

function queueText(S) {
  const q = S.queue || {}; const t = q.cooldownUntil || (q.nextAt && q.nextAt > new Date().toISOString() ? q.nextAt : null);
  return `Đang đồng bộ lên Google Sheets: còn ${S.pending} đơn trong hàng chờ — ứng dụng tự ghi lần lượt (Google giới hạn ~60 lần đọc/phút), có thể đóng cửa sổ này.`
    + (q.reason ? ` Lần gần nhất: ${q.reason}.` : '') + (t ? ` Thử lại lúc ${new Date(t).toLocaleTimeString('vi-VN')}.` : '');
}

// Trạng thái hiện tại của các đơn đã đưa vào hàng chờ (theo dõi tiến độ)
function orderProgress(rows, ids) {
  return ids.map(id => {
    const its = rows.filter(r => r.order_id === id); if (!its.length) return { orderId: id, status: 'pending', message: 'Chờ đồng bộ…' };
    const sts = its.map(r => r.sync.status || 'none');
    const err = its.find(r => ['error', 'review', 'duplicate'].includes(r.sync.status));
    if (err) return { orderId: id, status: err.sync.status, message: `${err.sync.label}: ${err.sync.error || ''}` };
    if (sts.every(s => s === 'synced' || s === 'label_updated')) return { orderId: id, status: 'synced', message: `Đã ghi dòng ${its.map(r => r.sync.row).join(', ')}` };
    if (sts.some(s => s === 'none')) return { orderId: id, status: 'none', message: 'Chưa vào hàng chờ' };
    const e = its.find(r => r.sync.error)?.sync.error;
    return { orderId: id, status: 'pending', message: 'Chờ đồng bộ…' + (e ? ` (${e})` : '') };
  });
}

function PreviewModal({ ids, cfg, mode, onClose, notify, onDone }) {
  const [p, setP] = useState(null); const [busy, setBusy] = useState(false); const [res, setRes] = useState(null); const [conf, setConf] = useState(cfg);
  const load = () => api.post(T('/api/o27/preview'), { orderIds: ids }).then(setP).catch(e => notify(e.message, 'error'));
  useEffect(() => { load(); }, []); // eslint-disable-line
  const confirmed = conf.confirmed_at && conf.confirmed_dest === `${conf.spreadsheet_id}:${conf.gid}`;
  const doConfirm = async () => { try { setConf(await api.post(T('/api/o27/confirm'), { spreadsheetId: p.destination.spreadsheetId, gid: p.destination.gid })); notify('Đã xác nhận nơi ghi'); } catch (e) { notify(e.message, 'error'); } };
  // Đưa vào hàng chờ → theo dõi tiến độ từng đơn cho tới khi xong
  const [queued, setQueued] = useState(null);
  const doSync = async () => {
    setBusy(true);
    try { const r = await api.post(T('/api/o27/sync'), { orderIds: syncIds }); setQueued(syncIds); setRes(syncIds.map(id => ({ orderId: id, status: 'pending', message: 'Chờ đồng bộ…' }))); notify(`Đã đưa ${r.queued} đơn vào hàng chờ đồng bộ`); }
    catch (e) { notify(e.message, 'error'); setBusy(false); }
  };
  useEffect(() => {
    if (!queued) return;
    let stop = false;
    const tick = async () => {
      try {
        const r = await api.get(T('/api/o27/rows')); if (stop) return;
        const prog = orderProgress(r.rows, queued); setRes(prog);
        if (prog.every(x => x.status !== 'pending')) {
          stop = true; setBusy(false); onDone();
          const ok = prog.filter(x => x.status === 'synced').length;
          notify(`Đồng bộ xong: ${ok}/${prog.length} đơn đã ghi lên Google Sheets`, ok === prog.length ? 'ok' : 'warn');
        }
      } catch (e) { /* thử lại ở nhịp sau */ }
      if (!stop) setTimeout(tick, 2000);
    };
    tick(); return () => { stop = true; };
  }, [queued]); // eslint-disable-line
  const syncIds = p ? p.plans.filter(x => !x.skip && !x.blocking.length).map(x => x.orderId) : [];
  const writable = syncIds.length;
  const done = res ? res.filter(x => x.status !== 'pending').length : 0;
  return (
    <Modal title="Xem trước dữ liệu ghi lên Google Sheets" onClose={onClose} width={1040} testid="o27-preview"
      footer={<>
        <span className="muted small grow">{mode === 'demo' ? 'Demo: ghi vào bảng GIẢ LẬP.' : 'Ghi vào bảng tính thật. Chỉ ghi các ô "Sẽ ghi".'}</span>
        <button onClick={onClose}>Đóng</button>
        {p && !confirmed && <button className="primary" onClick={doConfirm} data-testid="o27-confirm">Xác nhận nơi ghi</button>}
        {p && confirmed && <button className="primary" disabled={busy || !writable || !!res} onClick={doSync} data-testid="o27-do-sync">{busy ? `Đang ghi… ${done}/${res?.length || writable}` : res ? `Xong ${done}/${res.length}` : `Đồng bộ ${writable} đơn`}</button>}
      </>}>
      {!p ? <div className="loading">Đang đọc SAN PM (chỉ đọc)…</div> : <>
        <div className="o27-dest">
          <div><span className="muted">Bảng tính:</span> <b>{p.destination.title || p.destination.spreadsheetId}</b> <span className="mono small muted">{p.destination.spreadsheetId}</span></div>
          <div><span className="muted">Worksheet:</span> <b>{p.destination.sheet}</b> (GID {p.destination.gid}) · <span className="muted">dòng đơn cuối:</span> <b>{p.destination.lastRow ?? '?'}</b> · <span className="muted">số dòng lưới:</span> {p.destination.rowCount ?? '?'}</div>
          <div>{confirmed ? <span className="ok-text">✓ Nơi ghi đã được xác nhận {new Date(conf.confirmed_at).toLocaleString('vi-VN')}</span> : <span className="warn-cell">Chưa xác nhận nơi ghi — kiểm tra kỹ rồi bấm "Xác nhận nơi ghi".</span>}</div>
        </div>
        <div className="legend">{Object.values(CAT).filter((v, i, a) => a.findIndex(x => x[0] === v[0]) === i).map(([t, c]) => <span key={t} className={'cat ' + c}>{t}</span>)}</div>
        {p.plans.map(pl => (
          <div key={pl.orderId} className="o27-plan">
            <div className="o27-plan-head"><b>Đơn STT {pl.stt}</b> · {pl.acc} {pl.skip && <span className="ok-text">— {pl.skip}</span>}
              {res && (() => { const r = res.find(x => x.orderId === pl.orderId); return r ? <span className={r.status === 'synced' ? 'ok-text' : r.status === 'pending' ? 'muted' : 'err'}> → {r.message}</span> : null; })()}</div>
            {pl.blocking.map(b => <div key={b} className="err small">⛔ {b}</div>)}
            {pl.warnings.map(w => <div key={w} className="warn-cell small">⚠ {w}</div>)}
            {pl.missing.length > 0 && <div className="small muted">Thiếu (không chặn đồng bộ — người bán điền trên Sheets): {pl.missing.join(', ')}</div>}
            {pl.items.map(it => (
              <table key={it.itemId} className="tbl o27-tbl">
                <colgroup><col style={{ width: 46 }} /><col style={{ width: 40 }} /><col style={{ width: 170 }} /><col style={{ width: 130 }} /><col style={{ width: 200 }} /><col /><col style={{ width: 150 }} /></colgroup>
                <thead><tr><th>Dòng</th><th>Cột</th><th>Tên cột</th><th>Hiện có</th><th>Đề xuất</th><th>Nguồn</th><th>Loại</th></tr></thead>
                <tbody>{it.cells.map(c => { const [t, cls] = CAT[c.category] || [c.category, '']; return (
                  <tr key={c.letter} className={cls}><td>{it.row ?? '?'}</td><td className="mono">{c.letter}</td><td>{c.header}</td><td className="small">{c.existing || <span className="muted">trống</span>}</td>
                    <td className="mono small">{c.category === 'write' ? c.display : ''}</td><td className="small muted">{c.source || c.note || ''}</td><td><span className={'cat ' + cls}>{t}</span></td></tr>); })}</tbody>
              </table>))}
          </div>))}
      </>}
    </Modal>
  );
}

function LabelUpdateModal({ id, onClose, notify, onDone }) {
  const [p, setP] = useState(null); const [busy, setBusy] = useState(false);
  useEffect(() => { api.get(T(`/api/o27/orders/${id}/label-update`)).then(setP).catch(e => { notify(e.message, 'error'); onClose(); }); }, [id]); // eslint-disable-line
  const apply = async () => { if (!confirm('Cập nhật các ô trên SAN PM như đã xem trước?')) return; setBusy(true); try { const r = await api.post(T(`/api/o27/orders/${id}/label-update`), { confirm: true }); notify(`Đã cập nhật ${r.cells.join(', ')} ở dòng ${r.rows.join(', ')}`); onDone(); } catch (e) { notify(e.message, 'error'); } finally { setBusy(false); } };
  return (
    <Modal title="Đơn hàng đã có label mới — Cập nhật Label & Tracking" onClose={onClose} width={760} testid="o27-label"
      footer={<><button onClick={onClose}>Huỷ</button><button className="primary" disabled={!p?.canApply || busy} onClick={apply}>Cập nhật Label & Tracking</button></>}>
      {!p ? <div className="loading">Đang đọc SAN PM…</div> : <>
        <div className="form-grid">
          <label>Tracking hiện tại</label><span className="mono">{p.oldTracking}</span>
          <label>Tracking mới</label><span className="mono">{p.newTracking}</span>
          <label>Label hiện tại</label><a href={p.oldLabel} target="_blank" rel="noreferrer">{p.oldLabel}</a>
          <label>Label mới</label><a href={p.newLabel} target="_blank" rel="noreferrer">{p.newLabel}</a>
          <label>Dòng trên SAN PM</label><span>{p.rows.join(', ') || '—'}</span>
        </div>
        <table className="tbl"><thead><tr><th>Cột</th><th>Tên</th><th>Cũ</th><th>Mới</th></tr></thead><tbody>{p.cells.map(c => <tr key={c.letter}><td>{c.letter}</td><td>{c.header}</td><td className="mono small">{c.old}</td><td className="mono small">{c.next}</td></tr>)}</tbody></table>
        <ul className="small muted">{p.dependent.map(d => <li key={d}>{d}</li>)}</ul>
        {p.warnings.map(w => <div key={w} className="warn-cell small">⚠ {w}</div>)}
      </>}
    </Modal>
  );
}

function ColsModal({ cols, view, prefs, setPrefs, hiddenDefault, onClose }) {
  const hidden = new Set(prefs.hidden?.[view.id] ?? (view.id === 'all' ? hiddenDefault : []));
  const setHidden = s => setPrefs(p => ({ ...p, hidden: { ...(p.hidden || {}), [view.id]: [...s] } }));
  const frozen = prefs.frozen?.[view.id];
  return (
    <Modal title={`Hiển thị cột — view ${view.name}`} onClose={onClose} width={560} testid="o27-cols" footer={<button className="primary" onClick={onClose}>Xong</button>}>
      <div className="form-grid">
        <label>Cố định cột trái</label>
        <select value={frozen ?? ''} onChange={e => setPrefs(p => ({ ...p, frozen: { ...(p.frozen || {}), [view.id]: e.target.value === '' ? undefined : Number(e.target.value) } }))}>
          <option value="">Theo mẫu SAN PM</option>{Array.from({ length: 9 }, (_, i) => <option key={i} value={i + 1}>{i === 0 ? 'Chỉ cột Đồng bộ' : `${i} cột đầu`}</option>)}
        </select>
        <label>Thu phóng</label><select value={prefs.zoom} onChange={e => setPrefs(p => ({ ...p, zoom: Number(e.target.value) }))}>{[0.8, 0.9, 1, 1.1, 1.25].map(z => <option key={z} value={z}>{Math.round(z * 100)}%</option>)}</select>
        <label>Hiện chữ cột (A, B…)</label><input type="checkbox" checked={!!prefs.showLetters} onChange={e => setPrefs(p => ({ ...p, showLetters: e.target.checked }))} />
      </div>
      <div className="col-list">{view.letters.map(L => { const c = cols.find(x => x.letter === L); return (
        <label key={L} className="col-item"><input type="checkbox" checked={!hidden.has(L)} onChange={e => { const s = new Set(hidden); e.target.checked ? s.delete(L) : s.add(L); setHidden(s); }} /><span className="mono small muted">{L}</span> {c?.title}{c?.hiddenInSheet ? <span className="muted small"> (ẩn trên Sheets)</span> : ''}</label>); })}</div>
      <div className="row-gap"><button onClick={() => setPrefs(p => ({ ...p, widths: {} }))}>Đặt lại độ rộng (theo mẫu)</button><button onClick={() => setHidden(new Set())}>Hiện tất cả cột</button></div>
    </Modal>
  );
}

// ---------- Cấu hình Order 2027 ----------
function O27Config({ st, reload, notify, openPreview, rows, selected, mode }) {
  const cfg = st.cfg; const t = st.template;
  const [form, setForm] = useState({ spreadsheet: cfg.spreadsheet_id, sheet_name: cfg.sheet_name, gid: cfg.gid, new_only: cfg.new_only, date_fallback: cfg.date_fallback, f_source: cfg.f_source, default_qty: cfg.default_qty ?? '' });
  const [test, setTest] = useState(null); const [busy, setBusy] = useState(''); const [rules, setRules] = useState(null); const [showLog, setShowLog] = useState(false);
  useEffect(() => { setForm({ spreadsheet: cfg.spreadsheet_id, sheet_name: cfg.sheet_name, gid: cfg.gid, new_only: cfg.new_only, date_fallback: cfg.date_fallback, f_source: cfg.f_source, default_qty: cfg.default_qty ?? '' }); }, [cfg.spreadsheet_id, cfg.sheet_name, cfg.gid]); // eslint-disable-line
  const run = async (name, fn) => { setBusy(name); try { await fn(); } catch (e) { notify(e.message, 'error'); } finally { setBusy(''); } };
  const save = () => run('save', async () => { await api.post(T('/api/o27/settings'), form); notify('Đã lưu cấu hình Order 2027'); reload(); });
  const toggleAuto = v => run('auto', async () => { await api.post(T('/api/o27/settings'), { auto_sync: v }); notify(v ? 'Đã BẬT tự động đồng bộ đơn mới' : 'Đã TẮT tự động đồng bộ'); reload(); });
  const refreshTpl = () => run('tpl', async () => { const r = await api.post(T('/api/o27/template/refresh')); notify(`Đã đọc mẫu SAN PM (${r.version}) — không thay đổi đơn hay Google Sheets`); reload(); });
  const testConn = () => run('test', async () => setTest(await api.post(T('/api/o27/test'))));
  const preview = () => { const ids = selected.length ? selected : [...new Set(rows.filter(r => !r.sync.status).sort((a, b) => b.order_id - a.order_id).map(r => r.order_id))].slice(0, 3); if (!ids.length) return notify('Không có đơn nào để xem trước', 'warn'); openPreview(ids); };
  const confirmed = cfg.confirmed_at && cfg.confirmed_dest === `${cfg.spreadsheet_id}:${cfg.gid}`;
  const S = st.stats;
  const Item = ({ k, children }) => <><dt>{k}</dt><dd>{children}</dd></>;
  return (
    <div className="settings o27-config" data-testid="o27-config">
      <section>
        <h3>Trạng thái</h3>
        <dl className="kv">
          <Item k="Google Account">{mode === 'demo' ? 'Demo (không dùng Google)' : st.google.email || (st.google.connected ? 'đã kết nối' : 'chưa kết nối')}</Item>
          <Item k="Kết nối Google Sheets">{mode === 'demo' ? <span className="ok-text">Bảng giả lập</span> : !st.google.connected ? <span className="err">Chưa kết nối</span> : st.google.sheetsScope ? <span className="ok-text">Có quyền Google Sheets</span> : <span className="err">Thiếu quyền Google Sheets — Settings → Kết nối lại Google</span>}</Item>
          <Item k="Spreadsheet URL"><a href={st.sheetUrl} target="_blank" rel="noreferrer">{st.sheetUrl}</a></Item>
          <Item k="Spreadsheet ID"><span className="mono">{cfg.spreadsheet_id}</span></Item>
          <Item k="Worksheet / GID">{cfg.sheet_name} / {cfg.gid}</Item>
          <Item k="Mẫu (template)">{t.source === 'spec' ? <span className="warn-cell">Chưa đọc từ Google Sheets — dùng đặc tả</span> : <>Phiên bản <b>{t.version}</b> · đọc lúc {new Date(t.inspected_at).toLocaleString('vi-VN')}</>}</Item>
          <Item k="Quy định nhập liệu">{t.rulesCount ? `${t.rulesCount} dòng (RULE ĐIỀN FORM)` : 'Chưa đọc'}</Item>
          <Item k="Xác nhận nơi ghi">{confirmed ? <span className="ok-text">✓ {new Date(cfg.confirmed_at).toLocaleString('vi-VN')}</span> : <span className="warn-cell">Chưa xác nhận</span>}</Item>
          <Item k="Tự động đồng bộ"><label className="switch"><input type="checkbox" checked={!!cfg.auto_sync} disabled={!confirmed || !!busy} onChange={e => toggleAuto(e.target.checked)} data-testid="o27-auto" /> {cfg.auto_sync ? 'BẬT' : 'TẮT'}</label>{!confirmed && <span className="muted small"> (cần xem trước & xác nhận nơi ghi)</span>}</Item>
          <Item k="Chỉ đơn mới">{cfg.new_only ? 'Có — chỉ đơn tạo sau thời điểm kích hoạt' : 'Không'}</Item>
          <Item k="Thời điểm kích hoạt">{cfg.activation_at ? new Date(cfg.activation_at).toLocaleString('vi-VN') : '— (đặt khi bật tự động lần đầu)'}</Item>
          <Item k="Đồng bộ thành công gần nhất">{cfg.last_success ? new Date(cfg.last_success).toLocaleString('vi-VN') : '—'}</Item>
          <Item k="Đã đồng bộ / Chờ / Lỗi / Cần kiểm tra">{S.synced} / {S.pending} / {S.failed} / {S.review} đơn</Item>
          <Item k="Đơn thiếu thông tin">{S.missing} / {S.orders}</Item>
          <Item k="Lỗi gần nhất">{cfg.last_error || '—'}</Item>
          {cfg.paused && <Item k="Tạm dừng"><span className="err">{cfg.paused}</span> <button className="sm" onClick={() => run('unpause', async () => { await api.post(T('/api/o27/settings'), { unpause: true }); reload(); })}>Bỏ tạm dừng</button></Item>}
        </dl>
        <div className="row-gap">
          <button onClick={testConn} disabled={!!busy}>{busy === 'test' ? 'Đang kiểm tra…' : 'Kiểm tra kết nối'}</button>
          <button onClick={refreshTpl} disabled={!!busy} data-testid="o27-read-template">{busy === 'tpl' ? 'Đang đọc…' : 'Đọc mẫu SAN PM'}</button>
          <button onClick={refreshTpl} disabled={!!busy}>Làm mới dropdown</button>
          <button onClick={() => run('rules', async () => setRules(await api.get(T('/api/o27/rules'))))}>Xem quy định nhập liệu</button>
          <button onClick={preview} data-testid="o27-preview-btn">Xem trước dữ liệu</button>
          <button onClick={() => selected.length ? openPreview(selected) : notify('Chọn đơn ở tab Bảng đơn trước', 'warn')}>Đồng bộ đơn đã chọn{selected.length ? ` (${selected.length})` : ''}</button>
          <button onClick={() => run('retry', async () => { const r = await api.post(T('/api/o27/retry-failed')); notify(r.queued ? `Đã đưa ${r.queued} đơn lỗi vào hàng chờ` : 'Không có đơn lỗi'); reload(); })}>Đồng bộ lại đơn lỗi</button>
          <button onClick={() => window.open(st.sheetUrl, '_blank', 'noopener')}>Mở Google Sheets</button>
          <button onClick={() => setShowLog(x => !x)}>Lịch sử đồng bộ</button>
        </div>
        {test && <div className="o27-test" data-testid="o27-test">{test.steps.map(s => <div key={s.name}>{s.ok === true ? '✓' : s.ok === false ? '✗' : '•'} <b>{s.name}</b>: {s.detail}</div>)}</div>}
        {showLog && <table className="tbl small"><thead><tr><th>Lúc</th><th>Đơn</th><th>Việc</th><th>KQ</th><th>Nội dung</th><th>Dòng</th></tr></thead><tbody>{S.log.map(l => <tr key={l.id}><td>{new Date(l.at).toLocaleString('vi-VN')}</td><td>{l.local_order_id}</td><td>{l.action}</td><td>{l.ok ? '✓' : '✗'}</td><td>{l.message}</td><td>{l.rows}</td></tr>)}</tbody></table>}
      </section>
      <section>
        <h3>Cấu hình</h3>
        <div className="form-grid">
          <label>Spreadsheet URL / ID</label><input value={form.spreadsheet} disabled={mode === 'demo'} onChange={e => setForm({ ...form, spreadsheet: e.target.value })} />
          <label>Worksheet</label><input value={form.sheet_name} onChange={e => setForm({ ...form, sheet_name: e.target.value })} />
          <label>Worksheet GID</label><input value={form.gid} onChange={e => setForm({ ...form, gid: e.target.value })} />
          <label>Chỉ đồng bộ đơn mới</label><input type="checkbox" checked={form.new_only} onChange={e => setForm({ ...form, new_only: e.target.checked })} />
          <label>Ngày bán thiếu → dùng ngày nhận email</label><input type="checkbox" checked={form.date_fallback} onChange={e => setForm({ ...form, date_fallback: e.target.checked })} />
          <label>Cột F lấy từ</label><select value={form.f_source} onChange={e => setForm({ ...form, f_source: e.target.value })}><option value="tracking">Tracking (theo RULE ĐIỀN FORM)</option><option value="order_id">Mã đơn Poshmark</option></select>
          <label>Số lượng mặc định</label><input value={form.default_qty} placeholder="Để trống = không tự điền" onChange={e => setForm({ ...form, default_qty: e.target.value })} />
        </div>
        <p className="muted small">Đổi Spreadsheet/Worksheet/GID sẽ tắt tự động đồng bộ và yêu cầu xác nhận nơi ghi lại.</p>
        <button className="primary" onClick={save} disabled={!!busy}>Lưu cấu hình</button>
      </section>
      <section>
        <h3>Kết quả đọc mẫu</h3>
        <ul className="small">{(t.findings || []).map(x => <li key={x}>{x}</li>)}</ul>
        <table className="tbl small o27-map"><thead><tr><th>Cột</th><th>Tiêu đề</th><th>Ứng dụng</th><th>Công thức</th><th>Dropdown</th><th>Rộng</th></tr></thead>
          <tbody>{t.columns.map((c, i) => { const k = KEYS[i]; const role = (t.protectedCols || []).includes(c.letter) ? 'Không ghi (cột được bảo vệ)' : SHEET_ONLY.has(k) ? 'Không ghi (người bán điền trên SAN PM)' : c.formula || AUTO.has(k) ? 'Không ghi (tự tính)' : k === 'month' ? 'Tính từ B' : ['date', 'team', 'seller', 'acc_name', 'id_pm', 'buyer_id', 'earning', 'label', 'tracking'].includes(k) ? 'Tự điền từ nhãn/tài khoản' : 'Người bán nhập (ghi nếu có)';
            return <tr key={c.letter}><td className="mono">{c.letter}</td><td>{c.header}</td><td>{role}</td><td className="mono small" title={c.formula?.text}>{c.formula ? `${c.formula.kind}: ${String(c.formula.text).slice(0, 48)}` : ''}</td><td>{c.validation?.values?.length ? `${c.validation.values.length} giá trị${c.validation.source ? ' (' + c.validation.source + ')' : ''}` : ''}</td><td>{c.width || ''}</td></tr>; })}</tbody></table>
      </section>
      {rules && <Modal title="Quy định nhập liệu — RULE ĐIỀN FORM" onClose={() => setRules(null)} width={900}>
        {!rules.rules.length ? <p className="muted">Chưa đọc được sheet quy định (đọc mẫu SAN PM trước).</p> : <table className="tbl small"><tbody>{rules.rules.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} style={{ whiteSpace: 'pre-wrap' }}>{c}</td>)}</tr>)}</tbody></table>}
      </Modal>}
    </div>
  );
}

// ---------- Cấu hình nơi ghi của một Team (dùng lại kiểm tra/xác nhận của trang Teams) ----------
function TeamConfig({ st, reload, notify, go }) {
  const t = st.team; const cfg = st.cfg; const [busy, setBusy] = useState(''); const [test, setTest] = useState(t.check);
  const run = async (k, fn) => { setBusy(k); try { await fn(); } catch (e) { notify(e.message, 'error'); } finally { setBusy(''); } };
  return <div className="o27-config" data-testid="team-config">
    <h3>Team {t.name} → SAN PM riêng</h3>
    <p className="small muted">Spreadsheet: <span className="mono">{cfg.spreadsheet_id || '—'}</span> · Worksheet <b>{cfg.sheet_name}</b> (GID {cfg.gid ?? '—'}) · Giá trị cột C: <b>{t.sheet_team_value || t.name}</b></p>
    {st.sheetUrl && <p><a className="btn" href={st.sheetUrl} target="_blank" rel="noreferrer">Mở Google Sheet của Team</a></p>}
    {t.mapping_note && !t.mapping_confirmed_at && <div className="o27-banner">⚠ {t.mapping_note} <button className="sm" disabled={!!busy} onClick={() => confirm('Xác nhận mapping này?') && run('map', async () => { await api.post(`/api/mt/teams/${t.id}/confirm-mapping`); notify('Đã xác nhận mapping'); reload(); })}>Xác nhận mapping</button></div>}
    <div className="btn-row">
      <button disabled={!!busy} onClick={() => run('test', async () => { const r = await api.post(T('/api/o27/test')); setTest(r); notify(r.ok ? 'Kết nối hợp lệ' : 'Có bước chưa đạt', r.ok ? 'ok' : 'warn'); reload(); })} data-testid="team-test-conn">{busy === 'test' ? 'Đang kiểm tra…' : 'Test Connection (chỉ đọc)'}</button>
      {!t.dest_active && <button className="primary" disabled={!!busy || !t.check?.ok} onClick={() => confirm('Xác nhận dùng file này làm nơi ghi của Team? Chỉ đơn của Team này được ghi vào đây.') && run('confirm', async () => { await api.post(T('/api/o27/confirm'), {}); notify('Đã xác nhận nơi ghi'); reload(); })}>Xác nhận nơi ghi</button>}
      {t.dest_active && <button disabled={!!busy} onClick={() => run('auto', async () => { await api.post(T('/api/o27/settings'), { auto_sync: !t.auto_sync }); notify(t.auto_sync ? 'Đã tắt tự động đồng bộ' : 'Đã bật tự động đồng bộ đơn mới'); reload(); })}>{t.auto_sync ? 'Tắt tự động đồng bộ' : 'Bật tự động đồng bộ'}</button>}
      {cfg.paused && <button disabled={!!busy} onClick={() => run('unpause', async () => { await api.post(T('/api/o27/settings'), { unpause: true }); reload(); })}>Tiếp tục đồng bộ</button>}
      {go && <button onClick={() => go(`/teams/${t.id}`)}>Mở trang Team</button>}
    </div>
    {test?.steps && <ul className="steps">{test.steps.map((x, i) => <li key={i} className={x.ok ? 'ok' : 'bad'}>{x.ok ? '✓' : '✗'} <b>{x.name}</b>{x.detail ? <span className="muted"> — {x.detail}</span> : null}</li>)}</ul>}
    <p className="small muted">Trạng thái: {t.ready ? 'Đã đọc mẫu SAN PM' : 'Chưa Test Connection'} · {t.dest_active ? 'Đã xác nhận nơi ghi' : 'Chưa xác nhận nơi ghi'} · Tự động đồng bộ {t.auto_sync ? 'BẬT' : 'TẮT'}. Đổi file/Google Account ở Teams → Sửa Team.</p>
  </div>;
}
