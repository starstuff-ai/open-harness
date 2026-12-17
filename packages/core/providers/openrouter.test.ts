import { describe, expect, it } from 'vitest';
import type { StreamEvent } from '../types';
import { createOpenRouterAdapter } from './openrouter';
import { collect, fakeFetch, FAKE_OPENROUTER_KEY, jsonResponse, sseResponse } from './test-helpers';

const adapter = createOpenRouterAdapter({ appName: 'OpenHarness Test' });
const MODEL = 'deepseek/deepseek-r1';

const chunk = (delta: Record<string, unknown>, finish_reason: string | null = null) => ({
  id: 'gen-1',
  model: MODEL,
  provider: 'DeepInfra',
  choices: [{ index: 0, delta, finish_reason }],
});
const usageChunk = (reasoningTokens: number) => ({
  id: 'gen-1',
  choices: [],
  usage: {
    prompt_tokens: 10,
    completion_tokens: 5 + reasoningTokens,
    total_tokens: 15 + reasoningTokens,
    cost: 0.00012,
    completion_tokens_details: { reasoning_tokens: reasoningTokens },
  },
});

function run(events: unknown[], reasoning = false) {
  const { fetch, requests } = fakeFetch(() => sseResponse(events));
  const result = collect(
    adapter.stream(
      {
        model: MODEL,
        messages: [
          { role: 'system', content: 'Be brief.' },
          { role: 'user', content: 'Hi' },
        ],
        reasoning: reasoning ? { effort: 'high' } : undefined,
      },
      { apiKey: FAKE_OPENROUTER_KEY, fetch },
    ),
  );
  return { result, requests };
}

const finishOf = (events: StreamEvent[]) => events.find((e) => e.type === 'finish');
const textOf = (events: StreamEvent[], type: 'text-delta' | 'reasoning-delta') =>
  events
    .filter((e): e is Extract<StreamEvent, { type: typeof type }> => e.type === type)
    .map((e) => e.text)
    .join('');

describe('openrouter adapter: stream', () => {
  it('streams text and reports usage, cost and the serving provider', async () => {
    const { result, requests } = run([
      chunk({ role: 'assistant', content: 'Hello' }),
      chunk({ content: ' world' }, 'stop'),
      usageChunk(0),
    ]);
    const events = await result;

    expect(textOf(events, 'text-delta')).toBe('Hello world');
    expect(finishOf(events)).toMatchObject({
      type: 'finish',
      provider: 'openrouter',
      model: MODEL,
      finishReason: 'stop',
      usage: { inputTokens: 10, outputTokens: 5 },
      reasoning: { status: 'none' },
      costUsd: 0.00012,
      servedBy: 'DeepInfra',
    });

    const [req] = requests;
    expect(req.url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(req.headers.authorization).toBe(`Bearer ${FAKE_OPENROUTER_KEY}`);
    expect(req.headers['x-openrouter-title']).toBe('OpenHarness Test');
    expect(req.body).toMatchObject({ model: MODEL, stream: true });
  });

  it('maps visible reasoning to reasoning-delta and sends the reasoning option', async () => {
    const { result, requests } = run(
      [
        chunk({ role: 'assistant', reasoning: 'Let me think. ' }),
        chunk({ reasoning: 'Two plus two.' }),
        chunk({ content: '4' }, 'stop'),
        usageChunk(7),
      ],
      true,
    );
    const events = await result;

    expect(textOf(events, 'reasoning-delta')).toBe('Let me think. Two plus two.');
    expect(textOf(events, 'text-delta')).toBe('4');
    expect(finishOf(events)).toMatchObject({ reasoning: { status: 'visible' }, usage: { reasoningTokens: 7 } });
    expect(requests[0].body).toMatchObject({ reasoning: { effort: 'high' } });
  });

  it('maps reasoning_details text to reasoning-delta', async () => {
    const { result } = run([
      chunk({ role: 'assistant', reasoning_details: [{ type: 'reasoning.text', text: 'Step one.' }] }),
      chunk({ content: 'Done' }, 'stop'),
      usageChunk(3),
    ]);
    const events = await result;
    expect(textOf(events, 'reasoning-delta')).toBe('Step one.');
    expect(finishOf(events)).toMatchObject({ reasoning: { status: 'visible' } });
  });

  it('marks billed-but-hidden reasoning as hidden_by_provider', async () => {
    const { result } = run([chunk({ role: 'assistant', content: 'Answer' }, 'stop'), usageChunk(42)]);
    const events = await result;

    expect(textOf(events, 'reasoning-delta')).toBe('');
    expect(finishOf(events)).toMatchObject({
      reasoning: { status: 'hidden_by_provider' },
      usage: { reasoningTokens: 42 },
    });
  });

  it('gives an actionable message for an invalid key and never leaks it', async () => {
    const { fetch } = fakeFetch(() =>
      jsonResponse({ error: { message: `Invalid key ${FAKE_OPENROUTER_KEY}`, code: 401 } }, 401),
    );
    const events = await collect(
      adapter.stream(
        { model: MODEL, messages: [{ role: 'user', content: 'Hi' }], maxRetries: 0 },
        { apiKey: FAKE_OPENROUTER_KEY, fetch },
      ),
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      type: 'error',
      message: 'OpenRouter rejected the key. Reconnect OpenRouter or paste a new key.',
    });
  });

  it('tells the user to add credits on 402', async () => {
    const { fetch } = fakeFetch(() => jsonResponse({ error: { message: 'Insufficient credits', code: 402 } }, 402));
    const events = await collect(
      adapter.stream(
        { model: MODEL, messages: [{ role: 'user', content: 'Hi' }], maxRetries: 0 },
        { apiKey: FAKE_OPENROUTER_KEY, fetch },
      ),
    );
    expect(events[0]).toMatchObject({ type: 'error', message: expect.stringContaining('Add credits on OpenRouter') });
  });

  it('redacts secrets from unexpected upstream errors', async () => {
    const { fetch } = fakeFetch(() =>
      jsonResponse({ error: { message: `Upstream exploded for Bearer ${FAKE_OPENROUTER_KEY}` } }, 500),
    );
    const events = await collect(
      adapter.stream(
        { model: MODEL, messages: [{ role: 'user', content: 'Hi' }], maxRetries: 0 },
        { apiKey: FAKE_OPENROUTER_KEY, fetch },
      ),
    );
    const error = events[0] as Extract<StreamEvent, { type: 'error' }>;

    expect(error.type).toBe('error');
    expect(error.message).toContain('HTTP 500');
    expect(error.message).toContain('[redacted]');
    expect(error.message).not.toContain(FAKE_OPENROUTER_KEY);
    expect(error.message).not.toContain('sk-or-');
  });
});

