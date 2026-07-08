import React, { useEffect, useRef } from 'react';

// Shared log feed used by both the live run (SSE-driven) and the log-replay view
// (loaded from SQLite). `autoScroll` keeps a live run pinned to the newest line;
// replays leave it off so you can walk the pipeline from the top during a demo.
export default function LogFeed({ logs, autoScroll = true, emptyText = 'No logs.' }) {
  const ref = useRef(null);

  useEffect(() => {
    if (autoScroll && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [logs, autoScroll]);

  return (
    <div className="log-feed" ref={ref}>
      {logs.map((l, i) => (
        <div key={i} className={`log-line level-${l.level}`}>
          <span className="log-ts">{(l.ts || '').slice(11, 19)}</span>
          <span className="log-stage">[{l.stage}]</span>
          <span className="log-msg">{l.message}</span>
        </div>
      ))}
      {logs.length === 0 && <div className="dim">{emptyText}</div>}
    </div>
  );
}
