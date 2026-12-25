// Trích xuất ẢNH SẢN PHẨM trong email Poshmark (nhãn vận chuyển).
// Không lấy "ảnh đầu tiên": ảnh chỉ được nhận khi đứng NGAY TRƯỚC "<Tên sản phẩm> Size: <size> $<giá>" trong khối
// đơn (Order Number … Tracking Number … [ảnh] tên · Size · giá … Your Earnings), và alt (nếu có) phải khớp tên sản phẩm.
// Logo, avatar, pixel theo dõi, banner, icon… không đứng cạnh tên/size/giá nên bị loại; nguồn ảnh còn phải thuộc CDN Poshmark.

const b64 = s => Buffer.from(String(s || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');

// CDN ảnh bài đăng của Poshmark (đã kiểm tra trên email thật: https://di2ponv0v5otw.cloudfront.net/posts/YYYY/MM/DD/<post>/m_<id>.jpg)
export const TRUSTED_IMAGE_HOSTS = ['di2ponv0v5otw.cloudfront.net'];
export function isTrustedImageUrl(u) {
  let url; try { url = new URL(u); } catch { return false; }
  return url.protocol === 'https:' && !url.username && !url.password && (url.port === '' || url.port === '443')
    && TRUSTED_IMAGE_HOSTS.includes(url.hostname.toLowerCase()) && /^\/posts\//.test(url.pathname);
}

// ---- Cây MIME (Gmail API format=full): HTML (kể cả email chuyển tiếp/lồng nhiều tầng) + ảnh CID/đính kèm ----
export function walkPayload(payload) {
  const html = []; const text = []; const images = [];
  const walk = p => {
    if (!p) return;
    const h = Object.fromEntries((p.headers || []).map(x => [x.name.toLowerCase(), x.value]));
    const mime = (p.mimeType || '').toLowerCase();
    if (mime === 'text/html' && p.body?.data) html.push(b64(p.body.data).toString('utf8'));
    else if (mime === 'text/plain' && p.body?.data) text.push(b64(p.body.data).toString('utf8'));
    else if (mime === 'message/rfc822' && p.body?.data && !p.parts) { /* email đính kèm dạng thô: Gmail thường đã tách sẵn thành parts */ }
    if (mime.startsWith('image/')) {
      const cid = (h['content-id'] || '').replace(/^<|>$/g, '').trim();
      images.push({ cid, filename: p.filename || '', mime, attachmentId: p.body?.attachmentId || null, data: p.body?.data ? b64(p.body.data) : null, size: p.body?.size || 0, disposition: h['content-disposition'] || '' });
    }
    (p.parts || []).forEach(walk);
  };
  walk(payload);
  return { html, text, images };
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
export function decodeEntities(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
    return ENT[e.toLowerCase()] ?? m;
  });
}
const attr = (tag, name) => { const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')); return m ? decodeEntities(m[2] ?? m[3] ?? m[4] ?? '') : null; };
export const normTitle = s => decodeEntities(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
export const itemKey = (title, size) => `${normTitle(title)}|${normTitle(size).replace(/\s+sku\b.*$/, '')}`;

// srcset → danh sách {url, w}
function parseSrcset(s) {
  return String(s || '').split(/,\s+(?=\S)/).map(x => { const [u, d] = x.trim().split(/\s+/); const w = d && /^\d+w$/.test(d) ? Number(d.slice(0, -1)) : d && /^[\d.]+x$/.test(d) ? Math.round(parseFloat(d) * 1000) : 0; return u ? { url: decodeEntities(u), w } : null; }).filter(Boolean);
}

// HTML → chuỗi chữ có đánh dấu vị trí ảnh: "\u0001<n>\u0001"
function tokenize(html) {
  const imgs = [];
  let s = String(html || '').replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<img\b[^>]*>/gi, tag => {
    imgs.push({ src: attr(tag, 'src') || '', srcset: parseSrcset(attr(tag, 'srcset')), alt: attr(tag, 'alt') || '', width: Number(attr(tag, 'width')) || 0, height: Number(attr(tag, 'height')) || 0 });
    return ` \u0001${imgs.length - 1}\u0001 `;
  });
  s = decodeEntities(s.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/[ \t\r\n ]+/g, ' ');
  return { text: s, imgs };
}

const TRK_RE = /Tracking\s*(?:Number|#)?\s*:?\s*([0-9A-Z]{12,34})/i;
const ITEM_RE = /((?:\u0001\d+\u0001\s*)*)([^\u0001$]{2,200}?)\s+Size:\s*([^\u0001$]{1,40}?)\s+\$\s?\d[\d,]*(?:\.\d{2})?/g;

// Kết quả: [{ orderNumber, buyer, tracking, items: [{ title, size, key, image: {kind, url|cid, candidates, alt} | null, warning }] }]
export function extractProductImages(html) {
  const out = [];
  for (const h of [].concat(html || [])) {
    const { text, imgs } = tokenize(h);
    const starts = [...text.matchAll(/Order\s*(?:Number|ID|#)\s*:?\s*#?\s*([A-Za-z0-9]{12,32})/gi)];
    starts.forEach((m, i) => {
      const seg = text.slice(m.index, i + 1 < starts.length ? starts[i + 1].index : text.length);
      const trk = seg.match(TRK_RE);
      const buyer = seg.match(/\bBuyer\b[^@]{0,60}?@([A-Za-z0-9_.\-]{2,40})/i);
      const tPos = trk ? seg.indexOf(trk[0]) + trk[0].length : seg.search(/Order\s*Date[^\u0001]{0,40}\d{4}/i);
      const ePos = seg.search(/Your\s+Earnings/i);
      const part = seg.slice(Math.max(0, tPos), ePos > tPos ? ePos : seg.length);
      const items = [];
      for (const x of part.matchAll(ITEM_RE)) {
        const markers = [...x[1].matchAll(/\u0001(\d+)\u0001/g)].map(y => imgs[Number(y[1])]);
        const title = x[2].trim(); const size = x[3].trim();
        const it = { title, size, key: itemKey(title, size), image: null, warning: null };
        if (!markers.length) it.warning = 'Không có ảnh đứng cạnh tên sản phẩm';
        else if (markers.length > 1) it.warning = 'Nhiều ảnh cạnh cùng một sản phẩm — không chắc chắn';
        else {
          const im = markers[0];
          const altOk = !im.alt || normTitle(im.alt) === normTitle(title) || normTitle(title).startsWith(normTitle(im.alt)) || normTitle(im.alt).startsWith(normTitle(title));
          if (!altOk) it.warning = 'Mô tả ảnh (alt) không khớp tên sản phẩm — không gán';
          else if (/^cid:/i.test(im.src)) it.image = { kind: 'cid', cid: decodeURIComponent(im.src.slice(4)).replace(/^<|>$/g, ''), alt: im.alt };
          else {
            const urls = [im.src, ...im.srcset.sort((a, b) => b.w - a.w).map(y => y.url)].map(u => (u.startsWith('//') ? 'https:' + u : u));
            const trusted = [...new Set(urls)].filter(isTrustedImageUrl);
            if (trusted.length) it.image = { kind: 'remote', url: trusted[0], candidates: candidateUrls(trusted), alt: im.alt };
            else it.warning = 'Nguồn ảnh không thuộc CDN Poshmark tin cậy (hoặc không phải HTTPS) — không tải';
          }
        }
        items.push(it);
      }
      if (trk || buyer || items.length) out.push({ orderNumber: m[1], buyer: buyer ? buyer[1].replace(/\.+$/, '') : '', tracking: trk ? trk[1] : '', items });
    });
  }
  const seen = new Set();
  return out.filter(b => (seen.has(b.orderNumber) ? false : seen.add(b.orderNumber)));
}

// Ảnh Poshmark có nhiều cỡ cùng tên: s_ (nhỏ) < m_ (trong email) < gốc < l_ (lớn nhất). Thử từ lớn tới nhỏ; luôn giữ URL gốc.
export function candidateUrls(urls) {
  const out = [];
  for (const u of urls) {
    const m = u.match(/^(https:\/\/[^/]+\/posts\/.+\/)(?:[sml]_)?([A-Za-z0-9]+\.(?:jpe?g|png|webp))(\?.*)?$/i);
    if (m) out.push(`${m[1]}l_${m[2]}`, `${m[1]}${m[2]}`);
    out.push(u);
  }
  return [...new Set(out)].filter(isTrustedImageUrl);
}
