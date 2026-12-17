/** Reference-based lexical metrics: Exact Match, BLEU and ROUGE. */
import { lcsLength, ngramCounts, normalizeAnswer, overlap, prf, round, tokenize } from './text';
import type { Metric } from './types';

export const exactMatch: Metric = {
  id: 'exact_match',
  label: 'Exact Match',
  group: 'Exact Match',
  description:
    'Whether the answer equals the reference after normalization (case, punctuation, articles and whitespace ignored). Also reports token F1 and whether the answer contains the reference.',
  kind: 'deterministic',
  requires: ['reference'],
  unit: 'score',
  higherIsBetter: true,
  compute({ answer, reference = '' }) {
    const a = normalizeAnswer(answer);
    const r = normalizeAnswer(reference);
    const aTokens = a ? a.split(' ') : [];
    const rTokens = r ? r.split(' ') : [];
    const { f1 } = prf(overlap(ngramCounts(aTokens, 1), ngramCounts(rTokens, 1)), aTokens.length, rTokens.length);
    return {
      value: a === r ? 1 : 0,
      details: {
        tokenF1: round(f1),
        containsReference: r.length > 0 && ` ${a} `.includes(` ${r} `),
      },
    };
  },
};

const BLEU_MAX_ORDER = 4;

/**
 * Sentence BLEU against one reference: the geometric mean of clipped 1–4-gram precisions,
 * times the brevity penalty. Orders above 1 use add-one smoothing (Lin & Och, 2004) so a
 * single missing 4-gram doesn't zero the score.
 */
export function bleu(candidate: string[], reference: string[]) {
  const precisions: number[] = [];
  for (let n = 1; n <= BLEU_MAX_ORDER; n++) {
    const cand = ngramCounts(candidate, n);
    const total = Math.max(candidate.length - n + 1, 0);
    const matches = overlap(cand, ngramCounts(reference, n));
    precisions.push(n === 1 ? (total ? matches / total : 0) : (matches + 1) / (total + 1));
  }
  const c = candidate.length;
  const r = reference.length;
  const brevityPenalty = c === 0 ? 0 : c > r ? 1 : Math.exp(1 - r / c);
  const score =
    precisions[0] === 0 ? 0 : brevityPenalty * Math.exp(precisions.reduce((s, p) => s + Math.log(p), 0) / precisions.length);
  return { score, precisions, brevityPenalty };
}

export const bleuMetric: Metric = {
  id: 'bleu',
  label: 'BLEU',
  group: 'BLEU & ROUGE',
  description:
    'N-gram precision against the reference (1–4-grams, smoothed, with a brevity penalty). Rewards answers that reuse the reference wording. From 0 to 1.',
  kind: 'deterministic',
  requires: ['answer', 'reference'],
  unit: 'score',
  higherIsBetter: true,
  compute({ answer, reference = '' }) {
    const candidate = tokenize(answer);
    const ref = tokenize(reference);
    const { score, precisions, brevityPenalty } = bleu(candidate, ref);
    return {
      value: round(score),
      details: {
        precisions: precisions.map((p) => round(p)),
        brevityPenalty: round(brevityPenalty),
        candidateLength: candidate.length,
        referenceLength: ref.length,
      },
    };
  },
};

/** ROUGE-1, ROUGE-2 and ROUGE-L (longest common subsequence) precision, recall and F1. */
export function rouge(candidate: string[], reference: string[]) {
  const nScore = (n: number) =>
    prf(
      overlap(ngramCounts(candidate, n), ngramCounts(reference, n)),
      Math.max(candidate.length - n + 1, 0),
      Math.max(reference.length - n + 1, 0),
    );
  return {
    rouge1: nScore(1),
    rouge2: nScore(2),
    rougeL: prf(lcsLength(candidate, reference), candidate.length, reference.length),
  };
}

export const rougeMetric: Metric = {
  id: 'rouge',
  label: 'ROUGE',
  group: 'BLEU & ROUGE',
  description:
    'Overlap with the reference, weighted toward recall of its content. The score is ROUGE-L F1 (longest common subsequence); ROUGE-1 and ROUGE-2 are in the details.',
  kind: 'deterministic',
  requires: ['answer', 'reference'],
  unit: 'score',
  higherIsBetter: true,
  compute({ answer, reference = '' }) {
    const scores = rouge(tokenize(answer), tokenize(reference));
    const rounded = (s: { precision: number; recall: number; f1: number }) => ({
      precision: round(s.precision),
      recall: round(s.recall),
      f1: round(s.f1),
    });
    return {
      value: round(scores.rougeL.f1),
      details: {
        rouge1: rounded(scores.rouge1),
        rouge2: rounded(scores.rouge2),
        rougeL: rounded(scores.rougeL),
      },
    };
  },
};
