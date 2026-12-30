// Đối chiếu CHỈ ĐỌC với SAN PM (Order 2027) để lấy URL Mockup MT thật ở cột AB khi database thiếu.
// Không ghi SAN PM, không ghi bảng/cấu hình Order 2027 — chỉ đọc o27_sync để biết dòng của đơn rồi đọc 1 vùng ô.
import { LiveSheets } from '../o27/sheets.js';
import { quote, colIndex } from '../o27/a1.js';
import { driveId } from '../logic.js';
import * as C from './core.js';

const SAN_PM_ID = '12q2KlPcqShNxfxfTOrQsPOqON-mFBGs3AjYNKE6h7hI';
// Đối chiếu CHỈ ĐỌC với SAN PM (Order 2027): dòng của đơn theo o27_sync, kiểm tra tracking (F/AG) rồi lấy URL thật trong AB
export async function sanPmMockups(ctx, orderIds) {
  const { db, mode } = ctx; const out = new Map();
  if (mode !== 'live' || !orderIds.length) return out;
  const rows = db.prepare(`SELECT local_order_id id, destination_row_number r FROM o27_sync WHERE module_name = 'ORDER_2027' AND destination_spreadsheet_id = ? AND destination_worksheet_gid = 0 AND synchronization_status = 'synced' AND local_order_id IN (${orderIds.map(() => '?').join(',')})`).all(SAN_PM_ID, ...orderIds);
  if (!rows.length) return out;
  const s = new LiveSheets(db, SAN_PM_ID);
  const r1 = Math.min(...rows.map(x => x.r)), r2 = Math.max(...rows.map(x => x.r));
  const g = await s.gridData([`${quote('SAN PM')}!A${r1}:AG${r2}`], 'sheets(data(rowData(values(userEnteredValue,formattedValue,hyperlink,userEnteredFormat(textFormat(link)),textFormatRuns(format(link))))))');
  const got = g.sheets[0].data[0].rowData || [];
  for (const x of rows) {
    const vals = got[x.r - r1]?.values || [];
    const trk = [vals[colIndex('F')], vals[colIndex('AG')]].map(v => C.normTracking(v?.formattedValue)).filter(Boolean);
    const link = C.cellLink(vals[colIndex('AB')]); const url = driveId(link) ? link : '';
    if (!out.has(x.id) || url) out.set(x.id, { row: x.r, tracking: trk, url, acc: vals[colIndex('E')]?.formattedValue || '', buyer: vals[colIndex('G')]?.formattedValue || '' });
  }
  return out;
}
