// Xuất Excel tương thích cấu trúc sheet "Poshmark US T12": 34 cột A:AH, cột Y để trống.
import ExcelJS from 'exceljs';
import { COLUMNS, enrichOrder, driveId } from './logic.js';

const LINK_FIELDS = new Set(['label_url', 'design_mt', 'design_ms', 'mockup_mt', 'mockup_ms', 'sleeve_left', 'sleeve_right', 'cross_front', 'cross_back', 'special_1', 'hood']);
const WIDTH = { A: 6, B: 7, C: 11, D: 8, E: 12, F: 9, G: 18, H: 28, I: 13, J: 7, K: 13, L: 9, M: 9, N: 9, O: 5, P: 10, Q: 14, R: 10, Y: 3, AD: 14, AE: 14, AG: 28, AH: 26 };

export async function buildWorkbook(orders, sheetName = 'Poshmark US T12') {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'POD Order Manager';
  wb.created = new Date();
  const ws = wb.addWorksheet(sheetName, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = COLUMNS.map(c => ({ key: c.letter, width: WIDTH[c.letter] || 16 }));
  const header = ws.getRow(1);
  COLUMNS.forEach((c, i) => { header.getCell(i + 1).value = c.letter === 'A' ? '' : c.title; });
  header.font = { bold: true }; header.alignment = { vertical: 'middle' };
  header.eachCell({ includeEmpty: true }, cell => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF7' } }; });

  orders.map(enrichOrder).forEach((o, idx) => {
    const r = idx + 2;
    const row = ws.getRow(r);
    for (const [i, c] of COLUMNS.entries()) {
      const cell = row.getCell(i + 1);
      const v = o[c.key];
      switch (c.letter) {
        case 'A': cell.value = o.stt; break;
        case 'B': cell.value = o.date ? { formula: `IF(C${r}="","",MONTH(C${r}))`, result: o.month } : ''; break;
        case 'C': if (o.date) { const [y, m, d] = o.date.split('-').map(Number); cell.value = new Date(Date.UTC(y, m - 1, d)); cell.numFmt = 'dd/mm/yyyy'; } break;
        case 'H': cell.value = { formula: `IF(OR(F${r}="",G${r}="",C${r}=""),"",F${r}&"_"&SUBSTITUTE(G${r},"_","")&"_"&TEXT(C${r},"DDMMYY"))`, result: o.ma_don }; break;
        case 'L': case 'M': cell.value = v === null || v === undefined ? null : Number(v); cell.numFmt = '"$"#,##0.00'; break;
        case 'N': cell.value = { formula: `IFERROR((L${r}-M${r})/$M${r},"")`, result: o.roi === null ? '' : o.roi }; cell.numFmt = '0.00%'; break;
        case 'O': cell.value = Number(o.qty) || 1; break;
        case 'Y': cell.value = null; break; // cột trống giữ nguyên vị trí
        case 'AD': case 'AE': {
          const src = c.letter === 'AD' ? 'U' : 'S';
          const id = driveId(c.letter === 'AD' ? o.mockup_mt : o.design_mt);
          cell.value = { formula: `IFERROR(_xlfn.IMAGE("https://drive.google.com/uc?export=view&id="&_xlfn.REGEXEXTRACT(${src}${r},"[-\\w]{25,}")),"")`, result: '' };
          if (!id) cell.value = { formula: cell.value.formula, result: '' };
          break;
        }
        case 'AH': cell.value = String(o.tracking || ''); cell.numFmt = '@'; break; // tracking luôn là text
        default:
          if (LINK_FIELDS.has(c.key) && v && /^https?:\/\//i.test(v)) { cell.value = { text: v, hyperlink: v }; cell.font = { color: { argb: 'FF1155CC' }, underline: true }; }
          else cell.value = v === null || v === undefined ? '' : v;
      }
    }
    row.commit();
  });
  ws.autoFilter = { from: 'A1', to: 'AH1' };
  return wb;
}
