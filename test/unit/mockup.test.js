// Test Mockup MT: email Poshmark (mô phỏng theo cấu trúc HTML thật) → ảnh sản phẩm → Drive giả lập → cột AB của bảng GIẢ LẬP.
// Không gọi mạng thật, không chạm Google Sheets/Drive thật.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.POD_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'podmk-'));
const { resetDemo } = await import('../../server/demo.js');
const { DemoDrive } = await import('../../server/drive.js');
const { o27Ctx } = await import('../../server/o27/routes.js');
const { inspectTemplate, saveTemplate, COLS } = await import('../../server/o27/template.js');
const M = await import('../../server/o27/model.js');
const E = await import('../../server/o27/engine.js');
const X = await import('../../server/mockup/extract.js');
const F = await import('../../server/mockup/fetch.js');
const S = await import('../../server/mockup/service.js');

const db = await resetDemo();
const CDN = 'https://di2ponv0v5otw.cloudfront.net/posts/2026/12/01';
const LOGO = '<img src="http://d2zlsagv0ouax1.cloudfront.net/assets/Poshmark_Logo_Burgundy.png" alt="Poshmark" width="131">';
const AVATAR = '<img src="https://di2ponv0v5otw.cloudfront.net/users/2026/01/01/u1/t_avatar.jpg" alt="buyer" width="40">';
const PIXEL = '<img src="http://tr.poshmark.com/callbacks/track/email.gif?data=x" width="1" height="1">';
const SOCIAL = '<a href="https://instagram.com/poshmark"><img src="https://d2zlsagv0ouax1.cloudfront.net/assets/ig.png" alt="Instagram"></a>';
const prodRow = (img, title, size, price = '25.00') => `<tr><td>${img}</td><td class="cb_copy"><p>${title}</p><p>Size: ${size}</p><p>$${price}</p></td></tr>`;
const pimg = (id, title, prefix = 'm_') => `<img src="${CDN}/${id}/${prefix}${id}.jpg" alt="${title}" width="103">`;
const block = ({ on, buyer, trk, products }) => `<table><tr><td>Order Number</td><td>${on}</td></tr><tr><td>Buyer</td><td>${AVATAR} @${buyer}</td></tr>
  <tr><td>Order Date</td><td>December 24, 2026</td></tr><tr><td>Tracking Number</td><td>${trk}</td></tr>${products}
  <tr><td>Your Earnings (minus fee and taxes)</td><td>$20.00</td></tr></table>`;
const emailHtml = blocks => `<html><head><style>.x{}</style></head><body>${LOGO}<p>Here are your pre-paid, pre-addressed shipping labels.</p>${blocks.join('')}<p>Shipping Instructions</p>${SOCIAL}${PIXEL}</body></html>`;
const b64 = s => Buffer.from(s).toString('base64url');

// JPEG/PNG tối thiểu hợp lệ cho kiểm tra định dạng + kích thước
const jpeg = (w, h, salt = 0) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, salt & 255, 0, 0xff, 0xc0, 0, 0x11, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
const png = (w, h) => { const b = Buffer.alloc(33); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };

// Mạng giả: CDN Poshmark trả các cỡ ảnh; có thể đặt lỗi theo URL
let netCalls = []; const netFail = new Map();
const fetchImpl = async (url, opts) => {
  netCalls.push(url);
  if (netFail.has(url)) { const f = netFail.get(url); if (f === 'network') throw new TypeError('fetch failed'); return new Response('x', { status: f }); }
  const m = url.match(/\/([sml]_)?([a-z0-9]+)\.jpg$/); if (!m) return new Response('no', { status: 404 });
  const size = { l_: [999, 1333], m_: [549, 733], s_: [285, 380] }[m[1]] || [631, 842];
  return new Response(jpeg(...size, m[2].length + m[2].charCodeAt(0)), { status: 200, headers: { 'content-type': 'image/jpeg' } });
};
const mails = new Map();
const mail = { async getMessage(id) { if (!mails.has(id)) throw Object.assign(new Error('Requested entity was not found.'), { status: 404 }); const m = mails.get(id); if (m instanceof Error) throw m; return m; }, async getAttachment(id, att) { return mails.get(id + ':' + att); } };
const ctx = (extra = {}) => o27Ctx({ mode: 'demo', db, drive: new DemoDrive(db), mail, fetchImpl, ...extra });
const htmlPayload = html => ({ payload: { mimeType: 'multipart/mixed', parts: [{ mimeType: 'text/html', body: { data: b64(html) } }, { mimeType: 'application/pdf', filename: 'pre-paid mailing labels.pdf', body: { attachmentId: 'pdf1' } }] } });

