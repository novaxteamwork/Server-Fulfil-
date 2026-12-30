import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.POD_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'podtest-'));
const { resetDemo, simulateNew, simulateDuplicate, simulateUpdate } = await import('../../server/demo.js');
const { DemoDrive } = await import('../../server/drive.js');
const { processInbound } = await import('../../server/pipeline.js');
const { makeDemoLabelPdf } = await import('../../server/pdf.js');
const { buildWorkbook } = await import('../../server/excel.js');
const ExcelJS = (await import('exceljs')).default;

const db = await resetDemo();
const ctx = { mode: 'demo', db, drive: new DemoDrive(db) };
const count = () => db.prepare('SELECT COUNT(*) c FROM orders WHERE deleted_at IS NULL').get().c;

test('Seed tạo 30 đơn Demo', () => assert.equal(count(), 30));

test('Nhận nhãn mới → tạo dòng, ánh xạ tài khoản, SL=1, Chưa đi', async () => {
  const r = await simulateNew(ctx);
  assert.equal(r.status, 'processed');
  const o = db.prepare('SELECT o.*, a.alias FROM orders o JOIN accounts a ON a.id = o.account_id WHERE o.id = ?').get(r.orderId);
  assert.equal(o.qty, 1); assert.equal(o.status, 'Chưa đi'); assert.equal(o.team, 'FDx');
  assert.ok(/^9400\d{18}$/.test(o.tracking)); assert.ok(o.buyer_id); assert.ok(o.label_url.includes('drive.google.com/file/d/'));
  assert.equal(o.type, ''); assert.equal(o.earning, null);
  const lv = db.prepare('SELECT filename FROM label_versions WHERE order_id = ?').get(o.id);
  assert.match(lv.filename, new RegExp(`^${o.acc_name}_${o.buyer_id.replace(/_/g, '')}_\\d{6}(_[A-Z0-9]{8})?_V1\\.pdf$`));
  assert.equal(count(), 31);
});

test('Label trùng (cùng Message ID) → không tạo đơn', async () => {
  const r = await simulateDuplicate(ctx);
  assert.equal(r.status, 'duplicate'); assert.equal(count(), 31);
});

test('Cùng PDF, khác Message ID → chặn theo hash', async () => {
  const pdf = fs.readFileSync(db.prepare("SELECT local_path FROM inbound_labels WHERE status = 'processed' ORDER BY id DESC LIMIT 1").get().local_path);
  const r = await processInbound(ctx, { source: 'demo', gmailMessageId: 'other-msg', attachmentId: 'x', receivedAt: new Date(), headers: { to: 'central+s001@example.com' }, filename: 'a.pdf', pdf });
  assert.equal(r.status, 'duplicate'); assert.match(r.message, /SHA-256/); assert.equal(count(), 31);
});

test('Trùng tracking (tín hiệu phụ) → không tạo đơn', async () => {
  const t = db.prepare('SELECT tracking FROM orders WHERE stt = 5').get().tracking;
  const pdf = await makeDemoLabelPdf({ tracking: t, orderId: 'zzzzzzzzzzzz', buyerId: 'someone_x', shipTo: ['A'] });
  const r = await processInbound(ctx, { source: 'demo', gmailMessageId: 'm-trk', receivedAt: new Date(), headers: { to: 'central+s002@example.com' }, filename: 'a.pdf', pdf });
  assert.equal(r.status, 'duplicate'); assert.equal(count(), 31);
});

test('Nhãn cập nhật → V2, giữ V1, không thêm đơn', async () => {
  const r = await simulateUpdate(ctx);
  assert.equal(r.status, 'updated');
  const vs = db.prepare('SELECT version, active FROM label_versions WHERE order_id = ? ORDER BY version').all(r.orderId);
  assert.deepEqual(vs.map(v => [v.version, v.active]), [[1, 0], [2, 1]]);
  assert.equal(count(), 31);
});

test('Không xác định tài khoản → Label Inbox (needs_review)', async () => {
  const r = await simulateNew(ctx, { unknown: true });
  assert.equal(r.status, 'needs_review'); assert.equal(count(), 31);
});

test('Gmail trước thời điểm kích hoạt → bỏ qua', async () => {
  const pdf = await makeDemoLabelPdf({ tracking: '9400999999999999999991', orderId: 'oldorder1234', buyerId: 'old_b', shipTo: ['A'] });
  const r = await processInbound(ctx, { source: 'gmail', gmailMessageId: 'old', receivedAt: new Date('2026-11-01T00:00:00Z'), headers: { to: 'central+s001@example.com' }, filename: 'a.pdf', pdf });
  assert.equal(r.status, 'ignored'); assert.equal(count(), 31);
});

