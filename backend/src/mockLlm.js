// Deterministic mock LLM for smoke tests and offline demos (MOCK_LLM=1).
// Inspects the prompt text to figure out which pipeline stage is asking,
// and fabricates a structurally valid response.

let counter = 0;

function docIdsInPrompt(prompt) {
  const ids = [...new Set([...prompt.matchAll(/\[D(\d+)\]/g)].map((m) => `D${m[1]}`))];
  return ids.length ? ids : ['D1'];
}

function ideaIndexesInPrompt(prompt) {
  return [...new Set([...prompt.matchAll(/Idea (\d+):/g)].map((m) => Number(m[1])))];
}

export function mockRespond(prompt) {
  counter++;

  if (prompt.includes('Decompose the topic')) {
    return JSON.stringify({
      queries: [
        'retention loops marketplace buyers',
        'checkout conversion friction experiments',
        'personalized recommendations order lift',
        'notification fatigue re-engagement',
        'social proof purchase behavior',
      ],
    });
  }

  if (prompt.includes('cross-pollination synthesizer')) {
    const docs = docIdsInPrompt(prompt);
    return JSON.stringify(
      [1, 2].map((i) => ({
        title: `Hybrid concept ${counter}-${i}: fusing both parent strategies`,
        problem: `Neither parent idea alone addresses the combined engagement-and-margin tradeoff (mock hybrid ${i}).`,
        methodology: 'Run a 2x2 factorial experiment combining the two parent mechanisms with an incrementality holdout.',
        validation: 'Primary metric order conversion; guardrails margin and unsubscribe rate; 4-week run.',
        evidence: docs.slice(0, 2),
      }))
    );
  }

  if (prompt.includes('generate 5 distinct')) {
    const docs = docIdsInPrompt(prompt);
    return JSON.stringify(
      Array.from({ length: 5 }, (_, i) => ({
        title: `Mock idea ${counter}-${i}: mechanism variant ${i} for the seed topic`,
        problem: `Users drop off at step ${i + 1} of the funnel and existing evidence only covers adjacent surfaces (mock).`,
        methodology: `A/B test variant ${i} with a propensity-stratified assignment and a ${i + 2}-week readout window.`,
        validation: 'Success metric: conversion lift with p<0.05; guardrails: return rate, support tickets.',
        evidence: [docs[i % docs.length], docs[(i + 1) % docs.length]],
      }))
    );
  }

  if (prompt.includes('score every idea')) {
    const idxs = ideaIndexesInPrompt(prompt);
    return JSON.stringify(
      idxs.map((ideaIndex) => ({
        ideaIndex,
        novelty: 2.5 + ((ideaIndex * 7) % 25) / 10,
        feasibility: 3.0 + ((ideaIndex * 5) % 20) / 10,
        clarity: 3.2 + ((ideaIndex * 3) % 18) / 10,
        impact: 2.8 + ((ideaIndex * 11) % 22) / 10,
        note: `Mock scoring note for idea ${ideaIndex}.`,
      }))
    );
  }

  if (prompt.includes('technical reviewer')) {
    return JSON.stringify({
      feasibility: 4.0,
      soundness: 3.5,
      complexity: 3.0,
      strengths: ['Clear experimental design', 'Well-scoped metrics'],
      weaknesses: ['Cold-start risk not addressed', 'Sample-size estimate missing'],
      verdict: 'Technically executable within a quarter with standard experimentation infra (mock).',
    });
  }

  if (prompt.includes('novelty reviewer')) {
    return JSON.stringify({
      originality: 3.5,
      strengths: ['Combines two mechanisms not co-tested in the evidence'],
      weaknesses: ['Core mechanism closely mirrors prior experiment readouts'],
      verdict: 'Incremental but non-trivial advance over the cited evidence (mock).',
    });
  }

  if (prompt.includes('meta-reviewer')) {
    return JSON.stringify({
      summary: 'Both reviewers agree the idea is executable; novelty is moderate (mock meta-review).',
      key_strengths: ['Executable design', 'Grounded in evidence'],
      key_risks: ['Novelty decay', 'Cold-start coverage'],
      recommendation: 'Proceed to pilot with a holdout for long-term effects.',
    });
  }

  throw new Error('mockRespond: unrecognized prompt shape — ' + prompt.slice(0, 120));
}
