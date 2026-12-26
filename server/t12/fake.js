// Bảng "Poshmark US T12" GIẢ LẬP (dữ liệu hư cấu) — cùng cấu trúc bảng thật: tiêu đề lệch nhẹ (A1 "v", "Team ",
// H1 công thức, Y1 trống, AC1 có xuống dòng), dòng mẫu FDx có sẵn công thức H/N/AD/AE, vùng bảo vệ I:L, ô gộp.
import { T12_GID, DEMO_T12_ID } from './core.js';

export const FAKE_HEADERS = ['v', 'Month', 'Date', 'Team ', 'Seller', 'Tên acc', 'ID Cus.', '=F1&"_"&SUBSTITUTE(G1;"_";"")&"_"&TEXT(C1;"DDMMYY")', 'Type', 'Size', 'Color', 'Earning', 'Cost', 'Roi', 'SL', 'Status',
  'Label', 'FF', 'Design MT', 'Design MS', 'Mockup MT', 'Mockup MS', 'Sleeve Left', 'Sleeve Right', '', 'Cross Shoulder Front Design', 'Cross Shoulder Back Design', 'Special Design 1', 'Hood Print Area (Hoodie)\r\n\r', 'Mockup', 'Design', 'Variant', 'Note đơn', 'Tracking'];
const list = vals => ({ condition: { type: 'ONE_OF_LIST', values: vals.map(v => ({ userEnteredValue: v })) }, strict: true, showCustomUi: true });
export const FAKE_DV = {
  3: list(['FDx', 'Trâm', 'Thảo', 'Trân']), 4: list(['Tứ', 'Thơ', 'Thuận', 'Quy', 'Ly', 'Hân', 'Hà', 'Seller A', 'Seller B']),
  8: list(['Sweatshirt', 'Comfort color T-shirt', 'Classic T-Shirt', 'Hoodie']), 9: list(['S', 'M', 'L', 'XL', 'XXL', '3XL']),
  15: list(['đã đi', 'intransit', 'deli', 'refund', 'Cancel', 'Hold']), 17: list(['MKP', 'Pressify DTF', 'Pressify DTG']),
};
const F = r => ({
  7: `=F${r}&"_"&SUBSTITUTE(G${r};"_";"")&"_"&TEXT(C${r};"DDMMYY")`, 13: `=(L${r}-M${r})/$M${r}`,
  29: `=IFERROR(IMAGE("https://drive.google.com/uc?export=view&id=" & REGEXEXTRACT(U${r}; "[-\\w]{25,}")); "")`,
  30: `=IFERROR(IMAGE("https://drive.google.com/uc?export=view&id=" & REGEXEXTRACT(S${r}; "[-\\w]{25,}")); "")`,
});
export const fakeDriveUrl = n => `https://drive.google.com/file/d/1FAKEfakeFAKEfakeFAKEfake${String(n).padStart(4, '0')}/view?usp=drivesdk`;

// historical: số dòng đơn lịch sử; templates: số dòng mẫu FDx; tail: số dòng chỉ có công thức AD (không phải dòng mẫu)
export function fakeT12({ historical = 6, templates = 30, tail = 20 } = {}) {
  const cells = {}; const put = (r, c, o) => { cells[`${r},${c}`] = { ...(cells[`${r},${c}`] || {}), ...o }; };
  FAKE_HEADERS.forEach((h, c) => put(0, c, { uev: h.startsWith('=') ? { formulaValue: h } : h ? { stringValue: h } : undefined }));
  for (const k of Object.keys(cells)) if (!cells[k].uev) delete cells[k].uev;
  const rows = 1 + historical + templates + tail;
  for (let r = 1; r < 1 + historical + templates; r++) for (const [c, v] of Object.entries(FAKE_DV)) put(r, c, { dv: v });
  for (let i = 0; i < historical; i++) { // đơn lịch sử hư cấu (một số không có tracking — như bảng thật)
    const r = 1 + i; const n = r + 1;
    put(r, 0, { uev: { numberValue: i + 1 } }); put(r, 1, { uev: { numberValue: 12 } }); put(r, 2, { uev: { numberValue: 46380 + (i > 2 ? 1 : 0) }, fmt: { numberFormat: { type: 'DATE', pattern: 'd/m/yyyy' } } });
    put(r, 3, { uev: { stringValue: 'FDx' } }); put(r, 4, { uev: { stringValue: 'Thơ' } }); put(r, 5, { uev: { stringValue: 'HIST' + i } }); put(r, 6, { uev: { stringValue: 'hist_buyer_' + i } });
    for (const [c, f] of Object.entries(F(n))) put(r, Number(c), { uev: { formulaValue: f } });
    put(r, 11, { uev: { numberValue: 20 + i } }); put(r, 14, { uev: { numberValue: 1 } }); put(r, 15, { uev: { stringValue: 'đã đi' } });
    if (i === 1) put(r, 16, { uev: { stringValue: 'PDF' }, fmt: { textFormat: { link: { uri: fakeDriveUrl(901) } } } }); // liên kết native "PDF"
    else if (i === 2) put(r, 16, { uev: { formulaValue: `=HYPERLINK("${fakeDriveUrl(902)}","PDF")` } }); // công thức HYPERLINK
    else put(r, 16, { uev: { stringValue: fakeDriveUrl(900 + i) } });
    if (i !== 3) put(r, 33, { uev: { stringValue: '94000000000000000009' + String(i).padStart(2, '0') } }); // dòng 5 không có tracking
    put(r, 20, { uev: { stringValue: fakeDriveUrl(800 + i) } }); // U do seller nhập
  }
  for (let i = 0; i < templates; i++) { // dòng mẫu: B=12, D=FDx, công thức H/N/AD/AE
    const r = 1 + historical + i; const n = r + 1;
    put(r, 1, { uev: { numberValue: 12 } }); put(r, 3, { uev: { stringValue: 'FDx' } });
    for (const [c, f] of Object.entries(F(n))) put(r, Number(c), { uev: { formulaValue: f } });
  }
  for (let i = 0; i < tail; i++) { const r = 1 + historical + templates + i; put(r, 29, { uev: { formulaValue: F(r + 1)[29] } }); }
  return {
    spreadsheetId: DEMO_T12_ID, title: 'Order - NovaX (giả lập Demo) — KHÔNG phải bảng thật', timeZone: 'Asia/Saigon',
    sheets: [
      { sheetId: T12_GID, title: 'Poshmark US T12', rowCount: rows, colCount: 77, frozenRows: 1, frozenCols: 8, cells,
        protectedRanges: [{ protectedRangeId: 1, range: { sheetId: T12_GID, startColumnIndex: 11, endColumnIndex: 12 } }, { protectedRangeId: 2, range: { sheetId: T12_GID, startColumnIndex: 8, endColumnIndex: 12 } }],
        merges: [{ sheetId: T12_GID, startRowIndex: 4, endRowIndex: 6, startColumnIndex: 6, endColumnIndex: 7 }] },
      { sheetId: 178139783, title: 'Design T12', rowCount: 20, colCount: 10, cells: {} },
    ],
  };
}
