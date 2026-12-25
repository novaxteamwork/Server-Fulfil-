// Lưới bảng tính tự xây dựng (không cần giấy phép trả phí):
// chọn ô/vùng, chọn nhiều dòng, phím mũi tên/Tab/Enter, sửa trực tiếp, sao chép/dán TSV nhiều ô,
// tiêu đề cố định, cột cố định, đổi độ rộng cột, sắp xếp, ảo hoá dòng.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { isEditable, cellText, fmtDate, fmtMoney, thumbUrl, parseTSV, toTSV, COL } from './columns.js';
import { maDonMissing, normalizeField } from '../../server/logic.js';

const HEADER_H = 34;

// Tuỳ chọn mở rộng (mặc định = hành vi trang Order cũ): colMap, editable(col,row), normalize(key,v), textOf(row,col),
// renderCell(col,row) → nội dung tuỳ biến, cellExtra(col,row) → style thêm, headerHeight, rowHeight, emptyText
export default function Grid({ rows, columns, frozen, widthOf, onResize, sort, onSort, options, onCommit, onUndo, rowSel, setRowSel,
  actions, pasteKeys, zoom = 1, flashId, statusColor, showLetters, notify,
  colMap = COL, editable: editableFn, normalize = normalizeField, textOf = cellText, renderCell, cellExtra, headerHeight = HEADER_H, rowHeight = 32, emptyText = 'Không có đơn nào khớp bộ lọc.', fmtDateFn = fmtDate }) {
  const canEdit = (col, row) => (editableFn ? editableFn(col, row) : isEditable(col));
  const wrapRef = useRef(null);
  const [active, setActive] = useState({ r: 0, c: 0 });
  const [anchor, setAnchor] = useState({ r: 0, c: 0 });
  const [editing, setEditing] = useState(null); // { r, c, value }
  const [scroll, setScroll] = useState({ top: 0, h: 600 });
  const dragging = useRef(false);
  const rowH = Math.round(rowHeight * zoom);

  const widths = useMemo(() => columns.map(c => Math.round(widthOf(c) * zoom)), [columns, widthOf, zoom]);
  const lefts = useMemo(() => { const out = []; let x = 0; for (const w of widths) { out.push(x); x += w; } return out; }, [widths]);
  const totalW = widths.reduce((a, b) => a + b, 0);
  const frozenW = lefts[frozen] ?? totalW;

  // Giữ ô đang chọn trong phạm vi khi dữ liệu/lọc thay đổi
  useEffect(() => {
    const clamp = p => ({ r: Math.max(0, Math.min(p.r, rows.length - 1)), c: Math.max(0, Math.min(p.c, columns.length - 1)) });
    setActive(clamp); setAnchor(clamp);
  }, [rows.length, columns.length]);

  useLayoutEffect(() => {
    const el = wrapRef.current; if (!el) return;
    const ro = new ResizeObserver(() => setScroll(s => ({ ...s, h: el.clientHeight })));
    ro.observe(el); return () => ro.disconnect();
  }, []);

  const range = useMemo(() => ({ r1: Math.min(active.r, anchor.r), r2: Math.max(active.r, anchor.r), c1: Math.min(active.c, anchor.c), c2: Math.max(active.c, anchor.c) }), [active, anchor]);
  const inRange = (r, c) => r >= range.r1 && r <= range.r2 && c >= range.c1 && c <= range.c2;

  const scrollIntoView = useCallback((r, c) => {
    const el = wrapRef.current; if (!el) return;
    const top = r * rowH, bottom = top + rowH, viewH = el.clientHeight - headerHeight;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (bottom > el.scrollTop + viewH) el.scrollTop = bottom - viewH;
    if (c >= frozen) {
      const l = lefts[c], rr = l + widths[c];
      if (l - frozenW < el.scrollLeft) el.scrollLeft = l - frozenW;
      else if (rr > el.scrollLeft + el.clientWidth) el.scrollLeft = rr - el.clientWidth;
    }
  }, [rowH, lefts, widths, frozen, frozenW]);

  const move = useCallback((r, c, extend = false) => {
    r = Math.max(0, Math.min(r, rows.length - 1)); c = Math.max(0, Math.min(c, columns.length - 1));
    setActive({ r, c }); if (!extend) setAnchor({ r, c });
    scrollIntoView(r, c);
  }, [rows.length, columns.length, scrollIntoView]);

  // Cuộn tới dòng mới (sau khi mô phỏng nhận nhãn)
  useEffect(() => {
    if (!flashId) return;
    const r = rows.findIndex(x => x.id === flashId);
    if (r >= 0) { move(r, 0); }
  }, [flashId]); // eslint-disable-line

  const focusGrid = () => wrapRef.current?.focus({ preventScroll: true });

  const startEdit = (r, c, initial) => {
    const col = columns[c], row = rows[r];
    if (!row || !col || !canEdit(col, row)) return false;
    if (col.kind === 'label') { actions.openLabel(row); return true; }
    let value = initial;
    if (value === undefined) value = col.kind === 'date' ? fmtDateFn(row.date) : col.kind === 'currency' ? (row[col.key] ?? '') === '' || row[col.key] === null ? '' : Number(row[col.key]).toFixed(2) : String(row[col.key] ?? '');
    setEditing({ r, c, value, fresh: initial !== undefined });
    return true;
  };

  const commitEdit = (value, dr = 0, dc = 0) => {
    const ed = editing; setEditing(null);
    if (!ed) return;
    const row = rows[ed.r], col = columns[ed.c];
    if (value !== undefined && row) {
      const cur = col.kind === 'date' ? fmtDateFn(row.date) : String(row[col.key] ?? '');
      if (String(value) !== cur) {
        try { normalize(col.key, value); onCommit([{ id: row.id, changes: { [col.key]: value } }]); }
        catch (e) { notify(e.message, 'error'); }
      }
    }
    if (dr || dc) move(ed.r + dr, ed.c + dc); else scrollIntoView(ed.r, ed.c);
    setTimeout(focusGrid, 0);
  };

  const clearRange = () => {
    const ups = [];
    for (let r = range.r1; r <= range.r2; r++) {
      const changes = {};
      for (let c = range.c1; c <= range.c2; c++) { const col = columns[c]; if (canEdit(col, rows[r]) && col.kind !== 'label' && (col.key !== 'qty' || editableFn) && rows[r][col.key] !== '' && rows[r][col.key] !== null && rows[r][col.key] !== undefined) changes[col.key] = ''; }
      if (Object.keys(changes).length) ups.push({ id: rows[r].id, changes });
    }
    if (ups.length) onCommit(ups);
  };

  // ---------- Bàn phím ----------
  const onKeyDown = e => {
    if (editing) return; // editor tự xử lý
    const { r, c } = active; const mod = e.ctrlKey || e.metaKey;
    const pageRows = Math.max(1, Math.floor((wrapRef.current?.clientHeight || 600) / rowH) - 2);
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); onUndo(); return; }
    if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); setAnchor({ r: 0, c: 0 }); setActive({ r: rows.length - 1, c: columns.length - 1 }); return; }
    if (mod && ['c', 'v', 'x'].includes(e.key.toLowerCase())) return; // để sự kiện copy/paste gốc xử lý
    switch (e.key) {
      case 'ArrowUp': e.preventDefault(); move(mod ? 0 : r - 1, c, e.shiftKey); return;
      case 'ArrowDown': e.preventDefault(); move(mod ? rows.length - 1 : r + 1, c, e.shiftKey); return;
      case 'ArrowLeft': e.preventDefault(); move(r, mod ? 0 : c - 1, e.shiftKey); return;
      case 'ArrowRight': e.preventDefault(); move(r, mod ? columns.length - 1 : c + 1, e.shiftKey); return;
      case 'PageDown': e.preventDefault(); move(r + pageRows, c, e.shiftKey); return;
      case 'PageUp': e.preventDefault(); move(r - pageRows, c, e.shiftKey); return;
      case 'Home': e.preventDefault(); move(mod ? 0 : r, 0, e.shiftKey); return;
      case 'End': e.preventDefault(); move(mod ? rows.length - 1 : r, columns.length - 1, e.shiftKey); return;
      case 'Tab': e.preventDefault(); move(r, c + (e.shiftKey ? -1 : 1)); return;
      case 'Enter': case 'F2': e.preventDefault(); if (e.shiftKey && e.key === 'Enter') move(r - 1, c); else startEdit(r, c); return;
      case 'Delete': case 'Backspace': e.preventDefault(); clearRange(); return;
      case 'Escape': setAnchor(active); setRowSel(new Set()); return;
      case ' ': if (columns[c]?.kind === 'stt') { e.preventDefault(); toggleRow(rows[r]?.id, false, false); return; } break;
      default:
    }
    if (e.key.length === 1 && !mod && !e.altKey) {
      const col = columns[c];
      if (col && canEdit(col, rows[r]) && col.kind !== 'label') { e.preventDefault(); startEdit(r, c, e.key); }
    }
  };

  // ---------- Copy / Paste ----------
  useEffect(() => {
    const inGrid = () => wrapRef.current && wrapRef.current.contains(document.activeElement) && !editing;
    const onCopy = e => {
      if (!inGrid()) return;
      const m = [];
      const sel = rowSel.size ? rows.map((x, i) => (rowSel.has(x.id) ? i : -1)).filter(i => i >= 0) : null;
      if (sel) for (const r of sel) m.push(columns.map(col => textOf(rows[r], col)));
      else for (let r = range.r1; r <= range.r2; r++) { const line = []; for (let c = range.c1; c <= range.c2; c++) line.push(textOf(rows[r], columns[c])); m.push(line); }
      e.clipboardData.setData('text/plain', toTSV(m)); e.preventDefault();
      notify(`Đã sao chép ${m.length} dòng × ${m[0]?.length || 0} cột`);
    };
    const onPaste = e => {
      if (!inGrid()) return;
      e.preventDefault();
      const col0 = columns[range.c1];
      const files = [...(e.clipboardData.files || [])].filter(f => /^image\/(png|jpeg)$/.test(f.type));
      if (files.length && col0?.kind === 'image') { actions.uploadImage(rows[range.r1], col0.key, files[0]); return; }
      const text = e.clipboardData.getData('text/plain');
      if (!text) return;
      let m = parseTSV(text);
      if (m.length > 1 && m[m.length - 1].length === 1 && m[m.length - 1][0] === '') m.pop();
      // Dán một giá trị vào vùng đã chọn → điền toàn vùng (giống Google Sheets)
      const single = m.length === 1 && m[0].length === 1;
      const startKeyIdx = pasteKeys.indexOf(columns[range.c1].key);
      const rowsN = single ? range.r2 - range.r1 + 1 : m.length;
      const colsN = single ? range.c2 - range.c1 + 1 : Math.max(...m.map(x => x.length));
      const ups = new Map(); let skipped = 0, truncated = 0, invalid = [];
      for (let i = 0; i < rowsN; i++) {
        const r = range.r1 + i;
        if (r >= rows.length) { truncated++; continue; } // không tự tạo dòng / không ghi vào dòng ngoài danh sách đang hiển thị
        for (let j = 0; j < colsN; j++) {
          const key = single ? columns[range.c1 + j]?.key : pasteKeys[startKeyIdx + j];
          const col = colMap[key];
          const v = single ? m[0][0] : m[i][j];
          if (v === undefined) continue;
          if (!col || !canEdit(col, rows[r]) || col.kind === 'label') { if (col && col.kind !== 'hidden' && v !== '' && v !== textOf(rows[r], col)) skipped++; continue; }
          try { normalize(key, v); } catch (err) { invalid.push(`${col.title} dòng STT ${rows[r].stt}: ${err.message}`); continue; }
          const id = rows[r].id; // ghi theo ID nội bộ của dòng đang hiển thị (an toàn khi sắp xếp/lọc)
          if (!ups.has(id)) ups.set(id, {});
          ups.get(id)[key] = v;
        }
      }
      const list = [...ups].map(([id, changes]) => ({ id, changes }));
      if (list.length) onCommit(list, { label: 'dán' });
      const lastR = Math.min(rows.length - 1, range.r1 + rowsN - 1);
      if (!single) { setAnchor({ r: range.r1, c: range.c1 }); setActive({ r: lastR, c: Math.min(columns.length - 1, range.c1 + colsN - 1) }); }
      const msgs = [`Đã dán ${list.length} dòng`];
      if (truncated) msgs.push(`bỏ ${truncated} dòng vượt quá danh sách đang hiển thị`);
      if (skipped) msgs.push(`bỏ qua ${skipped} ô ở cột tự động/chỉ đọc`);
      if (invalid.length) msgs.push(`${invalid.length} ô không hợp lệ: ${invalid.slice(0, 2).join('; ')}`);
      notify(msgs.join(' · '), invalid.length || truncated ? 'warn' : 'ok');
    };
    document.addEventListener('copy', onCopy); document.addEventListener('paste', onPaste);
    return () => { document.removeEventListener('copy', onCopy); document.removeEventListener('paste', onPaste); };
  });

  // ---------- Chuột ----------
  useEffect(() => { const up = () => { dragging.current = false; }; window.addEventListener('mouseup', up); return () => window.removeEventListener('mouseup', up); }, []);
  const toggleRow = (id, shift, ctrl) => {
    setRowSel(prev => {
      const next = new Set(ctrl || shift ? prev : []);
      if (shift && prev.size) {
        const ids = rows.map(r => r.id); const last = [...prev].pop(); const a = ids.indexOf(last), b = ids.indexOf(id);
        if (a >= 0 && b >= 0) for (let i = Math.min(a, b); i <= Math.max(a, b); i++) next.add(ids[i]);
        next.delete(id); next.add(id);
      } else if (prev.has(id) && (ctrl || prev.size === 1)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const onCellMouseDown = (e, r, c) => {
    if (e.button !== 0) return;
    if (editing && (editing.r !== r || editing.c !== c)) return; // blur của editor sẽ lưu
    const col = columns[c];
    if (col.kind === 'stt') { toggleRow(rows[r].id, e.shiftKey, e.ctrlKey || e.metaKey); }
    else if (!e.ctrlKey && !e.metaKey && !e.shiftKey && rowSel.size) setRowSel(new Set());
    if (e.shiftKey) setActive({ r, c }); else { setActive({ r, c }); setAnchor({ r, c }); }
    dragging.current = true;
    focusGrid();
  };
  const onCellEnter = (r, c) => { if (dragging.current) setActive({ r, c }); };

  // ---------- Đổi độ rộng cột ----------
  const startResize = (e, col, idx) => {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, w0 = widths[idx] / zoom;
    const mm = ev => onResize(col.key, Math.max(36, Math.round(w0 + (ev.clientX - x0) / zoom)));
    const mu = () => { window.removeEventListener('mousemove', mm); window.removeEventListener('mouseup', mu); };
    window.addEventListener('mousemove', mm); window.addEventListener('mouseup', mu);
  };

  // ---------- Ảo hoá ----------
  const first = Math.max(0, Math.floor(scroll.top / rowH) - 8);
  const last = Math.min(rows.length, Math.ceil((scroll.top + scroll.h) / rowH) + 8);
  const visible = rows.slice(first, last);

  const cellStyle = (c, extra) => {
    const s = { width: widths[c], minWidth: widths[c], maxWidth: widths[c], ...(extra === 'th' ? columns[c].thStyle : columns[c].tdStyle) };
    if (c < frozen) { s.position = 'sticky'; s.left = lefts[c]; s.zIndex = extra === 'th' ? 4 : 2; }
    return s;
  };

  return (
    <div className="grid-wrap" ref={wrapRef} tabIndex={0} onKeyDown={onKeyDown} style={{ '--row-h': rowH + 'px', '--fs': (12.5 * zoom).toFixed(1) + 'px' }}
      onScroll={e => setScroll({ top: e.currentTarget.scrollTop, h: e.currentTarget.clientHeight })} data-testid="grid">
      <table className="grid" style={{ width: totalW }}>
        <colgroup>{columns.map((c, i) => <col key={c.key} style={{ width: widths[i] }} />)}</colgroup>
        <thead>
          <tr style={{ height: Math.round(headerHeight * zoom) }}>
            {columns.map((col, c) => {
              const s = sort.key === col.key ? sort.dir : null;
              return (
                <th key={col.key} style={cellStyle(c, 'th')} className={(c === frozen - 1 ? 'frozen-edge ' : '') + (c >= range.c1 && c <= range.c2 ? 'th-sel' : '')} title={`Cột ${col.letter} — ${col.title}${col.kind === 'stt' ? ' (bấm để chọn tất cả dòng)' : ''}`}
                  data-col={col.key}>
                  <div className="th-inner" onClick={() => col.kind === 'stt' ? setRowSel(rowSel.size === rows.length ? new Set() : new Set(rows.map(r => r.id))) : onSort(col.key)}>
                    {showLetters && <span className="th-letter">{col.letter}</span>}
                    <span className="th-title">{col.title}</span>
                    {s && <span className="th-sort">{s === 'asc' ? '▲' : '▼'}</span>}
                  </div>
                  {col.kind === 'stt' || <span className="th-sortbtn" />}
                  <span className="resizer" onMouseDown={e => startResize(e, col, c)} onDoubleClick={() => onResize(col.key, null)} title="Kéo để đổi độ rộng, nhấp đúp để đặt lại" />
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {first > 0 && <tr style={{ height: first * rowH }} aria-hidden="true"><td colSpan={columns.length} className="spacer" /></tr>}
          {visible.map((row, vi) => {
            const r = first + vi;
            const rs = rowSel.has(row.id);
            return (
              <tr key={row.id} className={(rs ? 'row-sel ' : '') + (row.id === flashId ? 'row-flash ' : '')} style={{ height: rowH }} data-row-id={row.id} data-stt={row.stt}>
                {columns.map((col, c) => {
                  const isActive = active.r === r && active.c === c;
                  const sel = inRange(r, c) && !(range.r1 === range.r2 && range.c1 === range.c2);
                  const isEd = editing && editing.r === r && editing.c === c;
                  return (
                    <td key={col.key} style={cellExtra ? { ...cellStyle(c), ...cellExtra(col, row) } : cellStyle(c)} data-col={col.key}
                      className={`k-${col.kind}${isActive ? ' active' : ''}${sel ? ' sel' : ''}${c === frozen - 1 ? ' frozen-edge' : ''}${canEdit(col, row) ? '' : ' ro'}`}
                      onMouseDown={e => onCellMouseDown(e, r, c)} onMouseEnter={() => onCellEnter(r, c)}
                      onDoubleClick={() => startEdit(r, c)}
                      onDragOver={col.kind === 'image' ? e => { e.preventDefault(); e.currentTarget.classList.add('drop'); } : undefined}
                      onDragLeave={col.kind === 'image' ? e => e.currentTarget.classList.remove('drop') : undefined}
                      onDrop={col.kind === 'image' ? e => { e.preventDefault(); e.currentTarget.classList.remove('drop'); const f = e.dataTransfer.files?.[0]; if (f) actions.uploadImage(row, col.key, f); } : undefined}>
                      {isEd
                        ? <CellEditor col={col} row={row} value={editing.value} fresh={editing.fresh} options={options} onDone={commitEdit} />
                        : (renderCell && renderCell(col, row, { active: isActive, open: () => { setActive({ r, c }); setAnchor({ r, c }); startEdit(r, c); } })) ?? <CellView col={col} row={row} statusColor={statusColor} actions={actions} active={isActive} onOpenEditor={() => { setActive({ r, c }); setAnchor({ r, c }); startEdit(r, c); }} />}
                    </td>
                  );
                })}
              </tr>
            );
          })}
          {last < rows.length && <tr style={{ height: (rows.length - last) * rowH }} aria-hidden="true"><td colSpan={columns.length} className="spacer" /></tr>}
        </tbody>
      </table>
      {rows.length === 0 && <div className="grid-empty">{emptyText}</div>}
    </div>
  );
}

// ---------- Hiển thị ô ----------
const CellView = React.memo(function CellView({ col, row, statusColor, actions, active, onOpenEditor }) {
  const v = row[col.key];
  switch (col.kind) {
    case 'stt': return <span className="stt">{row.stt}</span>;
    case 'date': return <span>{fmtDate(v)}</span>;
    case 'currency': return <span className="num">{fmtMoney(v)}</span>;
    case 'roi': return <span className={'num ' + (v === null ? '' : v < 0 ? 'neg' : 'pos')}>{v === null ? '' : (v * 100).toFixed(2) + '%'}</span>;
    case 'int': case 'computed': return <span className="num">{v ?? ''}</span>;
    case 'madon': {
      if (v) return <span className="mono" title={v}>{v}</span>;
      const miss = maDonMissing(row.acc_name, row.buyer_id, row.date);
      return <span className="warn-cell" title={`Thiếu: ${miss.join(', ')} — không tạo được Mã đơn`}>⚠ thiếu {miss.join(', ')}</span>;
    }
    case 'status': return v ? <span className="badge" style={{ '--c': statusColor(v) }}>{v}</span> : null;
    case 'select': return <span className="sel-cell">{v}<button className="dd" tabIndex={-1} onMouseDown={e => e.stopPropagation()} onClick={onOpenEditor} title="Chọn">▾</button></span>;
    case 'label': return v
      ? <button className="pdf-btn" tabIndex={-1} onMouseDown={e => e.stopPropagation()} onClick={() => actions.openLabel(row)} title="Xem nhãn PDF">PDF{row.label_versions > 1 ? <sup>V{row.label_versions}</sup> : null}</button>
      : <span className="muted">—</span>;
    case 'tracking': return v ? <span className="trk"><span className="mono">{v}</span><button className="icon-btn" tabIndex={-1} onMouseDown={e => e.stopPropagation()} onClick={() => actions.copy(v, 'Đã sao chép tracking')} title="Sao chép tracking">⧉</button></span> : null;
    case 'multiline': return <span className="multi" title={v}>{v}</span>;
    case 'image': return <ImageCell value={v} row={row} col={col} actions={actions} active={active} />;
    case 'thumb': { const src = row[col.source]; return src ? <Thumb value={src} big onClick={() => actions.previewImage(src, row, col.source)} /> : null; }
    default: return <span title={v && String(v).length > 14 ? v : undefined}>{v}</span>;
  }
});

export function Thumb({ value, big, onClick }) {
  const url = thumbUrl(value);
  const [state, setState] = useState('loading');
  useEffect(() => setState('loading'), [url]);
  if (!url) return <span className="thumb-ph" title="Link không phải Google Drive — không tự tải ảnh từ URL lạ" onClick={onClick}>🔗</span>;
  return (
    <span className={'thumb' + (big ? ' big' : '')} onClick={onClick} onMouseDown={e => e.stopPropagation()} title={state === 'err' ? 'Không truy cập được ảnh (thiếu quyền hoặc file không tồn tại)' : 'Bấm để xem ảnh lớn'}>
      {state === 'err' ? <span className="thumb-ph lock">🔒</span> : <img src={url} loading="lazy" alt="" onLoad={() => setState('ok')} onError={() => setState('err')} />}
    </span>
  );
}

function ImageCell({ value, row, col, actions, active }) {
  const fileRef = useRef(null);
  return (
    <span className="img-cell">
      {value ? <Thumb value={value} onClick={() => actions.previewImage(value, row, col.key)} /> : <span className="muted small">{active ? 'dán link / thả ảnh' : ''}</span>}
      {value && <span className="img-link" title={value}>{value.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40)}</span>}
      <button className="icon-btn menu" tabIndex={-1} onMouseDown={e => e.stopPropagation()} onClick={e => actions.imageMenu(e.currentTarget, row, col.key, () => fileRef.current?.click())} title="Thao tác ảnh">⋯</button>
      <input ref={fileRef} type="file" accept="image/png,image/jpeg" hidden onChange={e => { const f = e.target.files?.[0]; if (f) actions.uploadImage(row, col.key, f); e.target.value = ''; }} />
    </span>
  );
}

// ---------- Trình sửa ô ----------
function CellEditor({ col, row, value, fresh, options, onDone }) {
  if (col.kind === 'select' || col.kind === 'status') return <ComboEditor col={col} value={value} fresh={fresh} options={options} onDone={onDone} />;
  if (col.kind === 'multiline') return <MultiEditor value={value} onDone={onDone} />;
  return <TextEditor col={col} value={value} fresh={fresh} onDone={onDone} />;
}

function keyNav(e, val, onDone, done) {
  if (e.key === 'Enter') { e.preventDefault(); done.current = true; onDone(val, e.shiftKey ? -1 : 1, 0); return true; }
  if (e.key === 'Tab') { e.preventDefault(); done.current = true; onDone(val, 0, e.shiftKey ? -1 : 1); return true; }
  if (e.key === 'Escape') { e.preventDefault(); done.current = true; onDone(undefined); return true; }
  return false;
}

function TextEditor({ col, value, fresh, onDone }) {
  const [v, setV] = useState(value);
  const ref = useRef(null); const done = useRef(false);
  useEffect(() => { const el = ref.current; el.focus(); if (fresh) el.setSelectionRange(el.value.length, el.value.length); else el.select(); }, []); // eslint-disable-line
  return <input ref={ref} onMouseDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} className={'cell-input' + (['currency', 'int'].includes(col.kind) ? ' num' : '')} value={v} onChange={e => setV(e.target.value)}
    placeholder={col.placeholder || (col.kind === 'date' ? 'DD/MM/YYYY' : col.kind === 'image' ? 'Dán link Google Drive' : '')}
    onKeyDown={e => { e.stopPropagation(); keyNav(e, v, onDone, done); }} onBlur={() => { if (!done.current) { done.current = true; onDone(v); } }} />;
}

function MultiEditor({ value, onDone }) {
  const [v, setV] = useState(value);
  const ref = useRef(null); const done = useRef(false); const anchorRef = useRef(null);
  const [pos, setPos] = useState(null);
  useLayoutEffect(() => { const r = anchorRef.current.parentElement.getBoundingClientRect(); setPos({ left: r.left, top: r.top, width: Math.max(r.width, 300) }); }, []);
  useEffect(() => { if (pos) { ref.current.focus(); ref.current.setSelectionRange(v.length, v.length); } }, [pos]); // eslint-disable-line
  return <span ref={anchorRef}>{pos && createPortal(
    <textarea ref={ref} className="multi-editor" style={{ left: pos.left, top: pos.top, width: pos.width }} value={v} onChange={e => setV(e.target.value)}
      onMouseDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
      onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && (e.shiftKey || e.altKey)) return; keyNav(e, v, onDone, done); }}
      onBlur={() => { if (!done.current) { done.current = true; onDone(v); } }} />, document.body)}<span className="muted small">Shift+Enter: xuống dòng</span></span>;
}

function ComboEditor({ col, value, fresh, options, onDone }) {
  const list = col.kind === 'status' ? options.status.map(s => s.value) : options[col.optionKey] || [];
  const strict = col.kind === 'status' || col.strict;
  const [q, setQ] = useState(value);
  const [typed, setTyped] = useState(!!fresh);
  const filtered = typed && q ? list.filter(o => o.toLowerCase().includes(q.toLowerCase())) : list;
  const [hi, setHi] = useState(() => Math.max(0, list.indexOf(value)));
  const ref = useRef(null); const done = useRef(false); const anchorRef = useRef(null); const listRef = useRef(null);
  const [pos, setPos] = useState(null);
  useLayoutEffect(() => {
    const r = anchorRef.current.closest('td').getBoundingClientRect();
    const below = window.innerHeight - r.bottom > 240;
    setPos({ left: r.left, top: below ? r.bottom : undefined, bottom: below ? undefined : window.innerHeight - r.top, width: Math.max(r.width, 170) });
    ref.current.focus(); if (!fresh) ref.current.select();
  }, []); // eslint-disable-line
  useEffect(() => { setHi(h => Math.min(Math.max(0, h), Math.max(0, filtered.length - 1))); }, [filtered.length]);
  useEffect(() => { listRef.current?.children[hi]?.scrollIntoView({ block: 'nearest' }); }, [hi, pos]);
  const choose = (val, dr = 1, dc = 0) => {
    if (strict && val && !list.includes(val)) val = filtered[0] ?? undefined; // chỉ chọn trong danh sách
    done.current = true; onDone(val, dr, dc);
  };
  const current = () => (filtered.length && (!typed || filtered[hi]?.toLowerCase().includes(q.toLowerCase())) ? filtered[hi] : q);
  return (
    <span ref={anchorRef} className="combo">
      <input ref={ref} onMouseDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} className="cell-input" value={q} placeholder="Tìm hoặc nhập…" onChange={e => { setQ(e.target.value); setTyped(true); setHi(0); }}
        onKeyDown={e => {
          e.stopPropagation();
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(h + 1, filtered.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(h - 1, 0)); }
          else if (e.key === 'Enter') { e.preventDefault(); choose(current(), e.shiftKey ? -1 : 1); }
          else if (e.key === 'Tab') { e.preventDefault(); choose(current(), 0, e.shiftKey ? -1 : 1); }
          else if (e.key === 'Escape') { e.preventDefault(); done.current = true; onDone(undefined); }
        }}
        onBlur={() => { if (!done.current) { done.current = true; onDone(typed ? (strict ? (list.includes(q) || q === '' ? q : undefined) : q) : undefined); } }} />
      {pos && createPortal(
        <ul ref={listRef} className="combo-list" style={{ left: pos.left, top: pos.top, bottom: pos.bottom, minWidth: pos.width }} onMouseDown={e => { e.preventDefault(); e.stopPropagation(); }} onDoubleClick={e => e.stopPropagation()} data-testid="combo-list">
          {filtered.map((o, i) => <li key={o} className={(i === hi ? 'hi ' : '') + (o === value ? 'cur' : '')} onMouseEnter={() => setHi(i)} onClick={() => choose(o, 0, 0)}>{o}</li>)}
          {typed && q && !list.includes(q) && !strict && <li className="custom" onClick={() => choose(q, 0, 0)}>+ Dùng giá trị “{q}”</li>}
          {!filtered.length && strict && <li className="muted">Không có giá trị phù hợp trong dropdown</li>}
        </ul>, document.body)}
    </span>
  );
}
