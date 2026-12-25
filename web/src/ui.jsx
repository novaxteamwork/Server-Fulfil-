import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from './api.js';
import { driveId } from '../../server/logic.js';

export function Modal({ title, onClose, children, width = 560, footer, testid }) {
  useEffect(() => { const k = e => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return createPortal(
    <div className="modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" style={{ width }} role="dialog" aria-label={title} data-testid={testid}>
        <div className="modal-head"><b>{title}</b><button className="icon-btn" onClick={onClose} aria-label="Đóng">✕</button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>, document.body);
}

// Menu nổi gắn với một phần tử
export function Popover({ anchor, onClose, children }) {
  const [pos, setPos] = useState(null); const ref = useRef(null);
  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect();
    const h = ref.current?.offsetHeight || 200, w = ref.current?.offsetWidth || 220;
    setPos({ left: Math.min(r.left, window.innerWidth - w - 8), top: r.bottom + h > window.innerHeight - 8 ? Math.max(8, r.top - h) : r.bottom + 2 });
  }, [anchor]);
  useEffect(() => {
    const down = e => { if (ref.current && !ref.current.contains(e.target) && !anchor.contains(e.target)) onClose(); };
    const k = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('mousedown', down); window.addEventListener('keydown', k);
    return () => { window.removeEventListener('mousedown', down); window.removeEventListener('keydown', k); };
  }, [anchor, onClose]);
  return createPortal(<div ref={ref} className="popover" style={pos || { visibility: 'hidden', left: 0, top: 0 }} onClick={e => { if (e.target.closest('button')) onClose(); }}>{children}</div>, document.body);
}

export function useToasts() {
  const [toasts, setToasts] = useState([]);
  const notify = (msg, kind = 'ok') => {
    const id = Math.random();
    setToasts(t => [...t.slice(-3), { id, msg, kind }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), kind === 'error' ? 7000 : 3500);
  };
  const view = createPortal(<div className="toasts" data-testid="toasts">{toasts.map(t => <div key={t.id} className={'toast ' + t.kind}>{t.msg}</div>)}</div>, document.body);
  return [notify, view];
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok; }
}

export const openDrive = (url, mode) => {
  const id = driveId(url);
  window.open(id ? `/api/drive/open/${id}` : url, '_blank', 'noopener');
};

export function PdfViewer({ order, mode, onClose, notify }) {
  const [versions, setVersions] = useState([]);
  const [vid, setVid] = useState(null);
  const [showHist, setShowHist] = useState(false);
  useEffect(() => { api.get(`/api/orders/${order.id}/labels`).then(v => { setVersions(v); setVid(v.find(x => x.active)?.id ?? v[0]?.id ?? null); }).catch(e => notify(e.message, 'error')); }, [order.id]); // eslint-disable-line
  const cur = versions.find(v => v.id === vid);
  const link = cur?.drive_link || order.label_url;
  return (
    <Modal title={`Nhãn vận chuyển — STT ${order.stt} · ${order.ma_don || order.acc_name}`} onClose={onClose} width={860} testid="pdf-viewer">
      <div className="pdf-actions">
        <button onClick={() => setShowHist(false)} className={!showHist ? 'primary' : ''}>Xem PDF</button>
        <button onClick={() => openDrive(link, mode)} disabled={!link}>Mở Google Drive</button>
        <button onClick={async () => { await copyText(link); notify('Đã sao chép link nhãn'); }} disabled={!link}>Sao chép link</button>
        <a className="btn" href={vid ? `/api/labels/${vid}/pdf?download=1` : '#'} download>Tải PDF</a>
        <button onClick={() => setShowHist(true)} className={showHist ? 'primary' : ''}>Lịch sử nhãn ({versions.length})</button>
        {cur && <span className="muted small">{cur.filename}</span>}
      </div>
      {showHist ? (
        <table className="simple">
          <thead><tr><th>Phiên bản</th><th>Tên file</th><th>Tracking</th><th>Thời điểm</th><th>Trạng thái</th><th /></tr></thead>
          <tbody>{versions.map(v => (
            <tr key={v.id}><td>V{v.version}</td><td className="mono small">{v.filename}</td><td className="mono small">{v.tracking}</td><td className="small">{new Date(v.created_at).toLocaleString('vi-VN')}</td>
              <td>{v.active ? <span className="badge" style={{ '--c': '#16a34a' }}>Đang dùng</span> : <span className="muted small">Bản cũ (giữ nguyên)</span>}</td>
              <td><button onClick={() => { setVid(v.id); setShowHist(false); }}>Xem</button></td></tr>))}</tbody>
        </table>
      ) : vid ? <iframe className="pdf-frame" title="PDF" src={`/api/labels/${vid}/pdf`} /> : <div className="muted">Chưa có file PDF</div>}
      {mode === 'demo' && <div className="muted small" style={{ marginTop: 6 }}>Demo: link Drive là mô phỏng, “Mở Google Drive” mở file trong Drive mô phỏng cục bộ.</div>}
    </Modal>
  );
}

export function ImagePreview({ value, title, mode, onClose, notify }) {
  const id = driveId(value);
  const [err, setErr] = useState(false);
  return (
    <Modal title={title} onClose={onClose} width={720} testid="image-preview">
      <div className="pdf-actions">
        <button onClick={() => openDrive(value, mode)} disabled={!id}>Mở Google Drive</button>
        <button onClick={() => window.open(value, '_blank', 'noopener')}>Mở link gốc</button>
        <button onClick={async () => { await copyText(value); notify('Đã sao chép link'); }}>Sao chép link</button>
      </div>
      <div className="img-preview">
        {!id ? <div className="muted">Link không phải Google Drive — ứng dụng không tự tải ảnh từ URL bên ngoài.</div>
          : err ? <div className="placeholder-big">🔒<div>Không truy cập được ảnh.<br />File có thể là riêng tư hoặc chưa được cấp quyền cho ứng dụng (scope drive.file).<br />Dùng “Chọn từ Google Drive” hoặc “Tải ảnh lên” để cấp quyền.</div></div>
          : <img src={`/api/drive/thumb/${id}`} alt="" onError={() => setErr(true)} />}
      </div>
      <div className="mono small muted" style={{ wordBreak: 'break-all' }}>{value}</div>
    </Modal>
  );
}
