// Dữ liệu Order 2027: đơn (dùng chung bảng orders — không tạo đơn trùng) + dòng sản phẩm (o27_items)
// + ánh xạ sang cột A:AM của SAN PM + kiểm tra đầy đủ thông tin (KHÔNG chặn đồng bộ).
import { getSetting, setSetting, tx } from '../db.js';
import { COLS, COL_BY_KEY, COL_BY_LETTER } from './template.js';
import { isoToSerial } from './a1.js';
import { fmtDateBy, parseDateBy } from './fmt.js';
import { IMAGE_LETTERS } from './layout.js';

export const datePattern = tpl => tpl?.columns?.[1]?.cellFormat?.numberFormat?.pattern || 'dd/mm/yyyy';
// Khớp giá trị với dropdown: đúng nguyên văn, hoặc chỉ khác hoa/thường/khoảng trắng → dùng đúng giá trị của dropdown
export function matchOption(v, options) {
  if (!options?.length || v === null || v === undefined || v === '') return null;
  const s = String(v); if (options.map(String).includes(s)) return s;
  const n = x => String(x).toLowerCase().replace(/\s+/g, ' ').trim();
  const hit = options.filter(o => n(o) === n(s));
  return hit.length === 1 ? String(hit[0]) : null;
}

const now = () => new Date().toISOString();
export const PROD_SPREADSHEET_ID = '12q2KlPcqShNxfxfTOrQsPOqON-mFBGs3AjYNKE6h7hI';
export const DEMO_SPREADSHEET_ID = 'DEMO-FAKE-SAN-PM';

export function defaultO27(mode) {
  return { spreadsheet_id: mode === 'live' ? PROD_SPREADSHEET_ID : DEMO_SPREADSHEET_ID, sheet_name: 'SAN PM', gid: 0,
    auto_sync: false, new_only: true, activation_at: null, confirmed_at: null, confirmed_dest: null,
    date_fallback: false, f_source: 'tracking', default_qty: null, paused: null, last_success: null, last_error: null };
}
// dest: nơi ghi của một Team (Multi-Team) — cùng engine, cấu hình riêng; không có dest = nơi ghi Order 2027 hiện tại
const DEST_KEYS = ['spreadsheet_id', 'gid', 'sheet_name', 'auto_sync', 'new_only', 'activation_at', 'confirmed_at', 'confirmed_dest', 'paused', 'last_success', 'last_error', 'team_value', 'team_id'];
export function o27Settings(db, mode, dest) {
  const base = { ...defaultO27(mode), ...getSetting(db, 'o27', {}) };
  if (!dest) return base;
  const out = { ...base }; for (const k of DEST_KEYS) out[k] = dest[k] ?? null;
  out.gid = Number(dest.gid); out.new_only = true; out.dest = dest;
  return out;
}
export function saveO27Settings(db, mode, patch, dest) {
  if (dest) { dest.save(patch); Object.assign(dest, patch); return o27Settings(db, mode, dest); }
  const next = { ...o27Settings(db, mode), ...patch }; setSetting(db, 'o27', next); return next;
}

const ITEM_FIELDS = ['loai_ao', 'size', 'so_mat', 'color', 'qty', 'phi_phat_sinh', 'trang_thai', 'cong_nghe', 'nha_in', 'design_mt', 'design_ms', 'mockup_mt', 'mockup_ms', 'image_mt', 'image_ms', 'variant'];
export const EDITABLE = new Set([...ITEM_FIELDS, 'date', 'team', 'seller', 'acc_name', 'buyer_id', 'earning', 'tracking']);
const DROPDOWN_LETTERS = ['C', 'D', 'I', 'J', 'K', 'L', 'T', 'U', 'V'];

