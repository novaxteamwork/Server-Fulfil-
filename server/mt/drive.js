// Google Drive theo Team: POD MANAGEMENT/{CODE} - {NAME}/{LABELS|MOCKUPS|DESIGNS|EXPORTS}/YYYY/MM/YYYY-MM-DD/{ACCOUNT}/
// Đi theo Folder ID đã lưu (đổi tên Team/thư mục vẫn giữ liên kết). Team chưa bật Drive → giữ cấu trúc cũ (không đổi file/URL cũ).
import { ROOT_FOLDER, labelFolderParts, mockupFolderParts } from '../drive.js';
import { activity } from './service.js';
import { gapi } from '../google.js';

// Thư mục Team phải nằm trên ĐÚNG Google Account Drive của Team. cid null = Drive cũ (NovaX).
export const folderConn = (db, team) => team?.drive_connection_id || team?.gmail_connection_id || db.prepare('SELECT id FROM google_connections WHERE is_legacy = 1').get()?.id || null;
export function teamFoldersReady(db, team) {
  if (!team?.drive_enabled || !(team.drive_root_id || team.drive_label_id)) return false;
  return !team.drive_folder_connection_id || team.drive_folder_connection_id === folderConn(db, team);
}

const safe = s => String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 60) || '_';
export const datedParts = (isoDate, acc) => { const [y, m] = isoDate.split('-'); return [y, m, isoDate, safe(acc)]; };

// kind: 'label' | 'mockup'. Trả về Folder ID nơi lưu file của đơn.
export async function folderFor(ctx, { kind, isoDate, team, accName }) {
  const { drive } = ctx;
  const legacy = () => drive.ensurePath(kind === 'label' ? labelFolderParts(isoDate) : mockupFolderParts(isoDate));
  if (!team || !team.drive_enabled || !(team.drive_root_id || team.drive_label_id || team.drive_mockup_id)) return legacy();
  if (kind === 'label' && !team.upload_label) return legacy();
  if (kind === 'mockup' && !team.upload_mockup) return legacy();
  const direct = kind === 'label' ? team.drive_label_id : team.drive_mockup_id;
  if (direct) return drive.ensurePath(datedParts(isoDate, accName), direct);
  return drive.ensurePath([kind === 'label' ? 'LABELS' : 'MOCKUPS', ...datedParts(isoDate, accName)], team.drive_root_id);
}

// Tạo (hoặc tìm lại) thư mục của Team — chỉ khi Admin bấm xác nhận. Không chia sẻ, không đổi quyền.
// ctx phải là ctx Drive CỦA TEAM (withTeamDrive / teamDriveCtx). Bật luôn "Lưu file vào thư mục Team" vì Admin/hệ thống đã tạo thư mục.
export async function ensureTeamFolders(ctx, team, { auto = false } = {}) {
  const { db, drive, mode } = ctx; const conn = folderConn(db, team);
  if (!drive) throw new Error('Không có Google Drive cho Team này');
  if (team.drive_root_id && team.drive_folder_connection_id && team.drive_folder_connection_id !== conn) throw new Error(`Thư mục Drive hiện lưu của Team ${team.code} thuộc Google Account khác — Admin cần đặt lại thư mục`);
  if (team.drive_root_id && mode === 'live' && !team.drive_folder_connection_id) { // thư mục cũ chưa rõ Account → kiểm tra truy cập bằng đúng Account của Team
    const cid = team.drive_connection_id && !db.prepare('SELECT is_legacy FROM google_connections WHERE id = ?').get(team.drive_connection_id)?.is_legacy ? team.drive_connection_id : null;
    try { const f = await gapi(db, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(team.drive_root_id)}?fields=id,trashed&supportsAllDrives=true`, { cid }); if (f.trashed) throw Object.assign(new Error('trashed'), { status: 404 }); }
    catch (e) { if (e.status === 404 || e.status === 403) throw new Error(`Thư mục Drive đang lưu của Team ${team.code} không thuộc Google Drive của Team (có thể tạo nhầm trên Account khác) — Admin cần đặt lại thư mục`); throw e; }
  }
  const root = team.drive_root_id || await drive.ensurePath([ROOT_FOLDER, safe(`${team.code} - ${team.name}`)]);
  const ids = {};
  for (const k of ['LABELS', 'MOCKUPS', 'DESIGNS', 'EXPORTS']) ids[k] = await drive.ensurePath([k], root);
  db.prepare('UPDATE teams SET drive_root_id = ?, drive_label_id = COALESCE(drive_label_id, ?), drive_mockup_id = COALESCE(drive_mockup_id, ?), drive_enabled = 1, drive_folder_connection_id = ?, updated_at = ? WHERE id = ?')
    .run(root, ids.LABELS, ids.MOCKUPS, conn, new Date().toISOString(), team.id);
  activity(db, 'team.drive_folders', { team_id: team.id, details: { root, connection: conn, auto } });
  return { root, ...ids };
}
