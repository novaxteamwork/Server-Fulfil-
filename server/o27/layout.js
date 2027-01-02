// Nhận diện tiêu đề SAN PM và ánh xạ cột theo TÊN tiêu đề thực tế của từng file (không phụ thuộc vị trí cố định).
//
// - Engine Order 2027 vẫn làm việc bằng "toạ độ logic" A:AM (vị trí theo mẫu chuẩn).
// - Mỗi file Google Sheets có "bố cục thật": cột logic i đang nằm ở cột vật lý nào (tìm theo tiêu đề đã chuẩn hoá + alias có kiểm soát).
// - mappedSheets() bọc client Sheets: mọi vùng đọc/ghi của worksheet SAN PM được dịch logic → vật lý (và sắp lại kết quả).
// An toàn: thiếu cột cần thiết, trùng tiêu đề, hai alias cùng xuất hiện → KHÔNG ghi file đó (lỗi rõ ràng), không đoán.
import { colLetter, colIndex, quote, parseRange, NCOLS } from './a1.js';
import { SPEC_HEADERS } from './sheets.js';

// ---------- Chuẩn hoá tiêu đề ----------
// Không phân biệt hoa/thường; bỏ khoảng trắng đầu/cuối; gộp khoảng trắng liên tiếp; xuống dòng/tab/khoảng trắng đặc biệt → dấu cách;
// bỏ ký tự vô hình; Unicode NFC (tổ hợp dấu tiếng Việt); dấu bắt buộc "(*)" chỉ là ký hiệu → bỏ qua cả dấu lẫn khoảng trắng quanh nó
// ("Image MT (*)" = "Image MT(*)" = "Image MT ( * )" = "Image MT"). KHÔNG bỏ dấu tiếng Việt, KHÔNG so gần đúng.
export function normHeader(s) {
  return String(s ?? '').normalize('NFC')
    .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, '')
    .replace(/[\s\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+/g, ' ')
    .replace(/\s*[(\uFF08]\s*[*\uFF0A]\s*[)\uFF09]\s*/g, ' ')
    .replace(/ +/g, ' ').trim().toLowerCase();
}

// ---------- Alias có kiểm soát (chỉ các tên đã được xác nhận cùng nghĩa) ----------
// Khoá = chữ cột logic theo mẫu chuẩn. Không suy đoán tên khác.
export const HEADER_ALIASES = {
  AL: ['ID Pressify', 'ID Nhà in', 'ID Nhà In', 'ID nhà in', 'ID Nha in'], // đổi tên 30/12/2026 — cùng một trường (seller điền)
};

// Cột KHÔNG bắt buộc: thiếu thì chỉ cảnh báo (ứng dụng không ghi các cột này: công thức tự tính hoặc người bán tự điền)
// AD/AE (Image MT/MS): cột HIỂN THỊ ẢNH bằng công thức, ứng dụng không bao giờ ghi → đổi tên/thiếu chỉ cảnh báo, không chặn ghi
export const IMAGE_LETTERS = new Set(['AD', 'AE']);
export const OPTIONAL_LETTERS = new Set(['H', 'O', 'P', 'R', 'S', 'W', 'X', 'AF', 'AG', 'AH', 'AJ', 'AL', 'AM', ...IMAGE_LETTERS]);

// Bảng định danh: tiêu đề chuẩn hoá → chỉ số cột logic. tplHeaders = tiêu đề đã đọc từ file ở lần "Đọc mẫu" (vị trí logic) — cũng được chấp nhận.
export function identities(tplHeaders = []) {
  const id = new Map();
  SPEC_HEADERS.forEach((h, i) => id.set(normHeader(h), i));
  for (const [L, names] of Object.entries(HEADER_ALIASES)) for (const n of names) id.set(normHeader(n), colIndex(L));
  tplHeaders.forEach((h, i) => { const k = normHeader(h); if (k && i < NCOLS && !id.has(k)) id.set(k, i); }); // không cho tiêu đề mẫu cũ chiếm định danh của cột khác
  return id;
}
// Cột logic của một tiêu đề (null nếu không nhận ra)
export const fieldOf = (header, tplHeaders) => identities(tplHeaders).get(normHeader(header)) ?? null;

