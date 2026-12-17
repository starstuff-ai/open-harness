import type {
  ChatMessage,
  ModelInfo,
  ProviderId,
  RatingSummary,
  ReasoningEffort,
  RunRating,
  StreamEvent,
  TraceChat,
  TraceChatSummary,
  TraceExport,
  TraceRef,
  TraceRun,
} from '@openharness/core';

export type { ModelInfo, ProviderId, RatingSummary, RunRating, StreamEvent, TraceChat, TraceChatSummary, TraceRun };

export type ProviderStatus = {
  id: ProviderId;
  label: string;
  /** A key is available: from the signed-in account, or from .env. */
  configured: boolean;
  source: 'account' | 'env' | null;
  /** The server is set up for signing in with this provider. */
  signInAvailable: boolean;
  account?: { id?: string; name?: string; avatarUrl?: string };
};

export type SessionInfo = {
  /** At least one provider account is connected. */
  signedIn: boolean;
  providers: ProviderStatus[];
};

async function errorFrom(res: Response): Promise<Error> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  if (body?.error) return new Error(body.error);
  if (res.status === 502 || res.status === 504) {
    return new Error('The OpenHarness API server is not running. Start everything with `pnpm dev` from the repo root.');
  }
  return new Error(`Request failed (HTTP ${res.status}).`);
}

export async function fetchProviders(): Promise<ProviderStatus[]> {
  const res = await fetch('/api/providers');
  if (!res.ok) throw await errorFrom(res);
  return res.json();
}

// ---- Sign-in ----

export async function fetchSession(): Promise<SessionInfo> {
  const res = await fetch('/api/session');
  if (!res.ok) throw await errorFrom(res);
  return res.json();
}

/** Starts sign-in: a full-page navigation, because the provider redirects back to the server. */
export function startSignIn(provider: ProviderId): void {
  window.location.assign(`/api/auth/${provider}/start`);
}

const postJson = (path: string) =>
  fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });

/** Forgets the provider's key for this session. An OpenRouter key also stays valid until revoked at openrouter.ai/keys. */
export async function disconnectProvider(provider: ProviderId): Promise<void> {
  const res = await postJson(`/api/auth/${provider}/disconnect`);
  if (!res.ok) throw await errorFrom(res);
}

export async function signOut(): Promise<void> {
  const res = await postJson('/api/auth/signout');
  if (!res.ok) throw await errorFrom(res);
}

/** Reads and clears `?auth_error=` that the server adds when sign-in fails. */
export function takeAuthError(): string | null {
  const url = new URL(window.location.href);
  const error = url.searchParams.get('auth_error');
  if (error === null) return null;
  url.searchParams.delete('auth_error');
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  return error;
}

export async function fetchModels(provider: ProviderId): Promise<ModelInfo[]> {
  const res = await fetch(`/api/models?provider=${provider}`);
  if (!res.ok) throw await errorFrom(res);
  return res.json();
}

export type ChatRequest = {
  provider: ProviderId;
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  reasoningEffort?: ReasoningEffort;
  runId?: string;
  /** Saves the run to this chat's trace. */
  trace?: TraceRef;
};

/**
 * Streams a chat reply; calls `onEvent` for every StreamEvent the server sends.
 * `onRunId` receives the saved run's id (needed to rate the reply) when the request has a trace.
 */
export async function streamChat(
  request: ChatRequest,
  onEvent: (event: StreamEvent) => void,
  signal?: AbortSignal,
  onRunId?: (runId: string) => void,
): Promise<void> {
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  });
  if (!res.ok || !res.body) throw await errorFrom(res);
  const runId = res.headers.get('X-OpenHarness-Run-Id');
  if (runId) onRunId?.(runId);

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let newline: number;
    while ((newline = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) onEvent(JSON.parse(line) as StreamEvent);
    }
  }
  if (buffer.trim()) onEvent(JSON.parse(buffer) as StreamEvent);
}

/** Hugging Face routing suffix: '' (router default), 'fastest', 'cheapest', or a provider name. */
export function withHfRoute(modelId: string, route: string): string {
  return route ? `${modelId}:${route}` : modelId;
}

// ---- Ratings ----

/** Rates a finished response Bad (-1), Fine (0) or Good (1); null clears the rating. */
export async function rateRun(runId: string, rating: RunRating | null): Promise<void> {
  const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/rating`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ rating }),
  });
  if (!res.ok) throw await errorFrom(res);
}

/** Rating counts and the mean rating for each model. */
export async function fetchRatings(): Promise<RatingSummary[]> {
  const res = await fetch('/api/ratings');
  if (!res.ok) throw await errorFrom(res);
  return res.json();
}

// ---- Trace history ----

export async function fetchChats(): Promise<TraceChatSummary[]> {
  const res = await fetch('/api/chats');
  if (!res.ok) throw await errorFrom(res);
  return res.json();
}

export async function fetchChat(id: string): Promise<TraceChat> {
  const res = await fetch(`/api/chats/${encodeURIComponent(id)}`);
  if (!res.ok) throw await errorFrom(res);
  return res.json();
}

export async function deleteChat(id: string): Promise<void> {
  const res = await fetch(`/api/chats/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!res.ok && res.status !== 404) throw await errorFrom(res);
}

/** Downloads a chat's full trace as a JSON file. */
export function downloadTrace(chat: TraceChat): void {
  const payload: TraceExport = {
    format: 'openharness.trace',
    version: 1,
    exportedAt: new Date().toISOString(),
    chat,
  };
  const slug = chat.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'chat';
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `openharness-trace-${slug}.json`;
  link.click();
  URL.revokeObjectURL(url);
}