let seq = 0;
function mkMailOrder({ msgId, on, trk, buyer = 'buyer' + seq, hints = null, date = '2026-12-24' }) {
  seq++;
  const a = db.prepare("SELECT * FROM accounts WHERE id = 'ACC01'").get();
  const stt = db.prepare('SELECT COALESCE(MAX(stt),0)+1 n FROM orders').get().n;
  const id = Number(db.prepare(`INSERT INTO orders(uid, stt, date, team, seller, acc_name, buyer_id, earning, qty, status, label_url, tracking, account_id, marketplace_order_id, source, sale_date, item_hints, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,20,1,'Chưa đi',?,?,?,?,'gmail',?,?,?,?)`).run('MK' + seq, stt, date, a.team, a.seller, a.acc_name, buyer, `https://drive.google.com/file/d/LBL${seq}xxxxxxxxxxxxxxxxxxxx/view`, trk, a.id, on, date, hints ? JSON.stringify(hints) : null, new Date().toISOString(), new Date().toISOString()).lastInsertRowid);
  const inb = Number(db.prepare(`INSERT INTO inbound_labels(source, gmail_message_id, received_at, status, created_at) VALUES ('gmail', ?, ?, 'processed', ?)`).run(msgId, new Date().toISOString(), new Date().toISOString()).lastInsertRowid);
  db.prepare(`INSERT INTO label_versions(order_id, version, drive_file_id, drive_link, filename, pdf_hash, tracking, active, inbound_id, created_at) VALUES (?,1,'f','l','x.pdf',?,?,1,?,?)`).run(id, 'h' + seq, trk, inb, new Date().toISOString());
  return id;
}
const items = id => db.prepare('SELECT * FROM o27_items WHERE order_id = ? AND deleted_at IS NULL ORDER BY pos, id').all(id);
const mockups = id => db.prepare('SELECT * FROM mockups WHERE order_id = ? ORDER BY position').all(id);
const driveFiles = () => db.prepare("SELECT d.name, p.name parent, pp.name grand FROM drive_files d JOIN drive_files p ON p.id = d.parent_id JOIN drive_files pp ON pp.id = p.parent_id WHERE d.is_folder = 0 AND pp.name = 'MOCKUPS'").all();

test('Chuẩn bị: mẫu SAN PM giả lập + xác nhận nơi ghi', async () => {
  const c = ctx(); const t = await inspectTemplate(c.sheets, { gid: 0, title: 'SAN PM' }); t.source = 'demo-sheet'; saveTemplate('demo', t);
  M.saveO27Settings(db, 'demo', { confirmed_at: new Date().toISOString(), confirmed_dest: `${M.o27Settings(db, 'demo').spreadsheet_id}:0`, auto_sync: false, paused: null });
});

test('Trích xuất: chỉ ảnh đứng cạnh Tên/Size/Giá; loại logo, avatar, icon, pixel; không lấy ảnh đầu tiên', () => {
  const html = emailHtml([block({ on: 'aaaaaaaaaaaaaaaaaaaaaaa1', buyer: 'buyer_demo1', trk: '9400000000000000000044', products: prodRow(pimg('p1abc', 'Black Graphic Tee'), 'Black Graphic Tee', 'US XL') })]);
  const b = X.extractProductImages(html);
  assert.equal(b.length, 1); assert.equal(b[0].tracking, '9400000000000000000044'); assert.equal(b[0].items.length, 1);
  const it = b[0].items[0];
  assert.equal(it.title, 'Black Graphic Tee'); assert.equal(it.size, 'US XL');
  assert.equal(it.image.kind, 'remote'); assert.match(it.image.url, /m_p1abc\.jpg$/);
  assert.deepEqual(it.image.candidates.map(u => u.split('/').pop()), ['l_p1abc.jpg', 'p1abc.jpg', 'm_p1abc.jpg'], 'ưu tiên bản lớn nhất');
});

