// Quy trình xử lý nhãn: nhận email/PDF → xác định tài khoản → trích xuất → chống trùng → Drive → tạo dòng đơn.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { tx, getSetting } from './db.js';
import { modeDir, ensureDir } from './config.js';
import { sha256, isPdf, extractLabel, parseEmailOrders, findTracking, pdfText } from './pdf.js';
import { labelFolderParts } from './drive.js';
import { teamFoldersReady, ensureTeamFolders, folderFor } from './mt/drive.js';
import { stampOrder, getTeam } from './mt/service.js';
import { enqueueMockup } from './mockup/service.js';
import { effectiveGmail, withTeamDrive, legacyConnection, getConnection } from './connections.js';
import { splitLabels } from './crop.js';
import { dateInTz, maDon, DEFAULT_TZ, DEFAULT_STATUS } from './logic.js';

const now = () => new Date().toISOString();
export const newUid = () => crypto.randomBytes(6).toString('base64url').replace(/[-_]/g, 'X').toUpperCase().slice(0, 8);

function emailsIn(s) { return (String(s || '').match(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g) || []).map(e => e.toLowerCase()); }

// Xác định tài khoản nguồn: ưu tiên alias chuyển tiếp (central+s001@…) ở To/Delivered-To; sau đó email iCloud nguồn.
export function identifyAccount(db, headers = {}) {
  const accounts = db.prepare('SELECT * FROM accounts').all();
  const recipient = new Set([...emailsIn(headers['delivered-to']), ...emailsIn(headers.to), ...emailsIn(headers['x-original-to']), ...emailsIn(headers['x-forwarded-to']), ...emailsIn(headers.cc)]);
  const sender = new Set([...emailsIn(headers.from), ...emailsIn(headers['x-forwarded-for']), ...emailsIn(headers['reply-to']), ...emailsIn(headers['resent-from'])]);
  // Alias chỉ dùng khi nó phân biệt được đúng 1 tài khoản (nhiều tài khoản cùng alias = email tổng → bỏ qua alias)
  const byAlias = accounts.filter(a => a.alias && recipient.has(a.alias.toLowerCase()));
  if (byAlias.length === 1) return byAlias[0];
  const pool = byAlias.length > 1 ? byAlias : accounts;
  const bySource = pool.filter(a => a.source_email && (sender.has(a.source_email.toLowerCase()) || recipient.has(a.source_email.toLowerCase())));
  return bySource.length === 1 ? bySource[0] : null;
}

// Snapshot Gmail/Drive/Sheets connection + nơi ghi tại thời điểm nhận đơn (đổi Gmail/Team sau này không đổi đơn cũ)
function snapshotConnections(db, id, { account, team, inboundId, folder }) {
  try {
    const ib = inboundId ? db.prepare('SELECT gmail_connection_id g, gmail_message_id m FROM inbound_labels WHERE id = ?').get(inboundId) : null;
    const leg = legacyConnection(db)?.id || null;
    db.prepare('UPDATE orders SET gmail_connection_id = ?, drive_connection_id = ?, sheets_connection_id = ?, source_email = ?, gmail_message_id = ?, drive_folder_id = ?, spreadsheet_id = ?, worksheet_gid = ? WHERE id = ?')
      .run(ib?.g || (ib?.m ? leg : null), team?.drive_connection_id || leg, team?.sheets_connection_id || leg, account?.source_email || null, ib?.m || null, folder || null,
        team?.dest_active ? team.sheet_spreadsheet_id : null, team?.dest_active ? team.sheet_gid : null, id);
  } catch { /* DB chưa migration v7 */ }
}

function storePdf(mode, hash, buf, suffix = '') {
  const dir = ensureDir(path.join(modeDir(mode), 'labels'));
  const p = path.join(dir, `${hash}${suffix}.pdf`);
  if (!fs.existsSync(p)) fs.writeFileSync(p, buf, { mode: 0o600 });
  return p;
}

