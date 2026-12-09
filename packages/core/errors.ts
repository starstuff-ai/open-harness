import { APICallError, RetryError } from 'ai';
import type { ProviderId } from './types';

const PROVIDER_LABEL: Record<ProviderId, string> = {
  openrouter: 'OpenRouter',
  huggingface: 'Hugging Face',
};

/** Patterns for secrets that must never reach logs, run records or the browser. */
const SECRET_PATTERNS: RegExp[] = [
  /sk-or-[A-Za-z0-9_-]+/g, // OpenRouter keys
  /hf_[A-Za-z0-9]+/g, // Hugging Face tokens
  /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /("?(?:code_verifier|access_token|refresh_token|client_secret|api_key|apiKey|key)"?\s*[:=]\s*"?)[^"&\s,}]+/gi,
  /([?&]code=)[^&\s"]+/g, // OAuth authorization codes in URLs
];

const MAX_DETAIL_LENGTH = 300;

export function redactSecrets(text: string, secrets: string[] = []): string {
  let out = text;
  for (const secret of secrets) {
    if (secret && secret.length >= 6) out = out.split(secret).join('[redacted]');
  }
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (match, prefix?: string) =>
      typeof prefix === 'string' && match.startsWith(prefix) ? `${prefix}[redacted]` : '[redacted]',
    );
  }
  return out;
}

/** Pulls a human-readable message out of an OpenAI-style error body, if there is one. */
function upstreamMessage(responseBody: string | undefined): string | undefined {
  if (!responseBody) return undefined;
  try {
    const parsed = JSON.parse(responseBody) as { error?: { message?: unknown } | string; message?: unknown };
    if (typeof parsed.error === 'string') return parsed.error;
    if (parsed.error && typeof parsed.error.message === 'string') return parsed.error.message;
    if (typeof parsed.message === 'string') return parsed.message;
  } catch {
    // Not JSON: fall through.
  }
  return undefined;
}

function actionableMessage(provider: ProviderId, status: number | undefined): string | undefined {
  const label = PROVIDER_LABEL[provider];
  switch (status) {
    case 401:
    case 403:
      return provider === 'huggingface'
        ? 'Hugging Face rejected the token. Reconnect Hugging Face or paste a token with Inference Providers permission.'
        : 'OpenRouter rejected the key. Reconnect OpenRouter or paste a new key.';
    case 402:
      return provider === 'openrouter'
        ? 'Your OpenRouter account is out of credits. Add credits on OpenRouter.'
        : 'Your Hugging Face account has no inference credits left. Add billing or credits on Hugging Face.';
    case 404:
      return `${label} could not find that model. Check the model id and routing suffix.`;
    case 429:
      return `${label} is rate limiting requests. Wait a moment and try again.`;
    default:
      return undefined;
  }
}

/**
 * Turns any error into a message that is safe to show, log or store:
 * secrets are redacted and known failures get a specific, actionable message.
 */
export function safeErrorMessage(error: unknown, provider: ProviderId, secrets: string[] = []): string {
  const label = PROVIDER_LABEL[provider];
  let status: number | undefined;
  let detail: string | undefined;

  // After retries the SDK wraps the real failure ("Failed after 3 attempts…").
  if (RetryError.isInstance(error)) error = error.lastError;

  if (APICallError.isInstance(error)) {
    status = error.statusCode;
    detail = upstreamMessage(error.responseBody) ?? error.message;
  } else if (error instanceof Error && error.name === 'AbortError') {
    return 'Request cancelled.';
  } else if (typeof error === 'string') {
    detail = error;
  } else if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    detail = error.message;
    if ('statusCode' in error && typeof error.statusCode === 'number') status = error.statusCode;
    else if ('code' in error && typeof error.code === 'number') status = error.code;
  }

  // Errors sent inside a 200 stream (e.g. Hugging Face's `response.failed`) carry
  // the upstream HTTP status only as text: `401 "Invalid username or password."`.
  if (status === undefined && detail) {
    const match = /^\s*([45]\d\d)\b[\s:-]*(.*)$/s.exec(detail);
    if (match) {
      status = Number(match[1]);
      detail = match[2].replace(/^"(.*)"$/s, '$1') || detail;
    }
  }

  const action = actionableMessage(provider, status);
  if (action) return action;

  const cleaned = detail ? redactSecrets(detail, secrets).slice(0, MAX_DETAIL_LENGTH) : undefined;
  const prefix = status ? `${label} request failed (HTTP ${status})` : `${label} request failed`;
  return cleaned ? `${prefix}: ${cleaned}` : `${prefix}.`;
}
