import type { TraceChat, TraceRun } from './api';
import { RatingControl } from './Rating';
import { Icon, ModelBadge, PROVIDER_STYLE, badgeForId, formatClock, formatCost, formatMs } from './ui';

const STATUS_LABEL: Record<TraceRun['status'], string> = {
  streaming: 'Running',
  done: 'Done',
  error: 'Error',
  cancelled: 'Cancelled',
};

const sum = (values: (number | undefined)[]) => values.reduce<number>((total, v) => total + (v ?? 0), 0);

/** Waiting → reasoning → answering, scaled to the run's total time. */
function Timeline({ run }: { run: TraceRun }) {
  const total = run.totalMs;
  if (!total) return null;
  const firstToken = Math.min(run.firstReasoningMs ?? Infinity, run.firstTextMs ?? Infinity);
  const waitEnd = Number.isFinite(firstToken) ? firstToken : total;
  const reasoningEnd = run.firstReasoningMs !== undefined ? (run.firstTextMs ?? total) : waitEnd;
  const pct = (ms: number) => `${Math.max(0, Math.min(100, (ms / total) * 100))}%`;
  const steps = [
    { label: 'Sent', ms: 0 },
    run.firstReasoningMs !== undefined && { label: 'First reasoning', ms: run.firstReasoningMs },
    run.firstTextMs !== undefined && { label: 'First token', ms: run.firstTextMs },
    { label: STATUS_LABEL[run.status], ms: total },
  ].filter(Boolean) as { label: string; ms: number }[];

  return (
    <div className="trace-timeline">
      <div className="trace-timeline-bar" aria-hidden="true">
        <span className="trace-seg trace-seg--wait" style={{ width: pct(waitEnd) }} />
        <span className="trace-seg trace-seg--reasoning" style={{ width: pct(reasoningEnd - waitEnd) }} />
        <span className="trace-seg trace-seg--answer" style={{ width: pct(total - reasoningEnd) }} />
      </div>
      <ol className="trace-steps">
        {steps.map((step) => (
          <li key={step.label}>
            <strong>{formatMs(step.ms)}</strong>
            <span>{step.label}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function RunCard({ run, onRated }: { run: TraceRun; onRated?: () => void }) {
  const facts: [string, string | number | undefined][] = [
    ['Temperature', run.temperature],
    ['Reasoning effort', run.reasoningEffort ?? 'Model default'],
    ['Messages sent', run.messages.length],
    ['Finish reason', run.finishReason],
    ['Input tokens', run.inputTokens],
    ['Output tokens', run.outputTokens],
    ['Reasoning tokens', run.reasoningTokens],
    ['Cost', formatCost(run.costUsd)],
    ['Served by', run.servedBy],
  ];

  return (
    <article className={`trace-run trace-run--${run.status}`}>
      <header className="trace-run-head">
        <ModelBadge model={badgeForId(run.provider, run.model)} small />
        <span>
          <strong>{run.model}</strong>
          <small>{PROVIDER_STYLE[run.provider].label} · Pane {run.pane + 1}</small>
        </span>
        <span className={`trace-status trace-status--${run.status}`}>{STATUS_LABEL[run.status]}</span>
      </header>

      <Timeline run={run} />

      <dl className="trace-facts">
        {facts
          .filter(([, value]) => value !== undefined && value !== '')
          .map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>

      {run.error && <p className="message-error trace-error">{run.error}</p>}

      {run.reasoning && (
        <details className="message-reasoning trace-block">
          <summary>
            Reasoning <span>{run.reasoning.length.toLocaleString()} chars</span>
          </summary>
          <p>{run.reasoning}</p>
        </details>
      )}
      {run.reasoningStatus === 'hidden_by_provider' && (
        <p className="trace-note">Reasoning hidden by provider ({run.reasoningTokens} tokens billed)</p>
      )}

      {run.text && <div className="trace-output">{run.text}</div>}
      {run.status === 'done' && <RatingControl runId={run.id} rating={run.rating} onChange={onRated} />}

      <details className="trace-request">
        <summary>Request · {run.messages.length} message{run.messages.length === 1 ? '' : 's'}</summary>
        <ol>
          {run.messages.map((m, i) => (
            <li key={i}>
              <b>{m.role}</b>
              <p>{m.content}</p>
            </li>
          ))}
        </ol>
      </details>
    </article>
  );
}

export function TraceView({
  chat,
  onBack,
  onContinue,
  onExport,
  onDelete,
  onRated,
}: {
  chat: TraceChat;
  onBack: () => void;
  onContinue: () => void;
  onExport: () => void;
  onDelete: () => void;
  /** A run's rating changed. */
  onRated?: () => void;
}) {
  const runs = chat.turns.flatMap((t) => t.runs);
  const totals = [
    `${chat.turnCount} turn${chat.turnCount === 1 ? '' : 's'}`,
    `${runs.length} run${runs.length === 1 ? '' : 's'}`,
    `${sum(runs.map((r) => r.totalTokens)).toLocaleString()} tokens`,
    formatCost(sum(runs.map((r) => r.costUsd))),
    runs.some((r) => r.status === 'error') ? `${runs.filter((r) => r.status === 'error').length} errors` : undefined,
  ].filter(Boolean);

  return (
    <div className="trace-view">
      <header className="trace-header">
        <button className="icon-button" onClick={onBack} title="Back to compare" aria-label="Back to compare">
          <Icon name="back" />
        </button>
        <div>
          <h1>{chat.title}</h1>
          <p>
            Started {new Date(chat.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} ·{' '}
            {totals.join(' · ')}
          </p>
        </div>
        <div className="trace-actions">
          <button className="text-button" onClick={onContinue}><Icon name="chat" size={16} /> Continue chat</button>
          <button className="text-button" onClick={onExport}><Icon name="download" size={16} /> Export JSON</button>
          <button className="text-button trace-delete" onClick={onDelete}><Icon name="trash" size={16} /> Delete</button>
        </div>
      </header>

      <div className="trace-turns">
        {chat.turns.map((turn, index) => (
          <section key={turn.id} className="trace-turn">
            <div className="trace-turn-head">
              <span className="trace-turn-step">Turn {index + 1}</span>
              <time>{formatClock(turn.createdAt)}</time>
            </div>
            <p className="trace-prompt">{turn.prompt}</p>
            <div className={`trace-runs trace-runs--${Math.min(turn.runs.length, 3)}`}>
              {turn.runs.map((run) => (
                <RunCard key={run.id} run={run} onRated={onRated} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
