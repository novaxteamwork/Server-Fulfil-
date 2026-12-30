// Đồng bộ trang Order → Google Sheets "Poshmark US T12": thanh trạng thái, xem trước, cấu hình (Settings)
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { Modal } from './ui.jsx';

export const T12_COLOR = { 'Chưa đồng bộ': '#9ca3af', 'Đang chờ': '#3b82f6', 'Đang đồng bộ': '#0ea5e9', 'Đã đồng bộ': '#16a34a', 'Lỗi đồng bộ': '#dc2626', 'Trùng đơn': '#7c3aed', 'Cần kiểm tra': '#f59e0b', 'Label cập nhật': '#ea580c' };
const CAT = { write: ['Ghi', '#166534', '#dcfce7'], keep: ['Giữ nguyên', '#374151', '#f3f4f6'], protected: ['Bảo vệ', '#7c2d12', '#ffedd5'], locked: ['Vùng khoá', '#7c2d12', '#fef3c7'], formula: ['Công thức', '#374151', '#f3f4f6'],
  skip: ['Bỏ qua', '#6b7280', '#fff'], missing: ['Thiếu', '#92400e', '#fffbeb'], review: ['Cần kiểm tra', '#991b1b', '#fee2e2'], conflict: ['Không trống', '#991b1b', '#fee2e2'] };

export function useT12(intervalMs = 5000) {
  const [t, setT] = useState(null);
  const load = useCallback(async () => { try { setT(await api.get('/api/t12/state')); } catch { /* bỏ qua */ } }, []);
  useEffect(() => { load(); const busy = t && (t.stats.pending || t.stats.writing); const h = setInterval(load, busy ? 2000 : intervalMs); return () => clearInterval(h); }, [load, intervalMs, t?.stats.pending, t?.stats.writing]); // eslint-disable-line
  return [t, load];
}

// Thanh công cụ trên trang Order
export function T12Bar({ t, reload, selectedIds, notify, onPreview }) {
  if (!t) return null;
  const s = t.stats; const cfg = t.cfg;
  const toggleAuto = async () => {
    if (!cfg.auto_sync && !confirm(`Bật Auto Sync cho Poshmark US T12?\n\nChỉ đơn MỚI nhận sau thời điểm bật mới được tự ghi lên Sheet. Đơn cũ không bị đồng bộ tự động.${cfg.activated_at ? `\n(Mốc kích hoạt giữ nguyên: ${new Date(cfg.activated_at).toLocaleString('vi-VN')})` : ''}`)) return;
    try { await api.post('/api/t12/settings', { auto_sync: !cfg.auto_sync }); await reload(); notify(cfg.auto_sync ? 'Đã tắt Auto Sync (Poshmark US T12)' : 'Đã bật Auto Sync (Poshmark US T12)'); } catch (e) { notify(e.message, 'error'); }
  };
  const retry = async () => { try { const r = await api.post('/api/t12/retry-failed'); notify(r.queued ? `Đã đưa ${r.queued} đơn lỗi vào hàng chờ` : 'Không có đơn lỗi'); reload(); } catch (e) { notify(e.message, 'error'); } };
  return (
    <div className="t12bar" data-testid="t12-bar">
      <b title={`${cfg.sheet_name} (GID ${cfg.gid})`}>Google Sheets · {cfg.sheet_name}{t.demo ? ' (giả lập)' : ''}</b>
      <span className="dot" style={{ '--c': T12_COLOR['Đã đồng bộ'] }}>Đã đồng bộ <b>{s.synced}</b></span>
      <span className="dot" style={{ '--c': T12_COLOR['Đang chờ'] }}>Đang chờ <b>{s.pending + s.writing}</b></span>
      <span className="dot" style={{ '--c': T12_COLOR['Lỗi đồng bộ'] }}>Lỗi <b>{s.error}</b></span>
      <span className="dot" style={{ '--c': T12_COLOR['Trùng đơn'] }}>Trùng <b>{s.duplicate}</b></span>
      {s.review > 0 && <span className="dot" style={{ '--c': T12_COLOR['Cần kiểm tra'] }}>Cần kiểm tra <b>{s.review}</b></span>}
      {s.label_updated > 0 && <span className="dot" style={{ '--c': T12_COLOR['Label cập nhật'] }}>Label cập nhật <b>{s.label_updated}</b></span>}
      <div className="sep" />
      <button className="sm" onClick={() => selectedIds.length ? onPreview({ orderIds: selectedIds }) : notify('Chọn đơn bằng cách bấm cột STT', 'warn')} data-testid="t12-sync-selected">Đồng bộ đơn đã chọn{selectedIds.length ? ` (${selectedIds.length})` : ''}</button>
      <button className="sm" onClick={() => onPreview({ scope: 'unsent' })} data-testid="t12-sync-unsent">Đồng bộ đơn chưa gửi</button>
      <button className="sm" onClick={retry} disabled={!s.error}>Thử lại đơn lỗi</button>
      <button className="sm" onClick={() => window.open(t.sheetUrl, '_blank', 'noopener')}>Mở Google Sheets</button>
      <label className="sm toggle" title={cfg.activated_at ? `Mốc kích hoạt: ${new Date(cfg.activated_at).toLocaleString('vi-VN')}` : 'Chưa kích hoạt lần nào'}>
        <input type="checkbox" checked={!!cfg.auto_sync} onChange={toggleAuto} data-testid="t12-auto" /> Auto Sync
      </label>
      {(s.pending + s.writing) > 0 && <span className="muted small">⏳ đang xử lý hàng chờ…</span>}
    </div>
  );
}

