import React from 'react';
import { useData, qs, Kpi, Card, BarChart, HBars, StatusStack, money, num, pct, when, dmy, Icon, Empty, TeamTag } from './common.jsx';

export default function Dashboard({ filter, go, tick }) {
  const { data, err } = useData(`/api/mt/overview?${qs({ team: filter.team, gmail: filter.gmail, range: filter.range, from: filter.from, to: filter.to })}`, [tick]);
  if (err) return <div className="pad err">{err}</div>;
  if (!data) return <div className="pad muted">Đang tải…</div>;
  const k = data.kpis; const r = data.range;
  return <div className="mt-page" data-testid="dashboard">
    <div className="page-h"><div><h1>Dashboard</h1><div className="muted small">{dmy(r.from)} → {dmy(r.to)} · {r.days} ngày · Số liệu từ dữ liệu thật trong database</div></div></div>
    <div className="kpis">
      <Kpi testid="kpi-today" label="Tổng đơn hôm nay" value={num(k.today)} hint={`${num(k.today_items)} sản phẩm (item) · theo ngày bán, 1 tracking = 1 đơn`} />
      <Kpi testid="kpi-orders" label="Đơn trong kỳ" value={k.orders} prev={k.prev?.orders} hint={`${num(k.items)} sản phẩm (item)${k.prev ? ' · so với kỳ trước' : ''}`} />
      <Kpi testid="kpi-earning" label="Tổng Earning" value={money(k.earning)} hint={k.prev ? `kỳ trước ${money(k.prev.earning)}` : null} />
      <Kpi label="Google Connections" value={k.connections ?? "—"} hint={k.connections ? `${k.connections_ok} đã kết nối` : null} testid="kpi-connections" />
      <Kpi label="Team hoạt động" value={num(k.teams)} />
      <Kpi label="Account hoạt động" value={num(k.accounts)} />
      <Kpi kind="good" label="Đã đồng bộ Sheets" value={num(k.synced)} />
      <Kpi kind="warn" label="Đang chờ đồng bộ" value={num(k.pending)} hint={k.unsynced ? `${num(k.unsynced)} chưa đưa vào hàng chờ` : null} />
      <Kpi kind="bad" label="Lỗi đồng bộ" value={num(k.failed)} />
      <Kpi kind="warn" label="Đơn cần kiểm tra" value={num(k.review)} />
    </div>
    <div className="grid2">
      <Card title="Orders theo ngày"><BarChart testid="chart-orders" data={data.days} value={d => d.orders} label={d => d.d.slice(8, 10) + '/' + d.d.slice(5, 7)} /></Card>
      <Card title="Earning theo ngày"><BarChart data={data.days} value={d => d.earning || 0} label={d => d.d.slice(8, 10) + '/' + d.d.slice(5, 7)} fmt={money} /></Card>
      <Card title="Orders theo Team"><HBars testid="chart-teams" rows={data.byTeam} value={x => x.orders} /></Card>
      <Card title="Earning theo Team"><HBars rows={data.byTeam} value={x => x.earning || 0} fmt={money} /></Card>
      <Card title="Orders theo Gmail nhận đơn">{data.byGmail?.length ? <HBars testid="chart-gmail" rows={data.byGmail} value={x => x.orders} /> : <Empty>Chưa có dữ liệu</Empty>}</Card>
    </div>
    <div className="grid2 wide-l">
      <Card title="Team Performance" testid="team-performance">
        {!data.performance.length ? <Empty>Chưa có Team — vào <a href="/teams" onClick={e => { e.preventDefault(); go('/teams'); }}>Teams</a> để thêm hoặc chuyển dữ liệu cũ.</Empty> :
          <div className="tbl-wrap"><table className="tbl">
            <thead><tr><th>Team</th><th>Leader</th><th className="num">Sellers</th><th className="num">Accounts</th><th className="num">Orders</th><th className="num">Earning</th><th className="num">Đã Sync</th><th className="num">Chờ</th><th className="num">Lỗi</th><th className="num">Tỷ lệ</th><th>Last Sync</th><th /></tr></thead>
            <tbody>{data.performance.map(t => <tr key={t.id} className="click" onClick={() => go(`/teams/${t.id}`)}>
              <td><TeamTag code={t.code} color={t.color} /> {t.name}</td><td>{t.leader || '—'}</td><td className="num">{t.sellers}</td><td className="num">{t.accounts}</td><td className="num">{num(t.orders)}</td><td className="num">{money(t.earning)}</td>
              <td className="num">{t.synced}</td><td className="num">{t.pending}</td><td className="num">{t.failed}</td><td className="num">{pct(t.rate)}</td><td className="small">{when(t.last_sync)}</td>
              <td onClick={e => e.stopPropagation()}>{t.sheet_url && <a className="btn sm" href={t.sheet_url} target="_blank" rel="noopener noreferrer"><Icon name="ext" size={13} />Sheet</a>}</td></tr>)}</tbody>
          </table></div>}
      </Card>
      <Card title="Trạng thái đồng bộ"><StatusStack testid="chart-sync" counts={{ synced: k.synced, pending: k.pending, review: k.review, error: k.failed, none: k.unsynced }} /></Card>
    </div>
    <Card title="Cần xử lý ngay" testid="attention">
      {!data.attention.length ? <Empty>Không có việc cần xử lý ✓</Empty> :
        <div className="att">{data.attention.map(a => <a key={a.kind} className={'att-i ' + a.level} href={a.link} onClick={e => { e.preventDefault(); go(a.link); }}><b>{num(a.n)}</b><span>{a.title}</span><Icon name="ext" size={13} /></a>)}</div>}
    </Card>
  </div>;
}