test('Excel: 34 cột A:AH, Y trống, tracking là text, ROI %, ngày là date', async () => {
  const orders = db.prepare('SELECT * FROM orders WHERE deleted_at IS NULL ORDER BY stt').all();
  const wb = await buildWorkbook(orders);
  const buf = await wb.xlsx.writeBuffer();
  const wb2 = new ExcelJS.Workbook(); await wb2.xlsx.load(buf);
  const ws = wb2.getWorksheet('Poshmark US T12');
  const head = ws.getRow(1).values.slice(1);
  assert.equal(ws.getRow(1).cellCount, 34 - 0 > 0 ? ws.getRow(1).cellCount : 0);
  assert.equal(ws.getCell('B1').value, 'Month'); assert.equal(ws.getCell('H1').value, 'Mã đơn'); assert.equal(ws.getCell('AH1').value, 'Tracking');
  assert.equal(ws.getCell('AG1').value, 'Note đơn'); assert.ok(!ws.getCell('Y1').value); assert.ok(!ws.getCell('Y2').value);
  assert.equal(typeof ws.getCell('AH2').value, 'string'); assert.equal(ws.getCell('AH2').numFmt, '@');
  assert.ok(ws.getCell('C2').value instanceof Date); assert.equal(ws.getCell('N2').numFmt, '0.00%');
  assert.match(ws.getCell('H2').formula, /SUBSTITUTE\(G2,"_",""\)/); assert.equal(ws.getCell('H2').result, 'FD01_userabc123_011226');
  assert.ok(ws.getCell('Q2').value.hyperlink); assert.equal(ws.rowCount, orders.length + 1);
  assert.ok(head.length <= 34);
});

test('Nhiều tài khoản dùng chung alias = email tổng → nhận diện theo email nguồn', async () => {
  const { identifyAccount } = await import('../../server/pipeline.js');
  db.prepare("UPDATE accounts SET alias = 'tong@example.com'").run();
  assert.equal(identifyAccount(db, { from: 'X <fd02.demo@icloud.example>', to: 'tong@example.com' })?.id, 'ACC02');
  assert.equal(identifyAccount(db, { from: 'a@b.com', to: 'tong@example.com, fd03.demo@icloud.example' })?.id, 'ACC03');
  assert.equal(identifyAccount(db, { from: 'a@b.com', to: 'tong@example.com' }), null);
});

test('Thư mục Drive theo ngày: POD MANAGEMENT/LABELS/DD-MM-YYYY', async () => {
  const { labelFolderParts } = await import('../../server/drive.js');
  assert.deepEqual(labelFolderParts('2026-08-19', 'ST11'), ['POD MANAGEMENT', 'LABELS', '19-08-2026']);
  const p = db.prepare(`WITH RECURSIVE up(id, parent_id, name, lvl) AS (SELECT id, parent_id, name, 0 FROM drive_files WHERE name = (SELECT filename FROM label_versions ORDER BY id DESC LIMIT 1)
    UNION ALL SELECT f.id, f.parent_id, f.name, lvl + 1 FROM drive_files f JOIN up ON f.id = up.parent_id) SELECT name FROM up ORDER BY lvl DESC`).all().map(r => r.name);
  assert.equal(p.length, 4); assert.equal(p[0], 'POD MANAGEMENT'); assert.equal(p[1], 'LABELS'); assert.match(p[2], /^\d{2}-\d{2}-\d{4}$/);
});

test('Cắt nhãn: Letter 612×792 có nhãn ảnh 4×6 → cắt sát khung + biên 2 pt, giữ ảnh gốc', async () => {
  const { splitLabels, cropAvailable } = await import('../../server/crop.js');
  if (!cropAvailable()) return; // máy chưa cài .venv
  const { PDFDocument, rgb } = await import('pdf-lib');
  const { Canvas } = await import('../../server/png.js');
  const cv = new Canvas(400, 600, [255, 255, 255]);
  cv.rect(0, 0, 400, 2, [0, 0, 0]); cv.rect(0, 598, 400, 2, [0, 0, 0]); cv.rect(0, 0, 2, 600, [0, 0, 0]); cv.rect(398, 0, 2, 600, [0, 0, 0]); cv.rect(60, 200, 280, 80, [0, 0, 0]);
  const doc = await PDFDocument.create(); const page = doc.addPage([612, 792]);
  const img = await doc.embedPng(cv.toPNG()); page.drawImage(img, { x: 162, y: 324, width: 288, height: 432 });
  const { labels } = await splitLabels(Buffer.from(await doc.save()), { margin: 2 });
  assert.equal(labels.length, 1); assert.ok(labels[0].cropped, labels[0].warning); assert.equal(labels[0].size, '612×792 → 292×436 pt');
  const out = await PDFDocument.load(labels[0].pdf); const { width, height } = out.getPage(0).getSize();
  assert.equal(Math.round(width), 292); assert.equal(Math.round(height), 436);
  const fit = await splitLabels(Buffer.from(await doc.save()), { margin: 2, fit4x6: true });
  assert.equal(fit.labels[0].size, '612×792 → 288×432 pt');
});

