// API của module Order 2027 (/api/o27/*)
import path from 'node:path';
import fs from 'node:fs';
import { modeDir } from '../config.js';
import { isConnected, accountEmail } from '../google.js';
import { sheetsFor, hasSheetsScope, FakeSheets, SPEC_HEADERS } from './sheets.js';
import { loadTemplate, saveTemplate, inspectTemplate } from './template.js';
import { o27Settings, saveO27Settings, listRows, updateRows, addItem, deleteItem, mergeHints, PROD_SPREADSHEET_ID, protectedLetters } from './model.js';
import * as M from './model.js';
import { queueBackfill, mockupTick, mockupStats, localImagePath } from '../mockup/service.js';
import { fillMockupCells, mockupFillDue, fillSyncedBlanks, blankFillDue } from './engine.js';
import { plan, syncOrders, requeue, locate, labelUpdatePreview, labelUpdateApply, stats, workerTick, readState, queueOrders } from './engine.js';
import { colLetter } from './a1.js';
import { getTeam } from '../mt/service.js';
import * as Y from '../mt/sync.js';

// ---------- Trang đơn theo Team ----------
// Không có ?team (hoặc Team NovaX) → Order 2027 như cũ (nơi ghi "2. DP-PM TEAM TÀI"), chỉ hiện đơn NovaX (+ đơn chưa phân Team).
// ?team=<id> Team khác → cùng giao diện, đơn của RIÊNG Team đó, nơi ghi = SAN PM của Team (Teams → nơi ghi). Không bao giờ ghi chéo.
const novaxTeam = db => db.prepare("SELECT * FROM teams WHERE code = 'NOVAX'").get() || null;
function teamOrderIds(db, team, isNovax) {
  return isNovax ? db.prepare('SELECT id FROM orders WHERE deleted_at IS NULL AND (team_id = ? OR team_id IS NULL)').all(team?.id ?? -1).map(r => r.id)
    : db.prepare('SELECT id FROM orders WHERE deleted_at IS NULL AND team_id = ?').all(team.id).map(r => r.id);
}
export function pageCtx(base, teamId) {
  const nv = novaxTeam(base.db);
  const team = teamId ? getTeam(base.db, Number(teamId)) : nv;
  if (teamId && !team) throw Object.assign(new Error('Không tìm thấy Team'), { status: 404 });
  if (!team || team.id === nv?.id) { const c = o27Ctx(base); return { ...c, team: nv, legacy: true, orderIds: teamOrderIds(base.db, nv, true) }; }
  const own = Y.teamCtx(base, team);
  if (own) return { ...own, team, legacy: false, ready: true, orderIds: teamOrderIds(base.db, team) };
  // Chưa Test Connection: vẫn xem/nhập dữ liệu cục bộ theo mẫu 39 cột; cột C chỉ nhận giá trị Team của chính Team. Không ghi Sheets.
  const dest = Y.teamDest(base.db, team);
  const t0 = loadTemplate(base.mode); const tv = team.sheet_team_value || team.name;
  const tpl = { ...t0, source: 'team-unchecked', spreadsheet: dest ? { id: dest.spreadsheet_id, title: null } : null, columns: (t0.columns || []).map((c, i) => (i === 2 ? { ...c, validation: c.validation ? { ...c.validation, values: [tv] } : c.validation } : c)) };
  return { ...base, team, legacy: false, ready: false, dest, tpl, sheets: dest ? Y.sheetsForTeam(base.mode, base.db, team) : null, orderIds: teamOrderIds(base.db, team) };
}
const needReady = c => { if (!c.legacy && !(c.ready && c.team.dest_active)) throw Object.assign(new Error(`Team ${c.team.name}: chưa xác nhận nơi ghi — Test Connection rồi Xác nhận nơi ghi (trang Teams)`), { status: 400 }); };


