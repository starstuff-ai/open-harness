/**
 * Live smoke test against the real OpenRouter and Hugging Face APIs.
 * Run with `pnpm smoke`. Uses the keys in the repo-root `.env`; skips a
 * provider whose key is missing. Costs: OpenRouter uses a `:free` model;
 * Hugging Face spends a tiny amount of inference credit.
 */
import { describe, expect, it } from 'vitest';
import type { ProviderAdapter, StreamEvent, StreamRequest } from '../types';
import { huggingFaceAdapter } from './huggingface';
import { openRouterAdapter } from './openrouter';
import { collect } from './test-helpers';

// Free models are often rate-limited upstream, so try a few in order.
const OPENROUTER_MODELS = process.env.SMOKE_OPENROUTER_MODEL
  ? [process.env.SMOKE_OPENROUTER_MODEL]
  : ['google/gemma-4-26b-a4b-it:free', 'nvidia/nemotron-3.5-lightning:free', 'meta/muse-ember-1.1:free'];
const OPENROUTER_MODEL = OPENROUTER_MODELS[0];
const HF_MODEL = process.env.SMOKE_HF_MODEL || 'openai/gpt-oss-20b';

const PROMPT: StreamRequest['messages'] = [
  { role: 'system', content: 'Answer in one short sentence.' },
  { role: 'user', content: 'What is 17 + 25?' },
];

function summarize(events: StreamEvent[]) {
  const text = events.flatMap((e) => (e.type === 'text-delta' ? [e.text] : [])).join('');
  const reasoning = events.flatMap((e) => (e.type === 'reasoning-delta' ? [e.text] : [])).join('');
  const finish = events.find((e) => e.type === 'finish');
  const error = events.find((e) => e.type === 'error');
  return { text, reasoning, finish, error };
}

function report(label: string, events: StreamEvent[]) {
  const { text, reasoning, finish, error } = summarize(events);
  console.log(
    `\n[${label}]`,
    JSON.stringify(
      {
        error: error?.type === 'error' ? error.message : undefined,
        text,
        reasoningChars: reasoning.length,
        reasoningPreview: reasoning.slice(0, 120) || undefined,
        finish: finish?.type === 'finish' ? { ...finish, type: undefined } : undefined,
      },
      null,
      2,
    ),
  );
}

function expectReply(events: StreamEvent[], label: string) {
  report(label, events);
  const { text, finish, error } = summarize(events);
  expect(error).toBeUndefined();
  expect(finish).toBeDefined();
  expect(text).toMatch(/42/);
  return finish as Extract<StreamEvent, { type: 'finish' }>;
}

async function expectChat(adapter: ProviderAdapter, request: StreamRequest, apiKey: string, label: string) {
  const events = await collect(adapter.stream(request, { apiKey, runId: `smoke-${Date.now()}` }));
  return expectReply(events, label);
}

const OR_KEY = process.env.OPENROUTER_API_KEY ?? '';
const HF_KEY = process.env.HF_TOKEN ?? '';

describe.skipIf(!OR_KEY)('live: OpenRouter', () => {
  it('lists models', async () => {
    const models = await openRouterAdapter.listModels({ apiKey: OR_KEY });
    console.log(`\n[openrouter models] ${models.length} text models; smoke model listed: ${models.some((m) => m.id === OPENROUTER_MODEL)}`);
    expect(models.length).toBeGreaterThan(10);
  });

  it('streams a chat reply with reasoning requested', async () => {
    for (const [i, model] of OPENROUTER_MODELS.entries()) {
      const request: StreamRequest = { model, messages: PROMPT, maxOutputTokens: 400, reasoning: { effort: 'low' }, maxRetries: 1 };
      const events = await collect(openRouterAdapter.stream(request, { apiKey: OR_KEY }));
      const { error } = summarize(events);
      const isLast = i === OPENROUTER_MODELS.length - 1;
      if (error?.type === 'error' && error.message.includes('rate limiting') && !isLast) {
        console.log(`\n[openrouter ${model}] rate-limited upstream; trying the next free model`);
        continue;
      }
      const finish = expectReply(events, `openrouter ${model}`);
      expect(finish.provider).toBe('openrouter');
      return;
    }
  });

  it('maps a bad key to the reconnect message', async () => {
    const events = await collect(
      openRouterAdapter.stream(
        { model: OPENROUTER_MODEL, messages: PROMPT, maxRetries: 0 },
        { apiKey: 'sk-or-v1-invalid000000000000000000000000000000' },
      ),
    );
    report('openrouter bad key', events);
    expect(events).toEqual([{ type: 'error', message: expect.stringContaining('Reconnect OpenRouter') }]);
  });
});

describe.skipIf(!HF_KEY)('live: Hugging Face', () => {
  it('lists models', async () => {
    const models = await huggingFaceAdapter.listModels({ apiKey: HF_KEY });
    console.log(`\n[huggingface models] ${models.length} text models; smoke model listed: ${models.some((m) => m.id === HF_MODEL)}`);
    expect(models.length).toBeGreaterThan(10);
  });

  it('streams a chat reply with reasoning (default route)', async () => {
    const finish = await expectChat(
      huggingFaceAdapter,
      { model: HF_MODEL, messages: PROMPT, maxOutputTokens: 400, reasoning: { effort: 'low' } },
      HF_KEY,
      `huggingface ${HF_MODEL}`,
    );
    expect(finish.provider).toBe('huggingface');
  });

  it('streams with the :cheapest routing suffix', async () => {
    const finish = await expectChat(
      huggingFaceAdapter,
      { model: `${HF_MODEL}:cheapest`, messages: PROMPT, maxOutputTokens: 400 },
      HF_KEY,
      `huggingface ${HF_MODEL}:cheapest`,
    );
    expect(finish.model).toBe(`${HF_MODEL}:cheapest`);
  });

  it('maps a bad token to the reconnect message', async () => {
    const events = await collect(
      huggingFaceAdapter.stream(
        { model: HF_MODEL, messages: PROMPT, maxRetries: 0 },
        { apiKey: 'hf_invalidTOKEN0000000000000000000000' },
      ),
    );
    report('huggingface bad token', events);
    expect(events).toEqual([{ type: 'error', message: expect.stringContaining('Reconnect Hugging Face') }]);
  });
});