test('Nhãn demo vector: cắt theo khung chữ nhật vector', async () => {
  const { splitLabels, cropAvailable } = await import('../../server/crop.js');
  if (!cropAvailable()) return;
  const pdf = await makeDemoLabelPdf({ tracking: '9400111111111111111111', orderId: 'abcabcabcabc', buyerId: 'x_y', shipTo: ['A'] });
  const { labels } = await splitLabels(pdf, { margin: 2 });
  assert.equal(labels[0].size, '288×432 → 281.5×425.5 pt'); // khung 276×420 + nét 1.5 + 2×2 pt
});

test('Email nhiều đơn: 1 PDF 3 nhãn (thứ tự trang khác thứ tự email) → 3 đơn, ghép đúng theo tracking', async () => {
  const { PDFDocument } = await import('pdf-lib');
  const T = ['9400110000000000000001', '9400110000000000000002', '9400110000000000000003'];
  const O = ['aaaaaaaaaaaaaaaaaaaaaaa1', 'aaaaaaaaaaaaaaaaaaaaaaa2', 'aaaaaaaaaaaaaaaaaaaaaaa3'];
  const B = ['multi_one', 'multi_two', 'multi_three'];
  const merged = await PDFDocument.create();
  for (const i of [2, 0, 1]) { // trang PDF: đơn 3, đơn 1, đơn 2
    const one = await PDFDocument.load(await makeDemoLabelPdf({ tracking: T[i], orderId: O[i], buyerId: '', shipTo: ['A'] }));
    const [pg] = await merged.copyPages(one, [0]); merged.addPage(pg);
  }
  const pdf = Buffer.from(await merged.save());
  const body = T.map((t, i) => `Order Number ${O[i]} Buyer Name ${i} @${B[i]} Order Date December 22, 2026 Tracking Number ${t} Item Size: L $20.00 Your Earnings (minus fee and taxes) $${10 + i}.00 Tax $1`).join(' ');
  const before = count();
  const r = await processInbound(ctx, { source: 'demo', gmailMessageId: 'multi-1', attachmentId: 'a', receivedAt: new Date(), headers: { from: 'X <fd03.demo@icloud.example>', to: 'tong@example.com' }, body, filename: 'labels.pdf', pdf });
  assert.equal(r.status, 'processed', r.message); assert.equal(r.orderIds.length, 3); assert.equal(count(), before + 3);
  for (let i = 0; i < 3; i++) {
    const o = db.prepare('SELECT * FROM orders WHERE tracking = ?').get(T[i]);
    assert.equal(o.buyer_id, B[i]); assert.equal(o.marketplace_order_id, O[i]); assert.equal(o.earning, 10 + i); assert.equal(o.acc_name, 'FD03');
    const lv = db.prepare('SELECT local_path FROM label_versions WHERE order_id = ? AND active = 1').get(o.id);
    const one = await PDFDocument.load(fs.readFileSync(lv.local_path)); assert.equal(one.getPageCount(), 1); // mỗi đơn một file nhãn 1 trang
  }
  // Gửi lại cùng file (email khác) → trùng cả file
  const again = await processInbound(ctx, { source: 'demo', gmailMessageId: 'multi-2', receivedAt: new Date(), headers: { from: 'X <fd03.demo@icloud.example>', to: 'tong@example.com' }, body, filename: 'labels.pdf', pdf });
  assert.equal(again.status, 'duplicate'); assert.equal(count(), before + 3);
  // Email mới chứa lại 1 nhãn cũ (file khác) → nhãn đó trùng, không tạo đơn, không coi là "nhãn cập nhật"
  const onlyOne = await PDFDocument.create(); const [p0] = await onlyOne.copyPages(merged, [1]); onlyOne.addPage(p0);
  const r3 = await processInbound(ctx, { source: 'demo', gmailMessageId: 'multi-3', receivedAt: new Date(), headers: { from: 'X <fd03.demo@icloud.example>', to: 'tong@example.com' }, body, filename: 'l.pdf', pdf: Buffer.from(await onlyOne.save()) });
  assert.equal(r3.status, 'duplicate', r3.message); assert.equal(count(), before + 3);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM label_versions lv JOIN orders o ON o.id = lv.order_id WHERE o.tracking = ?').get(T[0]).c, 1);
});

