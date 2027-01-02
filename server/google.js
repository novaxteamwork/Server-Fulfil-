// Google OAuth2 + Gmail API + Drive API qua REST (fetch). Chỉ dùng trong chế độ Live.
// Scope: gmail.readonly (đọc email nhãn), drive.file (chỉ file do ứng dụng tạo/được chọn), spreadsheets (Order 2027 → SAN PM).
import { getSetting, setSetting } from './db.js';
import crypto from 'node:crypto';
import { getClient, LEGACY_CLIENT } from './oauthClients.js';

// spreadsheets: đọc mẫu SAN PM + ghi đơn Order 2027 (chỉ khi người dùng bật đồng bộ). Thêm scope cần kết nối lại Google một lần.
export const SCOPES = ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/drive.file', 'https://www.googleapis.com/auth/spreadsheets'];

export function oauthConfig(db) { return getSetting(db, 'google_oauth', { client_id: '', client_secret: '', api_key: '' }); }

// ---------- Multi Google Connection ----------
// Mỗi Google Account = 1 connection với khoá lưu token RIÊNG (token_key). Connection cũ (NovaX, is_legacy) dùng đúng
// khoá cũ 'google_tokens' → token/refresh token hiện tại không bị di chuyển hay ghi đè. Gọi không truyền cid = connection cũ.
export const LEGACY_TOKEN_KEY = 'google_tokens';
export function connection(db, cid) {
  try {
    if (cid) return db.prepare('SELECT * FROM google_connections WHERE id = ?').get(cid) || null;
    return db.prepare('SELECT * FROM google_connections WHERE is_legacy = 1 ORDER BY sort LIMIT 1').get() || null;
  } catch { return null; } // DB chưa có bảng (trước migration v7)
}
export const legacyId = db => connection(db)?.id || null;
const tokenKey = (db, cid) => { if (!cid) return LEGACY_TOKEN_KEY; const c = connection(db, cid); if (!c) throw new Error(`Không tìm thấy Google connection "${cid}"`); return c.token_key; };
export function tokens(db, cid) { return getSetting(db, tokenKey(db, cid), null); }
export function isConnected(db, cid) { try { return !!tokens(db, cid)?.refresh_token; } catch { return false; } }

// ---------- OAuth Client theo connection ----------
// NovaX (legacy) = Client cũ settings.google_oauth. Connection khác = oauth_client_ref (file riêng); chưa cấu hình → Client cũ (tương thích).
// Token lưu kèm client_ref của Client đã cấp nó → refresh luôn dùng đúng Client đó (Client của project này không refresh được token project khác).
export const ID_SCOPES = ['openid', 'https://www.googleapis.com/auth/userinfo.email'];
export function clientRefOf(c) { return !c || c.is_legacy ? LEGACY_CLIENT : c.oauth_client_ref || LEGACY_CLIENT; }
const scopesFor = c => (clientRefOf(c) === LEGACY_CLIENT && (!c || c.is_legacy) ? SCOPES : [...ID_SCOPES, ...SCOPES]);
const b64u = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
export const STATE_TTL = 10 * 60e3;
export const bindCookieName = state => `pod_oauth_${String(state).slice(0, 16)}`;

// state OAuth: ngẫu nhiên, dùng một lần, hết hạn 10 phút, gắn với connection + Client + PKCE verifier + phiên trình duyệt (cookie)
function putState(db, rec) {
  const all = Object.fromEntries(Object.entries(getSetting(db, 'oauth_states', {}) || {}).filter(([, v]) => v.at > Date.now() - STATE_TTL));
  const state = crypto.randomBytes(24).toString('hex'); all[state] = { ...rec, at: Date.now() };
  setSetting(db, 'oauth_states', all); return state;
}
function takeState(db, state) {
  const all = getSetting(db, 'oauth_states', {}) || {}; const v = state && all[state];
  if (v) { delete all[state]; setSetting(db, 'oauth_states', all); return v.at > Date.now() - STATE_TTL ? v : { expired: true }; }
  if (state && state === getSetting(db, 'oauth_state')) { setSetting(db, 'oauth_state', null); return { cid: null }; } // tương thích luồng cũ
  return null;
}

