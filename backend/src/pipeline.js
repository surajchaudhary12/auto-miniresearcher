import { db } from './db.js';
import { broadcast } from './sse.js';
import { callLLM } from './llm.js';
import { statsStore } from './stats.js';
import {
  queryDecompositionPrompt,
  baseIdeasPrompt,
  baseIdeasPromptUngrounded,
  crossPollinationPrompt,
  scoringPrompt,
  technicalReviewPrompt,
  noveltyReviewPrompt,
  aggregatorPrompt,
} from './prompts/index.js';

const WEIGHTS = { novelty: 0.3, feasibility: 0.25, clarity: 0.2, impact: 0.25 };
const JACCARD_DUP_THRESHOLD = 0.6;

// ---------- helpers ----------

export function log(sessionId, stage, message, level = 'info') {
  const ts = new Date().toISOString();
  db.prepare('INSERT INTO logs (session_id, ts, stage, level, message) VALUES (?, ?, ?, ?, ?)').run(
    sessionId, ts, stage, level, message
  );
  broadcast(sessionId, 'log', { stage, level, message, ts });
}

function stageChange(sessionId, stage, status) {
  broadcast(sessionId, 'stage_change', { stage, status });
}

function counter(sessionId, name, value) {
  broadcast(sessionId, 'counter', { name, value });
}

function tokenSet(text) {
  return new Set(
    String(text).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((t) => t.length > 2)
  );
}

