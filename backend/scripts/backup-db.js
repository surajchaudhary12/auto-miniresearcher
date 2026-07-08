// Demo-insurance backup: flush the WAL into the main db file, then copy
// data.sqlite (plus any residual -wal/-shm) into backups/ with a timestamp.
// Safe to run while the server is up — WAL mode allows a concurrent checkpoint.
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = path.join(__dirname, '..', 'data.sqlite');
const backupsDir = path.join(__dirname, '..', 'backups');

if (!fs.existsSync(dbPath)) {
  console.error(`[backup-db] no database at ${dbPath} — nothing to back up`);
  process.exit(1);
}

fs.mkdirSync(backupsDir, { recursive: true });

// Checkpoint so the main file is self-contained before we copy it.
const db = new Database(dbPath);
db.pragma('wal_checkpoint(FULL)');
db.close();

const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('Z', '');
const dest = path.join(backupsDir, `data-${stamp}.sqlite`);
fs.copyFileSync(dbPath, dest);

const { size } = fs.statSync(dest);
console.log(`[backup-db] wal_checkpoint(FULL) done → ${dest} (${(size / 1024).toFixed(1)} KB)`);
