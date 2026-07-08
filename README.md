# Mini-AutoResearcher

A transparent multi-agent research / experiment ideation engine, inspired by the
AutoResearcher paper ([arXiv:2510.20844](https://arxiv.org/abs/2510.20844)).

Give it a seed topic → a four-stage pipeline (**Retrieval → Generation → Selection →
Panel Review**) retrieves grounding documents, over-generates ideas, scores and
dedupes them, then runs each survivor past a technical reviewer, a novelty reviewer
and an aggregator. Every step streams live to the UI over SSE and persists to SQLite —
including the ideas that got filtered out and why. Transparency is the product.

## Stack

- **Frontend**: React + Vite, port **9080**
- **Backend**: Node.js + Express, port **8090**
- **DB**: SQLite (better-sqlite3, WAL mode)
- **LLM**: Google Gemini `gemini-2.5-flash` (free tier), rate-limit-aware queue
  (2 concurrent, 4s spacing, retry on 429/5xx)
- **Retrieval**: Semantic Scholar API (research preset) or a built-in seeded corpus of
  e-commerce experiment readouts (growth preset / fallback)

## Setup

1. Install dependencies for both apps:

   ```bash
   npm install --prefix backend
   npm install --prefix frontend
   # or from the root: npm run install:all
   ```

2. Get a free Gemini API key at [aistudio.google.com](https://aistudio.google.com)
   ("Get API key") and put it in `backend/.env`:

   ```bash
   cp backend/.env.example backend/.env
   # edit backend/.env → GEMINI_API_KEY=your-key
   ```

3. Start both servers (from the root):

   ```bash
   npm run dev
   ```

   or in two terminals: `npm run dev --prefix backend` and `npm run dev --prefix frontend`.

4. Open **http://localhost:9080**, enter a topic, pick a domain preset, hit **RUN PIPELINE**.

A target-5 run makes ~15 LLM calls; with free-tier pacing a full pipeline takes
**~2–4 minutes**. Watch it narrate itself in the live log feed.

> **Free-tier quota warning**: new free Gemini keys allow only **~20 requests/day
> per model** — that's roughly ONE pipeline run per day on `gemini-2.5-flash`.
> When you hit daily-quota 429s, set `GEMINI_MODEL=gemini-2.5-flash-lite` in
> `backend/.env` (each model has its own daily quota), use `MOCK_LLM=1`, or
> replay a past session from Session History (the cached-demo path).

### Alternative provider (OpenAI-compatible gateway)

Any OpenAI-compatible `chat/completions` endpoint works as a drop-in alternative —
set in `backend/.env`:

```
LLM_PROVIDER=openai
OPENAI_API_KEY=sk-...
OPENAI_BASE_URL=https://your-gateway.example.com/v1/chat/completions
OPENAI_MODEL=gpt-4o
```

The queue then paces at 1.2s/request instead of 6.5s, so a full run takes ~1 minute.

### No API key handy?

Set `MOCK_LLM=1` in `backend/.env` to run the whole pipeline against a deterministic
mock LLM — useful for demos, offline dev, or when you're out of quota.

## API

| Route | Purpose |
| --- | --- |
| `POST /api/sessions` | `{topic, domain, ideaTarget}` → `201 {sessionId}`, pipeline starts async |
| `GET /api/sessions/:id/events` | SSE stream: `log`, `stage_change`, `counter`, `done`, `failed` |
| `GET /api/sessions/:id` | Session row + counters (poll fallback) |
| `GET /api/sessions/:id/results` | Ranked ideas + scores + reviews + evidence docs |
| `GET /api/sessions` | Recent sessions (history / replay) |

Domains: `research` (Semantic Scholar) and `growth-experiments` (seed corpus).
`ideaTarget` is clamped to 3–8 server-side.
