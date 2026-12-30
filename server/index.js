// Máy chủ ứng dụng: API + giao diện (web/dist). Chỉ lắng nghe trên 127.0.0.1.
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, PORT, HOST, currentMode, readAppConfig, writeAppConfig, modeDir, ensureDir } from './config.js';
import { openDb, getSetting, setSetting, tx } from './db.js';
import { driveFor, designFolderParts } from './drive.js';
import { enrichOrder, normalizeField, lookupCost, EDITABLE_FIELDS, IMAGE_FIELDS, DEFAULT_OPTIONS, DEFAULT_TZ, dateInTz } from './logic.js';
import { processInbound, reprocessInbound, newUid } from './pipeline.js';
import { syncGmail } from './sync.js';
import { buildWorkbook } from './excel.js';
import { resetDemo, simulateNew, simulateDuplicate, simulateUpdate, defaultSettings } from './demo.js';
import { authUrl, exchangeCode, isConnected, oauthConfig, accessToken } from './google.js';
import { ocrAvailable } from './pdf.js';
import { cropAvailable, barcodeAvailable } from './crop.js';
import { mountO27, startO27Worker } from './o27/routes.js';
// Luồng Order (trang Order + đồng bộ Poshmark US T12) đã gỡ theo yêu cầu: code t12/ giữ lại nhưng không mount route, không chạy worker.
import { mountMT, startMTWorker } from './mt/routes.js';
import { localImagePath } from './mockup/service.js';
import { hasSheetsScope } from './o27/sheets.js';
import { mountConnections, oauthCallback, startGmailScheduler, startOAuth } from './connRoutes.js';
import { ensureConnections } from './connections.js';

const app = express();
const REDIRECT = `http://127.0.0.1:${PORT}/oauth/callback`;
const now = () => new Date().toISOString();

function ctx() { const mode = currentMode(); const db = openDb(mode); return { mode, db, drive: driveFor(mode, db) }; }
for (const m of ['demo', 'live']) { defaultSettings(openDb(m)); ensureConnections(openDb(m)); }

// ---------- Bảo mật ----------
app.disable('x-powered-by');
app.use((req, res, next) => {
  const host = (req.headers.host || '').toLowerCase();
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return res.status(403).send('Forbidden host'); // chống DNS rebinding
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' https://apis.google.com; frame-src 'self' https://docs.google.com https://drive.google.com; connect-src 'self'; object-src 'none'; base-uri 'self'" });
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.path.startsWith('/api/')) {
    const origin = req.headers.origin;
    if (req.headers['x-pod-client'] !== '1') return res.status(403).json({ error: 'Thiếu header bảo mật' });
    if (origin && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) return res.status(403).json({ error: 'Origin không hợp lệ' });
  }
  next();
});
app.use(express.json({ limit: '5mb' }));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 20 } });
const wrap = fn => (req, res) => Promise.resolve().then(() => fn(req, res)).catch(e => { console.error(e); res.status(e.status && e.status < 600 ? e.status : 400).json({ error: e.message || String(e) }); });

// ---------- Trạng thái chung ----------
function settingsOf(db) {
  const live = openDb('live'); // thông tin Google + Gmail luôn thuộc chế độ Live
  const g = oauthConfig(live);
  return {
    options: getSetting(db, 'options', DEFAULT_OPTIONS), timezone: getSetting(db, 'timezone', DEFAULT_TZ), auto_cost: getSetting(db, 'auto_cost', true),
    cost_rules: getSetting(db, 'cost_rules', []), gmail_query: getSetting(live, 'gmail_query', 'has:attachment filename:pdf'), poll_minutes: getSetting(live, 'poll_minutes', 5),
    google: { client_id: g.client_id || '', has_secret: !!g.client_secret, api_key: g.api_key ? '••••' + g.api_key.slice(-4) : '', connected: isConnected(live), sheets_scope: hasSheetsScope(live), redirect_uri: REDIRECT },
    last_sync: getSetting(live, 'last_sync', null),
    crop: { enabled: getSetting(db, 'crop_labels', true), margin: getSetting(db, 'crop_margin', 2), fit_4x6: getSetting(db, 'crop_fit_4x6', false), tool: cropAvailable(), barcode: barcodeAvailable() },
  };
}
app.get('/api/state', wrap((req, res) => {
  const { mode, db } = ctx();
  res.json({ mode, settings: settingsOf(db), ocr: ocrAvailable(), today: dateInTz(new Date(), getSetting(db, 'timezone', DEFAULT_TZ)),
    inboxAttention: db.prepare("SELECT COUNT(*) c FROM inbound_labels WHERE status IN ('needs_review','error','partial')").get().c });
}));
app.post('/api/mode', wrap((req, res) => {
  const mode = req.body.mode === 'live' ? 'live' : 'demo';
  if (process.env.APP_MODE) throw new Error('Chế độ đang bị cố định bởi biến môi trường APP_MODE');
  writeAppConfig({ ...readAppConfig(), mode }); res.json({ mode });
}));

