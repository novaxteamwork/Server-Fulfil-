// Dữ liệu Demo (hư cấu 100%) và các nút mô phỏng nhận nhãn.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { openDb, closeDb, setSetting, getSetting, tx } from './db.js';
import { modeDir } from './config.js';
import { DemoDrive, labelFolderParts, designFolderParts } from './drive.js';
import { makeDemoLabelPdf, sha256 } from './pdf.js';
import { designPng, mockupPng } from './png.js';
import { processInbound, newUid } from './pipeline.js';
import { DEFAULT_OPTIONS, DEFAULT_TZ, maDon, dateInTz } from './logic.js';

const FIRST = ['Avery', 'Jordan', 'Casey', 'Riley', 'Morgan', 'Quinn', 'Harper', 'Rowan', 'Skyler', 'Parker', 'Emerson', 'Dakota'];
const LAST = ['Demo', 'Sample', 'Testwell', 'Placeholder', 'Fictional', 'Mockford'];
const STREETS = ['Maple Ave', 'Oak St', 'Pine Rd', 'Cedar Ln', 'Birch Way'];
const CITIES = [['Springfield', 'IL', '62701'], ['Riverton', 'WY', '82501'], ['Fairview', 'TN', '37062'], ['Lakeside', 'CA', '92040'], ['Greenville', 'SC', '29601']];
const BUYERS = ['user_abc_123', 'sunny_days88', 'mia.closet', 'thrift_queen_21', 'jl_style', 'bargain_hunter_7', 'cozyvibes', 'nora_k_99', 'retro_rick', 'lily_m_shop', 'k8_finds', 'the_tee_guy', 'pink_poppy_2', 'oliver_t', 'shop_with_sam', 'vintage__val'];

export const rnd = n => crypto.randomInt(n);
const pick = a => a[rnd(a.length)];
export const fakeTracking = () => '9400' + Array.from({ length: 18 }, () => rnd(10)).join('');
export const fakeOrderId = () => crypto.randomBytes(12).toString('hex');
const shipTo = () => { const c = pick(CITIES); return [`${pick(FIRST)} ${pick(LAST)}`, `${100 + rnd(8900)} ${pick(STREETS)}`, `${c[0]}, ${c[1]} ${c[2]}`]; };

export const DEMO_ACCOUNTS = [
  { id: 'ACC01', source_email: 'fd01.demo@icloud.example', alias: 'central+s001@example.com', team: 'FDx', seller: 'Seller A', acc_name: 'FD01' },
  { id: 'ACC02', source_email: 'fd02.demo@icloud.example', alias: 'central+s002@example.com', team: 'FDx', seller: 'Seller A', acc_name: 'FD02' },
  { id: 'ACC03', source_email: 'fd03.demo@icloud.example', alias: 'central+s003@example.com', team: 'FDx', seller: 'Seller B', acc_name: 'FD03' },
];

export function defaultSettings(db) {
  const defaults = { options: DEFAULT_OPTIONS, timezone: DEFAULT_TZ, cost_rules: [], auto_cost: true, gmail_query: 'has:attachment filename:pdf', poll_minutes: 5 };
  for (const [k, v] of Object.entries(defaults)) if (getSetting(db, k) === null) setSetting(db, k, v);
}

