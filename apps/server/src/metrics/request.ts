/** Validation for `POST /api/metrics/evaluate`. */
import type { ProviderId } from '@openharness/core';
import { isMetricId } from './index';
import type { MetricId, ToolCall } from './types';

export type EvaluateBody = {
  runIds: string[];
  metrics: MetricId[];
  reference?: string;
  contexts?: string[];
  expectedToolCalls?: ToolCall[];
  judge?: { provider: ProviderId; model: string };
};

const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_RUNS = 10;
const MAX_TEXT = 50_000;
const MAX_CONTEXTS = 20;
const MAX_TOOL_CALLS = 50;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);

function parseToolCalls(value: unknown): ToolCall[] | string {
  if (!Array.isArray(value) || value.length > MAX_TOOL_CALLS) return `expectedToolCalls must be an array of at most ${MAX_TOOL_CALLS} calls.`;
  const calls: ToolCall[] = [];
  for (const c of value) {
    if (!isPlainObject(c) || typeof c.name !== 'string' || !c.name.trim() || c.name.length > 200) {
      return 'Each expected tool call needs a name.';
    }
    if (c.arguments !== undefined && !isPlainObject(c.arguments)) return 'Tool call arguments must be an object.';
    calls.push({ name: c.name.trim(), arguments: c.arguments as Record<string, unknown> | undefined });
  }
  return calls;
}

/** Returns an error string, or the validated body. */
export function parseEvaluateBody(body: unknown, providerIds: readonly ProviderId[]): EvaluateBody | string {
  if (!isPlainObject(body)) return 'Expected a JSON object.';
  const { runIds, metrics, reference, contexts, expectedToolCalls, judge } = body;

  if (!Array.isArray(runIds) || !runIds.length || runIds.length > MAX_RUNS || !runIds.every((id) => typeof id === 'string' && ID_PATTERN.test(id))) {
    return `runIds must be an array of 1 to ${MAX_RUNS} run ids.`;
  }
  if (!Array.isArray(metrics) || !metrics.length) return 'metrics must be a non-empty array of metric ids.';
  const unknown = metrics.filter((m) => !isMetricId(m));
  if (unknown.length) return `Unknown metric: ${unknown.map(String).join(', ')}. See GET /api/metrics.`;

  if (reference !== undefined && (typeof reference !== 'string' || reference.length > MAX_TEXT)) {
    return `reference must be a string of at most ${MAX_TEXT} characters.`;
  }
  if (
    contexts !== undefined &&
    (!Array.isArray(contexts) || contexts.length > MAX_CONTEXTS || !contexts.every((c) => typeof c === 'string' && c.length <= MAX_TEXT))
  ) {
    return `contexts must be an array of at most ${MAX_CONTEXTS} strings.`;
  }

  let toolCalls: ToolCall[] | undefined;
  if (expectedToolCalls !== undefined) {
    const parsed = parseToolCalls(expectedToolCalls);
    if (typeof parsed === 'string') return parsed;
    toolCalls = parsed;
  }

  let parsedJudge: EvaluateBody['judge'];
  if (judge !== undefined) {
    if (
      !isPlainObject(judge) ||
      !providerIds.includes(judge.provider as ProviderId) ||
      typeof judge.model !== 'string' ||
      !judge.model.trim() ||
      judge.model.length > 200
    ) {
      return `judge must be { provider, model } with provider one of: ${providerIds.join(', ')}.`;
    }
    parsedJudge = { provider: judge.provider as ProviderId, model: judge.model.trim() };
  }

  return {
    runIds: [...new Set(runIds as string[])],
    metrics: metrics as MetricId[],
    reference: reference as string | undefined,
    contexts: contexts as string[] | undefined,
    expectedToolCalls: toolCalls,
    judge: parsedJudge,
  };
}
