# Parallax - Open Source Harness

**Compare, rate and trace LLM responses side by side.**

OpenHarness is an open-source workspace for testing language models. Send one prompt to several models at once and compare their answers, speed and cost. Rate each response, and keep a full trace of every run so you can inspect it later.

## What it does

- **Side-by-side comparison:** Run one prompt on up to 3 models from [OpenRouter](https://openrouter.ai), with streaming replies and collapsible reasoning.
- **Telemetry for each response:** Time to first token, total latency, token counts and cost.
- **Ratings:** Mark each response **Bad (-1)**, **Fine (0)** or **Good (1)**. The Evaluations sidebar shows each model's average.
- **Traces:** Every chat is saved to a local SQLite database, with the exact request, the full response and a timeline. Reopen a chat, inspect it, or export it as JSON.
- **Evaluation metrics (API):** Score saved runs with 15 metrics, including faithfulness, answer relevancy, BLEU, ROUGE, toxicity, latency and your own ratings. Some metrics use an LLM as the judge.

Your keys and traces stay on your machine. The API server accepts requests only from your own computer.

## Run it locally

### Requirements

- Node.js 22.13 or later
- pnpm 12 or later
- An [OpenRouter](https://openrouter.ai) account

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

You don't need to change anything to sign in with OpenRouter. To use an API key instead, set `OPENROUTER_API_KEY` in `.env`. Create a key at <https://openrouter.ai/settings/keys>. The other settings are explained in `.env.example`.

### 3. Start

```bash
pnpm dev
```

Open <http://localhost:8443>. Choose **Continue with OpenRouter**, or **Use keys from .env** if you set a key. Then pick your models and send a prompt.

Many `:free` OpenRouter models cost nothing, but they are often rate-limited. If one fails, try another.

### Other commands

| Command | What it does |
| --- | --- |
| `pnpm test` | Runs the tests. They work offline and need no keys. |
| `pnpm lint` | Type-checks every package. |
| `pnpm build` | Builds for production. |

## What's next

- **Metrics in the UI:** Run evaluation metrics from the trace view, and save the results with each run.
- **Hosted mode:** A container image, and per-user history so a team can test together.
- **More providers:** Hugging Face (built in, currently turned off), direct OpenAI-compatible endpoints, Anthropic, and local models such as Ollama and vLLM.
- **Better comparisons:** A blind mode that hides model names until you've rated the responses, and a way to turn any chat turn into a reusable test case.

## Contributing

Issues and pull requests are welcome. Before you open a pull request, run `pnpm test` and `pnpm lint`. Design decisions are recorded in [docs/decisions.md](docs/decisions.md).

## License

[MIT](LICENSE)
