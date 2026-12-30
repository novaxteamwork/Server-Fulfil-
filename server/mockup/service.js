// Mockup MT: email Poshmark → ảnh sản phẩm → Google Drive (POD MANAGEMENT/MOCKUPS/<ngày như nhãn>) → cột AB (SAN PM).
// Không chặn xử lý nhãn: chạy nền theo hàng chờ (mockup_jobs), lỗi tạm thời tự thử lại, không bao giờ tạo đơn/dòng mới.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { tx } from '../db.js';
import { modeDir } from '../config.js';
import { mockupFolderParts } from '../drive.js';
import { teamFoldersReady, ensureTeamFolders, folderFor } from '../mt/drive.js';
import { getMessageFull, getAttachment } from '../google.js';
import { apiCid, withTeamDrive } from '../connections.js';
import { walkPayload, extractProductImages, itemKey, normTitle } from './extract.js';
import { fetchBestImage, sniffImage } from './fetch.js';
import { ensureItems } from '../o27/model.js';

const now = () => new Date().toISOString();
export const MOCKUP_MAX_RETRIES = 6;
const backoff = n => new Date(Date.now() + Math.min(60 * 2 ** n, 6 * 3600) * 1000).toISOString();
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const isTransient = e => e?.transient || e?.status === 429 || (e?.status >= 500) || /fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|network|timeout|socket/i.test(String(e?.message || e));

// ---------- Nguồn email ----------
// Live: Gmail API (chỉ đọc). Demo/test: email mô phỏng (dữ liệu hư cấu, ảnh PNG nhúng CID tự tạo).
// order: email gốc nằm ở Gmail connection đã nhận đơn (snapshot trên đơn) — đọc đúng hộp thư đó
export function mailFor(ctx, order = null) {
  if (ctx.mail) return ctx.mail;
  const cid = apiCid(ctx.db, order?.gmail_connection_id);
  if (ctx.mode === 'live') return { getMessage: id => getMessageFull(ctx.db, id, cid), getAttachment: (id, att) => getAttachment(ctx.db, id, att, cid) };
  return demoMail(ctx.db);
}

// ---------- Hàng chờ ----------
export function messageIdOf(db, orderId) {
  return db.prepare(`SELECT i.gmail_message_id g FROM label_versions lv JOIN inbound_labels i ON i.id = lv.inbound_id
    WHERE lv.order_id = ? AND i.gmail_message_id IS NOT NULL ORDER BY lv.version, lv.id LIMIT 1`).get(orderId)?.g || null;
}
// Đơn MỚI (pipeline gọi ngay khi tạo đơn từ email)
export function enqueueMockup(db, orderId, gmailMessageId, origin = 'auto') {
  db.prepare(`INSERT OR IGNORE INTO mockup_jobs(order_id, gmail_message_id, origin, status, next_attempt_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?)`)
    .run(orderId, gmailMessageId || null, origin, 'pending', now(), now(), now());
}
// "Bổ sung Mockup MT" cho đơn cũ: chỉ khi người dùng chọn
export function queueBackfill(db, orderIds) {
  let n = 0; const skipped = [];
  tx(db, () => {
    for (const id of orderIds) {
      const o = db.prepare('SELECT id, stt FROM orders WHERE id = ? AND deleted_at IS NULL').get(id); if (!o) continue;
      const msg = messageIdOf(db, id);
      if (!msg) { skipped.push({ orderId: id, stt: o.stt, reason: 'Đơn không có email Gmail gốc (Message ID)' }); continue; }
      const j = db.prepare('SELECT status FROM mockup_jobs WHERE order_id = ?').get(id);
      if (j?.status === 'done') {
        // đã có ảnh: chỉ thử ghi lại cột AB nếu còn trống (không tải/upload lại)
        db.prepare("UPDATE mockups SET sheet_status = '' WHERE order_id = ? AND sheet_status IN ('error','review')").run(id);
        skipped.push({ orderId: id, stt: o.stt, reason: 'Đã có Mockup MT' }); continue;
      }
      if (j) db.prepare("UPDATE mockup_jobs SET status = 'pending', origin = 'backfill', retries = 0, next_attempt_at = ?, error = NULL, gmail_message_id = ?, updated_at = ? WHERE order_id = ?").run(now(), msg, now(), id);
      else enqueueMockup(db, id, msg, 'backfill');
      n++;
    }
  });
  return { queued: n, skipped };
}

