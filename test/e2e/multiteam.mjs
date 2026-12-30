// E2E giao diện Multi-Team — CHỈ chạy trên server Demo cô lập:
//   PORT=5190 APP_MODE=demo POD_DATA_DIR=$(mktemp -d) node server/index.js
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.BASE_URL || 'http://localhost:5190';
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'pod-e2emt-'));
const H = { 'content-type': 'application/json', 'x-pod-client': '1' };
const j = async (url, body) => (await fetch(BASE + url, body === undefined ? {} : { method: 'POST', headers: H, body: JSON.stringify(body) })).json();
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, total = 0;
const ok = (n, name, cond, info = '') => { total++; if (cond) pass++; console.log(`${cond ? '✔' : '✖'} ${n}. ${name}${info ? ' — ' + info : ''}`); };

const st = await j('/api/state'); if (st.mode !== 'demo') { console.error('Chỉ chạy trên server DEMO'); process.exit(2); }
await j('/api/demo/reset', {});
const seeded = await j('/api/mt/demo/seed', {});
const browser = await chromium.launch({ channel: 'chrome', headless: !process.env.HEADED });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const consoleErrors = [], apiErrors = [];
page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', e => consoleErrors.push(e.message));
page.on('response', r => { if (r.url().includes('/api/') && r.status() >= 500) apiErrors.push(`${r.status()} ${r.url()}`); });
const shot = n => page.screenshot({ path: path.join(OUT, n), fullPage: false });
const kpi = async id => (await page.locator(`[data-testid=${id}] .kpi-v`).innerText()).trim();

