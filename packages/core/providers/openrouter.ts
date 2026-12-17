import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import { fetchJson, streamFromModel } from '../stream';
import { isChatModel } from './modalities';
import type { ModelInfo, ProviderAdapter } from '../types';

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

/** Optional app attribution. OpenRouter only creates an app page when `appUrl` (HTTP-Referer) is set. */
export type OpenRouterAttribution = { appName?: string; appUrl?: string };

type OpenRouterModel = {
  id: string;
  name?: string;
  context_length?: number | null;
  pricing?: { prompt?: string; completion?: string };
  supported_parameters?: string[];
  architecture?: { output_modalities?: string[] };
  reasoning?: unknown;
};

/** OpenRouter prices are USD-per-token strings; "-1" means variable pricing. */
function perMillion(value: string | undefined): number | undefined {
  if (value == null) return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n * 1_000_000 : undefined;
}

export function toModelInfo(m: OpenRouterModel): ModelInfo {
  return {
    provider: 'openrouter',
    id: m.id,
    name: m.name ?? m.id,
    contextLength: m.context_length ?? undefined,
    pricing: { inputPerMTok: perMillion(m.pricing?.prompt), outputPerMTok: perMillion(m.pricing?.completion) },
    supportsReasoning: Boolean(m.reasoning) || (m.supported_parameters ?? []).includes('reasoning'),
    outputModalities: m.architecture?.output_modalities,
    supportedParameters: m.supported_parameters,
  };
}

export function createOpenRouterAdapter(attribution: OpenRouterAttribution = {}): ProviderAdapter {
  return {
    id: 'openrouter',
    label: 'OpenRouter',

    stream(request, ctx) {
      const openrouter = createOpenRouter({
        apiKey: ctx.apiKey,
        baseURL: ctx.baseURL ?? OPENROUTER_BASE_URL,
        fetch: ctx.fetch,
        compatibility: 'strict',
        appName: attribution.appName,
        appUrl: attribution.appUrl,
      });
      const model = openrouter.chat(request.model, {
        usage: { include: true },
        ...(request.reasoning ? { reasoning: { effort: request.reasoning.effort } } : {}),
      });
      return streamFromModel({
        provider: 'openrouter',
        model,
        request,
        ctx,
        readMetadata: (metadata) => {
          const meta = metadata?.openrouter as { usage?: { cost?: number }; provider?: string } | undefined;
          return { costUsd: meta?.usage?.cost, servedBy: meta?.provider };
        },
      });
    },

    async listModels(ctx) {
      const base = ctx.baseURL ?? OPENROUTER_BASE_URL;
      const body = await fetchJson<{ data?: OpenRouterModel[] }>(`${base}/models`, 'openrouter', ctx);
      return (body.data ?? [])
        .filter((m) => isChatModel(m.architecture?.output_modalities))
        .map(toModelInfo);
    },
  };
}

export const openRouterAdapter = createOpenRouterAdapter({ appName: 'OpenHarness' });
