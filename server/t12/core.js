// Đồng bộ MỘT CHIỀU: trang Order (cục bộ) → Google Sheets "Poshmark US T12" (A:AH).
// File này chỉ gồm hàm THUẦN (không gọi mạng/DB) để kiểm thử được: cột, tiêu đề, tìm dòng mẫu FDX,
// chống trùng, lập giá trị từng ô, và GUARD bảo vệ cột — mọi lệnh ghi phải qua guardT12Requests().
import { colIndex, colLetter, isoToSerial, serialToIso } from '../o27/a1.js';
import { COLUMNS, driveId } from '../logic.js';
import { matchOption, sizeFromEmail } from '../o27/model.js';

export const MODULE = 'ORDER_T12';
export const T12_SPREADSHEET_ID = '19Od1c5x5uKxTJwS9Bl3rKqNhyqbnp06ZSTZJyi71Srk';
export const T12_SHEET_NAME = 'Poshmark US T12';
export const T12_GID = 1406764604;
export const DEMO_T12_ID = 'DEMO-FAKE-T12';
export const NCOLS = 34; // A..AH
export const LETTERS = Array.from({ length: NCOLS }, (_, i) => colLetter(i));
// Worksheet không bao giờ được ghi dữ liệu đơn (bảo vệ thêm, phòng cấu hình sai)
export const FORBIDDEN_SHEETS = ['RULE ĐIỀN FORM', 'TỔNG HỢP', 'SAN DEPOP', 'PAYOUT PM', 'PAYOUT DP', 'BẢNG GIÁ', 'ACCOUNT', 'SAN PM'];

// ---------- CỘT ĐƯỢC BẢO VỆ (ưu tiên cao nhất) ----------
// Không bao giờ có trong bất kỳ lệnh ghi nào: không giá trị, không chuỗi rỗng, không định dạng, không công thức.
export const PROTECTED = Object.freeze(['D', 'H', 'N', 'U', 'Y', 'AD', 'AE']);
const PROTECTED_IDX = new Set(PROTECTED.map(colIndex));
export const PROTECTED_REASON = { D: 'Team — giữ nguyên giá trị có sẵn (FDx)', H: 'Mã đơn — giữ công thức', N: 'ROI — giữ công thức', U: 'Mockup MT — không đồng bộ', Y: 'Cột trống dự phòng', AD: 'Mockup — giữ công thức IMAGE', AE: 'Design — giữ công thức IMAGE' };

// Định dạng liên kết PDF ở cột Q (chỉ đặt cho ô Q mới điền; không đổi nền, không đổi cả cột)
export const LABEL_TEXT = 'PDF';
export const LABEL_COLOR = { red: 200 / 255, green: 30 / 255, blue: 30 / 255 }; // #C81E1E
export const LABEL_FIELDS = 'userEnteredValue,userEnteredFormat.textFormat.link,userEnteredFormat.textFormat.bold,userEnteredFormat.textFormat.foregroundColorStyle,userEnteredFormat.horizontalAlignment';
const ALLOWED_FIELDS = new Set(['userEnteredValue', 'userEnteredFormat.textFormat.link', 'userEnteredFormat.textFormat.bold', 'userEnteredFormat.textFormat.foregroundColorStyle', 'userEnteredFormat.horizontalAlignment']);

export class GuardError extends Error { constructor(m) { super('Chặn lệnh ghi (bảo vệ cột): ' + m); this.guard = true; } }

