// All LLM prompts as template functions. Every prompt ends with the JSON-only footer.
const FOOTER = 'Respond with valid JSON only. No markdown fences, no preamble.';

export function queryDecompositionPrompt(topic, domain) {
  const flavor =
    domain === 'growth-experiments'
      ? 'e-commerce growth, product experiments, conversion, retention'
      : 'academic research literature';
  return `You are a research retrieval planner. Decompose the topic below into 4 to 6 short, diverse search queries that together cover its key sub-aspects. The queries target ${flavor}.

Each query must be 2–4 keywords only. No quotation marks, no filler words.

Topic: "${topic}"

Return JSON of the shape {"queries": ["...", "..."]}.
${FOOTER}`;
}

export function baseIdeasPrompt(topic, domain, context, batchNum) {
  const kind =
    domain === 'growth-experiments'
      ? 'growth experiment ideas for an e-commerce product'
      : 'research ideas';
  return `You are an expert ideation engine. Using ONLY the numbered evidence documents below, generate 5 distinct, concrete ${kind} about the topic "${topic}". This is batch ${batchNum}; favor unusual angles over obvious ones.

Evidence documents:
${context}

Each idea must cite 1-3 evidence document IDs (like "D3") in its "evidence" array — only IDs that appear above.

Return a JSON array of 5 objects: [{"title": "...", "problem": "...", "methodology": "...", "validation": "...", "evidence": ["D3", "D7"]}].
- title: one punchy line
- problem: what gap or pain this addresses (2-3 sentences)
- methodology: how to execute or test it (2-4 sentences)
- validation: how success would be measured
${FOOTER}`;
}

// Grounding-comparison variant (F1): identical intent to baseIdeasPrompt but with
// NO evidence documents and no citation requirement, so ideas rest solely on the
// model's parametric knowledge. Used only when "Compare grounding" is enabled.
export function baseIdeasPromptUngrounded(topic, domain, batchNum) {
  const kind =
    domain === 'growth-experiments'
      ? 'growth experiment ideas for an e-commerce product'
      : 'research ideas';
  return `You are an expert ideation engine. Generate 5 distinct, concrete ${kind} about the topic "${topic}". This is batch ${batchNum}; favor unusual angles over obvious ones. You have no reference documents — rely on your own knowledge.

Return a JSON array of 5 objects: [{"title": "...", "problem": "...", "methodology": "...", "validation": "..."}].
- title: one punchy line
- problem: what gap or pain this addresses (2-3 sentences)
- methodology: how to execute or test it (2-4 sentences)
- validation: how success would be measured
${FOOTER}`;
}

// Human-in-the-loop refinement (F1). Same generator persona as Stage B, but
// revises ONE existing idea to incorporate user feedback while staying grounded in
// the same documents. Keeps the base idea's JSON shape.
export function refinePrompt(idea, feedback, context) {
  return `You are an expert ideation engine. Revise the idea below to incorporate the user's feedback while staying grounded ONLY in the provided documents. Do not invent evidence.

Original idea:
- title: ${idea.title}
- problem: ${idea.problem}
- methodology: ${idea.methodology}
- validation: ${idea.validation}

User feedback: ${feedback}

Evidence documents:
${context}

Keep the same JSON shape and cite 1-3 evidence document IDs (like "D2") that appear above:
{"title": "...", "problem": "...", "methodology": "...", "validation": "...", "evidence": ["D1"]}
${FOOTER}`;
}

// Deep-dive brief (F2). A research program lead turns a vetted idea into a one-page
// actionable brief, referencing the evidence and addressing the reviewers' weaknesses.
export function deepDivePrompt(idea, reviewsText, context) {
  return `You are a research program lead turning a vetted idea into a concise, actionable one-page brief for a team about to run it.

Idea:
- title: ${idea.title}
- problem: ${idea.problem}
- methodology: ${idea.methodology}
- validation: ${idea.validation}

Panel reviews (your brief MUST address the weaknesses raised here):
${reviewsText}

Evidence documents (reference these where relevant):
${context}

Produce a JSON object with EXACTLY this shape:
{
  "summary": "3-4 sentence framing of the opportunity and approach",
  "proposed_experiment": {"design": "...", "duration": "...", "resources": "..."},
  "success_metrics": ["3-5 concrete, measurable metrics"],
  "key_risks": [{"risk": "...", "mitigation": "..."}],
  "next_steps": ["3-5 ordered steps"],
  "open_questions": ["2-3 unresolved questions"]
}
Provide exactly 3 items in key_risks, each with a mitigation.
${FOOTER}`;
}