function logInbound(db, row) {
  const r = db.prepare(`INSERT INTO inbound_labels(source, gmail_connection_id, gmail_message_id, attachment_id, received_at, from_addr, to_addr, subject, account_id, filename, pdf_hash, status, message, order_id, extracted, local_path, retries, created_at)
    VALUES (@source, @gmail_connection_id, @gmail_message_id, @attachment_id, @received_at, @from_addr, @to_addr, @subject, @account_id, @filename, @pdf_hash, @status, @message, @order_id, @extracted, @local_path, @retries, @created_at)`).run({
    source: row.source, gmail_connection_id: row.gmail_connection_id ?? null, gmail_message_id: row.gmail_message_id ?? null, attachment_id: row.attachment_id ?? null, received_at: row.received_at,
    from_addr: row.from_addr ?? null, to_addr: row.to_addr ?? null, subject: row.subject ?? null, account_id: row.account_id ?? null,
    filename: row.filename ?? null, pdf_hash: row.pdf_hash ?? null, status: row.status, message: row.message ?? null, order_id: row.order_id ?? null,
    extracted: row.extracted ? JSON.stringify(row.extracted) : null, local_path: row.local_path ?? null, retries: row.retries ?? 0, created_at: now(),
  });
  return Number(r.lastInsertRowid);
}

/**
 * Một email/PDF có thể chứa NHIỀU nhãn (mỗi trang một nhãn, mỗi nhãn một đơn).
 * input: { source, gmailMessageId?, attachmentId?, receivedAt: Date, headers?, body?, filename, pdf: Buffer, accountId?, buyerIdOverride?, dateOverride?, emailOrders? }
 * trả về { status, message, orderId?, orderIds, inboundId }
 */
const OK_STATUSES = "('processed','updated','partial')";

