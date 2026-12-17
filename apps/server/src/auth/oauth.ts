/**
 * The two sign-in flows. Both use the authorization code flow with PKCE (S256).
 *
 * - OpenRouter: no app registration. The code is exchanged for a user-controlled
 *   API key billed to the user's credits. OpenRouter returns no user identity.
 * - Hugging Face: OpenID Connect with a registered OAuth app (public client, no secret).
 *   The `inference-api` scope lets the access token call Inference Providers for the user.
 */
import type { ProviderId } from '@openharness/core';
import type { Account } from './store';

export const OPENROUTER_AUTH_URL = 'https://openrouter.ai/auth';
export const OPENROUTER_KEYS_URL = 'https://openrouter.ai/api/v1/auth/keys';
export const HF_AUTHORIZE_URL = 'https://huggingface.co/oauth/authorize';
export const HF_TOKEN_URL = 'https://huggingface.co/oauth/token';
export const HF_USERINFO_URL = 'https://huggingface.co/oauth/userinfo';
export const HF_SCOPES = ['openid', 'profile', 'inference-api'];

export type OAuthConfig = {
  /** Hugging Face OAuth app client id. Without it, Hugging Face sign-in is off. */
  huggingfaceClientId?: string;
  /** Only for a confidential Hugging Face app; public apps use PKCE alone. */
  huggingfaceClientSecret?: string;
  /** Prefills the credit limit (USD) on the OpenRouter key the user creates. */
  openrouterKeyLimit?: number;
  fetch?: typeof fetch;
};

/** What a successful sign-in gives us. */
export type Grant = {
  secret: string;
  refresh?: string;
  expiresAt?: number;
  account: Account;
};

export function signInAvailable(provider: ProviderId, config: OAuthConfig): boolean {
  return provider === 'openrouter' || Boolean(config.huggingfaceClientId);
}

export function authorizeUrl(
  provider: ProviderId,
  config: OAuthConfig,
  p: { redirectUri: string; state: string; challenge: string },
): string {
  if (provider === 'openrouter') {
    const url = new URL(OPENROUTER_AUTH_URL);
    url.searchParams.set('callback_url', p.redirectUri);
    url.searchParams.set('code_challenge', p.challenge);
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('state', p.state);
    url.searchParams.set('key_label', 'OpenHarness');
    if (config.openrouterKeyLimit) url.searchParams.set('limit', config.openrouterKeyLimit.toFixed(2));
    return url.href;
  }
  const url = new URL(HF_AUTHORIZE_URL);
  url.searchParams.set('client_id', config.huggingfaceClientId!);
  url.searchParams.set('redirect_uri', p.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', HF_SCOPES.join(' '));
  url.searchParams.set('state', p.state);
  url.searchParams.set('code_challenge', p.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.href;
}

async function readJson(res: Response, what: string): Promise<Record<string, unknown>> {
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !body) {
    // Provider error bodies describe the code, never a secret; still, keep only short known fields.
    const detail = body && (typeof body.error_description === 'string' ? body.error_description : typeof body.error === 'string' ? body.error : undefined);
    throw new Error(`${what} failed (HTTP ${res.status})${detail ? `: ${detail.slice(0, 200)}` : '.'}`);
  }
  return body;
}

export async function exchangeCode(
  provider: ProviderId,
  config: OAuthConfig,
  p: { code: string; verifier: string; redirectUri: string; now: number },
): Promise<Grant> {
  const doFetch = config.fetch ?? fetch;
  if (provider === 'openrouter') {
    const res = await doFetch(OPENROUTER_KEYS_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: p.code, code_verifier: p.verifier, code_challenge_method: 'S256' }),
    });
    const body = await readJson(res, 'OpenRouter sign-in');
    if (typeof body.key !== 'string' || !body.key) throw new Error('OpenRouter did not return a key.');
    return { secret: body.key, account: { name: 'OpenRouter account' } };
  }

  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code: p.code,
    redirect_uri: p.redirectUri,
    client_id: config.huggingfaceClientId!,
    code_verifier: p.verifier,
  });
  if (config.huggingfaceClientSecret) form.set('client_secret', config.huggingfaceClientSecret);
  const grant = await hfToken(doFetch, form, 'Hugging Face sign-in', p.now);
  return { ...grant, account: await hfAccount(doFetch, grant.secret) };
}

/** Gets a new Hugging Face access token from a refresh token. */
export async function refreshHuggingFace(config: OAuthConfig, refresh: string, now: number): Promise<Omit<Grant, 'account'>> {
  const form = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh, client_id: config.huggingfaceClientId ?? '' });
  if (config.huggingfaceClientSecret) form.set('client_secret', config.huggingfaceClientSecret);
  const grant = await hfToken(config.fetch ?? fetch, form, 'Hugging Face token refresh', now);
  return { ...grant, refresh: grant.refresh ?? refresh };
}

async function hfToken(doFetch: typeof fetch, form: URLSearchParams, what: string, now: number) {
  const res = await doFetch(HF_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: form.toString(),
  });
  const body = await readJson(res, what);
  if (typeof body.access_token !== 'string' || !body.access_token) throw new Error(`${what}: no access token returned.`);
  // The user can untick scopes on the consent screen; without inference-api the token is useless here.
  if (typeof body.scope === 'string' && !body.scope.split(/[\s,]+/).includes('inference-api')) {
    throw new Error('Hugging Face sign-in did not grant the "inference-api" permission, so models cannot be called. Sign in again and allow it.');
  }
  return {
    secret: body.access_token,
    refresh: typeof body.refresh_token === 'string' ? body.refresh_token : undefined,
    expiresAt: typeof body.expires_in === 'number' ? now + body.expires_in * 1000 : undefined,
  };
}

async function hfAccount(doFetch: typeof fetch, accessToken: string): Promise<Account> {
  try {
    const res = await doFetch(HF_USERINFO_URL, { headers: { authorization: `Bearer ${accessToken}` } });
    const info = await readJson(res, 'Hugging Face user info');
    const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
    return { id: str(info.sub), name: str(info.preferred_username) ?? str(info.name), avatarUrl: str(info.picture) };
  } catch {
    // The token works without a profile; show a generic name rather than failing sign-in.
    return { name: 'Hugging Face account' };
  }
}
