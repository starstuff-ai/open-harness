# CLAUDE.md — model-routing

This file gives Claude Code the context for the **model-routing** work in Noctura: connecting **OpenRouter** and **Hugging Face Inference Providers** so you, and later other users, can try many models from one app.

Read the root `CLAUDE.md` first. Its architecture rules, code conventions, and "ask before…" rules all still apply. This file adds to them and never overrides them.

## What this folder is for

`model-routing/` is the working folder for this workstream: specs, notes, research, checklists, and open questions about routing requests to models.

**Production code does not go here.** It goes where the root `CLAUDE.md` puts it:

| What | Where |
|---|---|
| Provider adapters | `packages/core/providers/openrouter.ts`, `packages/core/providers/huggingface.ts` |
| Registry entry | `packages/core/providers/registry.ts` |
| Adapter tests | next to the adapters, using `providers/test-helpers.ts` (no network) |
| OAuth / connect routes | `apps/server/src/` (Hono) |
| Encrypted key storage | `apps/server/src/storage/` (existing key store) |
| Settings / connect UI | `apps/web/src/components/` + a hook in `apps/web/src/hooks/` |
| Decisions | `docs/decisions.md` (dated entry for every choice below) |

If something here needs a new location or a change to core types, ask first and record it in `docs/decisions.md`.

## Goal

1. **Now (developer only):** paste an OpenRouter key and a Hugging Face token into the existing key settings and chat with or compare models from both.
2. **Later (other users):** each user connects their own account with one click (OAuth), and each pays for their own usage. Noctura never pays for or proxies other people's inference.

## Key facts about the two services (checked December 2026)

Check anything marked *verify* against the official docs before you rely on it in code.

### OpenRouter

- OpenAI-compatible API. Base URL: `https://openrouter.ai/api/v1`.
- Model ids look like `vendor/model`, e.g. `deepseek/deepseek-r1`, `anthropic/claude-...`.
- Model catalog: `GET /api/v1/models` (gives pricing, context length, and supported parameters). Use it for `listModels()`.
- Reasoning: request with a `reasoning` option; reasoning text comes back in a `reasoning` field / `reasoning_details` *(verify exact shape)*. Map it in core to `reasoning-delta`, and treat billed-but-hidden reasoning as `{ status: "hidden_by_provider" }`.
- Optional attribution headers: `HTTP-Referer` and an app-title header *(verify the current header name)*.
- OpenRouter also supports BYOK: users can attach their own upstream provider keys inside their OpenRouter account. Noctura doesn't need to handle this.
- **User connect (later): OAuth PKCE**, with no client registration and no client secret:
  1. Server makes a `code_verifier` and an S256 `code_challenge`, and keeps the verifier server-side, tied to the pending request.
  2. Redirect the user to `https://openrouter.ai/auth?callback_url=<our callback>&code_challenge=<challenge>&code_challenge_method=S256`.
  3. OpenRouter redirects back with `?code=...`.
  4. Server calls `POST https://openrouter.ai/api/v1/auth/keys` with `{ code, code_verifier, code_challenge_method: "S256" }` and gets back `{ key, user_id }`.
  5. Store `key` encrypted in the existing key store. The user's usage bills to their OpenRouter credits.
  - PKCE is required. Without it, anyone who intercepts the code can get a key for the user's account.
  - OpenRouter's docs say you can keep the key in the browser. **We don't.** Keys stay server-side (root rule 2).

### Hugging Face Inference Providers

- OpenAI-compatible API. Base URL: `https://router.huggingface.co/v1`. Auth: `Authorization: Bearer <HF token>`.
- Token: a Hugging Face access token with permission to call Inference Providers (create one at huggingface.co → Settings → Tokens).
- Model ids are Hub ids, e.g. `deepseek-ai/DeepSeek-V3-0324`, `moonshotai/Kimi-K2-Instruct`, with optional routing suffixes:
  - `:fastest` (highest throughput), `:cheapest` (lowest price), or `:<provider>` (e.g. `:groq`, `:novita`).
  - With no suffix, the router picks a default mix.
- Optional `X-HF-Session-Id` header keeps a conversation on the same provider (better prompt caching). Set it to the chat/run id.
- Model list: `GET https://router.huggingface.co/v1/models` *(verify the response shape)*.
- **Change in fall 2026:** Hugging Face now sends language-model requests through **OpenRouter's router**. Consequences:
  - Your code stays the same (same endpoint and model ids).
  - Users can **no longer** use their own per-provider API keys for language models through Hugging Face (they still can for image and video providers).
  - Billing is the provider's price on the user's Hugging Face bill, with no markup. PRO users get $2 per month in credits; Team and Enterprise get $2 per seat.
  - Image, video, and audio generation still go directly through Hugging Face. **They are out of scope for now.** The OpenAI-compatible client doesn't support image generation anyway.
