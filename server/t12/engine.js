// Bộ máy đồng bộ MỘT CHIỀU: trang Order → Google Sheets "Poshmark US T12".
// Độc lập hoàn toàn với Order 2027 (bảng sheet_sync riêng, cấu hình riêng, khoá ghi riêng); chỉ dùng chung
// client Google Sheets + bộ giới hạn quota. Mọi lệnh ghi đi qua guardT12Requests() (bảo vệ D,H,N,Y,AD,AE).
import fs from 'node:fs';
import path from 'node:path';
import { getSetting, setSetting } from '../db.js';
import { isConnected } from '../google.js';
import { modeDir } from '../config.js';
import { LiveSheets, FakeSheets, hasSheetsScope, isUncertain } from '../o27/sheets.js';
import { quote, colIndex, colLetter, isoToSerial } from '../o27/a1.js';
import { driveId } from '../logic.js';
import * as C from './core.js';
import { fakeT12 } from './fake.js';
import { sanPmMockups } from './sanpm.js';
import { legacyClause, legacyBlock } from '../legacyRoute.js';

const now = () => new Date().toISOString();
const KEY = 't12_settings';
const MAX_RETRIES = 8;
const DONE = ['synced', 'writing', 'verify'];
export const STATUS_LABEL = { none: 'Chưa đồng bộ', pending: 'Đang chờ', writing: 'Đang đồng bộ', verify: 'Đang đồng bộ', synced: 'Đã đồng bộ', error: 'Lỗi đồng bộ', duplicate: 'Trùng đơn', review: 'Cần kiểm tra', label_updated: 'Label cập nhật' };

// ---------- Cấu hình (riêng module Order) ----------
export function t12Settings(db, mode) {
  const live = mode === 'live';
  const d = { spreadsheet_id: live ? C.T12_SPREADSHEET_ID : C.DEMO_T12_ID, sheet_name: C.T12_SHEET_NAME, gid: C.T12_GID, auto_sync: false, new_only: true, activated_at: null,
    paused: null, last_success_at: null, last_error: null, last_check: null };
  const cfg = { ...d, ...(getSetting(db, KEY, {}) || {}) };
  if (!live) cfg.spreadsheet_id = C.DEMO_T12_ID; // Demo không bao giờ trỏ tới bảng thật
  cfg.new_only = true; cfg.gid = Number(cfg.gid);
  return cfg;
}
export function saveT12Settings(db, mode, patch) {
  const cur = t12Settings(db, mode); const next = { ...cur, ...patch };
  if (patch.auto_sync === true && !cur.activated_at) next.activated_at = now(); // mốc kích hoạt: chỉ đặt MỘT lần, không reset khi restart/tắt
  if (C.FORBIDDEN_SHEETS.some(n => n.trim().toLowerCase() === String(next.sheet_name).trim().toLowerCase())) throw new Error(`Không được đồng bộ vào worksheet "${next.sheet_name}"`);
  setSetting(db, KEY, next); return t12Settings(db, mode);
}
export function sheetsFor(mode, db, cfg) {
  if (mode !== 'live') return FakeSheets.load(path.join(modeDir(mode), 'fake_t12.json'), () => fakeT12());
  return new LiveSheets(db, cfg.spreadsheet_id);
}
export function t12Ctx(base) { const cfg = t12Settings(base.db, base.mode); return { ...base, sheets: base.sheets || sheetsFor(base.mode, base.db, cfg) }; }

function log(db, orderId, action, ok, message, rows) {
  db.prepare('INSERT INTO sheet_sync_log(module_name, at, local_order_id, action, ok, message, rows) VALUES (?,?,?,?,?,?,?)').run(C.MODULE, now(), orderId ?? null, action, ok ? 1 : 0, String(message || '').slice(0, 1000), rows ? JSON.stringify(rows) : null);
}
const rec = (db, cfg, orderId) => db.prepare('SELECT * FROM sheet_sync WHERE module_name = ? AND local_order_id = ? AND destination_spreadsheet_id = ? AND destination_worksheet_gid = ?').get(C.MODULE, orderId, cfg.spreadsheet_id, cfg.gid);
function identity(db, orderId) {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) || {};
  const lv = db.prepare('SELECT lv.drive_file_id, lv.pdf_hash, il.gmail_message_id, il.attachment_id FROM label_versions lv LEFT JOIN inbound_labels il ON il.id = lv.inbound_id WHERE lv.order_id = ? AND lv.active = 1 ORDER BY lv.version DESC LIMIT 1').get(orderId) || {};
  return { gmail_message_id: lv.gmail_message_id || null, attachment_id: lv.attachment_id || null, label_hash: lv.pdf_hash || null, drive_file_id: driveId(o.label_url) || lv.drive_file_id || null,
    marketplace_order_id: o.marketplace_order_id || null, tracking: C.normTracking(o.tracking) || null, acc_name: o.acc_name || null, buyer_id: o.buyer_id || null };
}
function upsert(db, cfg, orderId, fields) {
  const cur = rec(db, cfg, orderId);
  if (!cur) db.prepare(`INSERT INTO sheet_sync(module_name, local_order_id, destination_spreadsheet_id, destination_worksheet_gid, status, origin, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)`)
    .run(C.MODULE, orderId, cfg.spreadsheet_id, cfg.gid, fields.status || 'pending', fields.origin || 'manual', now(), now());
  const f = { ...identity(db, orderId), ...fields, updated_at: now() };
  const keys = Object.keys(f);
  db.prepare(`UPDATE sheet_sync SET ${keys.map(k => `${k} = @${k}`).join(', ')} WHERE module_name = '${C.MODULE}' AND local_order_id = @oid AND destination_spreadsheet_id = @sid AND destination_worksheet_gid = @gid`)
    .run({ ...f, oid: orderId, sid: cfg.spreadsheet_id, gid: cfg.gid });
}

