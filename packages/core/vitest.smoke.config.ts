import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * Live smoke tests: real network calls with the keys in the repo-root `.env`.
 * Opt-in only (`pnpm smoke`); `pnpm test` never runs these.
 */
const envFile = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  test: {
    include: ['**/*.smoke.ts'],
    testTimeout: 60_000,
    // Show each provider's reply even when the test passes.
    silent: false,
    env: {
      OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY ?? '',
      HF_TOKEN: process.env.HF_TOKEN ?? '',
    },
  },
});
