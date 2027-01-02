// Truy cập Google Sheets: LiveSheets (API thật, chỉ Live) và FakeSheets (bảng giả lập cho Demo/test).
// Chế độ Demo LUÔN dùng FakeSheets → dữ liệu Demo không thể tới bảng tính thật.
import fs from 'node:fs';
import { gapi, tokens } from '../google.js';
import { parseRange, colLetter, quote } from './a1.js';

const SH = 'https://sheets.googleapis.com/v4/spreadsheets';
export const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
export const hasSheetsScope = (db, cid = null) => String(tokens(db, cid)?.scope || '').split(/\s+/).includes(SHEETS_SCOPE);

// Lỗi "không chắc kết quả" (mạng/timeout/5xx): yêu cầu có thể đã được Google áp dụng
export const isUncertain = e => !e.status || e.status >= 500 || e.name === 'TimeoutError' || /fetch failed|timeout|ECONN|socket/i.test(e.message || '');

// Hạn mức Google Sheets: 60 lần đọc/phút và 60 lần ghi/phút cho mỗi người dùng → giữ dưới mức đó
export const LIMIT = { read: 45, write: 45 }; const calls = { read: [], write: [] }; // dùng chung cho MỌI team/module (cùng một tài khoản Google)
export function setSheetsQuota({ read, write } = {}) { if (read > 0) LIMIT.read = Math.min(300, Number(read)); if (write > 0) LIMIT.write = Math.min(300, Number(write)); }
export const quotaUsage = () => { const t = Date.now(); return { read: calls.read.filter(x => t - x < 60000).length, write: calls.write.filter(x => t - x < 60000).length, limit: { ...LIMIT } }; };
const sleepMs = ms => new Promise(r => setTimeout(r, ms));
export const rateInfo = { waitingUntil: null };
// Hai tầng quota: theo Google Cloud Project (chung mọi connection) + theo từng Google Account (connection).
// LIMIT = giới hạn mỗi tài khoản (Admin chỉnh được); PROJECT_LIMIT = trần chung của project.
export const PROJECT_LIMIT = { read: 240, write: 240 }; const perConn = new Map();
const bucket = cid => { const k = cid || 'legacy'; if (!perConn.has(k)) perConn.set(k, { read: [], write: [] }); return perConn.get(k); };
async function takeSlot(kind, cid = null) {
  for (;;) {
    const t = Date.now(); const q = bucket(cid)[kind]; const g = calls[kind];
    while (q.length && t - q[0] >= 60000) q.shift();
    while (g.length && t - g[0] >= 60000) g.shift();
    if (q.length < LIMIT[kind] && g.length < PROJECT_LIMIT[kind]) { q.push(t); g.push(t); rateInfo.waitingUntil = null; return; }
    const head = q.length >= LIMIT[kind] ? q[0] : g[0];
    const wait = 60000 - (t - head) + 50; rateInfo.waitingUntil = new Date(t + wait).toISOString();
    await sleepMs(wait);
  }
}
export const quotaByConnection = () => { const t = Date.now(); return Object.fromEntries([...perConn.entries()].map(([k, v]) => [k, { read: v.read.filter(x => t - x < 60000).length, write: v.write.filter(x => t - x < 60000).length }])); };
export class LiveSheets {
  constructor(db, spreadsheetId, cid = null) { this.db = db; this.id = spreadsheetId; this.cid = cid; this.writes = 0; } // cid: Google connection của nơi ghi
  async call(path, opts = {}) {
    const kind = opts.method === 'POST' ? 'write' : 'read';
    for (let attempt = 0; ; attempt++) {
      await takeSlot(kind, this.cid);
      try { return await gapi(this.db, `${SH}/${encodeURIComponent(this.id)}${path}`, { ...opts, cid: this.cid, signal: AbortSignal.timeout(opts.timeout || 30000) }); }
      catch (e) {
        // 429 = Google từ chối (chưa áp dụng) → chờ rồi gửi lại an toàn, kể cả lệnh ghi
        if (e.status !== 429 || attempt >= 2) throw e;
        const wait = (e.retryAfter ? e.retryAfter * 1000 : 20000 * (attempt + 1)) + Math.floor(Math.random() * 2000); rateInfo.waitingUntil = new Date(Date.now() + wait).toISOString();
        await sleepMs(wait);
      }
    }
  }
  meta() { return this.call(`?fields=${encodeURIComponent('spreadsheetId,properties(title,timeZone,locale),sheets(properties(sheetId,title,index,gridProperties,hidden),conditionalFormats,protectedRanges,merges)')}`); }
  gridData(ranges, fields = 'sheets(properties(sheetId,title),data(startRow,startColumn,rowData(values(userEnteredValue,effectiveValue,formattedValue,note,dataValidation,userEnteredFormat,effectiveFormat,textFormatRuns)),rowMetadata(pixelSize,hiddenByUser),columnMetadata(pixelSize,hiddenByUser)))') {
    const p = new URLSearchParams({ includeGridData: 'true', fields }); for (const r of [].concat(ranges)) p.append('ranges', r);
    return this.call(`?${p}`);
  }
  values(ranges, { major = 'ROWS', render = 'FORMATTED_VALUE' } = {}) {
    const p = new URLSearchParams({ majorDimension: major, valueRenderOption: render, dateTimeRenderOption: 'SERIAL_NUMBER' }); for (const r of [].concat(ranges)) p.append('ranges', r);
    return this.call(`/values:batchGet?${p}`);
  }
  batchUpdate(requests) { this.writes++; return this.call(':batchUpdate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requests, includeSpreadsheetInResponse: false }), timeout: 45000 }); }
  url(gid, row) { return `https://docs.google.com/spreadsheets/d/${this.id}/edit#gid=${gid}${row ? `&range=A${row}` : ''}`; }
}

// ---------- Bảng tính giả lập (cùng dạng dữ liệu trả về như Google Sheets API) ----------
// ô: cells["r,c"] = { uev: {stringValue|numberValue|formulaValue}, note, dv, fmt, runs }  (r,c bắt đầu từ 0)
export class FakeSheets {
  constructor(state, file) { this.s = state; this.file = file; this.id = state.spreadsheetId; this.writes = 0; this.fail = null; this.log = []; }
  static load(file, seed) {
    if (file && fs.existsSync(file)) return new FakeSheets(JSON.parse(fs.readFileSync(file, 'utf8')), file);
    const fk = new FakeSheets(seed(), file); fk.save(); return fk;
  }
  save() { if (this.file) fs.writeFileSync(this.file, JSON.stringify(this.s), { mode: 0o600 }); }
  sheet(titleOrId) { const sh = this.s.sheets.find(x => x.title === titleOrId || x.sheetId === titleOrId); if (!sh) throw Object.assign(new Error(`Google API 400: Unable to parse range: ${titleOrId}`), { status: 400 }); return sh; }
  async meta() {
    this.check('read');
    return { spreadsheetId: this.id, properties: { title: this.s.title, timeZone: this.s.timeZone, locale: 'vi_VN' },
      sheets: this.s.sheets.map(sh => ({ properties: { sheetId: sh.sheetId, title: sh.title, index: 0, gridProperties: { rowCount: sh.rowCount, columnCount: sh.colCount, frozenRowCount: sh.frozenRows || 0, frozenColumnCount: sh.frozenCols || 0 } },
        conditionalFormats: sh.conditionalFormats || [], protectedRanges: sh.protectedRanges || [], merges: sh.merges || [] })) };
  }
  cell(sh, r, c) { return sh.cells[`${r},${c}`]; }
  // Giá trị hiển thị (mô phỏng công thức ARRAYFORMULA/MAP tràn xuống các dòng)
  display(sh, r, c) {
    const cl = this.cell(sh, r, c);
    if (cl?.uev && !('formulaValue' in cl.uev)) return 'numberValue' in cl.uev ? cl.uev.numberValue : cl.uev.stringValue ?? (cl.uev.boolValue ?? '');
    const hl = cl?.uev?.formulaValue?.match(/^=HYPERLINK\("(?:[^"]|"")*"\s*,\s*"((?:[^"]|"")*)"\)$/i); if (hl) return hl[1].replace(/""/g, '"');
    const sp = sh.spill?.[colLetter(c)];
    if (sp && r >= 1 && r < sh.rowCount) return this.spillValue(sh, sp, r);
    return '';
  }
  spillValue(sh, kind, r) {
    const get = L => { const idx = L.length === 1 ? L.charCodeAt(0) - 65 : 26 + L.charCodeAt(1) - 65; return this.display(sh, r, idx); };
    if (kind === 'code') { const i = get('I'); return i === '' ? '' : `${i}-${get('J')}-${get('K')}-${get('V')}`; }
    if (kind === 'base') { const x = get('X'); if (x === '') return ''; const p = this.s.prices?.[x]; return p ?? ''; }
    if (kind === 'fee') return 0; // MAP trả 0 cho cả các dòng trống (giống bảng thật)
    if (kind === 'total') { const o = get('O'); return o === '' ? '' : Number(o) + Number(get('P') || 0) + Number(get('Q') || 0); }
    if (kind === 'roi') { const n = get('N'), t = get('R'); return n === '' || t === '' || Number(t) === 0 ? '' : (Number(n) - Number(t)) / Number(t); }
    return '';
  }
  async gridData(ranges) {
    this.check('read');
    const out = [];
    for (const a1 of [].concat(ranges)) {
      const { title, r1, c1, r2, c2 } = parseRange(a1); const sh = this.sheet(title);
      const R2 = Math.min(r2 ?? sh.rowCount, sh.rowCount);
      const rowData = [];
      for (let r = r1 - 1; r < R2; r++) {
        const values = [];
        for (let c = c1; c <= c2; c++) {
          const cl = this.cell(sh, r, c) || {}; const d = this.display(sh, r, c);
          const v = {};
          if (cl.uev) v.userEnteredValue = cl.uev;
          if (d !== '') { v.formattedValue = String(d); v.effectiveValue = typeof d === 'number' ? { numberValue: d } : { stringValue: d }; }
          if (cl.note) v.note = cl.note; if (cl.dv) v.dataValidation = cl.dv; if (cl.fmt) { v.userEnteredFormat = cl.fmt; v.effectiveFormat = cl.fmt; } if (cl.runs) v.textFormatRuns = cl.runs;
          values.push(v);
        }
        rowData.push({ values });
      }
      out.push({ properties: { sheetId: sh.sheetId, title: sh.title }, data: [{ startRow: r1 - 1, startColumn: c1, rowData,
        rowMetadata: rowData.map((_, i) => ({ pixelSize: sh.rowHeights?.[r1 - 1 + i] || 21 })),
        columnMetadata: Array.from({ length: c2 - c1 + 1 }, (_, i) => ({ pixelSize: sh.colWidths?.[c1 + i] || 100, hiddenByUser: !!sh.hiddenCols?.includes(c1 + i) })) }] });
    }
    return { sheets: out };
  }
  async values(ranges, { major = 'ROWS', render = 'FORMATTED_VALUE' } = {}) {
    this.check('read');
    const valueRanges = [];
    for (const a1 of [].concat(ranges)) {
      const { title, r1, c1, r2, c2 } = parseRange(a1); const sh = this.sheet(title);
      const R2 = Math.min(r2 ?? sh.rowCount, sh.rowCount);
      const m = [];
      for (let r = r1 - 1; r < R2; r++) { const row = []; for (let c = c1; c <= c2; c++) { const f = render === 'FORMULA' && this.cell(sh, r, c)?.uev?.formulaValue; const d = f || this.display(sh, r, c); row.push(d === '' ? '' : typeof d === 'number' ? String(d) : d); } m.push(row); }
      const trimRow = row => { let n = row.length; while (n && row[n - 1] === '') n--; return row.slice(0, n); };
      let vals = major === 'COLUMNS' ? Array.from({ length: c2 - c1 + 1 }, (_, j) => trimRow(m.map(row => row[j]))) : m.map(trimRow);
      while (vals.length && !vals[vals.length - 1].length) vals.pop();
      valueRanges.push({ range: a1, majorDimension: major, values: vals });
    }
    return { valueRanges };
  }
  check(kind) {
    if (this.fail && (this.fail.on === kind || this.fail.on === 'any')) {
      const f = this.fail; if (!f.sticky) this.fail = null;
      if (f.applyThenFail && kind === 'write') return 'apply-then-fail';
      throw Object.assign(new Error(f.message || 'fetch failed'), { status: f.status });
    }
  }
  async batchUpdate(requests) {
    const mode = this.check('write');
    this.writes++;
    const snapshot = JSON.stringify(this.s);
    try {
      for (const rq of requests) {
        if (rq.updateCells) {
          const { range, rows, fields } = rq.updateCells; const sh = this.sheet(range.sheetId);
          for (const pr of sh.protectedRanges || []) { const p = pr.range; if (!pr.warningOnly && pr.requestingUserCanEdit !== true && range.startRowIndex < (p.endRowIndex ?? 1e9) && range.endRowIndex > (p.startRowIndex ?? 0) && range.startColumnIndex < (p.endColumnIndex ?? 1e9) && range.endColumnIndex > (p.startColumnIndex ?? 0)) throw Object.assign(new Error('Google API 400: You are trying to edit a protected cell or object.'), { status: 400 }); }
          if (range.endRowIndex > sh.rowCount) throw Object.assign(new Error('Google API 400: Range exceeds grid limits'), { status: 400 });
          rows.forEach((row, i) => row.values.forEach((v, j) => {
            const key = `${range.startRowIndex + i},${range.startColumnIndex + j}`; const cl = sh.cells[key] || (sh.cells[key] = {});
            if (fields.includes('userEnteredValue')) { if (v.userEnteredValue) cl.uev = v.userEnteredValue; else delete cl.uev; }
            if (fields.includes('textFormatRuns')) { if (v.textFormatRuns) cl.runs = v.textFormatRuns; else delete cl.runs; }
            if (fields.includes('userEnteredFormat') && v.userEnteredFormat) { const f = v.userEnteredFormat; cl.fmt = { ...(cl.fmt || {}), ...(f.horizontalAlignment ? { horizontalAlignment: f.horizontalAlignment } : {}), ...(f.numberFormat ? { numberFormat: f.numberFormat } : {}), textFormat: { ...(cl.fmt?.textFormat || {}), ...(f.textFormat || {}) } }; }
          }));
        } else if (rq.insertDimension) {
          const { range: d, inheritFromBefore } = rq.insertDimension; const sh = this.sheet(d.sheetId); const n = d.endIndex - d.startIndex;
          const next = {};
          for (const [k, v] of Object.entries(sh.cells)) { const [r, c] = k.split(',').map(Number); next[`${r >= d.startIndex ? r + n : r},${c}`] = v; }
          if (inheritFromBefore) for (let c = 0; c < sh.colCount; c++) { const src = next[`${d.startIndex - 1},${c}`]; for (let r = d.startIndex; r < d.endIndex; r++) if (src?.dv || src?.fmt) next[`${r},${c}`] = { dv: src.dv, fmt: src.fmt }; }
          sh.cells = next; sh.rowCount += n;
        } else if (rq.updateDimensionProperties) {
          const { range: d, properties } = rq.updateDimensionProperties; const sh = this.sheet(d.sheetId);
          if (d.dimension === 'COLUMNS') { sh.colWidths ||= {}; for (let c = d.startIndex; c < d.endIndex; c++) sh.colWidths[c] = properties.pixelSize; }
        } else if (rq.appendDimension) { const sh = this.sheet(rq.appendDimension.sheetId); sh.rowCount += rq.appendDimension.length; }
        else throw Object.assign(new Error('Google API 400: yêu cầu không được hỗ trợ trong bảng giả lập'), { status: 400 });
      }
    } catch (e) { this.s = JSON.parse(snapshot); throw e; } // batchUpdate là nguyên tử
    this.log.push(requests); this.save();
    if (mode === 'apply-then-fail') throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); // đã ghi nhưng mất phản hồi
    return { replies: requests.map(() => ({})) };
  }
  url(gid, row) { return `/api/o27/fake-sheet#gid=${gid}${row ? `&range=A${row}` : ''}`; }
}

// Mẫu SAN PM giả lập (dữ liệu hư cấu) — dùng cho Demo và test
export const SPEC_HEADERS = ['Month', 'Date (*) dd/mm/yyyy', 'Team (*)', 'Seller (*)', 'Tên acc (*)', 'ID POSHMARK/DEPOP (*)', 'ID Cus.(*)', 'ID Order',
  'Loại áo (*)', 'Size (*)', 'Số mặt (*)', 'Color (*)', 'Số lượng (*)', 'Earning (*)', 'Base Cost', 'handle fee', 'Phí phát sinh', 'Total cost', 'ROI',
  'Trạng Thái (*)', 'Công Nghệ IN (*)', 'Nhà in (*)', 'Key', 'Mã code', 'Label (*)', 'Design MT (*)', 'Design MS (*)', 'Mockup MT (*)', 'Mockup MS (*)',
  'Image MT (*)', 'Image MS (*)', 'Sleeve Left', 'Sleeve Right', 'Special Design', 'Variant', 'Seller note FF', 'Tracking', 'ID Pressify', 'Base Code FF'];
export function fakeSanPm({ historical = 3, rows = 300 } = {}) {
  const cells = {};
  const hdrFmt = { backgroundColor: { red: 0.8, green: 0.25, blue: 0.2 }, textFormat: { foregroundColor: { red: 1, green: 1, blue: 1 }, fontFamily: 'Arial', fontSize: 10, bold: true }, horizontalAlignment: 'CENTER', verticalAlignment: 'MIDDLE', wrapStrategy: 'WRAP' };
  SPEC_HEADERS.forEach((h, c) => { cells[`0,${c}`] = { uev: { stringValue: h }, fmt: hdrFmt }; });
  const list = vals => ({ condition: { type: 'ONE_OF_LIST', values: vals.map(v => ({ userEnteredValue: v })) }, strict: true, showCustomUi: true });
  const dv = { 2: list(['Team NovaX', 'Team Đức']), 3: list(['Thơ', 'Tứ', 'Thuận', 'Hân', 'Quy']), 8: list(['T-Shirt', 'Hoodie', 'Sweatshirt']), 9: list(['S', 'M', 'L', 'XL', '2XL']),
    10: list(['1', '2']), 11: list(['Black', 'White', 'Sand']), 19: list(['Chưa đi', 'Đã đi', 'Hoàn', 'Lỗi']), 20: list(['MKP - DTG', 'Pressify - DTF', 'MangoTee-DTF']), 21: list(['MKP', 'Pressify-DTG', 'Pressify-DTF']) };
  const fmts = { 1: { numberFormat: { type: 'DATE', pattern: 'dd/mm/yyyy' } }, 13: { numberFormat: { type: 'NUMBER', pattern: '#,##0.00' } }, 18: { numberFormat: { type: 'PERCENT', pattern: '0.00%' } } };
  for (let r = 1; r < rows; r++) { for (const [c, v] of Object.entries(dv)) cells[`${r},${c}`] = { ...(cells[`${r},${c}`] || {}), dv: v }; for (const [c, f] of Object.entries(fmts)) cells[`${r},${c}`] = { ...(cells[`${r},${c}`] || {}), fmt: f }; }
  const F = { 14: `=ARRAYFORMULA(IF(X2:X="","",IFERROR(VLOOKUP(X2:X,'BẢNG GIÁ '!$A$4:$H,5,0),"")))`, 15: '=MAP(V2:V,X2:X,LAMBDA(v,x,IF(x="",0,IFERROR(VLOOKUP(x,\'BẢNG GIÁ \'!$A$4:$H,6,0),0))))',
    17: '=ARRAYFORMULA(IF(O2:O="","",O2:O+P2:P+Q2:Q))', 18: '=ARRAYFORMULA(IF((N2:N="")+(R2:R="")+(R2:R=0),"",(N2:N-R2:R)/R2:R))', 23: '=ARRAYFORMULA(IF(I2:I="","",I2:I&"-"&J2:J&"-"&K2:K&"-"&V2:V))' };
  for (const [c, f] of Object.entries(F)) cells[`1,${c}`] = { ...(cells[`1,${c}`] || {}), uev: { formulaValue: f } };
  for (let i = 0; i < historical; i++) { // đơn lịch sử hư cấu
    const r = 1 + i, put = (c, uev) => { cells[`${r},${c}`] = { ...(cells[`${r},${c}`] || {}), uev }; };
    put(1, { numberValue: 46300 + i }); put(2, { stringValue: 'Team NovaX' }); put(3, { stringValue: 'Thơ' }); put(4, { stringValue: 'DEMO' + i }); put(5, { stringValue: '940000000000000000000' + i });
    put(6, { stringValue: 'lich_su_' + i }); put(8, { stringValue: 'T-Shirt' }); put(9, { stringValue: 'L' }); put(10, { stringValue: '1' }); put(11, { stringValue: 'Black' }); put(12, { numberValue: 1 }); put(13, { numberValue: 20 });
    put(19, { stringValue: 'Đã đi' }); put(21, { stringValue: 'MKP' }); put(36, { stringValue: '940000000000000000000' + i });
  }
  cells['4,16'] = { uev: { numberValue: 2 } }; // một ô "Phí phát sinh" lẻ ở dòng 5 (không phải dòng trống an toàn)
  const rule = [['RULE ĐIỀN FORM (giả lập)'], ['ID POSHMARK/DEPOP', 'Sao chép chính xác mã ID TRACKING. Không thêm khoảng trắng.'], ['Earning', 'Chỉ nhập ở dòng đầu tiên của đơn.']];
  const ruleCells = {}; rule.forEach((row, r) => row.forEach((v, c) => { ruleCells[`${r},${c}`] = { uev: { stringValue: v } }; }));
  return {
    spreadsheetId: 'DEMO-FAKE-SAN-PM', title: 'Bảng giả lập (Demo) — KHÔNG phải bảng thật', timeZone: 'Asia/Ho_Chi_Minh',
    prices: { 'T-Shirt-L-1-MKP': 7.5, 'Hoodie-XL-2-MKP': 16 },
    sheets: [
      { sheetId: 0, title: 'SAN PM', rowCount: rows, colCount: SPEC_HEADERS.length, frozenRows: 1, frozenCols: 2, cells, spill: { O: 'base', P: 'fee', R: 'total', S: 'roi', X: 'code' },
        colWidths: { 1: 92, 5: 190, 6: 120, 24: 110, 36: 190 }, rowHeights: { 0: 42 }, hiddenCols: [],
        conditionalFormats: [{ ranges: [{ sheetId: 0, startRowIndex: 1, startColumnIndex: 19, endColumnIndex: 20 }], booleanRule: { condition: { type: 'TEXT_EQ', values: [{ userEnteredValue: 'Đã đi' }] }, format: { backgroundColor: { red: 0.8, green: 0.94, blue: 0.8 } } } }],
        protectedRanges: [{ range: { sheetId: 0, startRowIndex: 0, endRowIndex: 1 }, description: 'Tiêu đề', warningOnly: false }], merges: [] },
      { sheetId: 220006006, title: 'RULE ĐIỀN FORM', rowCount: 50, colCount: 5, cells: ruleCells },
      { sheetId: 1680861876, title: 'BẢNG GIÁ ', rowCount: 50, colCount: 8, cells: {} },
    ],
  };
}

export function sheetsFor(mode, db, spreadsheetId, fakeFile, cid = null) {
  if (mode !== 'live') return FakeSheets.load(fakeFile, () => fakeSanPm()); // Demo: không bao giờ gọi Google Sheets
  return new LiveSheets(db, spreadsheetId, cid);
}
export { quote };