// Kiểm tra TẤT CẢ lệnh trước khi gửi Google API. Sai bất kỳ điều gì → ném lỗi, không gửi gì cả.
export function guardT12Requests(requests, { sheetId }) {
  if (!Array.isArray(requests) || !requests.length) throw new GuardError('không có lệnh ghi');
  for (const rq of requests) {
    const keys = Object.keys(rq || {});
    if (keys.length !== 1 || keys[0] !== 'updateCells') throw new GuardError(`chỉ cho phép updateCells (gặp: ${keys.join(',') || 'rỗng'})`);
    const u = rq.updateCells; const r = u.range || {};
    if (u.start || u.rows === undefined) throw new GuardError('phải dùng range + rows');
    if (Number(r.sheetId) !== Number(sheetId)) throw new GuardError(`sai worksheet (sheetId ${r.sheetId} ≠ ${sheetId})`);
    for (const k of ['startRowIndex', 'endRowIndex', 'startColumnIndex', 'endColumnIndex']) if (!Number.isInteger(r[k])) throw new GuardError(`thiếu ${k}`);
    if (r.startRowIndex < 1) throw new GuardError('không được ghi dòng tiêu đề');
    if (r.endRowIndex - r.startRowIndex !== 1) throw new GuardError('mỗi lệnh chỉ được ghi một dòng');
    if (r.startColumnIndex < 0 || r.endColumnIndex > NCOLS || r.endColumnIndex <= r.startColumnIndex) throw new GuardError('ngoài phạm vi A:AH');
    for (let c = r.startColumnIndex; c < r.endColumnIndex; c++) if (PROTECTED_IDX.has(c)) throw new GuardError(`chạm cột được bảo vệ ${colLetter(c)} (${PROTECTED_REASON[colLetter(c)]})`);
    const fields = String(u.fields || '');
    if (!fields || fields.includes('*')) throw new GuardError('field mask phải cụ thể (không dùng "*")');
    for (const f of fields.split(',')) if (!ALLOWED_FIELDS.has(f.trim())) throw new GuardError(`field mask không cho phép: ${f}`);
    if (!fields.split(',').includes('userEnteredValue')) throw new GuardError('thiếu userEnteredValue');
    if (fields !== 'userEnteredValue' && !(r.endColumnIndex - r.startColumnIndex === 1 && r.startColumnIndex === colIndex('Q'))) throw new GuardError('chỉ ô Q (Label) được đặt định dạng liên kết');
    if (!Array.isArray(u.rows) || u.rows.length !== 1) throw new GuardError('rows không khớp range');
    const vals = u.rows[0].values || [];
    if (vals.length !== r.endColumnIndex - r.startColumnIndex) throw new GuardError('số ô không khớp range');
    for (const v of vals) {
      const ev = v?.userEnteredValue;
      if (!ev || typeof ev !== 'object') throw new GuardError('không được gửi ô rỗng/null (sẽ xoá dữ liệu)');
      if ('formulaValue' in ev) throw new GuardError('không được ghi công thức');
      if ('stringValue' in ev && !String(ev.stringValue).trim()) throw new GuardError('không được gửi chuỗi rỗng');
      if ('numberValue' in ev && !Number.isFinite(ev.numberValue)) throw new GuardError('số không hợp lệ');
      if (!('stringValue' in ev) && !('numberValue' in ev)) throw new GuardError('kiểu giá trị không cho phép');
      if (/^(n\/a|unknown|none|null|undefined|-)$/i.test(String(ev.stringValue ?? '').trim())) throw new GuardError('giá trị giữ chỗ không được ghi');
    }
  }
  return true;
}

// ---------- Tiêu đề ----------
export const EXPECTED = COLUMNS.map(c => ({ letter: c.letter, key: c.key, title: c.title }));
export const normHeader = s => String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
// A1 thực tế là "v" (không phải "STT") → chấp nhận mọi giá trị; H1 là công thức; Y1 trống.
export function checkHeaders(row1) {
  const out = [];
  for (const c of EXPECTED) {
    const got = String(row1?.[colIndex(c.letter)] ?? '');
    if (c.letter === 'A' || c.letter === 'Y') continue;
    if (c.letter === 'H' && (got.startsWith('=') || normHeader(got) === normHeader(c.title))) continue;
    if (normHeader(got) !== normHeader(c.title)) out.push(`${c.letter}: cần "${c.title}", bảng đang là "${got.replace(/[\r\n]+/g, ' ')}"`);
  }
  return out;
}

