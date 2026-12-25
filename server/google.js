// Google OAuth2 + Gmail API + Drive API qua REST (fetch). Chỉ dùng trong chế độ Live.
// Scope: gmail.readonly (đọc email nhãn), drive.file (chỉ file do ứng dụng tạo/được chọn), spreadsheets (Order 2027 → SAN PM).
import { getSetting, setSetting } from './db.js';
import crypto from 'node:crypto';

// spreadsheets: đọc mẫu SAN PM + ghi đơn Order 2027 (chỉ khi người dùng bật đồng bộ). Thêm scope cần kết nối lại Google một lần.
export const SCOPES = ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/drive.file', 'https://www.googleapis.com/auth/spreadsheets'];

export function oauthConfig(db) { return getSetting(db, 'google_oauth', { client_id: '', client_secret: '', api_key: '' }); }
export function tokens(db) { return getSetting(db, 'google_tokens', null); }
export function isConnected(db) { return !!tokens(db)?.refresh_token; }

export function authUrl(db, redirectUri) {
  const { client_id } = oauthConfig(db);
  if (!client_id) throw new Error('Chưa nhập OAuth Client ID trong Settings');
  const state = crypto.randomBytes(16).toString('hex');
  setSetting(db, 'oauth_state', state);
  const p = new URLSearchParams({ client_id, redirect_uri: redirectUri, response_type: 'code', access_type: 'offline', prompt: 'consent', scope: SCOPES.join(' '), state, include_granted_scopes: 'true' });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

export async function exchangeCode(db, code, state, redirectUri) {
  if (!state || state !== getSetting(db, 'oauth_state')) throw new Error('OAuth state không hợp lệ');
  setSetting(db, 'oauth_state', null);
  const { client_id, client_secret } = oauthConfig(db);
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id, client_secret, redirect_uri: redirectUri, grant_type: 'authorization_code' }) });
  const j = await r.json();
  if (!r.ok) throw new Error('Đổi mã OAuth thất bại: ' + (j.error_description || j.error));
  setSetting(db, 'google_tokens', { ...j, expires_at: Date.now() + (j.expires_in - 60) * 1000 });
}

export async function accessToken(db) {
  const t = tokens(db);
  if (!t?.refresh_token) throw new Error('Chưa kết nối Google (Settings → Kết nối Google)');
  if (t.access_token && t.expires_at > Date.now()) return t.access_token;
  const { client_id, client_secret } = oauthConfig(db);
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id, client_secret, refresh_token: t.refresh_token, grant_type: 'refresh_token' }) });
  const j = await r.json();
  if (!r.ok) throw new Error('Làm mới token thất bại: ' + (j.error_description || j.error));
  setSetting(db, 'google_tokens', { ...t, ...j, refresh_token: t.refresh_token, expires_at: Date.now() + (j.expires_in - 60) * 1000 });
  return j.access_token;
}

export async function gapi(db, url, opts = {}) {
  const tok = await accessToken(db);
  const r = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), authorization: `Bearer ${tok}` } });
  if (opts.raw) return r;
  const text = await r.text();
  const j = text ? JSON.parse(text) : {};
  if (!r.ok) { const e = new Error(`Google API ${r.status}: ${j.error?.message || text.slice(0, 200)}`); e.status = r.status; throw e; }
  return j;
}

// ---------- Gmail ----------
const GM = 'https://gmail.googleapis.com/gmail/v1/users/me';

export async function listMessages(db, q, max = 50) {
  const out = []; let pageToken;
  do {
    const p = new URLSearchParams({ q, maxResults: String(Math.min(100, max)) }); if (pageToken) p.set('pageToken', pageToken);
    const j = await gapi(db, `${GM}/messages?${p}`);
    out.push(...(j.messages || [])); pageToken = j.nextPageToken;
  } while (pageToken && out.length < max);
  return out.slice(0, max);
}

const b64url = s => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

export async function getMessage(db, id) {
  const m = await gapi(db, `${GM}/messages/${id}?format=full`);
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

export async function getMessageFull(db, id) { return gapi(db, `${GM}/messages/${id}?format=full`); }

export async function getAttachment(db, msgId, attId) {
  const j = await gapi(db, `${GM}/messages/${msgId}/attachments/${attId}`);
  return b64url(j.data);
}

// ---------- Drive ----------
const DV = 'https://www.googleapis.com/drive/v3';
const esc = s => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

export class LiveDrive {
  constructor(db) { this.db = db; this.cache = new Map(); }
  async findChild(parentId, name, folder) {
    const q = [`name='${esc(name)}'`, 'trashed=false', parentId ? `'${parentId}' in parents` : `'root' in parents`];
    if (folder) q.push("mimeType='application/vnd.google-apps.folder'");
    const j = await gapi(this.db, `${DV}/files?${new URLSearchParams({ q: q.join(' and '), fields: 'files(id,name,webViewLink)', spaces: 'drive' })}`);
    return j.files?.[0] || null;
  }
  async ensurePath(parts) {
    let parent = null;
    for (const name of parts) {
      const key = `${parent}/${name}`;
      if (this.cache.has(key)) { parent = this.cache.get(key); continue; }
      let f = await this.findChild(parent, name, true);
      if (!f) f = await gapi(this.db, `${DV}/files?fields=id`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: parent ? [parent] : undefined }) });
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
    const j = await gapi(this.db, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink', { method: 'POST', headers: { 'content-type': `multipart/related; boundary=${boundary}` }, body });
    return { id: j.id, link: j.webViewLink || `https://drive.google.com/file/d/${j.id}/view` };
  }
  // Tải nội dung file bằng quyền OAuth (không đổi quyền chia sẻ của file)
  async download(id) {
    const r = await gapi(this.db, `${DV}/files/${encodeURIComponent(id)}?alt=media`, { raw: true });
    if (!r.ok) { const e = new Error(`Drive ${r.status}`); e.status = r.status; throw e; }
    return { mime: r.headers.get('content-type') || 'application/octet-stream', buf: Buffer.from(await r.arrayBuffer()) };
  }
}

// Email của tài khoản Google đang kết nối (để hiển thị)
export async function accountEmail(db) {
  const c = getSetting(db, 'google_email', null);
  if (c && c.at > Date.now() - 3600e3 && c.rt === tokens(db)?.refresh_token?.slice(-8)) return c.email;
  const j = await gapi(db, `${GM}/profile`);
  setSetting(db, 'google_email', { email: j.emailAddress, at: Date.now(), rt: tokens(db)?.refresh_token?.slice(-8) });
  return j.emailAddress;
}
