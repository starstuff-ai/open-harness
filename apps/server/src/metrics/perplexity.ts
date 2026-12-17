import { round } from './text';
import type { Metric } from './types';

export const perplexity: Metric = {
  id: 'perplexity',
  label: 'Perplexity',
  group: 'Perplexity',
  description:
    "How surprised the model was by its own answer: exp of the mean negative log-probability of the generated tokens. Lower means more confident. Needs the provider's token logprobs.",
  kind: 'deterministic',
  requires: ['logprobs'],
  unit: 'perplexity',
  higherIsBetter: false,
  compute({ logprobs = [] }) {
    if (logprobs.some((lp) => !Number.isFinite(lp) || lp > 0)) {
      return { skipped: 'Logprobs must be finite natural-log probabilities (0 or below).' };
    }
    const mean = logprobs.reduce((s, lp) => s + lp, 0) / logprobs.length;
    return {
      value: round(Math.exp(-mean)),
      details: { tokenCount: logprobs.length, meanLogprob: round(mean) },
    };
  },
};
