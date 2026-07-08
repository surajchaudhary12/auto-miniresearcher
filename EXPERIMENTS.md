# EXPERIMENTS

Generated from `backend/data.sqlite` (`sessions`, `documents`, `ideas`, `reviews`, `logs`) on 2026-07-08. One row per session; "Source" is the grounding actually used per the logs (`⤴` = fell back after a live-source failure). Gen→Sel = ideas generated → finally selected. Top idea shows `final_rank = 1` and its unified score.

| ID | Topic | Dom | Date (UTC) | Status | Source | Docs | Gen→Sel | Top idea (unified) |
|----|-------|-----|-----------|--------|--------|------|---------|--------------------|
| `d06092a1` | improving repeat purchase rate… | G | 07-08 08:46 | done | seed | 15 | 12→4 | Preemptive Confidence for Sizing (4.10) |
| `66e55183` | improve purchase rate first-time | R | 07-08 08:47 | done | seed ⤴ (S2 429) | 15 | 12→5 | Proactive Vernacular Trust-Building (4.01) |
| `42c54ee8` | LLM agents automate lit review | R | 07-08 08:52 | **failed** | seed ⤴ (S2 429) | 15 | 0→0 | — |
| `95767a38` | LLM agents automate lit review | R | 07-08 08:55 | **failed** | seed ⤴ (S2 429) | 15 | 0→0 | — |
| `5b06757e` | LLM agents automate lit review | R | 07-08 08:57 | done | seed ⤴ (S2 429) | 15 | 7→3 | Automated Discovery of Hypotheses (3.75) |
| `c5b6baa2` | Reviews should increase NobyGo | R | 07-08 09:08 | done | seed ⤴ (S2 429) | 15 | 5→4 | Amplify positive reviews (3.00) |
| `6591ff50` | reducing cart abandonment mobile | G | 07-08 09:43 | done | seed | 15 | 12→5 | Gamified Free-Shipping Challenges (3.46) |
| `a1da9a5b` | speed user sensitivity check | G | 07-08 09:45 | done | seed | 15 | 12→5 | Auto-speed Adjustment by Bandwidth (3.46) |
| `90070edc` | reducing app cold start latency | G | 07-08 09:50 | done | seed | 15 | 12→4 | Instant Product Preview Loads (3.42) |
| `afe4805f` | reducing app cold start latency | G | 07-08 09:51 | done | seed | 15 | 12→4 | Localized Quick-Access Tiles (3.48) |
| `90ef2e31` | BIM for risk management | R | 07-08 11:29 | done | **seed ⤴ (S2 429)** | 15 | 17→7 | Social Proof Badges for BIM Risk (3.59) |
| `786a661e` | BIM risk management in constr. | R | 07-08 11:49 | done | **arXiv** | 15 | 12→4 | DeFi-Inspired BIM Risk Framework (3.69) |
| `24df011e` | BIM for risk management civil | G | 07-08 11:53 | done | seed | 15 | 12→5 | Risk-Free Size Trials with BNPL (3.49) |
| `3f27d27c` | manage office stress / sleep | G | 07-08 12:04 | done | seed | 15 | 12→5 | Gamified Stress-Check Challenge (3.45) |
| `f9ff32da` | BIM risk management in constr. | R | 07-08 12:08 | done | arXiv | 15 | 12→5 | AI-Driven Tail Risk Mitigation (3.74) |
| `2f18f3e9` | BIM risk management in constr. | G | 07-08 12:09 | done | seed | 15 | 12→5 | BIM Risk Role-Playing Challenges (3.71) |
| `e585e9ee` | BIM risk management in constr. | G | 07-08 12:11 | **failed** | — (relevance gate) | 0 | 0→0 | — |
| `4312e2ee` | BIM risk management in constr. | R | 07-08 12:12 | done | arXiv | 15 | 12→5 | Geo-Localization as BIM Risk Tool (3.79) |
| `135a60c4` | BIM risk management in constr. | R | 07-08 17:38 | done | arXiv | 15 | 12→5 | Improvisational BIM (Human-Robot) (3.50) |
| `fa0c3710` | BIM risk management in constr. 📌 | R | 07-08 17:41 | done | arXiv | 15 | 12→5 | AI-Enhanced BIM Dynamic Risk Mgmt (3.76) |
| `3b621fea` | reducing cart abandonment first | G | 07-08 18:07 | **failed** | — (relevance gate) | 0 | 0→0 | — |
| `537df9a2` | reducing cart abandonment first 📌 | G | 07-08 18:11 | done | seed | 15 | 12→5 | Gamified Free-Shipping Challenge (3.84) |
| `bb0a8804` | increasing repeat purchase rate | G | 07-08 18:23 | done | seed | 15 | 12→5 | Hybrid Wishlisted-Price Drop Reorder (3.73) |

