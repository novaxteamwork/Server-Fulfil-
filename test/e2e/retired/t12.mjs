// Kiểm thử trình duyệt: trang Order → "Poshmark US T12" (CHỈ chạy với server Demo — bảng giả lập)
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.BASE_URL || 'http://localhost:5190';
const OUT = process.env.E2E_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'pod-e2et12-'));
const H = { 'x-pod-client': '1', 'content-type': 'application/json' };
const results = [];
const ok = (n, name, cond, info = '') => { results.push({ pass: !!cond }); console.log(`${cond ? '✔' : '✖'} ${n}. ${name}${info ? ' — ' + info : ''}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const j = async (url, body) => (await fetch(BASE + url, body === undefined ? {} : { method: 'POST', headers: H, body: JSON.stringify(body) })).json();

const st0 = await j('/api/state');
if (st0.mode !== 'demo') { console.error('Từ chối chạy: server không ở chế độ Demo'); process.exit(2); }
await j('/api/demo/reset', {});
const browser = await chromium.launch({ channel: 'chrome', headless: !process.env.HEADED });
const page = await (await browser.newContext({ viewport: { width: 1500, height: 900 }, locale: 'vi-VN' })).newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message));
try {
  await page.goto(BASE + '/orders'); await page.waitForSelector('[data-testid=grid] tbody tr[data-stt]');
  await page.waitForSelector('[data-testid=t12-bar]');
  const bar = await page.textContent('[data-testid=t12-bar]');
  ok(1, 'Thanh Google Sheets · Poshmark US T12 hiển thị trên trang Order', /Poshmark US T12/.test(bar) && /Đã đồng bộ/.test(bar), bar.slice(0, 80));
  const hdr = await page.$$eval('[data-testid=grid] thead th', th => th.length);
  const s0 = await j('/api/t12/state');
  ok(2, 'Auto Sync mặc định TẮT, chưa có mốc kích hoạt', !s0.cfg.auto_sync && !s0.cfg.activated_at);
  // chọn 2 đơn và xem trước
  const first = page.locator('[data-testid=grid] tbody tr[data-stt] td').first();
  await first.click(); await page.locator('[data-testid=grid] tbody tr[data-stt]').nth(1).locator('td').first().click({ modifiers: ['Shift'] });
  await page.click('[data-testid=t12-sync-selected]');
  await page.waitForSelector('[data-testid=t12-preview] .t12-plans');
  const pv = await page.textContent('[data-testid=t12-preview]');
  ok(3, 'Xem trước hiện tên Sheet đích, dòng dự kiến, cột bảo vệ', /Poshmark US T12/.test(pv) && /Dòng mẫu FDX tiếp theo/.test(pv) && /D, H, N, Y, AD, AE/.test(pv) && !/D, H, N, U,/.test(pv));
  const cells = await page.$$eval('[data-testid=t12-cells] tbody tr', trs => trs.map(tr => [...tr.children].map(td => td.textContent)));
  const byL = Object.fromEntries(cells.map(r => [r[0], r]));
  ok(4, 'Bảng ô: 34 cột; D/H/N/Y/AD/AE "Bảo vệ", U không bảo vệ; Q ghi nguyên URL Drive (không chữ PDF); AH ghi tracking', cells.length === 34 && ['D', 'H', 'N', 'Y', 'AD', 'AE'].every(L => /Bảo vệ/.test(byL[L][4])) && !/Bảo vệ/.test(byL.U[4]) && /^https:\/\/drive\.google\.com\/file\/d\//.test(byL.Q[3]) && byL.Q[3] !== 'PDF' && /^\d{10,}$/.test(byL.AH[3]), `D: ${byL.D?.[4]} · Q: ${byL.Q?.[3]} · U: ${byL.U?.[4]} · AH: ${byL.AH?.[3]}`);
  ok(5, 'Team hiện tại FDx được giữ nguyên', byL.D[2] === 'FDx', byL.D[2]);
  await page.screenshot({ path: path.join(OUT, 't12-01-preview.png') });
  await page.click('[data-testid=t12-confirm]');
  let s1; for (let i = 0; i < 40; i++) { await sleep(500); s1 = await j('/api/t12/state'); if (s1.stats.synced >= 2 && !s1.stats.pending && !s1.stats.writing) break; }
  ok(6, 'Sau xác nhận: 2 đơn "Đã đồng bộ"', s1.stats.synced === 2, JSON.stringify(s1.stats));
  const rowsSynced = Object.values(s1.byOrder).map(x => x.row).sort();
  ok(7, 'Ghi vào dòng mẫu FDX liên tiếp sau đơn cuối (8, 9)', JSON.stringify(rowsSynced) === '[8,9]', JSON.stringify(rowsSynced));
  const html = await (await fetch(BASE + '/api/t12/fake-sheet')).text();
  const row8 = html.match(/<tr id="row8">(.*?)<\/tr>/)[1].split('<td').slice(1).map(x => x.replace(/^[^>]*>/, '').replace(/<\/td>$/, ''));
  ok(8, 'Bảng giả lập: D=FDx, H/N/AD/AE vẫn là công thức, C hiển thị ngày d/m/yyyy, Q = URL Drive, U trống hoặc URL Drive', row8[3] === 'FDx' && row8[7] === 'ƒ' && row8[13] === 'ƒ' && row8[29] === 'ƒ' && row8[30] === 'ƒ' && /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(row8[2]) && /^https:\/\/drive\.google\.com\/file\/d\//.test(row8[16]) && (row8[20] === '' || /^https:\/\/drive\.google\.com\//.test(row8[20])), row8.slice(0, 8).join('|') + ' | Q ' + row8[16] + ' | U ' + row8[20]);
  await sleep(5500); await page.waitForTimeout(300);
  const dots = await page.$$eval('[data-testid=grid] [data-t12="Đã đồng bộ"]', x => x.length);
  ok(9, 'Cột Đồng bộ (thay Status) báo "Đã đồng bộ" cho 2 đơn, không thêm cột', dots === 2 && hdr === (await page.$$eval('[data-testid=grid] thead th', th => th.length)), `chấm ${dots}`);
  // đồng bộ lại → không trùng
  await j('/api/t12/sync', { orderIds: Object.keys(s1.byOrder).map(Number) }); await sleep(5000);
  const s2 = await j('/api/t12/state');
  ok(10, 'Bấm đồng bộ lại → không ghi thêm dòng', s2.stats.synced === 2 && JSON.stringify(Object.values(s2.byOrder).map(x => x.row).sort()) === '[8,9]');
  // Settings
  await page.goto(BASE + '/settings'); await page.waitForSelector('[data-testid=t12-settings]');
  await page.click('[data-testid=t12-settings] button:has-text("Kiểm tra kết nối")'); await page.waitForSelector('[data-testid=t12-settings] .steps');
  const steps = await page.textContent('[data-testid=t12-settings] .steps');
  ok(11, 'Settings → Kiểm tra kết nối (chỉ đọc): đúng worksheet + GID, tiêu đề khớp, còn dòng mẫu', /Poshmark US T12 \(GID 1406764604\)/.test(steps) && /Khớp/.test(steps) && /Dòng tiếp theo: 10/.test(steps), steps.slice(0, 160));
  await page.click('[data-testid=t12-settings] button:has-text("Đọc cấu trúc Sheet")'); await page.waitForSelector('.t12-inspect');
  const ins = await page.textContent('.t12-inspect');
  ok(12, 'Đọc cấu trúc: cột bảo vệ D/H/N/Y/AD/AE, U được ghi; vùng khoá I–L', /Cột bảo vệ \(không ghi\): D, H, N, Y, AD, AE/.test(ins) && /được ghi: [^·]*\bU\b/.test(ins) && /I, J, K, L/.test(ins), ins.match(/Cột ứng dụng được ghi: [^C]*/)?.[0]);
  const w0 = (await j('/api/t12/log')).length;
  await page.click('[data-testid=t12-repair-preview]'); await page.waitForSelector('[data-testid=t12-repair-table]');
  const rp = await page.textContent('[data-testid=t12-repair-table]');
  ok(13, 'Xem trước sửa dữ liệu (chỉ đọc): 2 đơn mới đã đúng định dạng → "Không cần sửa", không ghi gì', /Đã xác minh/.test(rp) && (rp.match(/Không cần sửa/g) || []).length === 2 && (await j('/api/t12/log')).length === w0, rp.slice(0, 200));
  await page.screenshot({ path: path.join(OUT, 't12-02-settings.png'), fullPage: true });
  ok(14, 'Không có lỗi JavaScript', !errors.length, errors.join(' | '));
} catch (e) { ok(99, 'Lỗi kịch bản', false, e.message); await page.screenshot({ path: path.join(OUT, 't12-error.png') }).catch(() => {}); }
await browser.close();
const pass = results.filter(r => r.pass).length; console.log(`\n${pass}/${results.length} đạt. Ảnh chụp: ${OUT}`); process.exit(pass === results.length ? 0 : 1);