export async function resetDemo() {
  closeDb('demo');
  const dir = modeDir('demo');
  for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
  const db = openDb('demo');
  defaultSettings(db);
  const drive = new DemoDrive(db);
  const ts = new Date().toISOString();
  for (const a of DEMO_ACCOUNTS) db.prepare('INSERT INTO accounts(id, source_email, alias, team, seller, acc_name, enabled, activation_time, created_at) VALUES (?,?,?,?,?,?,1,?,?)')
    .run(a.id, a.source_email, a.alias, a.team, a.seller, a.acc_name, '2026-12-01T00:00:00.000Z', ts);

  // Thư viện ảnh demo
  const designFolder = await drive.ensurePath(designFolderParts('2026-12-01'));
  const designs = [];
  for (let i = 0; i < 8; i++) designs.push((await drive.upload(designFolder, `design_${String(i + 1).padStart(2, '0')}_front.png`, 'image/png', designPng(i))).link);
  const backs = [];
  for (let i = 0; i < 3; i++) backs.push((await drive.upload(designFolder, `design_${String(i + 1).padStart(2, '0')}_back.png`, 'image/png', designPng(i + 11))).link);
  const sleeve = (await drive.upload(designFolder, 'sleeve_text_left.png', 'image/png', designPng(5))).link;
  setSetting(db, 'demo_design_links', designs);

  const TYPES = ['T-Shirt', 'T-Shirt', 'T-Shirt', 'Sweatshirt', 'Sweatshirt', 'Hoodie', 'Long Sleeve', 'Youth T-Shirt'];
  const COLORS = ['Sand', 'Black', 'White', 'Sand', 'Black', 'White', 'Navy', 'Sport Grey', 'Light Pink', 'Forest Green'];
  const SIZES = ['S', 'M', 'L', 'XL', '2XL', 'M', 'L'];
  const COST = { 'T-Shirt': 8.5, 'Youth T-Shirt': 7.9, 'Long Sleeve': 11.2, Sweatshirt: 14.5, Hoodie: 17.9 };
  const EARN = { 'T-Shirt': 21.6, 'Youth T-Shirt': 18.4, 'Long Sleeve': 26.4, Sweatshirt: 31.2, Hoodie: 36.0 };

  for (let i = 0; i < 30; i++) {
    const acc = DEMO_ACCOUNTS[i % 3];
    const day = 1 + Math.floor(i * 20 / 30);
    const date = `2026-12-${String(day).padStart(2, '0')}`;
    const buyer = BUYERS[i % BUYERS.length];
    const type = TYPES[i % TYPES.length], color = COLORS[(i * 3) % COLORS.length], size = SIZES[i % SIZES.length];
    const ff = i % 3 === 2 ? 'DTG,OP' : 'Pressify';
    const status = day <= 14 ? (i % 11 === 5 ? 'Lỗi' : 'Đã đi') : (i % 9 === 4 ? 'Pending' : 'Chưa đi');
    const tracking = fakeTracking(), orderId = fakeOrderId(), uid = newUid();
    const md = maDon(acc.acc_name, buyer, date);
    const pdf = await makeDemoLabelPdf({ tracking, orderId, buyerId: buyer, shipTo: shipTo() });
    const folder = await drive.ensurePath(labelFolderParts(date, acc.acc_name));
    let filename = `${md}_V1.pdf`;
    if (await drive.exists(folder, filename)) filename = `${md}_${uid}_V1.pdf`;
    const up = await drive.upload(folder, filename, 'application/pdf', pdf);
    const hash = sha256(pdf);
    const local = path.join(modeDir('demo'), 'labels'); fs.mkdirSync(local, { recursive: true });
    const localPath = path.join(local, `${hash}.pdf`); fs.writeFileSync(localPath, pdf);
    const filled = day <= 17; // đơn cũ đã điền đủ, đơn mới còn trống một phần
    const dIdx = i % designs.length;
    const mock = filled ? (await drive.upload(designFolder, `mockup_${uid}.png`, 'image/png', mockupPng(dIdx, color, type))).link : '';
    const cost = filled ? Math.round((COST[type] + (i % 4 === 0 ? 2.5 : 0) + (ff === 'DTG,OP' ? 0.8 : 0)) * 100) / 100 : null;
    const earning = filled ? Math.round((EARN[type] + (i % 5) * 1.2) * 100) / 100 : null;
    tx(db, () => {
      const r = db.prepare(`INSERT INTO orders(uid, stt, date, team, seller, acc_name, buyer_id, type, size, color, earning, cost, cost_manual, qty, status, label_url, ff,
        design_mt, design_ms, mockup_mt, sleeve_left, variant, note, tracking, account_id, marketplace_order_id, source, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        uid, i + 1, date, acc.team, acc.seller, acc.acc_name, buyer,
        filled ? type : '', filled ? size : '', filled ? color : '', earning, cost, cost !== null ? 1 : 0, i % 10 === 7 ? 2 : 1, status, up.link, filled ? ff : '',
        filled ? designs[dIdx] : '', filled && i % 4 === 0 ? backs[i % 3] : '', mock, filled && i % 7 === 3 ? sleeve : '',
        filled ? `${type} / ${color} / ${size}` : '', i % 6 === 1 ? 'Khách cần gấp' : (i % 8 === 3 ? 'In mặt sau to hơn 10%' : ''), tracking, acc.id, orderId, 'demo-seed', ts, ts);
      const oid = Number(r.lastInsertRowid);
      db.prepare('INSERT INTO label_versions(order_id, version, drive_file_id, drive_link, filename, pdf_hash, local_path, tracking, active, created_at) VALUES (?,1,?,?,?,?,?,?,1,?)')
        .run(oid, up.id, up.link, filename, hash, localPath, tracking, ts);
      db.prepare(`INSERT INTO inbound_labels(source, gmail_message_id, attachment_id, received_at, from_addr, to_addr, subject, account_id, filename, pdf_hash, status, message, order_id, extracted, local_path, created_at)
        VALUES ('demo', ?, 'att-1', ?, 'Poshmark <no-reply@poshmark.example>', ?, 'Your Poshmark shipping label', ?, 'shipping_label.pdf', ?, 'processed', ?, ?, ?, ?, ?)`)
        .run(`demo-seed-${i + 1}`, `${date}T03:${String(10 + i).padStart(2, '0')}:00.000Z`, acc.alias, acc.id, hash, `Đã tạo đơn STT ${i + 1}`, oid, JSON.stringify({ tracking, orderId, buyerId: buyer, earning: null, method: 'pdf-text' }), localPath, ts);
      db.prepare('UPDATE accounts SET last_received_at = ? WHERE id = ?').run(`${date}T03:${String(10 + i).padStart(2, '0')}:00.000Z`, acc.id);
    });
  }
  return db;
}

// ---------- Mô phỏng ----------
function simEmail({ account, alias, buyerId, orderId, msgId }) {
  return {
    headers: { from: 'Poshmark <no-reply@poshmark.example>', to: alias ?? account.alias, 'delivered-to': alias ?? account.alias, 'x-forwarded-for': account?.source_email || '', subject: 'Your shipping label is ready' },
    body: `Congrats on your sale!\nBuyer: @${buyerId}\nOrder ID: ${orderId}\nOrder Date ${new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' })}\nPlease ship within 7 days using the attached prepaid label.`,
    gmailMessageId: msgId || `demo-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
  };
}

export async function simulateNew(ctx, { unknown = false } = {}) {
  const { db } = ctx;
  const accounts = db.prepare('SELECT * FROM accounts WHERE enabled = 1 ORDER BY id').all();
  if (!accounts.length && !unknown) throw new Error('Không có tài khoản nào đang bật');
  const n = getSetting(db, 'demo_sim_counter', 0); setSetting(db, 'demo_sim_counter', n + 1);
  const account = accounts[n % Math.max(1, accounts.length)];
  const buyerId = pick(BUYERS) + (rnd(2) ? '' : `_${rnd(90) + 10}`);
  const orderId = fakeOrderId(), tracking = fakeTracking();
  const pdf = await makeDemoLabelPdf({ tracking, orderId, buyerId, shipTo: shipTo() });
  const email = simEmail({ account, alias: unknown ? 'central+unknown@example.com' : undefined, buyerId, orderId });
  if (unknown) email.headers['x-forwarded-for'] = 'someone@icloud.example';
  const input = { source: 'demo', ...email, attachmentId: 'att-1', receivedAt: new Date(), filename: 'shipping_label.pdf', pdf };
  const r = await processInbound(ctx, input);
  if (!unknown) setSetting(db, 'demo_last_sim', { gmailMessageId: input.gmailMessageId, accountId: account.id, buyerId, orderId, hash: sha256(pdf) });
  return r;
}

function lastSim(db) {
  const s = getSetting(db, 'demo_last_sim');
  if (s) return s;
  const o = db.prepare("SELECT o.*, lv.pdf_hash FROM orders o JOIN label_versions lv ON lv.order_id = o.id AND lv.active = 1 WHERE o.deleted_at IS NULL AND o.marketplace_order_id IS NOT NULL ORDER BY o.id DESC LIMIT 1").get();
  if (!o) throw new Error('Chưa có nhãn nào để mô phỏng');
  const inb = db.prepare("SELECT gmail_message_id FROM inbound_labels WHERE order_id = ? AND status = 'processed' LIMIT 1").get(o.id);
  return { gmailMessageId: inb?.gmail_message_id, accountId: o.account_id, buyerId: o.buyer_id, orderId: o.marketplace_order_id, hash: o.pdf_hash };
}

// Gửi lại đúng email + PDF của lần mô phỏng gần nhất → phải bị chặn trùng
export async function simulateDuplicate(ctx) {
  const { db } = ctx;
  const s = lastSim(db);
  const account = db.prepare('SELECT * FROM accounts WHERE id = ?').get(s.accountId);
  const p = path.join(modeDir('demo'), 'labels', `${s.hash}.pdf`);
  if (!fs.existsSync(p)) throw new Error('Không tìm thấy PDF gốc của lần mô phỏng trước');
  const email = simEmail({ account, buyerId: s.buyerId, orderId: s.orderId, msgId: s.gmailMessageId });
  return processInbound(ctx, { source: 'demo', ...email, attachmentId: 'att-1', receivedAt: new Date(), filename: 'shipping_label.pdf', pdf: fs.readFileSync(p) });
}

// Nhãn cập nhật: cùng Poshmark Order ID, PDF mới, tracking mới → tạo phiên bản V2, giữ V1
export async function simulateUpdate(ctx) {
  const { db } = ctx;
  const s = lastSim(db);
  const account = db.prepare('SELECT * FROM accounts WHERE id = ?').get(s.accountId);
  const o = db.prepare('SELECT id FROM orders WHERE marketplace_order_id = ? AND deleted_at IS NULL').get(s.orderId);
  const ver = o ? (db.prepare('SELECT MAX(version) v FROM label_versions WHERE order_id = ?').get(o.id).v || 1) + 1 : 2;
  const pdf = await makeDemoLabelPdf({ tracking: fakeTracking(), orderId: s.orderId, buyerId: s.buyerId, shipTo: shipTo(), version: ver });
  const email = simEmail({ account, buyerId: s.buyerId, orderId: s.orderId });
  const r = await processInbound(ctx, { source: 'demo', ...email, attachmentId: 'att-1', receivedAt: new Date(), filename: 'shipping_label_updated.pdf', pdf });
  return r;
}

export function demoToday(db) { return dateInTz(new Date(), getSetting(db, 'timezone', DEFAULT_TZ)); }
