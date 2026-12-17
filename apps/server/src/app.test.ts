import { describe, expect, it, vi } from 'vitest';
import type { ModelInfo, ProviderAdapter, ProviderId, StreamEvent } from '@openharness/core';
import { createApp } from './app';
import { openTraceStore } from './storage/traces';

const KEY = 'sk-or-v1-servertest000000000000000000';

function fakeAdapter(id: ProviderId, events: StreamEvent[] = []): ProviderAdapter & { calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    id,
    label: id === 'openrouter' ? 'OpenRouter' : 'Hugging Face',
    calls,
    async *stream(request, ctx) {
      calls.push({ request, apiKey: ctx.apiKey });
      yield* events;
    },
    listModels: vi.fn(async (): Promise<ModelInfo[]> => [
      { provider: id, id: 'vendor/model', name: 'Model', supportsReasoning: false },
    ]),
  };
}

function setup(keys: Partial<Record<ProviderId, string>> = { openrouter: KEY }, events?: StreamEvent[]) {
  const providers = {
    openrouter: fakeAdapter('openrouter', events ?? [
      { type: 'reasoning-delta', text: 'hmm' },
      { type: 'text-delta', text: 'Hello' },
      {
        type: 'finish',
        provider: 'openrouter',
        model: 'vendor/model',
        finishReason: 'stop',
        usage: { inputTokens: 1, outputTokens: 2 },
        reasoning: { status: 'visible' },
      },
    ]),
    huggingface: fakeAdapter('huggingface'),
  };
  let clock = 0;
  const traces = openTraceStore(':memory:');
  const app = createApp({ getKey: (p) => keys[p], providers, traces, now: () => clock });
  return { app, providers, traces, advance: (ms: number) => (clock += ms) };
}