test('Bảo mật URL: chỉ HTTPS tới CDN Poshmark; chặn localhost/IP nội bộ/máy khác/chuyển hướng ra ngoài', async () => {
  for (const u of ['http://di2ponv0v5otw.cloudfront.net/posts/a/b.jpg', 'https://localhost/posts/a.jpg', 'https://127.0.0.1/posts/a.jpg', 'https://10.0.0.5/posts/a.jpg', 'https://169.254.169.254/posts/a.jpg',
    'https://evil.example.com/posts/a.jpg', 'https://di2ponv0v5otw.cloudfront.net.evil.com/posts/a.jpg', 'https://user:pw@di2ponv0v5otw.cloudfront.net/posts/a.jpg', 'https://di2ponv0v5otw.cloudfront.net:8443/posts/a.jpg', 'https://di2ponv0v5otw.cloudfront.net/assets/logo.png'])
    assert.equal(X.isTrustedImageUrl(u), false, u);
  assert.equal(X.isTrustedImageUrl(`${CDN}/x/m_x.jpg`), true);
  const redir = async () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' } });
  await assert.rejects(F.fetchImage(`${CDN}/x/m_x.jpg`, { fetchImpl: redir }), /không thuộc nguồn Poshmark tin cậy/);
  const html = async () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } });
  await assert.rejects(F.fetchImage(`${CDN}/x/m_x.jpg`, { fetchImpl: html }), /Không phải ảnh/);
  const fakeImg = async () => new Response('GIF89a........', { status: 200, headers: { 'content-type': 'image/jpeg' } });
  await assert.rejects(F.fetchImage(`${CDN}/x/m_x.jpg`, { fetchImpl: fakeImg }), /không phải ảnh JPG\/PNG\/WEBP/);
  const big = async () => new Response(Buffer.alloc(10), { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': String(F.MAX_IMAGE_BYTES + 1) } });
  await assert.rejects(F.fetchImage(`${CDN}/x/m_x.jpg`, { fetchImpl: big }), /quá lớn/);
  const ext = X.extractProductImages(emailHtml([block({ on: 'aaaaaaaaaaaaaaaaaaaaaaa2', buyer: 'b', trk: '9434650110837081459600', products: prodRow('<img src="https://192.168.1.10/posts/x/m_x.jpg" alt="Tee">', 'Tee', 'US M') })]));
  assert.equal(ext[0].items[0].image, null); assert.match(ext[0].items[0].warning, /không thuộc CDN Poshmark/);
});

