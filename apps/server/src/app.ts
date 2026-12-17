import { Hono } from 'hono';
import { stream } from 'hono/streaming';
import { randomUUID } from 'node:crypto';
import {
  providers as defaultProviders,
  isRunRating,
  safeErrorMessage,
  type ChatMessage,
  type ModelInfo,
  type ProviderAdapter,
  type ProviderId,
  type ReasoningEffort,
  type StreamRequest,
  type TraceRef,
} from '@openharness/core';
import type { TraceStore } from './storage/traces';
import { caseFromRun, createProviderJudge, evaluate, metricDefinitions, type Judge } from './metrics';
import { parseEvaluateBody } from './metrics/request';
import { sha256 } from './auth/crypto';
import { createAuth, type AuthOptions } from './auth/routes';

const MODEL_CACHE_MS = 60 * 60 * 1000;
const PROVIDER_IDS: ProviderId[] = ['openrouter', 'huggingface'];
const EFFORTS: ReasoningEffort[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'];
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_PANES = 10;
/** Response header on /api/chat with the id of the saved run. */
export const RUN_ID_HEADER = 'X-OpenHarness-Run-Id';

export type AppOptions = {
  /** The .env key for a provider, or undefined. Used when the session has no signed-in account for it. */
  getKey: (provider: ProviderId) => string | undefined;
  providers?: Record<ProviderId, ProviderAdapter>;
  /** Where runs are recorded. Without it, chats work but aren't saved. */
  traces?: TraceStore;
  /** Sign-in with OpenRouter and Hugging Face. Without it, only .env keys are used. */
  auth?: AuthOptions;
  /** Providers this server offers, in order. Others are hidden and refused. Defaults to all. */
  enabledProviders?: ProviderId[];
  now?: () => number;
};

const notConfigured = (label: string) => `${label} is not connected. Sign in with ${label}, or add its key to .env.`;

type ChatBody = {
  provider: ProviderId;
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  reasoningEffort?: ReasoningEffort;
  runId?: string;
  trace?: TraceRef;
};

function isProviderId(value: unknown): value is ProviderId {
  return typeof value === 'string' && (PROVIDER_IDS as string[]).includes(value);
}

function hostname(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value.includes('://') ? value : `http://${value}`).hostname;
  } catch {
    return undefined;
  }
}

/** Returns an error string, or the validated body. */
function parseChatBody(body: unknown): ChatBody | string {
  if (!body || typeof body !== 'object') return 'Expected a JSON object.';
  const b = body as Record<string, unknown>;
  if (!isProviderId(b.provider)) return `provider must be one of: ${PROVIDER_IDS.join(', ')}.`;
  if (typeof b.model !== 'string' || !b.model.trim() || b.model.length > 200) return 'model is required.';
  if (!Array.isArray(b.messages) || b.messages.length === 0 || b.messages.length > 200) return 'messages must be a non-empty array.';
  for (const m of b.messages) {
    if (!m || typeof m !== 'object') return 'Each message must be an object.';
    const { role, content } = m as Record<string, unknown>;
    if (role !== 'system' && role !== 'user' && role !== 'assistant') return 'Message role must be system, user or assistant.';
    if (typeof content !== 'string') return 'Message content must be a string.';
  }
  if (b.temperature !== undefined && (typeof b.temperature !== 'number' || b.temperature < 0 || b.temperature > 2)) {
    return 'temperature must be a number from 0 to 2.';
  }
  if (b.reasoningEffort !== undefined && !EFFORTS.includes(b.reasoningEffort as ReasoningEffort)) {
    return `reasoningEffort must be one of: ${EFFORTS.join(', ')}.`;
  }
  if (b.runId !== undefined && (typeof b.runId !== 'string' || b.runId.length > 100)) return 'runId must be a short string.';
  let trace: TraceRef | undefined;
  if (b.trace !== undefined) {
    const t = b.trace as Record<string, unknown> | null;
    if (
      !t ||
      typeof t.chatId !== 'string' ||
      !ID_PATTERN.test(t.chatId) ||
      typeof t.turnId !== 'string' ||
      !ID_PATTERN.test(t.turnId) ||
      typeof t.pane !== 'number' ||
      !Number.isInteger(t.pane) ||
      t.pane < 0 ||
      t.pane >= MAX_PANES
    ) {
      return 'trace must be { chatId, turnId, pane } with id-safe strings and a pane from 0 to 9.';
    }
    trace = { chatId: t.chatId, turnId: t.turnId, pane: t.pane };
  }
  return {
    provider: b.provider,
    model: b.model.trim(),
    messages: b.messages as ChatMessage[],
    temperature: b.temperature as number | undefined,
    reasoningEffort: b.reasoningEffort as ReasoningEffort | undefined,
    runId: b.runId as string | undefined,
    trace,
  };
}