// ---------- Lưu ảnh cục bộ (thumbnail) — không lưu base64 trong DB ----------
function storeLocal(mode, hash, ext, buf) {
  const dir = path.join(modeDir(mode), 'mockups'); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const p = path.join(dir, `${hash}.${ext}`); if (!fs.existsSync(p)) fs.writeFileSync(p, buf, { mode: 0o600 });
  return path.relative(modeDir(mode), p);
}
export const localImagePath = (mode, rel) => { const base = modeDir(mode); const p = path.resolve(base, rel || ''); return p.startsWith(path.resolve(base, 'mockups') + path.sep) ? p : null; };

const safeName = s => String(s || '').replace(/[^A-Za-z0-9_-]+/g, '').slice(0, 60);
const hintKey = hint => { const i = String(hint || '').lastIndexOf(' · Size: '); return i < 0 ? null : itemKey(hint.slice(0, i), hint.slice(i + 9)); };

// ---------- Xử lý một đơn ----------
export async function processMockupJob(ctx, orderId) {
  const { db, mode } = ctx;
  const job = db.prepare('SELECT * FROM mockup_jobs WHERE order_id = ?').get(orderId); if (!job) return null;
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  const setJob = (status, error, extra = {}) => db.prepare(`UPDATE mockup_jobs SET status = ?, error = ?, retries = ?, next_attempt_at = ?, updated_at = ? WHERE order_id = ?`)
    .run(status, error ? String(error).slice(0, 500) : null, extra.retries ?? job.retries, extra.next ?? null, now(), orderId);
  const retryLater = msg => { const n = job.retries + 1; if (n > MOCKUP_MAX_RETRIES) { setJob('failed', msg + ' (đã thử lại nhiều lần)', { retries: n }); return 'failed'; } setJob('pending', msg, { retries: n, next: backoff(n) }); return 'pending'; };
  if (!order || order.deleted_at) { setJob('failed', 'Đơn đã bị xoá'); return 'failed'; }
  const msgId = job.gmail_message_id || messageIdOf(db, orderId);
  if (!msgId) { setJob('failed', 'Đơn không có email Gmail gốc (Message ID)'); return 'failed'; }
  const mail = mailFor(ctx, order);

  // 1) Đọc email gốc (chỉ đọc)
  let msg;
  try { msg = await mail.getMessage(msgId); }
  catch (e) { if (e.status === 404) { setJob('failed', 'Không tìm thấy email gốc trong Gmail đang kết nối (có thể đã bị xoá hoặc thuộc hộp thư khác)'); return 'failed'; } if (isTransient(e)) return retryLater('Không đọc được email: ' + e.message); setJob('failed', 'Không đọc được email: ' + e.message); return 'failed'; }
  const parts = walkPayload(msg.payload);
  const blocks = extractProductImages(parts.html);

  // 2) Khối đơn của ĐÚNG đơn này: theo mã đơn Poshmark, hoặc tracking
  const trk = String(order.tracking || '').replace(/\s+/g, '');
  let block = blocks.find(b => order.marketplace_order_id && b.orderNumber === order.marketplace_order_id) || (trk ? blocks.find(b => b.tracking && b.tracking === trk) : null);
  if (!block && blocks.length === 1 && !blocks[0].tracking && !order.marketplace_order_id && blocks[0].buyer && blocks[0].buyer.replace(/_/g, '') === String(order.buyer_id || '').replace(/_/g, '')) block = blocks[0];
  if (!block) {
    if (!parts.html.length || !blocks.length) { setJob('none', 'Email không có phần sản phẩm (HTML) để lấy ảnh'); return 'none'; }
    setJob('review', `Không xác định chắc chắn khối sản phẩm của đơn trong email (${blocks.length} khối) — không tự gán ảnh`); return 'review';
  }
  if (!block.items.length) { setJob('none', 'Email không có sản phẩm kèm ảnh cho đơn này'); return 'none'; }

  // 3) Gán sản phẩm trong email ↔ dòng sản phẩm Order 2027 (theo tên + size); đơn 1 sản phẩm / 1 dòng → gán trực tiếp
  if (ctx.tpl) ensureItems(db, [orderId], ctx.tpl);
  const items = db.prepare('SELECT id, pos, hint FROM o27_items WHERE order_id = ? AND deleted_at IS NULL ORDER BY pos, id').all(orderId);
  const byKey = new Map(); for (const it of items) { const k = hintKey(it.hint); if (k && !byKey.has(k)) byKey.set(k, it); }
  const multi = new Set(block.items.map(i => i.key)).size > 1;
  const ident = safeName(trk) || safeName(order.marketplace_order_id) || `ORDER-${safeName(order.uid)}`;
  const seenKeys = new Set(); const results = [];
  for (const [idx, ei] of block.items.entries()) {
    if (seenKeys.has(ei.key)) continue; seenKeys.add(ei.key); // cùng sản phẩm + size lặp lại → một dòng (số lượng)
    const position = [...new Set(block.items.map(i => i.key))].indexOf(ei.key) + 1;
    let item = byKey.get(ei.key) || null;
    if (!item && block.items.length === 1 && items.length === 1) item = items[0];
    const existing = db.prepare('SELECT * FROM mockups WHERE order_id = ? AND item_key = ?').get(orderId, ei.key);
    if (existing?.mockup_front_upload_status === 'uploaded') { if (item && existing.item_id !== item.id) db.prepare('UPDATE mockups SET item_id = ?, updated_at = ? WHERE id = ?').run(item.id, now(), existing.id); results.push('uploaded'); continue; }
    const base = { order_id: orderId, item_key: ei.key, item_id: item?.id ?? null, position, title: ei.title, size: ei.size, gmail_message_id: msgId };
    const save = f => upsertMockup(db, { ...base, ...f });
    if (!ei.image) { save({ mockup_front_upload_status: 'review', mockup_front_error: ei.warning || 'Không xác định chắc chắn ảnh sản phẩm' }); results.push('review'); continue; }
    if (!item) { save({ mockup_front_upload_status: 'review', mockup_front_error: 'Không khớp được sản phẩm trong email với dòng sản phẩm của đơn' }); results.push('review'); continue; }

    // 4) Lấy ảnh: CID/đính kèm trong email, hoặc tải từ CDN Poshmark (bản lớn nhất)
    let img;
    try {
      if (ei.image.kind === 'cid') {
        const p = parts.images.find(x => x.cid && x.cid.toLowerCase() === ei.image.cid.toLowerCase());
        if (!p) throw Object.assign(new Error('Không tìm thấy ảnh nhúng (CID) trong email'), { expired: false });
        const buf = p.data || (p.attachmentId ? await mail.getAttachment(msgId, p.attachmentId) : null);
        const info = buf && sniffImage(buf); if (!info) throw new Error('Ảnh nhúng không phải JPG/PNG/WEBP hợp lệ');
        img = { buf, ...info, url: null, bytes: buf.length };
      } else img = await fetchBestImage(ei.image.candidates, { fetchImpl: ctx.fetchImpl });
    } catch (e) {
      if (isTransient(e)) { save({ mockup_front_upload_status: 'pending', mockup_front_error: e.message, source_url: ei.image.url || null, source_kind: ei.image.kind }); results.push('transient'); continue; }
      save({ mockup_front_upload_status: 'failed', mockup_front_error: e.message, source_url: ei.image.url || null, source_kind: ei.image.kind }); results.push('failed'); continue;
    }
    const hash = sha256(img.buf);
    const local = storeLocal(mode, hash, img.ext, img.buf);
    const meta = { source_kind: ei.image.kind, source_url: ei.image.url || null, mockup_front_hash: hash, mime: img.mime, width: img.width, height: img.height, bytes: img.bytes, local_path: local };

    // 5) Không upload trùng: cùng đơn + cùng nội dung ảnh đã có trên Drive → dùng lại
    const same = db.prepare("SELECT * FROM mockups WHERE order_id = ? AND mockup_front_hash = ? AND mockup_front_upload_status = 'uploaded' LIMIT 1").get(orderId, hash);
    if (same) { save({ ...meta, mockup_front_drive_file_id: same.mockup_front_drive_file_id, mockup_front_drive_url: same.mockup_front_drive_url, mockup_front_filename: same.mockup_front_filename, mockup_front_upload_status: 'uploaded', mockup_front_uploaded_at: same.mockup_front_uploaded_at, mockup_front_error: null }); results.push('uploaded'); continue; }
    let filename = `${ident}_MT${multi ? '_' + String(position).padStart(2, '0') : ''}.${img.ext}`;
    try {
      const oteam = order.team_id ? ctx.db.prepare('SELECT * FROM teams WHERE id = ?').get(order.team_id) : null;
      const mctx = withTeamDrive(ctx, order.drive_connection_id ? { ...(oteam || {}), drive_connection_id: order.drive_connection_id } : oteam);
      if (mctx.driveDisabled) throw Object.assign(new Error('Upload Google Drive của Google Account này đang TẮT — chưa upload Mockup'), { transient: true });
      if (mctx !== ctx && oteam && !teamFoldersReady(ctx.db, oteam)) { await ensureTeamFolders(mctx, oteam, { auto: true }); Object.assign(oteam, ctx.db.prepare('SELECT * FROM teams WHERE id = ?').get(oteam.id)); }
      const folder = await folderFor(mctx, { kind: 'mockup', isoDate: order.date || now().slice(0, 10), team: oteam, accName: order.acc_name });
      // Tiến trình bị ngắt sau khi upload? File cùng tên + cùng nội dung → dùng lại, không upload lần hai
      let up = null; const found = mctx.drive.findFile ? await mctx.drive.findFile(folder, filename) : null;
      if (found) {
        let sameContent = false; try { sameContent = sha256((await mctx.drive.download(found.id)).buf) === hash; } catch { /* */ }
        if (sameContent) up = found; else filename = filename.replace(/(\.\w+)$/, `_${safeName(order.uid)}$1`);
      }
      if (!up) up = await mctx.drive.upload(folder, filename, img.mime, img.buf);
      save({ ...meta, mockup_front_drive_file_id: up.id, mockup_front_drive_url: up.link, mockup_front_filename: filename, mockup_front_upload_status: 'uploaded', mockup_front_uploaded_at: now(), mockup_front_error: null });
      results.push('uploaded');
    } catch (e) {
      const t = isTransient(e);
      save({ ...meta, mockup_front_upload_status: t ? 'pending' : 'failed', mockup_front_error: 'Upload Google Drive lỗi: ' + e.message }); results.push(t ? 'transient' : 'failed');
    }
  }
  if (results.includes('transient')) return retryLater('Lỗi tạm thời khi tải/upload ảnh — sẽ tự thử lại');
  const up = results.filter(r => r === 'uploaded').length;
  const st = up === results.length ? 'done' : up > 0 ? 'partial' : results.includes('failed') ? 'failed' : 'review';
  const err = st === 'done' ? null : db.prepare("SELECT GROUP_CONCAT(mockup_front_error, ' · ') e FROM mockups WHERE order_id = ? AND mockup_front_upload_status <> 'uploaded'").get(orderId).e;
  setJob(st, err);
  if (up > 0) syncOrderMockup(db, orderId);
  return st;
}