test('Một sản phẩm: tải bản lớn nhất → Drive POD MANAGEMENT/MOCKUPS/<ngày như nhãn>/{Tracking}_MT.jpg (không đổi chất lượng)', async () => {
  const trk = '9400000000000000000044';
  mails.set('m1', htmlPayload(emailHtml([block({ on: 'b'.repeat(24), buyer: 'buyer_demo1', trk, products: prodRow(pimg('p1abc', 'Black Graphic Tee'), 'Black Graphic Tee', 'US XL') })])));
  const id = mkMailOrder({ msgId: 'm1', on: 'b'.repeat(24), trk, hints: [{ title: 'Black Graphic Tee', size: 'US XL' }] });
  S.enqueueMockup(db, id, 'm1');
  netCalls = [];
  assert.equal(await S.processMockupJob(ctx(), id), 'done');
  const [m] = mockups(id);
  assert.equal(m.mockup_front_upload_status, 'uploaded'); assert.equal(m.width, 999); assert.equal(m.height, 1333);
  assert.equal(m.mockup_front_filename, `${trk}_MT.jpg`); assert.equal(m.mime, 'image/jpeg');
  assert.equal(m.item_id, items(id)[0].id);
  const f = driveFiles().find(x => x.name === `${trk}_MT.jpg`);
  assert.equal(f.parent, '24-12-2026', 'cùng cấu trúc thư mục ngày với LABELS'); assert.equal(f.grand, 'MOCKUPS');
  assert.ok(netCalls.every(u => u.startsWith('https://di2ponv0v5otw.cloudfront.net/posts/')), 'chỉ gọi CDN Poshmark');
  assert.ok(!netCalls.some(u => /Logo|track|avatar|ig\.png/.test(u)), 'không tải logo/pixel/avatar/icon');
  // Thư mục MOCKUPS cùng cấp LABELS trong POD MANAGEMENT duy nhất
  const roots = db.prepare("SELECT COUNT(*) n FROM drive_files WHERE name = 'POD MANAGEMENT' AND is_folder = 1 AND parent_id IS NULL").get().n; assert.equal(roots, 1);
  const mk = db.prepare("SELECT p.name FROM drive_files f JOIN drive_files p ON p.id = f.parent_id WHERE f.name = 'MOCKUPS' AND f.is_folder = 1").all(); assert.deepEqual(mk.map(x => x.name), ['POD MANAGEMENT']);
  // Row hiển thị: Mockup MT = link Drive (không phải link ảnh tạm trong email) + thumbnail
  const row = M.listRows(db, 'demo', ctx().tpl, { orderIds: [id] })[0];
  assert.equal(row.mockup_mt, m.mockup_front_drive_url); assert.ok(!/cloudfront/.test(row.mockup_mt)); assert.ok(row.mockup.thumb);
});

test('Nhiều sản phẩm: mỗi dòng đúng ảnh của mình; tên _MT_01/_MT_02; không gán ảnh đầu tiên cho tất cả', async () => {
  const trk = '9434650110837081459701';
  const products = prodRow(pimg('blk001', 'Black T-Shirt'), 'Black T-Shirt', 'US L') + prodRow(pimg('wht002', 'White Hoodie'), 'White Hoodie', 'US XL', '35.00');
  mails.set('m2', htmlPayload(emailHtml([block({ on: 'c'.repeat(24), buyer: 'multi', trk, products })])));
  const id = mkMailOrder({ msgId: 'm2', on: 'c'.repeat(24), trk, hints: [{ title: 'Black T-Shirt', size: 'US L' }, { title: 'White Hoodie', size: 'US XL' }] });
  S.enqueueMockup(db, id, 'm2');
  assert.equal(await S.processMockupJob(ctx(), id), 'done');
  const its = items(id); const ms = mockups(id);
  assert.equal(ms.length, 2);
  const byItem = Object.fromEntries(ms.map(m => [m.item_id, m]));
  assert.match(byItem[its[0].id].source_url, /blk001/); assert.equal(byItem[its[0].id].mockup_front_filename, `${trk}_MT_01.jpg`);
  assert.match(byItem[its[1].id].source_url, /wht002/); assert.equal(byItem[its[1].id].mockup_front_filename, `${trk}_MT_02.jpg`);
  assert.notEqual(byItem[its[0].id].mockup_front_drive_file_id, byItem[its[1].id].mockup_front_drive_file_id);
});

test('Email nhiều đơn/nhiều nhãn: ghép đúng Order Number ↔ Tracking ↔ Sản phẩm ↔ Ảnh', async () => {
  const A = { on: 'd'.repeat(24), trk: '9434650110837081459801' }, B = { on: 'e'.repeat(24), trk: '9434650110837081459802' };
  mails.set('m3', htmlPayload(emailHtml([block({ ...A, buyer: 'ba', products: prodRow(pimg('aaa111', 'Tee A'), 'Tee A', 'US S') }), block({ ...B, buyer: 'bb', products: prodRow(pimg('bbb222', 'Tee B'), 'Tee B', 'US M') })])));
  const ia = mkMailOrder({ msgId: 'm3', ...A, hints: [{ title: 'Tee A', size: 'US S' }] });
  const ib = mkMailOrder({ msgId: 'm3', ...B, hints: [{ title: 'Tee B', size: 'US M' }] });
  for (const id of [ia, ib]) { S.enqueueMockup(db, id, 'm3'); assert.equal(await S.processMockupJob(ctx(), id), 'done'); }
  assert.match(mockups(ia)[0].source_url, /aaa111/); assert.match(mockups(ib)[0].source_url, /bbb222/);
});

