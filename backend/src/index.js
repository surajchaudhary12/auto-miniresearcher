import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import { db } from './db.js';
import { subscribe } from './sse.js';
import { runPipeline } from './pipeline.js';

const PORT = 8090;
const app = express();

app.use(cors({ origin: 'http://localhost:9080' }));
app.use(express.json());

const DOMAINS = new Set(['research', 'growth-experiments']);

// Create a session and kick off the pipeline (fire-and-forget).
app.post('/api/sessions', (req, res) => {
  const { topic, domain, ideaTarget, compareGrounding } = req.body || {};
  if (!topic || typeof topic !== 'string' || !topic.trim()) {
    return res.status(400).json({ error: 'topic is required' });
  }
  if (!DOMAINS.has(domain)) {
    return res.status(400).json({ error: 'domain must be "research" or "growth-experiments"' });
  }
  const target = Math.min(8, Math.max(3, parseInt(ideaTarget, 10) || 5));
  const compare = compareGrounding ? 1 : 0;

  const sessionId = crypto.randomUUID();
  db.prepare('INSERT INTO sessions (id, topic, domain, idea_target, status, compare_grounding) VALUES (?, ?, ?, ?, ?, ?)').run(
    sessionId, topic.trim(), domain, target, 'pending', compare
  );

  setImmediate(() => runPipeline(sessionId)); // do not await
  res.status(201).json({ sessionId });
});

// SSE stream of pipeline events.
app.get('/api/sessions/:id/events', (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  res.flushHeaders();
  res.write(': connected\n\n');
  subscribe(req.params.id, res);
});

// Session row + counters (poll fallback).
app.get('/api/sessions/:id', (req, res) => {
  const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(req.params.id);
  if (!session) return res.status(404).json({ error: 'not found' });
  const counters = {
    papers: db.prepare('SELECT COUNT(*) n FROM documents WHERE session_id=?').get(req.params.id).n,
    ideas_generated: db.prepare('SELECT COUNT(*) n FROM ideas WHERE session_id=?').get(req.params.id).n,
    ideas_selected: db.prepare('SELECT COUNT(*) n FROM ideas WHERE session_id=? AND selected=1').get(req.params.id).n,
  };
  res.json({ ...session, counters });
});

// Ranked results: ideas with scores, reviews, and resolved evidence docs.
app.get('/api/sessions/:id/results', (req, res) => {
  const sessionId = req.params.id;
  const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(sessionId);
  if (!session) return res.status(404).json({ error: 'not found' });

  const ideas = db.prepare('SELECT * FROM ideas WHERE session_id=? ORDER BY selected DESC, final_rank ASC, score_weighted DESC').all(sessionId);
  const docs = db.prepare('SELECT * FROM documents WHERE session_id=?').all(sessionId);
  const docById = new Map(docs.map((d) => [d.id, d]));

  const parseJSON = (s, fallback) => {
    try { return JSON.parse(s); } catch { return fallback; }
  };

  const enriched = ideas.map((idea) => {
    const reviews = db.prepare('SELECT * FROM reviews WHERE idea_id=?').all(idea.id).map((r) => ({
      reviewer: r.reviewer,
      scores: parseJSON(r.scores_json, null),
      strengths: parseJSON(r.strengths, []),
      weaknesses: parseJSON(r.weaknesses, []),
      verdict: r.reviewer === 'aggregator' ? parseJSON(r.verdict, { summary: r.verdict }) : r.verdict,
    }));
    const evidence = parseJSON(idea.evidence_doc_ids, []).map((id) => docById.get(id)).filter(Boolean);
    return { ...idea, evidence_doc_ids: parseJSON(idea.evidence_doc_ids, []), reviews, evidence };
  });

  res.json({ session, ideas: enriched });
});

// Recent sessions (history / replay). Pinned "golden runs" sort to the top.
// `idea_count` is the number of finally-selected ideas (the demo-facing count).
app.get('/api/sessions', (_req, res) => {
  const rows = db.prepare(`
    SELECT s.id, s.topic, s.domain, s.idea_target, s.status, s.created_at, s.finished_at, s.pinned,
      (SELECT COUNT(*) FROM ideas WHERE session_id = s.id AND selected = 1) AS idea_count
    FROM sessions s
    ORDER BY s.pinned DESC, s.created_at DESC
    LIMIT 50
  `).all();
  res.json(rows);
});

// Pin / unpin a session (demo golden-run protection). Pure SQLite write.
app.patch('/api/sessions/:id/pin', (req, res) => {
  const exists = db.prepare('SELECT id FROM sessions WHERE id=?').get(req.params.id);
  if (!exists) return res.status(404).json({ error: 'not found' });
  const pinned = (req.body && req.body.pinned) ? 1 : 0;
  db.prepare('UPDATE sessions SET pinned=? WHERE id=?').run(pinned, req.params.id);
  res.json({ id: req.params.id, pinned });
});

// Full persisted log history for a session — the log-replay path. Pure SQLite,
// zero LLM/external calls, so it works for any past run with the network down.
app.get('/api/sessions/:id/logs', (req, res) => {
  const session = db.prepare('SELECT id FROM sessions WHERE id=?').get(req.params.id);
  if (!session) return res.status(404).json({ error: 'not found' });
  const logs = db.prepare('SELECT ts, stage, level, message FROM logs WHERE session_id=? ORDER BY id').all(req.params.id);
  res.json({ logs });
});

app.listen(PORT, () => {
  console.log(`Mini-AutoResearcher backend listening on http://localhost:${PORT}`);
  if (process.env.MOCK_LLM === '1') console.log('[llm] MOCK_LLM=1 — using deterministic mock responses');
  else if (!process.env.GEMINI_API_KEY) console.warn('[llm] WARNING: GEMINI_API_KEY not set — runs will fail. Copy .env.example to .env');
});
