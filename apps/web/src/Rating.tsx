import { useEffect, useState } from 'react';
import { rateRun, type ProviderId, type RatingSummary, type RunRating } from './api';
import { ModelBadge, badgeForId } from './ui';

/** Types only come from @openharness/core; importing its values would bundle the provider SDKs. */
const RATINGS: { value: RunRating; label: string }[] = [
  { value: -1, label: 'Bad' },
  { value: 0, label: 'Fine' },
  { value: 1, label: 'Good' },
];

/**
 * Bad (-1) / Fine (0) / Good (1) buttons for one finished response. Saves right away;
 * clicking the selected rating again clears it. Without a run id (trace storage off) it is disabled.
 */
export function RatingControl({
  runId,
  rating,
  onChange,
}: {
  runId?: string;
  rating?: RunRating;
  onChange?: (rating: RunRating | undefined) => void;
}) {
  const [value, setValue] = useState(rating);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setValue(rating), [rating]);

  async function choose(next: RunRating) {
    if (!runId || saving) return;
    const previous = value;
    const target = previous === next ? undefined : next;
    setValue(target);
    setSaving(true);
    setError(null);
    try {
      await rateRun(runId, target ?? null);
      onChange?.(target);
    } catch (e) {
      setValue(previous);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rating" role="group" aria-label="Rate this response">
      <span className="rating-label">Rate</span>
      {RATINGS.map((r) => (
        <button
          key={r.value}
          type="button"
          className={`rating-option rating-option--${r.label.toLowerCase()} ${value === r.value ? 'rating-option--on' : ''}`}
          aria-pressed={value === r.value}
          disabled={!runId}
          title={
            !runId
              ? 'Only saved responses can be rated.'
              : value === r.value
                ? `Rated ${r.label} (${r.value}). Click to clear.`
                : `${r.label} (${r.value})`
          }
          onClick={() => void choose(r.value)}
        >
          {r.label}
        </button>
      ))}
      {error && <span className="rating-error" role="alert">{error}</span>}
    </div>
  );
}

const formatAverage = (n: number) => (n > 0 ? `+${n.toFixed(2)}` : n.toFixed(2));
const tone = (n: number) => (n > 0.2 ? 'good' : n < -0.2 ? 'bad' : 'fine');

/**
 * Each rated model's average (-1 to 1), its Good / Fine / Bad counts and a bar of the split.
 * `nameFor` turns a provider and model id into a display name.
 */
export function RatingSummaryList({
  summaries,
  error,
  nameFor,
  limit = 6,
}: {
  summaries: RatingSummary[];
  error?: string | null;
  nameFor: (provider: ProviderId, model: string) => string;
  limit?: number;
}) {
  if (error) return <p className="sidebar-empty">Ratings unavailable: {error}</p>;
  if (summaries.length === 0) {
    return <p className="sidebar-empty">Rate responses Bad, Fine or Good to see each model’s score here.</p>;
  }
  const shown = summaries.slice(0, limit);
  return (
    <div className="rating-summary">
      {shown.map((s) => {
        const name = nameFor(s.provider, s.model);
        const counts = `${s.good} Good · ${s.fine} Fine · ${s.bad} Bad`;
        return (
          <div
            key={`${s.provider}|${s.model}`}
            className="rating-summary-item"
            title={`${s.model}\nAverage ${formatAverage(s.average)} from ${s.count} rating${s.count === 1 ? '' : 's'}: ${counts}`}
          >
            <ModelBadge model={badgeForId(s.provider, s.model)} small />
            <span className="rating-summary-text">
              <strong>{name}</strong>
              <small>{counts}</small>
              <span className="rating-bar" aria-hidden="true">
                <i className="rating-bar--good" style={{ flexGrow: s.good }} />
                <i className="rating-bar--fine" style={{ flexGrow: s.fine }} />
                <i className="rating-bar--bad" style={{ flexGrow: s.bad }} />
              </span>
            </span>
            <span className={`rating-average rating-average--${tone(s.average)}`}>{formatAverage(s.average)}</span>
          </div>
        );
      })}
      {summaries.length > shown.length && (
        <p className="sidebar-empty">+{summaries.length - shown.length} more rated model{summaries.length - shown.length === 1 ? '' : 's'}</p>
      )}
    </div>
  );
}
