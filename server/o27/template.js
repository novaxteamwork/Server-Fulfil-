// Mẫu SAN PM: cấu hình cột A:AM + định dạng + dropdown + công thức.
// - Mặc định lấy theo đặc tả (version "spec-default").
// - "Đọc mẫu SAN PM" đọc bảng thật CHỈ ĐỌC qua Google Sheets API và lưu bản có phiên bản.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../config.js';
import { modeDir } from '../config.js';
import { LETTERS, LAST_LETTER, NCOLS, colLetter, colIndex, quote } from './a1.js';
import { SPEC_HEADERS } from './sheets.js';
import { mappedSheets, normHeader, describeLayout } from './layout.js';

// Vai trò từng cột trong luồng ứng dụng:
//  order  = giá trị cấp đơn (lấy từ đơn/tài khoản), item = cấp dòng sản phẩm (người bán nhập),
//  auto   = do Google Sheets tự tính (KHÔNG BAO GIỜ ghi), month = A (chỉ ghi khi bảng không có cơ chế tự động)
//  sheet  = người bán điền trực tiếp trên SAN PM (Sleeve/Special/Seller note FF) — ứng dụng KHÔNG ghi
// Tracking: F (ID POSHMARK/DEPOP) + cột Tracking riêng ở AK (trước 28/12/2026 là AG).
export const COLS = [
  ['A', 'month', 'month'], ['B', 'date', 'order'], ['C', 'team', 'order'], ['D', 'seller', 'order'], ['E', 'acc_name', 'order'], ['F', 'id_pm', 'order'],
  ['G', 'buyer_id', 'order'], ['H', 'id_order', 'auto'], ['I', 'loai_ao', 'item'], ['J', 'size', 'item'], ['K', 'so_mat', 'item'], ['L', 'color', 'item'],
  ['M', 'qty', 'item'], ['N', 'earning', 'order'], ['O', 'base_cost', 'auto'], ['P', 'handle_fee', 'auto'], ['Q', 'phi_phat_sinh', 'item'], ['R', 'total_cost', 'auto'],
  ['S', 'roi', 'auto'], ['T', 'trang_thai', 'item'], ['U', 'cong_nghe', 'item'], ['V', 'nha_in', 'item'], ['W', 'key', 'auto'], ['X', 'ma_code', 'auto'],
  ['Y', 'label', 'order'], ['Z', 'design_mt', 'item'], ['AA', 'design_ms', 'item'], ['AB', 'mockup_mt', 'item'], ['AC', 'mockup_ms', 'item'],
  ['AD', 'image_mt', 'item'], ['AE', 'image_ms', 'item'], ['AF', 'sleeve_left', 'sheet'], ['AG', 'sleeve_right', 'sheet'], ['AH', 'special_design', 'sheet'],
  ['AI', 'variant', 'item'], ['AJ', 'seller_note_ff', 'sheet'], ['AK', 'tracking', 'order'], ['AL', 'id_pressify', 'sheet'], ['AM', 'base_code_ff', 'sheet'],
].map(([letter, key, role], i) => ({ letter, index: i, key, role, header: SPEC_HEADERS[i] }));
export const COL_BY_KEY = Object.fromEntries(COLS.map(c => [c.key, c]));
export const COL_BY_LETTER = Object.fromEntries(COLS.map(c => [c.letter, c]));
// Cột nhập liệu dùng để xác định "dòng đơn cuối cùng" (bỏ qua cột công thức)
// AD (Image MT) là công thức MAP kéo sẵn xuống cuối bảng → KHÔNG dùng để tìm dòng cuối
export const INPUT_LETTERS = ['B', 'C', 'D', 'E', 'F', 'G', 'I', 'J', 'K', 'L', 'M', 'N', 'Q', 'T', 'U', 'V', 'Y', 'Z', 'AA', 'AB', 'AC', 'AE', 'AF', 'AG', 'AH', 'AI', 'AJ', 'AK', 'AL', 'AM'];
const KNOWN_FORMULAS = { O: true, P: true, R: true, S: true, X: true }; // đã quan sát trong đặc tả