export function o27Ctx(base) {
  const { mode, db } = base; const cfg = o27Settings(db, mode);
  return { ...base, tpl: loadTemplate(mode), sheets: sheetsFor(mode, db, cfg.spreadsheet_id, path.join(modeDir(mode), 'fake_san_pm.json')) };
}

export function mountO27(app, ctx, wrap) {
  const C = req => pageCtx(ctx(), req?.query?.team);

  app.get('/api/o27/state', wrap(async (req, res) => {
    const c = C(req); const cfg = o27Settings(c.db, c.mode, c.dest); const t = c.tpl; const sc = c.sheets?.cid || null;
    let email = null; const google = { connected: c.mode === 'live' ? isConnected(c.db, sc) : true, sheetsScope: c.mode === 'live' ? hasSheetsScope(c.db, sc) : true, demo: c.mode !== 'live' };
    if (c.mode === 'live' && google.connected) { try { email = await accountEmail(c.db, sc); } catch { /* không bắt buộc */ } }
    const rows = listRows(c.db, c.mode, t, { orderIds: c.orderIds, dest: c.dest });
    const team = c.team ? { id: c.team.id, code: c.team.code, name: c.team.name, legacy: !!c.legacy, ready: !!c.ready || !!c.legacy, dest_active: !!c.team.dest_active || !!c.legacy, auto_sync: !!c.team.auto_sync, mapping_note: c.team.mapping_note, mapping_confirmed_at: c.team.mapping_confirmed_at, sheet_team_value: c.team.sheet_team_value, check: c.team.sheet_check ? JSON.parse(c.team.sheet_check) : null } : null;
    res.json({ team, cfg: { ...cfg, save: undefined }, google: { ...google, email }, stats: { ...stats(c.db, c.mode, c.dest), mockups: mockupStats(c.db), missing: new Set(rows.filter(r => r.missing.length).map(r => r.order_id)).size, orders: new Set(rows.map(r => r.order_id)).size },
      template: { version: t.version, source: t.source, inspected_at: t.inspected_at, spreadsheet: t.spreadsheet, sheet: t.sheet, columns: t.columns, headerHeight: t.headerHeight, rowHeight: t.rowHeight,
        conditionalFormats: t.conditionalFormats, protectedRanges: t.protectedRanges?.length || 0, protectedCols: [...protectedLetters(t)], merges: t.merges?.length || 0, findings: t.findings, automation: t.automation, rulesCount: t.rules?.length || 0 },
      sheetUrl: c.sheets ? c.sheets.url(cfg.gid) : null });
  }));
  app.get('/api/o27/rows', wrap((req, res) => { const c = C(req); const rows = listRows(c.db, c.mode, c.tpl, { orderIds: c.orderIds, dest: c.dest }); res.json({ rows, merge: mergeHints(rows) }); }));
  app.post('/api/o27/rows/bulk', wrap((req, res) => {
    const c = C(req); const updates = Array.isArray(req.body.updates) ? req.body.updates : [];
    if (updates.length > 5000) throw new Error('Quá nhiều thay đổi trong một lần');
    const own = new Set(c.orderIds); const mine = updates.filter(u => own.has(Number(c.db.prepare('SELECT order_id FROM o27_items WHERE id = ?').get(Number(u.id))?.order_id)));
    if (mine.length !== updates.length) throw new Error('Có dòng không thuộc Team của trang này');
    const touched = updateRows(c.db, c.mode, updates, c.tpl);
    res.json(listRows(c.db, c.mode, c.tpl, { orderIds: touched, dest: c.dest }));
  }));
  app.post('/api/o27/items', wrap((req, res) => { const c = C(req); if (!c.orderIds.includes(Number(req.body.orderId))) throw new Error('Đơn không thuộc Team của trang này'); const id = addItem(c.db, Number(req.body.orderId)); res.json({ id, rows: listRows(c.db, c.mode, c.tpl, { orderIds: [Number(req.body.orderId)], dest: c.dest }) }); }));
  app.post('/api/o27/items/:id/delete', wrap((req, res) => { const c = C(req); deleteItem(c.db, Number(req.params.id)); res.json({ ok: true }); }));

  // Đọc mẫu (CHỈ ĐỌC) — không đổi đơn, không ghi Google Sheets
  app.post('/api/o27/template/refresh', wrap(async (req, res) => {
    if (req.query.team && !C(req).legacy) { const r = await Y.testConnection(ctx(), Number(req.query.team)); return res.json({ ok: r.ok, version: r.title || '', findings: r.steps.filter(x => !x.ok).map(x => `${x.name}: ${x.detail}`) }); }
    const c = C(req); const cfg = o27Settings(c.db, c.mode);
    const t = await inspectTemplate(c.sheets, { gid: cfg.gid, title: cfg.sheet_name });
    if (c.sheets instanceof FakeSheets) t.source = 'demo-sheet';
    saveTemplate(c.mode, t);
    if (cfg.paused && /Cấu trúc SAN PM/.test(cfg.paused)) saveO27Settings(c.db, c.mode, { paused: null });
    res.json({ ok: true, version: t.version, findings: t.findings });
  }));
  app.post('/api/o27/test', wrap(async (req, res) => {
    if (req.query.team && !C(req).legacy) { const r = await Y.testConnection(ctx(), Number(req.query.team)); return res.json({ mode: ctx().mode, ok: r.ok, steps: r.steps }); }
    const c = C(req); const cfg = o27Settings(c.db, c.mode);
    const out = { mode: c.mode, spreadsheetId: cfg.spreadsheet_id, steps: [] };
    const step = (name, ok, detail) => out.steps.push({ name, ok, detail });
    if (c.mode === 'live') {
      step('Đã kết nối Google', isConnected(c.db), isConnected(c.db) ? await accountEmail(c.db).catch(() => '') : 'Vào Settings → Kết nối Google');
      step('Quyền Google Sheets', hasSheetsScope(c.db), hasSheetsScope(c.db) ? 'spreadsheets' : 'Cần kết nối lại Google để cấp quyền Google Sheets');
      if (!isConnected(c.db) || !hasSheetsScope(c.db)) return res.json({ ...out, ok: false });
    } else step('Chế độ Demo', true, 'Dùng bảng giả lập — không bao giờ ghi bảng thật');
    try {
      const meta = await c.sheets.meta();
      step('Mở được bảng tính', true, meta.properties.title);
      out.sheets = meta.sheets.map(s => ({ title: s.properties.title, gid: s.properties.sheetId }));
      const st = await readState(c.sheets, cfg, c.tpl);
      step(`Worksheet "${cfg.sheet_name}" (GID ${cfg.gid})`, true, `${st.rowCount} dòng lưới, dòng đơn cuối: ${st.lastRow}`);
      step('Tiêu đề khớp mẫu', c.tpl.source === 'spec' ? null : !st.mismatch.length, c.tpl.source === 'spec' ? 'Chưa đọc mẫu' : st.mismatch.length ? st.mismatch.slice(0, 3).join('; ') : `${c.tpl.columns.length} cột A:${colLetter(c.tpl.columns.length - 1)} khớp`);
      step('Quyền ghi', null, 'Kiểm tra kết nối chỉ đọc — quyền ghi được xác nhận ở lần ghi đầu tiên');
      out.ok = true;
    } catch (e) { step('Mở được bảng tính', false, e.message); out.ok = false; }
    res.json(out);
  }));
  app.get('/api/o27/rules', wrap((req, res) => { const c = C(req); res.json({ rules: c.tpl.rules || [], source: c.tpl.source, inspected_at: c.tpl.inspected_at }); }));
  app.post('/api/o27/preview', wrap(async (req, res) => {
    const c = C(req); const ids = (req.body.orderIds || []).map(Number).filter(id => c.orderIds.includes(id)).slice(0, 200);
    if (!ids.length) throw new Error('Chọn ít nhất một đơn (của Team này) để xem trước');
    if (!c.legacy && !c.ready) throw new Error(`Team ${c.team.name}: chưa Test Connection Google Sheets — chưa xem trước được`);
    res.json(await plan(c, ids, { forWrite: false }));
  }));
  app.post('/api/o27/confirm', wrap((req, res) => {
    { const c0 = C(req); if (!c0.legacy) { const t = Y.confirmDestination(c0.db, c0.team.id, c0.mode); return res.json(o27Settings(c0.db, c0.mode, Y.teamDest(c0.db, t))); } }
    const c = C(req); const cfg = o27Settings(c.db, c.mode);
    if (c.tpl.source === 'spec') throw new Error('Cần bấm "Đọc mẫu SAN PM" (Cấu hình Order 2027) trước khi xác nhận nơi ghi');
    if (req.body.spreadsheetId !== cfg.spreadsheet_id || Number(req.body.gid) !== Number(cfg.gid)) throw new Error('Nơi ghi đã thay đổi — xem trước lại');
    res.json(saveO27Settings(c.db, c.mode, { confirmed_at: new Date().toISOString(), confirmed_dest: `${cfg.spreadsheet_id}:${cfg.gid}` }));
  }));
  app.post('/api/o27/settings', wrap((req, res) => {
    { const c0 = C(req); if (!c0.legacy) {
      const b = req.body; const tid = c0.team.id;
      if ('auto_sync' in b) Y.setAutoSync(c0.db, tid, !!b.auto_sync);
      else if (b.unpause) c0.db.prepare('UPDATE teams SET paused = NULL, updated_at = ? WHERE id = ?').run(new Date().toISOString(), tid);
      else throw new Error('Nơi ghi / cấu hình của Team đổi ở trang Teams → Sửa Team');
      return res.json(o27Settings(c0.db, c0.mode, Y.teamDest(c0.db, getTeam(c0.db, tid))));
    } }
    const c = C(req); const cfg = o27Settings(c.db, c.mode); const b = req.body; const patch = {};
    if (b.spreadsheet !== undefined) {
      const id = (String(b.spreadsheet).match(/\/d\/([-\w]{25,})/) || [])[1] || String(b.spreadsheet).trim();
      if (!/^[-\w]{20,}$/.test(id)) throw new Error('Spreadsheet URL/ID không hợp lệ');
      if (c.mode !== 'live' && id !== cfg.spreadsheet_id) throw new Error('Chế độ Demo chỉ dùng bảng giả lập');
      patch.spreadsheet_id = id;
    }
    if (b.sheet_name !== undefined) patch.sheet_name = String(b.sheet_name);
    if (b.gid !== undefined) { if (!/^\d+$/.test(String(b.gid))) throw new Error('GID không hợp lệ'); patch.gid = Number(b.gid); }
    if ((patch.spreadsheet_id && patch.spreadsheet_id !== cfg.spreadsheet_id) || (patch.gid !== undefined && patch.gid !== cfg.gid) || (patch.sheet_name && patch.sheet_name !== cfg.sheet_name)) Object.assign(patch, { confirmed_at: null, confirmed_dest: null, auto_sync: false }); // đổi nơi ghi → phải xác nhận lại
    if ('auto_sync' in b) {
      if (b.auto_sync && !(cfg.confirmed_at && cfg.confirmed_dest === `${cfg.spreadsheet_id}:${cfg.gid}`) && !patch.confirmed_at) throw new Error('Hãy "Xem trước dữ liệu" và "Xác nhận nơi ghi" trước khi bật tự động');
      patch.auto_sync = !!b.auto_sync;
      if (b.auto_sync && !cfg.activation_at) patch.activation_at = new Date().toISOString();
    }
    if ('new_only' in b) patch.new_only = !!b.new_only;
    if ('date_fallback' in b) patch.date_fallback = !!b.date_fallback;
    if ('f_source' in b) patch.f_source = b.f_source === 'order_id' ? 'order_id' : 'tracking';
    if ('default_qty' in b) { const q = b.default_qty === '' || b.default_qty === null ? null : Number(b.default_qty); if (q !== null && !(Number.isInteger(q) && q > 0)) throw new Error('Số lượng mặc định phải là số nguyên dương'); patch.default_qty = q; }
    if ('activation_at' in b && b.activation_at) { const d = new Date(b.activation_at); if (isNaN(d)) throw new Error('Thời điểm kích hoạt không hợp lệ'); patch.activation_at = d.toISOString(); }
    if (b.unpause) patch.paused = null;
    res.json(saveO27Settings(c.db, c.mode, patch));
  }));
  // Đưa vào hàng chờ rồi trả lời ngay; bộ chạy nền ghi lần lượt (tôn trọng hạn mức Google), giao diện theo dõi tiến độ
  app.post('/api/o27/sync', wrap(async (req, res) => { const c = C(req); const ids = (req.body.orderIds || []).map(Number).filter(id => c.orderIds.includes(id)); if (!ids.length) throw new Error('Chọn đơn cần đồng bộ (của Team này)'); needReady(c); const queued = c.legacy ? queueOrders(c, ids) : Y.queueTeamOrders(ctx(), c.team.id, ids); kick(); res.json({ queued, orderIds: ids }); }));
  app.post('/api/o27/retry-failed', wrap(async (req, res) => {
    const c = C(req); needReady(c); if (!c.legacy) { const n = Y.retryTeam(ctx(), c.team.id); return res.json({ queued: n, orderIds: [] }); }
    const cfg = o27Settings(c.db, c.mode);
    const ids = c.db.prepare("SELECT DISTINCT local_order_id id FROM o27_sync WHERE destination_spreadsheet_id = ? AND destination_worksheet_gid = ? AND synchronization_status IN ('error','review')").all(cfg.spreadsheet_id, cfg.gid).map(r => r.id);
    if (!ids.length) return res.json({ queued: 0, orderIds: [] });
    requeue(c, ids); kick(); res.json({ queued: ids.length, orderIds: ids });
  }));
  app.get('/api/o27/orders/:id/locate', wrap(async (req, res) => res.json(await locate(C(req), Number(req.params.id)))));
  app.get('/api/o27/orders/:id/label-update', wrap(async (req, res) => res.json(await labelUpdatePreview(C(req), Number(req.params.id)))));
  app.post('/api/o27/orders/:id/label-update', wrap(async (req, res) => { if (req.body.confirm !== true) throw new Error('Cần xác nhận'); const c = C(req); needReady(c); res.json(await labelUpdateApply(c, Number(req.params.id))); }));

  // Mockup MT: ảnh thumbnail (bản sao cục bộ) + "Bổ sung Mockup MT" cho đơn đã chọn
  app.get('/api/o27/mockups/:id/image', wrap((req, res) => {
    const c = C(req); const m = c.db.prepare('SELECT local_path, mime FROM mockups WHERE id = ?').get(Number(req.params.id));
    const p = m && localImagePath(c.mode, m.local_path);
    if (!p || !fs.existsSync(p)) return res.status(404).json({ error: 'Không có ảnh' });
    res.set('Cache-Control', 'private, max-age=86400'); res.type(m.mime || 'image/jpeg'); res.sendFile(p);
  }));
  app.post('/api/o27/mockups/backfill', wrap((req, res) => {
    const c = C(req); const ids = (req.body.orderIds || []).map(Number).filter(Boolean);
    if (!ids.length) throw new Error('Chọn đơn cần bổ sung Mockup MT');
    const r = queueBackfill(c.db, ids); kick(); res.json(r);
  }));

  // Demo: xem bảng giả lập (thay cho "Mở Google Sheets")
  app.get('/api/o27/fake-sheet', wrap((req, res) => {
    const { mode } = ctx(); if (mode === 'live') return res.redirect(`https://docs.google.com/spreadsheets/d/${PROD_SPREADSHEET_ID}/edit#gid=0`);
    const fk = FakeSheets.load(path.join(modeDir(mode), 'fake_san_pm.json'), () => { throw new Error('Chưa có bảng giả lập'); });
    const sh = fk.sheet(0); const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
    let last = 1; for (const k of Object.keys(sh.cells)) { const [r, cc] = k.split(',').map(Number); if (sh.cells[k].uev && cc !== 14 && cc !== 15) last = Math.max(last, r + 1); }
    const rows = []; for (let r = 0; r < Math.min(sh.rowCount, last + 3); r++) { const tds = []; for (let cc = 0; cc < SPEC_HEADERS.length; cc++) { const v = fk.display(sh, r, cc); tds.push(`<td>${esc(typeof v === 'number' && cc === 1 && r ? new Date(Date.UTC(1899, 11, 30) + v * 864e5).toISOString().slice(0, 10).split('-').reverse().join('/') : v)}</td>`); } rows.push(`<tr><th>${r + 1}</th>${tds.join('')}</tr>`); }
    res.set('Content-Type', 'text/html; charset=utf-8').send(`<!doctype html><meta charset="utf-8"><title>SAN PM (giả lập)</title><style>body{font:12px Arial;margin:8px}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:2px 5px;white-space:nowrap}tr:first-child td{background:#cc4033;color:#fff;font-weight:bold}</style>
      <p><b>Bảng giả lập Demo — SAN PM</b> (không phải Google Sheets thật).</p><table><tr><th></th>${Array.from({ length: SPEC_HEADERS.length }, (_, i) => `<th>${colLetter(i)}</th>`).join('')}</tr>${rows.join('')}</table>`);
  }));
}

