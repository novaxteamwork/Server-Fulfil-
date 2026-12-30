// Kiểm thử trình duyệt cho Order 2027 (CHỈ chạy với server Demo — ghi vào bảng giả lập).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.BASE_URL || 'http://localhost:5190';
const OUT = process.env.E2E_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'pod-e2e27-'));
const H = { 'x-pod-client': '1', 'content-type': 'application/json' };
const results = [];
const ok = (n, name, cond, info = '') => { results.push({ n, name, pass: !!cond, info }); console.log(`${cond ? '✔' : '✖'} ${n}. ${name}${info ? ' — ' + info : ''}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const j = async (url, body) => (await fetch(BASE + url, body === undefined ? {} : { method: 'POST', headers: H, body: JSON.stringify(body) })).json();

const state = await j('/api/state');
if (state.mode !== 'demo') { console.error('Từ chối chạy: server không ở chế độ Demo'); process.exit(2); }
await j('/api/demo/reset', {});
const browser = await chromium.launch({ channel: 'chrome', headless: !process.env.HEADED });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'vi-VN' });
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
const waitSaved = async () => { await page.waitForFunction(() => !document.querySelector('[data-testid=saving]')?.textContent.includes('Đang lưu'), null, { timeout: 5000 }); await sleep(150); };
const rowsApi = async () => (await j('/api/o27/rows')).rows;

try {
  await page.goto(BASE + '/orders');
  await page.waitForSelector('[data-testid=o27-summary]');
  const navs = (await page.locator('.side-sec:last-child a').allInnerTexts()).map(s => s.trim());
  ok(1, 'Đường dẫn /orders cũ chuyển sang Order 2027 (luồng Order đã gỡ)', page.url().endsWith('/orders-2027'), page.url());
  ok(2, 'Nhóm "Đơn theo Team": NovaX · Order 2027 đứng đầu, không còn mục "Order"', navs[0].startsWith('NovaX') && !navs.includes('Order') && (await page.locator('.side a[href="/orders"]').count()) === 0, navs.join(' | '));

  await page.click('.side a[href="/orders-2027"]');
  await page.waitForSelector('[data-testid=o27-summary]');
  ok(3, 'Route /orders-2027', page.url().endsWith('/orders-2027'), page.url());
  ok(4, 'Chưa đọc mẫu → hiện cảnh báo, không chặn hiển thị', (await page.locator('[data-testid=o27-banner]').innerText()).includes('Chưa đọc mẫu'));

  // Đọc mẫu (bảng giả lập)
  await page.click('[data-testid=o27-config-tab]'); await page.waitForSelector('[data-testid=o27-config]');
  await page.click('[data-testid=o27-read-template]'); await page.waitForFunction(() => document.body.innerText.includes('Phiên bản'), null, { timeout: 8000 });
  ok(5, 'Đọc mẫu SAN PM (chỉ đọc) thành công', (await page.locator('[data-testid=o27-config]').innerText()).includes('Phiên bản'));
  await page.screenshot({ path: path.join(OUT, '27-01-config.png'), fullPage: true });

  await page.click('.subtabs button:has-text("Bảng đơn")'); await page.waitForSelector('[data-testid=grid] tbody tr[data-stt]');
  await page.click('button[data-view="all"]'); await sleep(200);
  const heads = await page.locator('[data-testid=grid] thead th').evaluateAll(ths => ths.map(t => t.querySelector('.th-title')?.textContent || ''));
  const SPEC = ['Month', 'Date (*) dd/mm/yyyy', 'Team (*)', 'Seller (*)', 'Tên acc (*)', 'ID POSHMARK/DEPOP (*)', 'ID Cus.(*)', 'ID Order', 'Loại áo (*)', 'Size (*)', 'Số mặt (*)', 'Color (*)', 'Số lượng (*)', 'Earning (*)', 'Base Cost', 'handle fee', 'Phí phát sinh', 'Total cost', 'ROI', 'Trạng Thái (*)', 'Công Nghệ IN (*)', 'Nhà in (*)', 'Key', 'Mã code', 'Label (*)', 'Design MT (*)', 'Design MS (*)', 'Mockup MT (*)', 'Mockup MS (*)', 'Image MT (*)', 'Image MS (*)', 'Sleeve Left', 'Sleeve Right', 'Special Design', 'Variant', 'Seller note FF', 'Tracking', 'ID Pressify', 'Base Code FF'];
  ok(6, 'View "Tất cả": đúng 39 cột A:AM theo thứ tự (+ cột chỉ báo đồng bộ riêng)', JSON.stringify(heads.slice(1)) === JSON.stringify(SPEC) && heads[0] === 'Đồng bộ', `${heads.length - 1} cột`);
  const bg = await page.locator('[data-testid=grid] thead th[data-col="date"]').evaluate(e => getComputedStyle(e).backgroundColor);
  ok(7, 'Định dạng tiêu đề lấy từ mẫu (màu nền)', bg === 'rgb(204, 64, 51)', bg);
  const sc = await page.locator('[data-testid=grid]').evaluate(e => { e.scrollLeft = 900; return { w: e.scrollWidth, c: e.clientWidth, l: e.scrollLeft }; });
  await sleep(150);
  const stickyLeft = await page.locator('[data-testid=grid] tbody tr').first().locator('td[data-col="_sync"]').evaluate(e => e.getBoundingClientRect().left - e.closest('[data-testid=grid]').getBoundingClientRect().left); // so với lưới (có sidebar bên trái)
  ok(8, 'Cuộn ngang + cột đầu cố định', sc.w > sc.c && sc.l > 0 && stickyLeft < 40, JSON.stringify({ ...sc, stickyLeft }));
  await page.locator('[data-testid=grid]').evaluate(e => { e.scrollLeft = 0; });
  ok(9, 'Cột công thức hiển thị "Tự tính trên Google Sheets"', (await page.locator('[data-testid=grid] tbody tr').first().locator('td[data-col="base_cost"]').innerText()).includes('Tự tính'));

  // Sửa trực tiếp + dropdown
  const first = (await rowsApi()).find(r => r.stt === 1);
  const tr = page.locator(`tr[data-row-id="${first.id}"]`);
  await tr.locator('td[data-col="variant"]').click(); await page.keyboard.type('Ao test'); await page.keyboard.press('Enter'); await waitSaved();
  ok(10, 'Sửa trực tiếp + tự lưu', (await rowsApi()).find(r => r.id === first.id).variant === 'Ao test');
  await tr.locator('td[data-col="loai_ao"]').dblclick(); await page.waitForSelector('[data-testid=combo-list]');
  const opts = await page.locator('[data-testid=combo-list] li').allInnerTexts();
  await page.keyboard.type('Hood'); await page.keyboard.press('Enter'); await waitSaved();
  ok(11, 'Dropdown tìm kiếm theo danh sách của SAN PM', JSON.stringify(opts.slice(0, 3)) === JSON.stringify(['T-Shirt', 'Hoodie', 'Sweatshirt']) && (await rowsApi()).find(r => r.id === first.id).loai_ao === 'Hoodie', opts.join(','));
  await tr.locator('td[data-col="size"]').click(); await page.keyboard.type('ZZZ'); await page.keyboard.press('Escape'); await sleep(100);
  await tr.locator('td[data-col="qty"]').click(); await page.keyboard.type('0'); await page.keyboard.press('Enter'); await sleep(300);
  ok(12, 'Số lượng không hợp lệ bị từ chối', (await rowsApi()).find(r => r.id === first.id).qty === null);
  await page.screenshot({ path: path.join(OUT, '27-02-table.png') });

  // Lọc
  const acc = first.acc_name;
  await page.selectOption('select[aria-label="Tên acc"]', acc); await sleep(200);
  const accs = await page.locator('[data-testid=grid] tbody td[data-col="acc_name"]').allInnerTexts();
  ok(13, 'Lọc theo Tên acc', accs.length > 0 && accs.every(a => a === acc), `${accs.length} dòng`);
  await page.click('button:has-text("Xoá lọc")'); await sleep(150);

  // Xem nhãn PDF
  await tr.locator('td[data-col="label"] .pdf-btn').click();
  await page.waitForSelector('.pdf-frame, iframe', { timeout: 5000 });
  ok(14, 'Xem trước nhãn PDF từ cột Label', await page.locator('.pdf-frame, iframe').count() > 0);
  await page.keyboard.press('Escape'); await sleep(200);

  // Nhận nhãn mới → xem trước → xác nhận → đồng bộ
  const sim = await j('/api/demo/simulate', { kind: 'new' });
  await page.click('button:has-text("Refresh")'); await sleep(500);
  const nr = (await rowsApi()).find(r => r.order_id === sim.orderId);
  ok(15, 'Đơn mới từ nhãn xuất hiện, "Chưa đồng bộ", có ngày bán', nr && nr.sync.label === 'Chưa đồng bộ' && !!nr.date && nr.tracking === nr.id_pm, nr && `${nr.date} ${nr.tracking}`);
  await page.locator('[data-testid=grid]').evaluate(e => { e.scrollTop = e.scrollHeight; }); await sleep(200); // lưới ảo: cuộn tới dòng mới
  await page.locator(`tr[data-row-id="${nr.id}"] td[data-col="_sync"]`).click();
  await page.click('[data-testid=o27-sync-btn]'); await page.waitForSelector('[data-testid=o27-preview] .o27-tbl', { timeout: 8000 });
  const pv = await page.locator('[data-testid=o27-preview]').innerText();
  ok(16, 'Xem trước: nơi ghi, dòng, cột, giá trị đề xuất, công thức giữ nguyên, thiếu thông tin', pv.includes('SAN PM') && pv.includes(nr.tracking) && pv.includes('Giữ công thức') && pv.includes('Thiếu thông tin'));
  await page.screenshot({ path: path.join(OUT, '27-03-preview.png') });
  await page.click('[data-testid=o27-confirm]'); await page.waitForSelector('[data-testid=o27-do-sync]');
  await page.click('[data-testid=o27-do-sync]'); await page.waitForFunction(() => document.querySelector('[data-testid=o27-preview]')?.innerText.includes('Đã ghi dòng'), null, { timeout: 10000 });
  await page.keyboard.press('Escape'); await sleep(300);
  const synced = (await rowsApi()).find(r => r.id === nr.id);
  ok(17, 'Đồng bộ thành công dù thiếu thông tin (Đã đồng bộ + Thiếu thông tin)', synced.sync.label === 'Đã đồng bộ' && synced.missing.length > 0, `dòng ${synced.sync.row}`);
  const sheet = await (await fetch(BASE + '/api/o27/fake-sheet')).text();
  ok(18, 'Bảng giả lập có tracking ở F và AK', (sheet.match(new RegExp(nr.tracking, 'g')) || []).length === 2);
  await page.click('[data-testid=o27-sync-btn]'); await page.waitForSelector('[data-testid=o27-preview] .o27-plan', { timeout: 8000 });
  ok(19, 'Đồng bộ lại cùng đơn → "Đơn đã đồng bộ", không ghi thêm', (await page.locator('[data-testid=o27-preview]').innerText()).includes('Đơn đã đồng bộ'));
  await page.keyboard.press('Escape'); await sleep(200);
  await page.fill('input.search', nr.tracking); await sleep(400);
  ok(20, 'Dòng đã đồng bộ bị khoá sửa trong ứng dụng', await page.locator(`tr[data-row-id="${nr.id}"] td[data-col="variant"]`).evaluate(e => e.classList.contains('ro')));
  // Mockup MT: ảnh sản phẩm từ email (Demo: ảnh nhúng CID) → thumbnail 50×50, bấm xem lớn, có link Drive
  let mkRow = null; for (let i = 0; i < 20; i++) { mkRow = (await rowsApi()).find(r => r.id === nr.id); if (mkRow?.mockup?.thumb) break; await sleep(500); await page.click('text=↻ Refresh'); }
  await page.click('[data-view="design"]'); await sleep(400);
  const th = page.locator(`tr[data-row-id="${nr.id}"] [data-testid=o27-mockup-thumb] img`);
  const box = await th.boundingBox().catch(() => null);
  const natural = await th.evaluate(e => e.complete && e.naturalWidth > 0).catch(() => false);
  await th.click(); await page.waitForSelector('[data-testid=o27-mockup-modal]', { timeout: 5000 });
  const mt = await page.locator('[data-testid=o27-mockup-modal]').innerText();
  ok('20b', 'Mockup MT: thumbnail ~50×50 (object-fit contain), bấm xem ảnh lớn, mở/sao chép link Drive', !!mkRow?.mockup?.thumb && box && Math.round(box.width) === 50 && Math.round(box.height) === 50 && natural && mt.includes('Mở Google Drive') && mt.includes('Sao chép link'), mkRow?.mockup?.filename || '');
  await page.screenshot({ path: path.join(OUT, '27-05-mockup.png') });
  await page.keyboard.press('Escape'); await sleep(200); await page.click('[data-view="all"]'); await page.fill('input.search', ''); await sleep(300);

  // Tự động đồng bộ (đơn mới sau kích hoạt, trong ~10 giây)
  await page.click('[data-testid=o27-config-tab]'); await page.waitForSelector('[data-testid=o27-auto]');
  await page.check('[data-testid=o27-auto]'); await sleep(500);
  const t0 = Date.now(); const sim2 = await j('/api/demo/simulate', { kind: 'new' });
  let auto = null; while (Date.now() - t0 < 15000) { auto = (await rowsApi()).find(r => r.order_id === sim2.orderId); if (auto?.sync.label === 'Đã đồng bộ') break; await sleep(500); }
  ok(21, 'Tự động đồng bộ đơn mới trong ≤ 10 giây', auto?.sync.label === 'Đã đồng bộ' && Date.now() - t0 <= 10500, `${((Date.now() - t0) / 1000).toFixed(1)} giây`);
  const all = await rowsApi();
  ok(22, '30 đơn có sẵn (trước kích hoạt) không tự đồng bộ', all.filter(r => r.stt <= 30 && r.sync.status).length === 0);
  await page.screenshot({ path: path.join(OUT, '27-04-config-auto.png'), fullPage: true });
  await page.check('[data-testid=o27-auto]').catch(() => {}); await page.uncheck('[data-testid=o27-auto]'); await sleep(300);

  // Trang cũ vẫn ổn
  const r23 = await fetch(BASE + '/api/t12/state');
  ok(23, 'Luồng Order / đồng bộ T12 đã gỡ (API T12 không còn)', r23.status === 404, String(r23.status));
  ok(24, 'Không có lỗi JavaScript', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) { ok(99, 'Lỗi không mong đợi', false, e.message); await page.screenshot({ path: path.join(OUT, '27-error.png') }).catch(() => {}); }
await browser.close();
const pass = results.filter(r => r.pass).length;
console.log(`\n${pass}/${results.length} đạt. Ảnh chụp: ${OUT}`);
process.exit(pass === results.length ? 0 : 1);