// ---------- Bố cục: cột logic → cột vật lý ----------
// physHeaders: hàng 1 thật của worksheet (từ cột A). Trả về { phys[i] = chỉ số vật lý | null, fatal[], warnings[], moved[], renamed[], unknown[] }.
export function resolveLayout(physHeaders, tplHeaders = []) {
  const id = identities(tplHeaders);
  const hits = Array.from({ length: NCOLS }, () => []);
  const unknown = [];
  physHeaders.forEach((h, j) => {
    if (!normHeader(h)) return;
    const i = id.get(normHeader(h));
    if (i === undefined) unknown.push({ letter: colLetter(j), header: String(h) }); else hits[i].push(j);
  });
  const phys = Array(NCOLS).fill(null); const fatal = []; const warnings = []; const moved = []; const renamed = [];
  hits.forEach((js, i) => {
    const L = colLetter(i); const spec = SPEC_HEADERS[i];
    if (!js.length) {
      const msg = `Thiếu cột "${spec}"${HEADER_ALIASES[L] ? ` (hoặc ${HEADER_ALIASES[L].filter(a => normHeader(a) !== normHeader(spec)).map(a => `"${a}"`).join(', ')})` : ''}`;
      (OPTIONAL_LETTERS.has(L) ? warnings : fatal).push(msg); return;
    }
    if (js.length > 1) {
      const names = js.map(j => `"${physHeaders[j]}" (cột ${colLetter(j)})`).join(' và ');
      const same = new Set(js.map(j => normHeader(physHeaders[j]))).size === 1;
      fatal.push(same ? `Trùng tiêu đề sau chuẩn hoá: ${names}` : `Hai tiêu đề cùng nghĩa cùng xuất hiện: ${names} — không xác định được cột đích`);
      return;
    }
    const j = js[0]; phys[i] = j;
    if (j !== i) moved.push({ key: L, header: String(physHeaders[j]), expected: L, actual: colLetter(j) });
    if (normHeader(physHeaders[j]) !== normHeader(spec)) renamed.push({ key: L, header: String(physHeaders[j]), spec });
  });
  return { phys, fatal, warnings, moved, renamed, unknown, ok: !fatal.length, identity: phys.every((j, i) => j === i) };
}
export const describeLayout = lay => [
  ...lay.renamed.map(r => `${r.key}: "${r.header}" = "${r.spec}"`),
  ...lay.moved.map(m => `"${m.header}": ${m.expected} → ${m.actual}`),
].join('; ');

// ---------- Cache bố cục theo file (spreadsheetId + tên worksheet) ----------
// Luôn được làm mới khi đọc lại hàng tiêu đề (readState trước mỗi lần ghi); chỉ thay mục của đúng file đó.
const layoutCache = new Map();
const cacheKey = (sheets, title) => `${sheets?.id || '?'}:${title}`;
export const cachedLayout = (sheets, title) => layoutCache.get(cacheKey(sheets, title)) || null;
export function invalidateLayout(spreadsheetId, title) { for (const k of [...layoutCache.keys()]) if (k.startsWith(`${spreadsheetId}:`) && (title === undefined || k === `${spreadsheetId}:${title}`)) layoutCache.delete(k); }

export const HEADER_SCAN = NCOLS + 40; // đọc hàng tiêu đề rộng hơn A:AM để thấy cột bị dời sang phải
export const headerRange = title => `${quote(title)}!A1:${colLetter(HEADER_SCAN - 1)}1`;

// ---------- Client Sheets có ánh xạ cột ----------
const wrapped = new WeakMap();
export function mappedSheets(inner, title, tplHeaders = []) {
  if (!inner) return inner;
  if (inner.__mapped) return inner; // đã bọc
  let per = wrapped.get(inner); if (!per) { per = new Map(); wrapped.set(inner, per); }
  const k = title + '\u0000' + tplHeaders.map(normHeader).join('|');
  if (per.has(k)) return per.get(k);
  const m = new MappedSheets(inner, title, tplHeaders);
  const px = new Proxy(m, { get: (t, p) => (p in t ? t[p] : typeof inner[p] === 'function' ? inner[p].bind(inner) : inner[p]), set: (t, p, v) => { if (p in t) t[p] = v; else inner[p] = v; return true; } });
  per.set(k, px); return px;
}

