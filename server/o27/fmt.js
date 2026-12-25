// Định dạng/đọc ngày theo mẫu số của Google Sheets (vd. mm"/"dd"/"yyyy, dd/mm/yyyy) — dùng chung server + web
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function tokens(pattern) {
  return String(pattern || 'dd/mm/yyyy').match(/yyyy|yy|mmmm|mmm|mm|m|dd|d|"[^"]*"|\\.|[^ymd"\\]+|./gi) || [];
}
export function fmtDateBy(iso, pattern) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [y, m, d] = iso.split('-');
  return tokens(pattern).map(t => {
    const l = t.toLowerCase();
    if (l === 'yyyy') return y; if (l === 'yy') return y.slice(2);
    if (l === 'mmmm') return MON[m - 1]; if (l === 'mmm') return MON[m - 1].slice(0, 3);
    if (l === 'mm') return m; if (l === 'm') return String(Number(m));
    if (l === 'dd') return d; if (l === 'd') return String(Number(d));
    if (t.startsWith('"')) return t.slice(1, -1); if (t.startsWith('\\')) return t.slice(1);
    return t;
  }).join('');
}
// Đọc chuỗi theo đúng thứ tự ngày/tháng/năm của mẫu; cũng nhận YYYY-MM-DD. Trả ISO hoặc ném lỗi.
export function parseDateBy(s, pattern) {
  s = String(s || '').trim(); if (!s) return null;
  let y, m, d;
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) [, y, m, d] = iso;
  else {
    const order = tokens(pattern).map(t => t.toLowerCase()).filter(t => /^(y+|m+|d+)$/.test(t)).map(t => t[0]);
    const parts = s.split(/[^0-9]+/).filter(Boolean);
    if (parts.length !== 3 || order.length !== 3) throw new Error(`Ngày phải có dạng ${humanPattern(pattern)}`);
    const v = {}; order.forEach((k, i) => { v[k] = parts[i]; });
    [y, m, d] = [v.y, v.m, v.d];
    if (String(y).length === 2) y = '20' + y;
  }
  const out = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  if (isNaN(Date.parse(out)) || new Date(out).toISOString().slice(0, 10) !== out) throw new Error(`Ngày không hợp lệ (dạng ${humanPattern(pattern)})`);
  return out;
}
export const humanPattern = p => tokens(p || 'dd/mm/yyyy').map(t => (t.startsWith('"') ? t.slice(1, -1) : t.startsWith('\\') ? t.slice(1) : t.toUpperCase())).join('');
