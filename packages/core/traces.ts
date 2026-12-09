import type { ChatMessage, ProviderId, ReasoningEffort, ReasoningStatus } from './types';

/**
 * Traces: the saved history of comparison chats.
 * A chat has turns (one prompt sent to every pane); each turn has runs (one model's reply).
 */

export type RunStatus = 'streaming' | 'done' | 'error' | 'cancelled';

export type TraceRun = {
  id: string;
  chatId: string;
  turnId: string;
  /** Which comparison column the run belongs to (0-based). */
  pane: number;
  provider: ProviderId;
  /** Exact model id sent, including any routing suffix. */
  model: string;
  temperature?: number;
  reasoningEffort?: ReasoningEffort;
  /** The exact messages sent: the pane's history plus the new prompt. */
  messages: ChatMessage[];
  status: RunStatus;
  text: string;
  reasoning: string;
  reasoningStatus?: ReasoningStatus;
  finishReason?: string;
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
  costUsd?: number;
  servedBy?: string;
  error?: string;
  /** Epoch ms when the server sent the request. */
  startedAt: number;
  /** Milliseconds from start to the first reasoning token. */
  firstReasoningMs?: number;
  /** Milliseconds from start to the first answer token. */
  firstTextMs?: number;
  /** Milliseconds from start to the end of the run. */
  totalMs?: number;
};

export type TraceTurn = {
  id: string;
  chatId: string;
  prompt: string;
  createdAt: number;
  runs: TraceRun[];
};

export type TraceChatSummary = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  turnCount: number;
  runCount: number;
  /** Distinct `provider|model` values used in the chat. */
  models: string[];
};

export type TraceChat = TraceChatSummary & { turns: TraceTurn[] };

/** Links a /api/chat request to the trace it belongs to. */
export type TraceRef = { chatId: string; turnId: string; pane: number };

/** Envelope for exported traces, so files stay readable as the format evolves. */
export type TraceExport = {
  format: 'openharness.trace';
  version: 1;
  exportedAt: string;
  chat: TraceChat;
};
