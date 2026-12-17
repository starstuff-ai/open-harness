/** Text helpers shared by the deterministic metrics. */

/**
 * SQuAD-style normalization: lowercase, drop punctuation and symbols, drop the
 * articles a/an/the, and collapse whitespace.
 */
export function normalizeAnswer(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]/gu, '')
    .replace(/\b(a|an|the)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Lowercased word tokens: runs of letters, marks and digits. Punctuation is dropped. */
export function tokenize(text: string): string[] {
  return text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

/** Counts each n-gram, keyed by its tokens joined with a space. */
export function ngramCounts(tokens: string[], n: number): Map<string, number> {
  const counts = new Map<string, number>();
  for (let i = 0; i + n <= tokens.length; i++) {
    const key = tokens.slice(i, i + n).join(' ');
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** Number of n-grams the two bags share, each counted at most as often as in both. */
export function overlap(a: Map<string, number>, b: Map<string, number>): number {
  let shared = 0;
  for (const [key, count] of a) shared += Math.min(count, b.get(key) ?? 0);
  return shared;
}

/** Precision, recall and F1, with 0 when a denominator is 0. */
export function prf(matches: number, predicted: number, actual: number) {
  const precision = predicted ? matches / predicted : 0;
  const recall = actual ? matches / actual : 0;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return { precision, recall, f1 };
}

/** Length of the longest common subsequence of two token lists. */
export function lcsLength(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  let prev = new Array<number>(short.length + 1).fill(0);
  let curr = new Array<number>(short.length + 1).fill(0);
  for (const token of long) {
    for (let j = 1; j <= short.length; j++) {
      curr[j] = token === short[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], curr[j - 1]);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[short.length];
}

/** Rounds to a fixed number of decimals so results stay readable. */
export const round = (value: number, digits = 4) => Math.round(value * 10 ** digits) / 10 ** digits;