export async function processInbound(ctx, input) {
  const { db, mode } = ctx;
  const tz = getSetting(db, 'timezone', DEFAULT_TZ);
  const receivedAt = input.receivedAt instanceof Date ? input.receivedAt : new Date(input.receivedAt || Date.now());
  const base = {
    source: input.source, gmail_connection_id: input.gmailConnectionId || null, gmail_message_id: input.gmailMessageId, attachment_id: input.attachmentId, received_at: receivedAt.toISOString(),
    from_addr: input.headers?.from, to_addr: input.headers?.to || input.headers?.['delivered-to'], subject: input.headers?.subject, filename: input.filename,
    retries: input.retries || 0,
  };
  if (!isPdf(input.pdf)) return { status: 'error', message: 'File không phải PDF hợp lệ', inboundId: logInbound(db, { ...base, status: 'error', message: 'File không phải PDF hợp lệ' }) };
  const hash = sha256(input.pdf);
  base.pdf_hash = hash;
  base.account_id = input.accountId || identifyAccount(db, input.headers)?.id || null;

  // 1) Chống trùng cả file: Gmail Message ID + Attachment ID
  if (input.gmailMessageId) {
    // Message ID chỉ duy nhất trong MỘT hộp thư → chống trùng theo (Gmail connection, Message ID); bản ghi cũ (NULL) = Gmail cũ
    const leg = legacyConnection(db)?.id || '';
    const prev = db.prepare(`SELECT order_id FROM inbound_labels WHERE gmail_message_id = ? AND attachment_id IS ? AND COALESCE(gmail_connection_id, ?) = ? AND status IN ${OK_STATUSES} LIMIT 1`).get(input.gmailMessageId, input.attachmentId ?? null, leg, input.gmailConnectionId || leg);
    if (prev) return dup(db, base, prev.order_id, 'Trùng Gmail Message ID / Attachment ID');
  }
  // 2) Chống trùng cả file: hash PDF gốc (đã xử lý trước đó)
  const sameFile = db.prepare(`SELECT order_id FROM inbound_labels WHERE pdf_hash = ? AND status IN ${OK_STATUSES} LIMIT 1`).get(hash)
    || db.prepare('SELECT lv.order_id FROM label_versions lv JOIN orders o ON o.id = lv.order_id WHERE lv.pdf_hash = ? AND o.deleted_at IS NULL LIMIT 1').get(hash);
  if (sameFile) return dup(db, base, sameFile.order_id, 'Trùng nội dung PDF (SHA-256)');

  const localPath = storePdf(mode, hash, input.pdf);
  base.local_path = localPath;
  const ex = await extractLabel(input.pdf, input.body || '');
  const emailOrders = input.emailOrders || parseEmailOrders(input.body || '');
  base.extracted = { ...ex, emailOrders };

  // 3) Xác định tài khoản (mọi nhãn trong một email thuộc cùng tài khoản)
  const account = input.accountId ? db.prepare('SELECT * FROM accounts WHERE id = ?').get(input.accountId) : identifyAccount(db, input.headers);
  if (!account) {
    return { status: 'needs_review', message: 'Không xác định được tài khoản nguồn', inboundId: logInbound(db, { ...base, status: 'needs_review', message: 'Không xác định được tài khoản nguồn — chọn tài khoản để tạo đơn' }) };
  }
  base.account_id = account.id;
  if (!account.enabled) {
    return { status: 'needs_review', message: `Tài khoản ${account.acc_name} đang tắt`, inboundId: logInbound(db, { ...base, status: 'needs_review', message: `Tài khoản ${account.acc_name} đang tắt — bật tài khoản hoặc duyệt tay` }) };
  }
  // Gmail nhận ≠ Gmail được gán cho Account (vd. Account NovaX xuất hiện ở Gmail mới khi chưa chuyển) → Cần kiểm tra, không tự định tuyến
  if (input.gmailConnectionId && !input.accountId) {
    const eg = effectiveGmail(db, account);
    if (eg && eg !== input.gmailConnectionId) {
      const msg = `Account ${account.acc_name} được gán Gmail "${getConnection(db, eg)?.display_name || eg}" nhưng email đến từ Gmail "${getConnection(db, input.gmailConnectionId)?.display_name || input.gmailConnectionId}" — kiểm tra iCloud Rule / chuyển Gmail`;
      return { status: 'needs_review', message: msg, inboundId: logInbound(db, { ...base, status: 'needs_review', message: msg }) };
    }
  }
  if (input.source === 'gmail' && !input.accountId && !input.allowBeforeActivation && receivedAt < new Date(account.activation_time)) {
    return { status: 'ignored', message: 'Email trước thời điểm kích hoạt tài khoản', inboundId: logInbound(db, { ...base, status: 'ignored', message: 'Email nhận trước thời điểm kích hoạt — bỏ qua' }) };
  }
  db.prepare('UPDATE accounts SET last_received_at = ? WHERE id = ?').run(receivedAt.toISOString(), account.id);
  const inboundId = logInbound(db, { ...base, status: 'processing' });
  try {
    // 4) Tách từng nhãn + cắt sát khung + đọc mã vạch từng trang
    const { labels } = await splitLabels(input.pdf, { crop: getSetting(db, 'crop_labels', true), margin: getSetting(db, 'crop_margin', 2), fit4x6: getSetting(db, 'crop_fit_4x6', false) });
    for (const lab of labels) if (!lab.tracking) lab.tracking = findTracking(await pdfText(lab.pdf)); // dự phòng: chữ có sẵn trong trang
    const single = labels.length === 1;
    const results = [];
    for (const lab of labels) {
      try {
        results.push(await processLabel(ctx, { inboundId, account, lab, ex, emailOrders, single, buyerOverride: input.buyerIdOverride, receivedAt, tz, dateOverride: input.dateOverride, source: input.source }));
      } catch (e) {
        results.push({ status: 'error', page: lab.page, message: `Nhãn trang ${lab.page}: ${e.message || e}` });
      }
    }
    const sum = summarize(results, labels.length);
    if (input.retries) sum.message += ` · tự thử lại lần ${input.retries}/${MAX_RETRIES}`;
    const firstId = results.find(r => r.status === 'processed')?.orderId ?? results.find(r => r.orderId)?.orderId ?? null;
    db.prepare('UPDATE inbound_labels SET status = ?, order_id = ?, message = ?, extracted = ? WHERE id = ?')
      .run(sum.status, firstId, sum.message, JSON.stringify({ ...ex, emailOrders, labels: results.map(r => ({ page: r.page, status: r.status, stt: r.stt, tracking: r.tracking, buyerId: r.buyerId, warning: r.warning })) }), inboundId);
    if (sum.status === 'error') db.prepare('UPDATE accounts SET last_error = ? WHERE id = ?').run(`${now()} — ${sum.message}`, account.id);
    else db.prepare('UPDATE accounts SET last_error = NULL WHERE id = ?').run(account.id);
    return { status: sum.status, message: sum.message, orderId: firstId, orderIds: results.map(r => r.orderId).filter(Boolean), inboundId };
  } catch (e) {
    const message = String(e.message || e) + (input.retries ? ` · tự thử lại lần ${input.retries}/${MAX_RETRIES}` : '');
    db.prepare("UPDATE inbound_labels SET status = 'error', message = ? WHERE id = ?").run(message, inboundId);
    db.prepare('UPDATE accounts SET last_error = ? WHERE id = ?').run(`${now()} — ${e.message}`, account.id);
    return { status: 'error', message, inboundId };
  }
}