// Size trong email ("US XXL", "US S SKU: D016"…) → giá trị dropdown Size của SAN PM; không chắc → null
export function sizeFromEmail(raw, opts) {
  if (!opts?.length) return null;
  let s = String(raw || '').replace(/\s+SKU\b.*$/i, '').replace(/^(US|EU|UK)\s+/i, '').trim();
  if (!s) return null;
  const hit = matchOption(s, opts); if (hit) return hit;
  const m = s.toUpperCase().match(/^(X{2,5})L$/); // XXL → 2XL, XXXL → 3XL…
  if (m) return matchOption(`${m[1].length}XL`, opts);
  return null;
}

// Gợi ý sản phẩm từ email (tên + size) → dòng sản phẩm; chỉ điền Size khi khớp dropdown
function itemsFromHints(hints, sizeOptions) {
  const groups = new Map();
  for (const h of hints || []) { const k = `${h.title}|${h.size}`; groups.set(k, { ...h, count: (groups.get(k)?.count || 0) + 1 }); }
  return [...groups.values()].map(g => {
    return { size: sizeFromEmail(g.size, sizeOptions), qty: g.count, hint: `${g.title} · Size: ${g.size}` };
  });
}

export function ensureItems(db, orderIds, tpl) {
  const sizeOpts = tpl?.columns?.[COL_BY_LETTER.J.index]?.validation?.values;
  const get = db.prepare('SELECT COUNT(*) c FROM o27_items WHERE order_id = ? AND deleted_at IS NULL');
  const ins = db.prepare('INSERT INTO o27_items(order_id, pos, size, qty, hint, created_at, updated_at) VALUES (?,?,?,?,?,?,?)');
  tx(db, () => {
    for (const id of orderIds) {
      const o = db.prepare('SELECT item_hints FROM orders WHERE id = ?').get(id);
      let hints = []; try { hints = JSON.parse(o?.item_hints || '[]'); } catch { /* bỏ qua */ }
      if (get.get(id).c) {
        // Dòng tự tạo khi chưa có gợi ý từ email, chưa ai sửa, chưa đồng bộ → thay bằng dòng theo gợi ý
        if (!hints.length) continue;
        const its = db.prepare('SELECT * FROM o27_items WHERE order_id = ? AND deleted_at IS NULL').all(id);
        // Size trống → điền từ email (khớp dropdown Size thật của SAN PM); không bao giờ ghi đè size đã có.
        // Áp dụng cả dòng đã đồng bộ: ô J trên SAN PM được bổ sung riêng nếu còn trống (fillSyncedBlanks).
        if (sizeOpts?.length) for (const it of its) {
          if (it.size || !it.hint) continue;
          const m = it.hint.match(/· Size: (.+)$/); const s = m && sizeFromEmail(m[1], sizeOpts);
          if (s) db.prepare('UPDATE o27_items SET size = ? WHERE id = ?').run(s, it.id);
        }
        const blank = its.length === 1 && !its[0].hint && ITEM_FIELDS.every(k => its[0][k] === null || its[0][k] === '') && its[0].created_at === its[0].updated_at
          && !db.prepare('SELECT 1 FROM o27_sync WHERE local_order_item_id = ?').get(its[0].id);
        if (!blank) continue;
        db.prepare('DELETE FROM o27_items WHERE id = ?').run(its[0].id);
      }
      const items = hints.length ? itemsFromHints(hints, sizeOpts) : [{ size: null, qty: null, hint: null }]; // không có chi tiết → 1 dòng chưa đủ thông tin
      items.forEach((it, i) => ins.run(id, i + 1, it.size, it.qty, it.hint, now(), now()));
    }
  });
}

export const teamValue = raw => { const t = String(raw || '').trim(); if (!t) return ''; return /^team\s/i.test(t) ? t : `Team ${t}`; }; // không thêm "Team" hai lần
export const normTracking = t => String(t || '').replace(/\s+/g, '');