export function crossPollinationPrompt(topic, ideaA, ideaB, context) {
  return `You are a cross-pollination synthesizer. Below are two very different ideas about "${topic}", plus the evidence documents they draw on. Synthesize 2 hybrid ideas that fuse the strongest mechanism of each parent into something neither achieves alone. Do not merely concatenate them.

Parent idea 1: ${ideaA.title} — ${ideaA.problem} Methodology: ${ideaA.methodology}
Parent idea 2: ${ideaB.title} — ${ideaB.problem} Methodology: ${ideaB.methodology}

Evidence documents:
${context}

Each hybrid must cite 1-3 evidence IDs (like "D3") from the documents above.

Return a JSON array of exactly 2 objects: [{"title": "...", "problem": "...", "methodology": "...", "validation": "...", "evidence": ["D1"]}].
${FOOTER}`;
}

export function scoringPrompt(topic, ideasBlock) {
  return `You are a rigorous evaluation committee. Independently score every idea below about "${topic}" on four facets, each from 1.0 (poor) to 5.0 (exceptional), using one decimal place. Anchor every score to these scales:
- novelty: 5 = a genuinely new mechanism no prior work does; 3 = a fresh recombination of known ideas; 1 = standard, widely-practiced.
- feasibility: 5 = executable next month with existing data and tools; 3 = plausible but requires significant new infrastructure; 1 = not feasible as described.
- clarity: 5 = problem, methodology and validation are fully specified and unambiguous; 3 = broadly clear but with real gaps; 1 = vague or underspecified.
- impact: 5 = transformative, broad benefit if it works; 3 = a useful, moderate improvement; 1 = negligible benefit.

Use the full 1.0–5.0 range; avoid clustering between 3 and 4; differentiate ideas from each other.

Ideas:
${ideasBlock}

Return a JSON array with one object per idea: [{"ideaIndex": 0, "novelty": 3.2, "feasibility": 4.1, "clarity": 3.8, "impact": 2.9, "note": "one-line justification"}].
${FOOTER}`;
}

export function technicalReviewPrompt(idea) {
  return `You are a technical reviewer on an expert panel. Assess the idea below strictly on technical grounds.

Title: ${idea.title}
Problem: ${idea.problem}
Methodology: ${idea.methodology}
Validation: ${idea.validation}

Score each facet 1-5 (one decimal). Anchor every score to this rubric rather than defaulting to a middling number:
- feasibility — can it actually be built/run with realistic resources?
  1 = requires unavailable data/tech or is effectively impossible; 2 = major unsolved blockers; 3 = doable but heavy lift with real risk; 4 = clearly achievable with known methods; 5 = straightforward, off-the-shelf.
- soundness — is the method valid and will it measure what it claims?
  1 = fundamentally flawed/confounded; 2 = serious methodological gaps; 3 = broadly reasonable with caveats; 4 = well-grounded; 5 = rigorous, hard to fault.
- complexity — 1 = intractably complex, 3 = moderate, 5 = pleasantly simple.

Use the FULL 1-5 range and be discriminating: most ideas are not 3.5-4.0. Reserve 4.5+ for genuinely exceptional work and use 1-2 when warranted. Do not cluster scores. The numbers in the format example below are placeholders — do NOT copy them.

Return JSON: {"feasibility": 0.0, "soundness": 0.0, "complexity": 0.0, "strengths": ["..."], "weaknesses": ["..."], "verdict": "2-3 sentence overall technical judgment"}.
${FOOTER}`;
}

export function noveltyReviewPrompt(idea, evidenceBlock) {
  return `You are a novelty reviewer on an expert panel. Judge how original the idea below is RELATIVE TO its own cited evidence, quoted after it. Penalize ideas that restate the evidence; reward genuine recombination or extension.

Title: ${idea.title}
Problem: ${idea.problem}
Methodology: ${idea.methodology}

Cited evidence:
${evidenceBlock}

Score originality 1.0–5.0 (one decimal), anchored to this scale:
- 5 = a genuinely new contribution well beyond the cited evidence; 3 = a non-obvious recombination or extension of it; 1 = essentially restates the evidence.

Use the full 1.0–5.0 range; avoid clustering between 3 and 4; differentiate ideas from each other. The number in the format example below is a placeholder — do NOT copy it.

Return JSON: {"originality": 0.0, "strengths": ["..."], "weaknesses": ["..."], "verdict": "2-3 sentence originality judgment"}.
${FOOTER}`;
}

export function aggregatorPrompt(idea, technicalReview, noveltyReview) {
  return `You are the meta-reviewer chairing an expert panel. Fuse the two reviews below into one balanced meta-review of the idea "${idea.title}". Resolve disagreements explicitly rather than averaging language.

Technical review: ${JSON.stringify(technicalReview)}
Novelty review: ${JSON.stringify(noveltyReview)}

Return JSON: {"summary": "3-4 sentence fused assessment", "key_strengths": ["..."], "key_risks": ["..."], "recommendation": "one sentence: proceed / revise / drop, with the condition"}.
${FOOTER}`;
}
