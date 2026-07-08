import React, { useEffect } from 'react';
import { API_BASE } from '../api.js';
import LogFeed from '../components/LogFeed.jsx';

const STAGES = [
  { key: 'retrieval', label: 'RETRIEVAL' },
  { key: 'generation', label: 'GENERATION' },
  { key: 'selection', label: 'SELECTION' },
  { key: 'panel', label: 'PANEL REVIEW' },
];

const COUNTERS = [
  { key: 'papers', label: 'DOCS RETRIEVED' },
  { key: 'ideas_generated', label: 'IDEAS GENERATED' },
  { key: 'ideas_selected', label: 'IDEAS SELECTED' },
];

export default function LiveRun({ state, dispatch }) {
  // Single SSE subscription driving the reducer.
  useEffect(() => {
    if (!state.sessionId) return;
    const es = new EventSource(`${API_BASE}/api/sessions/${state.sessionId}/events`);

    es.addEventListener('log', (e) => dispatch({ type: 'log', payload: JSON.parse(e.data) }));
    es.addEventListener('stage_change', (e) => dispatch({ type: 'stage_change', payload: JSON.parse(e.data) }));
    es.addEventListener('counter', (e) => dispatch({ type: 'counter', payload: JSON.parse(e.data) }));
    es.addEventListener('done', () => {
      dispatch({ type: 'done' });
      es.close();
    });
    es.addEventListener('failed', (e) => {
      dispatch({ type: 'failed', payload: JSON.parse(e.data) });
      es.close();
    });

    return () => es.close();
  }, [state.sessionId, dispatch]);

  return (
    <div className="view-live">
      <div className="live-header">
        <h2 className="panel-title">▸ LIVE RUN — “{state.topic}”</h2>
        {state.runStatus === 'done' && (
          <button className="run-btn small" onClick={() => dispatch({ type: 'open_results', sessionId: state.sessionId })}>
            VIEW RESULTS →
          </button>
        )}
      </div>

      <div className="stage-chips">
        {STAGES.map((s, i) => {
          const status = state.stages[s.key];
          return (
            <React.Fragment key={s.key}>
              {i > 0 && <span className="stage-arrow">→</span>}
              <div className={`stage-chip stage-${status}`}>
                <span className="chip-dot" />
                {s.label}
                <span className="chip-status">{status}</span>
              </div>
            </React.Fragment>
          );
        })}
      </div>

      <div className="counter-bar">
        {COUNTERS.map((c) => (
          <div className="counter" key={c.key}>
            <div className="counter-value">{state.counters[c.key]}</div>
            <div className="counter-label">{c.label}</div>
          </div>
        ))}
        <div className="counter">
          <div className={`counter-value status-${state.runStatus}`}>
            {state.runStatus === 'running' ? '◐' : state.runStatus === 'done' ? '●' : '✕'}
          </div>
          <div className="counter-label">{(state.runStatus || 'idle').toUpperCase()}</div>
        </div>
      </div>

      <LogFeed logs={state.logs} emptyText="Awaiting telemetry…" />

      {state.runStatus === 'failed' && <div className="error-line big">✕ RUN FAILED: {state.error}</div>}
    </div>
  );
}