// Worker nền: đưa đơn mới vào hàng đợi + xử lý hàng đợi (mỗi 3 giây, một lượt tại một thời điểm)
let busy = false;
let tickFn = null; let lastSizeScan = 0;
const kick = () => { if (tickFn) setTimeout(tickFn, 50); };
export function startO27Worker(ctx) {
  tickFn = async () => {
    if (busy) return; busy = true;
    try { const r = await workerTick(o27Ctx(ctx())); for (const x of r) if (x.status !== 'blocked') console.log('[order-2027]', `đơn #${x.orderId}:`, x.status, '—', x.message); }
    catch (e) { console.error('[order-2027]', e.message); }
    // Mockup MT: tải ảnh từ email → Drive; rồi ghi ô AB còn trống của dòng đã đồng bộ
    try {
      const c = o27Ctx(ctx());
      for (const x of await mockupTick(c)) console.log('[mockup]', `đơn #${x.orderId}:`, x.status, x.error || '');
      const due = mockupFillDue(c.db, c.mode);
      if (due.length) for (const x of await fillMockupCells(c, due)) if (x.status) console.log('[mockup]', 'AB:', x.status, x.row ? `dòng ${x.row}` : '');
      // Ô còn trống của dòng đã đồng bộ (Size J từ email) → chỉ ghi nếu ô trên SAN PM vẫn trống
      if (Date.now() - lastSizeScan > 60000) { lastSizeScan = Date.now(); M.ensureItems(c.db, c.db.prepare('SELECT id FROM orders WHERE deleted_at IS NULL').all().map(r => r.id), c.tpl); } // Size trống ← email
      const blanks = blankFillDue(c.db, c.mode);
      if (blanks.length) for (const x of await fillSyncedBlanks(c, blanks)) if (x.letter) console.log('[order-2027]', `bổ sung ${x.letter}${x.row} = ${x.value}`, x.ok ? 'OK' : 'cần kiểm tra');
    } catch (e) { console.error('[mockup]', e.message); }
    finally { busy = false; }
  };
  setInterval(tickFn, 3000).unref();
}
export { fs };
