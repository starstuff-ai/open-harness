import { streamText, type LanguageModel, type ModelMessage } from 'ai';
import { safeErrorMessage } from './errors';
import type { ProviderContext, ProviderId, ReasoningStatus, StreamEvent, StreamRequest } from './types';

type ProviderMetadata = Record<string, Record<string, unknown>> | undefined;
type ProviderOptions = Parameters<typeof streamText>[0]['providerOptions'];

export type FinishExtras = { costUsd?: number; servedBy?: string };

type StreamFromModelOptions = {
  provider: ProviderId;
  model: LanguageModel;
  request: StreamRequest;
  ctx: ProviderContext;
  providerOptions?: ProviderOptions;
  /** Pulls cost and the serving provider out of the provider's metadata. */
  readMetadata?: (metadata: ProviderMetadata) => FinishExtras;
};

function splitSystem(request: StreamRequest): { system?: string; messages: ModelMessage[] } {
  const system = request.messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n');
  const messages = request.messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role, content: m.content }) as ModelMessage);
  return { system: system || undefined, messages };
}

/**
 * Runs one streaming call through the AI SDK and maps it to core's StreamEvent:
 * text and reasoning deltas, then exactly one `finish` or `error`.
 */
export async function* streamFromModel(opts: StreamFromModelOptions): AsyncGenerator<StreamEvent> {
  const { provider, model, request, ctx } = opts;
  const secrets = [ctx.apiKey];
  const { system, messages } = splitSystem(request);

  let sawReasoningText = false;
  let stepMetadata: ProviderMetadata;

  try {
    const result = streamText({
      model,
      system,
      messages,
      temperature: request.temperature,
      maxOutputTokens: request.maxOutputTokens,
      maxRetries: request.maxRetries,
      abortSignal: ctx.signal,
      providerOptions: opts.providerOptions,
      // The SDK logs errors to the console by default. Errors are reported
      // through the stream instead, after redaction.
      onError: () => {},
    });

    for await (const part of result.fullStream) {
      switch (part.type) {
        case 'text-delta':
          if (part.text) yield { type: 'text-delta', text: part.text };
          break;
        case 'reasoning-delta':
          if (part.text) {
            sawReasoningText = true;
            yield { type: 'reasoning-delta', text: part.text };
          }
          break;
        case 'finish-step':
          stepMetadata = part.providerMetadata as ProviderMetadata;
          break;
        case 'error':
          yield { type: 'error', message: safeErrorMessage(part.error, provider, secrets) };
          return;
        case 'abort':
          yield { type: 'error', message: 'Request cancelled.' };
          return;
        case 'finish': {
          const usage = part.totalUsage;
          const reasoningTokens = usage.outputTokenDetails?.reasoningTokens;
          const status: ReasoningStatus = sawReasoningText
            ? 'visible'
            : (reasoningTokens ?? 0) > 0
              ? 'hidden_by_provider'
              : 'none';
          yield {
            type: 'finish',
            provider,
            model: request.model,
            finishReason: part.finishReason,
            usage: {
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
              reasoningTokens,
              totalTokens: usage.totalTokens,
            },
            reasoning: { status },
            ...opts.readMetadata?.(stepMetadata),
          };
          return;
        }
        default:
          break;
      }
    }
  } catch (error) {
    yield { type: 'error', message: safeErrorMessage(error, provider, secrets) };
  }
}

/** GETs a JSON endpoint and turns HTTP failures into safe, actionable errors. */
export async function fetchJson<T>(
  url: string,
  provider: ProviderId,
  ctx: Pick<ProviderContext, 'apiKey' | 'fetch' | 'signal'>,
): Promise<T> {
  const doFetch = ctx.fetch ?? globalThis.fetch;
  let response: Response;
  try {
    response = await doFetch(url, {
      headers: ctx.apiKey ? { Authorization: `Bearer ${ctx.apiKey}` } : {},
      signal: ctx.signal,
    });
  } catch (error) {
    throw new Error(safeErrorMessage(error, provider, [ctx.apiKey]));
  }
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    let detail = body;
    try {
      const parsed = JSON.parse(body) as { error?: { message?: string } | string };
      detail = typeof parsed.error === 'string' ? parsed.error : (parsed.error?.message ?? body);
    } catch {
      // keep raw body
    }
    throw new Error(safeErrorMessage({ message: detail, code: response.status }, provider, [ctx.apiKey]));
  }
  return (await response.json()) as T;
}
