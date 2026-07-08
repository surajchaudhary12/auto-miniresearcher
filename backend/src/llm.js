// Shared LLM client (Gemini or any OpenAI-compatible endpoint). Every LLM call
// goes through callLLM(), which enforces: max 2 concurrent requests, provider-
// tuned spacing between request starts, and backoff retries on 429/5xx.
import { mockRespond } from './mockLlm.js';
import { bumpLlmCall } from './stats.js';

// Provider selection: 'gemini' (default, per buildathon spec) or 'openai' for
// any OpenAI-compatible endpoint (e.g. the Bifrost gateway).
const PROVIDER = process.env.LLM_PROVIDER || 'gemini';

// Gemini default model per spec; override with GEMINI_MODEL when the free-tier
// daily quota (20 req/day/model on new keys) for flash is spent.
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

const OPENAI_URL = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1/chat/completions';
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-4o';

const MAX_CONCURRENT = 2;
// Gemini free tier is ~10 req/min → 6.5s spacing keeps under it.
// OpenAI-compatible gateways are far less constrained; pace lightly.
const MIN_SPACING_MS = PROVIDER === 'openai' ? 1200 : 6500;
const BACKOFF_MS = 8000;
// Per-request hard timeout. Node's fetch has none, so a gateway that accepts the
// connection but never responds would hang a pipeline stage forever. On timeout we
// abort and raise a retryable (504) error so the normal backoff/skip path handles it.
const REQUEST_TIMEOUT_MS = 40000;

async function fetchWithTimeout(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err.name === 'AbortError') {
      const e = new Error(`request timed out after ${REQUEST_TIMEOUT_MS}ms`);
      e.status = 504; // retryable
      throw e;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

let active = 0;
let lastStartAt = 0;
const waiting = [];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function pump() {
  if (active >= MAX_CONCURRENT || waiting.length === 0) return;
  const now = Date.now();
  const wait = Math.max(0, lastStartAt + MIN_SPACING_MS - now);
  if (wait > 0) {
    setTimeout(pump, wait);
    return;
  }
  const job = waiting.shift();
  active++;
  lastStartAt = Date.now();
  job.run().then(job.resolve, job.reject).finally(() => {
    active--;
    pump();
  });
  pump(); // a second slot may be free, its start will be re-spaced
}

function enqueue(run) {
  return new Promise((resolve, reject) => {
    waiting.push({ run, resolve, reject });
    pump();
  });
}

async function fetchGemini(prompt) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY is not set (backend/.env)');
  const res = await fetchWithTimeout(`${GEMINI_URL}?key=${key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.8 },
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`Gemini HTTP ${res.status}: ${body.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (typeof text !== 'string') {
    throw new Error(`Gemini returned no text (finishReason: ${data?.candidates?.[0]?.finishReason})`);
  }
  return text;
}

async function fetchOpenAI(prompt) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error('OPENAI_API_KEY is not set (backend/.env)');
  const res = await fetchWithTimeout(OPENAI_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.8,
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`OpenAI HTTP ${res.status}: ${body.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== 'string') {
    throw new Error(`OpenAI returned no text (finish_reason: ${data?.choices?.[0]?.finish_reason})`);
  }
  return text;
}

async function rawGeminiCall(prompt) {
  if (process.env.MOCK_LLM === '1') return mockRespond(prompt);
  const doFetch = () => (PROVIDER === 'openai' ? fetchOpenAI(prompt) : fetchGemini(prompt));

  // Retry with 8s then 16s backoff on 429/5xx (503 "model overloaded" storms
  // on free tier routinely outlast a single 8s wait).
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await sleep(BACKOFF_MS * attempt);
    try {
      return await doFetch();
    } catch (err) {
      lastErr = err;
      const retryable = err.status === 429 || (err.status >= 500 && err.status < 600);
      if (!retryable) throw err;
    }
  }
  throw lastErr;
}

function tryParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    // strip markdown fences and any preamble before the first { or [
    let cleaned = text.replace(/```(?:json)?/gi, '').trim();
    const start = cleaned.search(/[[{]/);
    if (start > 0) cleaned = cleaned.slice(start);
    try {
      return JSON.parse(cleaned);
    } catch {
      return undefined;
    }
  }
}

/**
 * Queue-managed LLM call returning parsed JSON.
 * On parse failure: fence-strip retry, then re-ask the model once, then throw.
 * Callers catch the throw and skip that unit — the pipeline never dies here.
 */
export async function callLLM(prompt, { label = 'llm' } = {}) {
  bumpLlmCall(); // F3: count this logical LLM call against the running session, if any
  const text = await enqueue(() => rawGeminiCall(prompt));
  let parsed = tryParse(text);
  if (parsed !== undefined) return parsed;

  const retryPrompt =
    prompt +
    '\n\nYour previous response was invalid JSON. Respond again with valid JSON only. No markdown fences, no preamble.';
  const retryText = await enqueue(() => rawGeminiCall(retryPrompt));
  parsed = tryParse(retryText);
  if (parsed !== undefined) return parsed;

  throw new Error(`[${label}] unparseable JSON after re-ask: ${String(retryText).slice(0, 200)}`);
}

export function queueDepth() {
  return { active, waiting: waiting.length };
}
