// node server/seed.js --reset   : xoá & tạo lại dữ liệu Demo
// node server/seed.js --if-empty: chỉ tạo khi Demo chưa có dữ liệu
import { openDb } from './db.js';
import { resetDemo, defaultSettings } from './demo.js';
const ifEmpty = process.argv.includes('--if-empty');
const live = openDb('live'); defaultSettings(live);
const db = openDb('demo');
const n = db.prepare('SELECT COUNT(*) c FROM orders').get().c;
if (ifEmpty && n > 0) console.log(`[seed] Demo đã có ${n} đơn — bỏ qua`);
else { const d = await resetDemo(); console.log(`[seed] Đã tạo ${d.prepare('SELECT COUNT(*) c FROM orders').get().c} đơn Demo`); }
// --multi-team: thêm dữ liệu Demo 8 Team (hư cấu) — chỉ vào DB Demo
if (process.argv.includes('--multi-team')) { const { seedMultiTeam } = await import('./mt/demo.js'); console.log('[seed] Multi-Team:', JSON.stringify(seedMultiTeam(openDb('demo'), 'demo'))); }