// Xem trước dữ liệu + xác nhận ghi
export function T12PreviewModal({ req, onClose, notify, onDone }) {
  const [data, setData] = useState(null); const [err, setErr] = useState(null); const [open, setOpen] = useState(null); const [busy, setBusy] = useState(false);
  useEffect(() => { api.post('/api/t12/preview', req).then(d => { setData(d); const f = d.plans.find(p => p.row && !p.blocking.length); setOpen(f?.orderId ?? null); }).catch(e => setErr(e.message)); }, []); // eslint-disable-line
  const ready = data ? data.plans.filter(p => !p.skip && !p.blocking.length && p.row) : [];
  const confirmSync = async () => {
    setBusy(true);
    try { const r = await api.post('/api/t12/sync', { orderIds: ready.map(p => p.orderId) }); notify(`Đã đưa ${r.queued} đơn vào hàng chờ ghi Poshmark US T12`); onDone(); onClose(); }
    catch (e) { notify(e.message, 'error'); setBusy(false); }
  };
  const d = data?.destination;
  return (
    <Modal title="Xem trước dữ liệu — Poshmark US T12" onClose={onClose} width={1040} testid="t12-preview"
      footer={<>
        <span className="muted small grow">{data ? `${ready.length} đơn sẵn sàng ghi · ${data.plans.length - ready.length} đơn không ghi` : ''}</span>
        <button onClick={onClose}>Đóng</button>
        <button className="primary" disabled={!ready.length || busy} onClick={confirmSync} data-testid="t12-confirm">Xác nhận đồng bộ {ready.length || ''} đơn</button>
      </>}>
      {err && <div className="err-box">{err}</div>}
      {!data && !err && <div className="loading">Đang đọc Google Sheets (chỉ đọc)…</div>}
      {d && <div className="t12-dest">
        <div><b>Nơi ghi:</b> {d.title} → <b>{d.sheet}</b> (GID {d.gid}) · <a href={data.sheetUrl} target="_blank" rel="noopener noreferrer">Mở Google Sheets</a></div>
        <div className="muted small">Dòng có đơn cuối cùng: {d.lastData ?? '—'} · Dòng mẫu FDX tiếp theo: <b>{d.nextRow ?? 'không còn'}</b> · Còn {d.templatesLeft >= 500 ? '≥500' : d.templatesLeft} dòng mẫu · Cột bảo vệ (không bao giờ ghi): D, H, N, Y, AD, AE{d.locked?.length ? ` · Vùng khoá trên Sheet (tài khoản không có quyền sửa): ${d.locked.sort().join(', ')}` : ''}</div>
      </div>}
      {data && <table className="t12-plans">
        <thead><tr><th>STT</th><th>Tên acc</th><th>ID Cus.</th><th>Dòng dự kiến</th><th>Kết quả</th></tr></thead>
        <tbody>{data.plans.map(p => {
          const st = p.skip ? ['Đã đồng bộ', 'Đã đồng bộ'] : p.blocking.length ? [{ duplicate: 'Trùng đơn', review: 'Cần kiểm tra', retarget: 'Đang chờ' }[p.kind] || 'Lỗi đồng bộ', p.blocking.join(' · ')] : ['Sẵn sàng', [p.missing.length ? `Seller điền: ${p.missing.join(', ')}` : 'Đủ dữ liệu', ...p.warnings].join(' · ')];
          return <React.Fragment key={p.orderId}>
            <tr className={open === p.orderId ? 'on' : ''} onClick={() => setOpen(open === p.orderId ? null : p.orderId)} style={{ cursor: p.cells.length ? 'pointer' : 'default' }}>
              <td>{p.stt}</td><td>{p.acc}</td><td>{p.buyer}</td><td>{p.row ?? '—'}</td>
              <td><span className="badge" style={{ '--c': T12_COLOR[st[0]] || '#16a34a' }}>{st[0]}</span> <span className="small">{st[1]}</span></td>
            </tr>
            {open === p.orderId && p.cells.length > 0 && <tr><td colSpan={5} style={{ padding: 0 }}>
              <table className="t12-cells" data-testid="t12-cells"><thead><tr><th>Cột</th><th>Tên cột</th><th>Giá trị hiện tại</th><th>Giá trị dự kiến ghi</th><th>Xử lý</th></tr></thead>
                <tbody>{p.cells.map(c => { const [lb, fg, bg] = CAT[c.category] || [c.category, '#000', '#fff']; return (
                  <tr key={c.letter} style={{ background: bg }}><td><b>{c.letter}</b></td><td>{c.title}</td><td className="small mono">{String(c.existing || '').slice(0, 60)}</td>
                    <td className="mono">{c.category === 'write' ? (c.link ? <a href={c.link} target="_blank" rel="noopener noreferrer" style={{ color: '#1155cc', textDecoration: 'underline', wordBreak: 'break-all' }}>{c.display}</a> : c.display) : c.category === 'keep' ? c.display : ''}</td>
                    <td style={{ color: fg }}><b>{lb}</b>{c.note ? <span className="small"> · {c.note}</span> : ''}</td></tr>); })}</tbody></table>
            </td></tr>}
          </React.Fragment>;
        })}</tbody>
      </table>}
    </Modal>
  );
}