// Lỗi tạm thời (mạng chập chờn, Google quá tải) → được tự thử lại; lỗi khác (PDF hỏng, quyền…) thì không
export const MAX_RETRIES = 3;
export function isTransientError(msg) {
  return /fetch failed|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|socket hang up|UND_ERR|timed? ?out|Google API (408|429|5\d\d)/i.test(msg || '');
}

function summarize(results, n) {
  const by = s => results.filter(r => r.status === s);
  const created = by('processed'), updated = by('updated'), dups = by('duplicate'), review = by('needs_review'), errs = by('error');
  const parts = [];
  if (created.length) parts.push(`tạo ${created.length === 1 ? 'đơn' : `${created.length} đơn`} STT ${created.map(r => r.stt).join(', ')}`);
  if (updated.length) parts.push(`nhãn mới cho STT ${updated.map(r => `${r.stt} (V${r.version})`).join(', ')}`);
  if (dups.length) parts.push(`trùng — bỏ qua: ${dups.map(r => (r.stt ? `STT ${r.stt}` : `trang ${r.page}`)).join(', ')}`);
  if (review.length) parts.push(`cần duyệt: ${review.map(r => `trang ${r.page}`).join(', ')}`);
  if (errs.length) parts.push(`lỗi: ${errs.map(r => `trang ${r.page}`).join(', ')}`);
  const crop = results.find(r => r.size)?.size;
  const warns = results.map(r => r.warning || ((r.status === 'needs_review' || r.status === 'error') && r.message)).filter(Boolean);
  let msg = (n > 1 ? `${n} nhãn: ` : '') + (parts.join('; ') || 'Không có nhãn nào');
  if (n === 1 && created.length) msg = `Đã tạo đơn STT ${created[0].stt}`;
  if (n === 1 && dups.length) msg = dups[0].message;
  if (n === 1 && updated.length) msg = updated[0].message;
  if (crop && (created.length || updated.length)) msg += ` · Đã cắt nhãn ${crop}`;
  if (warns.length && !(n === 1 && (dups.length || review.length || errs.length))) msg += ` (cảnh báo: ${[...new Set(warns)].join('; ')})`;
  let status;
  if ((review.length || errs.length) && (created.length || updated.length || dups.length)) status = 'partial';
  else if (created.length) status = 'processed';
  else if (updated.length) status = 'updated';
  else if (review.length) status = 'needs_review';
  else if (errs.length) status = 'error';
  else status = 'duplicate';
  if (n === 1 && (review.length || errs.length)) msg = (review[0] || errs[0]).message;
  return { status, message: msg };
}

function dup(db, base, orderId, why) {
  const o = orderId ? db.prepare('SELECT stt FROM orders WHERE id = ?').get(orderId) : null;
  const message = `${why}${o ? ` — đơn STT ${o.stt}` : ''}. Không tạo đơn mới.`;
  return { status: 'duplicate', message, orderId, inboundId: logInbound(db, { ...base, status: 'duplicate', message, order_id: orderId }) };
}

