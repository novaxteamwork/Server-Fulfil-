// Đồng bộ Gmail (Live): MỘT worker cho MỖI Gmail connection (không phải mỗi iCloud/Account).
// - Connection cũ (NovaX): giữ nguyên truy vấn `after:<kích hoạt sớm nhất của Account thuộc Gmail này>` + chống trùng theo Message ID.
// - Connection mới: mốc bắt đầu riêng (activation_at của connection), cursor/trạng thái riêng; KHÔNG tải lịch sử trước mốc.
// Email nhận được ở Gmail không phải Gmail được gán cho Account → Cần kiểm tra (không định tuyến sai Team).
import { getSetting, setSetting } from './db.js';
import { listMessages, getMessage, getAttachment, getMessageMeta, isConnected } from './google.js';
import { processInbound, reprocessInbound, isTransientError, MAX_RETRIES, identifyAccount } from './pipeline.js';
import { getConnection, legacyConnection, effectiveGmail } from './connections.js';

const running = new Set();
const now = () => new Date().toISOString();

function resolve(db, connectionId) {
  const conn = connectionId ? getConnection(db, connectionId) : legacyConnection(db);
  const legacy = !conn || !!conn.is_legacy;
  return { conn, legacy, cid: conn?.id || null, apiCid: legacy ? null : conn.id };
}
// Đã thấy Message ID này ở CHÍNH Gmail này chưa (Message ID chỉ duy nhất trong một hộp thư)
function seen(db, cid, legacy, id) {
  return legacy
    ? db.prepare('SELECT 1 FROM inbound_labels WHERE gmail_message_id = ? AND (gmail_connection_id IS NULL OR gmail_connection_id = ?) LIMIT 1').get(id, cid || '')
    : db.prepare('SELECT 1 FROM inbound_labels WHERE gmail_message_id = ? AND gmail_connection_id = ? LIMIT 1').get(id, cid);
}

async function processMessage(ctx, { id, apiCid, cid, allowBeforeActivation = false }) {
  const { db } = ctx; const out = [];
  const m = await getMessage(db, id, apiCid);
  if (!m.attachments.length) return out;
  for (const att of m.attachments) {
    const pdf = await getAttachment(db, id, att.attachmentId, apiCid);
    const stableAtt = `${att.filename}:${pdf.length}`; // Gmail đổi attachmentId mỗi lần đọc → khoá ổn định
    out.push(await processInbound(ctx, { source: 'gmail', gmailMessageId: id, gmailConnectionId: cid, attachmentId: stableAtt, receivedAt: m.internalDate, headers: m.headers, body: m.body, filename: att.filename, pdf, allowBeforeActivation }));
  }
  return out;
}

export async function syncGmail(ctx, connectionId = null) {
  const { db, mode } = ctx;
  if (mode !== 'live') return { ok: true, demo: true, message: 'Chế độ Demo: hộp thư mô phỏng không có email mới. Dùng "Mô phỏng nhận Label".' };
  const { conn, legacy, cid, apiCid } = resolve(db, connectionId);
  if (connectionId && !conn) return { ok: false, message: 'Không tìm thấy Gmail connection' };
  if (!isConnected(db, apiCid)) return { ok: false, message: legacy ? 'Chưa kết nối Google. Vào Settings → Kết nối Google.' : `Gmail "${conn.display_name}" chưa kết nối` };
  if (!legacy && !conn.activation_at) return { ok: false, message: 'Chưa đặt thời điểm bắt đầu nhận đơn cho Gmail này' };
  const key = cid || 'legacy';
  if (running.has(key)) return { ok: false, message: 'Đang đồng bộ, vui lòng chờ…' };
  running.add(key);
  const summary = { checked: 0, processed: 0, updated: 0, duplicate: 0, needs_review: 0, error: 0, ignored: 0 };
  try {
    const accounts = db.prepare('SELECT * FROM accounts WHERE enabled = 1').all().filter(a => !conn || effectiveGmail(db, a) === cid);
    if (legacy && !accounts.length) return { ok: false, message: 'Chưa có tài khoản nào được bật' };
    const since = legacy ? Math.min(...accounts.map(a => Date.parse(a.activation_time))) : Date.parse(conn.activation_at);
    const extra = getSetting(db, 'gmail_query', 'has:attachment filename:pdf');
    const msgs = await listMessages(db, `${extra} after:${Math.floor(since / 1000)}`, 100, apiCid);
    for (const { id } of msgs) {
      if (seen(db, cid, legacy, id)) continue;
      summary.checked++;
      try { for (const r of await processMessage(ctx, { id, apiCid, cid })) summary[r.status] = (summary[r.status] || 0) + 1; }
      catch (e) { summary.error++; console.error('[gmail]', key, id, e.message); }
    }
    const retry = await retryTransient(ctx, cid, legacy);
    summary.retried = retry.length;
    for (const r of retry) if (r.status !== 'error') summary[r.status] = (summary[r.status] || 0) + 1;
    if (legacy) setSetting(db, 'last_sync', { at: now(), summary });
    if (conn) db.prepare('UPDATE google_connections SET last_sync = ?, gmail_cursor = ?, last_error = NULL, updated_at = ? WHERE id = ?').run(now(), msgs[0]?.id || conn.gmail_cursor, now(), conn.id);
    return { ok: true, summary, message: `Đã kiểm tra ${summary.checked} email: ${summary.processed} đơn mới, ${summary.updated} cập nhật, ${summary.duplicate} trùng, ${summary.needs_review} cần duyệt, ${summary.error} lỗi`
      + (retry.length ? ` · tự thử lại ${retry.length} email lỗi mạng: ${retry.filter(r => r.status !== 'error').length} thành công` : '') };
  } catch (e) {
    if (legacy) setSetting(db, 'last_sync', { at: now(), error: e.message });
    if (conn) db.prepare('UPDATE google_connections SET last_sync = ?, last_error = ?, updated_at = ? WHERE id = ?').run(now(), e.message, now(), conn.id);
    return { ok: false, message: e.message };
  } finally { running.delete(key); }
}

