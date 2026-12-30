// Thành phần dùng chung cho giao diện quản trị Multi-Team (POD Central)
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';

// Bảng màu Team mặc định — thứ tự cố định (không xoay vòng), đã kiểm tra phân biệt màu
export const TEAM_COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
export const SERIES = '#257de0';
// Màu trạng thái (dành riêng, luôn kèm chữ)
export const SYNC = {
  synced: { label: 'Đã đồng bộ', color: '#0aac23' }, pending: { label: 'Đang chờ', color: '#fbb315', dark: true },
  review: { label: 'Cần kiểm tra', color: '#f18a59' }, error: { label: 'Lỗi', color: '#dc3c3d' }, none: { label: 'Chưa đồng bộ', color: '#c7ccd4', dark: true },
};

// ---------- Icon (nét mảnh kiểu Lucide, vẽ tại chỗ — không thêm thư viện) ----------
const P = {
  dashboard: 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z', orders: 'M6 2h9l5 5v15H6zM14 2v6h6M9 13h8M9 17h8', inbox: 'M22 12h-6l-2 3h-4l-2-3H2M5.5 5h13L22 12v7H2v-7z',
  sync: 'M21 12a9 9 0 0 1-15 6.7L3 16M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M3 21v-5h5', alert: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  teams: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8', seller: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
  account: 'M4 4h16v16H4zM9 9h6v6H9z', sheet: 'M4 3h16v18H4zM4 9h16M4 15h16M10 3v18', drive: 'M8 3h8l6 11-4 7H6l-4-7zM2 14h20M8 3l6 11', mail: 'M4 4h16v16H4zM22 6l-10 7L2 6',
  log: 'M4 6h16M4 12h16M4 18h10', settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  bell: 'M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0', refresh: 'M23 4v6h-6M1 20v-6h6M3.5 9a9 9 0 0 1 14.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0 0 20.5 15',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16M21 21l-4.3-4.3', menu: 'M3 12h18M3 6h18M3 18h18', x: 'M18 6 6 18M6 6l12 12', plus: 'M12 5v14M5 12h14', ext: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3',
  legacy: 'M3 3h18v18H3zM3 9h18M9 21V9', user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8', check: 'M20 6 9 17l-5-5', dot: 'M12 12h.01',
};
export function Icon({ name, size = 16, className = '' }) {
  return <svg className={'ico ' + className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[name] || P.dot} /></svg>;
}

// ---------- Định dạng ----------
export const money = v => (v === null || v === undefined ? '—' : '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
export const num = v => (v === null || v === undefined ? '—' : Number(v).toLocaleString('vi-VN'));
export const pct = v => (v === null || v === undefined ? '—' : `${v}%`);
export function when(iso) { if (!iso) return '—'; const d = new Date(iso); if (isNaN(d)) return iso; return d.toLocaleString('vi-VN', { hour12: false, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); }
export const dmy = s => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10).split('-').reverse().join('/') : s || '—');

// ---------- Dữ liệu ----------
export function useData(url, deps = []) {
  const [data, setData] = useState(null); const [err, setErr] = useState(null); const [loading, setLoading] = useState(false);
  const load = useCallback(() => { if (!url) return Promise.resolve(); setLoading(true); return api.get(url).then(d => { setData(d); setErr(null); }).catch(e => setErr(e.message)).finally(() => setLoading(false)); }, [url]); // eslint-disable-line
  useEffect(() => { load(); }, [load, ...deps]); // eslint-disable-line
  return { data, err, loading, reload: load, setData };
}
export const qs = o => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

// ---------- Hiển thị ----------
export function TeamTag({ code, name, color }) {
  if (!code && !name) return <span className="tag muted">Chưa phân Team</span>;
  return <span className="tag"><i className="sw" style={{ background: color || '#94a3b8' }} />{code || name}</span>;
}
export function SyncBadge({ s }) { const x = SYNC[s] || SYNC.none; return <span className="sbadge"><i className="sw" style={{ background: x.color }} />{x.label}</span>; }
export function StatusChip({ kind = 'neutral', children }) { return <span className={'chip ' + kind}>{children}</span>; }
export function Kpi({ label, value, prev, hint, kind, testid }) {
  let delta = null;
  if (prev !== undefined && prev !== null && typeof value === 'number' && prev > 0) { const d = Math.round(((value - prev) / prev) * 1000) / 10; delta = <span className={'delta ' + (d >= 0 ? 'up' : 'down')}>{d >= 0 ? '▲' : '▼'} {Math.abs(d)}%</span>; }
  return <div className={'kpi ' + (kind || '')} data-testid={testid}><div className="kpi-l">{label}</div><div className="kpi-v">{value === null || value === undefined ? '—' : value}</div><div className="kpi-h">{delta}{delta && hint ? ' ' : ''}{hint && <span className="muted">{hint}</span>}</div></div>;
}
export function Card({ title, extra, children, className = '', testid }) {
  return <section className={'card ' + className} data-testid={testid}>{(title || extra) && <header className="card-h"><h3>{title}</h3><div className="grow" />{extra}</header>}<div className="card-b">{children}</div></section>;
}
export function Empty({ children = 'Chưa có dữ liệu' }) { return <div className="empty">{children}</div>; }

