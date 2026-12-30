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
// U (Mockup MT) KHÔNG còn bảo vệ: được ghi URL Drive đầy đủ để công thức AD (IMAGE + REGEXEXTRACT) hiển thị ảnh.
export const PROTECTED = Object.freeze(['D', 'H', 'N', 'Y', 'AD', 'AE']);
const PROTECTED_IDX = new Set(PROTECTED.map(colIndex));
export const PROTECTED_REASON = { D: 'Team — giữ nguyên giá trị có sẵn (FDx)', H: 'Mã đơn — giữ công thức', N: 'ROI — giữ công thức', Y: 'Cột trống dự phòng', AD: 'Mockup — giữ công thức IMAGE', AE: 'Design — giữ công thức IMAGE' };

// Định dạng theo mẫu thật Q1505:Q1508 / U1505:U1508: ô chứa NGUYÊN URL Drive (stringValue) + liên kết native trỏ đúng URL đó.
// Chỉ đặt các thuộc tính trong field mask — không đổi nền, không đổi cả cột, không đổi định dạng khác.
export const LINK_BLUE = { red: 17 / 255, green: 85 / 255, blue: 204 / 255 }; // #1155CC — màu liên kết của Google Sheets (như Q1505)
export const DATE_FORMAT = Object.freeze({ type: 'DATE', pattern: 'd/m/yyyy' });
export const FIELDS = Object.freeze({
  C: 'userEnteredValue,userEnteredFormat.numberFormat',
  C_FMT: 'userEnteredFormat.numberFormat', // sửa ô ngày đã có serial đúng: chỉ đặt định dạng, không đổi giá trị
  Q: 'userEnteredValue,userEnteredFormat.textFormat.link,userEnteredFormat.textFormat.bold,userEnteredFormat.textFormat.underline,userEnteredFormat.textFormat.foregroundColorStyle,userEnteredFormat.horizontalAlignment',
  U: 'userEnteredValue,userEnteredFormat.textFormat.link',
});
const COL_FIELDS = { C: [FIELDS.C, FIELDS.C_FMT], Q: [FIELDS.Q], U: [FIELDS.U] };
export const dateCell = serial => ({ userEnteredValue: { numberValue: serial }, userEnteredFormat: { numberFormat: { ...DATE_FORMAT } } });
export const labelCell = url => ({ userEnteredValue: { stringValue: url }, userEnteredFormat: { textFormat: { link: { uri: url }, bold: false, underline: true, foregroundColorStyle: { rgbColor: LINK_BLUE } }, horizontalAlignment: 'LEFT' } });
export const mockupCell = url => ({ userEnteredValue: { stringValue: url }, userEnteredFormat: { textFormat: { link: { uri: url } } } });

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
    const single = r.endColumnIndex - r.startColumnIndex === 1 ? colLetter(r.startColumnIndex) : null;
    if (fields !== 'userEnteredValue') {
      // Định dạng chỉ cho đúng 3 ô: C (ngày), Q (Label), U (Mockup MT) — mỗi ô một field mask cố định
      if (!single || !COL_FIELDS[single]) throw new GuardError('chỉ ô C (Date), Q (Label), U (Mockup MT) được đặt định dạng');
      if (!COL_FIELDS[single].includes(fields)) throw new GuardError(`field mask không cho phép cho cột ${single}: ${fields}`);
    }
    if (!Array.isArray(u.rows) || u.rows.length !== 1) throw new GuardError('rows không khớp range');
    const vals = u.rows[0].values || [];
    if (vals.length !== r.endColumnIndex - r.startColumnIndex) throw new GuardError('số ô không khớp range');
    if (fields === FIELDS.C_FMT) {
      const nf = vals[0]?.userEnteredFormat?.numberFormat;
      if (vals[0]?.userEnteredValue !== undefined || nf?.type !== DATE_FORMAT.type || nf?.pattern !== DATE_FORMAT.pattern) throw new GuardError('chỉ được đặt định dạng ngày d/m/yyyy cho ô C');
      continue;
    }
    if (single === 'C' && fields === FIELDS.C && !Number.isFinite(vals[0]?.userEnteredValue?.numberValue)) throw new GuardError('ô ngày (C) phải là số serial ngày');
    if (fields === FIELDS.Q || fields === FIELDS.U) { // Q/U: nguyên URL Drive, liên kết trùng đúng URL hiển thị (không chữ "PDF"/"Mockup")
      const url = vals[0]?.userEnteredValue?.stringValue;
      if (!DRIVE_URL_RE.test(String(url || '')) || !driveId(url)) throw new GuardError(`ô ${single} phải chứa nguyên URL Google Drive`);
      if (vals[0]?.userEnteredFormat?.textFormat?.link?.uri !== url) throw new GuardError(`liên kết ô ${single} phải trùng URL hiển thị`);
    }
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
export function cellPlanT12(o, { dv = {}, locked = new Set(), period = '', target = {}, mockup = '' } = {}) {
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
      case 'C': c = saleIso ? { category: 'write', uev: N(isoToSerial(saleIso)), date: true, display: saleIso.split('-').reverse().join('/'), note: (o.sale_date ? 'Ngày bán (email)' : 'Ngày ở trang Order (email không có ngày bán)') + ' · định dạng d/m/yyyy' } : { category: 'missing', note: 'Thiếu ngày bán' }; break;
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
        c = id && DRIVE_URL_RE.test(o.label_url) ? { category: 'write', uev: S(o.label_url), link: o.label_url, display: o.label_url, note: 'URL Drive đầy đủ của label PDF' } : { category: 'missing', note: 'Chưa có label PDF trên Google Drive' }; break; }
      case 'U': { const u = mockupUrl(o, mockup);
        c = u.url ? { category: 'write', uev: S(u.url), link: u.url, display: u.url, note: 'URL Drive Mockup MT — AD hiển thị ảnh' }
          : { category: 'skip', mockupPending: u.pending, note: u.note }; break; }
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