// Tự thử lại email lỗi mạng/Google tạm thời (tối đa MAX_RETRIES lần, 3 ngày gần nhất) — theo từng Gmail.
// An toàn: xử lý lại vẫn qua đủ các bước chống trùng nên không thể tạo đơn hai lần.
export async function retryTransient(ctx, cid = null, legacy = true) {
  const { db } = ctx;
  const since = new Date(Date.now() - 3 * 86400e3).toISOString();
  const rows = db.prepare(`SELECT id, message FROM inbound_labels WHERE source = 'gmail' AND status IN ('error','partial') AND retries < ? AND received_at >= ? AND ${legacy ? '(gmail_connection_id IS NULL OR gmail_connection_id = ?)' : 'gmail_connection_id = ?'} ORDER BY id`)
    .all(MAX_RETRIES, since, cid || '').filter(r => isTransientError(r.message));
  const out = [];
  for (const r of rows) {
    try { out.push(await reprocessInbound(ctx, r.id, undefined, undefined, { auto: true })); }
    catch (e) { console.error('[retry]', r.id, e.message); }
  }
  return out;
}

// ---------- Scan preview (CHỈ ĐỌC): email đã có trong Gmail trước mốc bắt đầu ----------
// Không tạo đơn, không tải PDF, không upload. Trả về danh sách để Admin chọn nhập bổ sung.
export async function scanPreview(ctx, connectionId, { from, to, max = 50 } = {}) {
  const { db, mode } = ctx; const { conn, legacy, cid, apiCid } = resolve(db, connectionId);
  if (!conn) throw new Error('Không tìm thấy Gmail connection');
  if (mode !== 'live') return { items: [], demo: true };
  if (!isConnected(db, apiCid)) throw new Error('Gmail này chưa kết nối');
  const extra = getSetting(db, 'gmail_query', 'has:attachment filename:pdf');
  const f = from ? Math.floor(Date.parse(from) / 1000) : Math.floor((Date.now() - 7 * 86400e3) / 1000);
  const t = to ? Math.floor(Date.parse(to) / 1000) : Math.floor(Date.now() / 1000);
  const msgs = await listMessages(db, `${extra} after:${f} before:${t}`, Math.min(200, max), apiCid);
  const items = [];
  for (const { id } of msgs) {
    const m = await getMessageMeta(db, id, apiCid);
    const headers = {}; for (const h of m.payload?.headers || []) { const k = h.name.toLowerCase(); headers[k] = headers[k] ? headers[k] + ', ' + h.value : h.value; }
    const acc = identifyAccount(db, headers);
    const team = acc?.team_id ? db.prepare('SELECT name FROM teams WHERE id = ?').get(acc.team_id)?.name : null;
    const eg = acc ? effectiveGmail(db, acc) : null;
    items.push({ id, receivedAt: new Date(Number(m.internalDate)).toISOString(), subject: headers.subject || '', account: acc?.acc_name || null, team,
      imported: !!seen(db, cid, legacy, id), wrongGmail: !!(acc && eg !== cid), label: /label|shipping/i.test(headers.subject || '') });
  }
  return { items };
}
// Nhập bổ sung các email Admin đã chọn (kể cả trước mốc bắt đầu) — vẫn đi qua đủ chống trùng
export async function importSelected(ctx, connectionId, ids) {
  const { db, mode } = ctx; const { conn, legacy, cid, apiCid } = resolve(db, connectionId);
  if (!conn) throw new Error('Không tìm thấy Gmail connection');
  if (mode !== 'live') throw new Error('Chỉ dùng trong chế độ Live');
  const results = [];
  for (const id of ids.slice(0, 50)) {
    if (seen(db, cid, legacy, id)) { results.push({ id, status: 'duplicate', message: 'Email đã được xử lý' }); continue; }
    try { for (const r of await processMessage(ctx, { id, apiCid, cid, allowBeforeActivation: true })) results.push({ id, ...r }); }
    catch (e) { results.push({ id, status: 'error', message: e.message }); }
  }
  return results;
}
export const isRunning = cid => running.has(cid || 'legacy');