// Xử lý MỘT nhãn: ghép với khối đơn trong email theo tracking (mã vạch) → chống trùng → Drive → tạo/cập nhật đơn
async function processLabel(ctx, { inboundId, account, lab, ex, emailOrders, single, buyerOverride, receivedAt, tz, dateOverride, source }) {
  const { db, mode } = ctx;
  const page = lab.page;
  // Ghép nhãn ↔ đơn. Thứ tự trang PDF có thể KHÁC thứ tự đơn trong email → chỉ ghép theo tracking.
  let block = lab.tracking ? emailOrders.find(b => b.tracking === lab.tracking) : null;
  // Mã vạch đọc dư tiền tố (vd. 4 số ZIP+4 '9351' + tracking 22 số) → khớp nếu tracking trong email là phần đuôi; dùng tracking của email
  if (!block && lab.tracking) { const hit = emailOrders.filter(b => b.tracking && b.tracking.length >= 20 && lab.tracking.length > b.tracking.length && lab.tracking.endsWith(b.tracking)); if (hit.length === 1) { block = hit[0]; lab.tracking = hit[0].tracking; } }
  if (!block && single && emailOrders.length <= 1) block = emailOrders[0] || null;
  if (!block && !single && !lab.tracking) {
    return { status: 'needs_review', page, message: `Nhãn trang ${page}: không đọc được mã vạch nên không ghép được với đơn trong email` };
  }
  const L = {
    tracking: lab.tracking || block?.tracking || (single ? ex.tracking : ''),
    orderId: block?.orderId || (single ? ex.orderId : ''),
    buyerId: (single && buyerOverride) || block?.buyerId || (single ? ex.buyerId : ''), // ID nhập tay khi duyệt/upload được ưu tiên
    earning: block?.earning ?? (single ? ex.earning : null),
    saleDate: block?.orderDate || (single ? ex.orderDate : '') || '', // ngày bán thật (Order Date) — không thay bằng ngày chuyển tiếp
    items: block?.items?.length ? block.items : null,
  };
  const warns = [];
  if (lab.warning) warns.push(lab.warning);
  if (single && lab.tracking && ex.tracking && !block && ex.tracking !== lab.tracking) warns.push(`Tracking trong email (${ex.tracking}) khác mã vạch (${lab.tracking}) — dùng mã vạch`);
  if (!single && lab.tracking && !block) warns.push(`trang ${page}: không tìm thấy đơn có tracking ${lab.tracking} trong email`);
  if (!L.buyerId) warns.push(`trang ${page}: thiếu ID Cus.`);
  if (!L.tracking) warns.push(`trang ${page}: không có Tracking`);
  const info = { page, tracking: L.tracking, buyerId: L.buyerId, size: lab.cropped ? lab.size : '', warning: warns.join('; ') };

  // Chống trùng từng nhãn
  const sameLabel = db.prepare('SELECT o.id, o.stt FROM label_versions lv JOIN orders o ON o.id = lv.order_id WHERE lv.pdf_hash = ? AND o.deleted_at IS NULL LIMIT 1').get(lab.contentHash);
  if (sameLabel) return { ...info, status: 'duplicate', orderId: sameLabel.id, stt: sameLabel.stt, message: `Trùng nội dung nhãn (SHA-256) — đơn STT ${sameLabel.stt}. Không tạo đơn mới.` };
  const existing = L.orderId ? db.prepare('SELECT * FROM orders WHERE marketplace_order_id = ? AND deleted_at IS NULL ORDER BY id LIMIT 1').get(L.orderId) : null;
  if (existing) {
    const knownTracking = !L.tracking || existing.tracking === L.tracking || db.prepare('SELECT 1 FROM label_versions WHERE order_id = ? AND tracking = ?').get(existing.id, L.tracking);
    if (knownTracking) return { ...info, status: 'duplicate', orderId: existing.id, stt: existing.stt, message: `Trùng mã đơn Poshmark + tracking — đơn STT ${existing.stt}. Không tạo đơn mới.` };
    return { ...info, ...(await addVersion(ctx, { existing, lab, L, inboundId, receivedAt, tz })) }; // nhãn cập nhật thật sự (tracking mới)
  }
  if (L.tracking) {
    const t = db.prepare('SELECT id, stt FROM orders WHERE tracking = ? AND deleted_at IS NULL LIMIT 1').get(L.tracking);
    if (t) return { ...info, status: 'duplicate', orderId: t.id, stt: t.stt, message: `Trùng mã tracking ${L.tracking} với đơn STT ${t.stt}. Không tạo đơn mới.` };
  }

  // Tạo đơn mới
  const date = dateOverride || ex.forwardedDate || dateInTz(receivedAt, tz);
  const uid = newUid();
  const md = maDon(account.acc_name, L.buyerId, date);
  const stem = md || `${account.acc_name}_${uid}`;
  // Team được xác định TRƯỚC khi upload (Account → Team tại thời điểm nhận đơn); Account chưa có Team → thư mục chung cũ, không vào thư mục Team nào
  const team = account.team_id ? getTeam(db, account.team_id) : null;
  // Drive đúng của Team (connection riêng). Team dùng Drive khác nhưng chưa kiểm tra thư mục → KHÔNG upload (tránh nhầm Drive)
  const dctx = withTeamDrive(ctx, team);
  if (dctx.driveDisabled) return { ...info, status: 'needs_review', message: `Team ${team.name}: Upload Google Drive của Google Account này đang TẮT — chưa upload nhãn` };
  if (dctx !== ctx && !teamFoldersReady(db, team)) { // Team dùng Drive riêng mà chưa có thư mục → TỰ tạo thư mục trên Drive của CHÍNH Account đó (không bao giờ Drive NovaX)
    try { await ensureTeamFolders(dctx, team, { auto: true }); Object.assign(team, getTeam(db, team.id)); }
    catch (e) { return { ...info, status: 'needs_review', message: `Team ${team.name}: chưa tạo được thư mục Drive — ${e.message}` }; }
  }
  const drive = dctx.drive;
  const folder = await folderFor(dctx, { kind: 'label', isoDate: date, team, accName: account.acc_name });
  const sameMd = md ? db.prepare("SELECT 1 FROM orders o WHERE o.deleted_at IS NULL AND o.acc_name = ? AND o.date = ? AND REPLACE(o.buyer_id, '_', '') = ?").get(account.acc_name, date, L.buyerId.replace(/_/g, '')) : null;
  let filename = `${stem}_V1.pdf`;
  if (sameMd || await drive.exists(folder, filename)) filename = `${stem}_${uid}_V1.pdf`;
  const up = await drive.upload(folder, filename, 'application/pdf', lab.pdf);
  const localPath = storePdf(mode, lab.contentHash, lab.pdf, '.label');
  const r = tx(db, () => {
    const stt = db.prepare('SELECT COALESCE(MAX(stt), 0) + 1 AS n FROM orders').get().n;
    const ins = db.prepare(`INSERT INTO orders(uid, stt, date, team, seller, acc_name, buyer_id, earning, qty, status, label_url, tracking, account_id, marketplace_order_id, source, sale_date, item_hints, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,1,?,?,?,?,?,?,?,?,?,?)`).run(uid, stt, date, account.team, account.seller, account.acc_name, L.buyerId || '', L.earning ?? null,
      DEFAULT_STATUS, up.link, L.tracking || '', account.id, L.orderId || null, source, L.saleDate || null, L.items ? JSON.stringify(L.items) : null, now(), now());
    const id = Number(ins.lastInsertRowid);
    stampOrder(db, id, account); // snapshot Team/Seller — đổi mapping sau này không đổi đơn này
    snapshotConnections(db, id, { account, team, inboundId, folder });
    db.prepare('INSERT INTO label_versions(order_id, version, drive_file_id, drive_link, filename, pdf_hash, local_path, tracking, active, inbound_id, created_at) VALUES (?,1,?,?,?,?,?,?,1,?,?)')
      .run(id, up.id, up.link, filename, lab.contentHash, localPath, L.tracking || null, inboundId, now());
    // Mockup MT: chỉ đơn MỚI từ email — tải ảnh sản phẩm chạy nền, không chặn xử lý nhãn
    const msgId = inboundId ? db.prepare('SELECT gmail_message_id g FROM inbound_labels WHERE id = ?').get(inboundId)?.g : null;
    if (msgId && (source === 'gmail' || source === 'demo')) enqueueMockup(db, id, msgId, 'auto');
    return { id, stt };
  });
  return { ...info, status: 'processed', orderId: r.id, stt: r.stt, message: `Đã tạo đơn STT ${r.stt}` };
}