// Trang Orders (một dòng/đơn): cột Mockup MT (U) = link Drive ảnh sản phẩm đầu tiên — chỉ khi ô còn trống (không ghi đè ô đã nhập)
export function syncOrderMockup(db, orderIds) {
  let n = 0;
  for (const id of [].concat(orderIds)) {
    const m = db.prepare("SELECT mockup_front_drive_url u FROM mockups WHERE order_id = ? AND mockup_front_upload_status = 'uploaded' AND mockup_front_drive_url IS NOT NULL ORDER BY position, id LIMIT 1").get(id);
    if (!m) continue;
    n += Number(db.prepare("UPDATE orders SET mockup_mt = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL AND COALESCE(mockup_mt, '') = ''").run(m.u, now(), id).changes);
  }
  return n;
}

function upsertMockup(db, f) {
  const cur = db.prepare('SELECT id FROM mockups WHERE order_id = ? AND item_key = ?').get(f.order_id, f.item_key);
  const row = { ...f, updated_at: now() };
  if (!cur) { row.created_at = now(); const k = Object.keys(row); db.prepare(`INSERT INTO mockups(${k.join(',')}) VALUES (${k.map(x => '@' + x).join(',')})`).run(row); return; }
  const k = Object.keys(row).filter(x => !['order_id', 'item_key'].includes(x));
  db.prepare(`UPDATE mockups SET ${k.map(x => `${x} = @${x}`).join(', ')} WHERE id = @id`).run({ ...Object.fromEntries(k.map(x => [x, row[x]])), id: cur.id });
}

