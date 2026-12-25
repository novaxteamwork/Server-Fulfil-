// Tải ảnh sản phẩm an toàn: chỉ HTTPS tới CDN Poshmark đã xác định (không localhost/IP nội bộ/URL tuỳ ý),
// không tự đi theo chuyển hướng sang máy khác, giới hạn thời gian + dung lượng, kiểm tra đúng định dạng ảnh bằng chữ ký file.
import { isTrustedImageUrl } from './extract.js';

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const FETCH_TIMEOUT_MS = 20000;

// Nhận diện định dạng thật + kích thước (không giải nén/không đổi ảnh)
export function sniffImage(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    let i = 2, w = 0, h = 0;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) { h = buf.readUInt16BE(i + 5); w = buf.readUInt16BE(i + 7); break; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      i += 2 + buf.readUInt16BE(i + 2);
    }
    return { mime: 'image/jpeg', ext: 'jpg', width: w, height: h };
  }
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: 'png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') {
    const k = buf.slice(12, 16).toString('ascii'); let width = 0, height = 0;
    if (k === 'VP8X') { width = 1 + buf.readUIntLE(24, 3); height = 1 + buf.readUIntLE(27, 3); }
    else if (k === 'VP8 ') { width = buf.readUInt16LE(26) & 0x3fff; height = buf.readUInt16LE(28) & 0x3fff; }
    else if (k === 'VP8L') { const b = buf.readUInt32LE(21); width = (b & 0x3fff) + 1; height = ((b >> 14) & 0x3fff) + 1; }
    return { mime: 'image/webp', ext: 'webp', width, height };
  }
  return null;
}

export class ImageFetchError extends Error {
  constructor(message, { transient = false, expired = false, status } = {}) { super(message); this.transient = transient; this.expired = expired; this.status = status; }
}

export async function fetchImage(url, { fetchImpl = fetch, timeout = FETCH_TIMEOUT_MS, maxBytes = MAX_IMAGE_BYTES } = {}) {
  let cur = url;
  for (let hop = 0; hop < 3; hop++) {
    if (!isTrustedImageUrl(cur)) throw new ImageFetchError('URL ảnh không thuộc nguồn Poshmark tin cậy — không tải');
    let r;
    try { r = await fetchImpl(cur, { redirect: 'manual', signal: AbortSignal.timeout(timeout), headers: { accept: 'image/webp,image/png,image/jpeg;q=0.9' } }); }
    catch (e) { throw new ImageFetchError(`Không tải được ảnh: ${e.name === 'TimeoutError' ? 'quá thời gian' : e.message}`, { transient: true }); }
    if ([301, 302, 303, 307, 308].includes(r.status)) { const loc = r.headers.get('location'); if (!loc) break; cur = new URL(loc, cur).toString(); continue; } // chỉ theo nếu vẫn là CDN tin cậy (kiểm tra ở vòng sau)
    if (r.status === 403 || r.status === 404 || r.status === 410) throw new ImageFetchError(`URL ảnh không còn truy cập được (HTTP ${r.status}) — có thể đã hết hạn`, { expired: true, status: r.status });
    if (r.status === 429 || r.status >= 500) throw new ImageFetchError(`Máy chủ ảnh tạm lỗi (HTTP ${r.status})`, { transient: true, status: r.status });
    if (!r.ok) throw new ImageFetchError(`Không tải được ảnh (HTTP ${r.status})`, { status: r.status });
    const ct = (r.headers.get('content-type') || '').toLowerCase().split(';')[0].trim();
    if (ct && !/^image\/(jpeg|jpg|png|webp)$/.test(ct)) throw new ImageFetchError(`Không phải ảnh JPG/PNG/WEBP (content-type: ${ct})`);
    const len = Number(r.headers.get('content-length') || 0);
    if (len > maxBytes) throw new ImageFetchError(`Ảnh quá lớn (${Math.round(len / 1048576)} MB)`);
    const chunks = []; let total = 0;
    if (r.body?.getReader) {
      const rd = r.body.getReader();
      for (;;) { const { done, value } = await rd.read(); if (done) break; total += value.length; if (total > maxBytes) { try { await rd.cancel(); } catch { /* */ } throw new ImageFetchError('Ảnh quá lớn'); } chunks.push(Buffer.from(value)); }
    } else { const b = Buffer.from(await r.arrayBuffer()); total = b.length; if (total > maxBytes) throw new ImageFetchError('Ảnh quá lớn'); chunks.push(b); }
    const buf = Buffer.concat(chunks);
    const info = sniffImage(buf);
    if (!info) throw new ImageFetchError('Nội dung tải về không phải ảnh JPG/PNG/WEBP hợp lệ');
    return { buf, url: cur, ...info, bytes: buf.length };
  }
  throw new ImageFetchError('Chuyển hướng không hợp lệ khi tải ảnh');
}

// Thử các cỡ ảnh của cùng sản phẩm, chọn bản có độ phân giải cao nhất tải được (giữ nguyên file gốc, không nén/không resize)
export async function fetchBestImage(candidates, opts) {
  let best = null, lastErr = null;
  for (const u of candidates) {
    try { const img = await fetchImage(u, opts); if (!best || img.width * img.height > best.width * best.height) best = img; }
    catch (e) { lastErr = e; }
  }
  if (best) return best;
  throw lastErr || new ImageFetchError('Không có URL ảnh hợp lệ');
}
