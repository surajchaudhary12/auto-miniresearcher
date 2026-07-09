import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { db } from './db.js';
import { subscribe } from './sse.js';
import { runPipeline, log } from './pipeline.js';
import { callLLM } from './llm.js';
import { refinePrompt, deepDivePrompt } from './prompts/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Build a numbered grounding context ([D1] title — abstract…) from a set of docs,
// plus the label→id map so returned evidence citations resolve to real rows.
function numberedContext(docs) {
  const context = docs
    .map((d, i) => `[D${i + 1}] ${d.title} — ${String(d.abstract || '').slice(0, 600)}`)
    .join('\n\n');
  const labelToId = new Map(docs.map((d, i) => [`D${i + 1}`, d.id]));
  return { context, labelToId };
}

function ideaEvidenceDocs(idea) {
  let ids = [];
  try { ids = JSON.parse(idea.evidence_doc_ids) || []; } catch { ids = []; }
  if (!ids.length) return [];
  const rows = db.prepare(
    `SELECT * FROM documents WHERE id IN (${ids.map(() => '?').join(',')})`
  ).all(...ids);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter(Boolean);
}

const PORT = process.env.PORT || 8090;
const app = express();

// CORS is only needed when the UI is served from a different origin than the API
// (split deploy). Default allows the dev UI; set CORS_ORIGIN to your UI URL(s)
// (comma-separated) or "*" to allow any. Ignored for same-origin deploys.
const corsOrigin = process.env.CORS_ORIGIN || 'http://localhost:9080';
app.use(cors({ origin: corsOrigin === '*' ? true : corsOrigin.split(',').map((s) => s.trim()) }));
app.use(express.json());

// Serve the built frontend (single-origin production deploy). If the build isn't
// present (API-only / split deploy), this is skipped and the API runs standalone.
const FRONTEND_DIST = process.env.FRONTEND_DIST || path.join(__dirname, '..', '..', 'frontend', 'dist');
const serveFrontend = fs.existsSync(path.join(FRONTEND_DIST, 'index.html'));
if (serveFrontend) app.use(express.static(FRONTEND_DIST));

// Liveness/readiness probe for load balancers and PaaS health checks.
app.get('/api/health', (_req, res) => res.json({ status: 'ok', uptime: process.uptime() }));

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
    // F2: attach cached deep-dive brief (if any) so it renders on reload with no LLM call.
    const dd = db.prepare('SELECT content_json, created_at FROM deep_dives WHERE idea_id=?').get(idea.id);
    const deep_dive = dd ? { content: parseJSON(dd.content_json, null), created_at: dd.created_at } : null;
    return { ...idea, evidence_doc_ids: parseJSON(idea.evidence_doc_ids, []), reviews, evidence, deep_dive };
  });

  res.json({ session, ideas: enriched });
});