function jaccard(aText, bText) {
  const a = tokenSet(aText);
  const b = tokenSet(bText);
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

function clampScore(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.min(5, Math.max(1, n));
}

// Grounding context: numbered docs "[D3] title — abstract", abstract truncated to 600 chars.
function buildContext(docs) {
  return docs
    .map((d) => `[D${d.n}] ${d.title} — ${String(d.abstract || '').slice(0, 600)}`)
    .join('\n\n');
}

function normalizeIdea(raw, strategy) {
  if (!raw || typeof raw !== 'object' || !raw.title) return null;
  return {
    strategy,
    title: String(raw.title),
    problem: String(raw.problem || ''),
    methodology: String(raw.methodology || ''),
    validation: String(raw.validation || ''),
    evidence: Array.isArray(raw.evidence) ? raw.evidence.map(String) : [],
  };
}

// ---------- Stage A: Retrieval ----------

// Anonymous Semantic Scholar access shares a tight global rate pool — pace to
// ~1 req/sec and retry once on 429/5xx before letting the caller log-and-skip.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function searchSemanticScholar(query) {
  const url =
    'https://api.semanticscholar.org/graph/v1/paper/search?query=' +
    encodeURIComponent(query) +
    '&fields=title,abstract,year,url&limit=8';
  const doFetch = async () => {
    const res = await fetch(url);
    if (!res.ok) {
      const err = new Error(`Semantic Scholar HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const data = await res.json();
    return data.data || [];
  };
  await sleep(1100);
  try {
    return await doFetch();
  } catch (err) {
    if (err.status === 429 || err.status >= 500) {
      await sleep(5000);
      return doFetch();
    }
    throw err;
  }
}

// arXiv returns an Atom XML feed; decode the handful of entities it emits and
// collapse the whitespace it wraps titles/summaries in.
function decodeXml(s) {
  return String(s)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

// Build an arXiv search_query that AND-joins the query's terms across the all:
// field. arXiv treats a bare space-separated `all:` query as an OR, which floods
// results with papers matching just one generic word (e.g. "risk" alone pulls in
// finance/DeFi papers unrelated to the topic). AND-ing the meaningful terms
// (dropping 1–2 char stopwords) keeps only papers that mention every term, which
// for "BIM risk assessment" is the difference between portfolio-risk noise and
// actual BIM/construction papers. Falls back to the raw query if nothing survives.
function buildArxivSearchQuery(query) {
  const terms = String(query)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2);
  if (terms.length === 0) return 'all:' + encodeURIComponent(query);
  return terms.map((t) => 'all:' + t).join(' AND ');
}

// arXiv asks clients to space requests ~3s apart. AND-join the terms, query the
// all: field, parse the Atom feed, retry once after 5s on failure.
async function searchArxiv(query) {
  const url =
    'http://export.arxiv.org/api/query?search_query=' +
    encodeURIComponent(buildArxivSearchQuery(query)) +
    '&max_results=10&sortBy=relevance';
  const doFetch = async () => {
    const res = await fetch(url, { headers: { 'User-Agent': 'mini-autoresearcher/1.0' } });
    if (!res.ok) {
      const err = new Error(`arXiv HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const xml = await res.text();
    const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) || [];
    return entries
      .map((e) => {
        const idMatch = e.match(/<id>([\s\S]*?)<\/id>/);
        const titleMatch = e.match(/<title>([\s\S]*?)<\/title>/);
        const summaryMatch = e.match(/<summary>([\s\S]*?)<\/summary>/);
        const yearMatch = e.match(/<published>(\d{4})/);
        const absUrl = idMatch ? decodeXml(idMatch[1]) : null;
        // Dedup key ignores the version suffix (…v1, …v2).
        const arxivId = absUrl ? absUrl.replace(/v\d+$/, '') : null;
        return {
          source: 'arxiv',
          external_id: arxivId,
          title: titleMatch ? decodeXml(titleMatch[1]) : '(untitled)',
          abstract: summaryMatch ? decodeXml(summaryMatch[1]) : '',
          year: yearMatch ? Number(yearMatch[1]) : null,
          url: absUrl,
        };
      })
      .filter((d) => d.external_id);
  };
  await sleep(3000);
  try {
    return await doFetch();
  } catch (err) {
    await sleep(5000);
    return doFetch();
  }
}

// Rank the built-in seed corpus by keyword overlap with topic + queries.
// Returns the ranked docs plus relevance signals for the gate: the best (max)
// raw token overlap and that overlap as a FRACTION of the distinct query tokens.
// The fraction is what the gate keys on — a raw count is fragile because a couple
// of generic words (e.g. "risk", "analysis") clear a low absolute threshold even
// on a completely off-topic corpus, whereas a fraction is normalized to query size.
function rankSeedCorpus(topic, queries) {
  const queryTokens = tokenSet(topic + ' ' + queries.join(' '));
  const corpus = db.prepare('SELECT * FROM seed_corpus').all();
  const scored = corpus
    .map((c) => {
      const docTokens = tokenSet(c.title + ' ' + c.abstract);
      let overlap = 0;
      for (const t of queryTokens) if (docTokens.has(t)) overlap++;
      return { doc: c, overlap };
    })
    .sort((a, b) => b.overlap - a.overlap);
  const bestOverlap = scored.length ? scored[0].overlap : 0;
  const docs = scored.slice(0, 15).map(({ doc: c }) => ({
    source: 'seed_corpus',
    external_id: String(c.id),
    title: c.title,
    abstract: c.abstract,
    year: c.year,
    url: c.url,
  }));
  return { docs, bestOverlap };
}

// The best-matching seed doc must share at least this many distinct tokens with
// the topic+queries to count as relevant grounding; below it the corpus is
// off-topic noise. Calibrated against the corpus (topic+LLM-expanded queries):
// clearly off-domain topics (BIM, quantum) land at 0–2 shared tokens, genuine
// e-commerce growth topics land at 4–8, so a threshold of 3 cleanly separates them.
// A raw count is used rather than a fraction because the LLM's query expansion
// varies in length and would otherwise dilute the ratio for a real match.
const SEED_RELEVANCE_MIN_OVERLAP = 3;
const MIN_ABSTRACT_LEN = 40;
const usableAbstract = (d) => d.abstract && d.abstract.length > MIN_ABSTRACT_LEN;

// Re-rank retrieved papers by how well they match the *whole topic*, not just the
// individual query that surfaced them. Each shared topic token is weighted by its
// inverse document frequency across the candidate set, so distinctive terms (e.g.
// "bim", "construction") dominate while generic ones ("risk", "management") that
// also match unrelated portfolio/AI papers are down-weighted. Without this, an AND
// query like "construction risk mitigation" pulls in finance papers that merely
// contain those common words, and they crowd out the genuinely on-topic results.
function rankByTopicRelevance(topic, candidates) {
  const topicTokens = tokenSet(topic);
  const N = candidates.length || 1;
  const df = new Map(); // token -> number of candidate docs containing it
  const docTokens = candidates.map((d) => {
    const ts = tokenSet(d.title + ' ' + d.abstract);
    for (const t of ts) df.set(t, (df.get(t) || 0) + 1);
    return ts;
  });
  const idf = (t) => Math.log((N + 1) / ((df.get(t) || 0) + 1)) + 1;
  return candidates
    .map((d, i) => {
      let score = 0;
      for (const t of topicTokens) if (docTokens[i].has(t)) score += idf(t);
      return { doc: d, score };
    })
    .sort((a, b) => b.score - a.score);
}

async function stageRetrieval(sessionId, topic, domain) {
  stageChange(sessionId, 'retrieval', 'running');
  log(sessionId, 'retrieval', `Decomposing topic "${topic}" into search queries…`);

  let queries = [];
  try {
    const parsed = await callLLM(queryDecompositionPrompt(topic, domain), { label: 'decompose' });
    queries = (parsed.queries || []).filter((q) => typeof q === 'string' && q.trim()).slice(0, 6);
  } catch (err) {
    log(sessionId, 'retrieval', `Query decomposition failed (${err.message}); using raw topic as single query`, 'warn');
  }
  if (queries.length === 0) queries = [topic];
  log(sessionId, 'retrieval', `Search queries: ${queries.map((q) => `"${q}"`).join(', ')}`);

  let docs = [];

  if (domain === 'growth-experiments') {
    // Growth preset is grounded in the purpose-built (e-commerce) seed corpus by
    // design — but only if the topic is actually on-topic for it. Surface the
    // overlap and apply the same relevance gate the research tier-3 fallback uses,
    // so an off-domain topic (e.g. a BIM/construction query) fails loudly instead
    // of being silently grounded on unrelated e-commerce experiments.
    const { docs: seedDocs, bestOverlap } = rankSeedCorpus(topic, queries);
    log(sessionId, 'retrieval', `Ranked seed corpus by keyword overlap: best-matching doc shares ${bestOverlap} distinct tokens with the topic (relevance threshold ${SEED_RELEVANCE_MIN_OVERLAP})`);
    if (bestOverlap < SEED_RELEVANCE_MIN_OVERLAP) {
      log(
        sessionId,
        'retrieval',
        `Retrieval failed: seed corpus is off-topic for "${topic}" (best overlap ${bestOverlap} < ${SEED_RELEVANCE_MIN_OVERLAP} shared tokens). The growth-experiments corpus covers e-commerce experiments — use the "research" domain for this topic.`,
        'error'
      );
      stageChange(sessionId, 'retrieval', 'failed');
      throw new Error('seed corpus is off-topic for this topic — try the research domain');
    }
    docs = seedDocs;
    log(sessionId, 'retrieval', `Seed-corpus relevance gate passed (${bestOverlap} shared tokens) — keeping ${docs.length} documents`);
  } else {
    // Research preset: arXiv primary → Semantic Scholar secondary → seed corpus (gated).
    const byId = new Map();

    // --- Tier 1: arXiv (primary) ---
    log(sessionId, 'retrieval', 'Source 1/3: querying arXiv (primary)…');
    for (const q of queries) {
      try {
        const papers = await searchArxiv(q);
        let added = 0;
        for (const p of papers) {
          if (!p.external_id || byId.has(p.external_id)) continue;
          byId.set(p.external_id, p);
          added++;
        }
        log(sessionId, 'retrieval', `arXiv "${q}": ${papers.length} results (${added} new)`);
      } catch (err) {
        log(sessionId, 'retrieval', `arXiv failed for "${q}": ${err.message}`, 'warn');
      }
    }
    const arxivUsable = [...byId.values()].filter(usableAbstract).length;
    log(sessionId, 'retrieval', `arXiv total: ${arxivUsable} usable documents (with abstracts)`);

    // --- Tier 2: Semantic Scholar (secondary, only if arXiv thin) ---
    if (arxivUsable < 8) {
      log(sessionId, 'retrieval', `arXiv returned fewer than 8 usable docs — falling back to Semantic Scholar (secondary)`, 'warn');
      for (const q of queries) {
        try {
          const papers = await searchSemanticScholar(q);
          let added = 0;
          for (const p of papers) {
            const key = p.paperId ? `s2:${p.paperId}` : null;
            if (!key || byId.has(key)) continue;
            byId.set(key, {
              source: 'semantic_scholar',
              external_id: p.paperId,
              title: p.title || '(untitled)',
              abstract: p.abstract || '',
              year: p.year || null,
              url: p.url || null,
            });
            added++;
          }
          log(sessionId, 'retrieval', `Semantic Scholar "${q}": ${papers.length} papers (${added} new)`);
        } catch (err) {
          log(sessionId, 'retrieval', `Semantic Scholar failed for "${q}": ${err.message}`, 'warn');
        }
      }
    } else {
      log(sessionId, 'retrieval', 'arXiv sufficient — skipping Semantic Scholar secondary');
    }

    // Re-rank the full candidate pool by topic relevance (IDF-weighted) and keep the
    // most on-topic 15 — insertion order would otherwise let an early generic query
    // fill the slots with tangential papers.
    const ranked = rankByTopicRelevance(topic, [...byId.values()].filter(usableAbstract));
    docs = ranked.slice(0, 15).map((r) => r.doc);
    if (ranked.length) {
      const preview = ranked.slice(0, 3).map((r) => `"${r.doc.title.slice(0, 50)}" (rel ${r.score.toFixed(1)})`).join(', ');
      log(sessionId, 'retrieval', `Ranked ${ranked.length} arXiv papers by topic relevance — top: ${preview}`);
    }

    // No seed-corpus fallback in the research domain. The e-commerce seed corpus is
    // never valid grounding for a research topic, so if both live sources yield
    // nothing usable we fail the session gracefully rather than grounding on
    // irrelevant documents. (The seed corpus is only reachable via the
    // growth-experiments branch above.)
    if (docs.length === 0) {
      log(
        sessionId,
        'retrieval',
        'No relevant grounding found for this topic',
        'error'
      );
      stageChange(sessionId, 'retrieval', 'failed');
      throw new Error('No relevant grounding found for this topic');
    }
  }

  const insert = db.prepare(
    'INSERT INTO documents (session_id, source, external_id, title, abstract, year, url) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const saved = docs.map((d, i) => {
    const info = insert.run(sessionId, d.source, d.external_id, d.title, d.abstract, d.year, d.url);
    return { ...d, id: info.lastInsertRowid, n: i + 1 }; // n is the [Dn] label
  });

  counter(sessionId, 'papers', saved.length);
  log(sessionId, 'retrieval', `Retrieval complete: ${saved.length} grounding documents`);
  stageChange(sessionId, 'retrieval', 'done');
  return saved;
}

