import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { SEED_CORPUS } from './seedCorpus.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Configurable so containers can point at a mounted persistent volume
// (SQLite is a single file — without a volume, container restarts lose data).
const DB_PATH = process.env.DATABASE_PATH || path.join(__dirname, '..', 'data.sqlite');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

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
function addColumn(table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
    console.log(`[db] migrated: added ${table}.${column} column`);
  }
}

// `pinned` marks demo "golden runs" that sort to the top of Session History.
addColumn('sessions', 'pinned', 'pinned INTEGER NOT NULL DEFAULT 0');
// `compare_grounding` = run Stage B a second time with no grounding context (F1).
addColumn('sessions', 'compare_grounding', 'compare_grounding INTEGER NOT NULL DEFAULT 0');
// per-session run stats (F3): LLM call count, wall-clock ms, docs retrieved.
addColumn('sessions', 'llm_calls', 'llm_calls INTEGER');
addColumn('sessions', 'wall_ms', 'wall_ms INTEGER');
addColumn('sessions', 'docs_count', 'docs_count INTEGER');
// `grounded` = 1 for normal (grounded) ideas, 0 for the no-context comparison set (F1 grounding).
addColumn('ideas', 'grounded', 'grounded INTEGER NOT NULL DEFAULT 1');
// Human-in-the-loop refinement (F1): a refined idea points at the version it revised,
// and stores the feedback that produced it. strategy='refined', unified_score stays null.
addColumn('ideas', 'parent_idea_id', 'parent_idea_id INTEGER');
addColumn('ideas', 'refine_feedback', 'refine_feedback TEXT');

// Deep-dive briefs (F2): one cached brief per idea; regeneration replaces the row.
db.exec(`
CREATE TABLE IF NOT EXISTS deep_dives (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  idea_id INTEGER NOT NULL UNIQUE,
  content_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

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