test('Email chuyển tiếp từ iCloud (multipart lồng nhau) + ảnh nhúng CID', async () => {
  const trk = '9434650110837081459901';
  const html = `<div>Begin forwarded message:</div><blockquote type="cite"><div><b>From:</b> Poshmark &lt;orders@poshmark.com&gt;</div>${emailHtml([block({ on: 'f'.repeat(24), buyer: 'icloud', trk,
    products: prodRow('<img src="cid:5F2A-PROD@icloud.com" alt="Vintage Hoodie">', 'Vintage Hoodie', 'US 2XL') })])}</blockquote>`;
  mails.set('m4', { payload: { mimeType: 'multipart/mixed', parts: [
    { mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/plain', body: { data: b64('Begin forwarded message') } },
      { mimeType: 'multipart/related', parts: [{ mimeType: 'text/html', body: { data: b64(html) } },
        { mimeType: 'image/png', filename: 'image001.png', headers: [{ name: 'Content-ID', value: '<5F2A-PROD@icloud.com>' }], body: { attachmentId: 'att-img' } },
        { mimeType: 'image/png', filename: 'logo.png', headers: [{ name: 'Content-ID', value: '<logo@icloud.com>' }], body: { data: png(10, 10).toString('base64url') } }] }] },
    { mimeType: 'application/pdf', filename: 'label.pdf', body: { attachmentId: 'pdf' } }] } });
  mails.set('m4:att-img', png(800, 1000));
  const id = mkMailOrder({ msgId: 'm4', on: 'f'.repeat(24), trk, hints: [{ title: 'Vintage Hoodie', size: 'US 2XL' }] });
  S.enqueueMockup(db, id, 'm4'); netCalls = [];
  assert.equal(await S.processMockupJob(ctx(), id), 'done');
  const [m] = mockups(id);
  assert.equal(m.source_kind, 'cid'); assert.equal(m.mime, 'image/png'); assert.equal(m.width, 800); assert.equal(m.mockup_front_filename, `${trk}_MT.png`, 'giữ đúng định dạng thật');
  assert.equal(netCalls.length, 0, 'ảnh nhúng: không cần tải mạng');
});

test('Email không có ảnh / alt không khớp → để trống Mockup MT, ghi cảnh báo, không gán ảnh khác', async () => {
  const t1 = '9434650110837081460001', t2 = '9434650110837081460002';
  mails.set('m5', htmlPayload(emailHtml([block({ on: 'g'.repeat(24), buyer: 'noimg', trk: t1, products: prodRow('', 'Plain Tee', 'US M') })])));
  mails.set('m6', htmlPayload(emailHtml([block({ on: 'h'.repeat(24), buyer: 'alt', trk: t2, products: prodRow(pimg('zzz999', 'Completely Different Product'), 'Red Hoodie', 'US L') })])));
  const i1 = mkMailOrder({ msgId: 'm5', on: 'g'.repeat(24), trk: t1, hints: [{ title: 'Plain Tee', size: 'US M' }] });
  const i2 = mkMailOrder({ msgId: 'm6', on: 'h'.repeat(24), trk: t2, hints: [{ title: 'Red Hoodie', size: 'US L' }] });
  for (const [id, msg] of [[i1, 'm5'], [i2, 'm6']]) { S.enqueueMockup(db, id, msg); assert.equal(await S.processMockupJob(ctx(), id), 'review'); }
  assert.equal(mockups(i1)[0].mockup_front_upload_status, 'review'); assert.match(mockups(i2)[0].mockup_front_error, /alt.*không khớp/);
  for (const id of [i1, i2]) { const r = M.listRows(db, 'demo', ctx().tpl, { orderIds: [id] })[0]; assert.equal(r.mockup_mt, ''); }
});

