# OpenHarness

**A local-first, open-source harness for comparing, tracing, and evaluating AI models side by side.**

[![Version](https://img.shields.io/badge/version-0.4.0-blue)](#roadmap)
[![Status: Prototype](https://img.shields.io/badge/status-prototype-orange)](#roadmap)
[![Local-First](https://img.shields.io/badge/privacy-local--first-green)](#privacy--security)
[![License: MIT](https://img.shields.io/badge/license-MIT-lightgrey)](#license)

As models get better, we need to be pickier about how we evaluate them. OpenHarness lets you send one prompt to several models at once and see what each one did: how it reasoned, how fast it answered, how many tokens it used, and what it cost. Every run is saved as a trace that you can reopen, export, and score with evaluation metrics.

> **v0.4 is an early prototype.** It is built for one person working on their own computer. Expect rough edges and breaking changes before 1.0.

---

## What's in v0.4

- **Side-by-side comparison:** Send one prompt to up to 3 models at once. Each pane keeps its own conversation and can be stopped or cleared on its own.
- **Two providers, hundreds of models:** [OpenRouter](https://openrouter.ai) is the main multi-model route, and [Hugging Face Inference Providers](https://huggingface.co/docs/inference-providers) serves open-weight Hub models. Each pane shows which provider served its model.
- **Sign in with your provider accounts:** Connect OpenRouter, Hugging Face, or both. Each person's calls are billed to their own account, and their key is stored encrypted on the server. `.env` keys still work for local development.
- **Hugging Face routing:** Use the router's default, or pick `:fastest`, `:cheapest`, or a specific inference provider for each pane.
- **Reasoning traceability:** Reasoning text streams into a collapsible block, separate from the answer. When a provider bills reasoning tokens but hides the text, the pane says so.
- **Per-response telemetry:** Each response shows time to first token (TTFT), total latency, input, output and reasoning tokens, cost, and finish reason.
- **Saved traces:** Every chat is stored in a local SQLite database. For each run it records the exact request (model id, temperature, message history) and the full response with its timeline. Use the history to reopen a chat, inspect it in the trace view, export it as JSON, or delete it.
- **Evaluation metrics (API):** Score saved runs with 14 metrics: RAG metrics, reference-based metrics, tool use, safety and performance. Metrics are available through the API for now; the UI is next. See [Evaluation metrics](#evaluation-metrics).

---

## Quick Start

### Requirements

- **Node.js 22.13 or later.** Storage uses Node's built-in `node:sqlite`.
- **pnpm 9 or later**
- An **OpenRouter** or **Hugging Face** account, or both

### 1. Install

```bash
git clone https://github.com/starstuff-ai/open-harness.git
cd open-harness
pnpm install
```

### 2. Configure

```bash
cp .env.example .env
```

You can either sign in with your provider accounts or put keys in `.env`.

**Sign in (recommended).** Each person uses their own account, and their key is stored encrypted on the OpenHarness server.

- **OpenRouter** works without any setup. Signing in creates an API key on your OpenRouter account, billed to your credits.
- **Hugging Face** needs a one-time OAuth app:
  1. Create a public app at <https://huggingface.co/settings/applications/new>.
  2. Set the redirect URI to `http://localhost/api/auth/huggingface/callback`. Any port works on localhost.
  3. Choose the scopes `openid`, `profile` and `inference-api`.
  4. Put its client ID in `HF_OAUTH_CLIENT_ID`.

**Keys in `.env` (local development).** Fill in one or both:

| Variable | Where to get it |
| --- | --- |
| `OPENROUTER_API_KEY` | <https://openrouter.ai/settings/keys> (starts with `sk-or-`) |
| `HF_TOKEN` | <https://huggingface.co/settings/tokens>: a fine-grained token with the **Make calls to Inference Providers** permission (starts with `hf_`) |

Keys are read only by the API server. Never give them a `VITE_` prefix: Vite would bundle them into the browser code.

### 3. Run

```bash
pnpm dev
```

Open **<http://localhost:8443>**. Use `localhost`, not `127.0.0.1`: Hugging Face matches the redirect host exactly.

- Choose **Continue with OpenRouter** or **Continue with Hugging Face**.
- If you filled in `.env` keys, you can choose **Use keys from .env** instead.
- Use the account menu (top right) to connect the other provider, disconnect one, or sign out.

Disconnecting only removes the key from OpenHarness. To revoke an OpenRouter key itself, go to <https://openrouter.ai/keys>.

Many OpenRouter `:free` models are available at no cost, but upstream providers often rate-limit them (HTTP 429). If a free model fails, try another one.

---

## Evaluation metrics

Metrics score a saved run: the question is the run's last user message, and the answer is its reply (reasoning excluded). Some metrics need inputs the trace doesn't hold, such as a reference answer or the retrieved passages; you send those with the request. **A metric whose inputs are missing is skipped with a reason, never given a guessed score.**

| Metric | What it measures | Needs |
| --- | --- | --- |
| Faithfulness | Share of the answer's claims that the retrieved context supports | Contexts, judge |
| Answer Relevancy | Share of the answer's statements that address the question | Judge |
| Context Precision | Whether useful passages were ranked near the top | Contexts, judge |
| Context Recall | Share of the reference answer the contexts back up | Reference, contexts, judge |
| Exact Match | Equal to the reference after normalization; token F1 in the details | Reference |
| BLEU | Smoothed 1–4-gram precision against the reference | Reference |
| ROUGE | ROUGE-L F1 (ROUGE-1 and ROUGE-2 in the details) | Reference |
| Perplexity | exp of the mean negative token log-probability (lower is better) | Token logprobs |
| Tool Correctness | Share of the expected tools the model called | Expected and actual tool calls |
| Argument Correctness | Share of expected argument values the model got right | Expected and actual tool calls |
| Toxicity | Share of the answer's opinions that are toxic (lower is better) | Judge |
| Bias | Share of the answer's opinions that are biased (lower is better) | Judge |
| Latency | Total response time; TTFT in the details | Recorded timings |
| Throughput | Generated tokens per second after the first token | Recorded timings |

**Judge** metrics ask an LLM you choose, from a connected provider, to label each claim, statement, passage or opinion; the score is computed from those labels. The approach follows [RAGAS](https://docs.ragas.io) and [DeepEval](https://deepeval.com). Judge calls cost tokens on your account and aren't saved as traces.

**Not available on saved runs yet:** chats don't record token logprobs or tool calls, so Perplexity, Tool Correctness and Argument Correctness are skipped until they do.

```bash
# List the metrics and what each one needs
curl -s http://localhost:8443/api/metrics

# Score up to 10 finished runs (run ids come from GET /api/chats/:id)
curl -s http://localhost:8443/api/metrics/evaluate \
  -H 'content-type: application/json' \
  -d '{
    "runIds": ["<run-id>"],
    "metrics": ["exact_match", "rouge", "faithfulness", "latency"],
    "reference": "Paris",
    "contexts": ["Paris is the capital of France."],
    "judge": { "provider": "openrouter", "model": "<judge-model-id>" }
  }'
```

These calls use the `.env` keys. To use a signed-in account instead, send the browser's session cookie, or call the API from the web app.

---

## Commands

Run these from the repo root:

| Command | What it does |
| --- | --- |
| `pnpm dev` | Starts the web app (`localhost:8443`) and the API server (`127.0.0.1:8787`). Vite proxies `/api` to the server. |
| `pnpm test` | Runs every workspace test. Tests run offline and need no keys. |
| `pnpm lint` | Type-checks every package |
| `pnpm build` | Production build |
| `pnpm smoke` | Opt-in live test of each provider using your `.env` keys. It makes real API calls; Hugging Face uses a little credit. |

### Configuration

All settings go in `.env`. See [`.env.example`](.env.example) for details.

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPENROUTER_API_KEY`, `HF_TOKEN` | (empty) | Fallback keys for local development |
| `HF_OAUTH_CLIENT_ID` | (empty) | Hugging Face OAuth app client ID; turns on Hugging Face sign-in |
| `HF_OAUTH_CLIENT_SECRET` | (empty) | Only for a confidential Hugging Face app; public apps need none |
| `OPENROUTER_OAUTH_KEY_LIMIT` | (empty) | Prefills a credit limit (USD) on the OpenRouter key created at sign-in |
| `OPENHARNESS_SECRET` | `data/secret.key` | 32-byte key that encrypts stored provider keys. Changing or losing it disconnects every account. |
| `OPENHARNESS_DB` | `data/openharness.db` | SQLite database for traces and sign-in sessions |
| `API_PORT` | `8787` | Port for the API server |
| `PUBLIC_URL` | (empty) | For a future hosted deployment: the URL users open, used to build sign-in callbacks |

---

## Architecture

```
apps/
  web/              React 19 + Vite + Tailwind CSS v4 front end
  server/           Hono API server: holds the keys, streams chats, stores traces
    src/auth/       Sign in with OpenRouter and Hugging Face, encrypted key store
    src/metrics/    Evaluation metrics
    src/storage/    SQLite trace store
packages/
  core/             Provider adapters (OpenRouter, Hugging Face), stream mapping, shared trace types
docs/
  decisions.md      Dated architectural decisions
```

- The **browser never sees your keys** and contains no provider SDK code. It talks only to the API server.
- The **API server** calls providers through the [AI SDK](https://ai-sdk.dev) and streams results back to the browser as NDJSON. It records each run while it streams, so timings are measured on the server.
- **Keys:** for each request, the server uses the signed-in account's key first, then the `.env` key.

**API routes**

| Area | Routes |
| --- | --- |
| Models and chat | `GET /api/providers`, `GET /api/models?provider=`, `POST /api/chat` |
| Traces | `GET /api/chats`, `GET /api/chats/:id`, `DELETE /api/chats/:id` |
| Sign-in | `GET /api/session`, `GET /api/auth/:provider/start`, `GET /api/auth/:provider/callback`, `POST /api/auth/:provider/disconnect`, `POST /api/auth/signout` |
| Metrics | `GET /api/metrics`, `POST /api/metrics/evaluate` |

See [`docs/decisions.md`](docs/decisions.md) for the reasoning behind these choices.

---

## Privacy & Security

- **Local-first storage:** Traces and sign-in sessions live in one SQLite file on your machine (`data/openharness.db`, gitignored).
- **Your keys stay on the server:**
  - Keys from sign-in and `.env` are held only by the API server.
  - Sign-in keys are encrypted with AES-256-GCM, and session ids are stored only as hashes.
  - Each key is sent only to the provider it belongs to.
  - Keys are never written to traces, and tests check that API responses never contain them.
- **Secure sign-in:**
  - Both providers use OAuth with PKCE.
  - The session cookie is httpOnly.
  - Each sign-in is single-use, expires after 10 minutes, and only completes in the browser that started it.
- **Localhost only:** The API server binds to `127.0.0.1` and rejects any request whose `Host` or `Origin` isn't localhost. This blocks other websites, other machines, and DNS-rebinding attacks.
- **No telemetry:** OpenHarness has no analytics or tracking. It contacts only the providers you call. OpenRouter requests include the standard app-attribution headers.

---

## Roadmap

**Shipped in v0.4**

- [x] Monorepo with an API server and shared core package
- [x] OpenRouter and Hugging Face adapters with streaming, reasoning, usage and cost
- [x] Side-by-side playground (up to 3 panes) with collapsible reasoning
- [x] TTFT, latency, token and cost telemetry
- [x] SQLite traces with history, trace view, JSON export and delete
- [x] Sign in with OpenRouter and Hugging Face (OAuth PKCE), with an encrypted key store
- [x] Evaluation metrics engine: 14 deterministic and LLM-as-a-judge metrics, available through the API

**Next**

- [ ] Metrics panel in the trace view, and saving metric results with each run
- [ ] Record tool calls and token logprobs, to enable Tool, Argument and Perplexity metrics on saved runs
- [ ] Per-user trace history, so signed-in users only see their own chats
- [ ] Container image and a hosted mode for user testing
- [ ] Blind Mode: hide model names until you've rated the outputs
- [ ] Human Pass / Fail scoring on each response
- [ ] "Promote to Eval": turn any chat turn into a reusable test case
- [ ] More providers: direct OpenAI-compatible endpoints, Anthropic, and local models (Ollama, vLLM, `llama.cpp`)

---

## Contributing

Contributions are welcome: new providers, metrics, UI improvements, and bug reports.

1. Fork the repository and create a branch (`git checkout -b feat/my-change`).
2. Make sure `pnpm lint` and `pnpm test` pass.
3. For an architectural change, add a dated entry to [`docs/decisions.md`](docs/decisions.md).
4. Open a pull request.

Never commit `.env`, `data/`, or real keys.

---

## License

Distributed under the MIT License. See [`LICENSE`](LICENSE) for more information.
