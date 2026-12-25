import { openDb } from './db.js';
for (const mode of ['demo', 'live']) { openDb(mode); console.log(`[migrate] ${mode}: OK`); }