const ROW_SQL = `SELECT i.*, o.stt, o.date AS recv_date, o.sale_date AS email_sale_date, o.team AS o_team, o.seller AS o_seller, o.acc_name, o.buyer_id, o.earning, o.tracking, o.label_url,
  o.marketplace_order_id, o.created_at AS order_created_at, o.account_id, a.team AS a_team, a.seller AS a_seller,
  x.team AS x_team, x.seller AS x_seller, x.sale_date AS x_sale_date,
  (SELECT COUNT(*) FROM label_versions lv WHERE lv.order_id = o.id) AS label_versions,
  (SELECT lv.tracking FROM label_versions lv WHERE lv.order_id = o.id AND lv.active = 1 ORDER BY version DESC LIMIT 1) AS label_tracking,
  (SELECT MIN(i2.pos * 100000 + i2.id) FROM o27_items i2 WHERE i2.order_id = o.id AND i2.deleted_at IS NULL) AS first_key,
  (SELECT m.id FROM mockups m WHERE m.item_id = i.id ORDER BY (m.mockup_front_upload_status = 'uploaded') DESC, m.id LIMIT 1) AS mk_id
  FROM o27_items i JOIN orders o ON o.id = i.order_id LEFT JOIN accounts a ON a.id = o.account_id LEFT JOIN o27_orders x ON x.order_id = o.id
  WHERE i.deleted_at IS NULL AND o.deleted_at IS NULL`;

// Giá trị nghiệp vụ của một dòng (theo key cột)
// Ảnh Mockup MT đã upload Drive cho dòng sản phẩm (tự động từ email); ô người bán nhập luôn được ưu tiên
export function attachMockup(db, r) {
  if (r.mk_url !== undefined) return r;
  const m = db.prepare("SELECT * FROM mockups WHERE item_id = ? ORDER BY (mockup_front_upload_status = 'uploaded') DESC, id LIMIT 1").get(r.id);
  r.mk = m || null; r.mk_url = m?.mockup_front_upload_status === 'uploaded' ? m.mockup_front_drive_url : '';
  return r;
}
export function businessValues(r, cfg) {
  const first = r.first_key === r.pos * 100000 + r.id;
  const date = r.x_sale_date || r.email_sale_date || (cfg.date_fallback ? r.recv_date : '') || '';
  const trk = normTracking(r.tracking);
  return {
    month: date ? Number(date.slice(5, 7)) : null,
    date, team: r.x_team ?? (cfg.team_value || teamValue(r.o_team || r.a_team)), seller: r.x_seller ?? (r.o_seller || r.a_seller || ''), acc_name: r.acc_name || '',
    id_pm: cfg.f_source === 'order_id' ? (r.marketplace_order_id || '') : trk, buyer_id: r.buyer_id || '',
    loai_ao: r.loai_ao || '', size: r.size || '', so_mat: r.so_mat || '', color: r.color || '',
    qty: r.qty ?? (cfg.default_qty ? Number(cfg.default_qty) : null), earning: first ? r.earning ?? null : null, phi_phat_sinh: r.phi_phat_sinh ?? null,
    trang_thai: r.trang_thai || '', cong_nghe: r.cong_nghe || '', nha_in: r.nha_in || '', label: r.label_url || '',
    design_mt: r.design_mt || '', design_ms: r.design_ms || '', mockup_mt: r.mockup_mt || r.mk_url || '', _mockupAuto: !r.mockup_mt && !!r.mk_url, mockup_ms: r.mockup_ms || '', image_mt: r.image_mt || '', image_ms: r.image_ms || '',
    variant: r.variant || '', tracking: trk, _first: first,
    _dateSource: r.x_sale_date ? 'nhập tay' : r.email_sale_date ? 'Order Date trong email' : date ? 'ngày nhận email (dự phòng)' : '',
  };
}

