// API module "Order → Poshmark US T12" (/api/t12/*). Độc lập với /api/o27 (Order 2027).
import { isConnected, accountEmail } from '../google.js';
import { hasSheetsScope, FakeSheets } from '../o27/sheets.js';
import { colIndex } from '../o27/a1.js';
import * as C from './core.js';
import { t12Ctx, t12Settings, saveT12Settings, plan, readState, enqueue, retryFailed, statusMap, stats, workerTick, labelUpdatePreview, labelUpdateApply, lockedLetters, invalidate, repairPreview, repairApply } from './engine.js';

const sheetUrl = (c, cfg, row) => (c.sheets instanceof FakeSheets ? `/api/t12/fake-sheet${row ? `#row${row}` : ''}` : `https://docs.google.com/spreadsheets/d/${cfg.spreadsheet_id}/edit#gid=${cfg.gid}${row ? `&range=A${row}` : ''}`);
const parseUrl = u => { const m = String(u || '').match(/\/spreadsheets\/d\/([\w-]{20,})/); const g = String(u || '').match(/[#&?]gid=(\d+)/); return { id: m?.[1] || null, gid: g ? Number(g[1]) : null }; };

export function mountT12(app, ctx, wrap) {
  const X = () => t12Ctx(ctx());
  app.get('/api/t12/state', wrap(async (req, res) => {
    const c = X(); const cfg = t12Settings(c.db, c.mode);
    let email = null; const live = c.mode === 'live';
    if (live && isConnected(c.db)) { try { email = await accountEmail(c.db); } catch { /* không bắt buộc */ } }
    res.json({ cfg, demo: !live, google: { connected: live ? isConnected(c.db) : true, sheetsScope: live ? hasSheetsScope(c.db) : true, email },
      stats: stats(c.db, c.mode), byOrder: statusMap(c.db, c.mode), sheetUrl: sheetUrl(c, cfg), protected: C.PROTECTED.map(L => ({ letter: L, reason: C.PROTECTED_REASON[L] })) });
  }));
  // Kiểm tra kết nối — CHỈ ĐỌC
  app.post('/api/t12/test', wrap(async (req, res) => {
    const c = X(); const cfg = t12Settings(c.db, c.mode); const steps = []; const step = (name, ok, detail) => steps.push({ name, ok, detail });
    if (c.mode === 'live') {
      step('Đã kết nối Google', isConnected(c.db), isConnected(c.db) ? await accountEmail(c.db).catch(() => '') : 'Vào Settings → Kết nối Google');
      step('Quyền Google Sheets', hasSheetsScope(c.db), hasSheetsScope(c.db) ? 'spreadsheets' : 'Cần kết nối lại Google');
      if (!isConnected(c.db) || !hasSheetsScope(c.db)) return res.json({ ok: false, steps });
    } else step('Chế độ Demo', true, 'Bảng giả lập — không bao giờ ghi bảng thật');
    try {
      const st = await readState(c, cfg, { fresh: true });
      step('Đúng Spreadsheet ID', true, cfg.spreadsheet_id);
      step('Đúng worksheet + GID', true, `${st.title} (GID ${cfg.gid})`);
      step('Tiêu đề 34 cột A:AH', !st.headerMismatch.length, st.headerMismatch.length ? st.headerMismatch.join('; ') : 'Khớp');
      step('Còn dòng mẫu FDX', st.analysis.candidates.length > 0, st.analysis.candidates.length ? `Dòng tiếp theo: ${st.analysis.candidates[0].row} (còn ${st.analysis.candidates.length})` : 'Không còn dòng mẫu FDX phù hợp trong Poshmark US T12.');
      saveT12Settings(c.db, c.mode, { last_check: { at: new Date().toISOString(), ok: steps.every(s => s.ok) } });
    } catch (e) { step('Đọc Google Sheets', false, e.message); }
    res.json({ ok: steps.every(s => s.ok), steps });
  }));
  // Đọc cấu trúc Sheet — CHỈ ĐỌC
  app.post('/api/t12/inspect', wrap(async (req, res) => {
    const c = X(); const cfg = t12Settings(c.db, c.mode); const st = await readState(c, cfg, { fresh: true }); const A = st.analysis;
    const next = A.candidates[0]?.row;
    let dv = {}, sample = [];
    if (next) {
      const g = await c.sheets.gridData([`'${st.title.replace(/'/g, "''")}'!A${next}:AH${next}`], 'sheets(data(rowData(values(userEnteredValue,formattedValue,dataValidation,userEnteredFormat(numberFormat)))))');
      const vals = g.sheets[0].data[0].rowData?.[0]?.values || []; dv = C.dropdownsOf(vals);
      sample = vals.map((v, i) => ({ letter: C.LETTERS[i], value: v.userEnteredValue?.formulaValue || v.formattedValue || '' }));
    }
    const locked = next ? [...lockedLetters(st, next)] : [];
    res.json({ spreadsheet: st.spreadsheetTitle, sheet: st.title, gid: cfg.gid, rowCount: st.rowCount, frozen: st.frozen, headerMismatch: st.headerMismatch,
      headers: C.EXPECTED.map((x, i) => ({ letter: x.letter, expected: x.title, actual: st.rows[0]?.[i] ?? '' })),
      lastData: A.lastData, nextRow: next || null, templatesLeft: A.candidates.length, skipped: A.skipped, sample,
      dropdowns: Object.fromEntries(Object.entries(dv).map(([L, d]) => [L, d.list])), protectedRanges: st.protectedRanges.map(p => ({ ...p.range, warningOnly: !!p.warningOnly, canEdit: !!p.requestingUserCanEdit })),
      locked, merges: st.merges.length, protectedColumns: C.PROTECTED,
      writable: C.LETTERS.filter(L => !C.PROTECTED.includes(L) && !locked.includes(L) && !['A', 'M'].includes(L)) });
  }));
  app.post('/api/t12/preview', wrap(async (req, res) => {
    const c = X(); let ids = (req.body.orderIds || []).map(Number).filter(Boolean);
    if (req.body.scope === 'unsent') { const m = statusMap(c.db, c.mode); ids = c.db.prepare('SELECT id FROM orders WHERE deleted_at IS NULL ORDER BY stt').all().map(r => r.id).filter(id => !m[id] || ['pending', 'error'].includes(m[id].status)); }
    if (!ids.length) throw new Error('Chưa chọn đơn nào');
    if (ids.length > 300) throw new Error('Tối đa 300 đơn mỗi lần xem trước');
    const r = await plan(c, ids);
    res.json({ destination: r.destination, sheetUrl: sheetUrl(c, r.cfg), plans: r.plans.map(p => ({ ...p, cand: undefined, protBefore: undefined, cells: p.cells.map(x => ({ ...x, uev: undefined })) })) });
  }));
  app.post('/api/t12/sync', wrap((req, res) => {
    const c = X(); const ids = (req.body.orderIds || []).map(Number).filter(Boolean);
    if (!ids.length) throw new Error('Chưa chọn đơn nào');
    const q = enqueue(c.db, c.mode, ids, 'manual'); kick(); res.json({ queued: q.length, orderIds: q });
  }));
  app.post('/api/t12/retry-failed', wrap((req, res) => { const c = X(); const q = retryFailed(c.db, c.mode); kick(); res.json({ queued: q.length }); }));
  app.post('/api/t12/settings', wrap((req, res) => {
    const c = X(); const b = req.body || {}; const patch = {};
    if ('auto_sync' in b) patch.auto_sync = !!b.auto_sync;
    if (c.mode === 'live' && (b.spreadsheet_url || b.spreadsheet_id || b.sheet_name || b.gid)) {
      const u = parseUrl(b.spreadsheet_url);
      const id = b.spreadsheet_id || u.id; const gid = b.gid ?? u.gid;
      if (id && !/^[\w-]{20,}$/.test(id)) throw new Error('Spreadsheet ID không hợp lệ');
      if (id) patch.spreadsheet_id = id; if (gid !== null && gid !== undefined && gid !== '') patch.gid = Number(gid); if (b.sheet_name) patch.sheet_name = String(b.sheet_name);
    }
    if ('paused' in b) patch.paused = b.paused ? String(b.paused) : null;
    const cfg = saveT12Settings(c.db, c.mode, patch); invalidate(); kick(); res.json({ cfg });
  }));
  app.post('/api/t12/label-update/preview', wrap(async (req, res) => res.json(await labelUpdatePreview(X(), Number(req.body.orderId)))));
  app.post('/api/t12/label-update/apply', wrap(async (req, res) => { if (req.body.confirm !== true) throw new Error('Cần xác nhận'); res.json(await labelUpdateApply(X(), Number(req.body.orderId))); }));
  // Sửa một lần đơn đã đồng bộ theo định dạng cũ: xem trước (CHỈ ĐỌC) → xác nhận
  app.post('/api/t12/repair/preview', wrap(async (req, res) => { const c = X(); const r = await repairPreview(c); res.json({ ...r, sheetUrl: sheetUrl(c, t12Settings(c.db, c.mode)), items: r.items.map(x => ({ ...x, raw: undefined })) }); }));
  app.post('/api/t12/repair/apply', wrap(async (req, res) => {
    if (req.body.confirm !== true) throw new Error('Cần xác nhận sửa dữ liệu trên Google Sheets');
    const ids = (req.body.orderIds || []).map(Number).filter(Boolean); if (!ids.length) throw new Error('Chưa chọn đơn nào');
    res.json(await repairApply(X(), ids));
  }));
  app.get('/api/t12/log', wrap((req, res) => { const c = X(); res.json(c.db.prepare('SELECT * FROM sheet_sync_log WHERE module_name = ? ORDER BY id DESC LIMIT 200').all(C.MODULE)); }));
  // Demo: xem bảng giả lập
  app.get('/api/t12/fake-sheet', wrap((req, res) => {
    const c = X(); if (!(c.sheets instanceof FakeSheets)) return res.redirect(sheetUrl(c, t12Settings(c.db, c.mode)));
    const sh = c.sheets.sheet(C.T12_GID); const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
    const rows = []; for (let r = 0; r < sh.rowCount; r++) { const tds = []; for (let i = 0; i < C.NCOLS; i++) { const cl = sh.cells[`${r},${i}`]; const f = cl?.uev?.formulaValue; const v = f ? 'ƒ' : cl?.uev ? (cl.uev.stringValue ?? cl.uev.numberValue) : ''; const link = cl?.fmt?.textFormat?.link?.uri; const dt = cl?.fmt?.numberFormat?.type === 'DATE' && typeof v === 'number' ? new Date(Date.UTC(1899, 11, 30) + v * 864e5).toISOString().slice(0, 10).split('-').reverse().map(Number).join('/') : null; tds.push(`<td${link ? ' style="color:#1155cc;text-decoration:underline"' : ''} title="${esc(f || link || '')}">${esc(dt ?? v)}</td>`); } rows.push(`<tr id="row${r + 1}"><th>${r + 1}</th>${tds.join('')}</tr>`); }
    res.set('Content-Type', 'text/html; charset=utf-8').send(`<!doctype html><meta charset="utf-8"><title>Poshmark US T12 (giả lập)</title><style>body{font:12px Arial;margin:8px}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:2px 5px;white-space:nowrap;max-width:180px;overflow:hidden}tr:first-child td{background:#eee;font-weight:bold}</style><p><b>Bảng giả lập Demo — Poshmark US T12</b> (không phải Google Sheets thật). ƒ = ô công thức.</p><table><tr><th></th>${C.LETTERS.map(L => `<th>${L}</th>`).join('')}</tr>${rows.join('')}</table>`);
  }));
}

let busy = false; let tickFn = null;
const kick = () => { if (tickFn) setTimeout(tickFn, 50); };
export function startT12Worker(ctx) {
  tickFn = async () => {
    if (busy) return; busy = true;
    try { for (const x of await workerTick(t12Ctx(ctx()))) if (x.status !== 'skip') console.log('[order-t12]', `đơn #${x.orderId}:`, x.status, x.row ? `dòng ${x.row}` : '', x.message || ''); }
    catch (e) { console.error('[order-t12]', e.message); }
    finally { busy = false; }
  };
  setInterval(tickFn, 4000).unref();
}
export { colIndex };
