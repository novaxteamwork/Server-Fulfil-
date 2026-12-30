// Nạp OAuth Client JSON (Web application) cho MỘT Google connection: node server/importOAuthClient.js <connection_id> <client_ref> <file.json> [--apply]
// Mặc định chỉ kiểm tra. --apply: lưu bản sao vào <DATA_DIR>/credentials/<client_ref>/ (700/600) và gán oauth_client_ref.
// Không bao giờ in client_secret. Không đụng OAuth Client / token của NovaX.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { PORT } from './config.js';
import { saveClient, validateClientJson } from './oauthClients.js';

export function importClient(db, { connectionId, ref, file, apply = false, redirect = `http://127.0.0.1:${PORT}/oauth/callback` }) {
  const c = db.prepare('SELECT * FROM google_connections WHERE id = ?').get(connectionId);
  if (!c) throw new Error(`Không có connection ${connectionId}`);
  if (c.is_legacy) throw new Error('Không thay OAuth Client của connection NovaX (đang vận hành)');
  const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
  const v = validateClientJson(obj, redirect);
  const legacy = db.prepare("SELECT value FROM settings WHERE key = 'google_oauth'").get();
  const sameAsLegacy = legacy && JSON.parse(legacy.value).client_id === obj.web?.client_id;
  const out = { connection: c.id, email: c.expected_email, ...v, same_client_as_novax: !!sameAsLegacy, applied: false };
  if (sameAsLegacy) out.errors = [...out.errors, 'Client này trùng Client của NovaX — dùng Client riêng'];
  if (!apply || out.errors.length) return out;
  saveClient(ref, obj, redirect);
  db.prepare('UPDATE google_connections SET oauth_client_ref = ?, updated_at = ? WHERE id = ?').run(ref, new Date().toISOString(), c.id);
  return { ...out, applied: true };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [connectionId, ref, file] = process.argv.slice(2).filter(a => !a.startsWith('--'));
  try { console.log(JSON.stringify(importClient(openDb('live'), { connectionId, ref, file, apply: process.argv.includes('--apply') }), null, 2)); process.exit(0); }
  catch (e) { console.error('Lỗi:', e.message); process.exit(1); }
}
