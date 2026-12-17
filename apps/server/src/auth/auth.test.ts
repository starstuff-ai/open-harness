import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import type { ModelInfo, ProviderAdapter, ProviderId, StreamEvent } from '@openharness/core';
import { createApp } from '../app';
import { decrypt, encrypt, loadSecretKey } from './crypto';
import { HF_TOKEN_URL, HF_USERINFO_URL, OPENROUTER_KEYS_URL } from './oauth';
import { openAuthStore } from './store';

const ENV_KEY = 'sk-or-v1-envkey0000000000000000000000';
const USER_KEY = 'sk-or-v1-userkey000000000000000000000';
const HF_ACCESS = 'hf_oauth_access_000000000000000000';
const HF_REFRESH = 'hf_oauth_refresh_00000000000000000';
const local = { host: 'localhost:8443' };

type Call = { url: string; init?: RequestInit };

function fakeAdapter(id: ProviderId) {
  const keys: string[] = [];
  const adapter: ProviderAdapter = {
    id,
    label: id === 'openrouter' ? 'OpenRouter' : 'Hugging Face',
    async *stream(_request, ctx): AsyncGenerator<StreamEvent> {
      keys.push(ctx.apiKey);
      yield { type: 'text-delta', text: 'hi' };
    },
    listModels: vi.fn(async (ctx): Promise<ModelInfo[]> => {
      keys.push(ctx.apiKey);
      return [];
    }),
  };
  return Object.assign(adapter, { keys });
}

function setup(opts: { hfClientId?: string; hfScope?: string; hfExpiresIn?: number; env?: Partial<Record<ProviderId, string>> } = {}) {
  let clock = 1_000_000;
  const calls: Call[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (url === OPENROUTER_KEYS_URL) return json({ key: USER_KEY });
    if (url === HF_TOKEN_URL) {
      const form = new URLSearchParams(String(init?.body));
      const refreshed = form.get('grant_type') === 'refresh_token';
      return json({
        access_token: refreshed ? `${HF_ACCESS}-refreshed` : HF_ACCESS,
        refresh_token: HF_REFRESH,
        expires_in: opts.hfExpiresIn ?? 3600,
        scope: opts.hfScope ?? 'openid profile inference-api',
        token_type: 'bearer',
      });
    }
    if (url === HF_USERINFO_URL) return json({ sub: 'u123', preferred_username: 'ada', picture: 'https://hf.co/ada.png' });
    return json({ error: 'unexpected' }, 404);
  }) as typeof globalThis.fetch;

  const store = openAuthStore(':memory:', randomBytes(32), () => clock);
  const providers = { openrouter: fakeAdapter('openrouter'), huggingface: fakeAdapter('huggingface') };
  const env = opts.env ?? { openrouter: ENV_KEY };
  const app = createApp({
    getKey: (p) => env[p],
    providers,
    now: () => clock,
    auth: { store, oauth: { huggingfaceClientId: opts.hfClientId, fetch } },
  });
  return { app, calls, providers, store, advance: (ms: number) => (clock += ms) };
}

function sessionCookie(res: Response): string {
  const match = /oh_session=([^;]+)/.exec(res.headers.get('set-cookie') ?? '');
  if (!match) throw new Error('no session cookie');
  return `oh_session=${match[1]}`;
}

/** Runs /start, returning the provider URL and the session cookie. */
async function start(app: ReturnType<typeof setup>['app'], provider: ProviderId, cookie?: string) {
  const res = await app.request(`/api/auth/${provider}/start`, { headers: { ...local, ...(cookie ? { cookie } : {}) } });
  expect(res.status).toBe(302);
  const location = new URL(res.headers.get('location')!);
  return { location, cookie: cookie ?? sessionCookie(res), state: location.searchParams.get('state')! };
}

const callback = (app: ReturnType<typeof setup>['app'], provider: ProviderId, query: string, cookie?: string) =>
  app.request(`/api/auth/${provider}/callback?${query}`, { headers: { ...local, ...(cookie ? { cookie } : {}) } });

const session = async (app: ReturnType<typeof setup>['app'], cookie?: string) =>
  (await (await app.request('/api/session', { headers: { ...local, ...(cookie ? { cookie } : {}) } })).json()) as {
    signedIn: boolean;
    providers: { id: string; source: string | null; signInAvailable: boolean; account?: { name?: string } }[];
  };

