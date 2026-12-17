import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import type { ProviderId } from '@openharness/core';
import { createApp } from './app';
import { openTraceStore } from './storage/traces';
import { loadSecretKey } from './auth/crypto';
import { openAuthStore } from './auth/store';

// Developer-only key source for now: the repo-root .env (gitignored).
// Keys never leave this process except to the provider they belong to.
const envFile = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const KEY_ENV: Record<ProviderId, string> = {
  openrouter: 'OPENROUTER_API_KEY',
  huggingface: 'HF_TOKEN',
};

// Local trace history (chats, turns, runs). Gitignored; never contains keys.
const dbPath = process.env.OPENHARNESS_DB || fileURLToPath(new URL('../../../data/openharness.db', import.meta.url));
mkdirSync(dirname(dbPath), { recursive: true });
const traces = openTraceStore(dbPath);

// Sign-in sessions and the provider keys connected to them, encrypted at rest.
// The encryption key comes from OPENHARNESS_SECRET, or a key file created next to the database.
const secretKey = loadSecretKey(process.env.OPENHARNESS_SECRET, join(dirname(dbPath), 'secret.key'));
const authStore = openAuthStore(dbPath, secretKey);
const keyLimit = Number(process.env.OPENROUTER_OAUTH_KEY_LIMIT);

// Providers offered on this server (comma-separated). Hugging Face is postponed, so OpenRouter only by default.
const PROVIDER_CHOICES: ProviderId[] = ['openrouter', 'huggingface'];
const enabledProviders = (process.env.OPENHARNESS_PROVIDERS ?? 'openrouter')
  .split(',')
  .map((p) => p.trim())
  .filter((p): p is ProviderId => (PROVIDER_CHOICES as string[]).includes(p));
if (!enabledProviders.length) throw new Error('OPENHARNESS_PROVIDERS must name at least one of: openrouter, huggingface.');

const app = createApp({
  enabledProviders,
  // .env keys are a fallback for local development, used when the session has no signed-in account.
  getKey: (provider) => process.env[KEY_ENV[provider]]?.trim() || undefined,
  traces,
  auth: {
    store: authStore,
    publicUrl: process.env.PUBLIC_URL?.trim() || undefined,
    oauth: {
      huggingfaceClientId: process.env.HF_OAUTH_CLIENT_ID?.trim() || undefined,
      huggingfaceClientSecret: process.env.HF_OAUTH_CLIENT_SECRET?.trim() || undefined,
      openrouterKeyLimit: Number.isFinite(keyLimit) && keyLimit > 0 ? keyLimit : undefined,
    },
  },
});

const port = Number(process.env.API_PORT ?? 8787);
// Bound to loopback only: never reachable from other machines.
serve({ fetch: app.fetch, hostname: '127.0.0.1', port }, (info) => {
  const configured = enabledProviders.filter((p) => process.env[KEY_ENV[p]]?.trim());
  console.log(`OpenHarness API on http://127.0.0.1:${info.port} (.env keys: ${configured.join(', ') || 'none'})`);
  console.log(`Providers: ${enabledProviders.join(', ')} (set OPENHARNESS_PROVIDERS to change)`);
  console.log(`Traces: ${dbPath}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    traces.close();
    authStore.close();
    process.exit(0);
  });
}
