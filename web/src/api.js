// Gọi API backend. Mọi request ghi dữ liệu gửi kèm header bảo mật x-pod-client.
async function req(method, url, body, isForm) {
  const opts = { method, headers: { 'x-pod-client': '1' } };
  if (body !== undefined) {
    if (isForm) opts.body = body;
    else { opts.headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
  }
  const r = await fetch(url, opts);
  const ct = r.headers.get('content-type') || '';
  if (!r.ok) {
    let msg = `Lỗi ${r.status}`;
    if (ct.includes('json')) { const j = await r.json().catch(() => ({})); msg = j.error || msg; }
    throw new Error(msg);
  }
  if (ct.includes('json')) return r.json();
  return r;
}
export const api = {
  get: url => req('GET', url),
  post: (url, body) => req('POST', url, body ?? {}),
  put: (url, body) => req('PUT', url, body),
  patch: (url, body) => req('PATCH', url, body),
  del: url => req('DELETE', url),
  form: (url, fd) => req('POST', url, fd, true),
  async download(url, body, fallbackName) {
    const r = await req('POST', url, body);
    const blob = await r.blob();
    const cd = r.headers.get('content-disposition') || '';
    const name = (cd.match(/filename="([^"]+)"/) || [])[1] || fallbackName;
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    return name;
  },
};
