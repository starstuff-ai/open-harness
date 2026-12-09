import { describe, expect, it } from 'vitest';
import type { StreamEvent } from '../types';
import { createHuggingFaceAdapter, formatHfModelId, parseHfModelId } from './huggingface';
import { collect, fakeFetch, FAKE_HF_TOKEN, jsonResponse, sseResponse } from './test-helpers';

const adapter = createHuggingFaceAdapter();
const MODEL = 'deepseek-ai/DeepSeek-R1';

// Responses API stream events, as the Hugging Face router sends them.
const created = {
  type: 'response.created',
  response: { id: 'resp_1', object: 'response', created_at: 1796000000, status: 'in_progress', model: MODEL },
};
const reasoningAdded = {
  type: 'response.output_item.added',
  output_index: 0,
  item: { type: 'reasoning', id: 'rs_1' },
  sequence_number: 1,
};
const reasoningDelta = (delta: string, seq: number) => ({
  type: 'response.reasoning_text.delta',
  item_id: 'rs_1',
  output_index: 0,
  content_index: 0,
  delta,
  sequence_number: seq,
});
const reasoningDone = (text: string) => ({
  type: 'response.reasoning_text.done',
  item_id: 'rs_1',
  output_index: 0,
  content_index: 0,
  text,
  sequence_number: 4,
});
const messageAdded = {
  type: 'response.output_item.added',
  output_index: 1,
  item: { type: 'message', id: 'msg_1', role: 'assistant' },
  sequence_number: 5,
};
const textDelta = (delta: string, seq: number) => ({
  type: 'response.output_text.delta',
  item_id: 'msg_1',
  output_index: 1,
  content_index: 0,
  delta,
  sequence_number: seq,
});
const messageDone = {
  type: 'response.output_item.done',
  output_index: 1,
  item: { type: 'message', id: 'msg_1', role: 'assistant' },
  sequence_number: 8,
};
const completed = (reasoningTokens: number) => ({
  type: 'response.completed',
  response: {
    id: 'resp_1',
    model: MODEL,
    object: 'response',
    created_at: 1796000000,
    status: 'completed',
    error: null,
    instructions: null,
    max_output_tokens: null,
    metadata: null,
    tool_choice: 'auto',
    tools: [],
    temperature: 1,
    top_p: 1,
    usage: {
      input_tokens: 8,
      output_tokens: 4 + reasoningTokens,
      output_tokens_details: { reasoning_tokens: reasoningTokens },
      total_tokens: 12 + reasoningTokens,
    },
    output: [],
  },
  sequence_number: 9,
});