// ---------- Stage B: Generation ----------

async function stageGeneration(sessionId, topic, domain, ideaTarget, docs) {
  stageChange(sessionId, 'generation', 'running');
  const context = buildContext(docs);
  const overTarget = Math.ceil(ideaTarget * 1.8);
  const batches = Math.max(1, Math.ceil((overTarget - 2) / 5)); // cross-pollination adds ~2
  log(sessionId, 'generation', `Target ${ideaTarget} ideas → over-generating ~${overTarget} (${batches} base batch(es) + cross-pollination)`);

  const ideas = [];
  const runBatch = async (b, pass) => {
    try {
      const parsed = await callLLM(baseIdeasPrompt(topic, domain, context, b), { label: `base-batch-${b}` });
      const arr = Array.isArray(parsed) ? parsed : parsed.ideas || [];
      const valid = arr.map((r) => normalizeIdea(r, 'base')).filter(Boolean);
      ideas.push(...valid);
      log(sessionId, 'generation', `Base batch ${b}${pass > 1 ? ` (pass ${pass})` : ''}: ${valid.length} ideas`);
      counter(sessionId, 'ideas_generated', ideas.length);
    } catch (err) {
      log(sessionId, 'generation', `Base batch ${b}${pass > 1 ? ` (pass ${pass})` : ''} skipped: ${err.message}`, 'warn');
    }
  };

  for (let b = 1; b <= batches; b++) await runBatch(b, 1);

  // If every batch failed (e.g. a 503 storm), one more full pass before giving up.
  if (ideas.length === 0) {
    log(sessionId, 'generation', 'All base batches failed — retrying generation once', 'warn');
    for (let b = 1; b <= batches; b++) await runBatch(b, 2);
  }

  if (ideas.length === 0) throw new Error('Generation produced no ideas — cannot continue');

  // Cross-pollination: find the two most dissimilar base ideas.
  if (ideas.length >= 2) {
    let worstPair = [0, 1];
    let worstSim = Infinity;
    for (let i = 0; i < ideas.length; i++) {
      for (let j = i + 1; j < ideas.length; j++) {
        const sim = jaccard(ideas[i].title + ' ' + ideas[i].problem, ideas[j].title + ' ' + ideas[j].problem);
        if (sim < worstSim) {
          worstSim = sim;
          worstPair = [i, j];
        }
      }
    }
    const [a, bIdx] = worstPair;
    log(sessionId, 'generation', `Cross-pollinating most dissimilar pair (similarity ${worstSim.toFixed(2)}): "${ideas[a].title}" × "${ideas[bIdx].title}"`);
    try {
      const parsed = await callLLM(crossPollinationPrompt(topic, ideas[a], ideas[bIdx], context), { label: 'cross-pollination' });
      const arr = Array.isArray(parsed) ? parsed : parsed.ideas || [];
      const hybrids = arr.slice(0, 2).map((r) => normalizeIdea(r, 'cross_pollination')).filter(Boolean);
      ideas.push(...hybrids);
      log(sessionId, 'generation', `Cross-pollination: ${hybrids.length} hybrid ideas`);
    } catch (err) {
      log(sessionId, 'generation', `Cross-pollination skipped: ${err.message}`, 'warn');
    }
  }

  // Persist ideas, mapping evidence [Dn] labels to real document row ids.
  const docByLabel = new Map(docs.map((d) => [`D${d.n}`, d.id]));
  const insert = db.prepare(
    `INSERT INTO ideas (session_id, strategy, title, problem, methodology, validation, evidence_doc_ids)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const saved = ideas.map((idea) => {
    const evidenceIds = idea.evidence.map((label) => docByLabel.get(label)).filter(Boolean);
    const info = insert.run(
      sessionId, idea.strategy, idea.title, idea.problem, idea.methodology, idea.validation,
      JSON.stringify(evidenceIds)
    );
    return { ...idea, id: info.lastInsertRowid, evidenceIds };
  });

  counter(sessionId, 'ideas_generated', saved.length);
  log(sessionId, 'generation', `Generation complete: ${saved.length} candidate ideas`);
  stageChange(sessionId, 'generation', 'done');
  return saved;
}

// ---------- Stage B (comparison): ungrounded generation ----------
// Grounding-comparison mode (F1): a second Stage-B pass that generates ideas with
// NO retrieved context, persisted with grounded=0. These deliberately SKIP stages
// C/D (no scoring, dedupe, or panel review) — they exist only for side-by-side
// display against the grounded set. Fully resilient: never throws, so it can never
// break the main (grounded) pipeline.
async function stageGenerationUngrounded(sessionId, topic, domain, ideaTarget) {
  const overTarget = Math.ceil(ideaTarget * 1.8);
  const batches = Math.max(1, Math.ceil((overTarget - 2) / 5));
  log(sessionId, 'generation', `Compare-grounding: re-running Stage B with NO context (${batches} batch(es), cross-pollination skipped)`);

  const ideas = [];
  for (let b = 1; b <= batches; b++) {
    try {
      const parsed = await callLLM(baseIdeasPromptUngrounded(topic, domain, b), { label: `ungrounded-batch-${b}` });
      const arr = Array.isArray(parsed) ? parsed : parsed.ideas || [];
      const valid = arr.map((r) => normalizeIdea(r, 'ungrounded')).filter(Boolean);
      ideas.push(...valid);
      log(sessionId, 'generation', `Ungrounded batch ${b}: ${valid.length} ideas (no grounding)`);
    } catch (err) {
      log(sessionId, 'generation', `Ungrounded batch ${b} skipped: ${err.message}`, 'warn');
    }
  }

  if (ideas.length === 0) {
    log(sessionId, 'generation', 'Compare-grounding: ungrounded pass produced no ideas', 'warn');
    return;
  }

  const insert = db.prepare(
    `INSERT INTO ideas (session_id, strategy, title, problem, methodology, validation, evidence_doc_ids, grounded)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0)`
  );
  for (const idea of ideas) {
    insert.run(sessionId, idea.strategy, idea.title, idea.problem, idea.methodology, idea.validation, '[]');
  }
  log(sessionId, 'generation', `Compare-grounding: stored ${ideas.length} ungrounded ideas for comparison`);
}

// ---------- Stage C: Selection ----------

async function stageSelection(sessionId, topic, ideaTarget, ideas) {
  stageChange(sessionId, 'selection', 'running');
  log(sessionId, 'selection', `Scoring ${ideas.length} ideas on novelty / feasibility / clarity / impact…`);

  const ideasBlock = ideas
    .map((idea, i) => `Idea ${i}: ${idea.title}\nProblem: ${idea.problem}\nMethodology: ${idea.methodology}\nValidation: ${idea.validation}`)
    .join('\n\n');

  let scores = [];
  try {
    const parsed = await callLLM(scoringPrompt(topic, ideasBlock), { label: 'scoring' });
    scores = Array.isArray(parsed) ? parsed : parsed.scores || [];
  } catch (err) {
    log(sessionId, 'selection', `Scoring call failed: ${err.message} — assigning neutral scores`, 'warn');
  }

  const scoreByIndex = new Map();
  for (const s of scores) {
    if (s && Number.isInteger(s.ideaIndex)) scoreByIndex.set(s.ideaIndex, s);
  }
  if (scoreByIndex.size < ideas.length) {
    log(sessionId, 'selection', `Scorer returned ${scoreByIndex.size}/${ideas.length} score objects — unscored ideas get neutral 3.0s`, 'warn');
  }

  const updateScores = db.prepare(
    `UPDATE ideas SET score_novelty=?, score_feasibility=?, score_clarity=?, score_impact=?, score_weighted=? WHERE id=?`
  );
  for (let i = 0; i < ideas.length; i++) {
    const s = scoreByIndex.get(i) || {};
    const novelty = clampScore(s.novelty) ?? 3.0;
    const feasibility = clampScore(s.feasibility) ?? 3.0;
    const clarity = clampScore(s.clarity) ?? 3.0;
    const impact = clampScore(s.impact) ?? 3.0;
    const weighted =
      novelty * WEIGHTS.novelty + feasibility * WEIGHTS.feasibility +
      clarity * WEIGHTS.clarity + impact * WEIGHTS.impact;
    Object.assign(ideas[i], { novelty, feasibility, clarity, impact, weighted });
    updateScores.run(novelty, feasibility, clarity, impact, weighted, ideas[i].id);
    log(sessionId, 'selection', `Scored "${ideas[i].title}" → ${weighted.toFixed(2)} (N${novelty} F${feasibility} C${clarity} I${impact})${s.note ? ' — ' + s.note : ''}`);
  }

  // Dedupe: token-set Jaccard over title+problem; drop the lower-scoring twin.
  const sorted = [...ideas].sort((a, b) => b.weighted - a.weighted);
  const kept = [];
  const markDropped = db.prepare('UPDATE ideas SET dropped_reason=? WHERE id=?');
  for (const idea of sorted) {
    const dup = kept.find(
      (k) => jaccard(k.title + ' ' + k.problem, idea.title + ' ' + idea.problem) > JACCARD_DUP_THRESHOLD
    );
    if (dup) {
      idea.dropped = 'duplicate';
      markDropped.run('duplicate', idea.id);
      log(sessionId, 'selection', `Dropped duplicate: "${idea.title}" (too similar to "${dup.title}")`, 'warn');
    } else {
      kept.push(idea);
    }
  }

  const selected = kept.slice(0, ideaTarget);
  const markSelected = db.prepare('UPDATE ideas SET selected=1 WHERE id=?');
  for (const idea of selected) markSelected.run(idea.id);
  for (const idea of kept.slice(ideaTarget)) {
    markDropped.run('low_score', idea.id);
    log(sessionId, 'selection', `Dropped low-score: "${idea.title}" (${idea.weighted.toFixed(2)})`);
  }

  counter(sessionId, 'ideas_selected', selected.length);
  log(sessionId, 'selection', `Selection complete: ${selected.length} selected, ${ideas.length - selected.length} filtered out`);
  stageChange(sessionId, 'selection', 'done');
  return selected;
}

// ---------- Stage D: Panel review ----------

async function stagePanel(sessionId, selected, docs) {
  stageChange(sessionId, 'panel', 'running');
  log(sessionId, 'panel', `Panel review of ${selected.length} ideas (technical + novelty reviewer + aggregator each)…`);

  const docById = new Map(docs.map((d) => [d.id, d]));
  const insertReview = db.prepare(
    'INSERT INTO reviews (idea_id, reviewer, scores_json, strengths, weaknesses, verdict) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const updateIdea = db.prepare('UPDATE ideas SET unified_score=? WHERE id=?');

  const results = [];
  for (const idea of selected) {
    let technical = null;
    let novelty = null;

    try {
      technical = await callLLM(technicalReviewPrompt(idea), { label: `tech-review-${idea.id}` });
      insertReview.run(
        idea.id, 'technical',
        JSON.stringify({ feasibility: technical.feasibility, soundness: technical.soundness, complexity: technical.complexity }),
        JSON.stringify(technical.strengths || []), JSON.stringify(technical.weaknesses || []),
        String(technical.verdict || '')
      );
      log(sessionId, 'panel', `Technical review of "${idea.title}": feasibility ${technical.feasibility}, soundness ${technical.soundness}`);
    } catch (err) {
      log(sessionId, 'panel', `Technical review failed for "${idea.title}": ${err.message}`, 'warn');
    }

    try {
      const evidenceBlock =
        idea.evidenceIds.slice(0, 3)
          .map((docId) => docById.get(docId))
          .filter(Boolean)
          .map((d) => `- ${d.title}: ${String(d.abstract || '').slice(0, 400)}`)
          .join('\n') || '(no evidence documents resolved)';
      novelty = await callLLM(noveltyReviewPrompt(idea, evidenceBlock), { label: `novelty-review-${idea.id}` });
      insertReview.run(
        idea.id, 'novelty',
        JSON.stringify({ originality: novelty.originality }),
        JSON.stringify(novelty.strengths || []), JSON.stringify(novelty.weaknesses || []),
        String(novelty.verdict || '')
      );
      log(sessionId, 'panel', `Novelty review of "${idea.title}": originality ${novelty.originality}`);
    } catch (err) {
      log(sessionId, 'panel', `Novelty review failed for "${idea.title}": ${err.message}`, 'warn');
    }

    if (technical || novelty) {
      try {
        const meta = await callLLM(aggregatorPrompt(idea, technical, novelty), { label: `aggregate-${idea.id}` });
        insertReview.run(
          idea.id, 'aggregator', null,
          JSON.stringify(meta.key_strengths || []), JSON.stringify(meta.key_risks || []),
          JSON.stringify({ summary: meta.summary || '', recommendation: meta.recommendation || '' })
        );
        log(sessionId, 'panel', `Meta-review of "${idea.title}": ${meta.recommendation || 'done'}`);
      } catch (err) {
        log(sessionId, 'panel', `Aggregator failed for "${idea.title}": ${err.message}`, 'warn');
      }
    }

    // Unified score computed in code: weighted mean of panel scores + stage-C weighted score.
    const parts = [];
    if (technical) {
      const t = [clampScore(technical.feasibility), clampScore(technical.soundness), clampScore(technical.complexity)].filter((v) => v != null);
      if (t.length) parts.push({ value: t.reduce((a, b) => a + b, 0) / t.length, weight: 0.4 });
    }
    if (novelty && clampScore(novelty.originality) != null) {
      parts.push({ value: clampScore(novelty.originality), weight: 0.3 });
    }
    parts.push({ value: idea.weighted, weight: 0.3 });
    const totalW = parts.reduce((a, p) => a + p.weight, 0);
    const unified = parts.reduce((a, p) => a + p.value * p.weight, 0) / totalW;
    idea.unified = unified;
    updateIdea.run(unified, idea.id);
    results.push(idea);
  }

  // Final ranking.
  results.sort((a, b) => b.unified - a.unified);
  const updateRank = db.prepare('UPDATE ideas SET final_rank=? WHERE id=?');
  results.forEach((idea, i) => {
    updateRank.run(i + 1, idea.id);
    log(sessionId, 'panel', `Rank #${i + 1}: "${idea.title}" (unified ${idea.unified.toFixed(2)})`);
  });

  stageChange(sessionId, 'panel', 'done');
  return results;
}