// ---------- Đơn hàng ----------
const ORDER_SQL = `SELECT o.*, (SELECT COUNT(*) FROM label_versions lv WHERE lv.order_id = o.id) AS label_versions FROM orders o WHERE o.deleted_at IS NULL`;
const getOrder = (db, id) => { const o = db.prepare(`${ORDER_SQL} AND o.id = ?`).get(id); return o ? enrichOrder(o) : null; };

app.get('/api/orders', wrap((req, res) => { const { db } = ctx(); res.json(db.prepare(`${ORDER_SQL} ORDER BY o.stt`).all().map(enrichOrder)); }));

app.post('/api/orders', wrap((req, res) => {
  const { db } = ctx();
  const id = tx(db, () => {
    const stt = db.prepare('SELECT COALESCE(MAX(stt),0)+1 n FROM orders').get().n;
    const tz = getSetting(db, 'timezone', DEFAULT_TZ);
    return Number(db.prepare("INSERT INTO orders(uid, stt, date, status, qty, source, created_at, updated_at) VALUES (?,?,?,?,1,'manual',?,?)").run(newUid(), stt, dateInTz(new Date(), tz), 'Chưa đi', now(), now()).lastInsertRowid);
  });
  res.json(getOrder(db, id));
}));

function applyChanges(db, id, changes) {
  const cur = db.prepare('SELECT * FROM orders WHERE id = ? AND deleted_at IS NULL').get(id);
  if (!cur) throw Object.assign(new Error(`Không tìm thấy đơn #${id}`), { status: 404 });
  const set = {};
  for (const [field, raw] of Object.entries(changes || {})) set[field] = normalizeField(field, raw);
  const next = { ...cur, ...set };
  if ('cost' in set) set.cost_manual = set.cost === null ? 0 : 1; // nhập tay → không bao giờ tự ghi đè
  const costInputs = ['ff', 'type', 'size', ...IMAGE_FIELDS];
  if (getSetting(db, 'auto_cost', true) && !('cost' in set) && !cur.cost_manual && costInputs.some(f => f in set)) {
    const c = lookupCost(next, getSetting(db, 'cost_rules', []));
    if (c !== null) set.cost = c;
  }
  const keys = Object.keys(set);
  if (!keys.length) return;
  db.prepare(`UPDATE orders SET ${keys.map(k => `${k} = @${k}`).join(', ')}, updated_at = @updated_at WHERE id = @id`).run({ ...set, updated_at: now(), id });
}

app.patch('/api/orders/:id', wrap((req, res) => {
  const { db } = ctx(); const id = Number(req.params.id);
  tx(db, () => applyChanges(db, id, req.body.changes));
  res.json(getOrder(db, id));
}));

// Cập nhật hàng loạt (dán nhiều ô, sửa hàng loạt, hoàn tác) — một giao dịch, theo ID nội bộ
app.post('/api/orders/bulk', wrap((req, res) => {
  const { db } = ctx();
  const updates = Array.isArray(req.body.updates) ? req.body.updates : [];
  if (updates.length > 5000) throw new Error('Quá nhiều thay đổi trong một lần');
  tx(db, () => { for (const u of updates) applyChanges(db, Number(u.id), u.changes); });
  res.json([...new Set(updates.map(u => Number(u.id)))].map(id => getOrder(db, id)).filter(Boolean));
}));

app.post('/api/orders/delete', wrap((req, res) => {
  const { db } = ctx(); const ids = (req.body.ids || []).map(Number);
  tx(db, () => { for (const id of ids) db.prepare('UPDATE orders SET deleted_at = ? WHERE id = ?').run(now(), id); });
  res.json({ deleted: ids.length });
}));
app.post('/api/orders/restore', wrap((req, res) => {
  const { db } = ctx(); const ids = (req.body.ids || []).map(Number);
  tx(db, () => { for (const id of ids) db.prepare('UPDATE orders SET deleted_at = NULL WHERE id = ?').run(id); });
  res.json(ids.map(id => getOrder(db, id)).filter(Boolean));
}));

