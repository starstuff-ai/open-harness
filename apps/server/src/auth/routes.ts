/**
 * Sign-in routes and per-request key lookup.
 *
 *   GET  /api/session                     who is signed in, provider by provider
 *   GET  /api/auth/:provider/start        starts sign-in (top-level navigation; redirects to the provider)
 *   GET  /api/auth/:provider/callback     the provider redirects back here
 *   POST /api/auth/:provider/disconnect   forgets that provider's key for this session
 *   POST /api/auth/signout                ends the session
 *
 * The session id lives in an httpOnly, SameSite=Lax cookie. Lax (not Strict) is needed
 * because the callback is a cross-site redirect from the provider. Each sign-in's PKCE
 * verifier stays on the server, keyed by `state` and bound to the session that started it,
 * so a callback opened in another browser (login CSRF) is rejected.
 */
import type { Context, Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { ProviderId } from '@openharness/core';
import { pkcePair, randomToken } from './crypto';
import { authorizeUrl, exchangeCode, refreshHuggingFace, signInAvailable, type OAuthConfig } from './oauth';
import { SESSION_IDLE_MS, type Account, type AuthStore } from './store';

export const SESSION_COOKIE = 'oh_session';
const PENDING_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING = 1000;
/** Refresh tokens this close to expiry. */
const EXPIRY_MARGIN_MS = 60 * 1000;

export type AuthOptions = {
  store: AuthStore;
  oauth?: OAuthConfig;
  /** The browser-facing origin, e.g. https://harness.example.com. Defaults to http://<Host header>. */
  publicUrl?: string;
};

export type KeySource = 'account' | 'env';

export type ProviderSession = {
  id: ProviderId;
  label: string;
  /** A key is available for this request, from the account or .env. */
  configured: boolean;
  source: KeySource | null;
  /** Sign-in is set up on this server for the provider. */
  signInAvailable: boolean;
  account?: Account;
};

type Pending = { provider: ProviderId; sessionHash: string; verifier: string; redirectUri: string; createdAt: number };

export function createAuth(
  opts: AuthOptions | undefined,
  deps: {
    providerIds: readonly ProviderId[];
    labels: Record<ProviderId, string>;
    getEnvKey: (provider: ProviderId) => string | undefined;
    now: () => number;
  },
) {
  const { providerIds, labels, getEnvKey, now } = deps;
  const oauth = opts?.oauth ?? {};
  const pending = new Map<string, Pending>();
  const secureCookie = Boolean(opts?.publicUrl?.startsWith('https://'));

  const isProvider = (v: string | undefined): v is ProviderId => Boolean(v) && (providerIds as string[]).includes(v!);

  function currentSession(c: Context): string | undefined {
    return opts?.store.findSession(getCookie(c, SESSION_COOKIE));
  }

  function setSessionCookie(c: Context, id: string) {
    setCookie(c, SESSION_COOKIE, id, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: secureCookie,
      path: '/',
      maxAge: Math.floor(SESSION_IDLE_MS / 1000),
    });
  }

  function redirectUri(c: Context, provider: ProviderId): string {
    const origin = opts?.publicUrl?.replace(/\/+$/, '') ?? `http://${c.req.header('host')}`;
    return `${origin}/api/auth/${provider}/callback`;
  }

  /** The account credential for this session, refreshed if it expired. Undefined when there is none. */
  async function accountKey(sessionHash: string, provider: ProviderId): Promise<{ key: string; account: Account } | undefined> {
    const store = opts!.store;
    const cred = store.getCredential(sessionHash, provider);
    if (!cred) return undefined;
    if (cred.expiresAt === undefined || cred.expiresAt > now() + EXPIRY_MARGIN_MS) return { key: cred.secret, account: cred.account };
    if (provider === 'huggingface' && cred.refresh) {
      try {
        const fresh = await refreshHuggingFace(oauth, cred.refresh, now());
        store.saveCredential(sessionHash, { provider, ...fresh, account: cred.account });
        return { key: fresh.secret, account: cred.account };
      } catch {
        // Fall through: the user has to sign in again.
      }
    }
    store.deleteCredential(sessionHash, provider);
    return undefined;
  }

  /** The key to use for a provider on this request: the signed-in account's first, then .env. */
  async function keyFor(c: Context, provider: ProviderId): Promise<{ key: string; source: KeySource } | undefined> {
    const session = opts ? currentSession(c) : undefined;
    const fromAccount = session ? await accountKey(session, provider) : undefined;
    if (fromAccount) return { key: fromAccount.key, source: 'account' };
    const env = getEnvKey(provider);
    return env ? { key: env, source: 'env' } : undefined;
  }

  async function providerSessions(c: Context): Promise<ProviderSession[]> {
    const session = opts ? currentSession(c) : undefined;
    return Promise.all(
      providerIds.map(async (id) => {
        const fromAccount = session ? await accountKey(session, id) : undefined;
        const env = getEnvKey(id);
        return {
          id,
          label: labels[id],
          configured: Boolean(fromAccount || env),
          source: fromAccount ? 'account' : env ? 'env' : null,
          signInAvailable: Boolean(opts) && signInAvailable(id, oauth),
          ...(fromAccount ? { account: fromAccount.account } : {}),
        } satisfies ProviderSession;
      }),
    );
  }

  function prunePending() {
    const cutoff = now() - PENDING_TTL_MS;
    for (const [state, p] of pending) if (p.createdAt < cutoff) pending.delete(state);
    // Bound memory if someone hammers /start.
    while (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value!);
  }

  const fail = (c: Context, message: string) => c.redirect(`/?auth_error=${encodeURIComponent(message)}`, 302);

  function mount(app: Hono) {
    app.get('/api/session', async (c) => {
      const providers = await providerSessions(c);
      return c.json({ signedIn: providers.some((p) => p.source === 'account'), providers });
    });

    app.get('/api/auth/:provider/start', (c) => {
      const provider = c.req.param('provider');
      if (!opts || !isProvider(provider)) return c.json({ error: 'Unknown sign-in provider.' }, 404);
      if (!signInAvailable(provider, oauth)) {
        return fail(c, `${labels[provider]} sign-in isn't set up on this server. Set HF_OAUTH_CLIENT_ID in .env.`);
      }
      let sessionHash = currentSession(c);
      if (!sessionHash) {
        const id = opts.store.createSession();
        setSessionCookie(c, id);
        sessionHash = opts.store.findSession(id)!;
      }
      prunePending();
      const state = randomToken();
      const { verifier, challenge } = pkcePair();
      const uri = redirectUri(c, provider);
      pending.set(state, { provider, sessionHash, verifier, redirectUri: uri, createdAt: now() });
      c.header('Cache-Control', 'no-store');
      return c.redirect(authorizeUrl(provider, oauth, { redirectUri: uri, state, challenge }), 302);
    });

    app.get('/api/auth/:provider/callback', async (c) => {
      const provider = c.req.param('provider');
      if (!opts || !isProvider(provider)) return c.json({ error: 'Unknown sign-in provider.' }, 404);
      const label = labels[provider];
      const state = c.req.query('state') ?? '';
      const flow = pending.get(state);
      pending.delete(state);
      if (c.req.query('error')) return fail(c, `${label} sign-in was cancelled or denied.`);
      if (!flow || flow.provider !== provider || now() - flow.createdAt > PENDING_TTL_MS) {
        return fail(c, `${label} sign-in expired or was started elsewhere. Please try again.`);
      }
      if (currentSession(c) !== flow.sessionHash) {
        return fail(c, `${label} sign-in must be finished in the browser that started it.`);
      }
      const code = c.req.query('code');
      if (!code) return fail(c, `${label} did not return an authorization code.`);
      try {
        const grant = await exchangeCode(provider, oauth, { code, verifier: flow.verifier, redirectUri: flow.redirectUri, now: now() });
        opts.store.saveCredential(flow.sessionHash, { provider, ...grant });
      } catch (error) {
        return fail(c, error instanceof Error ? error.message : `${label} sign-in failed.`);
      }
      c.header('Cache-Control', 'no-store');
      return c.redirect('/', 302);
    });

    // POSTs below require a JSON content type, which other sites can't send without a CORS preflight.
    const jsonOnly = (c: Context) => c.req.header('content-type')?.includes('application/json');

    app.post('/api/auth/:provider/disconnect', (c) => {
      const provider = c.req.param('provider');
      if (!opts || !isProvider(provider)) return c.json({ error: 'Unknown sign-in provider.' }, 404);
      if (!jsonOnly(c)) return c.json({ error: 'Content-Type must be application/json.' }, 415);
      const session = currentSession(c);
      if (session) opts.store.deleteCredential(session, provider);
      return c.body(null, 204);
    });

    app.post('/api/auth/signout', (c) => {
      if (!jsonOnly(c)) return c.json({ error: 'Content-Type must be application/json.' }, 415);
      const session = opts ? currentSession(c) : undefined;
      if (session) opts!.store.deleteSession(session);
      deleteCookie(c, SESSION_COOKIE, { path: '/' });
      return c.body(null, 204);
    });
  }

  return { mount, keyFor, providerSessions };
}
