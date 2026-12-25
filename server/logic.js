// Logic nghiệp vụ dùng chung (server). Bản sao tương đương ở web/src/logic.js cho giao diện.

export const DEFAULT_TZ = 'Asia/Ho_Chi_Minh';

export const DEFAULT_OPTIONS = {
  type: ['T-Shirt', 'Sweatshirt', 'Hoodie', 'Long Sleeve', 'Youth T-Shirt', 'Tank Top', 'Other'],
  size: ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL'],
  color: ['Black', 'White', 'Sand', 'Navy', 'Red', 'Sport Grey', 'Light Pink', 'Forest Green', 'Military Green', 'Ash', 'Natural', 'Other'],
  ff: ['Pressify', 'DTG,OP'],
  status: [
    { value: 'Chưa đi', color: '#f59e0b' },
    { value: 'Đã đi', color: '#16a34a' },
    { value: 'Pending', color: '#3b82f6' },
    { value: 'Cancel', color: '#6b7280' },
    { value: 'Lỗi', color: '#dc2626' },
  ],
};

export const DEFAULT_STATUS = 'Chưa đi';

// "YYYY-MM-DD" của thời điểm `date` theo múi giờ `tz`
export function dateInTz(date, tz = DEFAULT_TZ) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(date instanceof Date ? date : new Date(date));
  const get = t => parts.find(p => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function isIsoDate(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')); }

// B: Month = MONTH(C)
export function monthOf(isoDate) { return isIsoDate(isoDate) ? Number(isoDate.slice(5, 7)) : null; }

// TEXT(C;"DDMMYY")
export function ddmmyy(isoDate) { return isIsoDate(isoDate) ? isoDate.slice(8, 10) + isoDate.slice(5, 7) + isoDate.slice(2, 4) : ''; }

// H: =F2&"_"&SUBSTITUTE(G2;"_";"")&"_"&TEXT(C2;"DDMMYY")  — để trống nếu thiếu dữ liệu nguồn
export function maDon(accName, buyerId, isoDate) {
  const f = (accName || '').trim();
  const g = (buyerId || '').trim();
  if (!f || !g || !isIsoDate(isoDate)) return '';
  return `${f}_${g.replace(/_/g, '')}_${ddmmyy(isoDate)}`;
}
export function maDonMissing(accName, buyerId, isoDate) {
  const miss = [];
  if (!(accName || '').trim()) miss.push('Tên acc');
  if (!(buyerId || '').trim()) miss.push('ID Cus.');
  if (!isIsoDate(isoDate)) miss.push('Date');
  return miss;
}

// N: =(L2-M2)/$M2 — trống nếu Cost trống/0
export function roi(earning, cost) {
  if (earning === null || earning === undefined || earning === '' || cost === null || cost === undefined || cost === '') return null;
  const e = Number(earning), c = Number(cost);
  if (!isFinite(e) || !isFinite(c) || c === 0) return null;
  return (e - c) / c;
}
export function fmtRoi(r) { return r === null || r === undefined ? '' : (r * 100).toFixed(2) + '%'; }

// REGEXEXTRACT(x; "[-\w]{25,}")
export function driveId(url) {
  if (!url || typeof url !== 'string') return null;
  const m = url.match(/[-\w]{25,}/);
  return m ? m[0] : null;
}

export function enrichOrder(o) {
  return {
    ...o,
    month: monthOf(o.date),
    ma_don: maDon(o.acc_name, o.buyer_id, o.date),
    roi: roi(o.earning, o.cost),
  };
}

// Ánh xạ cột A:AH (vị trí cố định theo sheet "Poshmark US T12")
export const COLUMNS = [
  ['A', 'stt', 'STT'], ['B', 'month', 'Month'], ['C', 'date', 'Date'], ['D', 'team', 'Team'],
  ['E', 'seller', 'Seller'], ['F', 'acc_name', 'Tên acc'], ['G', 'buyer_id', 'ID Cus.'], ['H', 'ma_don', 'Mã đơn'],
  ['I', 'type', 'Type'], ['J', 'size', 'Size'], ['K', 'color', 'Color'], ['L', 'earning', 'Earning'],
  ['M', 'cost', 'Cost'], ['N', 'roi', 'Roi'], ['O', 'qty', 'SL'], ['P', 'status', 'Status'],
  ['Q', 'label_url', 'Label'], ['R', 'ff', 'FF'], ['S', 'design_mt', 'Design MT'], ['T', 'design_ms', 'Design MS'],
  ['U', 'mockup_mt', 'Mockup MT'], ['V', 'mockup_ms', 'Mockup MS'], ['W', 'sleeve_left', 'Sleeve Left'], ['X', 'sleeve_right', 'Sleeve Right'],
  ['Y', 'reserved_y', ''], ['Z', 'cross_front', 'Cross Shoulder Front Design'], ['AA', 'cross_back', 'Cross Shoulder Back Design'],
  ['AB', 'special_1', 'Special Design 1'], ['AC', 'hood', 'Hood Print Area (Hoodie)'], ['AD', 'mockup', 'Mockup'],
  ['AE', 'design', 'Design'], ['AF', 'variant', 'Variant'], ['AG', 'note', 'Note đơn'], ['AH', 'tracking', 'Tracking'],
].map(([letter, key, title]) => ({ letter, key, title }));

export const IMAGE_FIELDS = ['design_mt', 'design_ms', 'mockup_mt', 'mockup_ms', 'sleeve_left', 'sleeve_right', 'cross_front', 'cross_back', 'special_1', 'hood'];
export const TEXT_FIELDS = ['team', 'seller', 'acc_name', 'buyer_id', 'type', 'size', 'color', 'status', 'label_url', 'ff', 'variant', 'note', 'tracking', ...IMAGE_FIELDS];
export const EDITABLE_FIELDS = new Set(['date', 'earning', 'cost', 'qty', ...TEXT_FIELDS]);

// Chuẩn hoá & kiểm tra giá trị nhập tay. Ném lỗi tiếng Việt nếu không hợp lệ.
export function normalizeField(field, value) {
  if (!EDITABLE_FIELDS.has(field)) throw new Error(`Cột "${field}" không cho phép sửa`);
  if (value === null || value === undefined) value = '';
  if (field === 'date') {
    const s = String(value).trim();
    if (s === '') return null;
    const iso = parseDateInput(s);
    if (!iso) throw new Error(`Ngày không hợp lệ: "${s}" (định dạng DD/MM/YYYY)`);
    return iso;
  }
  if (field === 'earning' || field === 'cost') {
    const s = String(value).trim().replace(/[$\s]/g, '').replace(/,/g, '.');
    if (s === '') return null;
    const n = Number(s);
    if (!isFinite(n) || n < 0) throw new Error(`Số tiền không hợp lệ: "${value}"`);
    return Math.round(n * 100) / 100;
  }
  if (field === 'qty') {
    const s = String(value).trim();
    if (s === '') return 1;
    if (!/^\d+$/.test(s) || Number(s) < 1) throw new Error(`SL phải là số nguyên dương: "${value}"`);
    return Number(s);
  }
  if (field === 'tracking') return String(value).replace(/\s+/g, '').trim(); // giữ số 0 đầu, luôn là chuỗi
  return String(value).replace(/\r\n/g, '\n').trimEnd().slice(0, 5000);
}

// Chấp nhận DD/MM/YYYY, D/M/YYYY, DD-MM-YYYY, YYYY-MM-DD
export function parseDateInput(s) {
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  let y, mo, d;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2}|\d{4})$/))) { d = +m[1]; mo = +m[2]; y = +m[3]; if (y < 100) y += 2000; }
  else return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// Tra cứu Cost tự động theo bảng giá do người dùng nhập trong Settings (không tự bịa giá).
// rule: { ff, type, size, base, addons: { design_ms: 2, sleeve_left: 1.5, ... } }
export function lookupCost(order, rules) {
  if (!Array.isArray(rules) || !order.ff || !order.type) return null;
  const rule = rules.find(r => r.ff === order.ff && r.type === order.type && r.size && r.size === order.size)
    || rules.find(r => r.ff === order.ff && r.type === order.type && !r.size) || null;
  if (!rule || rule.base === '' || rule.base === null || rule.base === undefined || !isFinite(Number(rule.base))) return null;
  let total = Number(rule.base);
  for (const [field, add] of Object.entries(rule.addons || {})) {
    if (order[field] && isFinite(Number(add))) total += Number(add);
  }
  return Math.round(total * 100) / 100;
}
