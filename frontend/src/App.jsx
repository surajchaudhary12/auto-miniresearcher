import React, { useReducer, useCallback, useState } from 'react';
import NewSession from './views/NewSession.jsx';
import LiveRun from './views/LiveRun.jsx';
import Results from './views/Results.jsx';
import { ToastProvider } from './components/Toast.jsx';
import HowItWorks from './components/HowItWorks.jsx';

const MAX_LOG_LINES = 200;

export const initialRunState = {
  view: 'new', // 'new' | 'live' | 'results'
  sessionId: null,
  topic: '',
  stages: { retrieval: 'idle', generation: 'idle', selection: 'idle', panel: 'idle' },
  logs: [],
  counters: { papers: 0, ideas_generated: 0, ideas_selected: 0 },
  runStatus: null, // 'running' | 'done' | 'failed'
  error: null,
};

export function runReducer(state, action) {
  switch (action.type) {
    case 'start_run':
      return {
        ...initialRunState,
        view: 'live',
        sessionId: action.sessionId,
        topic: action.topic,
        runStatus: 'running',
      };
    case 'log':
      return { ...state, logs: [...state.logs, action.payload].slice(-MAX_LOG_LINES) };
    case 'stage_change':
      return {
        ...state,
        stages: { ...state.stages, [action.payload.stage]: action.payload.status },
      };
    case 'counter':
      return {
        ...state,
        counters: { ...state.counters, [action.payload.name]: action.payload.value },
      };
    case 'done':
      return { ...state, runStatus: 'done' };
    case 'failed':
      return { ...state, runStatus: 'failed', error: action.payload.error };
    case 'open_results':
      return { ...state, view: 'results', sessionId: action.sessionId, topic: action.topic || state.topic };
    case 'new_session':
      return { ...initialRunState };
    default:
      return state;
  }
}

export default function App() {
  const [state, dispatch] = useReducer(runReducer, initialRunState);
  const [showHelp, setShowHelp] = useState(false);

  const goNew = useCallback(() => dispatch({ type: 'new_session' }), []);

  return (
    <ToastProvider>
      <div className="app">
        <header className="topbar">
          <div className="brand" onClick={goNew} role="button" tabIndex={0}>
            <span className="brand-glyph">◉</span> MINI-AUTORESEARCHER
            <span className="brand-sub">transparent multi-agent ideation console</span>
          </div>
          <nav className="topnav">
            <button onClick={() => setShowHelp(true)}>HOW IT WORKS</button>
            <button className={state.view === 'new' ? 'active' : ''} onClick={goNew}>
              NEW SESSION
            </button>
            {state.sessionId && (
              <button
                className={state.view === 'live' ? 'active' : ''}
                onClick={() => state.runStatus && dispatch({ type: 'open_results', sessionId: state.sessionId })}
                disabled={state.view !== 'live' && !state.runStatus}
              >
                {state.view === 'live' ? 'LIVE RUN' : 'RESULTS'}
              </button>
            )}
          </nav>
        </header>

        <main>
          {state.view === 'new' && <NewSession dispatch={dispatch} />}
          {state.view === 'live' && <LiveRun state={state} dispatch={dispatch} />}
          {state.view === 'results' && <Results state={state} dispatch={dispatch} />}
        </main>
      </div>
      <HowItWorks open={showHelp} onClose={() => setShowHelp(false)} />
    </ToastProvider>
  );
}