// ---------- Nhãn (PDF) ----------
app.get('/api/orders/:id/labels', wrap((req, res) => {
  const { db } = ctx();
  res.json(db.prepare('SELECT id, version, drive_file_id, drive_link, filename, tracking, active, created_at FROM label_versions WHERE order_id = ? ORDER BY version DESC').all(Number(req.params.id)));
}));
function sendPdf(res, row, download) {
  if (!row?.local_path || !fs.existsSync(row.local_path)) return res.status(404).json({ error: 'Không tìm thấy file PDF' });
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${encodeURIComponent(row.filename || 'label.pdf')}"`);
  res.set('Cache-Control', 'private, max-age=3600');
  fs.createReadStream(row.local_path).pipe(res);
}
app.get('/api/labels/:vid/pdf', wrap((req, res) => { const { db } = ctx(); sendPdf(res, db.prepare('SELECT * FROM label_versions WHERE id = ?').get(Number(req.params.vid)), req.query.download === '1'); }));
app.get('/api/orders/:id/label.pdf', wrap((req, res) => { const { db } = ctx(); sendPdf(res, db.prepare('SELECT * FROM label_versions WHERE order_id = ? AND active = 1 ORDER BY version DESC LIMIT 1').get(Number(req.params.id)), req.query.download === '1'); }));
app.get('/api/inbox/:id/pdf', wrap((req, res) => { const { db } = ctx(); const r = db.prepare('SELECT local_path, filename FROM inbound_labels WHERE id = ?').get(Number(req.params.id)); sendPdf(res, r, false); }));

app.post('/api/labels/upload', upload.array('files', 20), wrap(async (req, res) => {
  const c = ctx();
  if (!req.files?.length) throw new Error('Chưa chọn file PDF');
  const results = [];
  for (const f of req.files) {
    const r = await processInbound(c, { source: 'manual', receivedAt: new Date(), filename: f.originalname, pdf: f.buffer, accountId: req.body.accountId || undefined,
      buyerIdOverride: (req.body.buyerId || '').trim() || undefined, dateOverride: req.body.date || undefined });
    results.push({ file: f.originalname, ...r });
  }
  res.json(results);
}));

// ---------- Ảnh Drive (thumbnail có xác thực, không đổi quyền file, không tải URL tuỳ ý) ----------
const ID_RE = /^[-\w]{25,}$/;
const thumbDir = mode => ensureDir(path.join(modeDir(mode), 'thumbs'));
app.get('/api/drive/thumb/:id', wrap(async (req, res) => {
  const { mode, db, drive } = ctx(); const id = req.params.id;
  if (!ID_RE.test(id)) return res.status(400).json({ error: 'ID Drive không hợp lệ' });
  const cacheFile = path.join(thumbDir(mode), id);
  // Ảnh Mockup MT tự động: đã có bản sao cục bộ (cùng nội dung file Drive) → hiện ngay, không tải lại từ Drive
  const mk = db.prepare('SELECT local_path, mime FROM mockups WHERE mockup_front_drive_file_id = ? AND local_path IS NOT NULL LIMIT 1').get(id);
  const mkPath = mk && localImagePath(mode, mk.local_path);
  if (mkPath && fs.existsSync(mkPath)) { res.set({ 'Content-Type': mk.mime, 'Cache-Control': 'private, max-age=86400' }); return fs.createReadStream(mkPath).pipe(res); }
  const meta = db.prepare('SELECT * FROM thumb_cache WHERE file_id = ?').get(id);
  if (meta && meta.status === 200 && fs.existsSync(cacheFile)) { res.set({ 'Content-Type': meta.mime, 'Cache-Control': 'private, max-age=86400' }); return fs.createReadStream(cacheFile).pipe(res); }
  if (meta && meta.status !== 200 && Date.now() - Date.parse(meta.fetched_at) < 10 * 60 * 1000) return res.status(meta.status).json({ error: 'Không truy cập được ảnh' });
  try {
    if (mode === 'live' && !isConnected(db)) throw Object.assign(new Error('Chưa kết nối Google'), { status: 401 });
    const f = await drive.download(id);
    if (!/^image\/(png|jpe?g|gif|webp)$/.test(f.mime)) throw Object.assign(new Error('File không phải ảnh'), { status: 415 });
    fs.writeFileSync(cacheFile, f.buf, { mode: 0o600 });
    db.prepare('INSERT OR REPLACE INTO thumb_cache(file_id, mime, status, fetched_at) VALUES (?,?,200,?)').run(id, f.mime, now());
    res.set({ 'Content-Type': f.mime, 'Cache-Control': 'private, max-age=86400' }); res.send(f.buf);
  } catch (e) {
    const status = [401, 403, 404, 415].includes(e.status) ? e.status : 404;
    db.prepare('INSERT OR REPLACE INTO thumb_cache(file_id, mime, status, fetched_at) VALUES (?,?,?,?)').run(id, null, status, now());
    res.status(status).json({ error: e.message });
  }
}));
app.get('/api/drive/open/:id', wrap(async (req, res) => {
  const { mode, drive } = ctx(); const id = req.params.id;
  if (!ID_RE.test(id)) return res.status(400).send('ID không hợp lệ');
  if (mode === 'live') return res.redirect(`https://drive.google.com/file/d/${id}/view`);
  const f = await drive.download(id); // Demo: mở file trong Drive mô phỏng
  res.set({ 'Content-Type': f.mime, 'Content-Disposition': 'inline' }); res.send(f.buf);
}));