// Cột được bảo vệ (không chỉ cảnh báo) phủ toàn bộ vùng dữ liệu (từ dòng 2 trở đi) → ứng dụng không ghi
export function protectedLetters(tpl) {
  const out = new Set();
  // vùng bảo vệ theo cột THẬT; tpl.layout.phys (nếu có) cho biết cột logic nằm ở cột thật nào
  const phys = tpl.layout?.phys; const hi = phys ? Math.max(COLS.length, ...phys.filter(x => x !== null).map(x => x + 1)) : COLS.length;
  for (const p of tpl.protectedRanges || []) {
    const r = p.range || {}; if (p.warningOnly || p.canEdit) continue; // vùng bảo vệ mà tài khoản đang kết nối ĐƯỢC sửa → không chặn
    if ((r.startRowIndex ?? 0) > 1 || (r.endRowIndex !== undefined && r.endRowIndex < 1000)) continue;
    for (let c = r.startColumnIndex ?? 0; c < (r.endColumnIndex ?? hi) && c < hi; c++) { const i = phys ? phys.indexOf(c) : c; if (i >= 0 && i < COLS.length) out.add(COLS[i].letter); }
  }
  return out;
}

// Kiểm tra theo mẫu: cột nào được ghi, giá trị nào hợp lệ với dropdown, thiếu gì (không chặn)
export function cellPlan(vals, tpl, cfg) {
  const cells = [], missing = [], warnings = [];
  const prot = protectedLetters(tpl);
  for (const c of COLS) {
    const tc = tpl.columns[c.index] || {};
    const header = tc.header || c.header;
    const required = /\(\*\)/.test(header);
    const hasFormula = !!tc.formula;
    let role = c.role;
    if (hasFormula && role !== 'auto') role = 'formula-col'; // bảng có công thức ở cột này → giữ nguyên
    if (IMAGE_LETTERS.has(c.letter)) { cells.push({ letter: c.letter, key: c.key, header, category: hasFormula ? 'formula' : 'auto', note: 'Cột hiển thị ảnh (công thức trên Google Sheets) — ứng dụng không ghi' }); continue; }
    if (prot.has(c.letter) && !hasFormula) { cells.push({ letter: c.letter, key: c.key, header, category: 'auto', note: 'Cột được bảo vệ trên Google Sheets (tự động/Apps Script) — ứng dụng không ghi' }); continue; }
    if (role === 'sheet' && !hasFormula) { cells.push({ letter: c.letter, key: c.key, header, category: 'auto', note: 'Người bán điền trên SAN PM — ứng dụng không ghi' }); continue; }
    if (role === 'auto' || role === 'formula-col' || role === 'sheet') { cells.push({ letter: c.letter, key: c.key, header, category: hasFormula ? 'formula' : 'auto', note: hasFormula ? `Giữ công thức: ${String(tc.formula.text).slice(0, 80)}` : 'Tự động trên Google Sheets / Apps Script — ứng dụng không ghi' }); continue; }
    if (role === 'month') {
      const v = vals.month;
      cells.push(v ? { letter: c.letter, key: c.key, header, category: 'write', value: { num: v }, display: String(v), source: 'Tính từ cột B' } : { letter: c.letter, key: c.key, header, category: 'empty', note: 'Không có ngày → để trống' });
      continue;
    }
    let v = vals[c.key];
    const empty = v === null || v === undefined || v === '';
    const msOptional = ['design_ms', 'mockup_ms', 'image_ms'].includes(c.key) && vals.so_mat !== '2';
    const notFirst = c.key === 'earning' && !vals._first;
    if (empty) {
      if (notFirst) cells.push({ letter: c.letter, key: c.key, header, category: 'empty', note: 'Earning chỉ ghi ở dòng đầu của đơn' });
      else if (required && !msOptional) { missing.push(header.replace(/\s*\(\*\).*$/, '')); cells.push({ letter: c.letter, key: c.key, header, category: 'missing', note: 'Thiếu — để trống cho người bán nhập' }); }
      else cells.push({ letter: c.letter, key: c.key, header, category: 'empty', note: c.key === 'phi_phat_sinh' ? 'Dành cho bộ phận fulfill' : 'Để trống' });
      continue;
    }
    const dv = tc.validation;
    if (DROPDOWN_LETTERS.includes(c.letter) && dv?.values?.length) {
      // Team: thử "Team <tên>" và "<tên>" — dropdown của SAN PM là chuẩn
      const cands = c.key === 'team' ? [v, String(v).replace(/^team\s+/i, '')] : [v];
      const m = cands.map(x => matchOption(x, dv.values)).find(Boolean);
      if (m) v = m;
    }
    if (DROPDOWN_LETTERS.includes(c.letter) && dv?.values?.length && !dv.values.map(String).includes(String(v))) {
      warnings.push(`${c.letter} (${header}): "${v}" không có trong dropdown của SAN PM — để trống`);
      if (required) missing.push(header.replace(/\s*\(\*\).*$/, ''));
      cells.push({ letter: c.letter, key: c.key, header, category: 'invalid', note: `"${v}" không khớp dropdown — không ghi` });
      continue;
    }
    let value, display = String(v);
    if (c.key === 'date') { value = { num: isoToSerial(v), numberFormat: dateNumberFormat(tpl) }; display = fmtDateBy(v, datePattern(tpl)); }
    else if (['qty', 'earning', 'phi_phat_sinh'].includes(c.key)) { value = { num: Number(v) }; display = c.key === 'earning' ? Number(v).toFixed(2) : String(v); }
    else if (c.key === 'so_mat' && /^\d+$/.test(String(v))) value = { num: Number(v) };
    else if (c.key === 'label') value = { link: v };
    else if (c.key === 'mockup_mt' && vals._mockupAuto) value = { link: v, text: 'Mockup', color: 'blue' };
    else value = { str: String(v) };
    const source = { date: vals._dateSource, team: 'Tài khoản nguồn', seller: 'Tài khoản nguồn', acc_name: 'Tài khoản nguồn', id_pm: cfg.f_source === 'order_id' ? 'Poshmark Order ID' : 'Tracking (mã vạch nhãn)',
      buyer_id: 'Email Poshmark', earning: 'Your Earnings (email)', label: 'Drive (nhãn đã tải lên)', tracking: 'Tracking (mã vạch nhãn)', ...(vals._mockupAuto ? { mockup_mt: 'Drive (ảnh sản phẩm trong email)' } : {}) }[c.key] || 'Nhập trong Order 2027';
    cells.push({ letter: c.letter, key: c.key, header, category: 'write', value, display, source });
  }
  return { cells, missing: [...new Set(missing)], warnings };
}

