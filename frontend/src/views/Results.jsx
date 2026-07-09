import React, { useEffect, useState } from 'react';
import { fetchResults, fetchLogs, refineIdea, deepDive, API_BASE } from '../api.js';
import LogFeed from '../components/LogFeed.jsx';
import { useToast } from '../components/Toast.jsx';

// F3: format wall_ms as "2m 41s" / "45s".
function fmtDuration(ms) {
  if (ms == null) return null;
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

function ScoreTable({ idea }) {
  const rows = [
    ['Novelty', idea.score_novelty, '0.30'],
    ['Feasibility', idea.score_feasibility, '0.25'],
    ['Clarity', idea.score_clarity, '0.20'],
    ['Impact', idea.score_impact, '0.25'],
  ];
  return (
    <table className="score-table">
      <thead>
        <tr><th>Facet</th><th>Score</th><th>Weight</th></tr>
      </thead>
      <tbody>
        {rows.map(([name, val, w]) => (
          <tr key={name}>
            <td>{name}</td>
            <td>{val != null ? Number(val).toFixed(1) : '—'}</td>
            <td className="dim">{w}</td>
          </tr>
        ))}
        <tr className="total-row">
          <td>Weighted</td>
          <td>{idea.score_weighted != null ? Number(idea.score_weighted).toFixed(2) : '—'}</td>
          <td />
        </tr>
        <tr className="total-row">
          <td>Unified (post-panel)</td>
          <td>{idea.unified_score != null ? Number(idea.unified_score).toFixed(2) : '—'}</td>
          <td />
        </tr>
      </tbody>
    </table>
  );
}

function ReviewCard({ review, title }) {
  if (!review) return <div className="review-card dim">No {title.toLowerCase()} recorded.</div>;
  return (
    <div className="review-card">
      <h4>{title}</h4>
      {review.scores && (
        <div className="review-scores">
          {Object.entries(review.scores).map(([k, v]) => (
            <span key={k} className="score-pill">{k}: {v}</span>
          ))}
        </div>
      )}
      {review.strengths?.length > 0 && (
        <div>
          <div className="mini-label plus">STRENGTHS</div>
          <ul>{review.strengths.map((s, i) => <li key={i}>{s}</li>)}</ul>
        </div>
      )}
      {review.weaknesses?.length > 0 && (
        <div>
          <div className="mini-label minus">WEAKNESSES</div>
          <ul>{review.weaknesses.map((s, i) => <li key={i}>{s}</li>)}</ul>
        </div>
      )}
      {review.verdict && <p className="verdict">{review.verdict}</p>}
    </div>
  );
}

function EvidenceList({ evidence }) {
  if (!evidence || evidence.length === 0) return null;
  return (
    <div className="evidence-block">
      <div className="mini-label">EVIDENCE DOCUMENTS</div>
      <ul>
        {evidence.map((d) => (
          <li key={d.id}>
            {d.url && d.url.startsWith('http') ? (
              <a href={d.url} target="_blank" rel="noreferrer">{d.title}</a>
            ) : (
              <span>{d.title}</span>
            )}
            {d.year ? <span className="dim"> ({d.year})</span> : null}
            <span className="dim"> — {d.source}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// F1: inline "What should change?" box. On submit, POST refine and hand the new
// version back to the parent via onRefined; the original idea is left untouched.
function RefineBox({ ideaId, onRefined }) {
  const [openInput, setOpenInput] = useState(false);
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const toast = useToast();

  const submit = async () => {
    const fb = text.trim();
    if (!fb || submitting) return;
    setSubmitting(true);
    try {
      const newIdea = await refineIdea(ideaId, fb);
      onRefined(newIdea);
      setText('');
      setOpenInput(false);
      toast('Idea refined', 'success');
    } catch (e) {
      toast(`Refine failed: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  if (!openInput) {
    return <button className="refine-btn" onClick={() => setOpenInput(true)}>✎ Refine</button>;
  }
  return (
    <div className="refine-box">
      <input
        className="refine-input"
        value={text}
        maxLength={300}
        autoFocus
        placeholder="What should change?"
        disabled={submitting}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
      />
      <span className="refine-count">{text.length}/300</span>
      <button className="refine-submit" onClick={submit} disabled={!text.trim() || submitting}>
        {submitting ? 'Refining…' : 'Submit'}
      </button>
      <button className="refine-cancel" onClick={() => { setOpenInput(false); setText(''); }} disabled={submitting}>
        Cancel
      </button>
    </div>
  );
}

// F1: a refined version (v2, v3, …), rendered beneath its parent with the feedback
// that produced it. Recurses to support refining a refinement.
function RefinementPanel({ idea, childrenOf, onRefined, version }) {
  const kids = childrenOf[idea.id] || [];
  return (
    <div className="refinement-panel">
      <div className="refinement-head">
        <span className="version-badge">v{version} · refined</span>
        <span className="refinement-title">{idea.title}</span>
      </div>
      {idea.refine_feedback && (
        <div className="refine-feedback"><span className="mini-label">FEEDBACK</span> “{idea.refine_feedback}”</div>
      )}
      <div className="facets">
        <div className="facet"><div className="mini-label">PROBLEM</div><p>{idea.problem}</p></div>
        <div className="facet"><div className="mini-label">METHODOLOGY</div><p>{idea.methodology}</p></div>
        <div className="facet"><div className="mini-label">VALIDATION</div><p>{idea.validation}</p></div>
      </div>
      <EvidenceList evidence={idea.evidence} />
      <RefineBox ideaId={idea.id} onRefined={onRefined} />
      {kids.map((k) => (
        <RefinementPanel key={k.id} idea={k} childrenOf={childrenOf} onRefined={onRefined} version={version + 1} />
      ))}
    </div>
  );
}

// F2: rendered deep-dive brief with clear section headings + download/regenerate.
function DeepDiveBrief({ idea, brief, onRegenerate, regenerating }) {
  const pe = brief.proposed_experiment || {};
  return (
    <div className="deepdive-panel">
      <div className="deepdive-head">
        <h4>◆ DEEP-DIVE BRIEF</h4>
        <div className="deepdive-actions">
          <a className="report-btn" href={`${API_BASE}/api/ideas/${idea.id}/deep-dive.md`} download>⬇ DOWNLOAD BRIEF</a>
          <button className="log-replay-toggle" onClick={onRegenerate} disabled={regenerating}>
            {regenerating ? 'Regenerating…' : '↻ REGENERATE'}
          </button>
        </div>
      </div>
      <div className="dd-section"><div className="mini-label">SUMMARY</div><p>{brief.summary}</p></div>
      <div className="dd-section">
        <div className="mini-label">PROPOSED EXPERIMENT</div>
        <p><b>Design.</b> {pe.design || '—'}</p>
        <p><b>Duration.</b> {pe.duration || '—'}</p>
        <p><b>Resources.</b> {pe.resources || '—'}</p>
      </div>
      <div className="dd-section">
        <div className="mini-label plus">SUCCESS METRICS</div>
        <ul>{(brief.success_metrics || []).map((m, i) => <li key={i}>{m}</li>)}</ul>
      </div>
      <div className="dd-section">
        <div className="mini-label minus">KEY RISKS</div>
        <ul>{(brief.key_risks || []).map((r, i) => (
          <li key={i}><b>{r.risk || String(r)}</b>{r.mitigation ? <> — <span className="dim">Mitigation:</span> {r.mitigation}</> : null}</li>
        ))}</ul>
      </div>
      <div className="dd-section">
        <div className="mini-label">NEXT STEPS</div>
        <ol>{(brief.next_steps || []).map((s, i) => <li key={i}>{s}</li>)}</ol>
      </div>
      <div className="dd-section">
        <div className="mini-label">OPEN QUESTIONS</div>
        <ul>{(brief.open_questions || []).map((q, i) => <li key={i}>{q}</li>)}</ul>
      </div>
    </div>
  );
}

// F2: deep-dive button + panel. Initial brief comes from /results (SQLite, no LLM);
// generating/regenerating makes exactly one LLM call.
function DeepDiveSection({ idea, prominent }) {
  const [brief, setBrief] = useState(idea.deep_dive?.content || null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const toast = useToast();

  const run = async (regenerate) => {
    if (loading) return;
    setLoading(true);
    try {
      const r = await deepDive(idea.id, regenerate);
      setBrief(r.content);
      setOpen(true);
      if (!r.cached) toast('Deep-dive brief ready', 'success');
    } catch (e) {
      toast(`Deep dive failed: ${e.message}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="deepdive-row">
      {!brief && (
        <button className={`deepdive-btn ${prominent ? 'prominent' : ''}`} onClick={() => run(false)} disabled={loading}>
          {loading ? 'Generating…' : '🔬 Deep dive'}
        </button>
      )}
      {brief && (
        <button className={`deepdive-btn ${prominent ? 'prominent' : ''}`} onClick={() => setOpen((o) => !o)}>
          {open ? '▾ Hide deep-dive brief' : '🔬 View deep-dive brief'}
        </button>
      )}
      {brief && open && (
        <DeepDiveBrief idea={idea} brief={brief} onRegenerate={() => run(true)} regenerating={loading} />
      )}
    </div>
  );
}

function IdeaCard({ idea, childrenOf = {}, onRefined = () => {} }) {
  const [open, setOpen] = useState(false);
  const technical = idea.reviews.find((r) => r.reviewer === 'technical');
  const novelty = idea.reviews.find((r) => r.reviewer === 'novelty');
  const meta = idea.reviews.find((r) => r.reviewer === 'aggregator');
  const refinements = childrenOf[idea.id] || [];

  return (
    <div className={`idea-card ${open ? 'open' : ''}`}>
      <div className="idea-head" onClick={() => setOpen(!open)}>
        <span className="rank-badge">#{idea.final_rank ?? '—'}</span>
        <span className="idea-title">{idea.title}</span>
        {idea.strategy === 'cross_pollination' && <span className="hybrid-tag">HYBRID</span>}
        <span className="unified-score">
          {idea.unified_score != null ? Number(idea.unified_score).toFixed(2) : '—'}
        </span>
        <span className="expander">{open ? '▾' : '▸'}</span>
      </div>

      {open && (
        <div className="idea-body">
          <div className="facets">
            <div className="facet"><div className="mini-label">PROBLEM</div><p>{idea.problem}</p></div>
            <div className="facet"><div className="mini-label">METHODOLOGY</div><p>{idea.methodology}</p></div>
            <div className="facet"><div className="mini-label">VALIDATION</div><p>{idea.validation}</p></div>
          </div>

          <ScoreTable idea={idea} />

          <div className="reviews-row">
            <ReviewCard review={technical} title="TECHNICAL REVIEW" />
            <ReviewCard review={novelty} title="NOVELTY REVIEW" />
          </div>

          {meta && (
            <div className="meta-review">
              <h4>⬢ META-REVIEW (AGGREGATOR)</h4>
              {meta.verdict?.summary && <p>{meta.verdict.summary}</p>}
              {meta.strengths?.length > 0 && (
                <p><span className="mini-label plus">KEY STRENGTHS</span> {meta.strengths.join(' · ')}</p>
              )}
              {meta.weaknesses?.length > 0 && (
                <p><span className="mini-label minus">KEY RISKS</span> {meta.weaknesses.join(' · ')}</p>
              )}
              {meta.verdict?.recommendation && <p className="verdict">→ {meta.verdict.recommendation}</p>}
            </div>
          )}

          <EvidenceList evidence={idea.evidence} />

          <div className="idea-actions">
            <div className="refine-row">
              <RefineBox ideaId={idea.id} onRefined={onRefined} />
            </div>
            <DeepDiveSection idea={idea} prominent={idea.final_rank === 1} />
          </div>
          {refinements.map((k) => (
            <RefinementPanel key={k.id} idea={k} childrenOf={childrenOf} onRefined={onRefined} version={2} />
          ))}
        </div>
      )}
    </div>
  );
}

// Lightweight card for the ungrounded comparison set: no rank, scores, reviews or
// evidence (those stages are skipped by design) — just the raw generated idea.
function UngroundedCard({ idea }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`idea-card ungrounded-card ${open ? 'open' : ''}`}>
      <div className="idea-head" onClick={() => setOpen(!open)}>
        <span className="idea-title">{idea.title}</span>
        <span className="ungrounded-tag">NO GROUNDING</span>
        <span className="expander">{open ? '▾' : '▸'}</span>
      </div>
      {open && (
        <div className="idea-body">
          <div className="facets">
            <div className="facet"><div className="mini-label">PROBLEM</div><p>{idea.problem}</p></div>
            <div className="facet"><div className="mini-label">METHODOLOGY</div><p>{idea.methodology}</p></div>
            <div className="facet"><div className="mini-label">VALIDATION</div><p>{idea.validation}</p></div>
          </div>
          <p className="dim">Not scored or reviewed — generated without retrieved evidence for comparison only.</p>
        </div>
      )}
    </div>
  );
}

export default function Results({ state, dispatch }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [showDropped, setShowDropped] = useState(false);
  const [logs, setLogs] = useState(null);
  const [showLogs, setShowLogs] = useState(false);
  const toast = useToast();

  useEffect(() => {
    setData(null);
    setError(null);
    setLogs(null);
    setShowLogs(false);
    fetchResults(state.sessionId)
      .then((d) => {
        setData(d);
        // A failed run has no ideas to show — surface its logs automatically so the
        // demo can walk straight to the error and the stages that led to it.
        if (d.session.status === 'failed') setShowLogs(true);
      })
      .catch((e) => { setError(e.message); toast(`Could not load results: ${e.message}`); });
  }, [state.sessionId]);

  // Lazy-load the persisted log history the first time the replay is opened.
  useEffect(() => {
    if (showLogs && logs === null) {
      fetchLogs(state.sessionId)
        .then((d) => setLogs(d.logs))
        .catch(() => { setLogs([]); toast('Could not load logs'); });
    }
  }, [showLogs, logs, state.sessionId]);

  if (error) return <div className="error-line big">✕ {error}</div>;
  if (!data) return <div className="dim pad">Loading results…</div>;

  const compare = data.session.compare_grounding === 1;

  // F1: refined ideas (parent_idea_id set) are nested under their parent, not shown
  // as top-level/dropped cards. Build the parent → children map for the chain.
  const childrenOf = {};
  for (const i of data.ideas) {
    if (i.parent_idea_id != null) (childrenOf[i.parent_idea_id] ||= []).push(i);
  }
  const isBase = (i) => i.parent_idea_id == null;
  const onRefined = (newIdea) => setData((prev) => ({ ...prev, ideas: [...prev.ideas, newIdea] }));

  const selected = data.ideas.filter((i) => i.grounded !== 0 && i.selected === 1 && isBase(i));
  const ungrounded = data.ideas.filter((i) => i.grounded === 0 && isBase(i));
  // Dropped = grounded candidates that didn't survive selection (never ungrounded or refined).
  const dropped = data.ideas.filter((i) => i.grounded !== 0 && i.selected !== 1 && isBase(i));

  return (
    <div className="view-results">
      <div className="live-header">
        <h2 className="panel-title">▸ RESULTS — “{data.session.topic}”</h2>
        <div className="results-header-actions">
          <a
            className="report-btn"
            href={`${API_BASE}/api/sessions/${state.sessionId}/report.md`}
            download
          >
            ⬇ DOWNLOAD REPORT
          </a>
          <button
            className={`log-replay-toggle ${showLogs ? 'on' : ''}`}
            onClick={() => setShowLogs((v) => !v)}
          >
            {showLogs ? '▾ HIDE LOG REPLAY' : '▸ LOG REPLAY'}
          </button>
          <span className={`session-status status-${data.session.status}`}>{data.session.status.toUpperCase()}</span>
        </div>
      </div>
      {(() => {
        const bits = [];
        if (data.session.llm_calls != null) bits.push(`${data.session.llm_calls} LLM calls`);
        if (data.session.wall_ms != null) bits.push(fmtDuration(data.session.wall_ms));
        if (data.session.docs_count != null) bits.push(`${data.session.docs_count} docs`);
        return bits.length ? <div className="stats-badge">{bits.join('  ·  ')}</div> : null;
      })()}

      {data.session.status === 'failed' && (
        <div className="error-line big">✕ Session failed: {data.session.error}</div>
      )}

      {showLogs && (
        <div className="log-replay">
          <div className="mini-label">◷ PIPELINE LOG REPLAY — {logs ? `${logs.length} lines` : 'loading…'}</div>
          <LogFeed logs={logs || []} autoScroll={false} emptyText="No logs recorded for this session." />
        </div>
      )}
      {data.session.status === 'running' && (
        <div className="dim pad">Pipeline still running — results below are partial. Refresh for updates.</div>
      )}

      {compare ? (
        <div className="compare-grid">
          <div className="compare-col">
            <div className="compare-head grounded">◉ WITH GROUNDING · {selected.length} ideas · evidence-backed</div>
            {selected.map((idea) => <IdeaCard key={idea.id} idea={idea} childrenOf={childrenOf} onRefined={onRefined} />)}
            {selected.length === 0 && <div className="dim pad">No grounded ideas.</div>}
          </div>
          <div className="compare-col">
            <div className="compare-head ungrounded">○ WITHOUT GROUNDING · {ungrounded.length} ideas · no evidence, unscored</div>
            {ungrounded.map((idea) => <UngroundedCard key={idea.id} idea={idea} />)}
            {ungrounded.length === 0 && <div className="dim pad">No ungrounded ideas produced.</div>}
          </div>
        </div>
      ) : (
        <div className="idea-list">
          {selected.map((idea) => <IdeaCard key={idea.id} idea={idea} childrenOf={childrenOf} onRefined={onRefined} />)}
          {selected.length === 0 && <div className="dim pad">No selected ideas yet.</div>}
        </div>
      )}

      {dropped.length > 0 && (
        <div className="dropped-section">
          <button className="dropped-toggle" onClick={() => setShowDropped(!showDropped)}>
            {showDropped ? '▾' : '▸'} FILTERED OUT ({dropped.length}) — transparency log
          </button>
          {showDropped && (
            <ul className="dropped-list">
              {dropped.map((idea) => (
                <li key={idea.id}>
                  <span className="drop-reason">[{idea.dropped_reason || 'not selected'}]</span>
                  <span className="dropped-title">{idea.title}</span>
                  {idea.score_weighted != null && (
                    <span className="dim"> — weighted {Number(idea.score_weighted).toFixed(2)}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