describe('openrouter adapter: listModels', () => {
  it('maps the catalog to per-1M prices and skips models the chat cannot use', async () => {
    const { fetch, requests } = fakeFetch(() =>
      jsonResponse({
        data: [
          {
            id: 'deepseek/deepseek-r1',
            name: 'DeepSeek: R1',
            context_length: 163840,
            pricing: { prompt: '0.0000004', completion: '0.000002' },
            supported_parameters: ['reasoning', 'temperature'],
            architecture: { output_modalities: ['text'] },
          },
          {
            id: 'openrouter/auto',
            name: 'Auto Router',
            context_length: 2000000,
            pricing: { prompt: '-1', completion: '-1' },
            supported_parameters: ['temperature'],
            architecture: { output_modalities: ['text'] },
          },
          {
            id: 'some/image-model',
            name: 'Image only',
            pricing: { prompt: '0', completion: '0' },
            architecture: { output_modalities: ['image'] },
          },
          {
            // Zero-priced like a free model, but it refuses requests that don't ask for audio.
            id: 'google/lyria-4',
            name: 'Google: Lyria 4',
            pricing: { prompt: '0', completion: '0' },
            architecture: { output_modalities: ['text', 'audio'] },
          },
          {
            id: 'some/video-model',
            pricing: { prompt: '0.000001', completion: '0.000001' },
            architecture: { output_modalities: ['text', 'video'] },
          },
          {
            id: 'some/image-and-text-model',
            pricing: { prompt: '0.000001', completion: '0.000001' },
            architecture: { output_modalities: ['image', 'text'] },
          },
        ],
      }),
    );

    const models = await adapter.listModels({ apiKey: FAKE_OPENROUTER_KEY, fetch });

    expect(requests[0].url).toBe('https://openrouter.ai/api/v1/models');
    expect(models.map((m) => m.id)).toEqual(['deepseek/deepseek-r1', 'openrouter/auto', 'some/image-and-text-model']);
    expect(models[2].outputModalities).toEqual(['image', 'text']);
    expect(models[0].supportedParameters).toEqual(['reasoning', 'temperature']);
    expect(models[0]).toMatchObject({
      provider: 'openrouter',
      name: 'DeepSeek: R1',
      contextLength: 163840,
      supportsReasoning: true,
    });
    expect(models[0].pricing?.inputPerMTok).toBeCloseTo(0.4);
    expect(models[0].pricing?.outputPerMTok).toBeCloseTo(2);
    expect(models[1].pricing).toEqual({ inputPerMTok: undefined, outputPerMTok: undefined });
  });

  it('throws a safe error when the catalog request fails', async () => {
    const { fetch } = fakeFetch(() => jsonResponse({ error: { message: `bad ${FAKE_OPENROUTER_KEY}` } }, 401));
    await expect(adapter.listModels({ apiKey: FAKE_OPENROUTER_KEY, fetch })).rejects.toThrow(
      'OpenRouter rejected the key',
    );
  });
});
