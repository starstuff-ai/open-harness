import { DatabaseSync } from 'node:sqlite';
import type {
  ChatMessage,
  ProviderId,
  ReasoningEffort,
  ReasoningStatus,
  RatingSummary,
  RunRating,
  RunStatus,
  TraceChat,
  TraceChatSummary,
  TraceRun,
  TraceTurn,
} from '@openharness/core';

/** Local trace storage in SQLite (Node's built-in `node:sqlite`). Never stores keys. */

/** 2: runs.rating and runs.rated_at. */
const SCHEMA_VERSION = 2;
const TITLE_LENGTH = 80;

const SCHEMA = `
  create table if not exists chats (
    id text primary key,
    title text not null,
    created_at integer not null,
    updated_at integer not null
  );
  create table if not exists turns (
    id text primary key,
    chat_id text not null references chats(id) on delete cascade,
    prompt text not null,
    created_at integer not null
  );
  create table if not exists runs (
    id text primary key,
    chat_id text not null references chats(id) on delete cascade,
    turn_id text not null references turns(id) on delete cascade,
    pane integer not null,
    provider text not null,
    model text not null,
    temperature real,
    reasoning_effort text,
    messages_json text not null,
    status text not null,
    text text not null default '',
    reasoning text not null default '',
    reasoning_status text,
    finish_reason text,
    input_tokens integer,
    output_tokens integer,
    reasoning_tokens integer,
    total_tokens integer,
    cost_usd real,
    served_by text,
    error text,
    started_at integer not null,
    first_reasoning_ms integer,
    first_text_ms integer,
    total_ms integer,
    rating integer check (rating in (-1, 0, 1)),
    rated_at integer
  );
  create index if not exists turns_chat on turns(chat_id, created_at);
  create index if not exists runs_turn on runs(turn_id, pane);
  create index if not exists runs_chat on runs(chat_id);
`;

export type StartRunInput = {
  id: string;
  chatId: string;
  turnId: string;
  pane: number;
  prompt: string;
  provider: ProviderId;
  model: string;
  temperature?: number;
  reasoningEffort?: ReasoningEffort;
  messages: ChatMessage[];
  startedAt: number;
};

export type FinishRunInput = {
  status: Exclude<RunStatus, 'streaming'>;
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
  firstReasoningMs?: number;
  firstTextMs?: number;
  totalMs?: number;
};

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : undefined);

function titleFrom(prompt: string): string {
  const oneLine = prompt.replace(/\s+/g, ' ').trim();
  return oneLine.length > TITLE_LENGTH ? `${oneLine.slice(0, TITLE_LENGTH - 1)}…` : oneLine || 'Untitled chat';
}

function toRun(row: Row): TraceRun {
  return {
    id: String(row.id),
    chatId: String(row.chat_id),
    turnId: String(row.turn_id),
    pane: num(row.pane) ?? 0,
    provider: String(row.provider) as ProviderId,
    model: String(row.model),
    temperature: num(row.temperature),
    reasoningEffort: str(row.reasoning_effort) as ReasoningEffort | undefined,
    messages: JSON.parse(String(row.messages_json)) as ChatMessage[],
    status: String(row.status) as RunStatus,
    text: String(row.text ?? ''),
    reasoning: String(row.reasoning ?? ''),
    reasoningStatus: str(row.reasoning_status) as ReasoningStatus | undefined,
    finishReason: str(row.finish_reason),
    inputTokens: num(row.input_tokens),
    outputTokens: num(row.output_tokens),
    reasoningTokens: num(row.reasoning_tokens),
    totalTokens: num(row.total_tokens),
    costUsd: num(row.cost_usd),
    servedBy: str(row.served_by),
    error: str(row.error),
    startedAt: num(row.started_at) ?? 0,
    firstReasoningMs: num(row.first_reasoning_ms),
    firstTextMs: num(row.first_text_ms),
    totalMs: num(row.total_ms),
    rating: num(row.rating) as RunRating | undefined,
    ratedAt: num(row.rated_at),
  };
}

/** Adds columns that older databases don't have. `create table if not exists` leaves existing tables alone. */
function migrate(db: DatabaseSync): void {
  const columns = new Set((db.prepare('pragma table_info(runs)').all() as Row[]).map((c) => String(c.name)));
  if (!columns.has('rating')) db.exec('alter table runs add column rating integer check (rating in (-1, 0, 1));');
  if (!columns.has('rated_at')) db.exec('alter table runs add column rated_at integer;');
}