// ---------- Đọc trạng thái bảng (chỉ đọc; ~3 lần đọc: metadata, A:AH, liên kết cột Q) ----------
const META_FIELDS = 'spreadsheetId,properties(title),sheets(properties(sheetId,title,gridProperties(rowCount,columnCount,frozenRowCount,frozenColumnCount)),protectedRanges(range,warningOnly,requestingUserCanEdit,description),merges)';
async function metaOf(sheets) { return sheets instanceof FakeSheets || !sheets.call ? sheets.meta() : sheets.call(`?fields=${encodeURIComponent(META_FIELDS)}`); }
const schemaErr = m => Object.assign(new Error(m), { block: 'schema' });
let cache = null;
export async function readState(ctx, cfg, { fresh = false } = {}) {
  const key = `${cfg.spreadsheet_id}:${cfg.gid}`;
  if (!fresh && cache && cache.key === key && Date.now() - cache.at < 15000 && (cache.sheets === ctx.sheets || !(ctx.sheets instanceof FakeSheets))) return cache.state;
  const { sheets } = ctx;
  const meta = await metaOf(sheets);
  if (meta.spreadsheetId && meta.spreadsheetId !== cfg.spreadsheet_id) throw schemaErr(`Spreadsheet ID không khớp (${meta.spreadsheetId})`);
  const sh = meta.sheets.find(s => s.properties.sheetId === Number(cfg.gid));
  if (!sh) throw schemaErr(`Không tìm thấy worksheet GID ${cfg.gid} trong bảng tính`);
  if (sh.properties.title !== cfg.sheet_name) throw schemaErr(`Worksheet GID ${cfg.gid} đang tên "${sh.properties.title}", không phải "${cfg.sheet_name}" — dừng ghi`);
  if (C.FORBIDDEN_SHEETS.some(n => n.toLowerCase() === sh.properties.title.trim().toLowerCase())) throw schemaErr(`Không được ghi vào worksheet "${sh.properties.title}"`);
  const rowCount = sh.properties.gridProperties?.rowCount || 0;
  const T = quote(sh.properties.title);
  const v = await sheets.values([`${T}!A1:AH${rowCount}`], { major: 'ROWS', render: 'FORMULA' });
  const rows = (v.valueRanges[0].values || []).map(r => r.map(x => (x === null || x === undefined ? '' : String(x))));
  const g = await sheets.gridData([`${T}!Q2:Q${rowCount}`], 'sheets(data(rowData(values(hyperlink,userEnteredValue,userEnteredFormat(textFormat(link)),textFormatRuns(format(link))))))');
  const qLinks = new Map(); (g.sheets[0].data[0].rowData || []).forEach((rw, i) => { const l = C.cellLink(rw.values?.[0]); if (l) qLinks.set(i + 2, l); });
  const merges = (sh.merges || []).filter(m => m.sheetId === undefined || m.sheetId === sh.properties.sheetId);
  const analysis = C.analyzeSheet(rows, { qLinks, merges, rowCount });
  const state = { sheetId: sh.properties.sheetId, title: sh.properties.title, spreadsheetTitle: meta.properties?.title || '', rowCount, frozen: [sh.properties.gridProperties?.frozenRowCount || 0, sh.properties.gridProperties?.frozenColumnCount || 0],
    rows, qLinks, analysis, headerMismatch: C.checkHeaders(rows[0]), protectedRanges: sh.protectedRanges || [], merges };
  cache = { key, at: Date.now(), state, sheets };
  return state;
}
export const invalidate = () => { cache = null; };
// Cột trong vùng bảo vệ mà tài khoản đang kết nối KHÔNG sửa được (Google trả requestingUserCanEdit)
export function lockedLetters(state, row) {
  const out = new Set();
  for (const pr of state.protectedRanges) {
    if (pr.warningOnly || pr.requestingUserCanEdit) continue;
    const r = pr.range || {};
    if (row - 1 < (r.startRowIndex ?? 0) || row - 1 >= (r.endRowIndex ?? 1e9)) continue;
    for (let c = r.startColumnIndex ?? 0; c < Math.min(r.endColumnIndex ?? C.NCOLS, C.NCOLS); c++) out.add(colLetter(c));
  }
  return out;
}

function blockers(ctx, cfg) {
  const b = [];
  if (ctx.mode === 'live' && !(ctx.sheets instanceof FakeSheets)) {
    if (!isConnected(ctx.db)) b.push('Chưa kết nối Google');
    else if (!hasSheetsScope(ctx.db)) b.push('Tài khoản Google chưa cấp quyền Google Sheets — vào Settings → Kết nối lại Google');
  }
  if (ctx.mode !== 'live' && cfg.spreadsheet_id !== C.DEMO_T12_ID) b.push('Demo chỉ được dùng bảng giả lập');
  if (cfg.paused) b.push('Đồng bộ đang tạm dừng: ' + cfg.paused);
  return b;
}

const orderRow = (db, id) => db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
// Mockup MT đã upload Drive (ảnh sản phẩm đầu tiên) — nguồn dự phòng khi orders.mockup_mt còn trống. Không tải/upload lại gì.
export const mockupOf = (db, id) => db.prepare("SELECT mockup_front_drive_url u FROM mockups WHERE order_id = ? AND mockup_front_upload_status = 'uploaded' AND mockup_front_drive_url IS NOT NULL ORDER BY position, id LIMIT 1").get(id)?.u || '';
const labelIds = (db, o) => [...new Set([driveId(o.label_url), ...db.prepare('SELECT drive_file_id FROM label_versions WHERE order_id = ?').all(o.id).map(r => r.drive_file_id)].filter(Boolean))];

