// Kiểm thử nghiệm thu trên trình duyệt thật (Google Chrome qua playwright-core).
// Chạy khi server đang chạy: npm run test:e2e   (sẽ KHÔI PHỤC dữ liệu Demo trước khi test)
import { chromium } from 'playwright-core';
import ExcelJS from 'exceljs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeDemoLabelPdf } from '../../server/pdf.js';

const BASE = process.env.BASE_URL || 'http://localhost:5190';
const OUT = process.env.E2E_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'pod-e2e-'));
const H = { 'x-pod-client': '1', 'content-type': 'application/json' };
const results = [];
const ok = (n, name, cond, info = '') => { results.push({ n, name, pass: !!cond, info }); console.log(`${cond ? '✔' : '✖'} ${n}. ${name}${info ? ' — ' + info : ''}`); };
const apiOrders = async () => (await fetch(`${BASE}/api/orders`)).json();
const sleep = ms => new Promise(r => setTimeout(r, ms));

await fetch(`${BASE}/api/demo/reset`, { method: 'POST', headers: H, body: '{}' });
const browser = await chromium.launch({ channel: 'chrome', headless: process.env.HEADED ? false : true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, locale: 'vi-VN' });
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });

const cell = (stt, key) => page.locator(`tr[data-stt="${stt}"] td[data-col="${key}"]`);
const view = async id => { await page.click(`button[data-view="${id}"]`); await sleep(150); };
const summaryTotal = async () => Number((await page.locator('[data-testid=summary] span').first().innerText()).match(/\d+/)[0]);
const waitSaved = async () => { await page.waitForFunction(() => !document.querySelector('[data-testid=saving]')?.textContent.includes('Đang lưu'), null, { timeout: 5000 }); await sleep(100); };
const typeInto = async (stt, key, text) => { await cell(stt, key).click(); await page.keyboard.type(text); await page.keyboard.press('Enter'); await waitSaved(); };
const pasteText = (text) => page.evaluate(t => { const dt = new DataTransfer(); dt.setData('text/plain', t); document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, text);

try {
  // 1–2
  await page.goto(BASE + '/'); await page.waitForSelector('[data-testid=dashboard]'); // trang mặc định mới: Dashboard
  await page.click('.side a[href="/orders"]');
  await page.waitForSelector('[data-testid=grid] tbody tr[data-stt]');
  ok(1, 'Mở trang Order từ Sidebar (đường dẫn /orders giữ nguyên)', page.url().endsWith('/orders'), page.url());
  await page.screenshot({ path: path.join(OUT, '01-orders.png') });
  ok(2, 'Có 30 đơn Demo', (await summaryTotal()) === 30 && (await apiOrders()).length === 30, `Tổng đơn = ${await summaryTotal()}`);

  // 3–6
  await page.click('text=Mô phỏng nhận Label');
  await page.waitForFunction(() => document.querySelector('[data-testid=summary]')?.textContent.includes('31'));
  const all1 = await apiOrders(); const n = all1.find(o => o.stt === 31);
  ok(3, 'Mô phỏng nhận Label', !!n, n ? `đơn mới STT 31, buyer @${n.buyer_id}` : '');
  await page.waitForSelector('tr[data-stt="31"]');
  ok(4, 'Dòng mới tự xuất hiện trên bảng', await cell(31, 'buyer_id').innerText() === n.buyer_id && (await cell(31, 'label_url').innerText()).includes('PDF') && (await cell(31, 'tracking').innerText()).includes(n.tracking),
    `SL=${n.qty}, Status=${n.status}, Tracking=${n.tracking}`);
  const acc = (await (await fetch(`${BASE}/api/accounts`)).json()).find(a => a.id === n.account_id);
  ok(5, 'Ánh xạ tài khoản đúng', n.team === acc.team && n.seller === acc.seller && n.acc_name === acc.acc_name && (await cell(31, 'acc_name').innerText()) === acc.acc_name, `${acc.alias} → ${n.team} / ${n.seller} / ${n.acc_name}`);
  const d = n.date; const expected = `${n.acc_name}_${n.buyer_id.replace(/_/g, '')}_${d.slice(8, 10)}${d.slice(5, 7)}${d.slice(2, 4)}`;
  await page.click('main button:has-text("Hôm nay")'); await sleep(200);
  await view('all');
  ok(6, 'Công thức Mã đơn', (await cell(31, 'ma_don').innerText()) === expected && n.ma_don === expected, expected);

  // 7–9
  await view('finance');
  await typeInto(31, 'earning', '28.80');
  await typeInto(31, 'cost', '11.99');
  const roiTxt = await cell(31, 'roi').innerText();
  ok(7, 'Nhập Earning = 28.80', (await cell(31, 'earning').innerText()) === '$28.80');
  ok(8, 'Nhập Cost = 11.99', (await cell(31, 'cost').innerText()) === '$11.99');
  ok(9, 'ROI hiển thị 140.20%', roiTxt === '140.20%', roiTxt);
  await page.screenshot({ path: path.join(OUT, '02-finance.png') });

  // 10–13: dropdown
  await view('didon');
  await cell(31, 'type').dblclick(); await page.waitForSelector('[data-testid=combo-list]');
  await page.click('[data-testid=combo-list] li:text-is("Sweatshirt")'); await waitSaved();
  ok(10, 'Chọn Sweatshirt', (await cell(31, 'type').innerText()).includes('Sweatshirt'));
  await cell(31, 'size').click(); await page.keyboard.press('Enter'); await page.waitForSelector('[data-testid=combo-list]');
  await page.click('[data-testid=combo-list] li:text-is("L")'); await waitSaved();
  ok(11, 'Chọn size L', (await cell(31, 'size').innerText()).trim().startsWith('L'));
  await cell(31, 'color').click(); await page.keyboard.type('san'); await page.keyboard.press('Enter'); await waitSaved(); // tìm kiếm trong dropdown
  ok(12, 'Chọn Sand (tìm kiếm "san")', (await cell(31, 'color').innerText()).includes('Sand'));
  await cell(31, 'ff').dblclick(); await page.click('[data-testid=combo-list] li:text-is("Pressify")'); await waitSaved();
  ok(13, 'Chọn Pressify', (await cell(31, 'ff').innerText()).includes('Pressify'));

  // 14–15: link thiết kế + thumbnail
  const designLink = all1.find(o => o.design_mt).design_mt;
  await view('design');
  await cell(31, 'design_mt').click(); await pasteText(designLink); await waitSaved();
  ok(14, 'Dán link thiết kế', (await apiOrders()).find(o => o.stt === 31).design_mt === designLink, designLink);
  await page.waitForFunction(() => { const i = document.querySelector('tr[data-stt="31"] td[data-col="design"] img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 5000 });
  const cellImg = await page.evaluate(() => document.querySelector('tr[data-stt="31"] td[data-col="design_mt"] img')?.naturalWidth || 0);
  await cell(31, 'design_ms').click(); await pasteText('https://drive.google.com/file/d/1PrivateNoAccessXXXXXXXXXXXXXXXX/view'); await waitSaved();
  await page.waitForSelector('tr[data-stt="31"] td[data-col="design_ms"] .lock', { timeout: 5000 });
  await cell(31, 'design').locator('.thumb').click(); await page.waitForSelector('[data-testid=image-preview] img');
  await page.screenshot({ path: path.join(OUT, '03-image-preview.png') });
  await page.keyboard.press('Escape');
  ok(15, 'Thumbnail: ô S hiện ảnh, cột Design (AE) tự lấy từ S, link không truy cập được hiện 🔒, bấm mở ảnh lớn', cellImg > 0, `naturalWidth=${cellImg}`);
  await page.screenshot({ path: path.join(OUT, '04-design.png') });

  // 16
  await view('didon');
  const syncTxt = await cell(31, 'status').innerText(); await cell(31, 'status').dblclick(); await page.waitForTimeout(300);
  ok(16, 'Cột Status = cột báo đồng bộ (chỉ xem, không mở ô sửa)', ['Chưa đồng bộ', 'Đang chờ', 'Đã đồng bộ'].includes(syncTxt) && !(await page.locator('[data-testid=combo-list]').count()), syncTxt);

  // 17–18
  await page.reload(); await page.waitForSelector('tr[data-stt="31"]');
  const after = (await apiOrders()).find(o => o.stt === 31);
  ok(17, 'Tải lại trình duyệt', true);
  ok(18, 'Mọi chỉnh sửa vẫn còn', after.earning === 28.8 && after.cost === 11.99 && after.type === 'Sweatshirt' && after.size === 'L' && after.color === 'Sand' && after.ff === 'Pressify' && after.design_mt === designLink && after.status === 'Chưa đi'
    && (await cell(31, 'type').innerText()).includes('Sweatshirt'), JSON.stringify({ type: after.type, size: after.size, color: after.color, ff: after.ff, status: after.status, roi: after.roi?.toFixed(4) }));

  // 19–21
  await page.click('text=Export Excel');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('text=Xuất tất cả')]);
  const xfile = path.join(OUT, dl.suggestedFilename()); await dl.saveAs(xfile);
  ok(19, 'Xuất Excel', fs.existsSync(xfile), xfile);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(xfile); const ws = wb.worksheets[0];
  const heads = []; for (let c = 1; c <= 34; c++) heads.push(ws.getRow(1).getCell(c).value || '');
  const exp = ['', 'Month', 'Date', 'Team', 'Seller', 'Tên acc', 'ID Cus.', 'Mã đơn', 'Type', 'Size', 'Color', 'Earning', 'Cost', 'Roi', 'SL', 'Status', 'Label', 'FF', 'Design MT', 'Design MS', 'Mockup MT', 'Mockup MS', 'Sleeve Left', 'Sleeve Right', '', 'Cross Shoulder Front Design', 'Cross Shoulder Back Design', 'Special Design 1', 'Hood Print Area (Hoodie)', 'Mockup', 'Design', 'Variant', 'Note đơn', 'Tracking'];
  const r31 = ws.getRow(32);
  ok(20, 'File có đúng cấu trúc A:AH', JSON.stringify(heads) === JSON.stringify(exp) && !ws.getRow(1).getCell(35).value && ws.rowCount === 32 && r31.getCell(14).result === after.roi && r31.getCell(8).result === expected,
    `sheet "${ws.name}", ${ws.rowCount - 1} dòng, Y trống, N=${(r31.getCell(14).result * 100).toFixed(2)}%`);
  ok(21, 'Tracking vẫn là text', typeof r31.getCell(34).value === 'string' && r31.getCell(34).value === after.tracking && r31.getCell(34).numFmt === '@', r31.getCell(34).value);

  // 22–23
  await page.click('text=Mô phỏng Label trùng'); await sleep(800);
  ok(22, 'Mô phỏng PDF trùng', (await page.locator('[data-testid=toasts]').innerText()).includes('Trùng'));
  ok(23, 'Không tạo đơn trùng', (await apiOrders()).length === 31);

  // 24
  const pdfPath = path.join(OUT, 'manual_label.pdf');
  fs.writeFileSync(pdfPath, await makeDemoLabelPdf({ tracking: '9405500000000000123456', orderId: 'manual0000000000000000aa', buyerId: 'manual_buyer_01', shipTo: ['Test Person', '1 Demo Rd', 'Austin, TX 73301'] }));
  await page.click('text=Upload Label'); await page.setInputFiles('[data-testid=upload-input]', pdfPath);
  await page.click('text=Tải lên & tạo đơn');
  await page.waitForFunction(() => document.querySelector('[data-testid=summary]')?.textContent.match(/Tổng đơn\s*\d+/));
  await sleep(800);
  const m = (await apiOrders()).find(o => o.buyer_id === 'manual_buyer_01');
  ok(24, 'Upload PDF thủ công', m && m.tracking === '9405500000000000123456' && m.qty === 1 && m.status === 'Chưa đi' && m.label_url, m ? `STT ${m.stt}, ${m.ma_don}` : 'không thấy đơn');

  // 25: 4 view dùng chung dữ liệu
  await view('design');
  await cell(31, 'note').dblclick(); await page.keyboard.type('Ghi chú chung các view'); await page.keyboard.press('Enter'); await waitSaved();
  await view('didon'); const n1 = await cell(31, 'note').innerText();
  await view('all'); const n2 = await cell(31, 'note').innerText();
  await view('finance'); const st = await cell(31, 'status').innerText(); const e3 = await cell(31, 'earning').innerText();
  ok(25, 'Bốn view dùng chung dữ liệu', n1 === 'Ghi chú chung các view' && n2 === n1 && st === syncTxt && e3 === '$28.80');

  // Bổ sung: dán nhiều ô từ Google Sheets, hoàn tác, sắp xếp an toàn
  await page.click('text=Xoá lọc'); await view('didon');
  await page.click('th[data-col="stt"] .th-inner'); await page.click('th[data-col="stt"] .th-inner'); // chọn/bỏ chọn tất cả
  await cell(2, 'type').click();
  await pasteText('Hoodie\tXL\tNavy\nTank Top\tS\tRed\n');
  await waitSaved();
  const o23 = await apiOrders(); const a2 = o23.find(o => o.stt === 2), a3 = o23.find(o => o.stt === 3);
  ok('B1', 'Dán nhiều ô (2×3) từ Google Sheets', a2.type === 'Hoodie' && a2.size === 'XL' && a2.color === 'Navy' && a3.type === 'Tank Top' && a3.size === 'S' && a3.color === 'Red');
  await page.keyboard.press('Control+z'); await waitSaved();
  const u = (await apiOrders()).find(o => o.stt === 2);
  ok('B2', 'Hoàn tác (Ctrl+Z)', u.type !== 'Hoodie', `type sau hoàn tác = "${u.type}"`);
  await page.click('th[data-col="buyer_id"] .th-inner'); await sleep(150);
  const firstStt = await page.locator('tbody tr[data-stt]').first().getAttribute('data-stt');
  await page.locator('tbody tr[data-stt]').first().locator('td[data-col="variant"]').count();
  const beforeSort = (await apiOrders()).find(o => String(o.stt) === firstStt);
  await page.locator('tbody tr[data-stt]').first().locator('td[data-col="note"]').click(); await pasteText('SORT-SAFE'); await waitSaved();
  const afterSort = (await apiOrders()).filter(o => o.note === 'SORT-SAFE');
  ok('B3', 'Dán sau khi sắp xếp chỉ ghi vào đúng dòng hiển thị', afterSort.length === 1 && afterSort[0].id === beforeSort.id, `STT ${firstStt}`);
  await page.click('th[data-col="buyer_id"] .th-inner'); await page.click('th[data-col="buyer_id"] .th-inner');

  // Kiểm tra bố cục: không tràn ngang trang, ảnh chụp các trang
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok('B4', 'Bố cục không tràn ngang (1440px)', overflow <= 0, `overflow=${overflow}px`);
  await page.setViewportSize({ width: 1280, height: 760 }); await sleep(200);
  const overflow2 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok('B5', 'Bố cục không tràn ngang (1280px)', overflow2 <= 0, `overflow=${overflow2}px`);
  await page.screenshot({ path: path.join(OUT, '05-orders-1280.png') });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => { const w = document.querySelector('.grid-wrap'); if (w) w.scrollTop = w.scrollHeight; }); await sleep(200); // lưới ảo hoá: cuộn tới dòng 31
  await cell(31, 'label_url').locator('button').click(); await page.waitForSelector('[data-testid=pdf-viewer] iframe'); await sleep(800);
  await page.click('text=Lịch sử nhãn'); await sleep(200);
  ok('B6', 'Xem PDF + Lịch sử nhãn', (await page.locator('[data-testid=pdf-viewer] table tbody tr').count()) >= 1);
  await page.screenshot({ path: path.join(OUT, '06-pdf-history.png') }); await page.keyboard.press('Escape');
  for (const [p, f] of [['/inbox', '07-inbox.png'], ['/accounts', '08-accounts.png'], ['/settings', '09-settings.png']]) {
    await page.click(`nav a[href="${p}"]`); await sleep(400); await page.screenshot({ path: path.join(OUT, f), fullPage: true });
  }
  ok('B7', 'Label Inbox ghi nhận nhãn trùng', (await page.goto(BASE + '/inbox'), await page.waitForSelector('tr[data-status="duplicate"]', { timeout: 3000 }).then(() => true).catch(() => false)));
  ok('B8', 'Không có lỗi JavaScript trên trang', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  console.error('LỖI E2E:', e);
  await page.screenshot({ path: path.join(OUT, 'error.png') }).catch(() => {});
  results.push({ n: 'X', name: 'exception', pass: false, info: e.message });
} finally {
  await browser.close();
}
const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} đạt. Ảnh chụp & file xuất: ${OUT}`);
process.exit(failed.length ? 1 : 0);