// Mockup đã upload của các dòng sản phẩm (để hiển thị + ghi cột AB)
export function mockupsForItems(db, orderIds) {
  if (!orderIds.length) return new Map();
  const rows = db.prepare(`SELECT * FROM mockups WHERE order_id IN (${orderIds.map(() => '?').join(',')})`).all(...orderIds);
  return new Map(rows.filter(r => r.item_id).map(r => [r.item_id, r]));
}

// ---------- Nhịp chạy nền ----------
export async function mockupTick(ctx, { max = 4 } = {}) {
  const { db } = ctx;
  const due = db.prepare("SELECT order_id FROM mockup_jobs WHERE status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY created_at LIMIT ?").all(now(), max).map(r => r.order_id);
  const out = [];
  for (const id of due) {
    try { out.push({ orderId: id, status: await processMockupJob(ctx, id) }); }
    catch (e) { db.prepare("UPDATE mockup_jobs SET status = 'pending', retries = retries + 1, next_attempt_at = ?, error = ?, updated_at = ? WHERE order_id = ?").run(backoff(1), String(e.message).slice(0, 500), now(), id); out.push({ orderId: id, status: 'pending', error: e.message }); }
  }
  return out;
}

export function mockupStats(db) {
  const q = s => db.prepare(`SELECT COUNT(*) c FROM mockup_jobs WHERE status IN (${s.map(() => '?').join(',')})`).get(...s).c;
  return { pending: q(['pending']), done: q(['done']), problem: q(['partial', 'review', 'failed']), none: q(['none']) };
}