const isImage = b => (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) || (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff);
app.post('/api/upload/image', upload.single('file'), wrap(async (req, res) => {
  const { db, drive } = ctx();
  const field = req.body.field, id = Number(req.body.orderId);
  if (!IMAGE_FIELDS.includes(field)) throw new Error('Cột không hỗ trợ ảnh');
  if (!req.file || !isImage(req.file.buffer)) throw new Error('Chỉ hỗ trợ PNG hoặc JPG');
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  if (!o) throw new Error('Không tìm thấy đơn');
  const ext = req.file.buffer[0] === 0x89 ? 'png' : 'jpg';
  const folder = await drive.ensurePath(designFolderParts(o.date || dateInTz(new Date(), getSetting(db, 'timezone', DEFAULT_TZ))));
  const safe = (req.file.originalname || 'image').replace(/\.[^.]+$/, '').replace(/[^\w\-]+/g, '_').slice(0, 40);
  const up = await drive.upload(folder, `${o.acc_name || 'NA'}_${o.uid}_${field}_${Date.now()}_${safe}.${ext}`, ext === 'png' ? 'image/png' : 'image/jpeg', req.file.buffer);
  tx(db, () => applyChanges(db, id, { [field]: up.link }));
  res.json(getOrder(db, id));
}));

// ---------- Label Inbox ----------
app.get('/api/inbox', wrap((req, res) => {
  const { db } = ctx();
  res.json(db.prepare(`SELECT i.id, i.source, i.gmail_message_id, i.received_at, i.from_addr, i.to_addr, i.subject, i.account_id, i.filename, i.status, i.message, i.order_id, i.extracted, i.created_at,
    a.acc_name, o.stt FROM inbound_labels i LEFT JOIN accounts a ON a.id = i.account_id LEFT JOIN orders o ON o.id = i.order_id ORDER BY i.id DESC LIMIT 500`).all()
    .map(r => ({ ...r, extracted: r.extracted ? JSON.parse(r.extracted) : null })));
}));
app.post('/api/inbox/:id/assign', wrap(async (req, res) => { const c = ctx(); res.json(await reprocessInbound(c, Number(req.params.id), req.body.accountId, req.body.buyerId)); }));
app.post('/api/inbox/:id/dismiss', wrap((req, res) => { const { db } = ctx(); db.prepare("UPDATE inbound_labels SET status = 'ignored', message = COALESCE(message,'') || ' → đã bỏ qua' WHERE id = ?").run(Number(req.params.id)); res.json({ ok: true }); }));

app.post('/api/sync', wrap(async (req, res) => res.json(await syncGmail(ctx()))));

// ---------- Demo ----------
app.post('/api/demo/simulate', wrap(async (req, res) => {
  const c = ctx(); if (c.mode !== 'demo') throw new Error('Chỉ dùng trong chế độ Demo');
  const kind = req.body.kind;
  const r = kind === 'duplicate' ? await simulateDuplicate(c) : kind === 'update' ? await simulateUpdate(c) : await simulateNew(c, { unknown: kind === 'unknown' });
  res.json(r);
}));
app.post('/api/demo/reset', wrap(async (req, res) => { if (currentMode() !== 'demo') throw new Error('Chỉ dùng trong chế độ Demo'); await resetDemo(); res.json({ ok: true }); }));