// Cột Y (Label): =HYPERLINK("<link Drive>","PDF") — chữ PDF đỏ #C81E1E, in đậm, căn giữa; giữ nguyên màu nền/viền
const RED = { red: 200 / 255, green: 30 / 255, blue: 30 / 255 };
export const LABEL_FORMAT = { textFormat: { foregroundColor: RED, foregroundColorStyle: { rgbColor: RED }, bold: true, underline: false }, horizontalAlignment: 'CENTER' };
const BLUE = { red: 26 / 255, green: 115 / 255, blue: 232 / 255 }; // #1A73E8 (Mockup)
export const MOCKUP_FORMAT = { textFormat: { foregroundColor: BLUE, foregroundColorStyle: { rgbColor: BLUE }, bold: true, underline: false }, horizontalAlignment: 'CENTER' };
export const mockupFormula = url => `=HYPERLINK("${String(url).replace(/"/g, '""')}","Mockup")`;
export const LABEL_FIELDS = 'userEnteredValue,textFormatRuns,userEnteredFormat.textFormat.foregroundColor,userEnteredFormat.textFormat.foregroundColorStyle,userEnteredFormat.textFormat.bold,userEnteredFormat.textFormat.underline,userEnteredFormat.horizontalAlignment';
export const labelFormula = url => `=HYPERLINK("${String(url).replace(/"/g, '""')}","PDF")`;
// Lấy URL thật từ ô Label: công thức HYPERLINK, link trong chữ, hoặc URL dạng chữ
export function labelUrlOf(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    const f = v.userEnteredValue?.formulaValue ?? v.formulaValue;
    if (f) return labelUrlOf(f);
    const run = (v.textFormatRuns || []).find(r => r.format?.link?.uri); if (run) return run.format.link.uri;
    if (v.hyperlink) return v.hyperlink;
    return labelUrlOf(v.userEnteredValue?.stringValue ?? v.stringValue ?? '');
  }
  const s = String(v).trim();
  const m = s.match(/^=\s*HYPERLINK\s*\(\s*"((?:[^"]|"")*)"/i); if (m) return m[1].replace(/""/g, '"');
  return /^https?:\/\//i.test(s) ? s : '';
}
// Khoá chống trùng của nhãn: ID file Google Drive (hoặc chính URL)
export function labelKey(url) {
  const u = labelUrlOf(url) || String(url || ''); if (!u) return '';
  const m = u.match(/\/d\/([\w-]{10,})/) || u.match(/[?&]id=([\w-]{10,})/); return m ? 'drive:' + m[1] : u.trim();
}
export const cellFields = cd => (cd.userEnteredFormat?.textFormat ? LABEL_FIELDS : cd.userEnteredFormat?.numberFormat ? 'userEnteredValue,userEnteredFormat.numberFormat' : 'userEnteredValue');
// Ngày ghi kèm ĐÚNG định dạng ngày của cột B trên file (chỉ numberFormat — không đổi màu/viền/font) → không bao giờ hiện số serial
// kể cả khi ô đích bị mất định dạng ngày (vd. SAN PM Team Thảo dòng 3).
export function dateNumberFormat(tpl) {
  const nf = tpl?.columns?.[1]?.cellFormat?.numberFormat;
  return nf && /DATE/.test(nf.type || '') && nf.pattern ? { type: nf.type, pattern: nf.pattern } : { type: 'DATE', pattern: 'dd"/"mm"/"yyyy' };
}

