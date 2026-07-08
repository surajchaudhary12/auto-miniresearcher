import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import { SEED_CORPUS } from './seedCorpus.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, '..', 'data.sqlite');

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  topic TEXT NOT NULL,
  domain TEXT NOT NULL,
  idea_target INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  source TEXT NOT NULL,
  external_id TEXT,
  title TEXT NOT NULL,
  abstract TEXT,
  year INTEGER,
  url TEXT
);

CREATE TABLE IF NOT EXISTS ideas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  strategy TEXT NOT NULL,
  title TEXT NOT NULL,
  problem TEXT,
  methodology TEXT,
  validation TEXT,
  evidence_doc_ids TEXT,
  score_novelty REAL,
  score_feasibility REAL,
  score_clarity REAL,
  score_impact REAL,
  score_weighted REAL,
  selected INTEGER DEFAULT 0,
  dropped_reason TEXT,
  unified_score REAL,
  final_rank INTEGER
);

CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  idea_id INTEGER NOT NULL,
  reviewer TEXT NOT NULL,
  scores_json TEXT,
  strengths TEXT,
  weaknesses TEXT,
  verdict TEXT
);

CREATE TABLE IF NOT EXISTS logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  ts TEXT NOT NULL DEFAULT (datetime('now')),
  stage TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'info',
  message TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS seed_corpus (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  abstract TEXT NOT NULL,
  year INTEGER,
  url TEXT
);

CREATE INDEX IF NOT EXISTS idx_logs_session ON logs(session_id, id);
CREATE INDEX IF NOT EXISTS idx_ideas_session ON ideas(session_id);
CREATE INDEX IF NOT EXISTS idx_documents_session ON documents(session_id);
CREATE INDEX IF NOT EXISTS idx_reviews_idea ON reviews(idea_id);
`);

// --- lightweight migrations (SQLite has no ADD COLUMN IF NOT EXISTS) ---
// `pinned` marks demo "golden runs" that sort to the top of Session History.
const sessionCols = db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name);
if (!sessionCols.includes('pinned')) {
  db.exec('ALTER TABLE sessions ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0');
  console.log('[db] migrated: added sessions.pinned column');
}

// Seed the built-in growth-experiments corpus on first boot only.
const corpusCount = db.prepare('SELECT COUNT(*) AS n FROM seed_corpus').get().n;
if (corpusCount === 0) {
  const insert = db.prepare(
    'INSERT INTO seed_corpus (title, abstract, year, url) VALUES (?, ?, ?, ?)'
  );
  const seedAll = db.transaction(() => {
    for (const doc of SEED_CORPUS) insert.run(doc.title, doc.abstract, doc.year, doc.url);
  });
  seedAll();
  console.log(`[db] seeded ${SEED_CORPUS.length} corpus documents`);
}