const local = { host: 'localhost:8443' };
const chatBody = {
  provider: 'openrouter',
  model: 'vendor/model',
  messages: [{ role: 'user', content: 'Hi' }],
  temperature: 0.7,
};
const postChat = (app: ReturnType<typeof setup>['app'], body: unknown, headers: Record<string, string> = {}) =>
  app.request('/api/chat', {
    method: 'POST',
    headers: { ...local, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

describe('local-only guard', () => {
  it('rejects non-local Host headers (DNS rebinding)', async () => {
    const { app } = setup();
    const res = await app.request('/api/providers', { headers: { host: 'evil.example:8787' } });
    expect(res.status).toBe(403);
  });

  it('rejects cross-site and LAN origins', async () => {
    const { app } = setup();
    for (const origin of ['https://evil.example', 'http://192.168.0.25:8443']) {
      const res = await postChat(app, chatBody, { origin });
      expect(res.status).toBe(403);
    }
  });

  it('accepts the local web app origin', async () => {
    const { app } = setup();
    const res = await postChat(app, chatBody, { origin: 'http://localhost:8443' });
    expect(res.status).toBe(200);
  });
});

describe('GET /api/providers', () => {
  it('says which providers are configured without exposing keys', async () => {
    const { app } = setup();
    const res = await app.request('/api/providers', { headers: local });
    const text = await res.text();
    expect(JSON.parse(text)).toEqual([
      { id: 'openrouter', label: 'OpenRouter', configured: true, source: 'env', signInAvailable: false },
      { id: 'huggingface', label: 'Hugging Face', configured: false, source: null, signInAvailable: false },
    ]);
    expect(text).not.toContain(KEY);
  });
});

describe('GET /api/models', () => {
  it('caches the catalog for an hour', async () => {
    const { app, providers, advance } = setup();
    const get = () => app.request('/api/models?provider=openrouter', { headers: local });
    expect((await get()).status).toBe(200);
    await get();
    expect(providers.openrouter.listModels).toHaveBeenCalledTimes(1);
    advance(60 * 60 * 1000 + 1);
    await get();
    expect(providers.openrouter.listModels).toHaveBeenCalledTimes(2);
  });

  it('explains when a provider has no key', async () => {
    const { app } = setup();
    const res = await app.request('/api/models?provider=huggingface', { headers: local });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: 'Hugging Face is not connected. Sign in with Hugging Face, or add its key to .env.',
    });
  });
});

describe('POST /api/chat', () => {
  it('streams StreamEvents as NDJSON using the server-side key', async () => {
    const { app, providers } = setup();
    const res = await postChat(app, { ...chatBody, reasoningEffort: 'low' });

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/x-ndjson');
    const lines = (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.map((l) => l.type)).toEqual(['reasoning-delta', 'text-delta', 'finish']);
    expect(providers.openrouter.calls[0]).toMatchObject({
      apiKey: KEY,
      request: { model: 'vendor/model', temperature: 0.7, reasoning: { effort: 'low' } },
    });
  });

  it('requires a JSON content type (forces a CORS preflight)', async () => {
    const { app } = setup();
    const res = await postChat(app, chatBody, { 'content-type': 'text/plain' });
    expect(res.status).toBe(415);
  });

  it.each([
    [{ ...chatBody, provider: 'openai' }, 'provider must be one of'],
    [{ ...chatBody, messages: [] }, 'messages must be a non-empty array'],
    [{ ...chatBody, messages: [{ role: 'tool', content: 'x' }] }, 'Message role'],
    [{ ...chatBody, temperature: 5 }, 'temperature'],
    [{ ...chatBody, reasoningEffort: 'extreme' }, 'reasoningEffort'],
  ])('rejects invalid bodies (%#)', async (body, message) => {
    const { app } = setup();
    const res = await postChat(app, body);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain(message);
  });
});

describe('trace recording', () => {
  const trace = { chatId: 'chat-12345678', turnId: 'turn-12345678', pane: 0 };

  it('records a finished run with its request, output and usage', async () => {
    const { app } = setup();
    const res = await postChat(app, { ...chatBody, reasoningEffort: 'low', trace });
    await res.text();

    const list = await (await app.request('/api/chats', { headers: local })).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: trace.chatId, title: 'Hi', turnCount: 1, runCount: 1 });

    const chat = await (await app.request(`/api/chats/${trace.chatId}`, { headers: local })).json();
    expect(chat.turns[0]).toMatchObject({ id: trace.turnId, prompt: 'Hi' });
    expect(chat.turns[0].runs[0]).toMatchObject({
      pane: 0,
      provider: 'openrouter',
      model: 'vendor/model',
      temperature: 0.7,
      reasoningEffort: 'low',
      messages: [{ role: 'user', content: 'Hi' }],
      status: 'done',
      text: 'Hello',
      reasoning: 'hmm',
      reasoningStatus: 'visible',
      finishReason: 'stop',
      inputTokens: 1,
      outputTokens: 2,
    });
  });

  it('records provider errors on the run', async () => {
    const { app } = setup({ openrouter: KEY }, [{ type: 'error', message: 'Add credits on OpenRouter.' }]);
    await (await postChat(app, { ...chatBody, trace })).text();
    const chat = await (await app.request(`/api/chats/${trace.chatId}`, { headers: local })).json();
    expect(chat.turns[0].runs[0]).toMatchObject({ status: 'error', error: 'Add credits on OpenRouter.' });
  });

  it('keeps partial output when the stream ends without a finish', async () => {
    const { app } = setup({ openrouter: KEY }, [{ type: 'text-delta', text: 'Partial' }]);
    await (await postChat(app, { ...chatBody, trace })).text();
    const chat = await (await app.request(`/api/chats/${trace.chatId}`, { headers: local })).json();
    expect(chat.turns[0].runs[0]).toMatchObject({ status: 'cancelled', text: 'Partial' });
  });

  it('does not record requests without a trace reference', async () => {
    const { app, traces } = setup();
    await (await postChat(app, chatBody)).text();
    expect(traces.listChats()).toEqual([]);
  });

  it('never stores the provider key', async () => {
    const { app } = setup();
    await (await postChat(app, { ...chatBody, trace })).text();
    const body = await (await app.request(`/api/chats/${trace.chatId}`, { headers: local })).text();
    expect(body).not.toContain(KEY);
  });

  it.each([
    [{ ...trace, chatId: 'bad id!' }],
    [{ ...trace, pane: 12 }],
    [{ chatId: trace.chatId }],
  ])('rejects malformed trace references (%#)', async (badTrace) => {
    const { app } = setup();
    const res = await postChat(app, { ...chatBody, trace: badTrace });
    expect(res.status).toBe(400);
  });

  it('deletes a chat', async () => {
    const { app } = setup();
    await (await postChat(app, { ...chatBody, trace })).text();
    const del = await app.request(`/api/chats/${trace.chatId}`, { method: 'DELETE', headers: local });
    expect(del.status).toBe(204);
    expect((await app.request(`/api/chats/${trace.chatId}`, { headers: local })).status).toBe(404);
  });
});
