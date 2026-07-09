import React, { useEffect, useState } from 'react';
import { createSession, fetchSessions, setPin } from '../api.js';
import { useToast } from '../components/Toast.jsx';

const STATUS_GLYPH = { done: '●', running: '◐', failed: '✕', pending: '○' };

export default function NewSession({ dispatch }) {
  const [topic, setTopic] = useState('');
  const [domain, setDomain] = useState('growth-experiments');
  const [ideaTarget, setIdeaTarget] = useState(5);
  const [compareGrounding, setCompareGrounding] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [pinningId, setPinningId] = useState(null);
  const toast = useToast();

  function loadHistory() {
    setHistoryLoading(true);
    fetchSessions()
      .then(setHistory)
      .catch(() => { setHistory([]); toast('Could not load session history'); })
      .finally(() => setHistoryLoading(false));
  }

  useEffect(() => {
    loadHistory();
  }, []);

  async function togglePin(e, session) {
    e.stopPropagation(); // don't open the session when pinning
    if (pinningId) return;
    setPinningId(session.id);
    try {
      await setPin(session.id, !session.pinned);
      loadHistory(); // reload so pinned runs jump to the top (server-ordered)
    } catch {
      toast('Could not update pin');
    } finally {
      setPinningId(null);
    }
  }

  async function onRun(e) {
    e.preventDefault();
    if (!topic.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const { sessionId } = await createSession(topic.trim(), domain, ideaTarget, compareGrounding);
      dispatch({ type: 'start_run', sessionId, topic: topic.trim() });
    } catch (err) {
      setError(err.message);
      toast(err.message);
      setSubmitting(false);
    }
  }

  return (
    <div className="view-new">
      <section className="panel launch-panel">
        <h2 className="panel-title">▸ LAUNCH SEQUENCE</h2>
        <form onSubmit={onRun}>
          <label className="field">
            <span className="field-label">SEED TOPIC</span>
            <input
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. improving repeat purchase rate for first-time buyers"
              autoFocus
            />
          </label>

          <div className="field-row">
            <label className="field">
              <span className="field-label">DOMAIN PRESET</span>
              <select value={domain} onChange={(e) => setDomain(e.target.value)}>
                <option value="research">Research Ideas (arXiv)</option>
                <option value="growth-experiments">Growth Experiments (seed corpus)</option>
              </select>
            </label>

            <label className="field">
              <span className="field-label">
                IDEA COUNT — <b>{ideaTarget}</b>
              </span>
              <input
                type="range"
                min={3}
                max={8}
                value={ideaTarget}
                onChange={(e) => setIdeaTarget(Number(e.target.value))}
              />
            </label>
          </div>

          <label className="compare-toggle">
            <input
              type="checkbox"
              checked={compareGrounding}
              onChange={(e) => setCompareGrounding(e.target.checked)}
            />
            <span>
              Compare grounding
              <span className="dim"> — also generate ideas with NO retrieved context, side by side</span>
            </span>
          </label>

          <button className="run-btn" type="submit" disabled={!topic.trim() || submitting}>
            {submitting ? 'IGNITING…' : '▶ RUN PIPELINE'}
          </button>
          {error && <div className="error-line">⚠ {error}</div>}
        </form>
      </section>

      <section className="panel">
        <h2 className="panel-title">▸ SESSION HISTORY</h2>
        {historyLoading && <div className="dim">Loading history…</div>}
        {!historyLoading && history.length === 0 && (
          <div className="empty-state">
            <div className="empty-glyph">◍</div>
            <div>No runs yet.</div>
            <div className="dim">Enter a seed topic above and hit RUN PIPELINE to see your first run here.</div>
          </div>
        )}
        <ul className="history-list">
          {history.map((s) => (
            <li
              key={s.id}
              className={`history-item ${s.pinned ? 'pinned' : ''}`}
              onClick={() => dispatch({ type: 'open_results', sessionId: s.id, topic: s.topic })}
            >
              <button
                className={`pin-btn ${s.pinned ? 'on' : ''}`}
                title={s.pinned ? 'Unpin golden run' : 'Pin as golden run'}
                onClick={(e) => togglePin(e, s)}
                disabled={pinningId === s.id}
              >
                {s.pinned ? '📌' : '📍'}
              </button>
              <span className={`status-glyph status-${s.status}`}>{STATUS_GLYPH[s.status] || '○'}</span>
              <span className="history-topic">{s.topic}</span>
              {s.pinned ? <span className="pin-badge">GOLDEN</span> : null}
              <span className="history-meta">
                {s.domain} · {s.status === 'done' ? `${s.idea_count} final ideas` : s.status} · {s.created_at} UTC
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