// Downloadable Markdown report (F2). Pure SQLite read; served as an attachment.
function buildReportMarkdown(sessionId) {
  const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(sessionId);
  if (!session) return null;
  const parseJSON = (s, fb) => { try { return JSON.parse(s); } catch { return fb; } };
  const num = (v) => (v != null ? Number(v).toFixed(v % 1 === 0 ? 0 : 1) : '—');

  const docs = db.prepare('SELECT * FROM documents WHERE session_id=?').all(sessionId);
  const docById = new Map(docs.map((d) => [d.id, d]));
  const bySource = docs.reduce((m, d) => ((m[d.source] = (m[d.source] || 0) + 1), m), {});
  const sourceLine = Object.entries(bySource).map(([s, n]) => `${s} (${n})`).join(', ') || 'none';

  // Ranked, grounded ideas in final order.
  const ideas = db.prepare(
    'SELECT * FROM ideas WHERE session_id=? AND grounded=1 AND final_rank IS NOT NULL ORDER BY final_rank ASC'
  ).all(sessionId);

  const L = [];
  L.push(`# Research Report — ${session.topic}`, '');
  L.push(`- **Session**: \`${session.id}\``);
  L.push(`- **Date**: ${session.created_at} UTC`);
  L.push(`- **Domain**: ${session.domain}`);
  L.push(`- **Status**: ${session.status}`);
  L.push(`- **Retrieval sources**: ${sourceLine}`);
  L.push(`- **Ranked ideas**: ${ideas.length}`, '');

  if (session.error) L.push(`> ⚠ ${session.error}`, '');

  L.push('---', '');
  for (const idea of ideas) {
    const reviews = db.prepare('SELECT * FROM reviews WHERE idea_id=?').all(idea.id);
    const tech = reviews.find((r) => r.reviewer === 'technical');
    const nov = reviews.find((r) => r.reviewer === 'novelty');
    const meta = reviews.find((r) => r.reviewer === 'aggregator');

    L.push(`## #${idea.final_rank} — ${idea.title}`);
    L.push(`*Unified score: ${num(idea.unified_score)}*${idea.strategy === 'cross_pollination' ? ' · **hybrid**' : ''}`, '');
    L.push(`**Problem.** ${idea.problem || '—'}`, '');
    L.push(`**Methodology.** ${idea.methodology || '—'}`, '');
    L.push(`**Validation.** ${idea.validation || '—'}`, '');
    L.push(
      `**Scores.** novelty ${num(idea.score_novelty)} · feasibility ${num(idea.score_feasibility)} · ` +
      `clarity ${num(idea.score_clarity)} · impact ${num(idea.score_impact)} · weighted ${num(idea.score_weighted)}`,
      ''
    );

    if (tech) {
      const s = parseJSON(tech.scores_json, {});
      L.push(`**Technical review** (feasibility ${num(s.feasibility)}, soundness ${num(s.soundness)}, complexity ${num(s.complexity)}).`);
      if (tech.verdict) L.push(`> ${tech.verdict}`);
      for (const x of parseJSON(tech.strengths, [])) L.push(`- 👍 ${x}`);
      for (const x of parseJSON(tech.weaknesses, [])) L.push(`- 👎 ${x}`);
      L.push('');
    }
    if (nov) {
      const s = parseJSON(nov.scores_json, {});
      L.push(`**Novelty review** (originality ${num(s.originality)}).`);
      if (nov.verdict) L.push(`> ${nov.verdict}`);
      for (const x of parseJSON(nov.strengths, [])) L.push(`- 👍 ${x}`);
      for (const x of parseJSON(nov.weaknesses, [])) L.push(`- 👎 ${x}`);
      L.push('');
    }
    if (meta) {
      const v = parseJSON(meta.verdict, { summary: meta.verdict });
      L.push(`**Meta-review.** ${v.summary || ''}`);
      const ks = parseJSON(meta.strengths, []);
      const kr = parseJSON(meta.weaknesses, []);
      if (ks.length) L.push(`- Key strengths: ${ks.join('; ')}`);
      if (kr.length) L.push(`- Key risks: ${kr.join('; ')}`);
      if (v.recommendation) L.push(`- **Recommendation**: ${v.recommendation}`);
      L.push('');
    }

    const evidence = parseJSON(idea.evidence_doc_ids, []).map((id) => docById.get(id)).filter(Boolean);
    if (evidence.length) {
      L.push('**Evidence.**');
      evidence.forEach((d, i) => {
        L.push(`${i + 1}. ${d.title}${d.year ? ` (${d.year})` : ''} — ${d.source}${d.url ? ` — ${d.url}` : ''}`);
      });
      L.push('');
    }
    L.push('---', '');
  }

  L.push(`_Generated by Mini-AutoResearcher on ${new Date().toISOString().slice(0, 10)}._`);
  return { session, markdown: L.join('\n') };
}

