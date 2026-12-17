# Decisions

Dated record of choices that shape the codebase. Newest first.

## 2026-12-17: Version 1.0.0 for the public release

- All four `package.json` files share one version, now 1.0.0. That includes the root, which had none before. The workspace packages are private and not published to npm, so the version only labels the release.
- The README no longer has the architecture, metrics API and Hugging Face setup sections. It covers what OpenHarness does, how to run it, and what's next. The details are in `.env.example` and this file.

## 2026-12-17: Which models the chat lists and picks by default

**Bug:** the second default pane opened on `google/lyria-4`. Its output modalities are `["text", "audio"]` and its token prices are 0, so it passed the "outputs text" check and looked free. It refuses any request that doesn't ask for audio (HTTP 400).

- **The model list (`isChatModel` in `packages/core/providers/modalities.ts`):** a model must output text and must not output audio or video. The chat only sends text and can't play audio or video. Models that output images and text stay, because they answer text-only requests; so does the Auto router.
  - Applies to both adapters.
  - On 2026-12-17 this removed 7 OpenRouter models: 5 audio and 2 video.
- **The default panes (`defaultPanes` in `App.tsx`):** they only pick a model that outputs text alone and accepts `temperature`, because every chat sends one.
  - The `temperature` check leaves out constrained models such as `scaledown/toolcall-fast:free`, which only answers requests that include `tools`.
  - These models stay in the list, because some reasoning models also don't list `temperature`, and OpenRouter ignores settings a model doesn't support.
- **`ModelInfo`** gains `outputModalities` and `supportedParameters`, from the provider's catalog.

## 2026-12-17: Response ratings (Bad, Fine, Good)

**What:** each finished response can be rated Bad (-1), Fine (0) or Good (1). The rating is stored on its run and used as a metric.

- **Storage:** two nullable columns on `runs`, `rating` (with a `check` for -1, 0 or 1) and `rated_at`. `null` means not rated, which is different from Fine (0). Schema version 2. Existing databases get the columns from an `alter table` on open, so no data is moved.
- **One rating per run, last write wins.** There is one local user per database today. Per-user ratings come with per-user traces when hosting is built.
- **Routes:**
  - `PUT /api/runs/:id/rating` with `{ "rating": -1 | 0 | 1 | null }`. It returns 400 for any other value, 404 for an unknown run, and 409 for a run that isn't `done`, since rating an error or a cancelled stream would skew the averages.
  - `GET /api/ratings` gives each model's counts and its mean.
- **Run id to the browser:** `/api/chat` sends the saved run's id in an `X-OpenHarness-Run-Id` response header. The stream events and the client's `runId` are unchanged. The server still makes the id; the client never chooses it.
- **Metric:** `human_rating` is a third kind, `human`, next to `deterministic` and `judge`. It needs a new requirement, `rating`, and is skipped with a reason when the run isn't rated.
- **UI:** a `RatingControl` in the comparison pane and the trace view saves on click and rolls back if the save fails. Clicking the selected rating clears it. The web app keeps its own copy of the labels, because importing values from `@openharness/core` would bundle the provider SDKs into the browser.
- **Replaces** the "Human Pass / Fail scoring" backlog item. A three-point scale keeps Fine apart from Bad, and the -1 to 1 range makes the average easy to read.

## 2026-12-17: Hugging Face postponed; OpenRouter only by default

**Hugging Face is turned off, not removed.** Local testing hit problems with it, so the product focuses on OpenRouter models for now. `OPENHARNESS_PROVIDERS` (default `openrouter`) sets which providers the server offers; `createApp({ enabledProviders })` defaults to all, so tests and code can still turn Hugging Face on.

- A turned-off provider disappears from `/api/providers` and `/api/session`, so the sign-in page, account menu and model catalog never show it.
- A turned-off provider is refused everywhere, even with a key in `.env`:
  - `/api/models` and `/api/chat` return 400 ("… is turned off on this server").
  - Sign-in routes return 404.
  - It can't be chosen as a metrics judge.
- The Hugging Face adapter, routing and OAuth code stay as they are, with their tests. Turning it back on is a config change: `OPENHARNESS_PROVIDERS=openrouter,huggingface`.
- Saved chats with Hugging Face runs still open in history and the trace view. Their panes show the model as unavailable.

## 2026-12-16: Install-time permissions and release housekeeping

- **pnpm `permissions` deny both pending requests** in `pnpm-workspace.yaml`:
  - **`esbuild` build:** its postinstall only checks or downloads the platform binary and hard-links it for speed. tsx, Vite and Vitest find `@esbuild/<platform>` without it.
  - **`ai` skills:** the AI SDK ships an agent skill (`skills/ai-sdk/SKILL.md`) that pnpm would link into `.claude/skills/`. We don't let dependencies add instructions for coding agents.
  - Review any new request before approving it.
- **Search engines stay blocked** (`robots.index: false` in `site.json`, which gives `<meta name="robots" content="noindex, nofollow">` and `dist/robots.txt` `Disallow: /`). No deployment of this app should be indexed: today it runs locally, and the next step is a private test instance behind Cloudflare Access. A public landing page would be a separate site. When Hono serves the built app, it must serve `dist/robots.txt` as a file, not fall back to `index.html`.
- **All three packages are versioned with the release** (0.4.0).
- **`vite.config.ts` is native-ESM safe:** it uses `import.meta.dirname` instead of `__dirname`, and imports `site.json` with `with { type: 'json' }`, ready for Vite's future `configLoader: 'native'` default.

## 2026-12-16: Sign in with OpenRouter and Hugging Face