export function createApp({
  getKey,
  providers = defaultProviders,
  traces,
  auth: authOptions,
  enabledProviders = PROVIDER_IDS,
  now = Date.now,
}: AppOptions) {
  const enabled = PROVIDER_IDS.filter((id) => enabledProviders.includes(id));
  const isEnabled = (id: ProviderId) => enabled.includes(id);
  const turnedOff = (id: ProviderId) => `${providers[id].label} is turned off on this server.`;
  const app = new Hono();
  // Keyed by provider and a hash of the key, so each account sees the catalog its own key returns.
  const modelCache = new Map<string, { at: number; models: ModelInfo[] }>();
  const labels = Object.fromEntries(PROVIDER_IDS.map((id) => [id, providers[id].label])) as Record<ProviderId, string>;
  const auth = createAuth(authOptions, { providerIds: enabled, labels, getEnvKey: getKey, now });

  // Local only. The Host check blocks DNS-rebinding; the Origin check blocks
  // other websites (and other machines on the network) from spending the keys.
  app.use('/api/*', async (c, next) => {
    const host = hostname(c.req.header('host'));
    const origin = c.req.header('origin');
    if (!host || !LOCAL_HOSTS.has(host) || (origin && !LOCAL_HOSTS.has(hostname(origin) ?? ''))) {
      return c.json({ error: 'Forbidden: the OpenHarness API only accepts requests from this computer.' }, 403);
    }
    await next();
  });

  auth.mount(app);

  app.get('/api/providers', async (c) => c.json(await auth.providerSessions(c)));

  app.get('/api/models', async (c) => {
    const provider = c.req.query('provider');
    if (!isProviderId(provider)) return c.json({ error: `provider must be one of: ${PROVIDER_IDS.join(', ')}.` }, 400);
    if (!isEnabled(provider)) return c.json({ error: turnedOff(provider) }, 400);
    const apiKey = (await auth.keyFor(c, provider))?.key;
    if (!apiKey) return c.json({ error: notConfigured(providers[provider].label) }, 400);

    const cacheKey = `${provider}:${sha256(apiKey)}`;
    const cached = modelCache.get(cacheKey);
    if (cached && now() - cached.at < MODEL_CACHE_MS) return c.json(cached.models);
    try {
      const models = await providers[provider].listModels({ apiKey });
      for (const [k, v] of modelCache) if (now() - v.at >= MODEL_CACHE_MS) modelCache.delete(k);
      modelCache.set(cacheKey, { at: now(), models });
      return c.json(models);
    } catch (error) {
      // listModels already throws safe messages; redact again in case of anything unexpected.
      return c.json({ error: safeErrorMessage(error, provider, [apiKey]) }, 502);
    }
  });

  app.post('/api/chat', async (c) => {
    if (!c.req.header('content-type')?.includes('application/json')) {
      return c.json({ error: 'Content-Type must be application/json.' }, 415);
    }
    const parsed = parseChatBody(await c.req.json().catch(() => null));
    if (typeof parsed === 'string') return c.json({ error: parsed }, 400);
    if (!isEnabled(parsed.provider)) return c.json({ error: turnedOff(parsed.provider) }, 400);
    const apiKey = (await auth.keyFor(c, parsed.provider))?.key;
    if (!apiKey) return c.json({ error: notConfigured(providers[parsed.provider].label) }, 400);

    const request: StreamRequest = {
      model: parsed.model,
      messages: parsed.messages,
      temperature: parsed.temperature,
      reasoning: parsed.reasoningEffort ? { effort: parsed.reasoningEffort } : undefined,
    };
    const abort = new AbortController();

    // Record the run as a trace when the request belongs to a chat.
    const startedAt = now();
    const runId = randomUUID();
    const lastUser = [...parsed.messages].reverse().find((m) => m.role === 'user');
    let recording = false;
    if (traces && parsed.trace) {
      try {
        traces.startRun({
          id: runId,
          ...parsed.trace,
          prompt: lastUser?.content ?? '',
          provider: parsed.provider,
          model: parsed.model,
          temperature: parsed.temperature,
          reasoningEffort: parsed.reasoningEffort,
          messages: parsed.messages,
          startedAt,
        });
        recording = true;
      } catch (error) {
        return c.json({ error: error instanceof Error ? error.message : 'Could not record the trace.' }, 409);
      }
    }

    c.header('Content-Type', 'application/x-ndjson; charset=utf-8');
    c.header('Cache-Control', 'no-store');
    // The saved run's id, so the client can rate the response.
    if (recording) c.header(RUN_ID_HEADER, runId);
    // One StreamEvent per line.
    return stream(c, async (out) => {
      out.onAbort(() => abort.abort());
      let text = '';
      let reasoning = '';
      let firstTextMs: number | undefined;
      let firstReasoningMs: number | undefined;
      let ended = false;
      const elapsed = () => now() - startedAt;
      try {
        for await (const event of providers[parsed.provider].stream(request, {
          apiKey,
          signal: abort.signal,
          runId: parsed.runId,
        })) {
          if (event.type === 'text-delta') {
            text += event.text;
            firstTextMs ??= elapsed();
          } else if (event.type === 'reasoning-delta') {
            reasoning += event.text;
            firstReasoningMs ??= elapsed();
          } else if (recording && event.type === 'finish') {
            ended = true;
            traces!.finishRun(runId, {
              status: 'done',
              text,
              reasoning,
              reasoningStatus: event.reasoning.status,
              finishReason: event.finishReason,
              ...event.usage,
              costUsd: event.costUsd,
              servedBy: event.servedBy,
              firstReasoningMs,
              firstTextMs,
              totalMs: elapsed(),
            });
          } else if (recording && event.type === 'error') {
            ended = true;
            traces!.finishRun(runId, {
              // An abort means the client went away, not that the provider failed.
              status: abort.signal.aborted ? 'cancelled' : 'error',
              text,
              reasoning,
              error: abort.signal.aborted ? 'Cancelled before the run finished.' : event.message,
              firstReasoningMs,
              firstTextMs,
              totalMs: elapsed(),
            });
          }
          if (out.aborted) break;
          await out.write(`${JSON.stringify(event)}\n`);
        }
      } finally {
        // The client went away (or the stream broke) before a finish or error: keep what arrived.
        if (recording && !ended) {
          traces!.finishRun(runId, {
            status: 'cancelled',
            text,
            reasoning,
            error: 'Cancelled before the run finished.',
            firstReasoningMs,
            firstTextMs,
            totalMs: elapsed(),
          });
        }
      }
    });
  });

  // ---- Trace history ----

  app.get('/api/chats', (c) => {
    if (!traces) return c.json([]);
    const limit = Math.min(Math.max(Number(c.req.query('limit') ?? 50) || 50, 1), 200);
    return c.json(traces.listChats(limit));
  });

  app.get('/api/chats/:id', (c) => {
    const chat = traces?.getChat(c.req.param('id'));
    return chat ? c.json(chat) : c.json({ error: 'Chat not found.' }, 404);
  });

  app.delete('/api/chats/:id', (c) => {
    const deleted = traces?.deleteChat(c.req.param('id')) ?? false;
    return deleted ? c.body(null, 204) : c.json({ error: 'Chat not found.' }, 404);
  });

  // ---- Ratings: Bad (-1), Fine (0), Good (1) ----

  app.put('/api/runs/:id/rating', async (c) => {
    if (!c.req.header('content-type')?.includes('application/json')) {
      return c.json({ error: 'Content-Type must be application/json.' }, 415);
    }
    const body = (await c.req.json().catch(() => null)) as { rating?: unknown } | null;
    const rating = body?.rating;
    if (!body || typeof body !== 'object' || !(rating === null || isRunRating(rating))) {
      return c.json({ error: 'rating must be -1 (Bad), 0 (Fine), 1 (Good), or null to clear it.' }, 400);
    }
    if (!traces) return c.json({ error: 'Trace storage is off, so ratings cannot be saved.' }, 404);
    const run = traces.getRun(c.req.param('id'));
    if (!run) return c.json({ error: 'Run not found.' }, 404);
    if (run.status !== 'done') return c.json({ error: `Run is ${run.status}; only finished responses can be rated.` }, 409);
    const updated = traces.setRating(run.id, rating, now())!;
    return c.json({ runId: updated.id, rating: updated.rating ?? null, ratedAt: updated.ratedAt ?? null });
  });

  app.get('/api/ratings', (c) => c.json(traces?.ratingSummary() ?? []));

  // ---- Evaluation metrics ----

  app.get('/api/metrics', (c) => c.json(metricDefinitions()));

  app.post('/api/metrics/evaluate', async (c) => {
    if (!c.req.header('content-type')?.includes('application/json')) {
      return c.json({ error: 'Content-Type must be application/json.' }, 415);
    }
    const parsed = parseEvaluateBody(await c.req.json().catch(() => null), enabled);
    if (typeof parsed === 'string') return c.json({ error: parsed }, 400);
    if (!traces) return c.json({ error: 'Trace storage is off, so there are no runs to evaluate.' }, 404);

    const runs = parsed.runIds.map((id) => traces.getRun(id));
    const missingIndex = runs.findIndex((r) => !r);
    if (missingIndex !== -1) return c.json({ error: `Run not found: ${parsed.runIds[missingIndex]}` }, 404);
    const unfinished = runs.find((r) => r!.status !== 'done');
    if (unfinished) return c.json({ error: `Run ${unfinished.id} is ${unfinished.status}; only finished runs can be evaluated.` }, 409);

    let judge: Judge | undefined;
    if (parsed.judge) {
      const apiKey = (await auth.keyFor(c, parsed.judge.provider))?.key;
      const adapter = providers[parsed.judge.provider];
      if (!apiKey) return c.json({ error: `${notConfigured(adapter.label)} It can't be the judge until then.` }, 400);
      judge = createProviderJudge(adapter, apiKey, parsed.judge.model);
    }

    const signal = c.req.raw.signal;
    const results = await Promise.all(
      runs.map(async (run) => ({
        runId: run!.id,
        provider: run!.provider,
        model: run!.model,
        metrics: await evaluate(
          caseFromRun(run!, {
            reference: parsed.reference,
            contexts: parsed.contexts,
            expectedToolCalls: parsed.expectedToolCalls,
          }),
          parsed.metrics,
          { judge, signal },
        ),
      })),
    );
    return c.json({ judge: parsed.judge ?? null, results });
  });

  return app;
}