try {
  ok(1, 'Dữ liệu Demo 8 Team / 24 Seller / 50 Account / ≥200 đơn', seeded.teams === 8 && seeded.sellers === 24 && seeded.accounts === 50 && seeded.orders >= 200, JSON.stringify(seeded));
  await page.goto(BASE + '/'); await page.waitForSelector('[data-testid=dashboard] .kpi');
  ok(2, 'Dashboard là trang mặc định, có KPI + biểu đồ', await page.locator('[data-testid=chart-orders] svg').count() === 1 && await page.locator('[data-testid=chart-teams] .hb-row').count() >= 8);
  const secs = await page.locator('.side-h').allInnerTexts();
  ok(3, 'Sidebar đủ nhóm điều hướng', ['TỔNG QUAN', 'VẬN HÀNH', 'QUẢN LÝ', 'TÍCH HỢP', 'HỆ THỐNG', 'ĐƠN THEO TEAM'].every(s => secs.includes(s)), secs.join(' | '));
  await shot('01-dashboard.png');
  const allOrders = await kpi('kpi-orders');
  const teams = (await j('/api/mt/status')).teams;
  await page.selectOption('[data-testid=team-selector]', String(teams[0].id)); await sleep(600);
  const oneTeam = await kpi('kpi-orders');
  const api1 = await (await fetch(`${BASE}/api/mt/overview?team=${teams[0].id}&range=30d`)).json();
  ok(4, 'Team Selector lọc Dashboard theo Team', Number(oneTeam) < Number(allOrders) && Number(oneTeam) === api1.kpis.orders, `${allOrders} → ${oneTeam}`);
  ok(5, 'Bảng Team Performance chỉ còn Team đang chọn', await page.locator('[data-testid=team-performance] tbody tr').count() === 1);
  await page.reload(); await page.waitForSelector('[data-testid=dashboard] .kpi');
  ok(6, 'Lưu lựa chọn Team gần nhất', await page.locator('[data-testid=team-selector]').inputValue() === String(teams[0].id));
  await page.selectOption('[data-testid=team-selector]', 'all'); await sleep(300);
  ok(7, '"Cần xử lý ngay" dùng dữ liệu thật (Account chưa có Team, Sync lỗi)', (await page.locator('[data-testid=attention]').innerText()).includes('Account chưa có Team'));

  // Teams: thêm Team mới (thứ 9) qua form
  await page.click('.side a[href="/teams"]'); await page.waitForSelector('[data-testid=teams-table]');
  ok(8, 'Trang Teams hiển thị 8 Team', await page.locator('[data-testid=teams-table] tbody tr').count() === 8);
  await page.click('[data-testid=add-team]'); await page.fill('[data-testid=team-name]', 'Team Chín'); await page.fill('[data-testid=team-code]', 'T09');
  await page.fill('[data-testid=team-sheet-url]', 'https://docs.google.com/spreadsheets/d/DEMO-NINE-xxxxxxxxxxxxxxxxxxxxxxx/edit#gid=777');
  await shot('02-team-form.png');
  await page.click('[data-testid=team-save]'); await page.waitForSelector('[data-testid=team-detail]');
  ok(9, 'Thêm Team thứ 9 qua form → mở Team Detail', (await page.locator('[data-testid=team-detail] h1').innerText()).includes('Team Chín'));
  await page.click('.tabs button:has-text("Google Sheets")'); await page.click('[data-testid=team-test]'); await page.waitForSelector('.steps li', { timeout: 10000 });
  ok(10, 'Test Connection (chỉ đọc) trên bảng giả lập', (await page.locator('[data-testid=team-sheets]').innerText()).includes('Có quyền đọc'));
  ok(11, 'Chưa tự kích hoạt nơi ghi', await page.locator('[data-testid=team-confirm]').count() === 1);
  await shot('03-team-sheets.png');
  // Trùng nơi ghi bị chặn
  const dup = await (await fetch(BASE + '/api/mt/teams', { method: 'POST', headers: H, body: JSON.stringify({ code: 'DUP', name: 'Dup', sheet_url: 'https://docs.google.com/spreadsheets/d/DEMO-NINE-xxxxxxxxxxxxxxxxxxxxxxx/edit#gid=777' }) })).json();
  ok(12, 'Chặn trùng nơi ghi giữa hai Team', /nơi ghi của Team T09/.test(dup.error || ''), dup.error);

  // Seller + Account
  await page.click('.side a[href="/sellers"]'); await page.waitForSelector('[data-testid=sellers-table]');
  await page.click('[data-testid=add-seller]'); await page.fill('[data-testid=seller-name]', 'Seller E2E');
  const t9 = (await j('/api/mt/status')).teams.find(t => t.code === 'T09');
  await page.selectOption('[data-testid=seller-team]', String(t9.id)); await page.click('[data-testid=seller-save]'); await sleep(500);
  ok(13, 'Thêm Seller', (await page.locator('[data-testid=sellers-table]').innerText()).includes('Seller E2E'));
  await page.click('.side a[href="/accounts"]'); await page.waitForSelector('[data-testid=accounts-table]');
  await page.click('[data-testid=add-account]'); await page.fill('[data-testid=account-name]', 'E2EACC'); await page.selectOption('[data-testid=account-team]', String(t9.id));
  await page.click('[data-testid=account-save]'); await sleep(600);
  ok(14, 'Thêm Account gán Team', (await page.locator('[data-testid=accounts-table]').innerText()).includes('E2EACC'));
  await shot('04-accounts.png');
  await page.click('[data-testid=import-csv]'); await page.fill('[data-testid=import-text]', 'account_name,icloud_email,gmail_alias,seller_code,team_code\nCSV01,csv01@icloud.example,central+csv01@example.com,,T09\nCSV02,,,,NOPE');
  await page.click('[data-testid=import-preview]'); await sleep(400);
  const impTxt = await page.locator('[data-testid=import-drawer]').innerText();
  ok(15, 'Import CSV có preview + báo lỗi Team không tồn tại', impTxt.includes('Hợp lệ') && impTxt.includes('NOPE không tồn tại'));
  await page.click('[data-testid=import-apply]'); await sleep(500);

  // All Orders
  await page.click('.side a[href="/all-orders"]'); await page.waitForSelector('[data-testid=orders-table] tbody tr');
  ok(16, 'All Orders phân trang phía server (50 dòng/trang)', await page.locator('[data-testid=orders-table] tbody tr').count() === 50);
  await page.selectOption('[data-testid=orders-status]', 'error'); await sleep(500);
  const errRows = await page.locator('[data-testid=orders-table] tbody tr').count();
  ok(17, 'Lọc theo Sync Status', errRows > 0 && (await page.locator('[data-testid=orders-table] tbody').innerText()).includes('Lỗi'));
  await page.locator('[data-testid=orders-table] tbody tr').first().click(); await page.waitForSelector('[data-testid=order-drawer] h4');
  ok(18, 'Side drawer chi tiết đơn (Team/Seller/Sync history)', (await page.locator('[data-testid=order-drawer]').innerText()).toLowerCase().includes('google sheets destination'));
  await shot('05-order-drawer.png'); await page.keyboard.press('Escape');

  // Sync Center
  await page.click('.side a[href="/sync"]'); await page.waitForSelector('[data-testid=sync-teams] tbody tr');
  ok(19, 'Sync Center: bảng theo Team + nơi ghi Order 2027', (await page.locator('[data-testid=sync-teams]').innerText()).includes('Nơi ghi Order 2027'));
  ok(20, 'Team lỗi quyền hiển thị "Tạm dừng"', (await page.locator('[data-testid=sync-teams]').innerText()).includes('Tạm dừng'));
  await page.locator('[data-testid=sync-errors] tbody tr').first().click(); await page.waitForSelector('[data-testid=error-detail]');
  ok(21, 'Chi tiết lỗi tiếng Việt + cách khắc phục', (await page.locator('[data-testid=error-detail]').innerText()).includes('Cách khắc phục'));
  await shot('06-sync-center.png'); await page.keyboard.press('Escape');

  // Review, Notifications, Activity, Integrations
  await page.click('.side a[href="/review"]'); await page.waitForSelector('.rv-g');
  ok(22, 'Trang Cần kiểm tra có các nhóm', await page.locator('.rv-g').count() >= 6);
  await page.click('[data-testid=bell]'); await page.waitForSelector('[data-testid=notifications] .notif-i');
  ok(23, 'Notification Center hiển thị cảnh báo gộp', (await page.locator('[data-testid=notifications]').innerText()).includes('tạm dừng'));
  await page.click('[data-testid=bell]');
  await page.click('.side a[href="/activity"]'); await page.waitForSelector('[data-testid=activity-table]');
  ok(24, 'Activity Logs ghi thao tác (thêm Team)', (await page.locator('[data-testid=activity-table]').innerText()).includes('team.create'));
  for (const t of ['sheets', 'drive']) { await page.click(`.side a[href="/integrations/${t}"]`); await page.waitForSelector(`[data-testid=integration-${t}]`); }
  await page.click('.side a[href="/google-connections"]'); await page.waitForSelector('[data-testid=connections-page] .card');
  await page.click('.side a[href="/import-csv"]'); await page.waitForSelector('[data-testid=import-page]');
  await page.click('.side a[href="/setup"]'); await page.waitForSelector('[data-testid=setup-page] .wizard li');
  ok(25, 'Trang tích hợp Google Sheets / Drive / Google Connections / Import CSV / Setup Wizard', (await page.locator('[data-testid=setup-page] .wizard li').count()) === 12);
  const s = await page.locator('[data-testid=global-search]'); await s.fill('DM0'); await sleep(500);
  ok(26, 'Global Search', (await page.locator('.gs-res').innerText()).includes('DM0'));
  await s.fill('');
  // Chức năng cũ vẫn mở được
  await page.click('.side a[href="/orders-2027"]'); await page.waitForSelector('[data-testid=o27-summary]');
  const tlink = page.locator('.side a[href^="/orders-team/"]').first(); const thref = await tlink.getAttribute('href');
  await tlink.click(); await page.waitForSelector('[data-testid=o27-summary]');
  ok(27, 'Order 2027 (NovaX) + trang đơn riêng của Team khác', page.url().endsWith(thref) && (await page.locator('.side a[href="/orders"]').count()) === 0, thref);
  // Thu gọn sidebar + responsive
  await page.goto(BASE + '/'); await page.waitForSelector('[data-testid=dashboard] .kpi');
  await page.click('.side-col'); await sleep(200);
  ok(28, 'Thu gọn sidebar', (await page.locator('[data-testid=sidebar]').evaluate(e => e.getBoundingClientRect().width)) < 80);
  await page.click('.side-col');
  for (const [w, h, n] of [[1280, 800, '07-macbook13.png'], [1920, 1080, '08-1920.png'], [820, 1180, '09-tablet.png'], [390, 844, '10-phone.png']]) { await page.setViewportSize({ width: w, height: h }); await sleep(300); await shot(n); }
  const hidden = await page.locator('[data-testid=sidebar]').evaluate(e => e.getBoundingClientRect().right <= 0);
  await page.click('.menu-btn'); await sleep(300);
  const shown = await page.locator('[data-testid=sidebar]').evaluate(e => e.getBoundingClientRect().left >= 0);
  const overflow = await page.evaluate(() => document.querySelector('.mt-page').scrollWidth <= window.innerWidth + 2);
  ok(29, 'Responsive điện thoại: sidebar ẩn, mở bằng nút menu, không tràn ngang', hidden && shown && overflow, JSON.stringify({ hidden, shown, overflow }));
  ok(30, 'Không có lỗi console', !consoleErrors.length, consoleErrors.slice(0, 3).join(' | '));
  ok(31, 'Không có lỗi API 5xx', !apiErrors.length, apiErrors.slice(0, 3).join(' | '));
} catch (e) { ok(99, 'Lỗi không mong đợi', false, e.message.split('\n')[0]); }
finally { await browser.close(); }
console.log(`\n${pass}/${total} đạt. Ảnh chụp: ${OUT}`);
process.exit(pass === total ? 0 : 1);