// ---------- Lập kế hoạch (Xem trước + trước mỗi lần ghi) ----------
export async function plan(ctx, orderIds, { forWrite = false } = {}) {
  const { db, mode, sheets } = ctx; const cfg = t12Settings(db, mode);
  const gb = blockers(ctx, cfg); let schema = false;
  let state = null, stateErr = null;
  if (!gb.length) { try { state = await readState(ctx, cfg, { fresh: forWrite }); } catch (e) { stateErr = e; } }
  if (forWrite && stateErr && !stateErr.block) throw stateErr; // lỗi tạm thời (429/mạng) → hàng chờ
  if (stateErr) { gb.push(stateErr.block ? stateErr.message : `Không đọc được Google Sheets: ${stateErr.message}`); schema = !!stateErr.block; }
  if (state?.headerMismatch.length) { gb.push('Tiêu đề Poshmark US T12 đã thay đổi — dừng ghi: ' + state.headerMismatch.slice(0, 3).join('; ')); schema = true; }
  const A = state?.analysis;
  // Dòng đang chờ xác minh (có thể đã ghi) → không cấp lại cho đơn khác
  const reserved = new Set(db.prepare(`SELECT destination_row_number r FROM sheet_sync WHERE module_name = ? AND status IN ('writing','verify') AND destination_spreadsheet_id = ?`).all(C.MODULE, cfg.spreadsheet_id).map(x => x.r));
  const cands = A ? A.candidates.filter(c => !reserved.has(c.row)) : [];
  const orders = orderIds.map(id => orderRow(db, id)).filter(Boolean)
    .sort((a, b) => String(a.sale_date || a.date || '9999').localeCompare(String(b.sale_date || b.date || '9999')) || a.stt - b.stt);
  const plans = []; const batchTrk = new Map();
  for (const o of orders) {
    const p = { orderId: o.id, stt: o.stt, acc: o.acc_name, buyer: o.buyer_id, tracking: o.tracking, blocking: [...gb], kind: gb.length ? 'error' : null, schema, warnings: [], missing: [], row: null, cells: [], dupRows: [] };
    plans.push(p);
    const lb = legacyBlock(db, o.id); if (lb) { p.blocking.push(lb); p.kind ||= 'review'; continue; }
    const r = rec(db, cfg, o.id);
    if (o.deleted_at) { p.blocking.push('Đơn đã bị xoá'); p.kind ||= 'error'; continue; }
    if (r && DONE.includes(r.status)) { p.skip = `Đã đồng bộ${r.destination_row_number ? ` (dòng ${r.destination_row_number})` : ''}`; continue; }
    if (gb.length) continue;
    const trk = C.normTracking(o.tracking); const ids = labelIds(db, o);
    if (!trk && !ids.length) { p.blocking.push('Không xác định được đơn an toàn: thiếu cả tracking và label (nguy cơ ghi trùng)'); p.kind ||= 'review'; }
    if (trk && A.byTracking.has(trk)) { p.dupRows = [...A.byTracking.get(trk)]; p.blocking.push(`Tracking ${trk} đã có trên Poshmark US T12 (dòng ${p.dupRows.join(', ')}) — trùng đơn`); p.kind ||= 'duplicate'; }
    else { const hit = ids.find(id => A.byLabel.has(id)); if (hit) { p.dupRows = [...A.byLabel.get(hit)]; p.blocking.push(`Label của đơn đã có ở cột Q (dòng ${p.dupRows.join(', ')}) — trùng đơn`); p.kind ||= 'duplicate'; } }
    if (!p.kind) for (const iso of [o.sale_date, o.date].filter(Boolean)) {
      const k = `${String(o.acc_name).trim().toLowerCase()}|${String(o.buyer_id).trim().toLowerCase()}|${isoToSerial(iso)}`;
      if (o.acc_name && o.buyer_id && A.byAccBuyer.has(k)) { p.dupRows = [...A.byAccBuyer.get(k)]; p.blocking.push(`Nghi trùng: dòng ${p.dupRows.join(', ')} đã có cùng Tên acc + ID Cus. + ngày (không có tracking/label để đối chiếu) — cần kiểm tra`); p.kind ||= 'review'; break; }
    }
    if (trk) { if (batchTrk.has(trk)) { p.blocking.push(`Trùng tracking với đơn STT ${batchTrk.get(trk)} trong cùng lần đồng bộ`); p.kind ||= 'review'; } else batchTrk.set(trk, o.stt); }
    if (p.blocking.length) continue;
    p.needRow = true;
  }
  // Gán dòng mẫu FDX + đọc lại các dòng đích (dropdown, ô có công thức/ghi chú/dữ liệu). Dòng không còn trống → bỏ, lấy dòng mẫu kế tiếp.
  const bad = new Set();
  for (let attempt = 0; attempt < 4; attempt++) {
    const taken = new Set(plans.filter(p => !p.needRow && p.row).map(p => p.row));
    const free = cands.filter(c => !bad.has(c.row) && !taken.has(c.row));
    const need = plans.filter(p => p.needRow);
    for (const p of need) {
      const cand = free.shift(); p.row = cand?.row ?? null; p.cand = cand; p.cells = []; p.conflict = false;
      if (!cand) { p.blocking.push('Không còn dòng mẫu FDX phù hợp trong Poshmark US T12.'); p.kind ||= 'error'; p.schema = true; p.needRow = false; }
    }
    const targets = need.filter(p => p.row);
    if (!state || !targets.length) break;
    const r1 = Math.min(...targets.map(p => p.row)), r2 = Math.max(...targets.map(p => p.row));
    const g = await sheets.gridData([`${quote(state.title)}!A${r1}:AH${r2}`], 'sheets(data(rowData(values(userEnteredValue,formattedValue,note,dataValidation,hyperlink))))');
    const got = new Map(); (g.sheets[0].data[0].rowData || []).forEach((rw, i) => got.set(r1 + i, rw.values || []));
    let retry = false;
    for (const p of targets) {
      const vals = got.get(p.row) || []; const o = orderRow(db, p.orderId);
      const cp = C.cellPlanT12(o, { mockup: mockupOf(db, o.id), dv: C.dropdownsOf(vals), locked: lockedLetters(state, p.row), period: p.cand.month, target: { B: vals[colIndex('B')]?.userEnteredValue?.numberValue ?? vals[colIndex('B')]?.formattedValue ?? '' } });
      const dirty = [];
      for (const c of cp.cells) {
        const cell = vals[colIndex(c.letter)] || {};
        c.existing = cell.userEnteredValue?.formulaValue || cell.formattedValue || '';
        if (cell.note && !C.PROTECTED.includes(c.letter)) dirty.push(`${c.letter} (ghi chú)`);
        if (c.category !== 'write') continue;
        if (cell.userEnteredValue?.formulaValue) { c.category = 'formula'; c.note = 'Ô đã có công thức — giữ nguyên, không ghi'; continue; }
        if (cell.userEnteredValue) dirty.push(c.letter);
      }
      if (dirty.length) { bad.add(p.row); p.warnings.push(`Dòng ${p.row} không còn trống (${dirty.join(', ')}) — bỏ qua, dùng dòng mẫu kế tiếp`); retry = true; continue; }
      if (p.cand.missingFormulas.length) p.warnings.push(`Dòng mẫu ${p.row} thiếu công thức ở cột ${p.cand.missingFormulas.join(', ')} — không tự chèn công thức`);
      if (cp.review.length) { p.blocking.push(...cp.review); p.kind ||= 'review'; }
      p.cells = cp.cells; p.missing = cp.missing; p.warnings.push(...cp.warnings); p.needRow = false;
      p.protBefore = Object.fromEntries(C.PROTECTED.map(L => [L, JSON.stringify(vals[colIndex(L)]?.userEnteredValue ?? null)]));
    }
    if (!retry) break;
    // Giữ thứ tự theo ngày bán: mọi đơn đứng sau đơn bị đổi dòng cũng được gán lại
    const first = plans.findIndex(p => p.needRow);
    plans.forEach((p, i) => { if (i > first && p.row && !p.needRow && !p.blocking.length) { p.needRow = true; p.cells = []; p.warnings = p.warnings.filter(w => !/^Dòng mẫu \d+ thiếu/.test(w)); } });
  }
  for (const p of plans.filter(p => p.needRow)) { p.blocking.push('Không xác định được dòng ghi an toàn (các dòng mẫu kế tiếp đều không trống) — thử lại sau'); p.kind ||= 'retarget'; p.row = null; }
  for (const p of plans) { p.blocking = [...new Set(p.blocking)]; p.warnings = [...new Set(p.warnings)]; }
  return { plans, state, cfg, destination: { spreadsheetId: cfg.spreadsheet_id, title: state?.spreadsheetTitle || '', sheet: cfg.sheet_name, gid: cfg.gid, lastData: A?.lastData ?? null,
    nextRow: cands.find(c => !bad.has(c.row))?.row ?? null, templatesLeft: cands.filter(c => !bad.has(c.row)).length, rowCount: state?.rowCount ?? null, locked: state ? [...lockedLetters(state, (A?.candidates[0]?.row) || 2)] : [] } };
}

// ---------- Ghi (luôn qua guard) ----------
export async function t12Write(sheets, sheetId, requests) { C.guardT12Requests(requests, { sheetId }); return sheets.batchUpdate(requests); }
const locks = new Map();
function serialize(key, fn) { const prev = locks.get(key) || Promise.resolve(); const p = prev.then(fn, fn); locks.set(key, p.catch(() => {})); return p; }
const backoff = n => new Date(Date.now() + Math.min(15 * 2 ** n + Math.random() * 10, 1800) * 1000).toISOString(); // lùi dần + jitter