- **User connect (later): "Sign in with Hugging Face" (OAuth/OIDC)**
  - You must register an OAuth app at huggingface.co → Settings → Applications (client id + secret).
  - Scopes: `openid profile inference-api`. `inference-api` lets the app make Inference Providers calls as the user.
  - Endpoints from `https://huggingface.co/.well-known/openid-configuration` (authorize, token).
  - Access tokens expire *(verify the lifetime and refresh-token support)*. Handle expiry with a clear "Reconnect Hugging Face" state, not a crash.
  - Store the client secret in the server's encrypted store or config file, **never** in `.env` committed to git or anywhere the browser can read it.

### How to think about the overlap

For chat models, both routes now end up at OpenRouter's router. Use:

- **OpenRouter** as the main multi-model route (largest catalog, including closed models).
- **Hugging Face** for open-weight models from the Hub, for users who already pay for Hugging Face, and later for non-chat tasks.

The UI must always show which provider a model comes from. The same model can appear under both with different ids and prices.

## Implementation plan

Do these in order. Each step is one small, focused change (root rule: one feature or fix per change).

1. **OpenRouter adapter** (`providers/openrouter.ts`) if it isn't finished yet: `stream()` + `listModels()`, reasoning mapping, a test for the reasoning mapping.
2. **Hugging Face adapter** (`providers/huggingface.ts`): same interface, base URL above, suffix support in the model id, `X-HF-Session-Id` from the run id, a test for the reasoning mapping.
3. **Model picker grouping:** group by provider, show the routing suffix as a choice (default / fastest / cheapest / specific provider) for Hugging Face models.
4. **Compare view:** make sure one comparison can mix OpenRouter, Hugging Face, direct providers, and Ollama models.
5. **Usage and cost on runs:** record provider, the exact model id (including suffix), token usage, and cost where the API returns it, so evals can compare across routes.
6. **Connect OpenRouter (OAuth PKCE):** server routes `GET /auth/openrouter/start` and `GET /auth/openrouter/callback`, then a "Connect OpenRouter" button in settings. Keep pasting a key as a fallback.
7. **Sign in with Hugging Face (OAuth):** same pattern, plus expiry handling. Do this only when there are other users.

Before step 1 or 2, **ask the user which package to use** (root rule: ask before adding a dependency). Options:

- `@openrouter/ai-sdk-provider` for OpenRouter (exposes reasoning cleanly).
- `@ai-sdk/huggingface` for Hugging Face (official AI SDK provider).
- `@ai-sdk/openai-compatible` with a custom `baseURL`: one package that covers both, though reasoning mapping may need more work in `stream.ts`.

## Rules specific to this work

- Adapters stay stateless: key, base URL, `fetch`, and `signal` arrive through `ProviderContext` on each call.
- Never log, store in run records, or return to the browser any key, OAuth code, code verifier, access token, or client secret. Send all errors through `safeErrorMessage`.
- OAuth `state` / `code_verifier` values are single-use and expire within a few minutes. Remove them after use.
- Callback URLs point at the local Hono server (bound to `127.0.0.1`). When the Electron app arrives, these become a loopback or custom-protocol callback. Keep the callback handling in one place so it's easy to swap.
- Model lists come from the providers' APIs and are cached (e.g. for 1 hour). Don't hard-code catalogs. A small "featured models" list for the UI is fine.
- Treat routing suffixes as part of the model id string, but parse and display them separately in the UI.
- If a provider returns an error that means the account has no credits or the token is invalid, show a specific, actionable message ("Add credits on OpenRouter", "Reconnect Hugging Face"), not a generic failure.

## Testing

- All adapter tests run offline with an injected `fetch` (see `providers/test-helpers.ts`), and use recorded or hand-written SSE fixtures with no real keys in them.
- Required tests per adapter: text streaming, reasoning mapping (visible), reasoning hidden by provider, error redaction.
- OAuth routes: test with `app.request()`, a fake token endpoint, and an in-memory database. Cover the happy path, a wrong or missing verifier, an expired state, and a repeated callback.

## Done means

- Both providers appear in settings and the model picker, and stream chat with visible or explicitly hidden reasoning.
- Compare works across providers.
- `pnpm test` and `pnpm lint` pass with no network.
- `docs/decisions.md` has dated entries for: package choice, using OpenRouter as the main route, the Hugging Face–OpenRouter overlap, and the OAuth approach.
- `docs/roadmap.md` and the README "Add a provider" steps are up to date.

## Open questions (ask the user, don't guess)

- Which package(s) to use (see above).
- Should Hugging Face default to `:cheapest`, `:fastest`, or no suffix?
- Is a small curated "featured models" list wanted, and which models?
- When does multi-user / OAuth work start relative to the 4-week prototype schedule?

## Reference links

- OpenRouter API: https://openrouter.ai/docs
- OpenRouter OAuth PKCE: https://openrouter.ai/docs/use-cases/oauth-pkce
- Hugging Face Inference Providers: https://huggingface.co/docs/inference-providers
- Hugging Face OAuth (Sign in with HF): https://huggingface.co/docs/hub/oauth
- AI SDK Hugging Face provider: https://ai-sdk.dev/providers/ai-sdk-providers/huggingface
