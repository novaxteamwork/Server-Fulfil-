// Gọi tools/crop_label.py (PyMuPDF) để cắt nhãn sát khung + đọc mã vạch (Apple Vision trên macOS).
// Lỗi hoặc thiếu công cụ → trả lại PDF gốc kèm cảnh báo, không bao giờ làm hỏng việc tạo đơn.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ROOT } from './config.js';

const PY = process.platform === 'win32' ? path.join(ROOT, '.venv', 'Scripts', 'python.exe') : path.join(ROOT, '.venv', 'bin', 'python');
const SCRIPT = path.join(ROOT, 'tools', 'crop_label.py');
const BARCODE = path.join(ROOT, 'tools', 'bin', process.platform === 'win32' ? 'barcode.exe' : 'barcode');

export function cropAvailable() { return fs.existsSync(PY) && fs.existsSync(SCRIPT); }
export function barcodeAvailable() { return fs.existsSync(BARCODE); }

// Tách PDF thành từng nhãn (mỗi trang một nhãn), cắt sát khung, đọc mã vạch từng trang.
// Trả về { labels: [{ pdf, tracking, contentHash, page, cropped, warning, size }], info }
export async function splitLabels(pdf, { crop = true, margin = 2, fit4x6 = false } = {}) {
  if (!cropAvailable()) return fallbackSplit(pdf, 'Chưa cài công cụ cắt nhãn (.venv + PyMuPDF) — tách trang, không cắt');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'podcrop-'));
  try {
    const inp = path.join(dir, 'in.pdf'), out = path.join(dir, 'out.pdf'), split = path.join(dir, 'split');
    fs.writeFileSync(inp, pdf, { mode: 0o600 });
    const args = [SCRIPT, inp, out, '--margin', String(margin), '--split-dir', split, '--json'];
    if (fit4x6) args.push('--fit-4x6');
    if (!crop) args.push('--no-crop');
    if (barcodeAvailable()) args.push('--barcode', BARCODE);
    const stdout = await new Promise((res, rej) => execFile(PY, args, { timeout: 180000, maxBuffer: 10 * 1024 * 1024 }, (e, so) => (e && !so ? rej(e) : res(so))));
    const info = JSON.parse(String(stdout).trim().split('\n').pop());
    if (info.error) return fallbackSplit(pdf, 'Cắt nhãn lỗi: ' + info.error);
    const labels = info.pages.map(p => {
      const buf = fs.readFileSync(p.file);
      if (buf.subarray(0, 5).toString() !== '%PDF-') throw new Error('File nhãn tách ra không hợp lệ');
      return { pdf: buf, page: p.page, tracking: p.tracking || '', contentHash: p.content_hash, cropped: !!p.cropped && !p.fallback_to_original,
        warning: p.warning || '', size: `${p.orig_size.join('×')} → ${p.out_size.join('×')} pt` };
    });
    return { labels, info: { barcode: info.barcode_reader !== 'không khả dụng' } };
  } catch (e) {
    return fallbackSplit(pdf, 'Cắt nhãn lỗi: ' + (e.message || e));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// Dự phòng khi không có Python: tách trang bằng pdf-lib (giữ nguyên nội dung), không cắt, không đọc mã vạch
async function fallbackSplit(pdf, warning) {
  const { PDFDocument } = await import('pdf-lib');
  const crypto = await import('node:crypto');
  try {
    const src = await PDFDocument.load(pdf, { updateMetadata: false });
    const labels = [];
    for (let i = 0; i < src.getPageCount(); i++) {
      const one = await PDFDocument.create({ updateMetadata: false });
      const [pg] = await one.copyPages(src, [i]); one.addPage(pg);
      const buf = Buffer.from(await one.save({ useObjectStreams: false }));
      labels.push({ pdf: src.getPageCount() === 1 ? pdf : buf, page: i + 1, tracking: '', contentHash: crypto.createHash('sha256').update(buf).digest('hex'), cropped: false, warning, size: '' });
    }
    return { labels, info: { barcode: false, warning } };
  } catch (e) {
    return { labels: [{ pdf, page: 1, tracking: '', contentHash: crypto.createHash('sha256').update(pdf).digest('hex'), cropped: false, warning: warning + '; không tách được trang: ' + e.message, size: '' }], info: { barcode: false, warning } };
  }
}

export function cropSummary(info) {
  if (!info) return '';
  if (info.error) return info.error;
  if (info.fallback_to_original) return info.warning;
  const p = info.pages?.[0];
  const notCropped = info.pages?.filter(x => !x.cropped).length;
  return `Đã cắt nhãn ${p.orig_size.join('×')} → ${p.out_size.join('×')} pt${notCropped ? ` (${notCropped} trang giữ nguyên)` : ''}`;
}
