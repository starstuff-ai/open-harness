/** Human Rating: the Bad / Fine / Good rating a person gave the response in the UI. */
import type { Metric } from './types';

const LABELS = { '-1': 'Bad', '0': 'Fine', '1': 'Good' } as const;

export const humanRating: Metric = {
  id: 'human_rating',
  label: 'Human Rating',
  group: 'Human Rating',
  description: 'Your rating of the response: Bad (-1), Fine (0) or Good (1). Rate a response under its reply in the comparison view.',
  kind: 'human',
  requires: ['rating'],
  unit: 'score',
  higherIsBetter: true,
  compute({ rating }) {
    if (rating === undefined) return { skipped: 'Not rated yet.' };
    return { value: rating, details: { label: LABELS[String(rating) as keyof typeof LABELS] } };
  },
};