function sameCell(planned, cell) {
  const a = planned.uev, b = cell?.userEnteredValue;
  if (!b) return false;
  if ('numberValue' in a) { if (!('numberValue' in b) || Math.abs(a.numberValue - b.numberValue) > 1e-9) return false; }
  else if (b.stringValue !== a.stringValue) return false;
  if (planned.link && C.cellLink(cell) !== planned.link) return false;
  if (planned.date && cell.userEnteredFormat?.numberFormat?.type !== 'DATE') return false;
  return true;
}
async function readRows(sheets, title, rows) {
  const r1 = Math.min(...rows), r2 = Math.max(...rows);
  const g = await sheets.gridData([`${quote(title)}!A${r1}:AH${r2}`], 'sheets(data(rowData(values(userEnteredValue,formattedValue,hyperlink,userEnteredFormat(numberFormat,textFormat(link)),textFormatRuns(format(link))))))');
  const out = new Map(); (g.sheets[0].data[0].rowData || []).forEach((rw, i) => out.set(r1 + i, rw.values || [])); return out;
}
// 'match' | 'empty' | 'mixed'
function compare(v, vals) {
  let m = 0, e = 0; const cells = Object.entries(v.cells || {});
  for (const [L, pc] of cells) { const cell = vals[colIndex(L)]; if (sameCell(pc, cell)) m++; else if (!cell?.userEnteredValue) e++; }
  return m === cells.length ? 'match' : e === cells.length ? 'empty' : 'mixed';
}
const protChanged = (v, vals) => C.PROTECTED.filter(L => v.protBefore && v.protBefore[L] !== undefined && v.protBefore[L] !== JSON.stringify(vals[colIndex(L)]?.userEnteredValue ?? null));

function classify(e) {
  const m = String(e.message || e);
  if (e.guard) return { status: 'error', msg: m };
  if (/invalid_grant|Làm mới token|Chưa kết nối Google|401/.test(m)) return { status: 'error', msg: 'Phiên Google hết hạn — kết nối lại Google trong Settings' };
  if (e.status === 403) return { status: 'error', msg: 'Tài khoản Google không có quyền ghi bảng tính này (403)' };
  if (e.status === 404) return { status: 'error', msg: 'Không tìm thấy bảng tính/worksheet (404)' };
  if (/protected/i.test(m)) return { status: 'review', msg: 'Ô nằm trong vùng được bảo vệ — không ghi được' };
  if (/validation|data validation/i.test(m)) return { status: 'review', msg: 'Giá trị không qua kiểm tra dữ liệu (dropdown) của Sheet: ' + m };
  return { status: 'error', msg: m };
}
function markTransient(db, cfg, orderId, e) {
  const r = rec(db, cfg, orderId); if (r && DONE.includes(r.status)) return; const n = (r?.retry_count || 0) + 1;
  const msg = e.status === 429 ? 'Google giới hạn tốc độ (429) — tự thử lại sau' : `Lỗi tạm thời: ${e.message} — tự thử lại sau`;
  upsert(db, cfg, orderId, n > MAX_RETRIES ? { status: 'error', retry_count: n, last_error: msg + ' (đã thử quá nhiều lần)' } : { status: 'pending', retry_count: n, next_attempt_at: backoff(n), last_error: msg });
}

export async function syncBatch(ctx, orderIds) {
  const { db, mode, sheets } = ctx; const cfg0 = t12Settings(db, mode);
  return serialize(`${cfg0.spreadsheet_id}:${cfg0.gid}`, async () => {
    const out = [];
    let pl;
    try { pl = await plan(ctx, orderIds, { forWrite: true }); }
    catch (e) { for (const id of orderIds) { markTransient(db, cfg0, id, e); out.push({ orderId: id, status: 'pending', message: e.message }); } return out; }
    const { cfg, state } = pl; const ok = [];
    for (const p of pl.plans) {
      if (p.skip) { out.push({ orderId: p.orderId, status: 'skip', message: p.skip }); continue; }
      if (p.blocking.length) {
        const msg = p.blocking.join(' · ');
        const st = p.kind === 'duplicate' ? 'duplicate' : p.kind === 'review' ? 'review' : p.kind === 'retarget' ? 'pending' : 'error';
        upsert(db, cfg, p.orderId, { status: st, last_error: msg, destination_row_number: st === 'duplicate' ? p.dupRows[0] ?? null : null, next_attempt_at: st === 'pending' ? new Date(Date.now() + 5000).toISOString() : null });
        log(db, p.orderId, 'plan', false, msg); out.push({ orderId: p.orderId, status: st, message: msg });
        if (p.schema) saveT12Settings(db, mode, { last_error: msg });
        continue;
      }
      ok.push(p);
    }
    if (!ok.length) return out;
    const reqs = ok.flatMap(p => C.buildRequests(state.sheetId, p.row, p.cells));
    const vOf = p => ({ row: p.row, cells: Object.fromEntries(p.cells.filter(c => c.category === 'write' && c.uev).map(c => [c.letter, { uev: c.uev, link: c.link, ...(c.date ? { date: true } : {}) }])), protBefore: p.protBefore,
      label: driveId(orderRow(db, p.orderId).label_url), tracking: C.normTracking(p.tracking), at: now(),
      ...(p.cells.some(c => c.letter === 'U' && c.mockupPending) ? { mockupPending: true } : {}) });
    for (const p of ok) upsert(db, cfg, p.orderId, { status: 'writing', destination_row_number: p.row, verification_data: JSON.stringify(vOf(p)), last_error: null });
    invalidate();
    try { await t12Write(sheets, state.sheetId, reqs); }
    catch (e) {
      const unsure = !e.guard && isUncertain(e) && e.status !== 429;
      for (const p of ok) {
        if (unsure) { upsert(db, cfg, p.orderId, { status: 'verify', last_error: 'Mất phản hồi khi ghi — sẽ kiểm tra lại Sheet trước khi thử lại' }); out.push({ orderId: p.orderId, status: 'verify', message: e.message }); }
        else if (e.status === 429) { markTransient(db, cfg, p.orderId, e); out.push({ orderId: p.orderId, status: 'pending', message: e.message }); }
        else { const c = classify(e); upsert(db, cfg, p.orderId, { status: c.status, last_error: c.msg }); out.push({ orderId: p.orderId, status: c.status, message: c.msg }); }
        log(db, p.orderId, 'write', false, e.message, [p.row]);
      }
      return out;
    }
    let back;
    try { back = await readRows(sheets, state.title, ok.map(p => p.row)); }
    catch (e) { for (const p of ok) { upsert(db, cfg, p.orderId, { status: 'verify', last_error: 'Đã gửi lệnh ghi, chưa đọc lại được để xác minh' }); out.push({ orderId: p.orderId, status: 'verify' }); } return out; }
    for (const p of ok) {
      const v = vOf(p); const vals = back.get(p.row) || []; const cmp = compare(v, vals); const pc = protChanged(v, vals);
      if (cmp === 'match' && !pc.length) {
        upsert(db, cfg, p.orderId, { status: 'synced', synced_at: now(), retry_count: 0, next_attempt_at: null, last_error: null });
        log(db, p.orderId, 'write', true, `Đã ghi dòng ${p.row}: ${Object.keys(v.cells).join(',')}`, [p.row]); out.push({ orderId: p.orderId, status: 'synced', row: p.row });
      } else {
        const msg = pc.length ? `Cột bảo vệ ${pc.join(',')} thay đổi sau khi ghi — cần kiểm tra` : 'Đọc lại không khớp dữ liệu đã ghi — cần kiểm tra';
        upsert(db, cfg, p.orderId, { status: 'review', last_error: msg }); log(db, p.orderId, 'verify', false, msg, [p.row]); out.push({ orderId: p.orderId, status: 'review', message: msg });
      }
    }
    if (out.some(x => x.status === 'synced')) saveT12Settings(db, mode, { last_success_at: now(), last_error: null });
    return out;
  });
}