// ---------- Email mô phỏng cho Demo (dữ liệu hư cấu; ảnh PNG tự tạo, nhúng CID) ----------
function demoPng(seed, w = 240, h = 300) {
  const c = crypto.createHash('md5').update(String(seed)).digest();
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; const band = ((x / 24 | 0) + (y / 24 | 0)) % 2; raw[o] = band ? c[0] : 255 - c[0] / 3; raw[o + 1] = band ? c[1] : 240; raw[o + 2] = band ? c[2] : 235; } }
  const chunk = (t, d) => { const b = Buffer.alloc(8 + d.length + 4); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'ascii'); d.copy(b, 8); b.writeUInt32BE(crc32(Buffer.concat([Buffer.from(t), d])), 8 + d.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(b) { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
const enc = s => Buffer.from(s).toString('base64url');
function demoMail(db) {
  return {
    async getMessage(msgId) {
      const o = db.prepare(`SELECT o.* FROM orders o JOIN label_versions lv ON lv.order_id = o.id JOIN inbound_labels i ON i.id = lv.inbound_id WHERE i.gmail_message_id = ? ORDER BY o.id LIMIT 1`).get(msgId);
      if (!o) throw Object.assign(new Error('Requested entity was not found.'), { status: 404 });
      let hints = []; try { hints = JSON.parse(o.item_hints || '[]'); } catch { /* */ }
      if (!hints.length) hints = [{ title: `Demo Graphic Tee ${o.stt}`, size: 'US M' }];
      const prods = hints.map((h, i) => `<tr><td><img src="cid:prod${i}@demo" alt="${h.title}" width="103"></td><td>${h.title}<br>Size: ${h.size}<br>$25.00</td></tr>`).join('');
      const html = `<html><body><img src="https://example.invalid/logo.png" alt="Poshmark" width="131"><p>Here are your pre-paid shipping labels.</p>
        <table><tr><td>Order Number</td><td>${o.marketplace_order_id || ''}</td></tr><tr><td>Buyer</td><td>@${o.buyer_id}</td></tr><tr><td>Tracking Number</td><td>${o.tracking}</td></tr>${prods}
        <tr><td>Your Earnings</td><td>$20.00</td></tr></table><img src="https://example.invalid/pixel.gif" width="1" height="1"></body></html>`;
      return { id: msgId, payload: { mimeType: 'multipart/related', parts: [{ mimeType: 'text/html', body: { data: enc(html) } },
        ...hints.map((h, i) => ({ mimeType: 'image/png', filename: `prod${i}.png`, headers: [{ name: 'Content-ID', value: `<prod${i}@demo>` }], body: { data: demoPng(`${o.uid}-${i}`).toString('base64url') } }))] } };
    },
    async getAttachment() { throw new Error('Demo: không có đính kèm rời'); },
  };
}
export { normTitle };