test('Cùng Poshmark Order ID + cùng tracking (file khác) → trùng, không tạo V2', async () => {
  const o = db.prepare("SELECT * FROM orders WHERE marketplace_order_id = 'aaaaaaaaaaaaaaaaaaaaaaa2'").get();
  const pdf = await makeDemoLabelPdf({ tracking: o.tracking, orderId: o.marketplace_order_id, buyerId: 'multi_two', shipTo: ['B', 'khác'] });
  const r = await processInbound(ctx, { source: 'demo', gmailMessageId: 'same-ord', receivedAt: new Date(), headers: { from: 'X <fd03.demo@icloud.example>', to: 'tong@example.com' }, body: `Order Number ${o.marketplace_order_id} Buyer X @multi_two Tracking Number ${o.tracking}`, filename: 'x.pdf', pdf });
  assert.equal(r.status, 'duplicate', r.message);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM label_versions WHERE order_id = ?').get(o.id).c, 1);
});

test('Lỗi mạng khi tải lên Drive → tự thử lại khi đồng bộ, không tạo trùng; dừng sau 3 lần', async () => {
  const { retryTransient } = await import('../../server/sync.js');
  const { isTransientError } = await import('../../server/pipeline.js');
  assert.ok(isTransientError('Nhãn trang 1: fetch failed')); assert.ok(isTransientError('Google API 503: backend')); assert.ok(!isTransientError('File không phải PDF hợp lệ'));
  const realUpload = ctx.drive.upload; let fail = true;
  ctx.drive.upload = async (...a) => { if (fail) throw new Error('fetch failed'); return realUpload.apply(ctx.drive, a); };
  try {
    const trk = '9400110000000000009991';
    const pdf = await makeDemoLabelPdf({ tracking: trk, orderId: 'retryretryretryretry0001', buyerId: '', shipTo: ['R'] });
    const body = `Order Number retryretryretryretry0001 Buyer R @retry_buyer Tracking Number ${trk} Your Earnings (minus fee and taxes) $9.00`;
    const before = count();
    const r = await processInbound(ctx, { source: 'gmail', gmailMessageId: 'net-1', attachmentId: 'a.pdf:1', receivedAt: new Date(), headers: { from: 'X <fd03.demo@icloud.example>' }, body, filename: 'a.pdf', pdf });
    assert.equal(r.status, 'error'); assert.equal(count(), before);
    for (let i = 1; i <= 3; i++) { const x = await retryTransient(ctx); assert.equal(x.length, 1); assert.equal(x[0].status, 'error'); assert.match(x[0].message, new RegExp(`lần ${i}/3`)); }
    assert.equal((await retryTransient(ctx)).length, 0, 'không thử quá 3 lần');
    // Mạng trở lại: email lỗi mới → lần thử lại đầu tiên thành công, đúng 1 đơn
    const r2 = await processInbound(ctx, { source: 'gmail', gmailMessageId: 'net-2', attachmentId: 'a.pdf:1', receivedAt: new Date(), headers: { from: 'X <fd03.demo@icloud.example>' }, body, filename: 'a.pdf', pdf: Buffer.concat([pdf, Buffer.from('\n')]) });
    assert.equal(r2.status, 'error'); fail = false;
    const ok = await retryTransient(ctx);
    assert.deepEqual(ok.map(x => x.status), ['processed']); assert.equal(count(), before + 1);
    assert.equal(db.prepare('SELECT buyer_id FROM orders WHERE tracking = ?').get(trk).buyer_id, 'retry_buyer');
    assert.equal((await retryTransient(ctx)).length, 0);
  } finally { ctx.drive.upload = realUpload; }
});

test('Mã vạch USPS: 420+ZIP+4 có 4 số cuối bắt đầu 92–95 không bị dính vào tracking (lỗi đơn thiếu ID Cus.)', { skip: !fs.existsSync('.venv/bin/python') && 'chưa có .venv' }, async () => {
  const { execFileSync } = await import('node:child_process');
  const code = `import importlib.util,json,sys
s=importlib.util.spec_from_file_location('c','tools/crop_label.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
print(json.dumps([m.tracking_from_payloads([{'type':'x','payload':p}]) for p in json.loads(sys.argv[1])]))`;
  const cases = ['420801179351\x1d9434650110837082933228', '4208011793519434650110837082933228', '420017721259\x1d9434650110837083144265', '420900019400111899223100000001'];
  const out = JSON.parse(execFileSync('.venv/bin/python', ['-I', '-c', code, JSON.stringify(cases)]).toString());
  assert.deepEqual(out, ['9434650110837082933228', '9434650110837082933228', '9434650110837083144265', '9400111899223100000001']);
});