// Đơn "Đang đồng bộ" bị gián đoạn (restart, mất mạng sau khi gửi) → đọc lại Sheet trước khi làm gì tiếp
export async function verifyPending(ctx) {
  const { db, mode, sheets } = ctx; const cfg = t12Settings(db, mode);
  const stale = new Date(Date.now() - 120000).toISOString();
  const list = db.prepare(`SELECT * FROM sheet_sync WHERE module_name = ? AND destination_spreadsheet_id = ? AND (status = 'verify' OR (status = 'writing' AND updated_at < ?))`).all(C.MODULE, cfg.spreadsheet_id, stale);
  if (!list.length) return [];
  return serialize(`${cfg.spreadsheet_id}:${cfg.gid}`, async () => {
    const out = []; const title = cfg.sheet_name;
    const vs = list.map(r => ({ r, v: JSON.parse(r.verification_data || '{}') })).filter(x => x.v.row);
    if (!vs.length) return out;
    const back = await readRows(sheets, title, vs.map(x => x.v.row));
    for (const { r, v } of vs) {
      const vals = back.get(v.row) || []; const cmp = compare(v, vals);
      if (cmp === 'match') { upsert(db, cfg, r.local_order_id, { status: 'synced', synced_at: now(), last_error: null, next_attempt_at: null }); log(db, r.local_order_id, 'verify', true, `Xác minh: dòng ${v.row} đã có dữ liệu`); out.push({ orderId: r.local_order_id, status: 'synced' }); }
      else if (cmp === 'empty') { upsert(db, cfg, r.local_order_id, { status: 'pending', next_attempt_at: now(), destination_row_number: null, last_error: 'Lần ghi trước chưa được áp dụng — ghi lại' }); out.push({ orderId: r.local_order_id, status: 'pending' }); }
      else { upsert(db, cfg, r.local_order_id, { status: 'review', last_error: `Dòng ${v.row} chỉ có một phần dữ liệu — cần kiểm tra, không tự ghi lại` }); out.push({ orderId: r.local_order_id, status: 'review' }); }
    }
    invalidate(); return out;
  });
}

// ---------- Hàng đợi ----------
export function enqueue(db, mode, orderIds, origin = 'manual') {
  const cfg = t12Settings(db, mode); const queued = [];
  for (const id of orderIds) {
    const o = orderRow(db, id); if (!o || o.deleted_at) continue;
    if (legacyBlock(db, id)) continue; // đơn Team khác: không đưa vào hàng chờ Poshmark US T12
    const r = rec(db, cfg, id);
    if (r && (DONE.includes(r.status) || r.status === 'label_updated')) continue;
    upsert(db, cfg, id, { status: 'pending', origin: r?.origin === 'auto' ? 'auto' : origin, next_attempt_at: now(), retry_count: 0, last_error: null });
    queued.push(id);
  }
  return queued;
}
export function retryFailed(db, mode) {
  const cfg = t12Settings(db, mode);
  const ids = db.prepare(`SELECT local_order_id id FROM sheet_sync WHERE module_name = ? AND destination_spreadsheet_id = ? AND status = 'error'`).all(C.MODULE, cfg.spreadsheet_id).map(r => r.id);
  return enqueue(db, mode, ids, 'manual');
}
// Đơn MỚI sau mốc kích hoạt (quét DB → không bỏ sót khi máy ngủ/mất mạng). Không bao giờ lấy đơn lịch sử.
export function autoEnqueue(db, mode) {
  const cfg = t12Settings(db, mode);
  if (!cfg.auto_sync || !cfg.activated_at) return [];
  const lc = legacyClause(db);
  const ids = db.prepare(`SELECT o.id FROM orders o WHERE o.deleted_at IS NULL AND o.created_at >= ? ${mode === 'live' ? "AND o.source <> 'demo'" : ''}
    AND (o.label_url <> '' OR o.tracking <> '') AND NOT EXISTS (SELECT 1 FROM sheet_sync s WHERE s.module_name = ? AND s.local_order_id = o.id AND s.destination_spreadsheet_id = ? AND s.destination_worksheet_gid = ?)${lc.sql}`)
    .all(cfg.activated_at, C.MODULE, cfg.spreadsheet_id, cfg.gid, ...lc.args).map(r => r.id);
  return enqueue(db, mode, ids, 'auto');
}
// Poshmark cấp lại label cho đơn đã đồng bộ → chỉ cảnh báo, chờ người dùng xác nhận
export function detectLabelUpdates(db, mode) {
  const cfg = t12Settings(db, mode); const out = [];
  for (const r of db.prepare(`SELECT s.*, o.label_url, o.tracking ot FROM sheet_sync s JOIN orders o ON o.id = s.local_order_id WHERE s.module_name = ? AND s.destination_spreadsheet_id = ? AND s.status = 'synced'`).all(C.MODULE, cfg.spreadsheet_id)) {
    const v = JSON.parse(r.verification_data || '{}'); const id = driveId(r.label_url);
    if (v.label && id && id !== v.label) { db.prepare(`UPDATE sheet_sync SET status = 'label_updated', last_error = ?, updated_at = ? WHERE id = ?`).run('Poshmark cấp lại label — xác nhận để cập nhật cột Q và AH', now(), r.id); out.push(r.local_order_id); }
  }
  return out;
}

export async function labelUpdatePreview(ctx, orderId) {
  const { db, mode, sheets } = ctx; const cfg = t12Settings(db, mode); const r = rec(db, cfg, orderId);
  if (!r || r.status !== 'label_updated') throw new Error('Đơn không ở trạng thái "Label cập nhật"');
  const v = JSON.parse(r.verification_data || '{}'); const o = orderRow(db, orderId);
  const vals = (await readRows(sheets, cfg.sheet_name, [v.row])).get(v.row) || [];
  const curQ = C.cellLink(vals[colIndex('Q')]), curAH = C.normTracking(vals[colIndex('AH')]?.formattedValue);
  const sameRow = (v.tracking && curAH === v.tracking) || (v.label && driveId(curQ) === v.label);
  return { orderId, row: v.row, sameRow, current: { Q: curQ, AH: curAH }, next: { Q: o.label_url, AH: C.normTracking(o.tracking) } };
}
export async function labelUpdateApply(ctx, orderId) {
  const { db, mode, sheets } = ctx; const cfg = t12Settings(db, mode);
  return serialize(`${cfg.spreadsheet_id}:${cfg.gid}`, async () => {
    const pv = await labelUpdatePreview(ctx, orderId);
    if (!pv.sameRow) { upsert(db, cfg, orderId, { status: 'review', last_error: `Dòng ${pv.row} không còn chứa đơn này (tracking/label khác) — không ghi` }); return { ok: false, message: 'Dòng trên Sheet không còn khớp đơn — chuyển Cần kiểm tra' }; }
    const st = await readState(ctx, cfg, { fresh: true });
    const cells = [];
    if (pv.next.Q && driveId(pv.next.Q) && driveId(pv.next.Q) !== driveId(pv.current.Q)) cells.push({ letter: 'Q', category: 'write', uev: { stringValue: pv.next.Q }, link: pv.next.Q });
    if (pv.next.AH && pv.next.AH !== pv.current.AH) cells.push({ letter: 'AH', category: 'write', uev: { stringValue: pv.next.AH } });
    const v = JSON.parse(rec(db, cfg, orderId).verification_data || '{}');
    if (cells.length) {
      await t12Write(sheets, st.sheetId, C.buildRequests(st.sheetId, pv.row, cells));
      const back = (await readRows(sheets, cfg.sheet_name, [pv.row])).get(pv.row) || [];
      if (!cells.every(c => sameCell(c, back[colIndex(c.letter)]))) { upsert(db, cfg, orderId, { status: 'review', last_error: 'Đọc lại Q/AH không khớp' }); return { ok: false, message: 'Đọc lại không khớp — cần kiểm tra' }; }
      for (const c of cells) v.cells[c.letter] = { uev: c.uev, link: c.link };
    }
    v.label = driveId(pv.next.Q); v.tracking = pv.next.AH;
    upsert(db, cfg, orderId, { status: 'synced', verification_data: JSON.stringify(v), last_error: null, synced_at: now() });
    log(db, orderId, 'label-update', true, `Cập nhật ${cells.map(c => c.letter).join(', ') || 'không đổi'} dòng ${pv.row}`, [pv.row]); invalidate();
    return { ok: true, row: pv.row, letters: cells.map(c => c.letter) };
  });
}

