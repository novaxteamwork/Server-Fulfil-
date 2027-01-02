// Bộ máy đồng bộ MỘT CHIỀU: Order 2027 (cục bộ) → Google Sheets "SAN PM".
// Nguyên tắc an toàn: chỉ ghi userEnteredValue vào đúng các ô được phép (UpdateCellsRequest + field mask),
// không ghi cột công thức (O,P,R,S,X…), không ghi đè ô có dữ liệu/ghi chú, ghi tuần tự cho một nơi ghi,
// kiểm tra lại ngay trước khi ghi và đọc lại sau khi ghi. Không chắc kết quả → xác minh, không ghi lần hai.
import { tx } from '../db.js';
import { isConnected } from '../google.js';
import { quote, colIndex, isoToSerial, LAST_LETTER } from './a1.js';
import { INPUT_LETTERS, COLS, COL_BY_KEY } from './template.js';
import { o27Settings, saveO27Settings, listRows, ensureItems, cellPlan, businessValues, cellValueToSheet, normTracking, cellFields, labelUrlOf, labelKey, LABEL_FORMAT, LABEL_FIELDS, labelFormula, datePattern, attachMockup, mockupFormula, MOCKUP_FORMAT, protectedLetters } from './model.js';
import { serialToIso } from './a1.js';
import { mappedSheets, describeLayout } from './layout.js';
import { fmtDateBy } from './fmt.js';
import { hasSheetsScope, isUncertain, FakeSheets } from './sheets.js';
import { legacyClause, legacyBlock } from '../legacyRoute.js';


const now = () => new Date().toISOString();
const MODULE = 'ORDER_2027';
const MAX_RETRIES = 8;
const SETTLED = ['synced', 'writing', 'verify'];

