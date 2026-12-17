/** Tool Correctness and Argument Correctness: deterministic comparisons with the expected calls. */
import { round } from './text';
import type { Metric, ToolCall } from './types';

/** JSON with sorted keys, so argument objects compare by value. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'undefined';
}

/** Share of the expected argument keys whose values the actual call matches exactly. */
function argumentScore(expected: Record<string, unknown>, actual: Record<string, unknown> = {}) {
  const keys = Object.keys(expected);
  if (!keys.length) return { score: 1, mismatched: [] as string[] };
  const mismatched = keys.filter((k) => canonical(expected[k]) !== canonical(actual[k]));
  return { score: (keys.length - mismatched.length) / keys.length, mismatched };
}

export const toolCorrectness: Metric = {
  id: 'tool_correctness',
  label: 'Tool Correctness',
  group: 'Tool & Argument Correctness',
  description:
    'Share of the expected tool calls the model made, matched by tool name (order ignored). Extra calls are listed but not penalized.',
  kind: 'deterministic',
  requires: ['expectedToolCalls', 'toolCalls'],
  unit: 'score',
  higherIsBetter: true,
  compute({ expectedToolCalls = [], toolCalls = [] }) {
    const remaining = toolCalls.map((c) => c.name);
    const missing: string[] = [];
    for (const { name } of expectedToolCalls) {
      const i = remaining.indexOf(name);
      if (i === -1) missing.push(name);
      else remaining.splice(i, 1);
    }
    return {
      value: round((expectedToolCalls.length - missing.length) / expectedToolCalls.length),
      details: { expected: expectedToolCalls.map((c) => c.name), called: toolCalls.map((c) => c.name), missing, unexpected: remaining },
    };
  },
};

export const argumentCorrectness: Metric = {
  id: 'argument_correctness',
  label: 'Argument Correctness',
  group: 'Tool & Argument Correctness',
  description:
    'For each expected tool call with arguments, the share of argument values the matching call got exactly right. A missing call scores 0. Averaged over the expected calls.',
  kind: 'deterministic',
  requires: ['expectedToolCalls', 'toolCalls'],
  unit: 'score',
  higherIsBetter: true,
  compute({ expectedToolCalls = [], toolCalls = [] }) {
    const withArgs = expectedToolCalls.filter((c) => c.arguments && Object.keys(c.arguments).length);
    if (!withArgs.length) return { skipped: 'None of the expected tool calls specify arguments.' };
    const unused = [...toolCalls];
    const calls = withArgs.map((expected) => {
      // Pair with the unused call of the same name whose arguments match best.
      let best: { index: number; score: number; mismatched: string[] } | undefined;
      unused.forEach((actual: ToolCall, index) => {
        if (actual.name !== expected.name) return;
        const s = argumentScore(expected.arguments!, actual.arguments);
        if (!best || s.score > best.score) best = { index, ...s };
      });
      if (!best) return { tool: expected.name, score: 0, called: false, mismatched: Object.keys(expected.arguments!) };
      unused.splice(best.index, 1);
      return { tool: expected.name, score: round(best.score), called: true, mismatched: best.mismatched };
    });
    return { value: round(calls.reduce((s, c) => s + c.score, 0) / calls.length), details: { calls } };
  },
};
