# OpenHarness

pnpm monorepo. The web app started as a Figma Make export and is now developed locally.

## Commands (from the repo root)

- `pnpm dev`: start the web app (http://localhost:8443) and the API server (127.0.0.1:8787) together. Vite proxies `/api` to the server.
- `pnpm test`: run all workspace tests (offline; no real keys or network)
- `pnpm lint`: type-check every workspace package
- `pnpm build`: production build
- `pnpm smoke`: opt-in live test of each provider using the keys in the repo-root `.env` (makes real API calls; Hugging Face uses a little credit)

## Project Structure

Start with the files relevant to the task. Only follow imports or inspect other files when needed, when a path listed here is missing, or when the repository contradicts this guide.

- `apps/web/`: React + Vite + Tailwind front end (formerly the Figma Make app)
  - `src/main.tsx`: React entry point; imports `src/index.css` and mounts `src/App.tsx`
  - `src/App.tsx`: main application component and the usual starting point for UI work
  - `src/index.css`: global CSS entry point and the Tailwind CSS v4 import
  - `vite.config.ts`: Vite config with React, Tailwind v4, the Figma Make plugins, and the `@` alias for `src`
  - `.figma/make/`: Figma Make tooling; `site.json` sets the page title and meta tags
- `apps/server/`: local Hono API server. It holds the provider keys (read from the repo-root `.env`) and only accepts requests from this computer.
  - `src/app.ts`: routes `GET /api/providers`, `GET /api/models?provider=` (cached for 1 hour), and `POST /api/chat` (streams `StreamEvent`s as NDJSON)
  - `src/index.ts`: loads `.env`, opens the trace database, and listens on `127.0.0.1:$API_PORT` (default 8787)
  - `src/storage/traces.ts`: SQLite trace store (`node:sqlite`) for chats, turns and runs; `GET/DELETE /api/chats[/:id]`
- `data/openharness.db`: local trace history (gitignored; override with `OPENHARNESS_DB`)
- `apps/web/src/api.ts`: browser client for the API server (it never sees keys), including trace history and JSON export
- `apps/web/src/TraceView.tsx`: trace view (turns, runs, timeline, request details); `src/ui.tsx` holds shared icons, badges and formatters
- `packages/core/`: provider routing used by the server, plus the shared trace types (`traces.ts`)
  - `types.ts`: `ProviderAdapter`, `ProviderContext`, `StreamEvent`, `ModelInfo`
  - `stream.ts`: maps AI SDK streams to `StreamEvent`s
  - `errors.ts`: `safeErrorMessage` and secret redaction
  - `providers/`: the `openrouter` and `huggingface` adapters, `registry`, and offline `test-helpers`
- `docs/decisions.md`: dated decisions; add an entry for every architectural choice
- `docs/model-routing/CLAUDE.md`: spec and plan for the OpenRouter and Hugging Face routing work

## Dependencies

- Runtime: React 19 and React DOM 19
- Styling: Tailwind CSS v4 with the `@tailwindcss/vite` plugin
- Build tooling: Vite 8, TypeScript 5.x, and `@vitejs/plugin-react`
- API server (`apps/server`): Hono 5 with `@hono/node-server`, run with `tsx`
- Model routing (`packages/core`): `ai` (AI SDK v7), `@openrouter/ai-sdk-provider`, `@ai-sdk/huggingface`; tests use Vitest
- Formatting: oxfmt

## Styling (apps/web)

This project uses **Tailwind CSS v4** through the `@tailwindcss/vite` plugin configured in `vite.config.ts`. `src/index.css` imports Tailwind with `@import 'tailwindcss';`. Use Tailwind utility classes directly in JSX and put global CSS or Tailwind v4 theme customization in `src/index.css`. This scaffold does not need a Tailwind config file or PostCSS config.

`src/main.tsx` imports `src/index.css`, so global font wiring belongs in `src/index.css`. Keep CSS `@import` statements first, then add any `@font-face` rules and font-family defaults there.

Tailwind emits utility classes in `@layer utilities`, and CSS outside any cascade layer overrides every layer regardless of specificity. Put global element styles, such as resets and defaults for `body`, headings, `button`, or `input`, inside `@layer base { ... }` so utility classes on those elements still apply. Tailwind's Preflight already applies `box-sizing: border-box`, removes default margins, and sets `font: inherit` on form controls, so do not repeat those rules.