// Phần "Google Sheets - Order" trong Settings
export function T12Settings({ notify }) {
  const [t, reload] = useT12(8000);
  const [form, setForm] = useState(null); const [test, setTest] = useState(null); const [ins, setIns] = useState(null); const [busy, setBusy] = useState(''); const [preview, setPreview] = useState(null);
  useEffect(() => { if (t && !form) setForm({ url: `https://docs.google.com/spreadsheets/d/${t.cfg.spreadsheet_id}/edit?gid=${t.cfg.gid}#gid=${t.cfg.gid}`, id: t.cfg.spreadsheet_id, name: t.cfg.sheet_name, gid: t.cfg.gid }); }, [t]); // eslint-disable-line
  if (!t || !form) return <section><h3>Google Sheets - Order</h3><div className="loading">Đang tải…</div></section>;
  const cfg = t.cfg; const s = t.stats;
  const run = async (name, fn) => { setBusy(name); try { await fn(); } catch (e) { notify(e.message, 'error'); } finally { setBusy(''); } };
  const fmt = v => (v ? new Date(v).toLocaleString('vi-VN') : '—');
  return (
    <section data-testid="t12-settings">
      <h3>Google Sheets - Order</h3>
      <p className="muted small">Đồng bộ một chiều trang Order → <b>Poshmark US T12</b>. Độc lập với Order 2027 → SAN PM. Không bao giờ ghi các cột D (Team), H, N, Y, AD, AE. Q = URL Drive đầy đủ của label PDF, U = URL Drive Mockup MT (AD tự hiển thị ảnh), C = ngày d/m/yyyy.</p>
      <div className="form-grid">
        <label>Tài khoản Google</label><div>{t.demo ? 'Demo (bảng giả lập)' : t.google.connected ? <>{t.google.email || 'Đã kết nối'} {t.google.sheetsScope ? '' : <span className="err-text">— chưa cấp quyền Google Sheets</span>}</> : <span className="err-text">Chưa kết nối</span>}</div>
        <label>Spreadsheet URL</label><input value={form.url} disabled={t.demo} onChange={e => setForm({ ...form, url: e.target.value })} />
        <label>Spreadsheet ID</label><input value={form.id} disabled={t.demo} onChange={e => setForm({ ...form, id: e.target.value })} />
        <label>Worksheet Name</label><input value={form.name} disabled={t.demo} onChange={e => setForm({ ...form, name: e.target.value })} />
        <label>Worksheet GID</label><input value={form.gid} disabled={t.demo} onChange={e => setForm({ ...form, gid: e.target.value })} />
        <label>Trạng thái kết nối</label><div>{cfg.last_check ? `${cfg.last_check.ok ? '✓ OK' : '✗ Lỗi'} (${fmt(cfg.last_check.at)})` : 'Chưa kiểm tra'}</div>
        <label>Auto Sync</label><div><label className="toggle"><input type="checkbox" checked={!!cfg.auto_sync} onChange={() => run('auto', async () => { if (!cfg.auto_sync && !confirm('Bật Auto Sync? Chỉ đơn MỚI sau thời điểm bật được tự ghi lên Poshmark US T12.')) return; await api.post('/api/t12/settings', { auto_sync: !cfg.auto_sync }); reload(); })} data-testid="t12-settings-auto" /> {cfg.auto_sync ? 'Đang bật' : 'Đang tắt — chờ bạn kích hoạt'}</label></div>
        <label>Chỉ đơn mới</label><div>Luôn bật — không tự đồng bộ đơn lịch sử</div>
        <label>Mốc kích hoạt</label><div>{fmt(cfg.activated_at)}</div>
        <label>Lần đồng bộ thành công gần nhất</label><div>{fmt(cfg.last_success_at)}</div>
        <label>Đơn đang chờ / lỗi</label><div>{s.pending + s.writing} / {s.error} · Đã đồng bộ {s.synced} · Trùng {s.duplicate} · Cần kiểm tra {s.review}</div>
        <label>Lỗi gần nhất</label><div className={cfg.last_error ? 'err-text' : ''}>{cfg.last_error || '—'}</div>
      </div>
      <div className="row-gap">
        <button disabled={!!busy} onClick={() => run('test', async () => { setTest(await api.post('/api/t12/test')); reload(); })}>{busy === 'test' ? 'Đang kiểm tra…' : 'Kiểm tra kết nối'}</button>
        <button disabled={!!busy} onClick={() => run('ins', async () => setIns(await api.post('/api/t12/inspect')))}>{busy === 'ins' ? 'Đang đọc…' : 'Đọc cấu trúc Sheet'}</button>
        <button disabled={!!busy} onClick={() => setPreview({ scope: 'unsent' })}>Xem trước dữ liệu</button>
        <button disabled={!!busy} onClick={() => setPreview({ scope: 'unsent' })}>Đồng bộ đơn đã chọn</button>
        <button disabled={!!busy || !s.error} onClick={() => run('retry', async () => { const r = await api.post('/api/t12/retry-failed'); notify(`Đã đưa ${r.queued} đơn lỗi vào hàng chờ`); reload(); })}>Thử lại đơn lỗi</button>
        <button onClick={() => window.open(t.sheetUrl, '_blank', 'noopener')}>Mở Google Sheets</button>
        <button className="primary" disabled={!!busy || t.demo} onClick={() => run('save', async () => { await api.post('/api/t12/settings', { spreadsheet_url: form.url, spreadsheet_id: form.id, sheet_name: form.name, gid: form.gid }); notify('Đã lưu cấu hình Google Sheets - Order'); reload(); })}>Lưu cấu hình</button>
      </div>
      {test && <ul className="steps">{test.steps.map((x, i) => <li key={i} className={x.ok ? 'ok' : 'bad'}>{x.ok ? '✓' : '✗'} {x.name}{x.detail ? ` — ${x.detail}` : ''}</li>)}</ul>}
      {ins && <div className="t12-inspect small">
        <div><b>{ins.spreadsheet}</b> → <b>{ins.sheet}</b> (GID {ins.gid}) · {ins.rowCount} dòng · cố định {ins.frozen[0]} dòng, {ins.frozen[1]} cột · {ins.merges} vùng gộp ô</div>
        <div>Tiêu đề: {ins.headerMismatch.length ? <span className="err-text">{ins.headerMismatch.join('; ')}</span> : '✓ khớp 34 cột A:AH'}</div>
        <div>Dòng có đơn cuối: <b>{ins.lastData}</b> · Dòng mẫu FDX tiếp theo: <b>{ins.nextRow ?? 'KHÔNG CÒN'}</b> · Còn {ins.templatesLeft >= 500 ? '≥500' : ins.templatesLeft} dòng mẫu</div>
        <div>Cột ứng dụng được ghi: {ins.writable.join(', ')}</div>
        <div>Cột bảo vệ (không ghi): {ins.protectedColumns.join(', ')}{ins.locked.length ? ` · Vùng khoá trên Sheet (tài khoản không có quyền sửa): ${[...ins.locked].sort().join(', ')}` : ''}</div>
        {Object.entries(ins.dropdowns).map(([L, list]) => <div key={L}>Dropdown {L}: {list.join(' | ')}</div>)}
      </div>}
      <T12Repair notify={notify} />
      {preview && <T12PreviewModal req={preview} onClose={() => setPreview(null)} notify={notify} onDone={reload} />}
    </section>
  );
}
export { useRef };