// ---------- Biểu đồ (SVG, một trục, nét mảnh, có tooltip khi rê chuột) ----------
function Tip({ tip }) { return tip ? createPortal(<div className="ctip" style={{ left: tip.x + 12, top: tip.y + 12 }}>{tip.html}</div>, document.body) : null; }
export function BarChart({ data, value, label, fmt = num, color = SERIES, height = 180, testid }) {
  const [tip, setTip] = useState(null); const ref = useRef(null); const [w, setW] = useState(600);
  useEffect(() => { const ro = new ResizeObserver(e => setW(e[0].contentRect.width)); if (ref.current) ro.observe(ref.current); return () => ro.disconnect(); }, []);
  if (!data?.length) return <Empty />;
  const max = Math.max(1, ...data.map(value)); const L = 40, B = 22, T = 8; const iw = Math.max(50, w - L - 6), ih = height - B - T;
  const bw = iw / data.length; const barW = Math.max(2, Math.min(28, bw - 2));
  const ticks = [0, 0.5, 1].map(f => max * f);
  const every = Math.ceil(data.length / Math.max(1, Math.floor(iw / 56)));
  return <div ref={ref} className="chart" data-testid={testid}>
    <svg width={w} height={height} role="img">
      {ticks.map((t, i) => { const y = T + ih - (t / max) * ih; return <g key={i}><line x1={L} x2={L + iw} y1={y} y2={y} className="grid" /><text x={L - 6} y={y + 4} className="axis" textAnchor="end">{fmt(Math.round(t * 100) / 100).replace('$', '')}</text></g>; })}
      {data.map((d, i) => { const v = value(d); const h = (v / max) * ih; const x = L + i * bw + (bw - barW) / 2;
        return <g key={i} onMouseMove={e => setTip({ x: e.clientX, y: e.clientY, html: <><b>{label(d)}</b><br />{fmt(v)}</> })} onMouseLeave={() => setTip(null)}>
          <rect x={L + i * bw} y={T} width={bw} height={ih} fill="transparent" />
          {v > 0 && <path d={`M${x},${T + ih} v${-Math.max(0, h - 3)} q0,-3 3,-3 h${barW - 6} q3,0 3,3 v${Math.max(0, h - 3)} z`} fill={color} />}
          {i % every === 0 && <text x={L + i * bw + bw / 2} y={height - 6} className="axis" textAnchor="middle">{label(d)}</text>}
        </g>; })}
    </svg><Tip tip={tip} /></div>;
}
// Thanh ngang theo Team: màu đi theo Team (không theo thứ hạng), nhãn chữ bằng mực chữ
export function HBars({ rows, value, fmt = num, testid }) {
  if (!rows?.length) return <Empty />;
  const max = Math.max(1, ...rows.map(value));
  return <div className="hbars" data-testid={testid}>{rows.map(r => <div key={r.id + r.code} className="hb-row" title={`${r.name}: ${fmt(value(r))}`}>
    <span className="hb-l"><i className="sw" style={{ background: r.color }} />{r.code}</span>
    <span className="hb-t"><span className="hb-b" style={{ width: `${(value(r) / max) * 100}%`, background: r.color }} /></span>
    <span className="hb-v num">{fmt(value(r))}</span></div>)}</div>;
}
export function StatusStack({ counts, testid }) {
  const keys = ['synced', 'pending', 'review', 'error', 'none']; const total = keys.reduce((s, k) => s + (counts[k] || 0), 0);
  if (!total) return <Empty />;
  return <div data-testid={testid}>
    <div className="stack">{keys.filter(k => counts[k]).map(k => <span key={k} title={`${SYNC[k].label}: ${counts[k]}`} style={{ flex: counts[k], background: SYNC[k].color }} />)}</div>
    <div className="legend">{keys.map(k => <span key={k}><i className="sw" style={{ background: SYNC[k].color }} />{SYNC[k].label} <b>{num(counts[k] || 0)}</b> <span className="muted">({Math.round(((counts[k] || 0) * 100) / total)}%)</span></span>)}</div>
  </div>;
}

// ---------- Side drawer ----------
export function Drawer({ title, onClose, children, footer, width = 560, testid }) {
  useEffect(() => { const k = e => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return createPortal(<div className="drawer-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <aside className="drawer" style={{ width }} role="dialog" aria-label={title} data-testid={testid}>
      <header className="drawer-h"><b>{title}</b><div className="grow" /><button className="icon-btn" onClick={onClose} aria-label="Đóng"><Icon name="x" /></button></header>
      <div className="drawer-b">{children}</div>{footer && <footer className="drawer-f">{footer}</footer>}
    </aside></div>, document.body);
}
export function Field({ label, hint, children, wide }) { return <label className={'field' + (wide ? ' wide' : '')}><span className="field-l">{label}</span>{children}{hint && <span className="field-h">{hint}</span>}</label>; }
export function Toggle({ checked, onChange, label, disabled, testid }) {
  return <label className={'toggle' + (disabled ? ' dis' : '')} data-testid={testid}><input type="checkbox" checked={!!checked} disabled={disabled} onChange={e => onChange(e.target.checked)} /><span className="tg" />{label}</label>;
}
export function Steps({ steps }) { return <ul className="steps">{(steps || []).map((s, i) => <li key={i} className={s.ok ? 'ok' : 'bad'}>{s.ok ? '✓' : '✗'} <b>{s.name}</b>{s.detail ? <span className="muted"> — {s.detail}</span> : null}</li>)}</ul>; }
export const RANGES = [['today', 'Hôm nay'], ['yesterday', 'Hôm qua'], ['7d', '7 ngày gần nhất'], ['30d', '30 ngày gần nhất'], ['this_month', 'Tháng này'], ['last_month', 'Tháng trước'], ['custom', 'Tùy chỉnh']];
export function Pager({ page, size, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / size));
  return <div className="pager"><span className="muted">{num(total)} dòng</span><div className="grow" />
    <button className="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>‹ Trước</button><span>Trang {page}/{pages}</span><button className="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Sau ›</button></div>;
}
