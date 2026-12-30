// Đồng bộ theo Team: mỗi Team một nơi ghi SAN PM riêng, DÙNG CHUNG engine Order 2027 (cùng bảng o27_sync, cùng khoá nơi ghi,
// cùng bộ giới hạn quota) → hai worker không bao giờ ghi cùng một đơn vào cùng một nơi ghi.
import path from 'node:path';
import { modeDir } from '../config.js';
import { LiveSheets, FakeSheets, fakeSanPm, SPEC_HEADERS, quote } from '../o27/sheets.js';
import { apiCid } from '../connections.js';
import { inspectTemplate } from '../o27/template.js';
import { o27Settings } from '../o27/model.js';
import * as E from '../o27/engine.js';
import { getTeam, activity, notify, resolveNotification } from './service.js';

const now = () => new Date().toISOString();
// Không bao giờ ghi đơn vào các worksheet này
export const FORBIDDEN = ['RULE ĐIỀN FORM', 'TỔNG HỢP', 'SAN DEPOP', 'PAYOUT PM', 'PAYOUT DP', 'BẢNG GIÁ', 'ACCOUNT', 'Poshmark US T12'];
const isForbidden = t => FORBIDDEN.some(f => norm(f) === norm(t));

// ---------- Chuẩn hoá tiêu đề (khác biệt không ảnh hưởng nghiệp vụ) ----------
export const norm = s => String(s ?? '').normalize('NFC').replace(/[​-‍﻿]/g, '').replace(/\(\s*\*\s*\)/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const KEY_COLS = { F: 'ID POSHMARK/DEPOP', G: 'ID Cus.', Y: 'Label', Z: 'Design MT', AA: 'Design MS', AB: 'Mockup MT', AC: 'Mockup MS', AD: 'Image MT', AE: 'Image MS', AG: 'Tracking', C: 'Team', D: 'Seller', E: 'Tên acc' };
// Dynamic Column Mapping: tìm vị trí THỰC TẾ của từng cột theo tiêu đề (chuẩn hoá khoảng trắng, (*), xuống dòng, hoa/thường — KHÔNG fuzzy).
// Trả về { map: {key → chữ cột}, moved: [...], missing: [...] }. Engine chỉ ghi khi mọi cột nhập liệu đúng vị trí mẫu;
// cột bị dời → chặn ghi riêng Team đó (không bao giờ ghi nhầm cột), Admin bấm Test Connection sau khi sửa sheet.
const headerCache = new Map(); // spreadsheetId:gid → { at, headers }
export function cacheHeaders(spreadsheetId, gid, headers) { headerCache.set(`${spreadsheetId}:${gid}`, { at: Date.now(), headers }); }
export const cachedHeaders = (spreadsheetId, gid) => headerCache.get(`${spreadsheetId}:${gid}`) || null;
export function resolveColumns(headers) {
  const n = headers.map(norm); const map = {}; const moved = []; const missing = []; const dup = [];
  SPEC_HEADERS.forEach((h, i) => {
    const w = norm(h); const hits = n.reduce((a, x, j) => (x === w ? [...a, j] : a), []);
    if (!hits.length) { missing.push(h); return; }
    if (hits.length > 1) dup.push(h);
    const at = hits.includes(i) ? i : hits[0]; map[h] = colName(at);
    if (at !== i) moved.push({ header: h, expected: colName(i), actual: colName(at) });
  });
  return { map, moved, missing, dup, exact: !moved.length && !missing.length && !dup.length };
}
export function checkHeaders(headers) {
  const issues = []; const n = headers.map(norm); const want = SPEC_HEADERS.map(norm);
  const seen = new Map(); n.forEach((h, i) => { if (h && seen.has(h)) issues.push(`Tiêu đề trùng sau chuẩn hoá: "${headers[i]}" (cột ${i + 1} và ${seen.get(h) + 1})`); if (h) seen.set(h, i); });
  want.forEach((w, i) => {
    if (n[i] === w) return;
    const at = n.indexOf(w); const L = colName(i);
    if (at >= 0) issues.push(`Cột ${L} phải là "${SPEC_HEADERS[i]}" nhưng tiêu đề này đang ở cột ${colName(at)} (cột bị dịch/hoán đổi)`);
    else issues.push(`Cột ${L}: tiêu đề "${headers[i] ?? ''}" khác mẫu "${SPEC_HEADERS[i]}"`);
  });
  const critical = issues.filter(x => Object.keys(KEY_COLS).some(L => x.startsWith(`Cột ${L}:`) || x.startsWith(`Cột ${L} `)) || /trùng|dịch/.test(x));
  return { ok: !issues.length, issues, critical };
}
function colName(i) { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }

// ---------- Nơi ghi của Team ----------
export function teamDest(db, team) {
  if (!team?.sheet_spreadsheet_id || team.sheet_gid === null || team.sheet_gid === undefined) return null;
  const d = { team_id: team.id, spreadsheet_id: team.sheet_spreadsheet_id, gid: Number(team.sheet_gid), sheet_name: team.sheet_name || 'SAN PM', team_value: team.sheet_team_value || null,
    auto_sync: !!team.auto_sync, activation_at: team.activation_at, confirmed_at: team.confirmed_at, confirmed_dest: team.confirmed_dest, paused: team.paused || (team.sync_enabled ? null : 'Team đang tạm dừng đồng bộ'),
    last_success: team.last_success, last_error: team.last_error };
  d.save = patch => {
    const map = { paused: 'paused', last_error: 'last_error', last_success: 'last_success' }; const keys = Object.keys(patch).filter(k => map[k]);
    if (keys.length) db.prepare(`UPDATE teams SET ${keys.map(k => `${map[k]} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map(k => patch[k]), now(), team.id);
    if (patch.paused) { notify(db, `team-paused:${team.id}`, { level: 'error', title: `Team ${team.code}: tạm dừng đồng bộ`, message: patch.paused, team_id: team.id, link: `/teams/${team.id}` }); activity(db, 'sync.team_paused', { team_id: team.id, result: 'error', details: { reason: patch.paused } }); }
  };
  return d;
}
export const fakeFile = (mode, team) => path.join(modeDir(mode), `fake_team_${team.id}.json`);
export function fakeTeamSheet(team) {
  const f = fakeSanPm({ historical: 2, rows: 300 });
  f.spreadsheetId = team.sheet_spreadsheet_id; f.title = `Bảng giả lập Team ${team.code} (Demo)`;
  const sh = f.sheets[0]; sh.sheetId = Number(team.sheet_gid);
  const tv = team.sheet_team_value || team.name;
  for (const [k, c] of Object.entries(sh.cells)) { const [r, col] = k.split(',').map(Number); if (col === 2 && c.dv) c.dv = { ...c.dv, condition: { type: 'ONE_OF_LIST', values: [tv, 'Team khác'].map(v => ({ userEnteredValue: v })) } }; if (col === 2 && r > 0 && c.uev) c.uev = { stringValue: tv }; }
  return f;
}
export function sheetsForTeam(mode, db, team) {
  if (mode !== 'live') return FakeSheets.load(fakeFile(mode, team), () => fakeTeamSheet(team)); // Demo/test: không bao giờ gọi Google Sheets thật
  return new LiveSheets(db, team.sheet_spreadsheet_id, apiCid(db, team.sheets_connection_id)); // đúng Google Account của Team
}
export function teamTemplate(team) { try { return team.sheet_template ? JSON.parse(team.sheet_template) : null; } catch { return null; } }
export function teamCtx(base, team) {
  const dest = teamDest(base.db, team); if (!dest) return null;
  const tpl = teamTemplate(team); if (!tpl) return null;
  return { ...base, dest, tpl, sheets: base.sheetsOverride?.(team) || sheetsForTeam(base.mode, base.db, team) };
}

// ---------- Kiểm tra kết nối (CHỈ ĐỌC — không ghi thử lên Sheet thật) ----------
export async function testConnection(base, teamId) {
  const { db, mode } = base; const team = getTeam(db, teamId); if (!team) throw Object.assign(new Error('Không tìm thấy Team'), { status: 404 });
  if (!team.sheet_spreadsheet_id) throw new Error('Chưa nhập Spreadsheet URL/ID');
  const sheets = base.sheetsOverride?.(team) || sheetsForTeam(mode, db, { ...team, sheet_gid: team.sheet_gid ?? 0 });
  const steps = []; const step = (name, ok, detail = '') => { steps.push({ name, ok, detail }); return ok; };
  const out = { at: now(), steps, canRead: false, canEditMeta: null, templateOk: false, writeVerified: !!team.last_success, worksheets: [], gid: team.sheet_gid, title: null };
  let meta;
  try { meta = await sheets.meta(); out.canRead = step('Có quyền đọc bảng tính', true, meta.properties?.title || ''); out.title = meta.properties?.title; }
  catch (e) {
    const hint = e.status === 403 || e.status === 404 ? 'Mở file → Share → thêm Google Account đang kết nối với quyền Editor' : '';
    step('Có quyền đọc bảng tính', false, `${e.message}${hint ? ' — ' + hint : ''}`); return save(db, team, out, e.status);
  }
  out.worksheets = meta.sheets.map(s => ({ gid: s.properties.sheetId, title: s.properties.title }));
  // Tìm worksheet SAN PM theo GID đã cấu hình; chưa có GID → tìm theo tên (không mặc định GID = 0)
  let sh = team.sheet_gid !== null && team.sheet_gid !== undefined ? meta.sheets.find(s => s.properties.sheetId === Number(team.sheet_gid)) : null;
  if (!sh) sh = meta.sheets.find(s => norm(s.properties.title) === norm(team.sheet_name || 'SAN PM'));
  if (!step('Tìm thấy worksheet SAN PM', !!sh, sh ? `${sh.properties.title} (GID ${sh.properties.sheetId})` : `Không có worksheet "${team.sheet_name}"`)) return save(db, team, out);
  if (!step('Worksheet được phép ghi', !isForbidden(sh.properties.title) && norm(sh.properties.title) === norm(team.sheet_name || 'SAN PM'), sh.properties.title)) return save(db, team, out);
  out.gid = sh.properties.sheetId;
  if (team.sheet_gid === null || team.sheet_gid === undefined) db.prepare('UPDATE teams SET sheet_gid = ? WHERE id = ?').run(out.gid, team.id);
  if (sh.properties.title !== team.sheet_name) db.prepare('UPDATE teams SET sheet_name = ? WHERE id = ?').run(sh.properties.title, team.id); // tên thật (engine so khớp chính xác)
  // Quyền chỉnh sửa: Sheets API chỉ cho biết qua vùng bảo vệ (requestingUserCanEdit) — không xác định được thì ghi "chưa rõ"
  const prot = (sh.protectedRanges || []).filter(p => !p.warningOnly && (p.range?.startRowIndex ?? 0) <= 1 && (p.range?.endRowIndex ?? 1e9) > 1);
  out.canEditMeta = prot.length ? !prot.some(p => p.requestingUserCanEdit === false) : null;
  step('Quyền chỉnh sửa (theo metadata)', out.canEditMeta !== false, out.canEditMeta === null ? 'Chưa xác định được qua metadata — sẽ xác minh ở lần ghi thật đầu tiên' : out.canEditMeta ? 'Có' : 'Có vùng bảo vệ chặn tài khoản này');
  const find = t => meta.sheets.find(s => norm(s.properties.title) === norm(t));
  let tpl;
  try { tpl = await inspectTemplate(sheets, { gid: out.gid, title: sh.properties.title, rulesGid: find('RULE ĐIỀN FORM')?.properties.sheetId ?? -1, pricingGid: find('BẢNG GIÁ')?.properties.sheetId ?? -1 }); }
  catch (e) { step('Đọc mẫu SAN PM', false, e.message); return save(db, team, out, e.status); }
  const hc = checkHeaders(tpl.columns.map(c => c.header));
  const rc = resolveColumns(tpl.columns.map(c => c.header)); cacheHeaders(team.sheet_spreadsheet_id, out.gid, tpl.columns.map(c => c.header));
  out.columnMap = rc.map; out.columnsMoved = rc.moved; out.columnsMissing = rc.missing;
  if (rc.moved.length) step('Vị trí cột theo tiêu đề', false, rc.moved.slice(0, 5).map(m => `${m.header}: ${m.expected} → ${m.actual}`).join('; ') + ' — chặn ghi Team này cho tới khi sửa sheet'); else step('Vị trí cột theo tiêu đề', true, `Tracking ở cột ${rc.map.Tracking || '?'}`);
  out.templateOk = step('Template SAN PM hợp lệ', !hc.critical.length, hc.ok ? '39 cột A:AM đúng mẫu' : hc.issues.slice(0, 6).join('; '));
  out.headerIssues = hc.issues;
  const teamOpts = tpl.columns[2]?.validation?.values || [];
  const tv = team.sheet_team_value || team.name;
  const tvOk = !teamOpts.length || teamOpts.some(v => norm(v) === norm(tv));
  step('Giá trị Team có trong dropdown cột C', tvOk, teamOpts.length ? `"${tv}" — dropdown: ${teamOpts.slice(0, 12).join(' | ')}` : 'Cột C không có dropdown');
  out.teamOptions = teamOpts;
  const formulas = ['O', 'P', 'R', 'S', 'X'].filter(L => tpl.columns.find(c => c.letter === L)?.formula);
  step('Công thức tài chính (O, P, R, S, X) — không ghi đè', true, formulas.length ? `Thấy công thức ở ${formulas.join(', ')}` : 'Không thấy công thức — vẫn không ghi các cột này');
  out.automation = tpl.automation;
  out.findings = tpl.findings.slice(0, 20);
  db.prepare('UPDATE teams SET sheet_template = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(tpl), now(), team.id);
  if (out.templateOk && tvOk) resolveNotification(db, `team-template:${team.id}`);
  else notify(db, `team-template:${team.id}`, { level: 'error', title: `Team ${team.code}: SAN PM chưa hợp lệ`, message: steps.filter(s => !s.ok).map(s => `${s.name}: ${s.detail}`).join('; '), team_id: team.id, link: `/teams/${team.id}` });
  return save(db, team, out);
}
function save(db, team, out, status) {
  out.ok = out.steps.every(s => s.ok);
  db.prepare('UPDATE teams SET sheet_check = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(out), now(), team.id);
  activity(db, 'team.test_connection', { team_id: team.id, result: out.ok ? 'ok' : 'error', error_code: status ? String(status) : null, details: { steps: out.steps.map(s => `${s.ok ? '✓' : '✗'} ${s.name}`) } });
  return out;
}

// Xác nhận nơi ghi (Admin bấm trong giao diện) → chỉ từ lúc này đơn của Team đi về Sheet của Team
export function confirmDestination(db, teamId, mode = 'live') {
  const team = getTeam(db, teamId); const chk = team?.sheet_check ? JSON.parse(team.sheet_check) : null;
  if (!team) throw new Error('Không tìm thấy Team');
  if (!chk?.ok || !team.sheet_template) throw new Error('Cần "Test Connection" thành công trước khi xác nhận nơi ghi');
  if (Number(chk.gid) !== Number(team.sheet_gid)) throw new Error('Worksheet đã đổi sau lần kiểm tra — kiểm tra lại');
  if (team.mapping_note && !team.mapping_confirmed_at) throw new Error(`Cần xác nhận mapping trước: ${team.mapping_note}`);
  const legacy = o27Settings(db, mode); // nơi ghi Order 2027 hiện tại
  db.prepare('UPDATE teams SET confirmed_at = ?, confirmed_dest = ?, dest_active = 1, paused = NULL, updated_at = ? WHERE id = ?').run(now(), `${team.sheet_spreadsheet_id}:${team.sheet_gid}`, now(), team.id);
  activity(db, 'team.destination_confirm', { team_id: team.id, details: { dest: `${team.sheet_spreadsheet_id}:${team.sheet_gid}`, same_as_order2027: legacy.spreadsheet_id === team.sheet_spreadsheet_id && Number(legacy.gid) === Number(team.sheet_gid) } });
  return getTeam(db, team.id);
}
// Admin xác nhận mapping đặc biệt (vd. Team DC ↔ file "1. DP-PM TEAM ĐỨC", giá trị dropdown "Team Đức")
export function confirmMapping(db, teamId) {
  const team = getTeam(db, teamId); if (!team) throw new Error('Không tìm thấy Team');
  db.prepare('UPDATE teams SET mapping_confirmed_at = ?, updated_at = ? WHERE id = ?').run(now(), now(), team.id);
  activity(db, 'team.mapping_confirm', { team_id: team.id, details: { note: team.mapping_note, sheet: team.sheet_spreadsheet_id, team_value: team.sheet_team_value } });
  return getTeam(db, team.id);
}
export function setAutoSync(db, teamId, on) {
  const team = getTeam(db, teamId); if (!team) throw new Error('Không tìm thấy Team');
  if (on && !team.dest_active) throw new Error('Cần xác nhận nơi ghi trước khi bật Auto Sync');
  // activation_at chỉ đặt MỘT lần (lần bật đầu tiên) — không reset khi tắt/bật lại hay khởi động lại → không tự đẩy đơn lịch sử
  db.prepare('UPDATE teams SET auto_sync = ?, activation_at = COALESCE(activation_at, ?), updated_at = ? WHERE id = ?').run(on ? 1 : 0, on ? now() : null, now(), team.id);
  // Admin bật Auto Sync cho Team = cho phép Google Account Sheets của Team ghi (không thì đơn bị chặn im lặng)
  if (on && team.sheets_connection_id) { try { db.prepare('UPDATE google_connections SET sheets_sync_enabled = 1, updated_at = ? WHERE id = ? AND is_legacy = 0').run(now(), team.sheets_connection_id); } catch { /* trước v8 */ } }
  activity(db, on ? 'team.auto_sync_on' : 'team.auto_sync_off', { team_id: team.id });
  return getTeam(db, team.id);
}

// ---------- Hàng chờ của Team (dùng lại engine) ----------
const MODULE = 'ORDER_2027';
export function queueTeamOrders(base, teamId, orderIds) {
  const team = getTeam(base.db, teamId); const c = teamCtx(base, team); if (!c) throw new Error('Team chưa có nơi ghi đã kiểm tra');
  if (!team.dest_active) throw new Error('Cần xác nhận nơi ghi trước');
  const own = orderIds.filter(id => base.db.prepare('SELECT team_id FROM orders WHERE id = ?').get(id)?.team_id === team.id);
  return E.queueOrders(c, own);
}
export async function previewTeam(base, teamId, orderIds) {
  const team = getTeam(base.db, teamId); const c = teamCtx(base, team); if (!c) throw new Error('Team chưa có nơi ghi đã kiểm tra (Test Connection)');
  let ids = orderIds?.length ? orderIds : base.db.prepare(`SELECT o.id FROM orders o WHERE o.team_id = ? AND o.deleted_at IS NULL AND o.tracking <> '' AND NOT EXISTS (SELECT 1 FROM o27_sync s WHERE s.local_order_id = o.id AND s.destination_spreadsheet_id = ? AND s.destination_worksheet_gid = ? AND s.synchronization_status = 'synced') ORDER BY o.created_at DESC LIMIT 5`).all(team.id, team.sheet_spreadsheet_id, team.sheet_gid).map(r => r.id);
  ids = ids.filter(id => base.db.prepare('SELECT team_id FROM orders WHERE id = ?').get(id)?.team_id === team.id);
  if (!ids.length) return { plans: [], destination: { team: team.code } };
  return E.plan(c, ids, { forWrite: false });
}
export function retryTeam(base, teamId, orderIds) {
  const team = getTeam(base.db, teamId); const c = teamCtx(base, team); if (!c) throw new Error('Team chưa có nơi ghi');
  const ids = orderIds?.length ? orderIds : base.db.prepare(`SELECT DISTINCT local_order_id id FROM o27_sync WHERE destination_spreadsheet_id = ? AND destination_worksheet_gid = ? AND module_name = ? AND synchronization_status IN ('error','pending')`).all(team.sheet_spreadsheet_id, team.sheet_gid, MODULE).map(r => r.id);
  E.requeue(c, ids); activity(base.db, 'sync.retry', { team_id: team.id, details: { orders: ids.length } });
  return ids.length;
}

// ---------- Worker nền: một vòng lặp cho MỌI Team, xoay vòng công bằng, dùng chung giới hạn quota ----------
let rr = 0;
// Connection mới mặc định TẮT ghi Sheets cho tới khi Admin bật (công tắc "Đồng bộ đơn hàng")
export function sheetsAllowed(db, team) {
  if (!team?.sheets_connection_id) return true;
  try { const g = db.prepare('SELECT is_legacy, sheets_sync_enabled FROM google_connections WHERE id = ?').get(team.sheets_connection_id); return !g || !!g.is_legacy || !!g.sheets_sync_enabled; } catch { return true; }
}
export async function teamWorkerTick(base) {
  const { db } = base; const out = [];
  const teams = db.prepare("SELECT * FROM teams WHERE status = 'active' AND dest_active = 1 AND sync_enabled = 1 AND paused IS NULL ORDER BY id").all();
  if (!teams.length) return out;
  rr = (rr + 1) % teams.length;
  for (const team of [...teams.slice(rr), ...teams.slice(0, rr)]) {
    if (E.syncCooldown.until > Date.now()) break; // quota chung của tài khoản Google đang bị giới hạn
    const c = teamCtx(base, team); if (!c) continue;
    if (!sheetsAllowed(db, team)) continue; // Google Account của Team đang tắt "Đồng bộ Sheets" → không ghi
    try {
      const r = team.intake_enabled ? await E.workerTick(c) : []; // workerTick tự giới hạn ≤10 đơn/lượt/Team
      for (const x of r) {
        out.push({ team: team.code, ...x });
        if (x.status === 'synced') activity(db, 'sync.success', { team_id: team.id, order_id: x.orderId });
        else if (['error', 'review'].includes(x.status)) activity(db, 'sync.failed', { team_id: team.id, order_id: x.orderId, result: 'error', details: { message: x.message } });
      }
      const due = E.mockupFillDue(db, base.mode, 3, c.dest);
      if (due.length) await E.fillMockupCells(c, due);
    } catch (e) { out.push({ team: team.code, status: 'error', message: e.message }); db.prepare('UPDATE teams SET last_error = ? WHERE id = ?').run(`${now()} — ${e.message}`, team.id); }
  }
  return out;
}
export { quote };
