import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openTraceStore, type StartRunInput } from './traces';

const run = (over: Partial<StartRunInput> = {}): StartRunInput => ({
  id: 'run-1',
  chatId: 'chat-0001',
  turnId: 'turn-0001',
  pane: 0,
  prompt: 'What is 17 + 25?',
  provider: 'openrouter',
  model: 'vendor/model:free',
  temperature: 0.7,
  messages: [{ role: 'user', content: 'What is 17 + 25?' }],
  startedAt: 1000,
  ...over,
});

describe('trace store', () => {
  it('records a chat, its turns and runs, and reads them back', () => {
    const store = openTraceStore(':memory:');
    store.startRun(run());
    store.startRun(run({ id: 'run-2', pane: 1, provider: 'huggingface', model: 'org/model:cheapest' }));
    store.finishRun('run-1', {
      status: 'done',
      text: '42',
      reasoning: 'add them',
      reasoningStatus: 'visible',
      finishReason: 'stop',
      inputTokens: 10,
      outputTokens: 5,
      reasoningTokens: 3,
      totalTokens: 15,
      costUsd: 0,
      servedBy: 'Nvidia',
      firstReasoningMs: 120,
      firstTextMs: 300,
      totalMs: 450,
    });
    store.finishRun('run-2', { status: 'error', text: '', reasoning: '', error: 'No credits.', totalMs: 90 });

    const [summary] = store.listChats();
    expect(summary).toMatchObject({
      id: 'chat-0001',
      title: 'What is 17 + 25?',
      turnCount: 1,
      runCount: 2,
    });
    expect(summary.models.sort()).toEqual(['huggingface|org/model:cheapest', 'openrouter|vendor/model:free']);

    const chat = store.getChat('chat-0001')!;
    expect(chat.turns).toHaveLength(1);
    expect(chat.turns[0].prompt).toBe('What is 17 + 25?');
    expect(chat.turns[0].runs.map((r) => r.pane)).toEqual([0, 1]);
    expect(chat.turns[0].runs[0]).toMatchObject({
      status: 'done',
      text: '42',
      reasoning: 'add them',
      temperature: 0.7,
      messages: [{ role: 'user', content: 'What is 17 + 25?' }],
      firstTextMs: 300,
      totalMs: 450,
      servedBy: 'Nvidia',
    });
    expect(chat.turns[0].runs[1]).toMatchObject({ status: 'error', error: 'No credits.' });
  });

  it('orders chats by most recent activity and keeps the first prompt as the title', () => {
    const store = openTraceStore(':memory:');
    store.startRun(run({ chatId: 'chat-aaaa', turnId: 'turn-a1', prompt: 'First chat' }));
    store.startRun(run({ id: 'run-b', chatId: 'chat-bbbb', turnId: 'turn-b1', prompt: 'Second chat', startedAt: 2000 }));
    store.startRun(run({ id: 'run-a2', chatId: 'chat-aaaa', turnId: 'turn-a2', prompt: 'Follow-up', startedAt: 3000 }));

    const chats = store.listChats();
    expect(chats.map((c) => c.id)).toEqual(['chat-aaaa', 'chat-bbbb']);
    expect(chats[0]).toMatchObject({ title: 'First chat', turnCount: 2, updatedAt: 3000 });
  });

  it('refuses a turn id that belongs to another chat', () => {
    const store = openTraceStore(':memory:');
    store.startRun(run());
    expect(() => store.startRun(run({ id: 'run-x', chatId: 'chat-other' }))).toThrow('different chat');
  });

  it('deletes a chat with its turns and runs', () => {
    const store = openTraceStore(':memory:');
    store.startRun(run());
    expect(store.deleteChat('chat-0001')).toBe(true);
    expect(store.getChat('chat-0001')).toBeUndefined();
    expect(store.listChats()).toEqual([]);
    expect(store.deleteChat('chat-0001')).toBe(false);
  });

  it('marks runs left streaming by a stopped server as cancelled on reopen', () => {
    const dir = mkdtempSync(join(tmpdir(), 'openharness-traces-'));
    try {
      const path = join(dir, 'test.db');
      const first = openTraceStore(path);
      first.startRun(run());
      first.close();

      const second = openTraceStore(path);
      expect(second.getChat('chat-0001')!.turns[0].runs[0]).toMatchObject({
        status: 'cancelled',
        error: 'The server stopped before this run finished.',
      });
      second.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