async function addVersion(ctx, { existing, lab, L, inboundId, receivedAt, tz }) {
  const { db, mode } = ctx;
  const last = db.prepare('SELECT * FROM label_versions WHERE order_id = ? ORDER BY version DESC LIMIT 1').get(existing.id);
  const version = (last?.version || 0) + 1;
  const stem = last ? last.filename.replace(/_V\d+\.pdf$/i, '') : (maDon(existing.acc_name, existing.buyer_id, existing.date) || `${existing.acc_name}_${existing.uid}`);
  const team = existing.team_id ? getTeam(db, existing.team_id) : null; // nhãn cập nhật đi theo Team của đơn (snapshot), không theo mapping mới
  const dctx = existing.drive_connection_id ? withTeamDrive(ctx, { ...team, drive_connection_id: existing.drive_connection_id }) : withTeamDrive(ctx, team);
  const drive = dctx.drive;
  if (dctx.driveDisabled) throw Object.assign(new Error('Upload Google Drive của Google Account này đang TẮT'), { status: 400 });
  const folder = await folderFor(dctx, { kind: 'label', isoDate: existing.date || dateInTz(receivedAt, tz), team, accName: existing.acc_name });
  let filename = `${stem}_V${version}.pdf`;
  if (await drive.exists(folder, filename)) filename = `${stem}_${existing.uid}_V${version}.pdf`;
  const up = await drive.upload(folder, filename, 'application/pdf', lab.pdf);
  const localPath = storePdf(mode, lab.contentHash, lab.pdf, '.label');
  tx(db, () => {
    db.prepare('UPDATE label_versions SET active = 0 WHERE order_id = ?').run(existing.id);
    db.prepare('INSERT INTO label_versions(order_id, version, drive_file_id, drive_link, filename, pdf_hash, local_path, tracking, active, inbound_id, created_at) VALUES (?,?,?,?,?,?,?,?,1,?,?)')
      .run(existing.id, version, up.id, up.link, filename, lab.contentHash, localPath, L.tracking || null, inboundId, now());
    db.prepare("UPDATE orders SET label_url = ?, tracking = CASE WHEN ? <> '' THEN ? ELSE tracking END, updated_at = ? WHERE id = ?").run(up.link, L.tracking || '', L.tracking || '', now(), existing.id);
  });
  return { status: 'updated', orderId: existing.id, stt: existing.stt, version, message: version === 1 ? `Gắn nhãn cho đơn STT ${existing.stt}` : `Nhãn cập nhật → phiên bản V${version} cho đơn STT ${existing.stt} (giữ nguyên V${version - 1})` };
}

