# Decisions

Dated record of choices that shape the codebase. Newest first.

## 2026-12-08: Traces (saved chat history)

**A trace is a saved comparison chat.** A chat has turns (one prompt sent to every pane), and each turn has runs (one model's reply). A run records exactly what was sent: provider, model id with any routing suffix, temperature, reasoning effort, and the full message history. It also records what came back: text, reasoning, reasoning status, finish reason, tokens, cost, the serving provider, and any error. Its timeline holds the first reasoning token, the first answer token and the total time.

- **Storage: SQLite through Node's built-in `node:sqlite`**, which adds no dependency. The database lives at `data/openharness.db` (gitignored); override it with `OPENHARNESS_DB`. The schema is in `apps/server/src/storage/traces.ts` (`pragma user_version = 1`).
- **The server records runs while it streams them**, so timings are measured server-side and match what the provider did. The browser only sends `trace: { chatId, turnId, pane }` with each `/api/chat` request. Ids are client-generated UUIDs, and a turn can't be moved to another chat.
- **Statuses:** `done`, `error` (the provider failed), and `cancelled` (the client went away mid-stream, or the server stopped; partial output is kept). When the server starts, any run still marked `streaming` is set to `cancelled`.
- **Keys are never stored.** A test checks that trace responses don't contain the key.
- **Routes:** `GET /api/chats` (summaries, most recent first), `GET /api/chats/:id` (full trace), and `DELETE /api/chats/:id` (cascades to turns and runs).
- **Export** downloads `{ format: 'openharness.trace', version: 1, exportedAt, chat }`. The version lets future formats stay readable.
- **Reopening a chat** restores the panes from the last turn's models. Each pane shows the turns where it ran that same model; the trace view shows every run.

## 2026-12-08: Local API server for live testing

**`apps/server` (Hono 5 + `@hono/node-server`, run with `tsx`) is the only process that holds provider keys.** For now it reads them from the gitignored repo-root `.env` (`OPENROUTER_API_KEY`, `HF_TOKEN`). The encrypted key store and paste-a-key settings come later, followed by OAuth.
- It listens on `127.0.0.1` only. A middleware rejects any request whose `Host` or `Origin` isn't localhost; this blocks DNS rebinding, other websites, and other machines reaching it through the Vite dev server. `POST /api/chat` requires `Content-Type: application/json`, so cross-site requests from browsers need a CORS preflight, which the server never approves.
- `/api/chat` streams core `StreamEvent`s as NDJSON (one JSON object per line). The web app reads them with `fetch`, and the browser bundle contains no SDK code and no keys.
- Model catalogs are cached for 1 hour per provider and refetched when the key changes.
- The web app's Vite dev server proxies `/api` to the API server, and `pnpm dev` starts both.

## 2026-12-08: Model routing via OpenRouter and Hugging Face

**Layout: pnpm monorepo.** The Figma Make app moved to `apps/web` (with its `.figma/` tooling). Provider code lives in `packages/core`. A Hono server will go in `apps/server` when the key store and OAuth routes are built. Trade-off: Figma Make can no longer import this repo as-is, because it expects the app at the repo root.

**Packages: the dedicated AI SDK providers.** We use `@openrouter/ai-sdk-provider` and `@ai-sdk/huggingface` on top of `ai` (AI SDK v7), rather than one `@ai-sdk/openai-compatible` client. Each provider package already parses its own reasoning format, and both accept an injected `fetch` for offline tests. `packages/core/stream.ts` maps the SDK stream to core `StreamEvent`s.
- The Hugging Face package calls the **Responses API** (`/v1/responses`), not `/v1/chat/completions`. Test fixtures use Responses stream events.
- pnpm is holding back an install script from `ai` until someone approves it. It isn't needed at runtime.

**Hugging Face routing default: no suffix.** The router picks its default mix. `:fastest`, `:cheapest` and `:<provider>` are opt-in. The suffix stays part of the model id string. `parseHfModelId` and `formatHfModelId` split it out for the UI.

**OpenRouter is the main multi-model route; Hugging Face is for open-weight Hub models.** Hugging Face's docs say its routing is "powered by OpenRouter", so chat traffic ends up in the same place. The UI must always show which provider a model came from. The same model can appear under both, with different ids and prices.

**Reasoning status.** `visible` when reasoning text streamed. `hidden_by_provider` when the usage reports reasoning tokens but no text arrived. Otherwise `none`.

**Facts checked on 2026-12-08** (docs, plus the live public `/models` endpoints):
- OpenRouter app attribution uses `HTTP-Referer` (required) and `X-OpenRouter-Title`. `X-Title` still works.
- OpenRouter `GET /api/v1/models`: `data[]` with `context_length`, `supported_parameters`, a `reasoning` object, and `pricing.prompt` / `pricing.completion` as USD-per-token strings, where `"-1"` means variable pricing.
- Hugging Face `GET /v1/models`: `data[]` with a `reasoning` object and `providers[]`. Each provider entry has `provider`, `status`, `context_length`, `throughput`, `first_token_latency_ms`, `supported_parameters`, and `pricing.input` / `pricing.output` as numbers in USD per 1M tokens.
- **Live smoke test (`pnpm smoke`):** OpenRouter streaming works end to end. Reasoning text maps to `reasoning-delta`, and the response reports cost and the serving provider. Hugging Face model listing and auth errors work, but streaming hasn't been confirmed live because the test account has no inference credits (HTTP 402).
- The Hugging Face router answers HTTP **200** and reports auth and billing failures as a `response.failed` stream event. The upstream status appears only as text inside the message (`401 "Invalid username or password."`). `safeErrorMessage` reads the status from that text, and it unwraps the SDK's `RetryError` ("Failed after 3 attempts…") to get the underlying error.
- Free OpenRouter models are often rate-limited upstream (HTTP 429). The smoke test falls back across several `:free` models.
- **Unverified:** the `X-HF-Session-Id` header isn't on the current Inference Providers doc pages. We still send it when a run id exists; it is harmless if ignored.