export function openTraceStore(path: string) {
  const db = new DatabaseSync(path);
  db.exec('pragma foreign_keys = on;');
  if (path !== ':memory:') db.exec('pragma journal_mode = wal;');
  db.exec(SCHEMA);
  migrate(db);
  db.exec(`pragma user_version = ${SCHEMA_VERSION};`);

  // Runs still "streaming" belong to a server that stopped mid-run.
  db.prepare(`update runs set status = 'cancelled', error = coalesce(error, ?) where status = 'streaming'`).run(
    'The server stopped before this run finished.',
  );

  const insertChat = db.prepare(
    'insert into chats (id, title, created_at, updated_at) values (?, ?, ?, ?) on conflict(id) do update set updated_at = excluded.updated_at',
  );
  const insertTurn = db.prepare('insert or ignore into turns (id, chat_id, prompt, created_at) values (?, ?, ?, ?)');
  const turnChat = db.prepare('select chat_id from turns where id = ?');
  const insertRun = db.prepare(`
    insert into runs (id, chat_id, turn_id, pane, provider, model, temperature, reasoning_effort, messages_json, status, started_at)
    values (?, ?, ?, ?, ?, ?, ?, ?, ?, 'streaming', ?)`);
  const updateRun = db.prepare(`
    update runs set status = ?, text = ?, reasoning = ?, reasoning_status = ?, finish_reason = ?,
      input_tokens = ?, output_tokens = ?, reasoning_tokens = ?, total_tokens = ?, cost_usd = ?, served_by = ?,
      error = ?, first_reasoning_ms = ?, first_text_ms = ?, total_ms = ?
    where id = ?`);

  const summarySql = `
    select c.id, c.title, c.created_at, c.updated_at,
      (select count(*) from turns t where t.chat_id = c.id) as turn_count,
      (select count(*) from runs r where r.chat_id = c.id) as run_count,
      (select group_concat(m, char(10)) from (select distinct r.provider || '|' || r.model as m from runs r where r.chat_id = c.id)) as models
    from chats c`;
  const toSummary = (row: Row): TraceChatSummary => ({
    id: String(row.id),
    title: String(row.title),
    createdAt: num(row.created_at) ?? 0,
    updatedAt: num(row.updated_at) ?? 0,
    turnCount: num(row.turn_count) ?? 0,
    runCount: num(row.run_count) ?? 0,
    models: str(row.models)?.split('\n').filter(Boolean) ?? [],
  });

  const nullable = <T>(v: T | undefined) => (v === undefined ? null : v);

  return {
    /** Records the start of a run, creating its chat and turn if needed. */
    startRun(input: StartRunInput): void {
      const existing = turnChat.get(input.turnId) as Row | undefined;
      if (existing && existing.chat_id !== input.chatId) throw new Error('That turn belongs to a different chat.');
      db.exec('begin');
      try {
        insertChat.run(input.chatId, titleFrom(input.prompt), input.startedAt, input.startedAt);
        insertTurn.run(input.turnId, input.chatId, input.prompt, input.startedAt);
        insertRun.run(
          input.id,
          input.chatId,
          input.turnId,
          input.pane,
          input.provider,
          input.model,
          nullable(input.temperature),
          nullable(input.reasoningEffort),
          JSON.stringify(input.messages),
          input.startedAt,
        );
        db.exec('commit');
      } catch (error) {
        db.exec('rollback');
        throw error;
      }
    },

    finishRun(id: string, r: FinishRunInput): void {
      updateRun.run(
        r.status,
        r.text,
        r.reasoning,
        nullable(r.reasoningStatus),
        nullable(r.finishReason),
        nullable(r.inputTokens),
        nullable(r.outputTokens),
        nullable(r.reasoningTokens),
        nullable(r.totalTokens),
        nullable(r.costUsd),
        nullable(r.servedBy),
        nullable(r.error),
        nullable(r.firstReasoningMs),
        nullable(r.firstTextMs),
        nullable(r.totalMs),
        id,
      );
    },

    listChats(limit = 50): TraceChatSummary[] {
      return (db.prepare(`${summarySql} order by c.updated_at desc limit ?`).all(limit) as Row[]).map(toSummary);
    },

    getChat(id: string): TraceChat | undefined {
      const row = db.prepare(`${summarySql} where c.id = ?`).get(id) as Row | undefined;
      if (!row) return undefined;
      const runs = (db.prepare('select * from runs where chat_id = ? order by pane').all(id) as Row[]).map(toRun);
      const turns: TraceTurn[] = (
        db.prepare('select * from turns where chat_id = ? order by created_at, rowid').all(id) as Row[]
      ).map((t) => ({
        id: String(t.id),
        chatId: String(t.chat_id),
        prompt: String(t.prompt),
        createdAt: num(t.created_at) ?? 0,
        runs: runs.filter((r) => r.turnId === t.id),
      }));
      return { ...toSummary(row), turns };
    },

    getRun(id: string): TraceRun | undefined {
      const row = db.prepare('select * from runs where id = ?').get(id) as Row | undefined;
      return row ? toRun(row) : undefined;
    },

    /**
     * Sets (or, with null, clears) the rating of a finished run. Returns the updated run,
     * or undefined when there is no such run.
     */
    setRating(id: string, rating: RunRating | null, at: number): TraceRun | undefined {
      db.prepare('update runs set rating = ?, rated_at = ? where id = ?').run(rating, rating === null ? null : at, id);
      const row = db.prepare('select * from runs where id = ?').get(id) as Row | undefined;
      return row ? toRun(row) : undefined;
    },

    /** Rating counts and the mean rating for each model, most-rated first. */
    ratingSummary(): RatingSummary[] {
      const rows = db
        .prepare(
          `select provider, model, count(*) as count,
            sum(rating = -1) as bad, sum(rating = 0) as fine, sum(rating = 1) as good, avg(rating) as average
          from runs where rating is not null
          group by provider, model order by count desc, average desc, model`,
        )
        .all() as Row[];
      return rows.map((r) => ({
        provider: String(r.provider) as ProviderId,
        model: String(r.model),
        count: num(r.count) ?? 0,
        bad: num(r.bad) ?? 0,
        fine: num(r.fine) ?? 0,
        good: num(r.good) ?? 0,
        average: Math.round((num(r.average) ?? 0) * 1000) / 1000,
      }));
    },

    deleteChat(id: string): boolean {
      return Number(db.prepare('delete from chats where id = ?').run(id).changes) > 0;
    },

    close(): void {
      db.close();
    },
  };
}

export type TraceStore = ReturnType<typeof openTraceStore>;