// ---------- Phân tích bảng (giá trị đọc ở chế độ FORMULA) ----------
export const normTracking = s => String(s ?? '').replace(/\s+/g, '').trim();
const isFormula = v => typeof v === 'string' && v.startsWith('=');
const TEAM_TEMPLATE = /^fdx$/i;
// Cột dùng để biết dòng đã có dữ liệu thật: mọi cột trừ B (Month mẫu), D (Team mẫu) và các ô công thức
const CHECK_IDX = LETTERS.map((L, i) => i).filter(i => i !== colIndex('B') && i !== colIndex('D'));
export const linkIdOf = v => { if (!v) return null; const s = String(v); const m = s.match(/HYPERLINK\(\s*"([^"]+)"/i); return driveId(m ? m[1] : s); };

// rows: mảng dòng (dòng 1 = tiêu đề), qLinks: Map(row → uri liên kết thật trong ô Q), merges: [{startRowIndex,...}]
export function analyzeSheet(rows, { qLinks = new Map(), merges = [], rowCount = rows.length } = {}) {
  const g = (r, i) => { const v = rows[r - 1]?.[i]; return v === undefined || v === null ? '' : String(v); };
  let lastData = 1;
  for (let r = 2; r <= rows.length; r++) if (CHECK_IDX.some(i => { const v = g(r, i); return v.trim() && !isFormula(v); })) lastData = r;
  const merged = r => merges.some(m => r - 1 >= (m.startRowIndex ?? 0) && r - 1 < (m.endRowIndex ?? 1e9));
  const candidates = []; const skipped = [];
  for (let r = lastData + 1; r <= rowCount && candidates.length < 500; r++) {
    const team = g(r, colIndex('D'));
    if (!TEAM_TEMPLATE.test(team.trim())) { if (skipped.length < 5 && team.trim()) skipped.push({ row: r, reason: `Team "${team}" không phải dòng mẫu FDX` }); continue; }
    if (merged(r)) { skipped.push({ row: r, reason: 'có ô gộp' }); continue; }
    const missingF = ['H', 'N', 'AD', 'AE'].filter(L => !isFormula(g(r, colIndex(L))));
    candidates.push({ row: r, team, month: g(r, colIndex('B')), missingFormulas: missingF });
  }
  const add = (m, k, r) => { if (!k) return; const s = m.get(k) || new Set(); s.add(r); m.set(k, s); };
  const byTracking = new Map(), byLabel = new Map(), byAccBuyer = new Map();
  for (let r = 2; r <= rows.length; r++) {
    add(byTracking, normTracking(g(r, colIndex('AH'))), r);
    add(byLabel, linkIdOf(qLinks.get(r)) || linkIdOf(g(r, colIndex('Q'))), r);
    const f = g(r, colIndex('F')).trim().toLowerCase(), b = g(r, colIndex('G')).trim().toLowerCase();
    if (f && b) add(byAccBuyer, `${f}|${b}|${g(r, colIndex('C')).trim()}`, r);
  }
  return { lastData, candidates, skipped, byTracking, byLabel, byAccBuyer };
}

// ---------- Giá trị từng ô ----------
// dv: { L: {list:[...], strict} } — dropdown của dòng đích; locked: Set chữ cột nằm trong vùng bảo vệ mà tài khoản không sửa được
const LIST = { type: 'I', size: 'J', ff: 'R', status: 'P', seller: 'E' };
const S = v => ({ stringValue: String(v) });
const N = v => ({ numberValue: Number(v) });
export const DRIVE_URL_RE = /^https:\/\/(drive|docs)\.google\.com\//;

function sizeFor(o, opts) {
  if (o.size) {
    const hit = opts?.length ? (matchOption(o.size, opts) || sizeFromEmail(o.size, opts) || (/^(\d)XL$/i.test(o.size) ? matchOption('X'.repeat(Number(o.size[0])) + 'L', opts) : null)) : o.size;
    return { v: hit, raw: o.size };
  }
  let hints = []; try { hints = JSON.parse(o.item_hints || '[]'); } catch { /* bỏ qua */ }
  if (hints.length !== 1 || !hints[0].size) return { v: null, raw: hints.length > 1 ? 'nhiều sản phẩm' : '' };
  return { v: opts?.length ? sizeFromEmail(hints[0].size, opts) : null, raw: hints[0].size };
}

// Trả về 34 ô: { letter, title, category, uev?, display, note }
// category: write | protected | locked | formula | keep | skip | missing | review
export function cellPlanT12(o, { dv = {}, locked = new Set(), period = '', target = {} } = {}) {
  const cells = []; const missing = []; const warnings = []; const review = [];
  const opt = L => dv[L]?.list || null;
  const put = (L, c) => cells.push({ letter: L, title: EXPECTED[colIndex(L)].title || '(trống)', ...c });
  const saleIso = o.sale_date || o.date || null;
  const month = saleIso ? Number(saleIso.slice(5, 7)) : null;
  for (const col of EXPECTED) {
    const L = col.letter;
    if (PROTECTED.includes(L)) { put(L, { category: 'protected', display: '', note: PROTECTED_REASON[L] }); continue; }
    let c;
    switch (L) {
      case 'A': c = { category: 'skip', note: 'STT: Sheet chưa có một quy tắc đánh số thống nhất — để trống' }; break;
      case 'B':
        if (!month) { c = { category: 'missing', note: 'Thiếu ngày bán' }; break; }
        if (String(target.B ?? period ?? '').trim()) {
          if (Number(target.B ?? period) === month) c = { category: 'keep', display: String(month), note: `Giữ ${month} (dòng mẫu)` };
          else { c = { category: 'review', display: String(month), note: `Đơn tháng ${month} không thuộc kỳ tháng ${target.B ?? period} của Sheet` }; review.push(c.note); }
        } else c = { category: 'write', uev: N(month), display: String(month) };
        break;
      case 'C': c = saleIso ? { category: 'write', uev: N(isoToSerial(saleIso)), display: saleIso.split('-').reverse().join('/'), note: o.sale_date ? 'Ngày bán (email)' : 'Ngày ở trang Order (email không có ngày bán)' } : { category: 'missing', note: 'Thiếu ngày bán' }; break;
      case 'E': c = listCell(o.seller, opt('E'), 'Seller'); break;
      case 'F': c = o.acc_name ? { category: 'write', uev: S(o.acc_name), display: o.acc_name } : { category: 'missing', note: 'Thiếu tên acc' }; break;
      case 'G': c = o.buyer_id ? { category: 'write', uev: S(o.buyer_id), display: o.buyer_id } : { category: 'missing', note: 'Thiếu buyer username' }; break;
      case 'I': c = listCell(o.type, opt('I'), 'Type'); break;
      case 'J': { const s = sizeFor(o, opt('J')); c = s.v ? { category: 'write', uev: S(s.v), display: s.v, note: s.raw && s.raw !== s.v ? `Từ "${s.raw}"` : '' } : { category: 'missing', note: s.raw ? `Size "${s.raw}" chưa khớp dropdown — seller điền` : 'Thiếu Size — seller điền' }; break; }
      case 'K': c = o.color ? { category: 'write', uev: S(o.color), display: o.color } : { category: 'missing', note: 'Thiếu Color — seller điền' }; break;
      case 'L': c = Number.isFinite(Number(o.earning)) && o.earning !== null && o.earning !== '' ? { category: 'write', uev: N(Math.round(Number(o.earning) * 100) / 100), display: String(o.earning) } : { category: 'missing', note: 'Thiếu Earning' }; break;
      case 'M': c = { category: 'skip', note: 'Cost — seller điền' }; break;
      case 'O': c = Number.isInteger(Number(o.qty)) && Number(o.qty) >= 1 ? { category: 'write', uev: N(Number(o.qty)), display: String(o.qty) } : { category: 'missing', note: 'Thiếu SL' }; break;
      case 'P': { const v = matchOption('Chưa đi', opt('P')) || (!opt('P') ? 'Chưa đi' : null);
        c = v ? { category: 'write', uev: S(v), display: v } : { category: 'skip', note: 'Dropdown Status trên Sheet không có "Chưa đi" — để trống' };
        if (!v) warnings.push('Dropdown Status (P) không có "Chưa đi" — để trống cột P'); break; }
      case 'Q': { const id = driveId(o.label_url);
        c = id && DRIVE_URL_RE.test(o.label_url) ? { category: 'write', uev: S(LABEL_TEXT), link: o.label_url, display: 'PDF', note: o.label_url } : { category: 'missing', note: 'Chưa có label PDF trên Google Drive' }; break; }
      case 'R': c = listCell(o.ff, opt('R'), 'FF'); break;
      case 'AH': { const t = normTracking(o.tracking); c = t ? { category: 'write', uev: S(t), display: t } : { category: 'missing', note: 'Thiếu tracking' }; break; }
      default: { // S T V W X Z AA AB AC AF AG — chỉ ghi khi Web Local có dữ liệu
        const v = String(o[col.key] ?? '').trim();
        c = v ? { category: 'write', uev: S(v), display: v } : { category: 'skip', note: 'Không có dữ liệu — bỏ qua' };
      }
    }
    if (c.category === 'write' && locked.has(L)) c = { ...c, category: 'locked', uev: undefined, note: 'Vùng bảo vệ trên Sheet — tài khoản đang kết nối không có quyền sửa; seller điền' };
    if (c.category === 'missing' || (c.category === 'locked')) missing.push(EXPECTED[colIndex(L)].title);
    put(L, c);
  }
  function listCell(v, list, name) {
    if (!v) return { category: 'missing', note: `Thiếu ${name} — seller điền` };
    if (!list) return { category: 'write', uev: S(v), display: v };
    const hit = matchOption(v, list);
    if (hit) return { category: 'write', uev: S(hit), display: hit };
    warnings.push(`${name} "${v}" không có trong dropdown của Sheet — để trống`);
    return { category: 'missing', note: `"${v}" không có trong dropdown — seller điền` };
  }
  return { cells, missing: [...new Set(missing)], warnings: [...new Set(warnings)], review };
}

// Ô → lệnh updateCells (gộp các ô liền nhau thành một lệnh; ô Q riêng vì có định dạng liên kết)
export function buildRequests(sheetId, row, cells) {
  const w = cells.filter(c => c.category === 'write' && c.uev).sort((a, b) => colIndex(a.letter) - colIndex(b.letter));
  const reqs = []; let run = null;
  const flush = () => { if (run) { reqs.push({ updateCells: { range: { sheetId, startRowIndex: row - 1, endRowIndex: row, startColumnIndex: run.c0, endColumnIndex: run.c0 + run.vals.length }, rows: [{ values: run.vals }], fields: 'userEnteredValue' } }); run = null; } };
  for (const c of w) {
    const ci = colIndex(c.letter);
    if (c.link) { flush(); reqs.push({ updateCells: { range: { sheetId, startRowIndex: row - 1, endRowIndex: row, startColumnIndex: ci, endColumnIndex: ci + 1 }, rows: [{ values: [labelCell(c.link)] }], fields: LABEL_FIELDS } }); continue; }
    if (run && run.c0 + run.vals.length === ci) run.vals.push({ userEnteredValue: c.uev }); else { flush(); run = { c0: ci, vals: [{ userEnteredValue: c.uev }] }; }
  }
  flush();
  return reqs;
}
export const labelCell = url => ({ userEnteredValue: { stringValue: LABEL_TEXT }, userEnteredFormat: { textFormat: { link: { uri: url }, bold: true, foregroundColorStyle: { rgbColor: LABEL_COLOR } }, horizontalAlignment: 'CENTER' } });

// Dropdown (ONE_OF_LIST) từ dataValidation của các ô trong dòng
export function dropdownsOf(rowValues) {
  const dv = {};
  (rowValues || []).forEach((v, i) => { const d = v?.dataValidation; if (d?.condition?.type === 'ONE_OF_LIST') dv[colLetter(i)] = { list: (d.condition.values || []).map(x => String(x.userEnteredValue)), strict: !!d.strict }; });
  return dv;
}
// Liên kết thật của một ô (native hyperlink / rich text / chữ URL / công thức HYPERLINK)
export function cellLink(v) {
  if (!v) return '';
  return v.hyperlink || v.userEnteredFormat?.textFormat?.link?.uri || (v.textFormatRuns || []).map(r => r.format?.link?.uri).find(Boolean)
    || (v.userEnteredValue?.formulaValue ? (String(v.userEnteredValue.formulaValue).match(/HYPERLINK\(\s*"([^"]+)"/i) || [])[1] : '') || v.userEnteredValue?.stringValue || '';
}
export { serialToIso, colIndex };