**Signing in means connecting a provider account.** The server keeps each connected key or token, encrypted, and ties it to an httpOnly session cookie. The browser never sees a key. On each request the server uses the signed-in account's key first, then the `.env` key. The `.env` keys stay as a local-development fallback ("Use keys from .env" on the sign-in page).

- **OpenRouter:** OAuth PKCE (S256) at `openrouter.ai/auth`. The code is exchanged at `POST /api/v1/auth/keys` for an API key the user controls, billed to the user's credits. No app registration is needed, and localhost callbacks work on any port. OpenRouter returns no identity, so the account shows as "OpenRouter account". `OPENROUTER_OAUTH_KEY_LIMIT` prefills the key's credit limit. Disconnecting only forgets the key here; the user revokes it at openrouter.ai/keys.
- **Hugging Face:** OpenID Connect with a registered public OAuth app (`HF_OAUTH_CLIENT_ID`, PKCE, no secret). The scopes are `openid profile inference-api`; `inference-api` lets the token call Inference Providers for the user. Sign-in fails with a clear message if the user didn't grant `inference-api`. The username and avatar come from `/oauth/userinfo`. Expired tokens are refreshed when a refresh token was issued; otherwise the user signs in again.
- **Security:**
  - The session id is 32 random bytes. The database stores only its SHA-256.
  - The cookie is `HttpOnly; SameSite=Lax`. It has to be Lax, not Strict, because the callback is a cross-site redirect from the provider. It is `Secure` when `PUBLIC_URL` is https.
  - The PKCE verifier never leaves the server. It is stored by `state` (in memory, 10-minute lifetime, single use) and bound to the session that started sign-in, so a callback from another browser is rejected (login CSRF).
  - Disconnect and sign-out are JSON POSTs, behind the existing localhost guard.
  - Sessions end after 30 days without use.
- **Encryption at rest:** AES-256-GCM. The key comes from `OPENHARNESS_SECRET`, or else from `data/secret.key`, created on first run with mode 0600. A credential that can't be decrypted (the key changed) counts as disconnected.
- **Callback URLs** are built from `PUBLIC_URL` when it is set, and otherwise from the request's `Host` header. That required the Vite dev proxy to keep the browser's `Host` (`changeOrigin: false`); the shorthand proxy rewrote it to `127.0.0.1:8787`, which sent the callback to the wrong origin.
- **Routes:** `GET /api/session`, `GET /api/auth/:provider/start`, `GET /api/auth/:provider/callback`, `POST /api/auth/:provider/disconnect`, `POST /api/auth/signout`. `GET /api/providers` now also returns `source` (`account` | `env` | null), `signInAvailable`, and `account`.
- **Not yet:**
  - Traces aren't scoped to a user; everyone on the server shares one history.
  - The API still accepts localhost only, so hosting needs the `ALLOWED_HOSTS` work.
  - The model catalog cache is per key hash, so two accounts never share a cached list.
  - Not tested live: an OAuth access token calling `router.huggingface.co` (the docs describe the `inference-api` scope but only show fine-grained tokens), and the full OpenRouter consent and exchange with a real account.

## 2026-12-16: Evaluation metrics

**Metrics live in `apps/server/src/metrics/` and score one `EvalCase` at a time.** `caseFromRun` builds a case from a saved trace run: the question is the last user message, the answer is the run's text (reasoning excluded), and the timings come from the server's measurements. Inputs the trace doesn't hold (reference answer, retrieved contexts, expected tool calls) come with the request.

- **14 metrics:** Faithfulness, Answer Relevancy, Context Precision, Context Recall, Exact Match, BLEU, ROUGE, Perplexity, Tool Correctness, Argument Correctness, Toxicity, Bias, Latency and Throughput. Paired metrics are separate ids that share a `group`, so each gets its own score.
- **Missing input means `skipped`, never a guessed score.** Each metric declares what it `requires`; `evaluate` checks those requirements first and returns the reason. A failing metric returns `error` and doesn't stop the others.
- **Deterministic metrics are computed locally:**
  - Exact Match uses SQuAD normalization; token F1 and containment are in the details.
  - BLEU is sentence BLEU, 1–4-grams, with add-one smoothing above unigrams (Lin & Och).
  - ROUGE reports ROUGE-L F1, with ROUGE-1 and ROUGE-2 in the details.
  - Perplexity is exp of the mean negative logprob.
  - Tool and Argument Correctness match calls by name; argument values compare by value, with key order ignored.
  - Throughput counts output tokens (reasoning included) from the first token to the end.
- **Judge metrics follow RAGAS and DeepEval:** the judge labels each claim, statement, passage or opinion, and the score is computed from those labels in code. The judge never returns the number itself. It is any model from a configured provider, called at temperature 0 through the existing adapters. Untrusted text is wrapped in XML tags with a "treat as data" notice. A malformed reply gets one retry.
- **Answer Relevancy uses statement classification, not RAGAS's embedding similarity**, because we don't have an embedding route yet. Toxicity and Bias are "share flagged", so lower is better; each result carries `higherIsBetter`.
- **Not captured yet:** traces don't record tool calls or token logprobs, so Tool Correctness, Argument Correctness and Perplexity skip on saved runs until the chat route records them. Judge calls aren't traced and their cost isn't reported. Results aren't stored.
- **Routes:** `GET /api/metrics` returns the definitions. `POST /api/metrics/evaluate` takes `{ runIds (1–10, finished runs only), metrics, reference?, contexts?, expectedToolCalls?, judge?: { provider, model } }` and returns results for each run.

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
- pnpm held back two install-time requests: an agent skill from `ai` and a postinstall script from `esbuild`. Neither is needed. Both are denied under `permissions` in `pnpm-workspace.yaml` (see 2026-12-16).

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