// ---------- Trạng thái ----------
export function statusMap(db, mode) {
  const cfg = t12Settings(db, mode); const m = {};
  for (const r of db.prepare('SELECT local_order_id, status, destination_row_number, last_error, synced_at, origin, verification_data FROM sheet_sync WHERE module_name = ? AND destination_spreadsheet_id = ? AND destination_worksheet_gid = ?').all(C.MODULE, cfg.spreadsheet_id, cfg.gid)) {
    let v = {}; try { v = JSON.parse(r.verification_data || '{}'); } catch { /* bỏ qua */ }
    m[r.local_order_id] = { status: r.status, label: STATUS_LABEL[r.status], row: r.destination_row_number, error: r.last_error, synced_at: r.synced_at, origin: r.origin, ...(v.mockupPending ? { mockup: 'pending' } : {}) };
  }
  return m;
}
export function stats(db, mode) {
  const cfg = t12Settings(db, mode);
  const total = db.prepare('SELECT COUNT(*) n FROM orders WHERE deleted_at IS NULL').get().n;
  const by = Object.fromEntries(db.prepare(`SELECT s.status, COUNT(*) n FROM sheet_sync s JOIN orders o ON o.id = s.local_order_id AND o.deleted_at IS NULL WHERE s.module_name = ? AND s.destination_spreadsheet_id = ? AND s.destination_worksheet_gid = ? GROUP BY s.status`).all(C.MODULE, cfg.spreadsheet_id, cfg.gid).map(r => [r.status, r.n]));
  const tracked = Object.values(by).reduce((a, b) => a + b, 0);
  return { total, none: total - tracked, pending: by.pending || 0, writing: (by.writing || 0) + (by.verify || 0), synced: by.synced || 0, error: by.error || 0, duplicate: by.duplicate || 0, review: by.review || 0, label_updated: by.label_updated || 0 };
}

// ---------- Worker nền ----------
export async function workerTick(ctx) {
  const { db, mode } = ctx; const cfg = t12Settings(db, mode);
  if (blockers(ctx, cfg).length) return [];
  const out = [];
  try { await reconcileFromSheet(ctx); } catch (e) { if (!isUncertain(e) && e.status !== 429) console.error('[order-t12] đối chiếu Sheet:', e.message); }
  autoEnqueue(db, mode);
  detectLabelUpdates(db, mode);
  try { out.push(...await verifyPending(ctx)); } catch (e) { if (!isUncertain(e) && e.status !== 429) console.error('[order-t12] xác minh:', e.message); return out; }
  const due = db.prepare(`SELECT local_order_id id FROM sheet_sync WHERE module_name = ? AND destination_spreadsheet_id = ? AND destination_worksheet_gid = ? AND status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY id LIMIT 10`)
    .all(C.MODULE, cfg.spreadsheet_id, cfg.gid, now()).map(r => r.id);
  if (due.length) out.push(...await syncBatch(ctx, due));
  try { out.push(...await mockupBackfill(ctx)); } catch (e) { if (!isUncertain(e) && e.status !== 429) console.error('[order-t12] bổ sung Mockup MT:', e.message); }
  return out;
}

// ---------- Đối chiếu: đơn chưa có bản ghi đồng bộ nhưng ĐÃ có trên Sheet (seller dán tay) → "Đã đồng bộ" ----------
// Chỉ đọc Sheet + cập nhật trạng thái trong ứng dụng (origin 'sheet'); không ghi Sheet. Khớp theo tracking (AH) hoặc File ID label (Q).
let lastRecon = 0;
export async function reconcileFromSheet(ctx, { force = false } = {}) {
  const { db, mode } = ctx; const cfg = t12Settings(db, mode);
  if (!force && Date.now() - lastRecon < 300000) return [];
  const ids = db.prepare(`SELECT o.id FROM orders o WHERE o.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM sheet_sync s WHERE s.module_name = ? AND s.local_order_id = o.id AND s.destination_spreadsheet_id = ? AND s.destination_worksheet_gid = ?)`).all(C.MODULE, cfg.spreadsheet_id, cfg.gid).map(r => r.id);
  lastRecon = Date.now();
  if (!ids.length) return [];
  const A = (await readState(ctx, cfg)).analysis; const out = [];
  for (const id of ids) {
    const o = orderRow(db, id); const t = C.normTracking(o.tracking);
    const hit = (t && A.byTracking.get(t)) || labelIds(db, o).map(x => A.byLabel.get(x)).find(Boolean);
    if (!hit) continue;
    const row = Math.min(...hit);
    upsert(db, cfg, id, { status: 'synced', origin: 'sheet', destination_row_number: row, synced_at: now(), last_error: null, next_attempt_at: null, verification_data: JSON.stringify({ row, tracking: t || null, label: driveId(o.label_url), fromSheet: true, at: now() }) });
    log(db, id, 'reconcile', true, `Đã có trên Poshmark US T12 (dòng ${row}, seller nhập) — đánh dấu Đã đồng bộ, không ghi Sheet`, [row]);
    out.push({ orderId: id, status: 'skip', row });
  }
  return out;
}

