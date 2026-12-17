/** Providers that core knows how to route to. */
export type ProviderId = 'openrouter' | 'huggingface';

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
};

export type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';

/**
 * Everything an adapter needs for one call. Adapters are stateless: the key,
 * base URL, fetch and abort signal arrive here on every call.
 */
export type ProviderContext = {
  apiKey: string;
  /** Override the provider's default base URL (tests, proxies). */
  baseURL?: string;
  /** Injected fetch. Tests pass a fake; production can omit it. */
  fetch?: typeof fetch;
  signal?: AbortSignal;
  /** The chat or run id. Hugging Face uses it to keep a conversation on one provider. */
  runId?: string;
};

export type StreamRequest = {
  /** Exact model id, including any routing suffix (e.g. `org/model:fastest`). */
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxOutputTokens?: number;
  reasoning?: { effort: ReasoningEffort };
  /** Retries for transient failures. Defaults to the AI SDK default (2). */
  maxRetries?: number;
};

export type Usage = {
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
};

/**
 * - `visible`: reasoning text was streamed.
 * - `hidden_by_provider`: reasoning tokens were billed but no text was returned.
 * - `none`: the model did not reason (or reported no reasoning tokens).
 */
export type ReasoningStatus = 'visible' | 'hidden_by_provider' | 'none';

export type StreamEvent =
  | { type: 'text-delta'; text: string }
  | { type: 'reasoning-delta'; text: string }
  | {
      type: 'finish';
      provider: ProviderId;
      /** The model id that was requested, including any routing suffix. */
      model: string;
      finishReason: string;
      usage: Usage;
      reasoning: { status: ReasoningStatus };
      /** Cost in USD, when the provider reports it. */
      costUsd?: number;
      /** The upstream inference provider that served the request, when reported. */
      servedBy?: string;
    }
  | { type: 'error'; message: string };

/** Price in USD per 1M tokens. */
export type Pricing = {
  inputPerMTok?: number;
  outputPerMTok?: number;
};

/** One upstream provider that serves a Hugging Face model (becomes a `:<provider>` suffix). */
export type ModelRoute = {
  provider: string;
  label: string;
  status?: string;
  contextLength?: number;
  pricing?: Pricing;
  throughputTokPerSec?: number;
  firstTokenLatencyMs?: number;
};

export type ModelInfo = {
  provider: ProviderId;
  /** Model id without a routing suffix. */
  id: string;
  name: string;
  contextLength?: number;
  pricing?: Pricing;
  supportsReasoning: boolean;
  /** What the model can output, e.g. ['text'] or ['image', 'text'], when the provider reports it. */
  outputModalities?: string[];
  /** Request parameters the model accepts, e.g. 'temperature' or 'tools', when the provider reports them. */
  supportedParameters?: string[];
  /** Hugging Face only: the upstream providers that serve this model. */
  routes?: ModelRoute[];
};

export interface ProviderAdapter {
  id: ProviderId;
  label: string;
  stream(request: StreamRequest, ctx: ProviderContext): AsyncIterable<StreamEvent>;
  listModels(ctx: Pick<ProviderContext, 'apiKey' | 'baseURL' | 'fetch' | 'signal'>): Promise<ModelInfo[]>;
}