📌 = pinned "golden" demo run.

## Key findings

### 1. Semantic Scholar 429s → irrelevant seed corpus → nonsensical BIM hybrids (`90ef2e31`)
For the research topic *"BIM for risk management"*, every Semantic Scholar query returned **HTTP 429** (5 consecutive failures in the logs), and retrieval logged *"Semantic Scholar returned nothing usable — falling back to seed corpus."* The seed corpus is a fixed set of **e-commerce experiment readouts**, so a BIM/construction topic was grounded on unrelated retail documents. Generation then produced incoherent cross-domain hybrids, e.g. **"BIM-Driven Personalized Supplier Communication"** and **"Social Proof Badges to Encourage Risk Reporting in BIM"** — both selected and ranked. The same 429→seed fallback silently degraded other research runs (`66e55183`, `5b06757e`, `c5b6baa2`) and contributed to two hard failures (`42c54ee8`, `95767a38`).

### 2. Retrieval fix: arXiv primary + per-domain corpus isolation + relevance gate
Retrieval was reworked (first arXiv-grounded run: `786a661e`; all research runs from `f9ff32da`, `4312e2ee`, `135a60c4`, `fa0c3710` show `arxiv:15`):
- **arXiv as primary source** (`export.arxiv.org`), with query terms AND-joined and results re-ranked by IDF-weighted relevance to the whole topic (later runs surface genuine BIM/construction papers rather than generic "risk" papers).
- **Per-domain corpus isolation**: the e-commerce seed corpus is reachable **only** in `growth-experiments`. The research path no longer falls back to it — if arXiv + S2 yield nothing it fails with *"No relevant grounding found for this topic."*
- **Relevance gate** on the seed corpus: the best-matching doc must share ≥3 distinct tokens with the topic. Off-topic requests now fail loudly instead of grounding on noise — e.g. BIM-under-growth `e585e9ee` and (after threshold calibration) `3b621fea`, both `failed` with an explicit "off-topic" log line.

### 3. Technical-review score compression → rubric-anchoring fix
Across historical panel reviews, technical scores were badly compressed: **62 of 76 technical reviews were exactly `feasibility 3.5 / soundness 4.0`**, and feasibility spanned only 3.5–4.0 (mean 3.59). Root cause: `technicalReviewPrompt` gave **no scoring rubric and used `{"feasibility": 3.5, "soundness": 4.0, …}` as its literal JSON example** — the model copied the example rather than judging. (The Stage-C `scoringPrompt` already carried a "use the full range, don't cluster at 3.5-4.0" instruction; the reviewer did not.)

**Fix (applied 2026-07-08, `backend/src/prompts/index.js`):** added per-level anchors for feasibility / soundness / complexity, an explicit "use the FULL 1-5 range — most ideas are not 3.5-4.0" instruction, and replaced the numeric example with `0.0` placeholders marked do-not-copy. **Verification** (`bb0a8804`, first post-fix run): technical feasibility spread across **3.0 / 3.5 / 4.0** in a single 5-idea run, with soundness 3.0–4.0 and complexity 3.0–4.5. Sessions above `bb0a8804` predate the fix and still show the cluster.