// Định tuyến Multi-Team: nơi ghi của Team chỉ nhận đơn đúng Team; nơi ghi Order 2027 cũ không nhận đơn của Team đã có nơi ghi riêng
// Khi đã có Team: đơn chưa phân Team không được tự ghi vào đâu (không dùng Team mặc định làm fallback)
const hasTeams = db => { try { return !!db.prepare("SELECT 1 FROM teams WHERE status <> 'archived' LIMIT 1").get(); } catch { return false; } };
function routeClause(db, cfg, alias = 'o') {
  if (cfg.team_id) return { sql: ` AND ${alias}.team_id = ?`, args: [Number(cfg.team_id)] };
  if (!hasTeams(db)) return { sql: '', args: [] };
  const lc = legacyClause(db, alias); // nơi ghi cũ chỉ dành cho Team được chỉ định (không ghi chéo đơn Team khác)
  return { sql: ` AND ${alias}.team_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM teams t WHERE t.id = ${alias}.team_id AND t.dest_active = 1)${lc.sql}`, args: lc.args };
}
export function routeBlock(db, cfg, orderId) {
  if (!hasTeams(db)) return null;
  const o = db.prepare('SELECT o.team_id, t.name, t.dest_active FROM orders o LEFT JOIN teams t ON t.id = o.team_id WHERE o.id = ?').get(orderId) || {};
  if (cfg.team_id && Number(o.team_id) !== Number(cfg.team_id)) return o.team_id ? `Đơn thuộc Team "${o.name}" — không ghi sang Sheet của Team khác` : 'Đơn chưa được phân Team — không ghi vào Sheet của Team';
  if (!cfg.team_id && !o.team_id && hasTeams(db)) return 'Đơn chưa được phân Team (Account chưa gán Team) — gán Team cho Account rồi thử lại';
  if (!cfg.team_id && o.dest_active) return `Đơn thuộc Team "${o.name}" đã có nơi ghi riêng — đồng bộ qua Team, không ghi vào nơi ghi Order 2027 cũ`;
  if (!cfg.team_id) return legacyBlock(db, orderId);
  return null;
}
function log(db, orderId, action, ok, message, rows) {
  db.prepare('INSERT INTO o27_sync_log(at, local_order_id, action, ok, message, rows) VALUES (?,?,?,?,?,?)').run(now(), orderId ?? null, action, ok ? 1 : 0, String(message || '').slice(0, 1000), rows ? JSON.stringify(rows) : null);
}
function rec(db, cfg, itemId) {
  return db.prepare('SELECT * FROM o27_sync WHERE local_order_item_id = ? AND destination_spreadsheet_id = ? AND destination_worksheet_gid = ? AND module_name = ?').get(itemId, cfg.spreadsheet_id, cfg.gid, MODULE);
}
function upsert(db, cfg, tpl, item, fields) {
  const cur = rec(db, cfg, item.id);
  const f = { ...fields, updated_at: now() };
  if (!cur) {
    db.prepare(`INSERT INTO o27_sync(local_order_id, local_order_item_id, destination_spreadsheet_id, destination_worksheet_gid, module_name, synchronization_status, template_version, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(item.order_id, item.id, cfg.spreadsheet_id, cfg.gid, MODULE, fields.synchronization_status || 'pending', tpl.version, now(), now());
  }
  const keys = Object.keys(f);
  db.prepare(`UPDATE o27_sync SET ${keys.map(k => `${k} = @${k}`).join(', ')} WHERE local_order_item_id = @item AND destination_spreadsheet_id = @sid AND destination_worksheet_gid = @gid AND module_name = '${MODULE}'`)
    .run({ ...f, item: item.id, sid: cfg.spreadsheet_id, gid: cfg.gid });
}

// ---------- Đọc trạng thái nơi ghi (chỉ đọc) ----------
export async function readState(sheets0, cfg, tpl) {
  const sheets = io(sheets0, cfg, tpl);
  const meta = await sheets.meta();
  const sh = meta.sheets.find(s => s.properties.sheetId === Number(cfg.gid));
  if (!sh) throw Object.assign(new Error(`Không tìm thấy worksheet GID ${cfg.gid}`), { block: 'schema' });
  if (sh.properties.title !== cfg.sheet_name) throw Object.assign(new Error(`Worksheet GID ${cfg.gid} đang tên "${sh.properties.title}", không phải "${cfg.sheet_name}" (bị đổi tên?)`), { block: 'schema' });
  const T = quote(cfg.sheet_name);
  // Luôn đọc lại hàng tiêu đề thật → bố cục cột theo TÊN (alias có kiểm soát); cache của file này được cập nhật
  const lay = await sheets.refreshLayout();
  // render FORMULA: thấy được URL thật bên trong =HYPERLINK(...) ở cột Y (ngày ở dạng số serial)
  const res = await sheets.values(INPUT_LETTERS.map(L => `${T}!${L}2:${L}`), { major: 'COLUMNS', render: 'FORMULA' });
  const headers = Array.from({ length: COLS.length }, (_, i) => (lay.phys[i] === null ? '' : String(lay.headers[lay.phys[i]] ?? '')));
  const col = {}; INPUT_LETTERS.forEach((L, i) => { col[L] = (res.valueRanges[i].values?.[0] || []).map(v => String(v ?? '')); });
  // Dòng cuối = dòng cuối có DỮ LIỆU thật. Ô chỉ chứa công thức (vd XLOOKUP kéo sẵn tới dòng 999) không tính là "đã dùng";
  // khi ghi, ô công thức luôn được giữ nguyên (xem kiểm tra dòng đích trong plan).
  const used = v => { const t = String(v ?? '').trim(); return t !== '' && !t.startsWith('='); };
  const lastRow = 1 + Math.max(0, ...INPUT_LETTERS.map(L => { const a = col[L]; let n = a.length; while (n && !used(a[n - 1])) n--; return n; }));
  const byTracking = new Map();
  for (const L of ['F', COL_BY_KEY.tracking.letter]) col[L].forEach((v, i) => { const k = normTracking(v); if (k) { const s = byTracking.get(k) || new Set(); s.add(i + 2); byTracking.set(k, s); } });
  const byLabel = new Map(); // chống trùng theo nhãn: URL thật trong HYPERLINK / link / chữ
  (col.Y || []).forEach((v, i) => { const k = labelKey(labelUrlOf(v)); if (k) { const s = byLabel.get(k) || new Set(); s.add(i + 2); byLabel.set(k, s); } });
  // Chỉ lỗi bố cục THẬT mới chặn ghi (thiếu cột cần thiết, trùng tiêu đề, hai alias cùng có). Đổi tên theo alias / dời cột → ghi đúng cột theo tên.
  const mismatch = [...lay.fatal];
  const phys = i => (lay.phys[i] ?? i);
  return { sheetId: sh.properties.sheetId, rowCount: sh.properties.gridProperties?.rowCount || 0, headers, mismatch, layout: { phys: lay.phys, moved: lay.moved, renamed: lay.renamed, warnings: lay.warnings, identity: lay.identity, note: describeLayout(lay) }, physOf: phys,
    col, lastRow, byTracking, byLabel, protectedRanges: sh.protectedRanges || [], merges: sh.merges || [] };
}
// Client Sheets có ánh xạ cột theo tiêu đề của đúng file/worksheet này
const io = (sheets, cfg, tpl) => mappedSheets(sheets, cfg.sheet_name, tpl?.source === 'spec' ? [] : (tpl?.columns || []).map(c => c.header));

function globalBlockers(ctx, cfg, tpl, { forWrite }) {
  const b = [];
  if (ctx.mode === 'live') {
    if (!(ctx.sheets instanceof FakeSheets)) {
      const sc = ctx.sheets?.cid || null; // Google Account của nơi ghi (Team có thể dùng connection riêng) — lỗi connection này không chặn connection khác
      if (!isConnected(ctx.db, sc)) b.push(sc ? 'Google Account của Team chưa kết nối (Google Connections)' : 'Chưa kết nối Google');
      else if (!hasSheetsScope(ctx.db, sc)) b.push('Tài khoản Google chưa cấp quyền Google Sheets — vào Settings → Kết nối lại Google');
    }
  }
  if (tpl.source === 'spec') b.push('Chưa đọc mẫu SAN PM từ Google Sheets (bấm "Đọc mẫu SAN PM")');
  else if (tpl.spreadsheet?.id && tpl.spreadsheet.id !== cfg.spreadsheet_id) b.push('Mẫu đã đọc thuộc bảng tính khác — đọc lại mẫu');
  if (cfg.paused) b.push('Đồng bộ đang tạm dừng: ' + cfg.paused);
  if (forWrite && (!cfg.confirmed_at || cfg.confirmed_dest !== `${cfg.spreadsheet_id}:${cfg.gid}`)) b.push('Chưa xác nhận nơi ghi — mở "Xem trước dữ liệu" và bấm "Xác nhận nơi ghi"');
  return b;
}

const rangeHit = (rg, r0, r1, c0, c1) => r0 < (rg.endRowIndex ?? 1e9) && r1 > (rg.startRowIndex ?? 0) && c0 < (rg.endColumnIndex ?? 1e9) && c1 > (rg.startColumnIndex ?? 0);

// ---------- Lập kế hoạch ghi (dùng cho Xem trước và trước mỗi lần ghi) ----------
export async function plan(ctx, orderIds, { forWrite = false } = {}) {
  const { db, mode, tpl } = ctx; const cfg = o27Settings(db, mode, ctx.dest); const sheets = io(ctx.sheets, cfg, tpl);
  const gb = globalBlockers(ctx, cfg, tpl, { forWrite });
  let state = null, stateErr = null;
  try { state = await readState(sheets, cfg, tpl); } catch (e) { stateErr = e; }
  // Khi ghi: lỗi đọc SAN PM (429, mất mạng…) phải được xử lý như lỗi của đơn (vào hàng chờ / Lỗi đồng bộ), không âm thầm bỏ qua
  if (forWrite && stateErr && !gb.length) throw stateErr;
  if (state?.mismatch.length && tpl.source !== 'spec') gb.push('Cấu trúc tiêu đề SAN PM đã thay đổi: ' + state.mismatch.slice(0, 3).join('; '));
  if (stateErr) gb.push(`Không đọc được SAN PM: ${stateErr.message}`);
  const lastB = state ? state.col.B[state.lastRow - 2] || '' : '';
  let nextRow = state ? state.lastRow + 1 : null;
  const plans = [];
  const ordered = orderIds.map(id => ({ id, rows: listRows(db, mode, tpl, { orderIds: [id], dest: ctx.dest }) }))
    .sort((a, b) => ((a.rows[0]?.date || '9999') < (b.rows[0]?.date || '9999') ? -1 : (a.rows[0]?.date || '9999') > (b.rows[0]?.date || '9999') ? 1 : (a.rows[0]?.stt || 0) - (b.rows[0]?.stt || 0))); // theo ngày bán
  for (const { id, rows } of ordered) {
    const p = { orderId: id, stt: rows[0]?.stt, acc: rows[0]?.acc_name, items: [], blocking: [...gb], blockKind: gb.length ? 'error' : null, global: gb.length > 0, warnings: [], missing: [] };
    plans.push(p);
    if (!rows.length) { p.blocking.push('Đơn không tồn tại'); continue; }
    const rb = routeBlock(db, cfg, id); if (rb) { p.blocking.push(rb); p.blockKind ||= 'review'; continue; }
    const todo = rows.filter(r => !SETTLED.includes(r.sync.status) && r.sync.status !== 'label_updated');
    if (!todo.length) { p.skip = 'Đơn đã đồng bộ'; continue; }
    if (todo.length < rows.length) p.warnings.push('Đơn đã có dòng trên SAN PM — dòng mới sẽ ghi ở cuối bảng, không liền kề (kiểm tra Key)');
    const r0 = rows[0];
    if (!r0.tracking && !r0.marketplace_order_id) { p.blocking.push('Không xác định được đơn: thiếu tracking và mã đơn Poshmark (nguy cơ trùng)'); p.blockKind ||= 'review'; }
    for (const w of r0.warnings) if (/nhiều đơn cục bộ|khác tracking trên nhãn/.test(w)) { p.blocking.push(w); p.blockKind ||= 'review'; }
    if (state && r0.tracking && state.byTracking.has(r0.tracking) && todo.length === rows.length) {
      p.blocking.push(`Tracking ${r0.tracking} đã có trên SAN PM (dòng ${[...state.byTracking.get(r0.tracking)].join(', ')}) — trùng đơn`); p.blockKind ||= 'duplicate';
    } else if (state && r0.label && state.byLabel.has(labelKey(r0.label)) && todo.length === rows.length) {
      p.blocking.push(`Label của đơn đã có trên SAN PM (cột Y, dòng ${[...state.byLabel.get(labelKey(r0.label))].join(', ')}) — trùng đơn`); p.blockKind ||= 'duplicate';
    }
    const lastIso = /^\d+(\.\d+)?$/.test(lastB) ? serialToIso(Number(lastB)) : '';
    if (r0.date && lastIso && r0.date < lastIso) p.warnings.push(`Ngày bán ${fmtDateBy(r0.date, datePattern(tpl))} sớm hơn dòng cuối SAN PM (${fmtDateBy(lastIso, datePattern(tpl))}) — vẫn ghi ở cuối, không chèn giữa bảng`);
    const cfg2 = cfg;
    for (const r of todo) {
      const vals = businessValues(attachMockup(db, { ...dbRow(db, r.id) }), cfg2);
      const cp = cellPlan(vals, tpl, cfg2);
      p.missing.push(...cp.missing); p.warnings.push(...cp.warnings);
      p.items.push({ itemId: r.id, orderId: id, pos: r.pos, row: nextRow, cells: cp.cells });
      if (nextRow) nextRow++;
    }
    p.missing = [...new Set(p.missing)]; p.warnings = [...new Set(p.warnings)];
  }
  // Kiểm tra các dòng đích: không ghi đè dữ liệu/ghi chú/công thức, không vào vùng bảo vệ/ô gộp
  const all = plans.flatMap(p => p.items).filter(i => i.row);
  if (state && all.length) {
    const r1 = Math.min(...all.map(i => i.row)), r2 = Math.max(...all.map(i => i.row));
    const exist = new Map();
    if (r1 <= state.rowCount) {
      const g = await sheets.gridData(`${quote(cfg.sheet_name)}!A${r1}:${LAST_LETTER}${Math.min(r2, state.rowCount)}`, 'sheets(data(startRow,rowData(values(userEnteredValue,formattedValue,note))))');
      (g.sheets[0].data[0].rowData || []).forEach((rw, i) => exist.set(r1 + i, rw.values || []));
    }
    for (const p of plans) for (const it of p.items) {
      const vals = exist.get(it.row) || [];
      for (const c of it.cells) {
        const cell = vals[colIndex(c.letter)] || {};
        c.existing = cell.formattedValue ?? (cell.userEnteredValue?.formulaValue || '');
        if (c.category !== 'write') continue;
        if (cell.userEnteredValue?.formulaValue) { c.category = 'formula'; c.note = 'Ô có công thức — giữ nguyên, không ghi'; continue; }
        if (cell.userEnteredValue || cell.note) { c.category = 'conflict'; c.note = cell.note ? 'Ô có ghi chú' : 'Ô đã có dữ liệu'; p.blocking.push(`Dòng ${it.row} cột ${c.letter} không trống — không ghi đè`); p.blockKind ||= 'review'; }
      }
      // Ô ngoài phạm vi ghi nhưng có dữ liệu người dùng → dòng không trống
      for (const L of INPUT_LETTERS) { const cell = vals[colIndex(L)] || {}; if (cell.userEnteredValue && !cell.userEnteredValue.formulaValue && !it.cells.find(c => c.letter === L && c.category === 'conflict')) { p.blocking.push(`Dòng ${it.row} đã có dữ liệu ở cột ${L} — dòng không an toàn`); p.blockKind ||= 'review'; } }
      for (const pr of state.protectedRanges) if (!pr.warningOnly && pr.requestingUserCanEdit !== true) for (const c of it.cells.filter(x => x.category === 'write')) {
        const ci = state.physOf(colIndex(c.letter)); // vùng bảo vệ tính theo cột THẬT
        if (rangeHit(pr.range, it.row - 1, it.row, ci, ci + 1)) { c.category = 'conflict'; c.note = 'Ô được bảo vệ'; p.blocking.push(`Dòng ${it.row} cột ${c.letter} nằm trong vùng được bảo vệ${pr.description ? ` (${pr.description})` : ''}`); p.blockKind ||= 'review'; }
      }
      for (const m of state.merges) if (rangeHit(m, it.row - 1, it.row, 0, Math.max(COLS.length, ...state.layout.phys.filter(x => x !== null).map(x => x + 1)))) { p.blocking.push(`Dòng ${it.row} có ô gộp`); p.blockKind ||= 'review'; }
    }
    for (const p of plans) p.blocking = [...new Set(p.blocking)];
  }
  return { plans, state, cfg, destination: { spreadsheetId: cfg.spreadsheet_id, title: tpl.spreadsheet?.title || '', sheet: cfg.sheet_name, gid: cfg.gid, lastRow: state?.lastRow ?? null, rowCount: state?.rowCount ?? null } };
}
const dbRow = (db, itemId) => db.prepare(`SELECT i.*, o.stt, o.date AS recv_date, o.sale_date AS email_sale_date, o.team AS o_team, o.seller AS o_seller, o.acc_name, o.buyer_id, o.earning, o.tracking, o.label_url, o.marketplace_order_id,
  a.team AS a_team, a.seller AS a_seller, x.team AS x_team, x.seller AS x_seller, x.sale_date AS x_sale_date,
  (SELECT MIN(i2.pos * 100000 + i2.id) FROM o27_items i2 WHERE i2.order_id = o.id AND i2.deleted_at IS NULL) AS first_key
  FROM o27_items i JOIN orders o ON o.id = i.order_id LEFT JOIN accounts a ON a.id = o.account_id LEFT JOIN o27_orders x ON x.order_id = o.id WHERE i.id = ?`).get(itemId);

// ---------- Ghi ----------
const locks = new Map();
function serialize(key, fn) { const prev = locks.get(key) || Promise.resolve(); const p = prev.then(fn, fn); locks.set(key, p.catch(() => {})); return p; }

function sameValue(a, b) {
  if (!a || !b) return false;
  if ('numberValue' in a) return 'numberValue' in b && Math.abs(a.numberValue - b.numberValue) < 1e-9;
  if ('stringValue' in a) return b.stringValue === a.stringValue;
  if ('formulaValue' in a) return 'formulaValue' in b && (b.formulaValue === a.formulaValue || (labelUrlOf(a.formulaValue) !== '' && labelUrlOf(a.formulaValue) === labelUrlOf(b.formulaValue)));
  return false;
}
async function readRows(sheets, cfg, rows) {
  const r1 = Math.min(...rows), r2 = Math.max(...rows);
  const g = await sheets.gridData(`${quote(cfg.sheet_name)}!A${r1}:${LAST_LETTER}${r2}`, 'sheets(data(rowData(values(userEnteredValue,formattedValue))))');
  const out = new Map(); (g.sheets[0].data[0].rowData || []).forEach((rw, i) => out.set(r1 + i, rw.values || [])); return out;
}
// So sánh các ô đã lên kế hoạch với bảng: 'match' | 'empty' | 'mixed'
async function checkPlanned(sheets, cfg, planned) {
  const got = await readRows(sheets, cfg, planned.map(p => p.row));
  let match = 0, empty = 0, total = 0;
  for (const p of planned) for (const [L, v] of Object.entries(p.cells)) {
    total++; const cur = (got.get(p.row) || [])[colIndex(L)]?.userEnteredValue;
    if (sameValue(v.userEnteredValue, cur)) match++; else if (!cur) empty++;
  }
  return match === total ? 'match' : empty === total ? 'empty' : 'mixed';
}

function backoff(n) { return new Date(Date.now() + Math.min(15 * 2 ** n, 1800) * 1000).toISOString(); }
function classify(e) {
  const m = String(e.message || e);
  if (/invalid_grant|Làm mới token|Chưa kết nối Google|401/.test(m)) return { status: 'error', msg: 'Phiên Google hết hạn — kết nối lại Google trong Settings', retry: true };
  if (e.status === 429) return { status: 'pending', msg: 'Google giới hạn tốc độ (429) — tự thử lại sau', retry: true };
  if (e.status === 403) return { status: 'error', msg: 'Tài khoản Google không có quyền ghi bảng tính này (403)', retry: false };
  if (e.status === 404) return { status: 'error', msg: 'Không tìm thấy bảng tính/worksheet (404)', retry: false };
  if (/protected/i.test(m)) return { status: 'review', msg: 'Ô được bảo vệ — không ghi được', retry: false };
  if (/validation|data validation|không hợp lệ/i.test(m)) return { status: 'review', msg: 'Giá trị không qua kiểm tra dữ liệu của bảng: ' + m, retry: false };
  return { status: 'error', msg: m, retry: false };
}

export async function syncOrders(ctx, orderIds, { auto = false } = {}) {
  const { db, mode, tpl, sheets } = ctx; const cfg0 = o27Settings(db, mode, ctx.dest);
  return serialize(`${cfg0.spreadsheet_id}:${cfg0.gid}`, async () => {
    const results = [];
    for (const id of orderIds) {
      if (cooldown.until > Date.now()) { // Google đang giới hạn tốc độ → để các đơn còn lại trong hàng chờ
        markQueued(ctx, id, 'Google giới hạn tốc độ — sẽ tự đồng bộ tiếp', cooldown.until);
        results.push({ orderId: id, status: 'pending', message: 'Chờ đồng bộ (Google giới hạn tốc độ)' }); continue;
      }
      try { results.push(await syncOne(ctx, id, { auto })); }
      catch (e) {
        // Lỗi khi ĐỌC SAN PM (chưa ghi gì): tạm thời → giữ "Chờ đồng bộ" và tự thử lại; còn lại → "Lỗi đồng bộ" kèm lý do
        const c = classify(e); const temp = e.status === 429 || (isUncertain(e) && !/Chưa kết nối Google/.test(e.message));
        if (e.status === 429) cooldown.until = Date.now() + 60000;
        const msg = temp ? (e.status === 429 ? 'Google giới hạn tốc độ (429) — tự thử lại sau 1 phút' : 'Mất kết nối tới Google — tự thử lại: ' + e.message) : c.msg;
        if (ctx.dest && (e.status === 403 || e.status === 404)) { // lỗi của RIÊNG Team này: tạm dừng nơi ghi của Team, giữ đơn trong hàng chờ, không retry liên tục
          saveO27Settings(db, mode, { paused: `${c.msg} — cấp quyền rồi bấm Tiếp tục`, last_error: `${now()} — ${c.msg}` }, ctx.dest);
          markQueued(ctx, id, c.msg, Date.now()); results.push({ orderId: id, status: 'pending', message: c.msg, teamError: true }); log(db, id, 'sync', false, c.msg); break;
        }
        const st = markQueued(ctx, id, msg, temp ? (e.status === 429 ? cooldown.until : null) : undefined);
        results.push({ orderId: id, status: st, message: msg }); log(db, id, 'sync', false, msg);
      }
    }
    return results;
  });
}

const cooldown = { until: 0 };
export const syncCooldown = cooldown;
// Ghi nhận đơn chưa ghi được: retryAt khác undefined → "Chờ đồng bộ" (tự thử lại); undefined → "Lỗi đồng bộ"
function markQueued(ctx, orderId, msg, retryAt) {
  const { db, mode, tpl } = ctx; const cfg = o27Settings(db, mode, ctx.dest);
  ensureItems(db, [orderId], tpl);
  let st = retryAt === undefined ? 'error' : 'pending';
  tx(db, () => {
    for (const it of db.prepare('SELECT id, order_id FROM o27_items WHERE order_id = ? AND deleted_at IS NULL').all(orderId)) {
      const r = rec(db, cfg, it.id);
      if (r && ['synced', 'writing', 'verify'].includes(r.synchronization_status)) continue; // không đụng tới dòng đã/đang ghi
      const n = (r?.retry_count || 0) + (st === 'pending' ? 1 : 0);
      const giveUp = st === 'pending' && n > MAX_RETRIES;
      upsert(db, cfg, tpl, it, { synchronization_status: giveUp ? 'error' : st, last_error: msg, retry_count: n,
        next_attempt_at: st === 'pending' && !giveUp ? (typeof retryAt === 'number' ? new Date(retryAt).toISOString() : backoff(n)) : null });
      if (giveUp) st = 'error';
    }
  });
  return st;
}

// Đồng bộ thủ công (người dùng bấm Đồng bộ): đưa đơn vào hàng chờ; bộ chạy nền ghi lần lượt, tôn trọng hạn mức Google
export function queueOrders(ctx, orderIds) {
  const { db, mode, tpl } = ctx; const cfg = o27Settings(db, mode, ctx.dest);
  if (!cfg.confirmed_at) throw new Error('Cần xác nhận nơi ghi trong cửa sổ Xem trước');
  ensureItems(db, orderIds, tpl);
  let n = 0;
  tx(db, () => {
    for (const id of orderIds) {
      let any = false;
      for (const it of db.prepare('SELECT id, order_id FROM o27_items WHERE order_id = ? AND deleted_at IS NULL').all(id)) {
        const r = rec(db, cfg, it.id);
        if (r && ['synced', 'writing', 'verify'].includes(r.synchronization_status)) continue;
        upsert(db, cfg, tpl, it, { synchronization_status: 'pending', next_attempt_at: now(), retry_count: 0, last_error: null }); any = true;
      }
      if (any) n++;
    }
  });
  return n;
}

async function syncOne(ctx, orderId, { auto }) {
  const { db, mode, tpl } = ctx; const cfg = o27Settings(db, mode, ctx.dest); const sheets = io(ctx.sheets, cfg, tpl);
  ensureItems(db, [orderId], tpl);
  const items = db.prepare('SELECT id, order_id, pos FROM o27_items WHERE order_id = ? AND deleted_at IS NULL ORDER BY pos, id').all(orderId);
  // 1) Lần trước không chắc kết quả → xác minh trước, KHÔNG ghi lại vội
  const uncertain = items.map(i => ({ i, r: rec(db, cfg, i.id) })).filter(x => ['verify', 'writing'].includes(x.r?.synchronization_status));
  if (uncertain.length) {
    const planned = uncertain.map(x => JSON.parse(x.r.verification_data || '{}').planned).filter(Boolean);
    let outcome;
    try { outcome = planned.length ? await checkPlanned(sheets, cfg, planned) : 'empty'; }
    catch (e) { for (const x of uncertain) upsert(db, cfg, tpl, x.i, { synchronization_status: 'verify', next_attempt_at: backoff(x.r.retry_count), retry_count: x.r.retry_count + 1, last_error: 'Chưa xác minh được: ' + e.message }); return { orderId, status: 'verify', message: 'Chưa xác minh được kết quả lần ghi trước — sẽ thử lại' }; }
    if (outcome === 'match') { finishSynced(db, cfg, tpl, uncertain.map(x => ({ item: x.i, ver: JSON.parse(x.r.verification_data) }))); log(db, orderId, 'verify', true, 'Lần ghi trước đã thành công (xác minh sau timeout)'); return { orderId, status: 'synced', message: 'Đã xác minh: lần ghi trước đã thành công' }; }
    if (outcome === 'mixed') { for (const x of uncertain) upsert(db, cfg, tpl, x.i, { synchronization_status: 'review', last_error: 'Không xác định chắc chắn kết quả lần ghi trước — kiểm tra SAN PM bằng tay' }); log(db, orderId, 'verify', false, 'Kết quả không rõ → cần kiểm tra'); return { orderId, status: 'review', message: 'Cần kiểm tra bằng tay' }; }
    for (const x of uncertain) upsert(db, cfg, tpl, x.i, { synchronization_status: 'pending', destination_row_number: null, last_error: 'Lần ghi trước chưa được áp dụng — ghi lại' });
  }
  // 2) Lập kế hoạch với dữ liệu mới đọc (kiểm tra lại ngay trước khi ghi)
  const { plans, state } = await plan(ctx, [orderId], { forWrite: true });
  const p = plans[0];
  if (p.skip) return { orderId, status: 'synced', message: p.skip };
  if (p.global) { // chưa đủ điều kiện ghi chung (chưa kết nối/chưa xác nhận/tạm dừng): không đánh dấu đơn là lỗi
    if (auto) for (const it of p.items) { const r = rec(db, cfg, it.itemId); if (r) upsert(db, cfg, tpl, { id: it.itemId, order_id: orderId }, { synchronization_status: r.synchronization_status === 'verify' ? 'verify' : 'pending', next_attempt_at: backoff(Math.min(6, r.retry_count + 1)), retry_count: r.retry_count + 1, last_error: p.blocking.join('; ') }); }
    return { orderId, status: 'blocked', message: p.blocking.join('; ') };
  }
  if (p.blocking.length) {
    const st = p.blockKind === 'duplicate' ? 'duplicate' : p.blockKind === 'review' ? 'review' : 'error';
    const msg = p.blocking.join('; ');
    // Lỗi chung (chưa kết nối/chưa xác nhận…) với tự động → giữ hàng đợi, thử lại sau
    const keep = false; // lỗi riêng của đơn → hiện "Lỗi đồng bộ" kèm lý do (sửa xong bấm Đồng bộ lại)
    for (const it of p.items) { const r = rec(db, cfg, it.itemId); upsert(db, cfg, tpl, { id: it.itemId, order_id: orderId }, { synchronization_status: keep ? 'pending' : st, last_error: msg, next_attempt_at: keep ? backoff(r?.retry_count || 3) : null, retry_count: (r?.retry_count || 0) + (keep ? 1 : 0) }); }
    log(db, orderId, 'sync', false, msg);
    if (/tiêu đề SAN PM đã thay đổi|bị đổi tên|Không tìm thấy worksheet/.test(msg)) saveO27Settings(db, mode, { paused: 'Cấu trúc SAN PM thay đổi — đọc lại mẫu rồi bỏ tạm dừng', last_error: msg }, ctx.dest);
    return { orderId, status: st, message: msg, plan: p };
  }
  // 3) Ghi (một batchUpdate = nguyên tử)
  const requests = []; const planned = [];
  const maxRow = Math.max(...p.items.map(i => i.row));
  if (maxRow > state.rowCount) requests.push({ insertDimension: { range: { sheetId: state.sheetId, dimension: 'ROWS', startIndex: state.rowCount, endIndex: maxRow }, inheritFromBefore: true } });
  for (const it of p.items) {
    const cells = {};
    for (const c of it.cells.filter(c => c.category === 'write')) {
      const cd = cellValueToSheet(c.value); cells[c.letter] = cd;
      requests.push({ updateCells: { range: { sheetId: state.sheetId, startRowIndex: it.row - 1, endRowIndex: it.row, startColumnIndex: colIndex(c.letter), endColumnIndex: colIndex(c.letter) + 1 },
        rows: [{ values: [cd] }], fields: cellFields(cd) } });
    }
    planned.push({ itemId: it.itemId, row: it.row, cells });
  }
  const vals = listRows(db, mode, tpl, { orderIds: [orderId], dest: ctx.dest })[0];
  const written = { tracking: vals.tracking, label: vals.label, id_pm: vals.id_pm };
  tx(db, () => { for (const pl of planned) upsert(db, cfg, tpl, { id: pl.itemId, order_id: orderId }, { synchronization_status: 'writing', destination_row_number: pl.row, verification_data: JSON.stringify({ planned: pl, written, at: now() }), last_error: null, template_version: tpl.version }); });
  try {
    await sheets.batchUpdate(requests);
  } catch (e) {
    if (isUncertain(e)) { // có thể Google đã ghi → lần sau XÁC MINH trước
      for (const pl of planned) { const r = rec(db, cfg, pl.itemId); upsert(db, cfg, tpl, { id: pl.itemId, order_id: orderId }, { synchronization_status: 'verify', next_attempt_at: backoff(0), retry_count: (r?.retry_count || 0) + 1, last_error: 'Mất phản hồi từ Google (' + e.message + ') — sẽ xác minh trước khi ghi lại' }); }
      log(db, orderId, 'write', false, 'Không chắc kết quả: ' + e.message, planned.map(x => x.row));
      return { orderId, status: 'verify', message: 'Mất phản hồi từ Google — sẽ xác minh rồi mới ghi lại' };
    }
    const c = classify(e);
    if (ctx.dest && (e.status === 403 || e.status === 404)) {
      for (const pl of planned) upsert(db, cfg, tpl, { id: pl.itemId, order_id: orderId }, { synchronization_status: 'pending', destination_row_number: null, next_attempt_at: now(), last_error: c.msg });
      saveO27Settings(db, mode, { paused: `${c.msg} — cấp quyền rồi bấm Tiếp tục`, last_error: `${now()} — ${c.msg}` }, ctx.dest);
      log(db, orderId, 'write', false, c.msg); return { orderId, status: 'pending', message: c.msg, teamError: true };
    }
    for (const pl of planned) { const r = rec(db, cfg, pl.itemId); const n = (r?.retry_count || 0) + 1; const giveUp = !c.retry || n > MAX_RETRIES;
      upsert(db, cfg, tpl, { id: pl.itemId, order_id: orderId }, { synchronization_status: giveUp && c.status === 'pending' ? 'error' : c.status, destination_row_number: null, retry_count: n, next_attempt_at: giveUp ? null : backoff(n), last_error: c.msg }); }
    saveO27Settings(db, mode, { last_error: `${now()} — ${c.msg}` }, ctx.dest);
    log(db, orderId, 'write', false, c.msg);
    return { orderId, status: c.status, message: c.msg };
  }
  // 4) Đọc lại để xác minh
  let outcome;
  try { outcome = await checkPlanned(sheets, cfg, planned); } catch (e) { outcome = 'unknown'; }
  if (outcome === 'match') {
    finishSynced(db, cfg, tpl, planned.map(pl => ({ item: { id: pl.itemId, order_id: orderId }, ver: { planned: pl, written } })));
    saveO27Settings(db, mode, { last_success: now() }, ctx.dest);
    log(db, orderId, 'write', true, `Đã ghi ${planned.length} dòng`, planned.map(x => x.row));
    return { orderId, status: 'synced', rows: planned.map(x => x.row), message: `Đã ghi dòng ${planned.map(x => x.row).join(', ')}` };
  }
  for (const pl of planned) upsert(db, cfg, tpl, { id: pl.itemId, order_id: orderId }, { synchronization_status: outcome === 'unknown' ? 'verify' : 'review', next_attempt_at: backoff(0), last_error: outcome === 'unknown' ? 'Đã ghi nhưng chưa đọc lại được — sẽ xác minh' : 'Đọc lại không khớp dữ liệu đã ghi — kiểm tra SAN PM' });
  log(db, orderId, 'write', false, 'Xác minh sau khi ghi: ' + outcome, planned.map(x => x.row));
  return { orderId, status: outcome === 'unknown' ? 'verify' : 'review', message: 'Xác minh sau khi ghi chưa khớp' };
}

function finishSynced(db, cfg, tpl, list) {
  tx(db, () => { for (const { item, ver } of list) upsert(db, cfg, tpl, item, { synchronization_status: 'synced', destination_row_number: ver.planned.row, synchronization_timestamp: now(), next_attempt_at: null, last_error: null, verification_data: JSON.stringify(ver) }); });
}

// ---------- Hàng đợi tự động ----------
export function enqueueNew(ctx) {
  const { db, mode, tpl } = ctx; const cfg = o27Settings(db, mode, ctx.dest);
  if (!cfg.auto_sync || !cfg.confirmed_at || !cfg.activation_at || cfg.paused) return 0;
  // Chỉ đơn tạo SAU thời điểm kích hoạt (không tự đồng bộ đơn lịch sử)
  const rc = routeClause(db, cfg);
  const ids = db.prepare(`SELECT o.id FROM orders o WHERE o.deleted_at IS NULL AND o.created_at >= ? AND o.tracking <> '' AND NOT EXISTS (SELECT 1 FROM o27_sync s WHERE s.local_order_id = o.id AND s.destination_spreadsheet_id = ? AND s.destination_worksheet_gid = ? AND s.module_name = ?)${rc.sql}`)
    .all(cfg.new_only ? cfg.activation_at : '0000', cfg.spreadsheet_id, cfg.gid, MODULE, ...rc.args).map(r => r.id);
  if (!ids.length) return 0;
  ensureItems(db, ids, tpl);
  tx(db, () => { for (const id of ids) for (const it of db.prepare('SELECT id, order_id FROM o27_items WHERE order_id = ? AND deleted_at IS NULL').all(id)) upsert(db, cfg, tpl, it, { synchronization_status: 'pending', next_attempt_at: now() }); });
  return ids.length;
}
export async function workerTick(ctx) {
  const { db, mode } = ctx; const cfg = o27Settings(db, mode, ctx.dest);
  if (cfg.paused) return [];
  enqueueNew(ctx);
  if (!cfg.confirmed_at) return [];
  if (cooldown.until > Date.now()) return [];
  // Hàng chờ chỉ gồm đơn người dùng đã bấm đồng bộ, đơn tự động (khi bật) và lần ghi cần xác minh
  const due = db.prepare(`SELECT s.local_order_id id, MIN(COALESCE(x.sale_date, o.sale_date, o.date)) d, MIN(o.stt) stt FROM o27_sync s JOIN orders o ON o.id = s.local_order_id LEFT JOIN o27_orders x ON x.order_id = o.id
    WHERE s.destination_spreadsheet_id = ? AND s.destination_worksheet_gid = ? AND s.module_name = ? AND s.synchronization_status IN ('pending','verify','writing') AND (s.next_attempt_at IS NULL OR s.next_attempt_at <= ?)${routeClause(db, cfg).sql}
    GROUP BY s.local_order_id ORDER BY d, stt LIMIT 10`).all(cfg.spreadsheet_id, cfg.gid, MODULE, now(), ...routeClause(db, cfg).args).map(r => r.id);
  if (!due.length) return [];
  return syncOrders(ctx, due, { auto: true });
}

// Đặt lại đơn lỗi/cần kiểm tra để đồng bộ lại
export function requeue(ctx, orderIds) {
  const { db, mode, tpl } = ctx; const cfg = o27Settings(db, mode, ctx.dest);
  tx(db, () => { for (const id of orderIds) for (const it of db.prepare('SELECT id, order_id FROM o27_items WHERE order_id = ? AND deleted_at IS NULL').all(id)) { const r = rec(db, cfg, it.id); if (!r || ['error', 'review', 'duplicate', 'pending'].includes(r.synchronization_status)) upsert(db, cfg, tpl, it, { synchronization_status: 'pending', next_attempt_at: now(), retry_count: 0 }); } });
}

// ---------- Tìm dòng trên SAN PM theo danh tính đơn (dòng có thể đã bị sắp xếp/chèn) ----------
export async function locate(ctx, orderId) {
  const { db, mode, tpl } = ctx; const cfg = o27Settings(db, mode, ctx.dest); const sheets = io(ctx.sheets, cfg, tpl);
  const recs = db.prepare(`SELECT * FROM o27_sync WHERE local_order_id = ? AND destination_spreadsheet_id = ? AND destination_worksheet_gid = ? AND synchronization_status = 'synced' ORDER BY local_order_item_id`).all(orderId, cfg.spreadsheet_id, cfg.gid);
  if (!recs.length) throw new Error('Đơn chưa được đồng bộ lên SAN PM');
  const ver = JSON.parse(recs[0].verification_data || '{}');
  const key = normTracking(ver.written?.tracking || ver.written?.id_pm);
  const state = await readState(sheets, cfg, tpl);
  const rows = [...(state.byTracking.get(key) || [])].sort((a, b) => a - b);
  if (!rows.length) return { found: false, message: `Không còn thấy tracking ${key} trên SAN PM (dòng có thể đã bị xoá/sửa)` };
  if (rows.length === recs.length) tx(db, () => recs.forEach((r, i) => db.prepare('UPDATE o27_sync SET destination_row_number = ?, updated_at = ? WHERE id = ?').run(rows[i], now(), r.id)));
  return { found: true, rows, url: sheets.url(cfg.gid, rows[0]), moved: rows[0] !== recs[0].destination_row_number };
}

// ---------- Nhãn cập nhật: xem trước + cập nhật F / Y / Tracking (AK) sau khi xác nhận ----------
export async function labelUpdatePreview(ctx, orderId) {
  const { db, mode, tpl } = ctx; const cfg = o27Settings(db, mode, ctx.dest); const sheets = io(ctx.sheets, cfg, tpl);
  const recs = db.prepare(`SELECT * FROM o27_sync WHERE local_order_id = ? AND destination_spreadsheet_id = ? AND destination_worksheet_gid = ? AND synchronization_status = 'synced' ORDER BY local_order_item_id`).all(orderId, cfg.spreadsheet_id, cfg.gid);
  if (!recs.length) throw new Error('Đơn chưa được đồng bộ lên SAN PM');
  const ver = JSON.parse(recs[0].verification_data || '{}').written || {};
  const cur = listRows(db, mode, tpl, { orderIds: [orderId], dest: ctx.dest })[0];
  const state = await readState(sheets, cfg, tpl);
  const rows = [...(state.byTracking.get(normTracking(ver.tracking || ver.id_pm)) || [])].sort((a, b) => a - b);
  const warnings = [];
  if (!rows.length) warnings.push('Không tìm thấy dòng có tracking cũ trên SAN PM — không thể cập nhật tự động');
  if (rows.length && rows.length !== recs.length) warnings.push(`Số dòng tìm thấy (${rows.length}) khác số dòng đã đồng bộ (${recs.length}) — kiểm tra bằng tay`);
  const statusT = rows.map(r => state.col.T[r - 2]).filter(Boolean);
  if (statusT.length) warnings.push(`Đơn đang có Trạng Thái trên SAN PM: ${[...new Set(statusT)].join(', ')} — có thể đã gửi đi in/đã đi đơn`);
  const cells = [];
  if (cfg.f_source === 'tracking' && (ver.id_pm || '') !== cur.id_pm) cells.push({ letter: 'F', header: tpl.columns[5].header, old: ver.id_pm || '', next: cur.id_pm });
  if ((ver.label || '') !== cur.label) cells.push({ letter: 'Y', header: tpl.columns[24].header, old: ver.label || '', next: cur.label });
  const TK = COL_BY_KEY.tracking; if ((ver.tracking || '') !== cur.tracking) cells.push({ letter: TK.letter, header: tpl.columns[TK.index]?.header || TK.header, old: ver.tracking || '', next: cur.tracking });
  return { orderId, stt: cur.stt, rows, cells, oldTracking: ver.tracking, newTracking: cur.tracking, oldLabel: ver.label, newLabel: cur.label,
    dependent: ['W Key / H ID Order: do bảng tự sinh (theo ID POSHMARK) — ứng dụng không ghi', 'Không đổi sản phẩm, design, earning, trạng thái, thông tin người bán'], warnings, canApply: rows.length > 0 && rows.length === recs.length && cells.length > 0 };
}
export async function labelUpdateApply(ctx, orderId) {
  const { db, mode, tpl } = ctx; const cfg = o27Settings(db, mode, ctx.dest); const sheets = io(ctx.sheets, cfg, tpl);
  return serialize(`${cfg.spreadsheet_id}:${cfg.gid}`, async () => {
    const gb = globalBlockers(ctx, cfg, tpl, { forWrite: true }); if (gb.length) throw new Error(gb.join('; '));
    const pv = await labelUpdatePreview(ctx, orderId);
    if (!pv.canApply) throw new Error('Không cập nhật được: ' + (pv.warnings.join('; ') || 'không có thay đổi'));
    const state = await readState(sheets, cfg, tpl);
    const requests = []; const planned = [];
    for (const row of pv.rows) {
      const cells = {};
      for (const c of pv.cells) { const cd = cellValueToSheet(c.letter === 'Y' ? { link: c.next } : { str: c.next }); cells[c.letter] = cd;
        requests.push({ updateCells: { range: { sheetId: state.sheetId, startRowIndex: row - 1, endRowIndex: row, startColumnIndex: colIndex(c.letter), endColumnIndex: colIndex(c.letter) + 1 }, rows: [{ values: [cd] }], fields: cellFields(cd) } }); }
      planned.push({ row, cells });
    }
    await sheets.batchUpdate(requests);
    if (await checkPlanned(sheets, cfg, planned) !== 'match') throw new Error('Đã gửi cập nhật nhưng đọc lại chưa khớp — kiểm tra SAN PM');
    const cur = listRows(db, mode, tpl, { orderIds: [orderId], dest: ctx.dest })[0];
    tx(db, () => { for (const r of db.prepare("SELECT * FROM o27_sync WHERE local_order_id = ? AND destination_spreadsheet_id = ? AND synchronization_status = 'synced'").all(orderId, cfg.spreadsheet_id)) {
      const v = JSON.parse(r.verification_data || '{}'); v.written = { tracking: cur.tracking, label: cur.label, id_pm: cur.id_pm }; v.labelUpdatedAt = now();
      db.prepare('UPDATE o27_sync SET verification_data = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(v), now(), r.id); } });
    log(db, orderId, 'label-update', true, `Cập nhật ${pv.cells.map(c => c.letter).join(', ')} ở dòng ${pv.rows.join(', ')}`, pv.rows);
    return { ok: true, rows: pv.rows, cells: pv.cells.map(c => c.letter) };
  });
}

export function stats(db, mode, dest) {
  const cfg = o27Settings(db, mode, dest);
  const q = s => db.prepare(`SELECT COUNT(DISTINCT local_order_id) c FROM o27_sync WHERE destination_spreadsheet_id = ? AND destination_worksheet_gid = ? AND synchronization_status IN (${s.map(() => '?').join(',')})`).get(cfg.spreadsheet_id, cfg.gid, ...s).c;
  const nextAt = db.prepare(`SELECT MIN(next_attempt_at) t FROM o27_sync WHERE destination_spreadsheet_id = ? AND destination_worksheet_gid = ? AND synchronization_status = 'pending'`).get(cfg.spreadsheet_id, cfg.gid).t;
  const lastPendErr = db.prepare(`SELECT last_error e FROM o27_sync WHERE destination_spreadsheet_id = ? AND destination_worksheet_gid = ? AND synchronization_status = 'pending' AND last_error IS NOT NULL ORDER BY updated_at DESC LIMIT 1`).get(cfg.spreadsheet_id, cfg.gid)?.e || null;
  return { synced: q(['synced']), pending: q(['pending', 'writing', 'verify']), failed: q(['error']), review: q(['review', 'duplicate']),
    queue: { nextAt, reason: lastPendErr, cooldownUntil: cooldown.until > Date.now() ? new Date(cooldown.until).toISOString() : null },
    log: db.prepare('SELECT * FROM o27_sync_log ORDER BY id DESC LIMIT 50').all() };
}
export { isoToSerial, COLS };

// ---------- Chuẩn hoá cột Y (Label) đã có: link Drive → =HYPERLINK("<link>","PDF"), chữ đỏ đậm, căn giữa; cột rộng 70px ----------
// Chỉ đụng tới ô cột Y có link http(s) (giữ nguyên URL gốc, không đổi quyền Drive); không đổi nền/viền; không đụng cột khác.
export const LABEL_COL_WIDTH = 70;
export async function normalizeLabelColumn(ctx, { apply = false } = {}) {
  const { db, mode, tpl } = ctx; const cfg = o27Settings(db, mode, ctx.dest); const sheets = io(ctx.sheets, cfg, tpl);
  return serialize(`${cfg.spreadsheet_id}:${cfg.gid}`, async () => {
    const state = await readState(sheets, cfg, tpl);
    const yi = colIndex('Y');
    const g = await sheets.gridData(`${quote(cfg.sheet_name)}!Y1:Y${state.rowCount}`,
      'sheets(data(rowData(values(userEnteredValue,textFormatRuns,hyperlink,userEnteredFormat(textFormat,horizontalAlignment))),columnMetadata(pixelSize)))');
    const data = g.sheets[0].data[0]; const rowsData = data.rowData || [];
    const width = data.columnMetadata?.[0]?.pixelSize ?? null;
    const changes = [];
    rowsData.forEach((rw, i) => {
      const row = i + 1; if (row === 1) return; // dòng tiêu đề
      const v = rw.values?.[0]; if (!v) return;
      const url = labelUrlOf(v); if (!url) return; // ô không phải link → giữ nguyên
      const want = labelFormula(url); const f = v.userEnteredFormat || {}; const tf = f.textFormat || {};
      const c = tf.foregroundColorStyle?.rgbColor || tf.foregroundColor || {};
      const red = Math.abs((c.red || 0) - 200 / 255) < 0.01 && Math.abs((c.green || 0) - 30 / 255) < 0.01 && Math.abs((c.blue || 0) - 30 / 255) < 0.01;
      const ok = v.userEnteredValue?.formulaValue === want && tf.bold === true && red && f.horizontalAlignment === 'CENTER' && !(v.textFormatRuns || []).length;
      if (!ok) changes.push({ row, url, from: v.userEnteredValue?.formulaValue || v.userEnteredValue?.stringValue || '' });
    });
    const prot = state.protectedRanges.filter(pr => !pr.warningOnly && pr.requestingUserCanEdit !== true);
    const hitProt = r => prot.some(pr => { const p = pr.range; return (r - 1) < (p.endRowIndex ?? 1e9) && r > (p.startRowIndex ?? 0) && py < (p.endColumnIndex ?? 1e9) && py + 1 > (p.startColumnIndex ?? 0); });
    const py = state.physOf(yi);
    const blocked = changes.filter(x => hitProt(x.row)); const todo = changes.filter(x => !hitProt(x.row));
    const res = { width, widthChange: width !== LABEL_COL_WIDTH, changes: todo.length, rows: todo.map(x => x.row), blocked: blocked.map(x => x.row), applied: false };
    if (!apply || (!todo.length && !res.widthChange)) return res;
    const requests = todo.map(x => ({ updateCells: { range: { sheetId: state.sheetId, startRowIndex: x.row - 1, endRowIndex: x.row, startColumnIndex: yi, endColumnIndex: yi + 1 },
      rows: [{ values: [{ userEnteredValue: { formulaValue: labelFormula(x.url) }, userEnteredFormat: LABEL_FORMAT }] }], fields: LABEL_FIELDS } }));
    if (res.widthChange) requests.push({ updateDimensionProperties: { range: { sheetId: state.sheetId, dimension: 'COLUMNS', startIndex: yi, endIndex: yi + 1 }, properties: { pixelSize: LABEL_COL_WIDTH }, fields: 'pixelSize' } });
    await sheets.batchUpdate(requests);
    // Đọc lại: URL thật trong từng ô phải giữ nguyên
    const back = await sheets.gridData(`${quote(cfg.sheet_name)}!Y1:Y${state.rowCount}`, 'sheets(data(rowData(values(userEnteredValue))))');
    const br = back.sheets[0].data[0].rowData || [];
    res.verified = todo.every(x => br[x.row - 1]?.values?.[0]?.userEnteredValue?.formulaValue === labelFormula(x.url));
    res.applied = true;
    log(db, null, 'label-format', res.verified, `Chuẩn hoá cột Y: ${todo.length} ô → HYPERLINK "PDF"${res.widthChange ? `, độ rộng ${width}→${LABEL_COL_WIDTH}px` : ''}`, todo.map(x => x.row));
    return res;
  });
}

// ---------- Mockup MT cho dòng ĐÃ đồng bộ: chỉ ghi ô AB khi còn trống (không đồng bộ lại cả đơn, không tạo dòng mới) ----------
export async function fillMockupCells(ctx, orderIds) {
  const { db, mode, tpl } = ctx; const cfg = o27Settings(db, mode, ctx.dest); const sheets = io(ctx.sheets, cfg, tpl);
  if (!orderIds.length) return [];
  const gb = globalBlockers(ctx, cfg, tpl, { forWrite: true });
  if (gb.length) return [{ blocked: gb.join('; ') }];
  const ci = colIndex('AB');
  const setM = (id, f) => { const k = Object.keys(f); db.prepare(`UPDATE mockups SET ${k.map(x => `${x} = @${x}`).join(', ')}, updated_at = @u WHERE id = @id`).run({ ...f, u: now(), id }); };
  return serialize(`${cfg.spreadsheet_id}:${cfg.gid}`, async () => {
    const cand = db.prepare(`SELECT m.id, m.order_id, m.item_id, m.mockup_front_drive_url url, i.mockup_mt manual, s.destination_row_number row, o.tracking
      FROM mockups m JOIN o27_items i ON i.id = m.item_id AND i.deleted_at IS NULL JOIN orders o ON o.id = m.order_id
      JOIN o27_sync s ON s.local_order_item_id = m.item_id AND s.destination_spreadsheet_id = ? AND s.destination_worksheet_gid = ? AND s.module_name = ? AND s.synchronization_status = 'synced'
      WHERE m.order_id IN (${orderIds.map(() => '?').join(',')}) AND m.mockup_front_upload_status = 'uploaded' AND m.sheet_status = ''`).all(cfg.spreadsheet_id, cfg.gid, MODULE, ...orderIds);
    if (!cand.length) return [];
    const out = [];
    if (tpl.columns[ci]?.formula || protectedLetters(tpl).has('AB')) { for (const c of cand) setM(c.id, { sheet_status: 'review', sheet_error: 'Cột AB có công thức hoặc được bảo vệ — không ghi' }); return out; }
    for (const c of cand) if (c.manual) { setM(c.id, { sheet_status: 'seller_filled', sheet_error: null }); out.push({ id: c.id, status: 'seller_filled' }); }
    const todo = cand.filter(c => !c.manual); if (!todo.length) return out;
    const state = await readState(sheets, cfg, tpl);
    // Xác định đúng dòng: dòng đã ghi phải còn mang tracking của đơn (dòng có thể đã bị chèn/sắp xếp lại)
    const target = [];
    for (const c of todo) {
      const rows = state.byTracking.get(normTracking(c.tracking)) || new Set();
      let row = rows.has(c.row) ? c.row : null;
      if (!row) {
        const nItems = db.prepare("SELECT COUNT(*) n FROM o27_sync WHERE local_order_id = ? AND destination_spreadsheet_id = ? AND synchronization_status = 'synced'").get(c.order_id, cfg.spreadsheet_id).n;
        if (nItems === 1 && rows.size === 1) row = [...rows][0];
      }
      if (!row) { setM(c.id, { sheet_status: 'review', sheet_error: 'Không xác định chắc chắn dòng của đơn trên SAN PM (theo tracking)' }); out.push({ id: c.id, status: 'review' }); continue; }
      target.push({ ...c, row });
    }
    if (!target.length) return out;
    const r1 = Math.min(...target.map(t => t.row)), r2 = Math.max(...target.map(t => t.row));
    const g = await sheets.gridData(`${quote(cfg.sheet_name)}!AB${r1}:AB${r2}`, 'sheets(data(rowData(values(userEnteredValue,formattedValue,textFormatRuns,hyperlink))))');
    const cur = g.sheets[0].data[0].rowData || [];
    const requests = []; const writing = [];
    for (const t of target) {
      const v = cur[t.row - r1]?.values?.[0];
      const has = v && (v.userEnteredValue || (v.formattedValue ?? '') !== '');
      if (has) { // đã có dữ liệu: của ứng dụng (cùng link) → xong; của người bán → giữ nguyên
        const mine = labelUrlOf(v) === t.url;
        setM(t.id, { sheet_status: mine ? 'written' : 'seller_filled', sheet_row: t.row, sheet_error: null }); out.push({ id: t.id, status: mine ? 'written' : 'seller_filled' }); continue;
      }
      requests.push({ updateCells: { range: { sheetId: state.sheetId, startRowIndex: t.row - 1, endRowIndex: t.row, startColumnIndex: ci, endColumnIndex: ci + 1 },
        rows: [{ values: [{ userEnteredValue: { stringValue: t.url } }] }], fields: 'userEnteredValue' } }); // link Drive gốc
      writing.push(t);
    }
    if (!requests.length) return out;
    try { await sheets.batchUpdate(requests); }
    catch (e) {
      if (e.status === 429) cooldown.until = Date.now() + 60000;
      for (const t of writing) setM(t.id, { sheet_status: isUncertain(e) || e.status === 429 ? '' : 'error', sheet_error: e.message.slice(0, 300) });
      log(db, writing[0].order_id, 'mockup', false, 'Ghi Mockup MT (AB) lỗi: ' + e.message); return out;
    }
    const back = await readRows(sheets, cfg, writing.map(t => t.row)).catch(() => null);
    for (const t of writing) {
      const ok = back ? back.get(t.row)?.[ci]?.userEnteredValue?.stringValue === t.url : true;
      setM(t.id, { sheet_status: ok ? 'written' : 'review', sheet_row: t.row, sheet_error: ok ? null : 'Đọc lại ô AB không khớp — kiểm tra SAN PM' });
      out.push({ id: t.id, status: ok ? 'written' : 'review', row: t.row });
    }
    log(db, writing[0].order_id, 'mockup', true, `Ghi Mockup MT (AB) dòng ${writing.map(t => t.row).join(', ')}`, writing.map(t => t.row));
    return out;
  });
}
// Đơn có Mockup đã upload nhưng ô AB chưa xử lý (dòng đã đồng bộ) — để nhịp nền ghi tiếp
export function mockupFillDue(db, mode, limit = 5, dest) {
  const cfg = o27Settings(db, mode, dest);
  return db.prepare(`SELECT DISTINCT m.order_id id FROM mockups m JOIN o27_sync s ON s.local_order_item_id = m.item_id AND s.destination_spreadsheet_id = ? AND s.destination_worksheet_gid = ? AND s.synchronization_status = 'synced'
    WHERE m.mockup_front_upload_status = 'uploaded' AND m.sheet_status = '' AND (m.sheet_error IS NULL OR m.updated_at <= ?) LIMIT ?`).all(cfg.spreadsheet_id, cfg.gid, new Date(Date.now() - 60000).toISOString(), limit).map(r => r.id);
}

// ---------- Bổ sung ô còn trống của dòng ĐÃ đồng bộ (vd. Size J sau khi đọc được size từ email) ----------
// Chỉ ghi ô đang TRỐNG trên SAN PM, đúng dòng (F khớp tracking), không đụng ô khác; ô người bán đã nhập → giữ nguyên.
export const BLANK_FILL_LETTERS = ['J'];
export function blankFillDue(db, mode, letters = BLANK_FILL_LETTERS, limit = 20, dest) {
  const cfg = o27Settings(db, mode, dest);
  const recs = db.prepare(`SELECT s.local_order_id oid, s.local_order_item_id iid, s.verification_data v FROM o27_sync s JOIN o27_items i ON i.id = s.local_order_item_id AND i.deleted_at IS NULL
    WHERE s.destination_spreadsheet_id = ? AND s.destination_worksheet_gid = ? AND s.module_name = ? AND s.synchronization_status = 'synced'`).all(cfg.spreadsheet_id, cfg.gid, MODULE);
  const out = new Set();
  for (const r of recs) {
    const v = JSON.parse(r.v || '{}'); const it = db.prepare('SELECT size FROM o27_items WHERE id = ?').get(r.iid);
    for (const L of letters) if (L === 'J' && it.size && !v.planned?.cells?.J && !v.filled?.J) out.add(r.oid);
    if (out.size >= limit) break;
  }
  return [...out];
}
export async function fillSyncedBlanks(ctx, orderIds, letters = BLANK_FILL_LETTERS) {
  const { db, mode, tpl } = ctx; const cfg = o27Settings(db, mode, ctx.dest); const sheets = io(ctx.sheets, cfg, tpl);
  if (!orderIds.length) return [];
  const gb = globalBlockers(ctx, cfg, tpl, { forWrite: true }); if (gb.length) return [{ blocked: gb.join('; ') }];
  return serialize(`${cfg.spreadsheet_id}:${cfg.gid}`, async () => {
    const recs = db.prepare(`SELECT s.*, o.tracking FROM o27_sync s JOIN orders o ON o.id = s.local_order_id WHERE s.local_order_id IN (${orderIds.map(() => '?').join(',')})
      AND s.destination_spreadsheet_id = ? AND s.destination_worksheet_gid = ? AND s.module_name = ? AND s.synchronization_status = 'synced'`).all(...orderIds, cfg.spreadsheet_id, cfg.gid, MODULE);
    const plans = [];
    for (const r of recs) {
      const v = JSON.parse(r.verification_data || '{}');
      const vals = businessValues(attachMockup(db, { ...dbRow(db, r.local_order_item_id) }), cfg);
      const cells = cellPlan(vals, tpl, cfg).cells.filter(c => letters.includes(c.letter) && c.category === 'write' && !v.planned?.cells?.[c.letter] && !v.filled?.[c.letter]);
      if (cells.length) plans.push({ r, v, cells });
    }
    if (!plans.length) return [];
    const state = await readState(sheets, cfg, tpl);
    const mark = (p, L, how) => { p.v.filled = { ...(p.v.filled || {}), [L]: how }; db.prepare('UPDATE o27_sync SET verification_data = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(p.v), now(), p.r.id); };
    const targets = [];
    for (const p of plans) {
      const row = p.r.destination_row_number;
      if (!row || normTracking(state.col.F[row - 2]) !== normTracking(p.r.tracking)) { for (const c of p.cells) mark(p, c.letter, 'review'); continue; } // dòng không còn mang đúng tracking → không ghi
      for (const c of p.cells) {
        const cur = String(state.col[c.letter]?.[row - 2] ?? '').trim();
        if (cur) { mark(p, c.letter, cur === String(c.display) ? 'written' : 'seller_filled'); continue; }
        targets.push({ p, c, row });
      }
    }
    if (!targets.length) return [];
    await sheets.batchUpdate(targets.map(t => { const cd = cellValueToSheet(t.c.value); const ci = colIndex(t.c.letter);
      return { updateCells: { range: { sheetId: state.sheetId, startRowIndex: t.row - 1, endRowIndex: t.row, startColumnIndex: ci, endColumnIndex: ci + 1 }, rows: [{ values: [cd] }], fields: cellFields(cd) } }; }));
    const back = await readRows(sheets, cfg, targets.map(t => t.row));
    const out = [];
    for (const t of targets) {
      const ok = sameValue(cellValueToSheet(t.c.value).userEnteredValue, back.get(t.row)?.[colIndex(t.c.letter)]?.userEnteredValue);
      mark(t.p, t.c.letter, ok ? 'written' : 'review'); out.push({ orderId: t.p.r.local_order_id, row: t.row, letter: t.c.letter, value: t.c.display, ok });
    }
    log(db, out[0].orderId, 'fill-blank', out.every(x => x.ok), `Bổ sung ô trống: ${out.map(x => `${x.letter}${x.row}=${x.value}`).join(', ')}`, out.map(x => x.row));
    return out;
  });
}
