// Cấu hình ứng dụng: chế độ Demo/Live tách biệt hoàn toàn (DB, Drive, file nhãn riêng).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.POD_DATA_DIR ? path.resolve(process.env.POD_DATA_DIR) : path.join(ROOT, 'data');
export const PORT = Number(process.env.PORT || 5178);
export const HOST = '127.0.0.1'; // chỉ lắng nghe trên máy local

const APP_CONFIG = path.join(DATA_DIR, 'app-config.json');

export function ensureDir(p) { fs.mkdirSync(p, { recursive: true, mode: 0o700 }); return p; }
ensureDir(DATA_DIR);

export function readAppConfig() {
  try { return JSON.parse(fs.readFileSync(APP_CONFIG, 'utf8')); } catch { return { mode: 'demo' }; }
}
export function writeAppConfig(cfg) {
  fs.writeFileSync(APP_CONFIG, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}
export function currentMode() {
  const env = process.env.APP_MODE;
  if (env === 'demo' || env === 'live') return env;
  return readAppConfig().mode === 'live' ? 'live' : 'demo';
}
export function modeDir(mode) { return ensureDir(path.join(DATA_DIR, mode)); }
