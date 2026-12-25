// Đồng bộ Gmail (Live): chỉ xử lý email nhận SAU thời điểm kích hoạt của từng tài khoản.
import { getSetting, setSetting } from './db.js';
import { listMessages, getMessage, getAttachment, isConnected } from './google.js';
import { processInbound, reprocessInbound, isTransientError, MAX_RETRIES } from './pipeline.js';

let running = false;

export async function syncGmail(ctx) {
  const { db, mode } = ctx;
  if (mode !== 'live') return { ok: true, demo: true, message: 'Chế độ Demo: hộp thư mô phỏng không có email mới. Dùng "Mô phỏng nhận Label".' };
  if (!isConnected(db)) return { ok: false, message: 'Chưa kết nối Google. Vào Settings → Kết nối Google.' };
  if (running) return { ok: false, message: 'Đang đồng bộ, vui lòng chờ…' };
  running = true;
  const summary = { checked: 0, processed: 0, updated: 0, duplicate: 0, needs_review: 0, error: 0, ignored: 0 };
  try {
    const accounts = db.prepare('SELECT * FROM accounts WHERE enabled = 1').all();
    if (!accounts.length) return { ok: false, message: 'Chưa có tài khoản nào được bật' };
    const minAct = Math.min(...accounts.map(a => Date.parse(a.activation_time)));
    const extra = getSetting(db, 'gmail_query', 'has:attachment filename:pdf');
    const q = `${extra} after:${Math.floor(minAct / 1000)}`;
    const msgs = await listMessages(db, q, 100);
    for (const { id } of msgs) {
      if (db.prepare('SELECT 1 FROM inbound_labels WHERE gmail_message_id = ? LIMIT 1').get(id)) continue; // đã thấy
      summary.checked++;
      try {
        const m = await getMessage(db, id);
        if (!m.attachments.length) continue;
        for (const att of m.attachments) {
          const pdf = await getAttachment(db, id, att.attachmentId);
          // Gmail đổi attachmentId mỗi lần đọc → dùng tên file + kích thước làm khoá ổn định
          const stableAtt = `${att.filename}:${pdf.length}`;
          const r = await processInbound(ctx, { source: 'gmail', gmailMessageId: id, attachmentId: stableAtt, receivedAt: m.internalDate, headers: m.headers, body: m.body, filename: att.filename, pdf });
          summary[r.status] = (summary[r.status] || 0) + 1;
        }
      } catch (e) { summary.error++; console.error('[gmail]', id, e.message); }
    }
    const retry = await retryTransient(ctx);
    summary.retried = retry.length;
    for (const r of retry) if (r.status !== 'error') summary[r.status] = (summary[r.status] || 0) + 1;
    setSetting(db, 'last_sync', { at: new Date().toISOString(), summary });
    return { ok: true, summary, message: `Đã kiểm tra ${summary.checked} email: ${summary.processed} đơn mới, ${summary.updated} cập nhật, ${summary.duplicate} trùng, ${summary.needs_review} cần duyệt, ${summary.error} lỗi`
      + (retry.length ? ` · tự thử lại ${retry.length} email lỗi mạng: ${retry.filter(r => r.status !== 'error').length} thành công` : '') };
  } catch (e) {
    setSetting(db, 'last_sync', { at: new Date().toISOString(), error: e.message });
    return { ok: false, message: e.message };
  } finally { running = false; }
}

// Tự thử lại các email Gmail bị lỗi do mạng/Google tạm thời (tối đa MAX_RETRIES lần, trong 3 ngày gần nhất).
// An toàn: xử lý lại vẫn qua đủ các bước chống trùng nên không thể tạo đơn hai lần.
export async function retryTransient(ctx) {
  const { db } = ctx;
  const since = new Date(Date.now() - 3 * 86400e3).toISOString();
  const rows = db.prepare("SELECT id, message FROM inbound_labels WHERE source = 'gmail' AND status IN ('error','partial') AND retries < ? AND received_at >= ? ORDER BY id")
    .all(MAX_RETRIES, since).filter(r => isTransientError(r.message));
  const out = [];
  for (const r of rows) {
    try { out.push(await reprocessInbound(ctx, r.id, undefined, undefined, { auto: true })); }
    catch (e) { console.error('[retry]', r.id, e.message); }
  }
  return out;
}
