// Tiện ích địa chỉ ô A1 cho Google Sheets
export const colLetter = i => { let s = ''; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
export const colIndex = L => [...L.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
// Tên sheet luôn đặt trong nháy đơn, GIỮ NGUYÊN khoảng trắng (vd. 'BẢNG GIÁ ' có dấu cách cuối)
export const quote = title => `'${String(title).replace(/'/g, "''")}'`;
export const NCOLS = 39; // SAN PM A:AM (bố cục 28/12/2026: thêm Sleeve/Special/Seller note FF, Tracking chuyển AG → AK, thêm ID Pressify/Base Code FF)
export const LETTERS = Array.from({ length: NCOLS }, (_, i) => colLetter(i)); // A..AM
export const LAST_LETTER = colLetter(NCOLS - 1);
// Ngày ISO <-> số ngày kiểu Google Sheets (gốc 30/12/1899)
export const isoToSerial = iso => { const [y, m, d] = iso.split('-').map(Number); return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000); };
export const serialToIso = n => new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000).toISOString().slice(0, 10);
export function parseRange(a1) { // "'SAN PM'!A1:AG8" -> { title, c1, r1, c2, r2 } (r2/c2 có thể null)
  const m = String(a1).match(/^(?:'((?:[^']|'')*)'|([^!]+))!\$?([A-Z]+)\$?(\d*)(?::\$?([A-Z]+)\$?(\d*))?$/);
  if (!m) throw new Error('Địa chỉ vùng không hợp lệ: ' + a1);
  const title = m[1] !== undefined ? m[1].replace(/''/g, "'") : m[2];
  return { title, c1: colIndex(m[3]), r1: m[4] ? Number(m[4]) : 1, c2: m[5] ? colIndex(m[5]) : colIndex(m[3]), r2: m[6] ? Number(m[6]) : (m[5] || !m[4] ? null : Number(m[4])) };
}