// ---------- Tài khoản ----------
const ACC_FIELDS = ['source_email', 'alias', 'team', 'seller', 'acc_name', 'enabled', 'activation_time'];
app.get('/api/accounts', wrap((req, res) => {
  const { db } = ctx();
  res.json(db.prepare('SELECT a.*, (SELECT COUNT(*) FROM orders o WHERE o.account_id = a.id AND o.deleted_at IS NULL) AS total_orders FROM accounts a ORDER BY a.id').all());
}));
function cleanAcc(b) {
  const out = {};
  for (const k of ACC_FIELDS) if (k in b) {
    if (k === 'enabled') out[k] = b[k] ? 1 : 0;
    else if (k === 'activation_time') { const d = new Date(b[k]); if (isNaN(d)) throw new Error('Thời điểm kích hoạt không hợp lệ'); out[k] = d.toISOString(); }
    else out[k] = String(b[k] ?? '').trim().slice(0, 200);
  }
  if (out.source_email && !/^[^@\s]+@[^@\s]+$/.test(out.source_email)) throw new Error('Email nguồn không hợp lệ');
  if (out.alias && !/^[^@\s]+@[^@\s]+$/.test(out.alias)) throw new Error('Alias không hợp lệ');
  return out;
}
app.post('/api/accounts', wrap((req, res) => {
  const { db } = ctx(); const b = cleanAcc(req.body);
  const id = String(req.body.id || '').trim() || `ACC${String(db.prepare('SELECT COUNT(*) c FROM accounts').get().c + 1).padStart(2, '0')}`;
  if (!/^[\w-]{1,20}$/.test(id)) throw new Error('Account ID chỉ gồm chữ, số, -, _');
  if (db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(id)) throw new Error('Account ID đã tồn tại');
  db.prepare('INSERT INTO accounts(id, source_email, alias, team, seller, acc_name, enabled, activation_time, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(id, b.source_email || '', b.alias || '', b.team || '', b.seller || '', b.acc_name || '', b.enabled ?? 1, b.activation_time || now(), now());
  res.json({ ok: true, id });
}));
app.patch('/api/accounts/:id', wrap((req, res) => {
  const { db } = ctx(); const b = cleanAcc(req.body); const keys = Object.keys(b);
  if (keys.length) db.prepare(`UPDATE accounts SET ${keys.map(k => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...b, id: req.params.id });
  res.json({ ok: true });
}));
// Account đã có đơn/lịch sử → archive (không xoá vĩnh viễn); Account trống chưa dùng → xoá
app.delete('/api/accounts/:id', wrap((req, res) => {
  const { db } = ctx(); const id = req.params.id;
  const used = db.prepare('SELECT 1 FROM orders WHERE account_id = ? UNION SELECT 1 FROM inbound_labels WHERE account_id = ? UNION SELECT 1 FROM account_assignment_history WHERE account_id = ? LIMIT 1').get(id, id, id);
  if (used) db.prepare('UPDATE accounts SET archived_at = ?, enabled = 0 WHERE id = ?').run(now(), id); else db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
  res.json({ ok: true, archived: !!used });
}));

// ---------- Settings ----------
app.get('/api/settings', wrap((req, res) => res.json(settingsOf(ctx().db))));
app.put('/api/settings', wrap((req, res) => {
  const { db } = ctx(); const b = req.body;
  if (b.options) {
    const o = b.options; const list = a => [...new Set((a || []).map(x => String(x).trim()).filter(Boolean))].slice(0, 300);
    const status = (o.status || []).map(s => ({ value: String(s.value || '').trim(), color: /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#6b7280' })).filter(s => s.value);
    if (!status.length) throw new Error('Cần ít nhất một trạng thái');
    setSetting(db, 'options', { type: list(o.type), size: list(o.size), color: list(o.color), ff: list(o.ff), status });
  }
  if (b.timezone) { try { new Intl.DateTimeFormat('en', { timeZone: b.timezone }); } catch { throw new Error('Múi giờ không hợp lệ'); } setSetting(db, 'timezone', b.timezone); }
  if ('auto_cost' in b) setSetting(db, 'auto_cost', !!b.auto_cost);
  if (Array.isArray(b.cost_rules)) setSetting(db, 'cost_rules', b.cost_rules.map(r => ({ ff: String(r.ff || ''), type: String(r.type || ''), size: String(r.size || ''), base: r.base === '' || r.base === null ? '' : Number(r.base), addons: Object.fromEntries(Object.entries(r.addons || {}).filter(([k, v]) => IMAGE_FIELDS.includes(k) && v !== '' && isFinite(Number(v))).map(([k, v]) => [k, Number(v)])) })).filter(r => r.ff && r.type));
  if (b.crop) {
    if ('enabled' in b.crop) setSetting(db, 'crop_labels', !!b.crop.enabled);
    if ('fit_4x6' in b.crop) setSetting(db, 'crop_fit_4x6', !!b.crop.fit_4x6);
    if ('margin' in b.crop) { const m = Number(b.crop.margin); if (!isFinite(m) || m < 0 || m > 36) throw new Error('Biên an toàn phải từ 0 đến 36 pt'); setSetting(db, 'crop_margin', m); }
  }
  if (typeof b.gmail_query === 'string') setSetting(openDb('live'), 'gmail_query', b.gmail_query.slice(0, 500));
  if (b.poll_minutes) setSetting(openDb('live'), 'poll_minutes', Math.max(1, Math.min(120, Number(b.poll_minutes) || 5)));
  if (b.google) {
    const live = openDb('live'); const g = oauthConfig(live);
    setSetting(live, 'google_oauth', { client_id: String(b.google.client_id ?? g.client_id).trim(), client_secret: b.google.client_secret ? String(b.google.client_secret).trim() : g.client_secret, api_key: b.google.api_key && !b.google.api_key.startsWith('••') ? String(b.google.api_key).trim() : g.api_key });
  }
  res.json(settingsOf(db));
}));

// ---------- Google OAuth (Live) ----------
app.get('/api/google/auth', wrap((req, res) => { const { mode, db } = ctx(); if (mode !== 'live') throw new Error('Chỉ dùng trong chế độ Live'); res.redirect(startOAuth(db, res, REDIRECT, null)); }));
app.get('/oauth/callback', wrap(async (req, res) => {
  const db = openDb('live');
  await oauthCallback(db, req, res, REDIRECT); // state → connection; email không khớp → không lưu token
}));
app.post('/api/google/disconnect', wrap((req, res) => { const db = openDb('live'); setSetting(db, 'google_tokens', null); res.json({ ok: true }); }));
// Token ngắn hạn cho Google Picker (chọn file Drive có cấp quyền, phù hợp scope drive.file)
app.get('/api/google/picker', wrap(async (req, res) => {
  const { mode, db } = ctx(); if (mode !== 'live') throw new Error('Google Picker chỉ dùng trong chế độ Live');
  const g = oauthConfig(db); if (!g.api_key) throw new Error('Chưa nhập Google API key (Settings)');
  res.json({ token: await accessToken(db), api_key: g.api_key, app_id: (g.client_id || '').split('-')[0] });
}));

// ---------- Xuất Excel ----------
app.post('/api/export', wrap(async (req, res) => {
  const { db } = ctx();
  let orders = db.prepare('SELECT * FROM orders WHERE deleted_at IS NULL ORDER BY stt').all();
  if (Array.isArray(req.body.ids)) { const pos = new Map(req.body.ids.map((id, i) => [Number(id), i])); orders = orders.filter(o => pos.has(o.id)).sort((a, b) => pos.get(a.id) - pos.get(b.id)); }
  const wb = await buildWorkbook(orders);
  const name = `Poshmark_US_T12_${dateInTz(new Date(), getSetting(db, 'timezone', DEFAULT_TZ))}.xlsx`;
  res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}"` });
  await wb.xlsx.write(res); res.end();
}));

mountO27(app, ctx, wrap);
mountMT(app, ctx, wrap);
mountConnections(app, ctx, wrap, REDIRECT);

app.use('/api', (req, res) => res.status(404).json({ error: 'Không tìm thấy API' }));

// ---------- Giao diện ----------
const DIST = path.join(ROOT, 'web', 'dist');
app.use(express.static(DIST, { index: false, maxAge: '1h' }));
app.get('*', (req, res) => {
  const idx = path.join(DIST, 'index.html');
  if (!fs.existsSync(idx)) return res.status(503).send('Giao diện chưa được build. Chạy: npm run build');
  res.set('Cache-Control', 'no-cache'); res.sendFile(idx);
});

// ---------- Đồng bộ Gmail định kỳ (Live) ----------
// Một worker cho mỗi Gmail connection đang bật theo dõi (NovaX giữ nguyên truy vấn/cursor cũ) — thay vòng lặp đơn cũ, không chạy song song hai vòng
startGmailScheduler(ctx);

startO27Worker(ctx);
startMTWorker(ctx);

app.listen(PORT, HOST, () => console.log(`\n  POD Order Manager đang chạy: http://localhost:${PORT}  (chế độ: ${currentMode()})\n`));