export function cellValueToSheet(value) {
  if ('num' in value) return value.numberFormat ? { userEnteredValue: { numberValue: value.num }, userEnteredFormat: { numberFormat: value.numberFormat } } : { userEnteredValue: { numberValue: value.num } };
  // Label / Mockup: ghi NGUYÊN link Drive gốc (không rút gọn thành "PDF"/"Mockup", không đổi định dạng ô)
  if ('link' in value) return { userEnteredValue: { stringValue: String(value.link) } };
  return { userEnteredValue: { stringValue: value.str } }; // stringValue: không bao giờ bị hiểu là công thức/số (giữ số 0 đầu, không dạng 9.4E+21)
}

const SYNC_LABEL = { pending: 'Chờ đồng bộ', writing: 'Chờ đồng bộ', verify: 'Chờ đồng bộ', synced: 'Đã đồng bộ', error: 'Lỗi đồng bộ', duplicate: 'Trùng đơn', review: 'Cần kiểm tra', label_updated: 'Label cập nhật' };
export const syncLabel = s => SYNC_LABEL[s] || 'Chưa đồng bộ';

export function listRows(db, mode, tpl, { orderIds, dest } = {}) {
  const cfg = o27Settings(db, mode, dest);
  const ids = orderIds || db.prepare('SELECT id FROM orders WHERE deleted_at IS NULL').all().map(r => r.id);
  ensureItems(db, ids, tpl);
  const rows = orderIds ? ids.flatMap(id => db.prepare(`${ROW_SQL} AND o.id = ? ORDER BY i.pos, i.id`).all(id)) : db.prepare(`${ROW_SQL} ORDER BY o.stt, i.pos, i.id`).all();
  const syncs = new Map(db.prepare('SELECT * FROM o27_sync WHERE destination_spreadsheet_id = ? AND destination_worksheet_gid = ? AND module_name = ?').all(cfg.spreadsheet_id, cfg.gid, 'ORDER_2027').map(s => [s.local_order_item_id, s]));
  const trkCount = new Map(); for (const r of db.prepare("SELECT tracking, COUNT(*) c FROM orders WHERE deleted_at IS NULL AND tracking <> '' GROUP BY tracking").all()) trkCount.set(normTracking(r.tracking), r.c);
  const teamOpts = tpl.columns?.[2]?.validation?.values;
  return rows.map(r => {
    attachMockup(db, r);
    const vals = businessValues(r, cfg);
    // Hiện Team đúng như dropdown của SAN PM (vd. "NovaX" thay vì "Team NovaX")
    if (vals.team && teamOpts?.length) { const m = [vals.team, vals.team.replace(/^team\s+/i, '')].map(x => matchOption(x, teamOpts)).find(Boolean); if (m) vals.team = m; }
    const plan = cellPlan(vals, tpl, cfg);
    const s = syncs.get(r.id);
    let status = s?.synchronization_status || null;
    const ver = s?.verification_data ? JSON.parse(s.verification_data) : null;
    if (status === 'synced' && ver?.written && ((ver.written.tracking ?? '') !== vals.tracking || (ver.written.label ?? '') !== vals.label)) status = 'label_updated';
    const warnings = [...plan.warnings];
    if (r.label_tracking && normTracking(r.label_tracking) !== vals.tracking) warnings.push('Tracking của đơn khác tracking trên nhãn đang dùng');
    if ((trkCount.get(vals.tracking) || 0) > 1) warnings.push('Tracking này có ở nhiều đơn cục bộ');
    return {
      id: r.id, order_id: r.order_id, stt: r.stt, pos: r.pos, first: vals._first, hint: r.hint, label_versions: r.label_versions, marketplace_order_id: r.marketplace_order_id,
      created_at: r.order_created_at,
      ...Object.fromEntries(COLS.map(c => [c.key, c.role === 'auto' || c.role === 'sheet' ? null : vals[c.key] ?? null])),
      sync: { status, label: syncLabel(status), row: s?.destination_row_number || null, error: s?.last_error || null, at: s?.synchronization_timestamp || null, retries: s?.retry_count || 0 },
      mockup: r.mk ? { id: r.mk.id, status: r.mk.mockup_front_upload_status, url: r.mk.mockup_front_drive_url || null, filename: r.mk.mockup_front_filename || null, error: r.mk.mockup_front_error || null,
        width: r.mk.width, height: r.mk.height, auto: vals._mockupAuto, sheet: r.mk.sheet_status || '', thumb: r.mk.local_path ? `/api/o27/mockups/${r.mk.id}/image` : null } : null,
      missing: plan.missing, warnings, locked: !!status && ['synced', 'label_updated', 'writing', 'verify'].includes(status),
    };
  });
}

