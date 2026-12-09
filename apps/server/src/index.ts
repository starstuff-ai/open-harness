import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import type { ProviderId } from '@openharness/core';
import { createApp } from './app';
import { openTraceStore } from './storage/traces';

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

const app = createApp({
  getKey: (provider) => process.env[KEY_ENV[provider]]?.trim() || undefined,
  traces,
});

const port = Number(process.env.API_PORT ?? 8787);
// Bound to loopback only: never reachable from other machines.
serve({ fetch: app.fetch, hostname: '127.0.0.1', port }, (info) => {
  const configured = (Object.keys(KEY_ENV) as ProviderId[]).filter((p) => process.env[KEY_ENV[p]]?.trim());
  console.log(`OpenHarness API on http://127.0.0.1:${info.port} (configured: ${configured.join(', ') || 'none'})`);
  console.log(`Traces: ${dbPath}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    traces.close();
    process.exit(0);
  });
}