class MappedSheets {
  constructor(inner, title, tplHeaders) { this.inner = inner; this.title = title; this.tplHeaders = tplHeaders; this.__mapped = true; this.layout = cachedLayout(inner, title); }
  setLayout(lay) { this.layout = lay; layoutCache.set(cacheKey(this.inner, this.title), lay); }
  // Đọc lại hàng tiêu đề thật → bố cục mới (cập nhật cache của file này)
  async refreshLayout() {
    const r = await this.inner.values([headerRange(this.title)], { major: 'ROWS', render: 'FORMATTED_VALUE' });
    const headers = (r.valueRanges[0].values?.[0] || []).map(v => String(v ?? ''));
    const lay = { ...resolveLayout(headers, this.tplHeaders), headers };
    this.setLayout(lay); return lay;
  }
  async ensure() { if (!this.layout) await this.refreshLayout(); return this.layout; }
  ownRange(a1) { try { const p = parseRange(a1); return p.title === this.title ? p : null; } catch { return null; } }
  // Cột logic → vật lý (null = cột không có trên bảng). Ngoài A:AM: chỉ dùng được khi bố cục giữ nguyên vị trí.
  physOf(i) {
    const lay = this.layout; if (!lay || lay.identity) return i;
    if (i < NCOLS) return lay.phys[i];
    throw new Error(`Không ánh xạ được cột ${colLetter(i)} ngoài A:${colLetter(NCOLS - 1)} khi bảng đã đổi thứ tự cột`);
  }
  plan(a1) {
    const p = this.ownRange(a1); if (!p) return { raw: a1 };
    const cols = []; for (let c = p.c1; c <= p.c2; c++) cols.push(this.physOf(c));
    if (cols.every((x, k) => x === p.c1 + k)) return { raw: a1 }; // không đổi
    const real = cols.filter(x => x !== null);
    if (!real.length) return { empty: true, cols, p };
    const lo = Math.min(...real), hi = Math.max(...real);
    return { a1: `${quote(p.title)}!${colLetter(lo)}${p.r1}:${colLetter(hi)}${p.r2 ?? ''}`, cols, lo, p };
  }
  async values(ranges, opts = {}) {
    await this.ensure();
    const list = [].concat(ranges); const plans = list.map(a => this.plan(a));
    const ask = plans.filter(x => !x.empty).map(x => x.raw || x.a1);
    const res = ask.length ? await this.inner.values(ask, opts) : { valueRanges: [] };
    let k = 0; const major = opts.major || 'ROWS';
    const valueRanges = plans.map((pl, n) => {
      if (pl.empty) return { range: list[n], majorDimension: major, values: [] };
      const vr = res.valueRanges[k++]; if (pl.raw) return vr;
      const v = vr.values || [];
      const pick = (arr, x) => (x === null ? '' : arr?.[x - pl.lo] ?? '');
      const values = major === 'COLUMNS' ? pl.cols.map(x => (x === null ? [] : v[x - pl.lo] || [])) : v.map(row => pl.cols.map(x => pick(row, x)));
      return { ...vr, range: list[n], values };
    });
    return { ...res, valueRanges };
  }
  async gridData(ranges, fields) {
    await this.ensure();
    const list = [].concat(ranges); const plans = list.map(a => this.plan(a));
    const out = { sheets: [] }; const ask = plans.filter(x => !x.empty).map(x => x.raw || x.a1);
    const res = ask.length ? await (fields === undefined ? this.inner.gridData(ask) : this.inner.gridData(ask, fields)) : { sheets: [] };
    // Google trả MỘT phần tử sheets cho mỗi worksheet (các vùng cùng sheet nằm trong data[]); FakeSheets trả một phần tử cho mỗi vùng
    const datas = res.sheets.flatMap(s => (s.data || []).map(d => ({ s, d })));
    let k = 0;
    for (const pl of plans) {
      if (pl.empty) { out.sheets.push({ data: [{ rowData: [], columnMetadata: pl.cols.map(() => ({})) }] }); continue; }
      const { s, d } = datas[k++] || { s: {}, d: {} };
      if (pl.raw) { out.sheets.push({ ...s, data: [d] }); continue; }
      const rowData = (d.rowData || []).map(rw => ({ ...rw, values: pl.cols.map(x => (x === null ? {} : rw.values?.[x - pl.lo] || {})) }));
      const columnMetadata = d.columnMetadata ? pl.cols.map(x => (x === null ? {} : d.columnMetadata[x - pl.lo] || {})) : undefined;
      out.sheets.push({ ...s, data: [{ ...d, startColumn: pl.p.c1, rowData, ...(columnMetadata ? { columnMetadata } : {}) }] });
    }
    return out;
  }
  async batchUpdate(requests) {
    await this.ensure();
    const lay = this.layout;
    if (!lay.identity && !lay.ok) throw Object.assign(new Error('Bố cục cột SAN PM không hợp lệ — dừng ghi: ' + lay.fatal.join('; ')), { block: 'schema' });
    const col1 = (r, what) => {
      if (lay.identity) return r;
      if (r.endColumnIndex - r.startColumnIndex !== 1) throw new Error(`Không ghi ${what} nhiều cột khi bảng đã đổi thứ tự cột`);
      const x = this.physOf(r.startColumnIndex);
      if (x === null) throw Object.assign(new Error(`Cột ${colLetter(r.startColumnIndex)} không có trên SAN PM — không ghi`), { block: 'schema' });
      return { ...r, startColumnIndex: x, endColumnIndex: x + 1 };
    };
    const mapped = requests.map(rq => {
      if (rq.updateCells) return { updateCells: { ...rq.updateCells, range: col1(rq.updateCells.range, 'ô') } };
      if (rq.updateDimensionProperties?.range?.dimension === 'COLUMNS') {
        const r = rq.updateDimensionProperties.range; const c = col1({ startColumnIndex: r.startIndex, endColumnIndex: r.endIndex }, 'độ rộng');
        return { updateDimensionProperties: { ...rq.updateDimensionProperties, range: { ...r, startIndex: c.startColumnIndex, endIndex: c.endColumnIndex } } };
      }
      return rq; // insertDimension/appendDimension theo DÒNG — không liên quan cột
    });
    return this.inner.batchUpdate(mapped);
  }
}