function run(events: unknown[], { model = MODEL, reasoning = false, runId }: { model?: string; reasoning?: boolean; runId?: string } = {}) {
  // The Responses API stream has no `[DONE]` sentinel.
  const { fetch, requests } = fakeFetch(() => sseResponse(events, { done: false }));
  const result = collect(
    adapter.stream(
      {
        model,
        messages: [{ role: 'user', content: 'Hi' }],
        reasoning: reasoning ? { effort: 'medium' } : undefined,
      },
      { apiKey: FAKE_HF_TOKEN, fetch, runId },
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

describe('huggingface adapter: stream', () => {
  it('streams text, keeps the routing suffix, and sends the session id', async () => {
    const { result, requests } = run(
      [created, messageAdded, textDelta('Hello', 6), textDelta(' there', 7), messageDone, completed(0)],
      { model: `${MODEL}:cheapest`, runId: 'run-123' },
    );
    const events = await result;

    expect(textOf(events, 'text-delta')).toBe('Hello there');
    expect(finishOf(events)).toMatchObject({
      type: 'finish',
      provider: 'huggingface',
      model: `${MODEL}:cheapest`,
      finishReason: 'stop',
      usage: { inputTokens: 8, outputTokens: 4 },
      reasoning: { status: 'none' },
    });

    const [req] = requests;
    expect(req.url).toBe('https://router.huggingface.co/v1/responses');
    expect(req.headers.authorization).toBe(`Bearer ${FAKE_HF_TOKEN}`);
    expect(req.headers['x-hf-session-id']).toBe('run-123');
    expect(req.body).toMatchObject({ model: `${MODEL}:cheapest`, stream: true });
  });

  it('sends no suffix and no session header by default', async () => {
    const { result, requests } = run([created, messageAdded, textDelta('Hi', 6), messageDone, completed(0)]);
    await result;
    expect(requests[0].body).toMatchObject({ model: MODEL });
    expect(requests[0].headers['x-hf-session-id']).toBeUndefined();
  });

  it('maps visible reasoning to reasoning-delta and sends the reasoning effort', async () => {
    const { result, requests } = run(
      [
        created,
        reasoningAdded,
        reasoningDelta('Thinking ', 2),
        reasoningDelta('hard.', 3),
        reasoningDone('Thinking hard.'),
        messageAdded,
        textDelta('42', 6),
        messageDone,
        completed(9),
      ],
      { reasoning: true },
    );
    const events = await result;

    expect(textOf(events, 'reasoning-delta')).toBe('Thinking hard.');
    expect(textOf(events, 'text-delta')).toBe('42');
    expect(finishOf(events)).toMatchObject({ reasoning: { status: 'visible' }, usage: { reasoningTokens: 9 } });
    expect(requests[0].body).toMatchObject({ reasoning: { effort: 'medium' } });
  });

  it('marks billed-but-hidden reasoning as hidden_by_provider', async () => {
    const { result } = run([created, messageAdded, textDelta('42', 6), messageDone, completed(30)]);
    const events = await result;

    expect(textOf(events, 'reasoning-delta')).toBe('');
    expect(finishOf(events)).toMatchObject({
      reasoning: { status: 'hidden_by_provider' },
      usage: { reasoningTokens: 30 },
    });
  });

  it('gives a reconnect message for a bad token and never leaks it', async () => {
    const { fetch } = fakeFetch(() => jsonResponse({ error: `Invalid credentials ${FAKE_HF_TOKEN}` }, 401));
    const events = await collect(
      adapter.stream(
        { model: MODEL, messages: [{ role: 'user', content: 'Hi' }], maxRetries: 0 },
        { apiKey: FAKE_HF_TOKEN, fetch },
      ),
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'error', message: expect.stringContaining('Reconnect Hugging Face') });
    expect(JSON.stringify(events)).not.toContain(FAKE_HF_TOKEN);
  });

  // The live router answers HTTP 200 and reports auth/billing failures as a
  // `response.failed` event whose message starts with the upstream status.
  const failedEvent = (message: string) => ({
    type: 'response.failed',
    response: {
      created_at: 1796773907,
      error: { code: 'server_error', message },
      id: 'resp_failed',
      model: MODEL,
      object: 'response',
      output: [],
      status: 'failed',
    },
  });

  it.each([
    ['401 "Invalid username or password."', 'Reconnect Hugging Face'],
    [
      '402 "Purchase pre-paid credits to continue using Inference Providers. Alternatively, subscribe to PRO to get monthly included credits."',
      'no inference credits left',
    ],
  ])('maps an in-stream failure (%s) to an actionable message', async (message, expected) => {
    const { fetch } = fakeFetch(() => sseResponse([created, failedEvent(message)], { done: false }));
    const events = await collect(
      adapter.stream(
        { model: MODEL, messages: [{ role: 'user', content: 'Hi' }], maxRetries: 0 },
        { apiKey: FAKE_HF_TOKEN, fetch },
      ),
    );
    expect(events).toEqual([{ type: 'error', message: expect.stringContaining(expected) }]);
  });

  it('redacts secrets from unexpected upstream errors', async () => {
    const { fetch } = fakeFetch(() =>
      jsonResponse({ error: { message: `Provider failed; token=${FAKE_HF_TOKEN}` } }, 500),
    );
    const events = await collect(
      adapter.stream(
        { model: MODEL, messages: [{ role: 'user', content: 'Hi' }], maxRetries: 0 },
        { apiKey: FAKE_HF_TOKEN, fetch },
      ),
    );
    const error = events[0] as Extract<StreamEvent, { type: 'error' }>;

    expect(error.type).toBe('error');
    expect(error.message).toContain('HTTP 500');
    expect(error.message).toContain('[redacted]');
    expect(error.message).not.toContain(FAKE_HF_TOKEN);
    expect(error.message).not.toContain('hf_');
  });
});

describe('huggingface adapter: listModels', () => {
  it('maps providers to routes and uses the cheapest live route as the headline price', async () => {
    const { fetch, requests } = fakeFetch(() =>
      jsonResponse({
        object: 'list',
        data: [
          {
            id: 'Qwen/Qwen4-35B-A3B',
            object: 'model',
            architecture: { output_modalities: ['text'] },
            reasoning: { default_enabled: true },
            providers: [
              {
                provider: 'novita',
                provider_name: 'Novita',
                status: 'live',
                context_length: 262144,
                pricing: { input: 0.1, output: 0.4 },
                throughput: 90,
                first_token_latency_ms: 500,
              },
              { provider: 'groq', provider_name: 'Groq', status: 'live', context_length: 131072, pricing: { input: 0.06, output: 0.36 } },
              { provider: 'offline-co', status: 'staging', context_length: 999999, pricing: { input: 0.01, output: 0.01 } },
            ],
          },
          { id: 'black-forest-labs/FLUX.2', architecture: { output_modalities: ['image'] }, providers: [] },
        ],
      }),
    );

    const models = await adapter.listModels({ apiKey: FAKE_HF_TOKEN, fetch });

    expect(requests[0].url).toBe('https://router.huggingface.co/v1/models');
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({
      provider: 'huggingface',
      id: 'Qwen/Qwen4-35B-A3B',
      contextLength: 262144,
      pricing: { inputPerMTok: 0.06, outputPerMTok: 0.36 },
      supportsReasoning: true,
    });
    expect(models[0].routes?.map((r) => r.provider)).toEqual(['novita', 'groq', 'offline-co']);
    expect(models[0].routes?.[0]).toMatchObject({ label: 'Novita', throughputTokPerSec: 90, firstTokenLatencyMs: 500 });
  });
});

describe('huggingface model ids', () => {
  it.each([
    ['org/model', { modelId: 'org/model', route: { kind: 'default' } }],
    ['org/model:fastest', { modelId: 'org/model', route: { kind: 'fastest' } }],
    ['org/model:cheapest', { modelId: 'org/model', route: { kind: 'cheapest' } }],
    ['org/model:groq', { modelId: 'org/model', route: { kind: 'provider', provider: 'groq' } }],
  ])('parses %s and formats it back', (id, parsed) => {
    expect(parseHfModelId(id)).toEqual(parsed);
    expect(formatHfModelId(parsed.modelId, parsed.route as never)).toBe(id);
  });
});