// ---------- Orchestrator ----------

export async function runPipeline(sessionId) {
  const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(sessionId);
  if (!session) return;
  const { topic, domain, idea_target: ideaTarget } = session;

  const setStatus = (status, error = null, finished = false) =>
    db.prepare('UPDATE sessions SET status=?, error=?, finished_at=CASE WHEN ? THEN datetime(\'now\') ELSE finished_at END WHERE id=?')
      .run(status, error, finished ? 1 : 0, sessionId);

  // F3: run stats. LLM calls are counted in callLLM via the AsyncLocalStorage store;
  // wall time and doc count are recorded here. Persisted on both success and failure.
  const stats = { llmCalls: 0 };
  const startedAt = Date.now();
  const persistStats = () => {
    const docsCount = db.prepare('SELECT COUNT(*) n FROM documents WHERE session_id=?').get(sessionId).n;
    db.prepare('UPDATE sessions SET llm_calls=?, wall_ms=?, docs_count=? WHERE id=?')
      .run(stats.llmCalls, Date.now() - startedAt, docsCount, sessionId);
  };

  await statsStore.run(stats, async () => {
    try {
      setStatus('running');
      log(sessionId, 'pipeline', `Session started — topic "${topic}", domain ${domain}, target ${ideaTarget} ideas`);

      const docs = await stageRetrieval(sessionId, topic, domain);
      const ideas = await stageGeneration(sessionId, topic, domain, ideaTarget, docs);
      const selected = await stageSelection(sessionId, topic, ideaTarget, ideas);
      await stagePanel(sessionId, selected, docs);

      // F1: optional ungrounded comparison pass (skips C/D, never fatal).
      if (session.compare_grounding) {
        await stageGenerationUngrounded(sessionId, topic, domain, ideaTarget);
      }

      persistStats();
      setStatus('done', null, true);
      log(sessionId, 'pipeline', `Pipeline complete ✔ (${stats.llmCalls} LLM calls, ${((Date.now() - startedAt) / 1000).toFixed(0)}s)`);
      broadcast(sessionId, 'done', { sessionId });
    } catch (err) {
      console.error(`[pipeline ${sessionId}]`, err);
      persistStats();
      setStatus('failed', err.message, true);
      log(sessionId, 'pipeline', `Pipeline failed: ${err.message}`, 'error');
      broadcast(sessionId, 'failed', { error: err.message });
    }
  });
}
