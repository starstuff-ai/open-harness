# OpenHarness
With Models getting better we need to be more picky on how we evaluate them. 

**A local-first, open-source AI evaluation harness for testing, tracing, and comparing reasoning models side by side.**

[![Status: Prototype](https://img.shields.io/badge/status-prototype%20v0.1-blue)](#roadmap)
[![Local-First](https://img.shields.io/badge/privacy-local--first-green)](#privacy--architecture)
[![License: MIT](https://img.shields.io/badge/license-MIT-lightgrey)](#license)

> **Note:** Replace `OpenHarness` with your final project name before publishing.

---

## Why OpenHarness?

Evaluating models across providers (Gemma, Claude, ChatGPT, DeepSeek, and local weights) shouldn't require cloud lock-in, proprietary SDKs, or guessing how a model arrived at its answer.

OpenHarness gives you a single local UI to inspect **how** models think, measure their real latency and token cost, and run transparent, reproducible evaluations—from `git clone` to your first comparison in under 5 minutes.

---

## Key Features

* **Side-by-Side & Blind Mode:** Send one prompt to 2–4 models simultaneously. Toggle **Blind Mode** to hide model names until after you rate the outputs.
* **Thinking Traceability:** Automatically separates native reasoning blocks (e.g., `<think>` tags and provider reasoning fields) from final answers so you can spot loops, drift, or hallucinated premises.
* **"Thinking Tax" Telemetry:** See **TTFT** (Time to First Token), total latency, reasoning vs. output token split, and estimated cost on every response card.
* **Open Hybrid Evaluations:** Combine zero-cost deterministic checks (JSON schema, regex, exact match, token budgets) with inspectable **LLM-as-a-Judge** rubrics and 1-click **Pass / Fail** human-in-the-loop scoring.
* **1-Click "Promote to Eval":** Turn any interesting chat turn or edge case into a reusable local test case—no writing datasets from scratch.
* **Reproducible Snapshots:** Export any comparison or batch run as a self-contained `.json` or `.yaml` file (including pinned parameters, system prompts, traces, and judge rubrics) to share or commit to Git.

---

## Quick Start

### Option 1: Docker (Recommended)
```bash
git clone https://github.com/your-org/openharness.git
cd openharness
docker compose up
```

### Option 2: Local Node.js
```bash
git clone https://github.com/your-org/openharness.git
cd openharness
npm install
npm run dev
```

Open **`http://localhost:3000`** in your browser, open the **Connections** drawer, and add your local endpoints or API keys.

---

## Supported Models

OpenHarness uses a unified **OpenAI-compatible adapter** alongside native Anthropic and local inference support, letting you test almost any model out of the box:

* **Cloud APIs:** OpenAI (ChatGPT), Anthropic (Claude), DeepSeek, OpenRouter, Gemini (OpenAI-compatible endpoint)
* **Local Models:** Gemma, Llama, Qwen, DeepSeek-R1, and more via **Ollama**, **vLLM**, or **`llama.cpp`**

---

## Privacy & Architecture

* **Local-First Storage:** All traces, test suites, and run histories are stored in a single local SQLite database.
* **Your Keys Stay Local:** API keys are stored strictly in your local `.env` or browser `localStorage` and are only sent directly to the model endpoints you configure.
* **Zero Telemetry:** No analytics, tracking, or outbound phone-home calls.

---

## Roadmap

We are currently building the **v0.1 Prototype** focused on single-player, local-first workflows:

- [x] Project spec & core evaluation architecture
- [ ] Unified model adapter (OpenAI-compatible, Anthropic, Ollama)
- [ ] Side-by-side playground with Blind Mode & collapsible thinking drawers
- [ ] Deterministic checks + inspectable LLM-as-a-Judge runner
- [ ] 1-click "Promote to Eval" & JSON/YAML snapshot export

---

## Contributing

Contributions, new deterministic eval plugins, and judge rubrics are welcome!

1. Fork the repository
2. Create your feature branch (`git checkout -b feat/my-eval-plugin`)
3. Commit your changes (`git commit -m 'Add custom JSON trajectory check'`)
4. Open a Pull Request

---

## License

Distributed under the MIT License. See `LICENSE` for more information.