// ---------- Mockup MT upload chậm → bổ sung ô U của dòng đã đồng bộ ----------
// Chỉ đơn được đồng bộ SAU bản sửa này (verification_data.mockupPending). Xác minh đúng dòng (tracking / File ID label),
// chỉ ghi U khi ô còn trống, không tạo dòng mới, không ghi ô nào khác, không đổi trạng thái đồng bộ.
export async function mockupBackfill(ctx) {
  const { db, mode, sheets } = ctx; const cfg = t12Settings(db, mode);
  const due = db.prepare(`SELECT * FROM sheet_sync WHERE module_name = ? AND destination_spreadsheet_id = ? AND destination_worksheet_gid = ? AND status = 'synced' AND verification_data LIKE '%"mockupPending":true%'`).all(C.MODULE, cfg.spreadsheet_id, cfg.gid)
    .map(r => ({ r, v: JSON.parse(r.verification_data || '{}'), o: orderRow(db, r.local_order_id) }))
    .map(x => ({ ...x, url: x.o ? C.mockupUrl(x.o, mockupOf(db, x.o.id)).url : null })).filter(x => x.v.row && x.url).slice(0, 10);
  if (!due.length) return [];
  return serialize(`${cfg.spreadsheet_id}:${cfg.gid}`, async () => {
    const out = []; const st = await readState(ctx, cfg, { fresh: true });
    const back = await readRows(sheets, st.title, due.map(x => x.v.row));
    const save = (x, patch, msg, ok) => { const v = { ...x.v, ...patch }; delete v.mockupPending; upsert(db, cfg, x.r.local_order_id, { verification_data: JSON.stringify(v) }); log(db, x.r.local_order_id, 'mockup', ok, msg, [x.v.row]); out.push({ orderId: x.r.local_order_id, status: 'skip', message: msg }); };
    const write = [];
    for (const x of due) {
      const vals = back.get(x.v.row) || [];
      const ah = C.normTracking(vals[colIndex('AH')]?.formattedValue ?? vals[colIndex('AH')]?.userEnteredValue?.stringValue);
      const q = driveId(C.cellLink(vals[colIndex('Q')]));
      const same = (x.v.tracking && ah === x.v.tracking) || (!x.v.tracking && x.v.label && q === x.v.label);
      if (!same) { save(x, { mockupNote: 'Dòng không còn khớp đơn' }, `Không bổ sung Mockup MT: dòng ${x.v.row} không còn khớp đơn (tracking/label)`, false); continue; }
      if (vals[colIndex('U')]?.userEnteredValue) { save(x, { mockupNote: 'U đã có dữ liệu' }, `Không ghi U dòng ${x.v.row}: ô đã có dữ liệu (seller nhập) — giữ nguyên`, true); continue; }
      write.push(x);
    }
    if (!write.length) return out;
    await t12Write(sheets, st.sheetId, write.map(x => C.repairRequest(st.sheetId, x.v.row, 'U', x.url)));
    invalidate();
    const after = await readRows(sheets, st.title, write.map(x => x.v.row));
    for (const x of write) {
      const ok = C.cellLink((after.get(x.v.row) || [])[colIndex('U')]) === x.url;
      save(x, ok ? { cells: { ...x.v.cells, U: { uev: { stringValue: x.url }, link: x.url } } } : { mockupNote: 'Đọc lại U không khớp' }, ok ? `Đã bổ sung Mockup MT vào U${x.v.row}` : `Đọc lại U${x.v.row} không khớp — cần kiểm tra`, ok);
    }
    return out;
  });
}

// ---------- Sửa một lần các đơn đã đồng bộ theo định dạng cũ (Q "PDF", C thiếu định dạng ngày, U trống) ----------
const RAW_FIELDS = 'sheets(data(rowData(values(userEnteredValue,formattedValue,hyperlink,textFormatRuns,userEnteredFormat,effectiveFormat(backgroundColor,textFormat,horizontalAlignment,numberFormat)))))';
const blank = v => !v?.userEnteredValue || (('stringValue' in v.userEnteredValue) && !String(v.userEnteredValue.stringValue).trim());

export async function repairPreview(ctx) {
  const { db, mode, sheets } = ctx; const cfg = t12Settings(db, mode);
  const recs = db.prepare(`SELECT * FROM sheet_sync WHERE module_name = ? AND destination_spreadsheet_id = ? AND destination_worksheet_gid = ? AND status = 'synced' AND destination_row_number IS NOT NULL AND COALESCE(origin, '') <> 'sheet' ORDER BY destination_row_number`).all(C.MODULE, cfg.spreadsheet_id, cfg.gid);
  if (!recs.length) return { items: [], sheetUrl: null };
  const st = await readState(ctx, cfg, { fresh: true });
  const rows = recs.map(r => r.destination_row_number); const r1 = Math.min(...rows), r2 = Math.max(...rows);
  if (r2 - r1 > 2000) throw new Error('Các dòng cần kiểm tra cách nhau quá xa — liên hệ hỗ trợ');
  const g = await sheets.gridData([`${quote(st.title)}!A${r1}:AH${r2}`], RAW_FIELDS);
  const got = g.sheets[0].data[0].rowData || [];
  let san = new Map(); let sanErr = null;
  try { san = await sanPmMockups(ctx, recs.map(r => r.local_order_id)); } catch (e) { sanErr = `Không đọc được SAN PM để đối chiếu: ${e.message}`; }
  const items = [];
  for (const r of recs) {
    const row = r.destination_row_number; const vals = got[row - r1]?.values || []; const o = orderRow(db, r.local_order_id);
    if (!o || o.deleted_at) { items.push({ orderId: r.local_order_id, row, verified: false, checks: [{ name: 'Đơn cục bộ', ok: false, detail: 'Không tìm thấy / đã xoá' }], changes: [], blockedChanges: [], notes: [] }); continue; }
    const at = L => vals[colIndex(L)] || {};
    const checks = []; const ck = (name, ok, detail) => checks.push({ name, ok, detail });
    const shTrk = C.normTracking(at('AH').formattedValue); const trk = C.normTracking(o?.tracking);
    ck('Tracking (AH)', !!trk && shTrk === trk, shTrk || '(trống)');
    ck('Tên acc (F)', String(at('F').formattedValue || '').trim().toLowerCase() === String(o?.acc_name || '').trim().toLowerCase(), at('F').formattedValue || '(trống)');
    ck('Buyer (G)', String(at('G').formattedValue || '').trim().toLowerCase() === String(o?.buyer_id || '').trim().toLowerCase(), at('G').formattedValue || '(trống)');
    const qLink = C.cellLink(at('Q')); const ids = o ? labelIds(db, o) : [];
    ck('Label File ID (Q)', !!driveId(qLink) && ids.includes(driveId(qLink)), driveId(qLink) || '(không có liên kết)');
    let hints = []; try { hints = JSON.parse(o?.item_hints || '[]'); } catch { /* bỏ qua */ }
    const verified = checks.every(c => c.ok);
    const changes = []; const notes = [];
    if (hints.length > 1) notes.push(`Đơn có ${hints.length} sản phẩm — Mockup MT dùng ảnh sản phẩm đầu tiên`);
    // C: chỉ sửa định dạng khi serial đúng ngày của đơn
    const serial = at('C').userEnteredValue?.numberValue; const want = isoToSerial(o?.sale_date || o?.date);
    const cFmt = at('C').userEnteredFormat?.numberFormat;
    if (cFmt?.type === 'DATE') notes.push('C đã đúng định dạng ngày');
    else if (Number.isFinite(serial) && serial === want) changes.push({ letter: 'C', old: String(at('C').formattedValue ?? serial), next: (o.sale_date || o.date).split('-').reverse().join('/'), note: 'Chỉ đặt định dạng ngày d/m/yyyy — giữ nguyên giá trị' });
    else notes.push(`C = ${at('C').formattedValue ?? '(trống)'} không khớp ngày đơn — không sửa`);
    // Q: giữ nguyên URL + File ID của liên kết đang có (chính là file label của đơn)
    const qText = at('Q').userEnteredValue?.stringValue ?? at('Q').formattedValue ?? '';
    const labelUrl = DRIVE_OK(o?.label_url) && driveId(o.label_url) === driveId(qLink) ? o.label_url : qLink;
    if (at('Q').userEnteredValue?.formulaValue) notes.push('Q là công thức — không sửa');
    else if (driveId(qLink) && qText !== qLink) changes.push({ letter: 'Q', old: qText || '(trống)', next: labelUrl, note: 'Hiển thị nguyên URL Drive, chữ xanh gạch chân, căn trái' });
    else if (qText === qLink) notes.push('Q đã là URL đầy đủ');
    // U: chỉ điền khi ô trống. Ưu tiên DB; thiếu thì lấy URL thật trong AB của SAN PM (đã khớp tracking)
    const sp = san.get(r.local_order_id); const dbU = o ? C.mockupUrl(o, mockupOf(db, o.id)).url : null;
    const spOk = sp && trk && sp.tracking.includes(trk);
    let mk = dbU, mkSrc = dbU ? 'database' : '';
    if (!mk && spOk && sp.url) { mk = sp.url; mkSrc = `SAN PM AB${sp.row}`; }
    const sanMatch = sp ? (spOk ? (sp.url ? (dbU ? (driveId(sp.url) === driveId(dbU) ? `khớp SAN PM AB${sp.row}` : `KHÁC SAN PM AB${sp.row}`) : `lấy từ SAN PM AB${sp.row}`) : `SAN PM AB${sp.row} trống`) : `SAN PM dòng ${sp.row}: tracking không khớp — bỏ qua`) : (mode === 'live' ? 'Không có dòng SAN PM đối chiếu' : '');
    if (!blank(at('U'))) notes.push('U đã có dữ liệu — giữ nguyên (không ghi đè)');
    else if (mk) changes.push({ letter: 'U', old: '(trống)', next: mk, note: `Mockup MT từ ${mkSrc}` });
    else notes.push('Chưa có Mockup MT trên Drive — để trống U');
    if (dbU && sp?.url && spOk && driveId(sp.url) !== driveId(dbU)) notes.push('Ảnh trong database khác ảnh ở SAN PM AB — kiểm tra trước khi sửa');
    // L (Earning): chỉ điền ô còn trống, số từ email; ô có công thức/dữ liệu seller → giữ nguyên; vùng khoá → bỏ qua
    const earn = Number(o.earning);
    if (at('L').userEnteredValue) notes.push('L đã có dữ liệu — giữ nguyên');
    else if (o.earning === null || o.earning === '' || !Number.isFinite(earn)) notes.push('Đơn chưa có Earning');
    else if (lockedLetters(st, row).has('L')) notes.push('L đang bị khoá trên Sheet (tài khoản không có quyền sửa)');
    else changes.push({ letter: 'L', old: '(trống)', next: Math.round(earn * 100) / 100, note: 'Earning từ email' });
    items.push({ orderId: r.local_order_id, stt: o?.stt, row, tracking: trk, acc: o?.acc_name, buyer: o?.buyer_id, verified, checks, changes: verified ? changes : [], blockedChanges: verified ? [] : changes, notes,
      labelUrl, mockupUrl: mk || '', mockupSource: mkSrc, sanPm: sanMatch, qBackground: at('Q').effectiveFormat?.backgroundColor || null, raw: { C: at('C'), Q: at('Q'), U: at('U') } });
  }
  return { items, sanErr, sheet: st.title, sheetId: st.sheetId };
}
const DRIVE_OK = u => C.DRIVE_URL_RE.test(String(u || ''));

