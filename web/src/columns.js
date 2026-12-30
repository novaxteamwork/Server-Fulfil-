// Định nghĩa cột A:AH cho giao diện + 4 view.
import { COLUMNS, driveId } from '../../server/logic.js';

const KIND = {
  stt: 'stt', month: 'computed', date: 'date', team: 'text', seller: 'text', acc_name: 'text', buyer_id: 'text', ma_don: 'madon',
  type: 'select', size: 'select', color: 'select', earning: 'currency', cost: 'currency', roi: 'roi', qty: 'int', status: 'status',
  label_url: 'label', ff: 'select', variant: 'text', note: 'multiline', tracking: 'tracking', mockup: 'thumb', design: 'thumb', reserved_y: 'hidden',
};
const WIDTH = { stt: 52, month: 58, date: 96, team: 64, seller: 86, acc_name: 74, buyer_id: 140, ma_don: 210, type: 110, size: 60, color: 116, earning: 82,
  cost: 78, roi: 82, qty: 46, status: 96, label_url: 84, ff: 92, note: 200, tracking: 236, mockup: 74, design: 74, variant: 150, reserved_y: 30 };
const IMG = ['design_mt', 'design_ms', 'mockup_mt', 'mockup_ms', 'sleeve_left', 'sleeve_right', 'cross_front', 'cross_back', 'special_1', 'hood'];

export const COLS = COLUMNS.map(c => ({
  ...c,
  kind: IMG.includes(c.key) ? 'image' : KIND[c.key] || 'text',
  width: WIDTH[c.key] || (IMG.includes(c.key) ? 116 : 110),
  optionKey: ['type', 'size', 'color', 'ff'].includes(c.key) ? c.key : c.key === 'status' ? 'status' : null,
  source: c.key === 'mockup' ? 'mockup_mt' : c.key === 'design' ? 'design_mt' : null,
}));
export const COL = Object.fromEntries(COLS.map(c => [c.key, c]));
export const isEditable = c => !['stt', 'computed', 'madon', 'roi', 'thumb', 'hidden', 'sync'].includes(c.kind);
export const ALL_KEYS = COLS.map(c => c.key);

export const VIEWS = [
  { id: 'didon', name: 'ĐI ĐƠN', keys: ['stt', 'date', 'team', 'seller', 'acc_name', 'buyer_id', 'type', 'size', 'color', 'qty', 'status', 'label_url', 'ff', 'note', 'tracking'] },
  { id: 'design', name: 'DESIGN', keys: ['stt', 'acc_name', 'buyer_id', 'type', 'design_mt', 'design_ms', 'mockup_mt', 'mockup_ms', 'sleeve_left', 'sleeve_right', 'cross_front', 'cross_back', 'special_1', 'hood', 'mockup', 'design', 'variant', 'note'] },
  { id: 'finance', name: 'TÀI CHÍNH', keys: ['stt', 'month', 'date', 'team', 'seller', 'acc_name', 'buyer_id', 'type', 'earning', 'cost', 'roi', 'qty', 'ff', 'status'] },
  { id: 'all', name: 'TẤT CẢ', keys: ALL_KEYS },
];

export const fmtDate = iso => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
export const fmtMoney = v => (v === null || v === undefined || v === '' ? '' : `$${Number(v).toFixed(2)}`);
export const thumbUrl = v => { const id = driveId(v); return id ? `/api/drive/thumb/${id}` : null; };

// Giá trị dạng chữ dùng cho sao chép (TSV) và tìm kiếm
export function cellText(row, col) {
  const v = row[col.key];
  switch (col.kind) {
    case 'date': return fmtDate(v);
    case 'currency': return v === null || v === undefined ? '' : Number(v).toFixed(2);
    case 'roi': return v === null || v === undefined ? '' : (v * 100).toFixed(2) + '%';
    case 'thumb': return row[col.source] || '';
    case 'hidden': return '';
    default: return v === null || v === undefined ? '' : String(v);
  }
}

export function sortValue(row, col) {
  const v = col.kind === 'thumb' ? row[col.source] : row[col.key];
  if (v === null || v === undefined || v === '') return null;
  if (['currency', 'int', 'roi', 'computed', 'stt'].includes(col.kind)) return Number(v);
  return String(v).toLowerCase();
}

// Phân tích TSV từ Google Sheets/Excel (hỗ trợ ô có dấu ngoặc kép, xuống dòng trong ô)
export function parseTSV(text) {
  const rows = []; let row = []; let cell = ''; let q = false;
  text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"' && cell === '') q = true;
    else if (ch === '\t') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
export function toTSV(matrix) {
  return matrix.map(r => r.map(v => { const s = String(v ?? ''); return /[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join('\t')).join('\n');
}