// Sửa một lần các đơn đã đồng bộ theo định dạng cũ: Q "PDF" → URL đầy đủ, C → định dạng ngày, U trống → URL Mockup MT
export function T12Repair({ notify }) {
  const [pv, setPv] = useState(null); const [sel, setSel] = useState(new Set()); const [busy, setBusy] = useState(''); const [res, setRes] = useState(null);
  const load = async () => { setBusy('pv'); setRes(null); try { const r = await api.post('/api/t12/repair/preview'); setPv(r); setSel(new Set(r.items.filter(x => x.verified && x.changes.length).map(x => x.orderId))); } catch (e) { notify(e.message, 'error'); } finally { setBusy(''); } };
  const apply = async () => {
    const ids = [...sel]; if (!ids.length) return;
    if (!confirm(`Sửa ${ids.length} đơn trên Google Sheets "Poshmark US T12"?\nChỉ ghi các ô C (định dạng ngày), Q (URL label), U (Mockup MT nếu trống) đã xem trước. Giá trị cũ được sao lưu.`)) return;
    setBusy('apply'); try { const r = await api.post('/api/t12/repair/apply', { orderIds: ids, confirm: true }); setRes(r); notify(r.ok ? `Đã sửa ${r.items.length} đơn` : (r.message || 'Có đơn đọc lại không khớp — xem chi tiết'), r.ok ? undefined : 'error'); setPv(null); } catch (e) { notify(e.message, 'error'); } finally { setBusy(''); }
  };
  const bg = c => (c && c.green === 1 && !c.red && !c.blue ? 'xanh lá' : c ? `rgb(${[c.red, c.green, c.blue].map(x => Math.round((x || 0) * 255)).join(',')})` : '—');
  const link = u => (u ? <a href={u} target="_blank" rel="noopener noreferrer" style={{ wordBreak: 'break-all' }}>{u}</a> : '—');
  return (
    <div className="t12-repair" data-testid="t12-repair" style={{ marginTop: 16 }}>
      <h4>Sửa đơn đã đồng bộ (Label / Mockup MT / Date / Earning)</h4>
      <p className="muted small">Kiểm tra các đơn ứng dụng đã ghi lên Poshmark US T12. Chỉ sửa dòng đã xác minh đúng đơn (Tracking, Tên acc, Buyer, File ID label). Không thêm dòng, không đổi trạng thái đồng bộ, không ghi đè U đã có dữ liệu.</p>
      <div className="row-gap">
        <button disabled={!!busy} onClick={load} data-testid="t12-repair-preview">{busy === 'pv' ? 'Đang đọc Sheet…' : 'Xem trước sửa dữ liệu'}</button>
        {pv && <button className="primary" disabled={!!busy || !sel.size} onClick={apply} data-testid="t12-repair-apply">{busy === 'apply' ? 'Đang sửa…' : `Xác nhận sửa ${sel.size} đơn`}</button>}
      </div>
      {pv && (pv.items.length ? <div className="table-scroll"><table className="tbl small" data-testid="t12-repair-table"><thead><tr><th></th><th>Dòng</th><th>Đơn</th><th>Tracking</th><th>Xác minh</th><th>Ô</th><th>Giá trị cũ</th><th>Giá trị mới</th><th>URL Label</th><th>URL Mockup</th><th>Ghi chú</th></tr></thead>
        <tbody>{pv.items.map(x => { const ch = x.changes.length ? x.changes : x.blockedChanges.length ? x.blockedChanges : [null]; return ch.map((c, i) => <tr key={`${x.orderId}-${i}`} className={x.verified ? '' : 'row-bad'}>
          {i === 0 && <><td rowSpan={ch.length}><input type="checkbox" disabled={!x.verified || !x.changes.length} checked={sel.has(x.orderId)} onChange={e => { const n = new Set(sel); e.target.checked ? n.add(x.orderId) : n.delete(x.orderId); setSel(n); }} /></td>
            <td rowSpan={ch.length}>{x.row}</td><td rowSpan={ch.length}>STT {x.stt}<br />{x.acc} · {x.buyer}</td><td rowSpan={ch.length} className="mono">{x.tracking}</td>
            <td rowSpan={ch.length}>{x.verified ? <span className="ok-text">✓ Đã xác minh</span> : <span className="err-text">✗ {x.checks.filter(k => !k.ok).map(k => `${k.name}: ${k.detail}`).join('; ')}</span>}</td></>}
          <td>{c ? c.letter : '—'}</td><td className="mono">{c ? c.old : ''}</td><td className="mono">{c ? (c.letter === 'Q' || c.letter === 'U' ? link(c.next) : String(c.next)) : x.changes.length ? '' : 'Không cần sửa'}</td>
          {i === 0 && <><td rowSpan={ch.length} className="small">{link(x.labelUrl)}</td><td rowSpan={ch.length} className="small">{link(x.mockupUrl)}{x.mockupSource ? <div className="muted">Nguồn: {x.mockupSource}</div> : null}{x.sanPm ? <div className="muted">{x.sanPm}</div> : null}</td>
            <td rowSpan={ch.length} className="small">{[...x.notes, x.qBackground ? `Nền Q hiện tại: ${bg(x.qBackground)}` : ''].filter(Boolean).join(' · ')}</td></>}
        </tr>); })}</tbody></table>{pv.sanErr && <p className="err-text small">{pv.sanErr}</p>}</div> : <p className="muted small">Chưa có đơn nào được ứng dụng đồng bộ lên Poshmark US T12.</p>)}
      {res && <div className="small" data-testid="t12-repair-result"><p>{res.ok ? '✓' : '✗'} Kết quả: {res.items?.map(r => `dòng ${r.row} (${r.letters.join(', ')}) ${r.ok ? 'OK' : 'cần kiểm tra'} · C hiển thị ${r.cFormatted ?? '—'} · nền Q ${bg(r.qBackground)}`).join(' | ')}</p>{res.backup && <p className="muted">Sao lưu ô trước khi sửa: {res.backup}</p>}</div>}
    </div>
  );
}