// Duyệt lại một mục trong Label Inbox (needs_review / error / partial) với tài khoản được chọn.
// Nhãn đã tạo đơn trước đó sẽ được nhận ra là trùng, không tạo lại.
export async function reprocessInbound(ctx, inboundId, accountId, buyerId, { auto = false } = {}) {
  const { db } = ctx;
  const row = db.prepare('SELECT * FROM inbound_labels WHERE id = ?').get(inboundId);
  if (!row) throw new Error('Không tìm thấy nhãn');
  if (!['needs_review', 'error', 'partial'].includes(row.status)) throw new Error('Nhãn này đã được xử lý');
  if (!row.local_path || !fs.existsSync(row.local_path)) throw new Error('Không còn file PDF gốc để xử lý lại');
  const pdf = fs.readFileSync(row.local_path);
  const ex = row.extracted ? JSON.parse(row.extracted) : {};
  db.prepare("UPDATE inbound_labels SET status = 'ignored', message = COALESCE(message,'') || ? WHERE id = ?").run(auto ? ' → đã tự thử lại' : ' → đã duyệt lại', inboundId);
  const body = [ex.forwardedDate ? '' : '', ex.earning ? `Your earnings: $${ex.earning}` : '', ex.tracking ? `Tracking Number ${ex.tracking}` : '', ex.orderId ? `Order ID: ${ex.orderId}` : ''].join('\n');
  return processInbound(ctx, {
    source: row.source, gmailMessageId: row.gmail_message_id ? row.gmail_message_id : undefined, attachmentId: row.attachment_id ?? undefined,
    receivedAt: new Date(row.received_at), headers: { from: row.from_addr, to: row.to_addr, subject: row.subject }, filename: row.filename,
    gmailConnectionId: row.gmail_connection_id || undefined, // giữ đúng Gmail nhận đơn khi duyệt lại
    pdf, accountId: accountId || row.account_id, buyerIdOverride: buyerId || undefined, body, emailOrders: ex.emailOrders || [],
    dateOverride: ex.forwardedDate || undefined, retries: auto ? (row.retries || 0) + 1 : 0,
  });
}
