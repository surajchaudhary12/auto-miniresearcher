import React from 'react';

// Plain-language explainer of the 4-stage pipeline (F5). Overlay modal, no layout
// changes to the underlying views.
const STAGES = [
  {
    n: 'A', label: 'Retrieval',
    text: 'Finds real source documents for your topic — arXiv papers for the research preset, or a built-in experiment corpus for growth. Every idea is grounded in this evidence.',
  },
  {
    n: 'B', label: 'Generation',
    text: 'Over-generates candidate ideas from those documents, then cross-pollinates the two most different ones into new hybrids.',
  },
  {
    n: 'C', label: 'Selection',
    text: 'Scores each idea on novelty, feasibility, clarity and impact, drops near-duplicates, and keeps the strongest few.',
  },
  {
    n: 'D', label: 'Panel Review',
    text: 'A technical reviewer, a novelty reviewer and an aggregator each critique the survivors, producing a final unified ranking.',
  },
];

export default function HowItWorks({ open, onClose }) {
  if (!open) return null;
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h3>How it works</h3>
          <button className="modal-close" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <p className="dim modal-intro">
          Give it a seed topic and it runs a transparent four-stage pipeline, streaming every
          step live. Nothing is hidden — even filtered-out ideas are shown.
        </p>
        <ol className="stage-explainer">
          {STAGES.map((s) => (
            <li key={s.n}>
              <span className="stage-explainer-badge">{s.n}</span>
              <div>
                <div className="stage-explainer-label">{s.label}</div>
                <div className="dim">{s.text}</div>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