const authError = (res: Response) => new URL(res.headers.get('location')!, 'http://localhost').searchParams.get('auth_error');

describe('crypto', () => {
  it('round-trips and detects tampering', () => {
    const key = randomBytes(32);
    const sealed = encrypt(key, 'secret');
    expect(sealed).not.toContain('secret');
    expect(decrypt(key, sealed)).toBe('secret');
    const [iv, tag, data] = sealed.split('.');
    expect(() => decrypt(key, [iv, tag, `${data}AA`].join('.'))).toThrow();
    expect(() => decrypt(randomBytes(32), sealed)).toThrow();
  });

  it('reads OPENHARNESS_SECRET or creates an owner-only key file', () => {
    expect(loadSecretKey('ab'.repeat(32), '/nonexistent').toString('hex')).toBe('ab'.repeat(32));
    expect(() => loadSecretKey('short', '/nonexistent')).toThrow(/32 bytes/);
    const dir = mkdtempSync(join(tmpdir(), 'oh-key-'));
    try {
      const file = join(dir, 'secret.key');
      const key = loadSecretKey(undefined, file);
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(loadSecretKey(undefined, file).equals(key)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('OpenRouter sign-in', () => {
  it('redirects to OpenRouter with PKCE and a state bound to a new session cookie', async () => {
    const { app } = setup();
    const res = await app.request('/api/auth/openrouter/start', { headers: local });
    const setCookie = res.headers.get('set-cookie')!;
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    const location = new URL(res.headers.get('location')!);
    expect(location.origin + location.pathname).toBe('https://openrouter.ai/auth');
    expect(location.searchParams.get('callback_url')).toBe('http://localhost:8443/api/auth/openrouter/callback');
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(location.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(location.searchParams.get('state')).toBeTruthy();
  });

  it('exchanges the code with the matching verifier and uses the account key over .env', async () => {
    const { app, calls, providers } = setup();
    const { location, cookie, state } = await start(app, 'openrouter');
    const res = await callback(app, 'openrouter', `code=abc&state=${state}`, cookie);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/');

    const body = JSON.parse(String(calls[0].init!.body)) as Record<string, string>;
    expect(body).toMatchObject({ code: 'abc', code_challenge_method: 'S256' });
    const challenge = createHash('sha256').update(body.code_verifier).digest('base64url');
    expect(challenge).toBe(location.searchParams.get('code_challenge'));

    const s = await session(app, cookie);
    expect(s.signedIn).toBe(true);
    expect(s.providers[0]).toMatchObject({ id: 'openrouter', source: 'account', signInAvailable: true });
    expect(JSON.stringify(s)).not.toContain(USER_KEY);

    const chat = await app.request('/api/chat', {
      method: 'POST',
      headers: { ...local, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'openrouter', model: 'm', messages: [{ role: 'user', content: 'hi' }] }),
    });
    await chat.text();
    expect(providers.openrouter.keys).toEqual([USER_KEY]);

    // Without the cookie, the .env key is used.
    await app.request('/api/models?provider=openrouter', { headers: local });
    expect(providers.openrouter.keys.at(-1)).toBe(ENV_KEY);
  });

  it('rejects a callback from a browser without the starting session (login CSRF)', async () => {
    const { app, calls } = setup();
    const { state } = await start(app, 'openrouter');
    const res = await callback(app, 'openrouter', `code=abc&state=${state}`);
    expect(authError(res)).toMatch(/browser that started it/);
    expect(calls).toHaveLength(0);
  });

  it('rejects unknown, reused and expired states', async () => {
    const { app, calls, advance } = setup();
    expect(authError(await callback(app, 'openrouter', 'code=abc&state=nope'))).toMatch(/expired/);

    const first = await start(app, 'openrouter');
    await callback(app, 'openrouter', `code=abc&state=${first.state}`, first.cookie);
    expect(authError(await callback(app, 'openrouter', `code=abc&state=${first.state}`, first.cookie))).toMatch(/expired/);

    const second = await start(app, 'openrouter', first.cookie);
    advance(11 * 60 * 1000);
    expect(authError(await callback(app, 'openrouter', `code=abc&state=${second.state}`, second.cookie))).toMatch(/expired/);
    expect(calls).toHaveLength(1);
  });

  it('reports a denied sign-in', async () => {
    const { app } = setup();
    const { state, cookie } = await start(app, 'openrouter');
    expect(authError(await callback(app, 'openrouter', `error=access_denied&state=${state}`, cookie))).toMatch(/cancelled or denied/);
  });
});

describe('Hugging Face sign-in', () => {
  it('is off without a client id', async () => {
    const { app } = setup();
    const res = await app.request('/api/auth/huggingface/start', { headers: local });
    expect(authError(res)).toMatch(/HF_OAUTH_CLIENT_ID/);
    expect((await session(app)).providers[1].signInAvailable).toBe(false);
  });

  it('asks for the inference-api scope and stores the profile name', async () => {
    const { app, calls } = setup({ hfClientId: 'client-123' });
    const { location, cookie, state } = await start(app, 'huggingface');
    expect(location.origin + location.pathname).toBe('https://huggingface.co/oauth/authorize');
    expect(location.searchParams.get('scope')).toBe('openid profile inference-api');
    expect(location.searchParams.get('client_id')).toBe('client-123');
    expect(location.searchParams.get('redirect_uri')).toBe('http://localhost:8443/api/auth/huggingface/callback');

    await callback(app, 'huggingface', `code=xyz&state=${state}`, cookie);
    const form = new URLSearchParams(String(calls[0].init!.body));
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('redirect_uri')).toBe('http://localhost:8443/api/auth/huggingface/callback');
    expect(form.get('code_verifier')).toBeTruthy();
    expect(new Headers(calls[1].init!.headers).get('authorization')).toBe(`Bearer ${HF_ACCESS}`);

    const s = await session(app, cookie);
    expect(s.providers[1]).toMatchObject({ source: 'account', account: { name: 'ada' } });
  });

  it('refuses a token without inference access', async () => {
    const { app } = setup({ hfClientId: 'c', hfScope: 'openid profile' });
    const { cookie, state } = await start(app, 'huggingface');
    expect(authError(await callback(app, 'huggingface', `code=xyz&state=${state}`, cookie))).toMatch(/inference-api/);
  });

  it('refreshes an expired access token', async () => {
    const { app, providers, advance } = setup({ hfClientId: 'c', hfExpiresIn: 600 });
    const { cookie, state } = await start(app, 'huggingface');
    await callback(app, 'huggingface', `code=xyz&state=${state}`, cookie);
    advance(601 * 1000);
    await app.request('/api/models?provider=huggingface', { headers: { ...local, cookie } });
    expect(providers.huggingface.keys).toEqual([`${HF_ACCESS}-refreshed`]);
  });
});

describe('disconnect and sign out', () => {
  it('forgets one provider, then the whole session', async () => {
    const { app } = setup({ env: {} });
    const { cookie, state } = await start(app, 'openrouter');
    await callback(app, 'openrouter', `code=abc&state=${state}`, cookie);
    const post = (path: string) =>
      app.request(path, { method: 'POST', headers: { ...local, cookie, 'content-type': 'application/json' }, body: '{}' });

    expect((await post('/api/auth/openrouter/disconnect')).status).toBe(204);
    expect((await session(app, cookie)).providers[0].source).toBeNull();

    const res = await post('/api/auth/signout');
    expect(res.status).toBe(204);
    expect(res.headers.get('set-cookie')).toMatch(/oh_session=;/);
  });

  it('needs a JSON content type, so other sites cannot sign you out with a form', async () => {
    const { app } = setup();
    const res = await app.request('/api/auth/signout', { method: 'POST', headers: local });
    expect(res.status).toBe(415);
  });
});

describe('auth store', () => {
  it('keeps session ids hashed and credentials encrypted on disk', () => {
    const dir = mkdtempSync(join(tmpdir(), 'oh-auth-'));
    try {
      const path = join(dir, 'auth.db');
      const store = openAuthStore(path, randomBytes(32));
      const id = store.createSession();
      const hash = store.findSession(id)!;
      store.saveCredential(hash, { provider: 'openrouter', secret: USER_KEY, account: {} });
      store.close();
      const raw = new DatabaseSync(path);
      const dump = JSON.stringify([raw.prepare('select * from auth_sessions').all(), raw.prepare('select * from auth_credentials').all()]);
      raw.close();
      expect(dump).not.toContain(id);
      expect(dump).not.toContain(USER_KEY);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('expires idle sessions after 30 days', () => {
    let clock = 0;
    const store = openAuthStore(':memory:', randomBytes(32), () => clock);
    const id = store.createSession();
    clock += 31 * 24 * 60 * 60 * 1000;
    expect(store.findSession(id)).toBeUndefined();
  });
});
