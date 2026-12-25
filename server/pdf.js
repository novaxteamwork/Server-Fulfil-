// Trích xuất dữ liệu từ PDF nhãn và nội dung email; tạo PDF nhãn giả cho Demo.
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
export const isPdf = buf => Buffer.isBuffer(buf) && buf.length > 4 && buf.subarray(0, 5).toString() === '%PDF-';

export async function pdfText(buf) {
  try {
    const doc = await getDocument({ data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
    let out = '';
    for (let i = 1; i <= Math.min(doc.numPages, 5); i++) {
      const tc = await (await doc.getPage(i)).getTextContent();
      out += tc.items.map(it => it.str + (it.hasEOL ? '\n' : ' ')).join('') + '\n';
    }
    await doc.destroy();
    return out;
  } catch { return ''; }
}

// OCR dự phòng (tùy chọn): chỉ chạy khi máy có sẵn `pdftoppm` và `tesseract`.
function which(bin) { try { execFileSync('which', [bin], { stdio: 'pipe' }); return true; } catch { return false; } }
export function ocrAvailable() { return which('pdftoppm') && which('tesseract'); }
function ocrText(buf) {
  if (!ocrAvailable()) return '';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'podocr-'));
  try {
    fs.writeFileSync(path.join(dir, 'l.pdf'), buf);
    execFileSync('pdftoppm', ['-r', '300', '-png', '-f', '1', '-l', '2', path.join(dir, 'l.pdf'), path.join(dir, 'p')], { timeout: 60000 });
    let out = '';
    for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.png'))) out += execFileSync('tesseract', [path.join(dir, f), '-', '--psm', '6'], { timeout: 60000 }).toString() + '\n';
    return out;
  } catch { return ''; } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// Mã vận đơn: USPS (IMpb 20–22 số, bắt đầu 92–95), UPS (1Z…). Giữ chuỗi, giữ số 0 đầu.
export function findTracking(text) {
  if (!text) return '';
  const labelled = text.match(/(?:USPS\s+)?TRACKING\s*(?:#|NUMBER|NO\.?)?\s*:?\s*((?:\d[\s]?){20,26})/i);
  if (labelled) {
    const d = labelled[1].replace(/\s/g, '');
    if (/^9[2-5]\d{18,24}$/.test(d)) return d;
  }
  const compact = text.replace(/[ \t]/g, '');
  const usps = compact.match(/(?<!\d)(9[2-5]\d{18,20})(?!\d)/);
  if (usps) return usps[1];
  const ups = text.match(/\b(1Z[0-9A-Z]{16})\b/);
  if (ups) return ups[1];
  return '';
}

// Poshmark Order ID: chỉ khi có nhãn rõ ràng
export function findOrderId(text) {
  const m = (text || '').match(/(?:Poshmark\s+)?Order\s*(?:ID|#|Number)\s*:?\s*#?\s*([A-Za-z0-9]{8,32})/i);
  return m ? m[1] : '';
}

// ID khách (username Poshmark): chỉ lấy khi có nhãn rõ ràng — không suy ra từ tên người nhận
export function findBuyerId(text) {
  const t = text || '';
  const m = t.match(/(?:Buyer(?:\s+username)?|Sold\s+to|Poshmark\s+username)\s*:?\s*@([A-Za-z0-9_.\-]{2,40})/i)
    // Email Poshmark thật: "Buyer Jane Doe @janedoe123" — chỉ lấy @username, không lấy tên thật
    || t.match(/\bBuyer\b[^@\n]{0,60}?@([A-Za-z0-9_.\-]{2,40})/)
    || t.match(/@([A-Za-z0-9_.\-]{2,40})\s+can['’]t\s+wait\s+to\s+receive/i)
    || t.match(/(?:Buyer\s+username|Poshmark\s+username)\s*:?\s*([A-Za-z0-9_.\-]{2,40})/i);
  return m ? m[1].replace(/\.+$/, '') : '';
}

// Tracking ghi rõ trong nội dung email: "Tracking Number 9400000000000000000011"
export function findTrackingInEmail(text) {
  const m = (text || '').match(/Tracking\s*(?:Number|No\.?|#)?\s*:?\s*((?:[0-9A-Z]\s?){18,34})/i);
  return m ? findTracking(m[1].replace(/\s/g, '')) : '';
}

// Email chuyển tiếp tay: lấy ngày của email gốc ("Begin forwarded message: … Date: Aug 19, 2026 at 6:15 AM")
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
export function findForwardedDate(text) {
  const t = text || '';
  const i = t.search(/(?:Begin forwarded message|Forwarded message|Original Message)/i);
  if (i < 0) return '';
  const m = t.slice(i, i + 600).match(/Date:\s*(?:[A-Za-z]{3,9},?\s+)?([A-Za-z]{3,9})\.?\s+(\d{1,2}),\s+(\d{4})/);
  if (!m || !MONTHS[m[1].slice(0, 3).toLowerCase()]) return '';
  return `${m[3]}-${String(MONTHS[m[1].slice(0, 3).toLowerCase()]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`;
}

// Earning: chỉ khi email ghi rõ thu nhập người bán (không lấy giá bán gộp)
// Ngày bán thật: "Order Date December 22, 2026"
export function findOrderDate(text) {
  const m = (text || '').replace(/\s+/g, ' ').match(/Order\s*Date\s*:?\s*([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/i);
  const mon = m && MONTHS[m[1].slice(0, 3).toLowerCase()];
  return mon ? `${m[3]}-${String(mon).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}` : '';
}

export function findEarning(text) {
  const m = (text || '').match(/(?:Your\s+earnings?|Seller\s+earnings?|You\s+(?:will\s+)?earn(?:ed)?)(?:\s*\([^)]{0,60}\))?\s*:?\s*\$\s*(\d{1,5}(?:\.\d{2})?)/i);
  return m ? Number(m[1]) : null;
}

// Email nhiều đơn: mỗi khối bắt đầu bằng "Order Number/ID <id>", chứa Buyer @…, Tracking Number …, Your Earnings $…
export function parseEmailOrders(text) {
  const t = (text || '').replace(/\s+/g, ' ');
  const starts = [...t.matchAll(/Order\s*(?:Number|ID|#)\s*:?\s*#?\s*([A-Za-z0-9]{12,32})/gi)];
  const out = [];
  starts.forEach((m, i) => {
    const seg = t.slice(m.index, i + 1 < starts.length ? starts[i + 1].index : t.length);
    const buyer = seg.match(/\bBuyer\b[^@]{0,60}?@([A-Za-z0-9_.\-]{2,40})/i);
    const trk = findTrackingInEmail(seg);
    const earn = findEarning(seg);
    const od = seg.match(/Order\s*Date\s*:?\s*([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/i);
    const mon = od && MONTHS[od[1].slice(0, 3).toLowerCase()];
    const orderDate = mon ? `${od[3]}-${String(mon).padStart(2, '0')}-${String(od[2]).padStart(2, '0')}` : '';
    // Sản phẩm: "<tên> Size: <size> $<giá>" nằm giữa Tracking Number và Your Earnings
    const itemsPart = seg.slice(Math.max(0, seg.search(/Tracking\s*Number\s*:?\s*\S+/i)), seg.search(/Your\s+Earnings/i) > 0 ? seg.search(/Your\s+Earnings/i) : seg.length)
      .replace(/^Tracking\s*Number\s*:?\s*\S+\s*/i, '');
    const dec = x => x.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
    const items = [...itemsPart.matchAll(/(.{2,160}?)\s+Size:\s*(.{1,30}?)\s+\$\d[\d,]*(?:\.\d{2})?/g)].map(x => ({ title: dec(x[1]), size: dec(x[2]) }));
    if (buyer || trk) out.push({ orderId: m[1], buyerId: buyer ? buyer[1].replace(/\.+$/, '') : '', tracking: trk, earning: earn, orderDate, items });
  });
  const seen = new Set(); // bỏ khối lặp cùng Order ID
  return out.filter(o => (seen.has(o.orderId) ? false : seen.add(o.orderId)));
}

export async function extractLabel(pdfBuf, emailBody = '') {
  let text = await pdfText(pdfBuf);
  let method = 'pdf-text';
  let tracking = findTracking(text);
  if (!tracking) { tracking = findTrackingInEmail(emailBody); if (tracking) method = 'email'; }   // PDF dạng ảnh → lấy từ email
  if (!tracking) { const o = ocrText(pdfBuf); if (o) { text += '\n' + o; tracking = findTracking(o); if (tracking) method = 'ocr'; } }
  return {
    tracking,
    orderId: findOrderId(emailBody) || findOrderId(text),
    buyerId: findBuyerId(emailBody) || findBuyerId(text),
    earning: findEarning(emailBody),
    forwardedDate: findForwardedDate(emailBody),
    orderDate: findOrderDate(emailBody),
    method: tracking ? method : (ocrAvailable() ? 'none' : 'none (OCR chưa cài)'),
  };
}

// ---------- PDF nhãn giả (Demo, dữ liệu hư cấu) ----------
export async function makeDemoLabelPdf({ tracking, orderId, buyerId, shipTo, version = 1 }) {
  const doc = await PDFDocument.create();
  doc.setTitle('DEMO SHIPPING LABEL'); doc.setCreator('POD Order Manager Demo');
  const page = doc.addPage([288, 432]); // 4x6 inch
  const f = await doc.embedFont(StandardFonts.Helvetica), b = await doc.embedFont(StandardFonts.HelveticaBold);
  const t = (s, x, y, size = 8, font = f) => page.drawText(s, { x, y, size, font, color: rgb(0, 0, 0) });
  page.drawRectangle({ x: 6, y: 6, width: 276, height: 420, borderColor: rgb(0, 0, 0), borderWidth: 1.5 });
  page.drawRectangle({ x: 6, y: 366, width: 60, height: 60, color: rgb(0, 0, 0) });
  t('P', 24, 380, 38, b);
  page.drawText('USPS PRIORITY MAIL', { x: 76, y: 400, size: 13, font: b, color: rgb(0, 0, 0) });
  t('DEMO - FICTIONAL LABEL - NOT FOR SHIPPING', 76, 384, 6.5, b);
  t(`Label version ${version}`, 76, 372, 7);
  page.drawLine({ start: { x: 6, y: 362 }, end: { x: 282, y: 362 }, thickness: 1 });
  t('FROM: DEMO SELLER', 14, 348, 7, b); t('100 SAMPLE ST, TESTVILLE, CA 90000', 14, 338, 7);
  t('SHIP TO:', 14, 312, 8, b);
  shipTo.forEach((line, i) => t(line.toUpperCase(), 40, 296 - i * 12, 10, b));
  page.drawLine({ start: { x: 6, y: 236 }, end: { x: 282, y: 236 }, thickness: 1 });
  t('USPS TRACKING # EP', 90, 222, 9, b);
  // mã vạch giả lập từ chữ số
  let x = 26; const digits = tracking.split('').map(Number);
  for (let i = 0; i < 64; i++) { const w = ((digits[i % digits.length] + i) % 3) + 1; if (i % 2 === 0) page.drawRectangle({ x, y: 150, width: w, height: 64, color: rgb(0, 0, 0) }); x += w + 0.9; if (x > 262) break; }
  t(tracking.replace(/(.{4})/g, '$1 ').trim(), 54, 136, 10, b);
  page.drawLine({ start: { x: 6, y: 126 }, end: { x: 282, y: 126 }, thickness: 1 });
  t(`Poshmark Order ID: ${orderId}`, 14, 108, 8);
  if (buyerId) t(`Buyer: @${buyerId}`, 14, 96, 8);
  t('Packing slip: 1 item', 14, 84, 8);
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}
