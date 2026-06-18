# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

`synth` is a "Model Fusion" app on Cloudflare — a clone of OpenRouter's Fusion. A user asks one question; several panel models answer in parallel, a judge model compares them into structured analysis (agreement / differences / gaps), and a synthesiser model synthesizes one superior answer. Everything streams live to a 3-step UI (Sources → Analysis → Result).

All model egress goes through the **Workers AI binding** (`env.AI.run`), which routes third-party models (OpenAI/Anthropic/Google/etc., **Unified Billing**) and `@cf/` models (Workers AI pricing) through AI Gateway. The binding authenticates via the account — **no API token, no account id, no per-provider keys**.

## Commands

```bash
npm run dev                  # Vite dev server (SPA + Worker + local D1/R2/DO via Miniflare; env.AI is remote)
npm run build                # vite build (bundles client + worker)
npm run db:migrate:local     # apply D1 migrations to the local dev DB
npm run db:migrate:remote    # apply D1 migrations to the deployed DB
npm run deploy               # vite build && wrangler deploy
npm run cf-typegen           # regenerate worker-configuration.d.ts after editing wrangler.jsonc
node scripts/test-run.mjs    # end-to-end smoke test driving a full run over the WebSocket protocol
```

Dev server runs at http://localhost:5173. Repo is one-click deployable via the **Deploy to Cloudflare button** (provisions D1/R2/Workers AI, injects the D1 id; the `deploy` script applies migrations). For a manual/author deploy, the target account comes from `CLOUDFLARE_ACCOUNT_ID` (gitignored `.env`) since the token can see multiple accounts.

## Config & secrets

**There are no secrets.** The `env.AI` binding authenticates via the account — no API token, no account id to manage.

- **`wrangler.jsonc` is committed and minimal** (one-click deployable): bindings only (ASSETS, SYNTHESIS_RUN, DB, BLOBS, `ai` with `remote: true`), **no `vars`, no `account_id`**. `d1_databases[].database_id` is a placeholder (`00000000-…`) — the **Deploy to Cloudflare button** provisions D1/R2/Workers AI and injects the real id. No `.example` file anymore; the committed config *is* the template.
- **`.env`** (gitignored) — `CLOUDFLARE_ACCOUNT_ID` for the wrangler CLI's deploy/dev account selection (auto-loaded; needed because the token can see multiple accounts).
- **No `.dev.vars`** — nothing secret runs locally.
- **Maintaining the author's own deployed instance:** since the committed `database_id` is a placeholder, a manual `npm run deploy` would target it. Keep your real id locally without committing via `git update-index --skip-worktree wrangler.jsonc`.

`deploy` = `vite build && wrangler deploy && wrangler d1 migrations apply synth-db --remote` (migrations run on deploy). Third-party models need Unified Billing **credits**; without them only `@cf/*` models work.

## Architecture

Single Worker serves the React SPA (static assets) **and** the API/WebSocket. Built with `@cloudflare/vite-plugin` + `@vitejs/plugin-react` + `@tailwindcss/vite`.