// Sửa dòng (trước khi đồng bộ). Trường cấp đơn dùng chung với trang Order (cùng một đơn).
export function updateRows(db, mode, updates, tpl) {
  const touched = new Set();
  tx(db, () => {
    for (const u of updates) {
      const it = db.prepare('SELECT * FROM o27_items WHERE id = ? AND deleted_at IS NULL').get(Number(u.id));
      if (!it) throw new Error(`Không tìm thấy dòng #${u.id}`);
      const s = db.prepare("SELECT synchronization_status st FROM o27_sync WHERE local_order_item_id = ? AND synchronization_status IN ('synced','writing','verify')").get(it.id);
      if (s) throw new Error('Dòng đã đồng bộ lên Google Sheets — hãy sửa trực tiếp trên Google Sheets (SAN PM)');
      for (const [k, raw] of Object.entries(u.changes || {})) {
        if (!EDITABLE.has(k)) throw new Error(`Cột ${COL_BY_KEY[k]?.letter || k} không sửa được trong ứng dụng`);
        const v = normalize(k, raw, tpl);
        if (ITEM_FIELDS.includes(k)) db.prepare(`UPDATE o27_items SET ${k} = ?, updated_at = ? WHERE id = ?`).run(v, now(), it.id);
        else if (['team', 'seller', 'date'].includes(k)) {
          db.prepare('INSERT OR IGNORE INTO o27_orders(order_id, created_at, updated_at) VALUES (?,?,?)').run(it.order_id, now(), now());
          db.prepare(`UPDATE o27_orders SET ${k === 'date' ? 'sale_date' : k} = ?, updated_at = ? WHERE order_id = ?`).run(v, now(), it.order_id);
        } else {
          if (k === 'earning') { const first = db.prepare('SELECT id FROM o27_items WHERE order_id = ? AND deleted_at IS NULL ORDER BY pos, id LIMIT 1').get(it.order_id); if (first.id !== it.id) throw new Error('Earning chỉ nhập ở dòng đầu tiên của đơn'); }
          db.prepare(`UPDATE orders SET ${k} = ?, updated_at = ? WHERE id = ?`).run(v ?? (k === 'earning' ? null : ''), now(), it.order_id);
        }
      }
      touched.add(it.order_id);
    }
  });
  return [...touched];
}

