// OAuth Client theo từng Google connection (mỗi connection có thể thuộc một Google Cloud Project khác).
// - Client cũ (NovaX): giữ nguyên ở settings.google_oauth — không di chuyển, không ghi đè.
// - Client khác: file JSON riêng trong <DATA_DIR>/credentials/<ref>/oauth_client.json (thư mục 700, file 600, nằm trong data/ đã .gitignore).
// Client secret chỉ dùng ở backend để đổi mã/refresh token; không trả về API/giao diện, không ghi log.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './config.js';
import { getSetting } from './db.js';

export const LEGACY_CLIENT = 'legacy';
const dirOf = ref => path.join(DATA_DIR, 'credentials', ref);
const fileOf = ref => path.join(dirOf(ref), 'oauth_client.json');
const REF_RE = /^[a-z0-9_-]{2,32}$/;

// Kiểm tra file Web Client JSON của Google (không trả secret)
export function validateClientJson(obj, redirectUri) {
  const w = obj?.web; const errs = [];
  if (!w) errs.push('Không phải OAuth Client loại "Web application" (thiếu khoá "web")');
  for (const k of ['client_id', 'client_secret', 'project_id', 'auth_uri', 'token_uri', 'redirect_uris']) if (w && !w[k]) errs.push(`Thiếu web.${k}`);
  if (w?.client_id && !/\.apps\.googleusercontent\.com$/.test(w.client_id)) errs.push('client_id không đúng định dạng Google');
  if (w?.token_uri && !/^https:\/\/oauth2\.googleapis\.com\/token$/.test(w.token_uri)) errs.push('token_uri lạ: ' + w.token_uri);
  if (w?.redirect_uris && redirectUri && !w.redirect_uris.includes(redirectUri)) errs.push(`redirect_uris không có ${redirectUri}`);
  return { ok: !errs.length, errors: errs, project_id: w?.project_id || null, client_id_hint: w?.client_id ? w.client_id.split('-')[0] + '…' : null, redirect_uris: w?.redirect_uris || [] };
}

export function saveClient(ref, obj, redirectUri) {
  if (!REF_RE.test(ref) || ref === LEGACY_CLIENT) throw new Error('Mã OAuth Client không hợp lệ');
  const v = validateClientJson(obj, redirectUri); if (!v.ok) throw new Error('OAuth Client JSON không hợp lệ: ' + v.errors.join('; '));
  fs.mkdirSync(dirOf(ref), { recursive: true, mode: 0o700 }); fs.chmodSync(dirOf(ref), 0o700);
  const w = obj.web;
  const keep = { web: { client_id: w.client_id, client_secret: w.client_secret, project_id: w.project_id, auth_uri: w.auth_uri, token_uri: w.token_uri, redirect_uris: w.redirect_uris } };
  const tmp = fileOf(ref) + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(keep, null, 2), { mode: 0o600 }); fs.renameSync(tmp, fileOf(ref)); fs.chmodSync(fileOf(ref), 0o600);
  cache.delete(ref);
  return v;
}

const cache = new Map();
// { client_id, client_secret, project_id, ref } hoặc null
export function getClient(db, ref) {
  if (!ref || ref === LEGACY_CLIENT) { const g = getSetting(db, 'google_oauth', {}) || {}; return g.client_id ? { client_id: g.client_id, client_secret: g.client_secret, project_id: null, ref: LEGACY_CLIENT } : null; }
  if (cache.has(ref)) return cache.get(ref);
  try { const w = JSON.parse(fs.readFileSync(fileOf(ref), 'utf8')).web; const c = { client_id: w.client_id, client_secret: w.client_secret, project_id: w.project_id, ref }; cache.set(ref, c); return c; }
  catch { return null; }
}
// Thông tin công khai (không secret) để hiển thị
export function clientInfo(db, ref) {
  const c = getClient(db, ref);
  if (!c) return { ref: ref || LEGACY_CLIENT, configured: false };
  let mode = null; if (ref && ref !== LEGACY_CLIENT) { try { mode = (fs.statSync(fileOf(ref)).mode & 0o777).toString(8); } catch { /* */ } }
  return { ref: c.ref, configured: true, project_id: c.project_id, client_id_hint: c.client_id.split('-')[0] + '…', file_mode: mode };
}
export const clearClientCache = () => cache.clear();