test('URL ảnh hết hạn (404) → Failed kèm lý do; lỗi mạng tạm thời → Pending, tự thử lại rồi thành công', async () => {
  const t1 = '9434650110837081460101', t2 = '9434650110837081460102';
  mails.set('m7', htmlPayload(emailHtml([block({ on: 'i'.repeat(24), buyer: 'exp', trk: t1, products: prodRow(pimg('exp404', 'Old Tee'), 'Old Tee', 'US M') })])));
  for (const p of ['l_', '', 'm_']) netFail.set(`${CDN}/exp404/${p}exp404.jpg`, 404);
  const i1 = mkMailOrder({ msgId: 'm7', on: 'i'.repeat(24), trk: t1, hints: [{ title: 'Old Tee', size: 'US M' }] });
  S.enqueueMockup(db, i1, 'm7');
  assert.equal(await S.processMockupJob(ctx(), i1), 'failed');
  assert.match(mockups(i1)[0].mockup_front_error, /hết hạn/);

  mails.set('m8', htmlPayload(emailHtml([block({ on: 'j'.repeat(24), buyer: 'net', trk: t2, products: prodRow(pimg('net500', 'Net Tee'), 'Net Tee', 'US M') })])));
  for (const p of ['l_', '', 'm_']) netFail.set(`${CDN}/net500/${p}net500.jpg`, 'network');
  const i2 = mkMailOrder({ msgId: 'm8', on: 'j'.repeat(24), trk: t2, hints: [{ title: 'Net Tee', size: 'US M' }] });
  S.enqueueMockup(db, i2, 'm8');
  assert.equal(await S.processMockupJob(ctx(), i2), 'pending');
  const j = db.prepare('SELECT * FROM mockup_jobs WHERE order_id = ?').get(i2); assert.equal(j.retries, 1); assert.ok(j.next_attempt_at > new Date().toISOString());
  for (const p of ['l_', '', 'm_']) netFail.delete(`${CDN}/net500/${p}net500.jpg`);
  db.prepare("UPDATE mockup_jobs SET next_attempt_at = '2000-01-01' WHERE order_id = ?").run(i2);
  const r = await S.mockupTick(ctx());
  assert.ok(r.some(x => x.orderId === i2 && x.status === 'done'), JSON.stringify(r));
});

test('Upload Google Drive lỗi → không mất đơn, không tạo dòng; lỗi tạm thời tự thử lại', async () => {
  const trk = '9434650110837081460201';
  mails.set('m9', htmlPayload(emailHtml([block({ on: 'k'.repeat(24), buyer: 'drv', trk, products: prodRow(pimg('drv001', 'Drive Tee'), 'Drive Tee', 'US M') })])));
  const id = mkMailOrder({ msgId: 'm9', on: 'k'.repeat(24), trk, hints: [{ title: 'Drive Tee', size: 'US M' }] });
  const nOrders = db.prepare('SELECT COUNT(*) n FROM orders').get().n;
  const badDrive = new DemoDrive(db); badDrive.upload = async () => { throw Object.assign(new Error('Google API 503: backend error'), { status: 503 }); };
  S.enqueueMockup(db, id, 'm9');
  assert.equal(await S.processMockupJob(ctx({ drive: badDrive }), id), 'pending');
  assert.match(mockups(id)[0].mockup_front_error, /Upload Google Drive lỗi/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n, nOrders);
  assert.equal(db.prepare('SELECT deleted_at FROM orders WHERE id = ?').get(id).deleted_at, null);
  assert.equal(await S.processMockupJob(ctx(), id), 'done');
});