app.get('/api/sessions/:id/report.md', (req, res) => {
  const built = buildReportMarkdown(req.params.id);
  if (!built) return res.status(404).json({ error: 'not found' });
  const slug = (built.session.topic || 'report').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
  res.set({
    'Content-Type': 'text/markdown; charset=utf-8',
    'Content-Disposition': `attachment; filename="${slug || 'report'}.md"`,
  });
  res.send(built.markdown);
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

// Resolve an idea row to the shape the Results UI expects (evidence docs attached).
function enrichIdea(idea) {
  const docs = ideaEvidenceDocs(idea);
  let evidenceIds = [];
  try { evidenceIds = JSON.parse(idea.evidence_doc_ids) || []; } catch { evidenceIds = []; }
  return { ...idea, evidence_doc_ids: evidenceIds, evidence: docs, reviews: [] };
}

// F1: human-in-the-loop refinement. One grounded LLM call revises an existing idea
// per user feedback; the result is stored as a child row (parent_idea_id chain),
// strategy='refined', with no scoring/review. The original idea is never modified.
app.post('/api/ideas/:id/refine', async (req, res) => {
  const ideaId = Number(req.params.id);
  const feedback = (req.body && typeof req.body.feedback === 'string') ? req.body.feedback.trim() : '';
  if (!feedback) return res.status(400).json({ error: 'feedback is required' });
  if (feedback.length > 300) return res.status(400).json({ error: 'feedback must be 300 characters or fewer' });

  const idea = db.prepare('SELECT * FROM ideas WHERE id=?').get(ideaId);
  if (!idea) return res.status(404).json({ error: 'idea not found' });

  const docs = ideaEvidenceDocs(idea);
  const { context, labelToId } = numberedContext(docs);

  log(idea.session_id, 'refine', `Refining "${idea.title}" with feedback: "${feedback.slice(0, 120)}"`);

  let revised;
  try {
    revised = await callLLM(refinePrompt(idea, feedback, context), { label: `refine-${ideaId}` });
  } catch (err) {
    log(idea.session_id, 'refine', `Refinement failed for "${idea.title}": ${err.message}`, 'warn');
    return res.status(502).json({ error: `refinement failed: ${err.message}` });
  }
  const obj = Array.isArray(revised) ? revised[0] : revised;
  if (!obj || typeof obj !== 'object' || !obj.title) {
    log(idea.session_id, 'refine', `Refinement returned invalid shape for "${idea.title}"`, 'warn');
    return res.status(502).json({ error: 'refinement returned invalid data' });
  }

  const evidenceIds = (Array.isArray(obj.evidence) ? obj.evidence : [])
    .map((lbl) => labelToId.get(String(lbl)))
    .filter(Boolean);

  const info = db.prepare(
    `INSERT INTO ideas (session_id, strategy, title, problem, methodology, validation, evidence_doc_ids, grounded, parent_idea_id, refine_feedback)
     VALUES (?, 'refined', ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(
    idea.session_id,
    String(obj.title),
    String(obj.problem || ''),
    String(obj.methodology || ''),
    String(obj.validation || ''),
    JSON.stringify(evidenceIds),
    ideaId,
    feedback
  );

  const newIdea = db.prepare('SELECT * FROM ideas WHERE id=?').get(info.lastInsertRowid);
  log(idea.session_id, 'refine', `Stored refined idea "${newIdea.title}" (v of #${ideaId})`);
  res.status(201).json(enrichIdea(newIdea));
});

// Compact text of an idea's panel reviews, emphasising weaknesses the brief must address.
function ideaReviewsText(ideaId) {
  const rows = db.prepare('SELECT * FROM reviews WHERE idea_id=?').all(ideaId);
  const parse = (s, fb) => { try { return JSON.parse(s); } catch { return fb; } };
  const lines = [];
  for (const r of rows) {
    const weaknesses = parse(r.weaknesses, []);
    if (r.reviewer === 'aggregator') {
      const v = parse(r.verdict, { summary: r.verdict });
      lines.push(`Meta-review: ${v.summary || ''}${v.recommendation ? ` Recommendation: ${v.recommendation}` : ''}`);
      if (weaknesses.length) lines.push(`  Key risks: ${weaknesses.join('; ')}`);
    } else {
      const sc = parse(r.scores_json, {});
      const scoreStr = Object.keys(sc).length ? ` (${Object.entries(sc).map(([k, v]) => `${k} ${v}`).join(', ')})` : '';
      lines.push(`${r.reviewer} review${scoreStr}: ${r.verdict || ''}`);
      if (weaknesses.length) lines.push(`  Weaknesses: ${weaknesses.join('; ')}`);
    }
  }
  return lines.join('\n') || '(no reviews recorded)';
}

function deepDiveMarkdown(idea, brief) {
  const L = [];
  L.push(`# Deep-Dive Brief — ${idea.title}`, '');
  L.push('## Summary', brief.summary || '—', '');
  const pe = brief.proposed_experiment || {};
  L.push('## Proposed experiment');
  L.push(`- **Design**: ${pe.design || '—'}`);
  L.push(`- **Duration**: ${pe.duration || '—'}`);
  L.push(`- **Resources**: ${pe.resources || '—'}`, '');
  L.push('## Success metrics');
  (brief.success_metrics || []).forEach((m) => L.push(`- ${m}`));
  L.push('', '## Key risks');
  (brief.key_risks || []).forEach((r) => L.push(`- **${r.risk || r}**${r.mitigation ? ` — _Mitigation:_ ${r.mitigation}` : ''}`));
  L.push('', '## Next steps');
  (brief.next_steps || []).forEach((s, i) => L.push(`${i + 1}. ${s}`));
  L.push('', '## Open questions');
  (brief.open_questions || []).forEach((q) => L.push(`- ${q}`));
  L.push('');
  return L.join('\n');
}

// F2: deep-dive brief. One LLM call (research program lead) using the idea, its
// reviews, and its evidence. Cached per idea in deep_dives; re-called only when
// { regenerate: true } is passed. The original idea/reviews are never modified.
app.post('/api/ideas/:id/deep-dive', async (req, res) => {
  const ideaId = Number(req.params.id);
  const idea = db.prepare('SELECT * FROM ideas WHERE id=?').get(ideaId);
  if (!idea) return res.status(404).json({ error: 'idea not found' });

  const regenerate = !!(req.body && req.body.regenerate);
  const existing = db.prepare('SELECT content_json, created_at FROM deep_dives WHERE idea_id=?').get(ideaId);
  if (existing && !regenerate) {
    return res.json({ cached: true, content: JSON.parse(existing.content_json), created_at: existing.created_at });
  }

  const { context } = numberedContext(ideaEvidenceDocs(idea));
  const reviewsText = ideaReviewsText(ideaId);
  log(idea.session_id, 'deep-dive', `${regenerate ? 'Regenerating' : 'Generating'} deep-dive brief for "${idea.title}"`);

  let brief;
  try {
    brief = await callLLM(deepDivePrompt(idea, reviewsText, context), { label: `deep-dive-${ideaId}` });
  } catch (err) {
    log(idea.session_id, 'deep-dive', `Deep-dive failed for "${idea.title}": ${err.message}`, 'warn');
    return res.status(502).json({ error: `deep dive failed: ${err.message}` });
  }
  if (!brief || typeof brief !== 'object' || !brief.summary) {
    log(idea.session_id, 'deep-dive', `Deep-dive returned invalid shape for "${idea.title}"`, 'warn');
    return res.status(502).json({ error: 'deep dive returned invalid data' });
  }

  db.prepare(
    `INSERT INTO deep_dives (idea_id, content_json) VALUES (?, ?)
     ON CONFLICT(idea_id) DO UPDATE SET content_json=excluded.content_json, created_at=datetime('now')`
  ).run(ideaId, JSON.stringify(brief));
  const row = db.prepare('SELECT created_at FROM deep_dives WHERE idea_id=?').get(ideaId);
  log(idea.session_id, 'deep-dive', `Stored deep-dive brief for "${idea.title}"`);
  res.status(201).json({ cached: false, content: brief, created_at: row.created_at });
});

app.get('/api/ideas/:id/deep-dive.md', (req, res) => {
  const ideaId = Number(req.params.id);
  const idea = db.prepare('SELECT * FROM ideas WHERE id=?').get(ideaId);
  if (!idea) return res.status(404).json({ error: 'idea not found' });
  const row = db.prepare('SELECT content_json FROM deep_dives WHERE idea_id=?').get(ideaId);
  if (!row) return res.status(404).json({ error: 'no deep dive for this idea' });
  const md = deepDiveMarkdown(idea, JSON.parse(row.content_json));
  const slug = (idea.title || 'brief').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
  res.set({
    'Content-Type': 'text/markdown; charset=utf-8',
    'Content-Disposition': `attachment; filename="deep-dive-${slug || 'brief'}.md"`,
  });
  res.send(md);
});

// SPA fallback: any non-API GET falls back to index.html (served from SQLite-backed
// API otherwise). Registered last so it never shadows the API routes above.
if (serveFrontend) {
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(FRONTEND_DIST, 'index.html'));
  });
}

app.listen(PORT, () => {
  console.log(`Mini-AutoResearcher backend listening on http://localhost:${PORT}`);
  console.log(serveFrontend ? `[web] serving built frontend from ${FRONTEND_DIST}` : '[web] API-only (no frontend build found)');
  const provider = process.env.LLM_PROVIDER || 'gemini';
  if (process.env.MOCK_LLM === '1') console.log('[llm] MOCK_LLM=1 — using deterministic mock responses');
  else if (provider === 'openai' && !process.env.OPENAI_API_KEY) console.warn('[llm] WARNING: LLM_PROVIDER=openai but OPENAI_API_KEY not set — runs will fail.');
  else if (provider !== 'openai' && !process.env.GEMINI_API_KEY) console.warn('[llm] WARNING: GEMINI_API_KEY not set — runs will fail. Copy .env.example to .env');
});