export function normalize(k, raw, tpl) {
  const s = raw === null || raw === undefined ? '' : String(raw).trim();
  if (k === 'date') return parseDateBy(s, datePattern(tpl)); // theo đúng định dạng ngày của cột B trên SAN PM
  if (k === 'qty') { if (!s) return null; if (!/^\d+$/.test(s) || Number(s) < 1) throw new Error('Số lượng phải là số nguyên dương'); return Number(s); }
  if (k === 'earning' || k === 'phi_phat_sinh') { if (!s) return null; const n = Number(s.replace(/[$,\s]/g, '')); if (!isFinite(n) || n < 0) throw new Error('Phải là số (dấu chấm thập phân, không có $)'); return Math.round(n * 100) / 100; }
  if (k === 'tracking') return s.replace(/\s+/g, '');
  const L = COL_BY_KEY[k]?.letter;
  const dv = L && tpl?.columns?.[COL_BY_KEY[k].index]?.validation;
  if (s && DROPDOWN_LETTERS.includes(L) && dv?.values?.length && dv.strict) { const m = matchOption(s, dv.values); if (!m) throw new Error(`"${s}" không có trong dropdown cột ${L} của SAN PM`); return m; }
  return s;
}

export function addItem(db, orderId) {
  const max = db.prepare('SELECT COALESCE(MAX(pos),0) m FROM o27_items WHERE order_id = ? AND deleted_at IS NULL').get(orderId).m;
  return Number(db.prepare('INSERT INTO o27_items(order_id, pos, created_at, updated_at) VALUES (?,?,?,?)').run(orderId, max + 1, now(), now()).lastInsertRowid);
}
export function deleteItem(db, itemId) {
  const it = db.prepare('SELECT * FROM o27_items WHERE id = ? AND deleted_at IS NULL').get(itemId);
  if (!it) throw new Error('Không tìm thấy dòng');
  if (db.prepare('SELECT 1 FROM o27_sync WHERE local_order_item_id = ?').get(itemId)) throw new Error('Dòng đã có lịch sử đồng bộ — không xoá được');
  if (db.prepare('SELECT COUNT(*) c FROM o27_items WHERE order_id = ? AND deleted_at IS NULL').get(it.order_id).c <= 1) throw new Error('Mỗi đơn cần ít nhất một dòng');
  db.prepare('UPDATE o27_items SET deleted_at = ? WHERE id = ?').run(now(), itemId);
}
// RULE 1: cùng loại/size/màu/số mặt (và cùng design) → nên gộp một dòng
export function mergeHints(rows) {
  const out = []; const by = new Map();
  for (const r of rows) { if (!r.loai_ao) continue; const k = [r.order_id, r.loai_ao, r.size, r.color, r.so_mat, r.design_mt, r.design_ms].join('|'); if (by.has(k)) out.push({ orderId: r.order_id, items: [by.get(k), r.id] }); else by.set(k, r.id); }
  return out;
}