test('Không upload trùng: chạy lại job, restart, "Bổ sung" lại, nhận lại cùng email', async () => {
  const id = db.prepare("SELECT order_id FROM mockups WHERE mockup_front_filename = '9400000000000000000044_MT.jpg'").get().order_id;
  const before = driveFiles().length;
  db.prepare("UPDATE mockup_jobs SET status = 'pending' WHERE order_id = ?").run(id);
  assert.equal(await S.processMockupJob(ctx(), id), 'done');
  const r = S.queueBackfill(db, [id]); assert.equal(r.queued, 0); assert.match(r.skipped[0].reason, /Đã có Mockup MT/);
  S.enqueueMockup(db, id, 'm1'); // nhận lại cùng email → INSERT OR IGNORE
  // Mất DB sau khi đã upload (giả lập crash): file cùng tên + cùng nội dung trên Drive → dùng lại
  db.prepare('DELETE FROM mockups WHERE order_id = ?').run(id); db.prepare("UPDATE mockup_jobs SET status = 'pending' WHERE order_id = ?").run(id);
  assert.equal(await S.processMockupJob(ctx(), id), 'done');
  assert.equal(driveFiles().length, before, 'không có file Drive mới');
});

test('Đồng bộ đơn mới: cột AB = HYPERLINK "Mockup" (xanh #1A73E8, đậm, giữa); Y giữ "PDF"; Z/AA/AC/AD/AE không đổi', async () => {
  const id = db.prepare("SELECT order_id FROM mockups WHERE mockup_front_filename = '9400000000000000000044_MT.jpg'").get().order_id;
  const c = ctx(); const r = await E.syncOrders(c, [id]);
  assert.equal(r[0].status, 'synced', r[0].message);
  const sh = ctx().sheets.s.sheets[0]; const row = r[0].rows[0]; const at = L => sh.cells[`${row - 1},${COLS.find(x => x.letter === L).index}`];
  const url = mockups(id)[0].mockup_front_drive_url;
  assert.equal(at('AB').uev.formulaValue, `=HYPERLINK("${url}","Mockup")`);
  assert.deepEqual(at('AB').fmt.textFormat.foregroundColorStyle.rgbColor, { red: 26 / 255, green: 115 / 255, blue: 232 / 255 });
  assert.equal(at('AB').fmt.textFormat.bold, true); assert.equal(at('AB').fmt.horizontalAlignment, 'CENTER');
  assert.match(at('Y').uev.formulaValue, /,"PDF"\)$/);
  for (const L of ['Z', 'AA', 'AC', 'AD', 'AE']) assert.equal(at(L)?.uev, undefined, L);
  assert.ok(!JSON.stringify(sh.cells).includes('cloudfront'), 'không ghi link ảnh tạm trong email lên Sheets');
});

test('Dòng ĐÃ đồng bộ trước khi có ảnh: chỉ điền ô AB còn trống; ô người bán đã nhập → giữ nguyên', async () => {
  // Đơn 2 sản phẩm: đồng bộ trước (chưa có ảnh), sau đó mới có ảnh
  const trk = '9434650110837081460301';
  const products = prodRow(pimg('late01', 'Late Tee'), 'Late Tee', 'US S') + prodRow(pimg('late02', 'Late Hoodie'), 'Late Hoodie', 'US M');
  mails.set('m10', htmlPayload(emailHtml([block({ on: 'l'.repeat(24), buyer: 'late', trk, products })])));
  const id = mkMailOrder({ msgId: 'm10', on: 'l'.repeat(24), trk, hints: [{ title: 'Late Tee', size: 'US S' }, { title: 'Late Hoodie', size: 'US M' }] });
  const s = await E.syncOrders(ctx(), [id]); assert.equal(s[0].status, 'synced', s[0].message);
  const [r1, r2] = s[0].rows;
  // Người bán đã nhập Mockup MT cho dòng 2 trực tiếp trên Sheets
  const c0 = ctx(); const sh0 = c0.sheets.s.sheets[0]; const ab = COLS.find(x => x.letter === 'AB').index;
  sh0.cells[`${r2 - 1},${ab}`] = { uev: { stringValue: 'https://drive.google.com/seller-own' } }; c0.sheets.save();
  const before = JSON.stringify(Object.fromEntries(Object.entries(sh0.cells).filter(([k]) => Number(k.split(',')[1]) !== ab)));
  const r = S.queueBackfill(db, [id]); assert.equal(r.queued, 1);
  assert.equal(await S.processMockupJob(ctx(), id), 'done');
  const out = await E.fillMockupCells(ctx(), [id]);
  assert.deepEqual(out.map(x => x.status).sort(), ['seller_filled', 'written']);
  const sh = ctx().sheets.s.sheets[0];
  assert.match(sh.cells[`${r1 - 1},${ab}`].uev.formulaValue, /,"Mockup"\)$/);
  assert.equal(sh.cells[`${r2 - 1},${ab}`].uev.stringValue, 'https://drive.google.com/seller-own', 'không ghi đè Mockup MT người bán nhập');
  const after = JSON.stringify(Object.fromEntries(Object.entries(sh.cells).filter(([k]) => Number(k.split(',')[1]) !== ab)));
  assert.equal(after, before, 'chỉ cột AB thay đổi; không tạo dòng mới');
  assert.equal((await E.fillMockupCells(ctx(), [id])).length, 0, 'chạy lại không ghi lần hai');
});

