// Per-run stats via AsyncLocalStorage (F3). runPipeline() runs its body inside a
// store; callLLM() bumps the counter without any call-site changes. AsyncLocalStorage
// isolates concurrent pipelines, so each session counts only its own LLM calls.
import { AsyncLocalStorage } from 'node:async_hooks';

export const statsStore = new AsyncLocalStorage();

export function bumpLlmCall() {
  const s = statsStore.getStore();
  if (s) s.llmCalls++;
}
