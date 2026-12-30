// Setup Wizard 12 bước: hiển thị trạng thái thật của từng bước (chỉ đọc) và dẫn tới trang thao tác.
import React from 'react';
import { useData, Card, StatusChip } from './common.jsx';

export default function SetupWizard({ go, tick }) {
  const { data } = useData('/api/setup/status', [tick]);
  const steps = data?.steps || []; const done = steps.filter(s => s.ok).length;
  return <div className="mt-page" data-testid="setup-page">
    <div className="page-h"><div><h1>Setup Wizard</h1><div className="muted small">Kích hoạt Gmail / Team mới từng bước. Không bước nào tự chạy — Admin bấm xác nhận ở từng trang.</div></div><div className="grow" /><b>{done}/{steps.length} bước</b></div>
    <Card>{!data ? <div className="muted">Đang tải…</div> : <ol className="wizard">{steps.map((s, i) => <li key={s.key} className={s.ok ? 'ok' : s.warn ? 'warn' : ''}>
      <span className="wz-n">{s.ok ? '✓' : i + 1}</span>
      <div className="grow"><b>{s.title}</b><div className="muted small">{s.detail}</div></div>
      {s.ok ? <StatusChip kind={s.warn ? 'warn' : 'good'}>{s.warn ? 'Cần xem' : 'Xong'}</StatusChip> : <StatusChip kind="neutral">Chưa xong</StatusChip>}
      <button className="sm" onClick={() => go(s.link)}>Mở</button></li>)}</ol>}</Card>
  </div>;
}