test('Pipeline: đơn mới từ email tạo hàng chờ Mockup (không chặn nhãn); đơn cũ không tự bổ sung', async () => {
  const { simulateNew } = await import('../../server/demo.js');
  const oldOrders = db.prepare("SELECT COUNT(*) n FROM orders o WHERE NOT EXISTS (SELECT 1 FROM mockup_jobs j WHERE j.order_id = o.id)").get().n;
  const c = o27Ctx({ mode: 'demo', db, drive: new DemoDrive(db) }); // email mô phỏng Demo (ảnh nhúng CID)
  const r = await simulateNew(c);
  const id = r.results?.[0]?.orderId ?? r.orderId;
  assert.ok(id, JSON.stringify(r).slice(0, 300));
  const job = db.prepare('SELECT * FROM mockup_jobs WHERE order_id = ?').get(id); assert.equal(job.status, 'pending');
  assert.equal(await S.processMockupJob(c, id), 'done');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM orders o WHERE NOT EXISTS (SELECT 1 FROM mockup_jobs j WHERE j.order_id = o.id)").get().n, oldOrders, 'đơn cũ không bị đưa vào hàng chờ');
  // Nhãn của đơn vẫn nguyên
  assert.ok(db.prepare('SELECT label_url FROM orders WHERE id = ?').get(id).label_url);
});

test('Trang Orders: cột Mockup MT = link Drive ảnh sản phẩm đầu tiên; không ghi đè ô đã nhập', async () => {
  const multi = db.prepare("SELECT order_id FROM mockups WHERE mockup_front_filename LIKE '%_MT_01.jpg' LIMIT 1").get().order_id;
  const first = db.prepare("SELECT mockup_front_drive_url u FROM mockups WHERE order_id = ? AND position = 1").get(multi).u;
  db.prepare("UPDATE orders SET mockup_mt = '' WHERE id = ?").run(multi);
  assert.equal(S.syncOrderMockup(db, multi), 1);
  assert.equal(db.prepare('SELECT mockup_mt FROM orders WHERE id = ?').get(multi).mockup_mt, first);
  db.prepare("UPDATE orders SET mockup_mt = 'https://drive.google.com/file/d/manual123/view' WHERE id = ?").run(multi);
  assert.equal(S.syncOrderMockup(db, multi), 0);
  assert.match(db.prepare('SELECT mockup_mt FROM orders WHERE id = ?').get(multi).mockup_mt, /manual123/);
  // Order 2027 không bị ảnh hưởng bởi ô của trang Orders
  const r = M.listRows(db, 'demo', ctx().tpl, { orderIds: [multi] }); assert.ok(r.every(x => x.mockup_mt && !/manual123/.test(x.mockup_mt)));
});
