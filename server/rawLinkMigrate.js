// Đổi các ô Label (Y) / Mockup MT (AB) / Mockup MS (AC) dạng rút gọn ("PDF"/"Mockup": =HYPERLINK hoặc liên kết native) → NGUYÊN link Drive gốc.
// node server/rawLinkMigrate.js <novax|TEAMCODE> [--apply]. Mặc định chỉ xem trước. Chỉ ghi userEnteredValue của đúng các ô đó
// (không đổi định dạng, không đụng cột/dòng khác). Giá trị cũ được sao lưu vào data/backups trước khi ghi.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { DATA_DIR } from './config.js';
import { gapi } from './google.js';
import { o27Settings } from './o27/model.js';

const COLS = { Y: 24, AB: 27, AC: 28 }; // Label, Mockup MT, Mockup MS
const SHORT = /^(PDF|Mockup)$/i;
function urlOf(v) {
  const f = v?.userEnteredValue?.formulaValue;
  if (f) { const m = f.match(/^=\s*HYPERLINK\s*\(\s*"((?:[^"]|"")*)"\s*,\s*"([^"]*)"\s*\)\s*$/i); return m && SHORT.test(m[2]) ? m[1].replace(/""/g, '"') : null; }
  const s = v?.userEnteredValue?.stringValue ?? v?.formattedValue;
  if (s && SHORT.test(String(s).trim())) { const run = (v.textFormatRuns || []).find(r => r.format?.link?.uri); return run?.format.link.uri || v.hyperlink || null; }
  return null;
}
export async function migrate(db, target, { apply = false } = {}) {
  let sid, gid, cid, label;
  if (target.toLowerCase() === 'novax') { const o = o27Settings(db, 'live'); sid = o.spreadsheet_id; gid = Number(o.gid ?? 0); cid = null; label = 'NovaX'; }
  else { const t = db.prepare('SELECT * FROM teams WHERE code = ?').get(target.toUpperCase()); if (!t) throw new Error('Không có Team ' + target); sid = t.sheet_spreadsheet_id; gid = Number(t.sheet_gid ?? 0); const g = db.prepare('SELECT is_legacy FROM google_connections WHERE id = ?').get(t.sheets_connection_id); cid = g && !g.is_legacy ? t.sheets_connection_id : null; label = t.code; }
  const meta = await gapi(db, `https://sheets.googleapis.com/v4/spreadsheets/${sid}?fields=properties.title,sheets(properties(sheetId,title))`, { cid });
  const sh = meta.sheets.find(s => s.properties.sheetId === gid); if (!sh) throw new Error('Không thấy worksheet gid ' + gid);
  const title = sh.properties.title; const changes = [];
  for (const [L, ci] of Object.entries(COLS)) {
    const g = await gapi(db, `https://sheets.googleapis.com/v4/spreadsheets/${sid}?includeGridData=true&ranges=${encodeURIComponent(`'${title}'!${L}2:${L}`)}&fields=${encodeURIComponent('sheets(data(startRow,rowData(values(userEnteredValue,formattedValue,textFormatRuns,hyperlink))))')}`, { cid });
    const d = g.sheets[0].data[0]; const start = d.startRow ?? 1;
    (d.rowData || []).forEach((rw, i) => { const v = rw.values?.[0]; const url = v && urlOf(v); if (url && /^https?:\/\//.test(url)) changes.push({ col: L, ci, row: start + i + 1, url, old: v.userEnteredValue || null, oldText: v.formattedValue || null, runs: v.textFormatRuns || null }); });
  }
  const out = { sheet: `${meta.properties.title} / ${title}`, target: label, Y: changes.filter(c => c.col === 'Y').length, AB: changes.filter(c => c.col === 'AB').length, AC: changes.filter(c => c.col === 'AC').length, applied: false };
  if (!apply || !changes.length) return { ...out, sample: changes.slice(0, 3).map(c => `${c.col}${c.row}: ${c.oldText} → ${c.url}`) };
  const bdir = path.join(DATA_DIR, 'backups'); fs.mkdirSync(bdir, { recursive: true });
  const bfile = path.join(bdir, `sheet-rawlink-${label}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(bfile, JSON.stringify({ spreadsheet_id: sid, gid, title, changes }, null, 1), { mode: 0o600 });
  for (let i = 0; i < changes.length; i += 200) {
    const requests = changes.slice(i, i + 200).map(c => ({ updateCells: { range: { sheetId: gid, startRowIndex: c.row - 1, endRowIndex: c.row, startColumnIndex: c.ci, endColumnIndex: c.ci + 1 }, rows: [{ values: [{ userEnteredValue: { stringValue: c.url }, textFormatRuns: [] }] }], fields: 'userEnteredValue,textFormatRuns' } }));
    await gapi(db, `https://sheets.googleapis.com/v4/spreadsheets/${sid}:batchUpdate`, { cid, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requests }) });
  }
  // xác minh
  let ok = 0;
  for (const [L] of Object.entries(COLS)) {
    const v = await gapi(db, `https://sheets.googleapis.com/v4/spreadsheets/${sid}/values/${encodeURIComponent(`'${title}'!${L}1:${L}`)}?valueRenderOption=FORMULA`, { cid });
    for (const c of changes.filter(x => x.col === L)) if (v.values?.[c.row - 1]?.[0] === c.url) ok++;
  }
  return { ...out, applied: true, verified: ok, total: changes.length, backup: bfile };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = process.argv[2];
  migrate(openDb('live'), target, { apply: process.argv.includes('--apply') }).then(r => { console.log(JSON.stringify(r, null, 1)); process.exit(0); }, e => { console.error('Lỗi:', e.message); process.exit(1); });
}