- **`src/worker/index.ts`** — Hono routes: `GET /api/models` (catalog + presets), `POST /api/runs` (mint runId), `GET /ws/:runId` (WebSocket upgrade → DO). Everything else falls through to `ASSETS`. `run_worker_first` in `wrangler.jsonc` scopes the Worker to `/api/*` and `/ws/*`.
- **`src/worker/do/SynthesisRun.ts`** — one Durable Object per run. Owns a hibernatable WebSocket hub and drives the pipeline: `Promise.allSettled` fan-out of panel models (streaming deltas) → quorum check (`MIN_PANELISTS`) → judge (JSON, non-streamed) → synthesiser (streamed). Broadcasts `ServerMessage`s as it goes.
- **`src/worker/lib/gateway.ts`** — the model client over the `env.AI` binding. **This is where the hard-won provider quirks live** (see below). `streamChat()` (via `env.AI.run(..., {returnRawResponse:true})`) / `completeChat()`.
- **`src/worker/lib/models.ts`** — catalog = live Workers AI list (`env.AI.models()`) + curated third-party slugs; `PRESETS` (quality/budget); `displayName()`.
- **`src/worker/lib/{schema,prompts,persist}.ts`** — Zod analysis schema + lenient JSON extraction; prompt builders (with prompt-injection delimiters); best-effort D1+R2 persistence.
- **`src/shared/protocol.ts`** — the WebSocket wire protocol + domain types, imported by **both** worker and client. Edit here first when changing messages.
- **`src/client/`** — React SPA. `lib/store.ts` (Zustand) opens the WS, applies protocol messages, and **batches streaming deltas on a ~60ms timer** to keep markdown reparsing off the token hot path. Components map 1:1 to the screenshots (`NewSynthesis`, `RunView`, `ModelStatusRow`, `ResponseSheet`, `AnalysisCard`, `SynthesisCard`).

## Provider quirks (critical — verified through the env.AI binding)

`buildInputs()` in `lib/gateway.ts` shapes the request per provider — all via `env.AI.run` (the universal `/ai/run` path). Verified live: GPT-5.5 / Gemini 3.1 Pro / Claude Sonnet 4.6 all stream. Do not "simplify" these away:
- **`anthropic/*`** → the `system` message must be passed as a separate `system` field, NOT a message role (Anthropic rejects `messages[].role: "system"` → error 7003). `max_tokens` required (it gets it via the default branch).
- **`google/*`** → `max_tokens` must be **omitted** (Gemini errors if present).
- **`openai/gpt-5*`, `openai/o*`** → use `max_completion_tokens`, not `max_tokens`.
- **`openai/gpt-4.1*`, `@cf/*`** → `max_tokens` is fine.
- The SSE parser (`deltaText()`) is provider-agnostic: accepts both OpenAI (`choices[].delta.content`) and Anthropic (`content_block_delta`) chunk shapes, and coerces to string (Workers AI can emit numeric tokens).
- Judge uses `response_format: json_object` only for `openai/*`; other judges rely on the prompt + lenient `parseAnalysis()` (+ `salvageJson()` for truncation) with one repair retry, degrading to an empty analysis rather than failing the run.

## UI / Kumo notes

- UI uses **`@cloudflare/kumo`** (Base UI + Tailwind v4). `src/client/index.css` imports `tailwindcss`, `@cloudflare/kumo/styles/theme-kumo` (semantic tokens), `@cloudflare/kumo/styles/tailwind`, and `@source`s the Kumo dist so Tailwind generates the classes its compiled components use.
- Use **semantic tokens only**: backgrounds `bg-kumo-base|fill|brand`, border color is `kumo-line` (`border-kumo-line`), text `text-kumo-default|subtle|link|success|danger`. There is no `bg-kumo-border`. No `dark:` variant — light/dark is automatic via `light-dark()`; `color-scheme: light` is set.

## Gotchas

- **`env.AI` has no local simulation** — the `ai` binding uses `remote: true`, so `wrangler dev` opens a remote proxy session for it. If the deployed worker is behind **Cloudflare Access**, that proxy is gated: run `wrangler dev` interactively (browser Access login) or set `CLOUDFLARE_ACCESS_CLIENT_ID`/`CLOUDFLARE_ACCESS_CLIENT_SECRET` (service token) for headless use.
- **Local D1 is keyed by `database_id`** — changing `database_id` in `wrangler.jsonc` re-points Miniflare at a fresh empty local DB, so re-run `npm run db:migrate:local` (symptom: `no such table: runs`).
- **Compatibility date** must be ≤ the installed `workerd` build date or local Miniflare won't start (`ERR_FUTURE_COMPATIBILITY_DATE`). Currently `2026-06-17`.
- Design references (OpenRouter screenshots + rendered captures) live in `.design/`, outside the served `public/`.