export const DEFAULT_TEMPLATE = {
  version: 'spec-default', source: 'spec', inspected_at: null,
  spreadsheet: { id: '12q2KlPcqShNxfxfTOrQsPOqON-mFBGs3AjYNKE6h7hI', title: '', timeZone: 'Asia/Ho_Chi_Minh' },
  sheet: { title: 'SAN PM', gid: 0, rowCount: null, frozenRows: 1, frozenCols: 0 },
  rulesSheet: { title: 'RULE ĐIỀN FORM', gid: 220006006 }, pricingSheet: { title: 'BẢNG GIÁ ', gid: 1680861876 },
  headerHeight: 42, rowHeight: 24,
  columns: COLS.map(c => ({ letter: c.letter, header: c.header, width: null, hidden: false, headerFormat: null, cellFormat: null,
    formula: KNOWN_FORMULAS[c.letter] ? { row: 2, text: '(theo đặc tả — chưa đọc từ bảng thật)', kind: 'array' } : null, validation: null })),
  conditionalFormats: [], protectedRanges: [], merges: [], rules: [], findings: ['Chưa đọc mẫu từ Google Sheets — đang dùng cấu trúc theo đặc tả.'],
  automation: { A: 'unknown', H: 'unknown', W: 'unknown' },
};

export const templateFile = mode => (mode === 'live' ? path.join(ROOT, 'config', 'order_2027_template.json') : path.join(modeDir(mode), 'order_2027_template.json'));
export function loadTemplate(mode) {
  try { const f = templateFile(mode); if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* dùng mặc định */ }
  return structuredClone(DEFAULT_TEMPLATE);
}
export function saveTemplate(mode, t) {
  const f = templateFile(mode); fs.mkdirSync(path.dirname(f), { recursive: true });
  if (fs.existsSync(f)) { // giữ bản cũ để so sánh/khôi phục
    const hist = path.join(path.dirname(f), 'order_2027_template.history'); fs.mkdirSync(hist, { recursive: true });
    const old = JSON.parse(fs.readFileSync(f, 'utf8')); fs.copyFileSync(f, path.join(hist, `${old.version}.json`));
  }
  fs.writeFileSync(f, JSON.stringify(t, null, 2));
}

const rgb = c => (c && (c.red !== undefined || c.green !== undefined || c.blue !== undefined) ? '#' + [c.red, c.green, c.blue].map(x => Math.round((x || 0) * 255).toString(16).padStart(2, '0')).join('') : null);
const colorOf = (fmt, k) => rgb(fmt?.[k + 'Style']?.rgbColor || fmt?.[k]);
function fmtSummary(f) {
  if (!f) return null;
  const t = f.textFormat || {};
  return { bg: colorOf(f, 'backgroundColor'), color: rgb(t.foregroundColorStyle?.rgbColor || t.foregroundColor), fontFamily: t.fontFamily || null, fontSize: t.fontSize || null,
    bold: !!t.bold, italic: !!t.italic, hAlign: f.horizontalAlignment || null, vAlign: f.verticalAlignment || null, wrap: f.wrapStrategy || null,
    numberFormat: f.numberFormat || null, borders: f.borders ? Object.fromEntries(Object.entries(f.borders).map(([k, b]) => [k, { style: b.style, color: rgb(b.colorStyle?.rgbColor || b.color) }])) : null };
}
const uevText = u => (u ? u.formulaValue ?? u.stringValue ?? (u.numberValue !== undefined ? String(u.numberValue) : u.boolValue !== undefined ? String(u.boolValue) : '') : '');