// Mockup MT cho cột U: chỉ URL Google Drive có File ID (không URL tạm từ email, không base64, không IMAGE)
export function mockupUrl(o, fallback = '') {
  const vals = [o?.mockup_mt, fallback].map(x => String(x || '').trim()).filter(Boolean);
  const hit = vals.find(v => DRIVE_URL_RE.test(v) && driveId(v));
  if (hit) return { url: hit };
  if (vals.length) return { url: null, pending: false, note: 'Mockup MT không phải link Google Drive — không ghi U' };
  return { url: null, pending: true, note: 'Chưa có Mockup MT — sẽ bổ sung U khi upload xong (nếu ô còn trống)' };
}

// Một ô có định dạng riêng → lệnh riêng với field mask chính xác; ô thường gộp các ô liền nhau (chỉ userEnteredValue)
export function specialCell(c) {
  if (c.letter === 'C' && c.date) return { v: dateCell(c.uev.numberValue), fields: FIELDS.C };
  if (c.letter === 'Q' && c.link) return { v: labelCell(c.link), fields: FIELDS.Q };
  if (c.letter === 'U' && c.link) return { v: mockupCell(c.link), fields: FIELDS.U };
  return null;
}
const one = (sheetId, row, ci, v, fields) => ({ updateCells: { range: { sheetId, startRowIndex: row - 1, endRowIndex: row, startColumnIndex: ci, endColumnIndex: ci + 1 }, rows: [{ values: [v] }], fields } });
export function buildRequests(sheetId, row, cells) {
  const w = cells.filter(c => c.category === 'write' && c.uev).sort((a, b) => colIndex(a.letter) - colIndex(b.letter));
  const reqs = []; let run = null;
  const flush = () => { if (run) { reqs.push({ updateCells: { range: { sheetId, startRowIndex: row - 1, endRowIndex: row, startColumnIndex: run.c0, endColumnIndex: run.c0 + run.vals.length }, rows: [{ values: run.vals }], fields: 'userEnteredValue' } }); run = null; } };
  for (const c of w) {
    const ci = colIndex(c.letter); const sp = specialCell(c);
    if (sp) { flush(); reqs.push(one(sheetId, row, ci, sp.v, sp.fields)); continue; }
    if (run && run.c0 + run.vals.length === ci) run.vals.push({ userEnteredValue: c.uev }); else { flush(); run = { c0: ci, vals: [{ userEnteredValue: c.uev }] }; }
  }
  flush();
  return reqs;
}
// Sửa (repair) một ô: lệnh riêng cho C chỉ định dạng / Q label / U mockup
export const repairRequest = (sheetId, row, letter, url) => letter === 'L' ? one(sheetId, row, colIndex('L'), { userEnteredValue: { numberValue: url } }, 'userEnteredValue')
  : letter === 'C' ? one(sheetId, row, colIndex('C'), { userEnteredFormat: { numberFormat: { ...DATE_FORMAT } } }, FIELDS.C_FMT)
  : one(sheetId, row, colIndex(letter), letter === 'Q' ? labelCell(url) : mockupCell(url), letter === 'Q' ? FIELDS.Q : FIELDS.U);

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
