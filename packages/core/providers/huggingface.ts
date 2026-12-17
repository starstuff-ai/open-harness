import { createHuggingFace } from '@ai-sdk/huggingface';
import { fetchJson, streamFromModel } from '../stream';
import { isChatModel } from './modalities';
import type { ModelInfo, ModelRoute, ProviderAdapter } from '../types';

export const HUGGINGFACE_BASE_URL = 'https://router.huggingface.co/v1';

/**
 * How Hugging Face picks the upstream provider. Encoded as a model-id suffix:
 * none (router default), `:fastest`, `:cheapest`, or `:<provider>`.
 */
export type HfRoute =
  | { kind: 'default' }
  | { kind: 'fastest' }
  | { kind: 'cheapest' }
  | { kind: 'provider'; provider: string };

/** Splits `org/model:suffix` into the Hub id and its route. Hub ids never contain `:`. */
export function parseHfModelId(id: string): { modelId: string; route: HfRoute } {
  const i = id.lastIndexOf(':');
  if (i === -1) return { modelId: id, route: { kind: 'default' } };
  const modelId = id.slice(0, i);
  const suffix = id.slice(i + 1);
  if (suffix === 'fastest' || suffix === 'cheapest') return { modelId, route: { kind: suffix } };
  if (!suffix) return { modelId, route: { kind: 'default' } };
  return { modelId, route: { kind: 'provider', provider: suffix } };
}

export function formatHfModelId(modelId: string, route: HfRoute): string {
  switch (route.kind) {
    case 'default':
      return modelId;
    case 'provider':
      return `${modelId}:${route.provider}`;
    default:
      return `${modelId}:${route.kind}`;
  }
}

type HfProvider = {
  provider: string;
  provider_name?: string;
  status?: string;
  context_length?: number;
  pricing?: { input?: number; output?: number };
  throughput?: number;
  first_token_latency_ms?: number;
  supported_parameters?: string[];
};

type HfModel = {
  id: string;
  architecture?: { output_modalities?: string[] };
  reasoning?: unknown;
  providers?: HfProvider[];
};

/** Hugging Face reports prices as numbers in USD per 1M tokens. */
function toRoute(p: HfProvider): ModelRoute {
  return {
    provider: p.provider,
    label: p.provider_name ?? p.provider,
    status: p.status,
    contextLength: p.context_length,
    pricing: { inputPerMTok: p.pricing?.input, outputPerMTok: p.pricing?.output },
    throughputTokPerSec: p.throughput,
    firstTokenLatencyMs: p.first_token_latency_ms,
  };
}

export function toModelInfo(m: HfModel): ModelInfo {
  const routes = (m.providers ?? []).map(toRoute);
  const live = routes.filter((r) => !r.status || r.status === 'live');
  const cheapest = live
    .filter((r) => r.pricing?.inputPerMTok != null)
    .sort((a, b) => a.pricing!.inputPerMTok! - b.pricing!.inputPerMTok!)[0];
  const contextLengths = live.map((r) => r.contextLength).filter((n): n is number => n != null);
  return {
    provider: 'huggingface',
    id: m.id,
    name: m.id,
    outputModalities: m.architecture?.output_modalities,
    contextLength: contextLengths.length ? Math.max(...contextLengths) : undefined,
    // The price the `:cheapest` route would pay. Each route carries its own price.
    pricing: cheapest?.pricing,
    supportsReasoning:
      Boolean(m.reasoning) || (m.providers ?? []).some((p) => p.supported_parameters?.includes('reasoning')),
    routes,
  };
}

export function createHuggingFaceAdapter(): ProviderAdapter {
  return {
    id: 'huggingface',
    label: 'Hugging Face',

    stream(request, ctx) {
      const huggingface = createHuggingFace({
        apiKey: ctx.apiKey,
        baseURL: ctx.baseURL ?? HUGGINGFACE_BASE_URL,
        fetch: ctx.fetch,
        // Keeps a conversation on one upstream provider for better prompt caching.
        // Not on the current Inference Providers doc pages; harmless if ignored.
        headers: ctx.runId ? { 'X-HF-Session-Id': ctx.runId } : undefined,
      });
      return streamFromModel({
        provider: 'huggingface',
        // The routing suffix stays part of the model id sent to the router.
        model: huggingface.responses(request.model),
        request,
        ctx,
        providerOptions: request.reasoning
          ? { huggingface: { reasoningEffort: request.reasoning.effort } }
          : undefined,
      });
    },

    async listModels(ctx) {
      const base = ctx.baseURL ?? HUGGINGFACE_BASE_URL;
      const body = await fetchJson<{ data?: HfModel[] }>(`${base}/models`, 'huggingface', ctx);
      return (body.data ?? [])
        .filter((m) => isChatModel(m.architecture?.output_modalities))
        .map(toModelInfo);
    },
  };
}

export const huggingFaceAdapter = createHuggingFaceAdapter();