// Đọc mẫu thật (CHỈ ĐỌC). sheets: LiveSheets/FakeSheets. Không ghi gì lên Google Sheets.
export async function inspectTemplate(raw, { gid = 0, title = 'SAN PM', rulesGid = 220006006, pricingGid = 1680861876 } = {}) {
  const findings = [];
  // Cột của worksheet SAN PM được đọc theo TÊN tiêu đề (alias có kiểm soát) → columns[] luôn ở vị trí logic A:AM
  const sheets = mappedSheets(raw, title);
  const meta = await sheets.meta();
  const sh = meta.sheets.find(s => s.properties.sheetId === Number(gid));
  if (!sh) throw new Error(`Không tìm thấy worksheet GID ${gid} trong bảng tính`);
  if (sh.properties.title !== title) throw new Error(`Worksheet GID ${gid} tên là "${sh.properties.title}", không phải "${title}" — có thể đã bị đổi tên. Dừng để tránh ghi sai.`);
  const T = quote(title);
  const lay = await sheets.refreshLayout();
  if (lay.fatal.length) findings.push('Lỗi tiêu đề (chặn ghi): ' + lay.fatal.join('; '));
  if (lay.warnings.length) findings.push('Thiếu cột không bắt buộc (ứng dụng không ghi các cột này): ' + lay.warnings.join('; '));
  if (lay.renamed.length || lay.moved.length) findings.push('Ánh xạ cột theo tên tiêu đề: ' + describeLayout(lay));
  const head = await sheets.gridData(`${T}!A1:${LAST_LETTER}8`);
  const d = head.sheets[0].data[0];
  const rows = d.rowData || [];
  const cellAt = (r, c) => rows[r]?.values?.[c] || {};
  const headers = LETTERS.map((_, c) => cellAt(0, c).formattedValue ?? uevText(cellAt(0, c).userEnteredValue));

  // Dòng đơn cuối (theo cột nhập liệu) để lấy mẫu công thức/validation ở các dòng gần cuối
  const vr = await sheets.values(['B', 'E', 'F', 'AK'].map(L => `${T}!${L}2:${L}`), { major: 'COLUMNS' });
  const lastRow = Math.max(1, ...vr.valueRanges.map(v => 1 + (v.values?.[0]?.length || 0)));
  let tail = [];
  if (lastRow > 8) { const g = await sheets.gridData(`${T}!A${Math.max(9, lastRow - 3)}:${LAST_LETTER}${lastRow + 2}`); tail = g.sheets[0].data[0].rowData || []; }

  const columns = [];
  for (let c = 0; c < NCOLS; c++) {
    const L = colLetter(c);
    const samples = [...rows.slice(1), ...tail].map(rw => rw?.values?.[c] || {});
    const f2 = cellAt(1, c).userEnteredValue?.formulaValue;
    // =HYPERLINK("<link>","PDF"/"Mockup") là DỮ LIỆU (link nhãn/ảnh do ứng dụng hoặc người bán nhập), không phải cột công thức tự tính
    const isLinkValue = f => /^=\s*HYPERLINK\s*\(\s*"[^"]*"\s*(,\s*"[^"]*"\s*)?\)\s*$/i.test(f || '');
    const calc = samples.filter(s => s.userEnteredValue?.formulaValue && !isLinkValue(s.userEnteredValue.formulaValue));
    const formula = f2 && /ARRAYFORMULA|MAP\s*\(|BYROW|SCAN|LAMBDA/i.test(f2) ? { row: 2, text: f2, kind: 'array' }
      : calc.length ? { row: null, text: calc[0].userEnteredValue.formulaValue, kind: 'per-row' } : null;
    const dvCell = samples.find(s => s.dataValidation);
    let validation = null;
    if (dvCell) {
      const cond = dvCell.dataValidation.condition || {};
      validation = { type: cond.type, strict: !!dvCell.dataValidation.strict, showDropdown: !!dvCell.dataValidation.showCustomUi, values: [], source: null };
      if (cond.type === 'ONE_OF_LIST') validation.values = (cond.values || []).map(v => v.userEnteredValue).filter(v => v !== undefined && v !== '');
      else if (cond.type === 'ONE_OF_RANGE') {
        validation.source = String(cond.values?.[0]?.userEnteredValue || '').replace(/^=/, '');
        try {
          const src = await raw.values([validation.source.replace(/\$/g, '')]);
          validation.values = [...new Set((src.valueRanges[0].values || []).flat().map(x => String(x)).filter(x => x.trim() !== ''))];
        } catch (e) { findings.push(`Cột ${L}: không đọc được nguồn dropdown ${validation.source}: ${e.message}`); }
      } else findings.push(`Cột ${L}: kiểu kiểm tra dữ liệu ${cond.type} — hiển thị gần đúng`);
    }
    const dataFmt = samples.find(s => s.userEnteredFormat || s.effectiveFormat);
    columns.push({ letter: L, header: headers[c] || '', width: d.columnMetadata?.[c]?.pixelSize || null, hidden: !!d.columnMetadata?.[c]?.hiddenByUser,
      headerFormat: fmtSummary(cellAt(0, c).effectiveFormat || cellAt(0, c).userEnteredFormat), cellFormat: fmtSummary(dataFmt?.effectiveFormat || dataFmt?.userEnteredFormat),
      formula, validation, note: cellAt(0, c).note || null });
  }
  // So khớp tiêu đề với đặc tả A:AM
  const mismatch = columns.filter((c, i) => c.header && normHeader(c.header) !== normHeader(SPEC_HEADERS[i]) && !lay.renamed.some(r => r.key === c.letter)).map(c => `${c.letter}: "${c.header}" (đặc tả: "${SPEC_HEADERS[colIndex(c.letter)]}")`);
  if (mismatch.length) findings.push('Tiêu đề khác đặc tả (ứng dụng dùng đúng tiêu đề thật): ' + mismatch.join('; '));
  if (lay.unknown.length) findings.push(`Có cột không thuộc mẫu: ${lay.unknown.slice(0, 8).map(u => `${u.letter} "${u.header}"`).join(', ')} — ứng dụng không ghi vào đó`);

  const automation = {};
  for (const L of ['A', 'H', 'W']) {
    const col = columns[colIndex(L)];
    automation[L] = col.formula ? `formula:${col.formula.kind}` : 'none-found';
    if (!col.formula) findings.push(`Cột ${L} (${col.header}): không thấy công thức trong bảng — có thể do Apps Script (onEdit). Ứng dụng ${L === 'A' ? 'tự điền Tháng từ cột B' : 'KHÔNG ghi cột này'}; Apps Script không chạy khi ghi qua API.`);
  }
  for (const L of ['O', 'P', 'R', 'S', 'X']) if (!columns[colIndex(L)].formula) findings.push(`Cảnh báo: không thấy công thức ở cột ${L} (đặc tả nói có ARRAYFORMULA/MAP) — vẫn KHÔNG ghi cột này.`);

  // RULE ĐIỀN FORM (đọc dạng dữ liệu, không thực thi)
  let rules = [];
  const rs = meta.sheets.find(s => s.properties.sheetId === Number(rulesGid));
  if (rs) { const v = await raw.values([`${quote(rs.properties.title)}!A1:J120`]); rules = (v.valueRanges[0].values || []).map(r => r.map(x => String(x).slice(0, 2000))).filter(r => r.some(x => x.trim())); }
  else findings.push(`Không thấy sheet RULE ĐIỀN FORM (GID ${rulesGid})`);
  const ps = meta.sheets.find(s => s.properties.sheetId === Number(pricingGid));
  if (!ps) findings.push(`Không thấy sheet BẢNG GIÁ (GID ${pricingGid})`);
  else if (ps.properties.title !== 'BẢNG GIÁ ') findings.push(`Tên sheet giá là "${ps.properties.title}" (đặc tả: "BẢNG GIÁ " có dấu cách cuối)`);

  const gp = sh.properties.gridProperties || {};
  const t = {
    version: 'sheet-' + new Date().toISOString().replace(/[-:]/g, '').slice(0, 15), source: 'google', inspected_at: new Date().toISOString(),
    spreadsheet: { id: meta.spreadsheetId, title: meta.properties.title, timeZone: meta.properties.timeZone },
    sheet: { title, gid: Number(gid), rowCount: gp.rowCount, frozenRows: gp.frozenRowCount || 0, frozenCols: gp.frozenColumnCount || 0, lastOrderRow: lastRow },
    rulesSheet: { title: rs?.properties.title || 'RULE ĐIỀN FORM', gid: rulesGid }, pricingSheet: { title: ps?.properties.title || 'BẢNG GIÁ ', gid: pricingGid },
    headerHeight: d.rowMetadata?.[0]?.pixelSize || 42, rowHeight: d.rowMetadata?.[1]?.pixelSize || 21,
    columns, automation, rules,
    layout: { phys: lay.phys, moved: lay.moved, renamed: lay.renamed, fatal: lay.fatal, warnings: lay.warnings, identity: lay.identity },
    conditionalFormats: (sh.conditionalFormats || []).slice(0, 200).map(cf => ({ ranges: cf.ranges, type: cf.booleanRule?.condition?.type || (cf.gradientRule ? 'GRADIENT' : null),
      values: (cf.booleanRule?.condition?.values || []).map(v => v.userEnteredValue), format: fmtSummary(cf.booleanRule?.format) })),
    protectedRanges: (sh.protectedRanges || []).map(p => ({ range: p.range, description: p.description || '', warningOnly: !!p.warningOnly, canEdit: p.requestingUserCanEdit === true })), // canEdit: Google Account đang kết nối nằm trong danh sách được sửa
    merges: (sh.merges || []).slice(0, 500),
    findings,
  };
  return t;
}
