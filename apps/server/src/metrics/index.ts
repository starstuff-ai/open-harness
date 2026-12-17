/**
 * Evaluation metrics for trace runs.
 *
 * - `METRICS` / `metricDefinitions()`: every metric, for the UI to list and select.
 * - `caseFromRun`: builds an `EvalCase` from a saved run plus user-supplied inputs.
 * - `evaluate`: runs the selected metrics on one case. Metrics whose inputs are
 *   missing come back `skipped` with the reason, never as a made-up score.
 */
import type { TraceRun } from '@openharness/core';
import { answerRelevancy, contextPrecision, contextRecall, faithfulness } from './grounding';
import { bleuMetric, exactMatch, rougeMetric } from './lexical';
import { latency, throughput } from './performance';
import { perplexity } from './perplexity';
import { humanRating } from './rating';
import { bias, toxicity } from './safety';
import { argumentCorrectness, toolCorrectness } from './tools';
import type { EvalCase, Metric, MetricContext, MetricDefinition, MetricId, MetricResult, Requirement } from './types';

export * from './types';
export { createProviderJudge } from './judge';

/** All metrics, in display order. */
export const METRICS: readonly Metric[] = [
  faithfulness,
  answerRelevancy,
  contextPrecision,
  contextRecall,
  exactMatch,
  bleuMetric,
  rougeMetric,
  perplexity,
  toolCorrectness,
  argumentCorrectness,
  toxicity,
  bias,
  latency,
  throughput,
  humanRating,
];

const BY_ID = new Map<MetricId, Metric>(METRICS.map((m) => [m.id, m]));

export function isMetricId(value: unknown): value is MetricId {
  return typeof value === 'string' && BY_ID.has(value as MetricId);
}

/** The metric list without the compute functions, safe to send to the browser. */
export function metricDefinitions(): MetricDefinition[] {
  return METRICS.map(({ compute: _compute, ...definition }) => definition);
}

/** Inputs a selection of metrics needs, e.g. to show the right form fields. */
export function requirementsFor(ids: MetricId[]): Requirement[] {
  return [...new Set(ids.flatMap((id) => BY_ID.get(id)?.requires ?? []))];
}

/** Inputs that don't come from the trace. */
export type CaseExtras = Pick<EvalCase, 'reference' | 'contexts' | 'toolCalls' | 'expectedToolCalls' | 'logprobs'>;

/** Builds an EvalCase from a trace run. The question is the last user message the model saw. */
export function caseFromRun(run: TraceRun, extras: CaseExtras = {}): EvalCase {
  const question = [...run.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const firstTokenMs = Math.min(run.firstReasoningMs ?? Infinity, run.firstTextMs ?? Infinity);
  return {
    question,
    answer: run.text,
    rating: run.rating,
    ...extras,
    timing: {
      firstTokenMs: Number.isFinite(firstTokenMs) ? firstTokenMs : undefined,
      totalMs: run.totalMs,
      outputTokens: run.outputTokens,
    },
  };
}

const MISSING: Record<Requirement, string> = {
  answer: 'The answer is empty.',
  reference: 'Needs a reference answer.',
  contexts: 'Needs the retrieved context passages.',
  toolCalls: "The run's tool calls weren't recorded.",
  expectedToolCalls: 'Needs the expected tool calls.',
  logprobs: "Needs token logprobs, which this run didn't record.",
  timing: 'The run has no recorded timings.',
  rating: 'Not rated yet. Rate the response Bad, Fine or Good first.',
  judge: 'Needs a judge model.',
};

function missingRequirement(input: EvalCase, ctx: MetricContext, requires: Requirement[]): Requirement | undefined {
  return requires.find((r) => {
    switch (r) {
      case 'answer':
        return !input.answer.trim();
      case 'reference':
        return !input.reference?.trim();
      case 'contexts':
        return !input.contexts?.some((c) => c.trim());
      case 'toolCalls':
        return !input.toolCalls;
      case 'expectedToolCalls':
        return !input.expectedToolCalls?.length;
      case 'logprobs':
        return !input.logprobs?.length;
      case 'timing':
        return !input.timing;
      case 'rating':
        return input.rating === undefined;
      case 'judge':
        return !ctx.judge;
    }
  });
}

/**
 * Runs the selected metrics on one case, one after another (judge calls are slow
 * and free models rate-limit). A failing metric doesn't stop the others.
 */
export async function evaluate(input: EvalCase, ids: MetricId[], ctx: MetricContext = {}): Promise<MetricResult[]> {
  const cleaned: EvalCase = { ...input, contexts: input.contexts?.filter((c) => c.trim()) };
  const results: MetricResult[] = [];
  for (const id of [...new Set(ids)]) {
    const metric = BY_ID.get(id);
    if (!metric) continue;
    const base = { metric: id, unit: metric.unit, higherIsBetter: metric.higherIsBetter };
    const missing = missingRequirement(cleaned, ctx, metric.requires);
    if (missing) {
      results.push({ ...base, status: 'skipped', reason: MISSING[missing] });
      continue;
    }
    if (ctx.signal?.aborted) {
      results.push({ ...base, status: 'skipped', reason: 'Cancelled.' });
      continue;
    }
    try {
      const outcome = await metric.compute(cleaned, ctx);
      results.push('skipped' in outcome ? { ...base, status: 'skipped', reason: outcome.skipped } : { ...base, status: 'ok', ...outcome });
    } catch (error) {
      results.push({ ...base, status: 'error', reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return results;
}