// bind: chuỗi ngẫu nhiên đặt vào cookie httpOnly của trình duyệt khởi tạo OAuth (chỉ lưu hash)
export function authUrl(db, redirectUri, cid = null, { bind } = {}) {
  const c = cid ? connection(db, cid) : connection(db); if (cid && !c) throw new Error('Connection không tồn tại');
  const ref = clientRefOf(c); const client = getClient(db, ref);
  if (!client) throw new Error(ref === LEGACY_CLIENT ? 'Chưa nhập OAuth Client ID trong Settings' : `Chưa nạp OAuth Client "${ref}" cho connection này`);
  const verifier = b64u(crypto.randomBytes(32));
  const state = putState(db, { cid: cid || null, client_ref: ref, verifier, bind: bind ? sha(bind) : null });
  const prev = c ? getSetting(db, c.is_legacy ? LEGACY_TOKEN_KEY : c.token_key, null) : null;
  const needConsent = !(prev?.refresh_token && (prev.client_ref || LEGACY_CLIENT) === ref) || c?.oauth_status === 'error' || prev?.refresh_token_expires_in != null; // xin consent lại khi: chưa có refresh token của đúng Client; token cũ đã hỏng (hết hạn/bị thu hồi); hoặc refresh token CÓ HẠN (app OAuth ở chế độ Testing: 7 ngày) → Google cấp refresh token mới
  const p = new URLSearchParams({ client_id: client.client_id, redirect_uri: redirectUri, response_type: 'code', access_type: 'offline', prompt: needConsent ? 'consent select_account' : 'select_account',
    scope: scopesFor(c).join(' '), state, include_granted_scopes: 'true', code_challenge: b64u(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256' });
  if (c?.expected_email) p.set('login_hint', c.expected_email);
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

async function tokenRequest(db, params, ref = LEGACY_CLIENT) {
  const client = getClient(db, ref); if (!client) return { ok: false, j: { error: 'client_not_configured', error_description: `OAuth Client "${ref}" chưa cấu hình` } };
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: client.client_id, client_secret: client.client_secret, ...params }) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, j, client };
}
async function profileWith(access) {
  const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', { headers: { authorization: `Bearer ${access}` } });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error('Không đọc được hồ sơ Gmail: ' + (j.error?.message || r.status));
  return j.emailAddress;
}
// id_token nhận TRỰC TIẾP từ token endpoint của Google qua TLS → đọc claims, kiểm tra aud/iss/exp/email_verified
export function idClaims(idToken, clientId) {
  try {
    const c = JSON.parse(Buffer.from(String(idToken).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    if (c.aud !== clientId) return { error: 'id_token không dành cho OAuth Client này' };
    if (!['accounts.google.com', 'https://accounts.google.com'].includes(c.iss)) return { error: 'id_token không do Google phát hành' };
    if (!(c.exp * 1000 > Date.now())) return { error: 'id_token đã hết hạn' };
    if (c.email_verified === false) return { error: 'Email Google chưa được xác minh' };
    return { email: String(c.email || '').toLowerCase(), sub: c.sub };
  } catch { return { error: 'id_token không đọc được' }; }
}
const now = () => new Date().toISOString();
const failConn = (db, c, msg) => { if (c) db.prepare('UPDATE google_connections SET last_error = ?, updated_at = ? WHERE id = ?').run(msg, now(), c.id); };

// Đổi mã → token. Chỉ lưu khi: state hợp lệ + đúng phiên + đúng Client + đúng danh tính (email & sub) + refresh token dùng được.
export async function exchangeCode(db, code, state, redirectUri, { bind } = {}) {
  const st = takeState(db, state);
  if (!st) throw Object.assign(new Error('OAuth state không hợp lệ — bấm Kết nối lại'), { code: 'BAD_STATE' });
  if (st.expired) throw Object.assign(new Error('Phiên đăng nhập Google đã hết hạn (quá 10 phút) — bấm Kết nối lại'), { code: 'STATE_EXPIRED' });
  if (st.bind && st.bind !== sha(bind || '')) throw Object.assign(new Error('Phiên trình duyệt không khớp với yêu cầu đăng nhập — bấm Kết nối lại trên cùng trình duyệt'), { code: 'BAD_SESSION' });
  const c = st.cid ? connection(db, st.cid) : connection(db);
  const ref = st.client_ref || clientRefOf(c);
  if (c && ref !== clientRefOf(c)) throw Object.assign(new Error('OAuth Client của connection đã thay đổi trong lúc đăng nhập — bấm Kết nối lại'), { code: 'CLIENT_CHANGED' });
  const { ok, j, client } = await tokenRequest(db, { code, redirect_uri: redirectUri, grant_type: 'authorization_code', ...(st.verifier ? { code_verifier: st.verifier } : {}) }, ref);
  if (!ok) throw new Error('Đổi mã OAuth thất bại: ' + (j.error_description || j.error));
  // Danh tính: id_token (openid) nếu có; đối chiếu thêm Gmail profile
  let email = null, sub = null;
  if (j.id_token) { const v = idClaims(j.id_token, client.client_id); if (v.error) { failConn(db, c, v.error); throw new Error(v.error + ' — token KHÔNG được lưu'); } email = v.email; sub = v.sub; }
  const gmailEmail = String(j.scope || '').includes('gmail.readonly') ? (await profileWith(j.access_token)).toLowerCase() : null;
  if (email && gmailEmail && email !== gmailEmail) { failConn(db, c, 'Danh tính không thống nhất'); throw new Error(`Danh tính không thống nhất (${email} / ${gmailEmail}) — token KHÔNG được lưu`); }
  email = email || gmailEmail; if (!email) throw new Error('Không xác minh được email Google — token KHÔNG được lưu');
  const expected = (c?.expected_email || c?.verified_email || '').toLowerCase();
  if (c && expected && email !== expected) {
    failConn(db, c, `Đã chọn nhầm tài khoản ${email} (cần ${expected}) — không lưu token`);
    throw Object.assign(new Error(`Bạn đã đăng nhập ${email}, nhưng connection "${c.display_name}" chỉ chấp nhận ${expected}. Token KHÔNG được lưu, các connection khác giữ nguyên.`), { code: 'EMAIL_MISMATCH' });
  }
  if (c?.google_sub && sub && c.google_sub !== sub) { failConn(db, c, 'Google Account khác với lần liên kết trước'); throw Object.assign(new Error('Google Account (sub) khác với tài khoản đã liên kết trước đó — token KHÔNG được lưu'), { code: 'SUB_MISMATCH' }); }
  if (c) { // không để 2 connection trỏ cùng 1 Google Account
    const other = db.prepare('SELECT display_name FROM google_connections WHERE id <> ? AND lower(verified_email) = ?').get(c.id, email);
    if (other) throw new Error(`Tài khoản ${email} đã được dùng cho connection "${other.display_name}" — không lưu`);
  }
  const key = c ? (c.is_legacy ? LEGACY_TOKEN_KEY : c.token_key) : LEGACY_TOKEN_KEY; const prev = getSetting(db, key, null);
  const sameClient = (prev?.client_ref || LEGACY_CLIENT) === ref; // refresh token cũ chỉ giữ lại nếu cùng Client
  const refresh = j.refresh_token || (sameClient ? prev?.refresh_token : null);
  if (!refresh) { failConn(db, c, 'Google không trả refresh token'); throw new Error('Google không trả refresh token — vào myaccount.google.com/permissions gỡ ứng dụng rồi Kết nối lại (để Google hỏi quyền lại)'); }
  // Kiểm tra refresh token dùng được TRƯỚC khi lưu (không đụng token connection khác)
  const rt = await tokenRequest(db, { refresh_token: refresh, grant_type: 'refresh_token' }, ref);
  if (!rt.ok) { failConn(db, c, 'Refresh token không dùng được'); throw new Error('Refresh token mới không dùng được: ' + (rt.j.error_description || rt.j.error) + ' — token KHÔNG được lưu'); }
  const { id_token, ...keep } = j; // eslint-disable-line no-unused-vars
  setSetting(db, key, { ...keep, access_token: rt.j.access_token || j.access_token, refresh_token: refresh, client_ref: ref, expires_at: Date.now() + ((rt.j.expires_in || j.expires_in) - 60) * 1000 });
  if (c) db.prepare("UPDATE google_connections SET verified_email = ?, google_sub = COALESCE(?, google_sub), scopes = ?, oauth_status = 'connected', last_error = NULL, updated_at = ? WHERE id = ?").run(email, sub, j.scope || '', now(), c.id);
  return { cid: c?.id || null, email, scopes: String(j.scope || '').split(/\s+/).filter(Boolean) };
}

// Làm mới token độc lập từng connection; khoá theo connection để 2 job đồng thời không refresh chồng nhau
const refreshing = new Map();
export async function accessToken(db, cid) {
  const key = tokenKey(db, cid); const t = getSetting(db, key, null);
  if (!t?.refresh_token) throw new Error(cid ? `Google connection "${connection(db, cid)?.display_name || cid}" chưa kết nối` : 'Chưa kết nối Google (Settings → Kết nối Google)');
  if (t.access_token && t.expires_at > Date.now()) return t.access_token;
  if (refreshing.has(key)) return refreshing.get(key);
  const p = (async () => {
    const { ok, j } = await tokenRequest(db, { refresh_token: t.refresh_token, grant_type: 'refresh_token' }, t.client_ref || LEGACY_CLIENT); // đúng Client đã cấp token
    if (!ok) {
      const c = cid ? connection(db, cid) : connection(db);
      if (c) db.prepare("UPDATE google_connections SET oauth_status = 'error', last_error = ?, updated_at = ? WHERE id = ?").run('Làm mới token thất bại: ' + (j.error_description || j.error), now(), c.id);
      throw new Error('Làm mới token thất bại: ' + (j.error_description || j.error));
    }
    setSetting(db, key, { ...t, ...j, refresh_token: t.refresh_token, expires_at: Date.now() + (j.expires_in - 60) * 1000 });
    try { const c = cid ? connection(db, cid) : connection(db); if (c?.oauth_status === 'error' && /token/i.test(c.last_error || '')) db.prepare("UPDATE google_connections SET oauth_status = 'connected', last_error = NULL, updated_at = ? WHERE id = ?").run(now(), c.id); } catch { /* */ }
    return j.access_token;
  })();
  refreshing.set(key, p); try { return await p; } finally { refreshing.delete(key); }
}

// opts.cid: connection dùng cho request (mặc định connection cũ). Không có client Google toàn cục dùng chung trạng thái.
export async function gapi(db, url, opts = {}) {
  const tok = await accessToken(db, opts.cid || null);
  const { cid, raw, ...fo } = opts; // eslint-disable-line no-unused-vars
  const r = await fetch(url, { ...fo, headers: { ...(opts.headers || {}), authorization: `Bearer ${tok}` } });
  if (raw) return r;
  const text = await r.text();
  const j = text ? JSON.parse(text) : {};
  if (!r.ok) { const e = new Error(`Google API ${r.status}: ${j.error?.message || text.slice(0, 200)}`); e.status = r.status; const ra = Number(r.headers.get('retry-after')); if (ra > 0) e.retryAfter = ra; throw e; }
  return j;
}

// ---------- Gmail ----------
const GM = 'https://gmail.googleapis.com/gmail/v1/users/me';

export async function listMessages(db, q, max = 50, cid = null) {
  const out = []; let pageToken;
  do {
    const p = new URLSearchParams({ q, maxResults: String(Math.min(100, max)) }); if (pageToken) p.set('pageToken', pageToken);
    const j = await gapi(db, `${GM}/messages?${p}`, { cid });
    out.push(...(j.messages || [])); pageToken = j.nextPageToken;
  } while (pageToken && out.length < max);
  return out.slice(0, max);
}

const b64url = s => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

export async function getMessage(db, id, cid = null) {
  const m = await gapi(db, `${GM}/messages/${id}?format=full`, { cid });
  const headers = {};
  for (const h of m.payload?.headers || []) { const k = h.name.toLowerCase(); headers[k] = headers[k] ? headers[k] + ', ' + h.value : h.value; }
  let body = ''; const attachments = [];
  const walk = part => {
    if (!part) return;
    if (part.filename && /\.pdf$/i.test(part.filename) && part.body?.attachmentId) attachments.push({ filename: part.filename, attachmentId: part.body.attachmentId, mime: part.mimeType });
    else if (part.mimeType === 'text/plain' && part.body?.data) body += b64url(part.body.data).toString('utf8') + '\n';
    else if (part.mimeType === 'text/html' && part.body?.data && !body) body += b64url(part.body.data).toString('utf8').replace(/<[^>]+>/g, ' ') + '\n';
    (part.parts || []).forEach(walk);
  };
  walk(m.payload);
  return { id: m.id, internalDate: new Date(Number(m.internalDate)), headers, body, attachments };
}

export async function getMessageFull(db, id, cid = null) { return gapi(db, `${GM}/messages/${id}?format=full`, { cid }); }
export async function getMessageMeta(db, id, cid = null) { return gapi(db, `${GM}/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Delivered-To&metadataHeaders=X-Forwarded-For&metadataHeaders=X-Original-To&metadataHeaders=Date`, { cid }); }

export async function getAttachment(db, msgId, attId, cid = null) {
  const j = await gapi(db, `${GM}/messages/${msgId}/attachments/${attId}`, { cid });
  return b64url(j.data);
}

// ---------- Drive ----------
const DV = 'https://www.googleapis.com/drive/v3';
const esc = s => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

export class LiveDrive {
  constructor(db, cid = null) { this.db = db; this.cid = cid; this.cache = new Map(); } // cache folder theo instance = theo connection
  async findChild(parentId, name, folder) {
    const q = [`name='${esc(name)}'`, 'trashed=false', parentId ? `'${parentId}' in parents` : `'root' in parents`];
    if (folder) q.push("mimeType='application/vnd.google-apps.folder'");
    const j = await gapi(this.db, `${DV}/files?${new URLSearchParams({ q: q.join(' and '), fields: 'files(id,name,webViewLink)', spaces: 'drive' })}`, { cid: this.cid });
    return j.files?.[0] || null;
  }
  async ensurePath(parts, startId = null) { // startId: bắt đầu từ một Folder ID đã lưu (đổi tên thư mục vẫn giữ liên kết)
    let parent = startId;
    for (const name of parts) {
      const key = `${parent}/${name}`;
      if (this.cache.has(key)) { parent = this.cache.get(key); continue; }
      let f = await this.findChild(parent, name, true);
      if (!f) f = await gapi(this.db, `${DV}/files?fields=id`, { cid: this.cid, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: parent ? [parent] : undefined }) });
      this.cache.set(key, f.id); parent = f.id;
    }
    return parent;
  }
  async exists(folderId, name) { return !!(await this.findChild(folderId, name, false)); }
  async findFile(folderId, name) { const f = await this.findChild(folderId, name, false); return f ? { id: f.id, link: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view` } : null; }
  async upload(folderId, name, mime, buf) {
    const boundary = 'pod' + crypto.randomBytes(8).toString('hex');
    const meta = JSON.stringify({ name, parents: [folderId], mimeType: mime });
    const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`), buf, Buffer.from(`\r\n--${boundary}--`)]);
    const j = await gapi(this.db, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink', { cid: this.cid, method: 'POST', headers: { 'content-type': `multipart/related; boundary=${boundary}` }, body });
    return { id: j.id, link: j.webViewLink || `https://drive.google.com/file/d/${j.id}/view` };
  }
  // Tải nội dung file bằng quyền OAuth (không đổi quyền chia sẻ của file)
  async download(id) {
    const r = await gapi(this.db, `${DV}/files/${encodeURIComponent(id)}?alt=media`, { cid: this.cid, raw: true });
    if (!r.ok) { const e = new Error(`Drive ${r.status}`); e.status = r.status; throw e; }
    return { mime: r.headers.get('content-type') || 'application/octet-stream', buf: Buffer.from(await r.arrayBuffer()) };
  }
}

// Email của tài khoản Google đang kết nối (để hiển thị). cid = null → connection cũ (NovaX).
export async function accountEmail(db, cid = null) {
  const ck = cid ? `google_email:${cid}` : 'google_email';
  const c = getSetting(db, ck, null);
  if (c && c.at > Date.now() - 3600e3 && c.rt === tokens(db, cid)?.refresh_token?.slice(-8)) return c.email;
  const j = await gapi(db, `${GM}/profile`, { cid });
  setSetting(db, ck, { email: j.emailAddress, at: Date.now(), rt: tokens(db, cid)?.refresh_token?.slice(-8) });
  return j.emailAddress;
}
