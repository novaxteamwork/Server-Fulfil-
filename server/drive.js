// Lớp Drive dùng chung: Demo = mô phỏng trên đĩa (data/demo/drive), Live = Google Drive thật.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { modeDir, ensureDir } from './config.js';
import { LiveDrive } from './google.js';

const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
export function fakeDriveId() { const b = crypto.randomBytes(33); return '1' + [...b].slice(0, 32).map(x => ID_CHARS[x % 64]).join(''); }
export const driveViewLink = id => `https://drive.google.com/file/d/${id}/view`;

export class DemoDrive {
  constructor(db) { this.db = db; this.root = ensureDir(path.join(modeDir('demo'), 'drive')); }
  relOf(folderId) {
    const parts = []; let cur = folderId;
    while (cur) { const r = this.db.prepare('SELECT parent_id, name FROM drive_files WHERE id = ?').get(cur); if (!r) break; parts.unshift(r.name); cur = r.parent_id; }
    return parts;
  }
  async ensurePath(parts, startId = null) {
    let parent = startId;
    for (const name of parts) {
      const r = this.db.prepare('SELECT id FROM drive_files WHERE is_folder = 1 AND name = ? AND parent_id IS ?').get(name, parent);
      if (r) { parent = r.id; continue; }
      const id = fakeDriveId();
      this.db.prepare('INSERT INTO drive_files(id, parent_id, name, mime, is_folder, created_at) VALUES (?, ?, ?, ?, 1, ?)').run(id, parent, name, 'application/vnd.google-apps.folder', new Date().toISOString());
      parent = id;
    }
    return parent;
  }
  async exists(folderId, name) { return !!this.db.prepare('SELECT 1 FROM drive_files WHERE parent_id IS ? AND name = ? AND is_folder = 0').get(folderId, name); }
  async findFile(folderId, name) { const r = this.db.prepare('SELECT id FROM drive_files WHERE parent_id IS ? AND name = ? AND is_folder = 0').get(folderId, name); return r ? { id: r.id, link: driveViewLink(r.id) } : null; }
  async upload(folderId, name, mime, buf) {
    const id = fakeDriveId();
    const rel = path.join(...this.relOf(folderId), name);
    const abs = path.join(this.root, rel);
    if (!abs.startsWith(this.root)) throw new Error('Đường dẫn không hợp lệ');
    ensureDir(path.dirname(abs));
    if (fs.existsSync(abs)) throw new Error('Không ghi đè file đã tồn tại: ' + rel);
    fs.writeFileSync(abs, buf, { flag: 'wx' });
    this.db.prepare('INSERT INTO drive_files(id, parent_id, name, mime, is_folder, rel_path, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)').run(id, folderId, name, mime, rel, new Date().toISOString());
    return { id, link: driveViewLink(id) };
  }
  async download(id) {
    const r = this.db.prepare('SELECT mime, rel_path FROM drive_files WHERE id = ? AND is_folder = 0').get(id);
    if (!r) { const e = new Error('Không tìm thấy file hoặc không có quyền truy cập'); e.status = 404; throw e; }
    return { mime: r.mime, buf: fs.readFileSync(path.join(this.root, r.rel_path)) };
  }
}

export function driveFor(mode, db) { return mode === 'demo' ? new DemoDrive(db) : new LiveDrive(db); }

export const ROOT_FOLDER = 'POD MANAGEMENT';
// Mỗi ngày một thư mục tên DD-MM-YYYY ngay dưới LABELS; mọi nhãn trong ngày để chung (tên file đã bắt đầu bằng Tên acc)
export function labelFolderParts(isoDate) {
  const [y, m, d] = isoDate.split('-');
  return [ROOT_FOLDER, 'LABELS', `${d}-${m}-${y}`];
}
// Mockup MT: cùng cấu trúc với LABELS, chỉ thay thư mục gốc LABELS bằng MOCKUPS (cùng ngày với nhãn của đơn)
export function mockupFolderParts(isoDate) { const p = labelFolderParts(isoDate); p[1] = 'MOCKUPS'; return p; }
export function designFolderParts(isoDate) { const [y, m] = isoDate.split('-'); return [ROOT_FOLDER, 'DESIGNS', y, m]; }