export async function repairApply(ctx, orderIds) {
  const { db, mode, sheets } = ctx; const cfg = t12Settings(db, mode);
  return serialize(`${cfg.spreadsheet_id}:${cfg.gid}`, async () => {
    const pv = await repairPreview(ctx); // đọc lại ngay trước khi sửa
    const want = new Set(orderIds.map(Number));
    const items = pv.items.filter(x => want.has(x.orderId) && x.verified && x.changes.length);
    if (!items.length) return { ok: false, message: 'Không có đơn đã xác minh nào cần sửa', items: [] };
    // Sao lưu giá trị + định dạng các ô bị ảnh hưởng
    const dir = path.join(modeDir(mode), '..', 'backups'); fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `t12-repair-${now().replace(/[-:.]/g, '').slice(0, 15)}.json`);
    fs.writeFileSync(file, JSON.stringify({ spreadsheetId: cfg.spreadsheet_id, gid: cfg.gid, sheet: pv.sheet, at: now(), items: items.map(x => ({ orderId: x.orderId, row: x.row, tracking: x.tracking, changes: x.changes, before: x.raw })) }, null, 1), { mode: 0o600 });
    const reqs = items.flatMap(x => x.changes.map(c => C.repairRequest(pv.sheetId, x.row, c.letter, c.next)));
    await t12Write(sheets, pv.sheetId, reqs);
    invalidate();
    const back = await sheets.gridData([`${quote(pv.sheet)}!A${Math.min(...items.map(x => x.row))}:AH${Math.max(...items.map(x => x.row))}`], RAW_FIELDS);
    const r1 = Math.min(...items.map(x => x.row)); const got = back.sheets[0].data[0].rowData || [];
    const res = [];
    for (const x of items) {
      const vals = got[x.row - r1]?.values || []; const at = L => vals[colIndex(L)] || {};
      const okC = !x.changes.some(c => c.letter === 'C') || at('C').userEnteredFormat?.numberFormat?.type === 'DATE';
      const okQ = !x.changes.some(c => c.letter === 'Q') || (at('Q').userEnteredValue?.stringValue === x.changes.find(c => c.letter === 'Q').next && C.cellLink(at('Q')) === x.changes.find(c => c.letter === 'Q').next);
      const okU = !x.changes.some(c => c.letter === 'U') || C.cellLink(at('U')) === x.changes.find(c => c.letter === 'U').next;
      const okL = !x.changes.some(c => c.letter === 'L') || at('L').userEnteredValue?.numberValue === x.changes.find(c => c.letter === 'L').next;
      const ok = okC && okQ && okU && okL;
      const r = rec(db, cfg, x.orderId); const v = JSON.parse(r?.verification_data || '{}'); v.cells ||= {};
      for (const c of x.changes) {
        if (c.letter === 'Q') v.cells.Q = { uev: { stringValue: c.next }, link: c.next };
        if (c.letter === 'U') v.cells.U = { uev: { stringValue: c.next }, link: c.next };
        if (c.letter === 'C' && v.cells.C) v.cells.C.date = true;
        if (c.letter === 'L') v.cells.L = { uev: { numberValue: c.next } };
      }
      v.repairedAt = now();
      db.prepare('UPDATE sheet_sync SET verification_data = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(v), now(), r.id); // không đổi trạng thái đồng bộ
      log(db, x.orderId, 'repair', ok, `Sửa dòng ${x.row}: ${x.changes.map(c => c.letter).join(', ')}${ok ? '' : ' — đọc lại không khớp, cần kiểm tra'}`, [x.row]);
      res.push({ orderId: x.orderId, row: x.row, ok, letters: x.changes.map(c => c.letter), qBackground: at('Q').effectiveFormat?.backgroundColor || null, cFormatted: at('C').formattedValue });
    }
    return { ok: res.every(r => r.ok), backup: file, items: res };
  });
}
