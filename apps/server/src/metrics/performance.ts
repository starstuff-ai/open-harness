/** Latency and Throughput, read from the timings the server recorded for the run. */
import { round } from './text';
import type { Metric } from './types';

export const latency: Metric = {
  id: 'latency',
  label: 'Latency',
  group: 'Latency & Throughput',
  description: 'Total time from sending the request to the end of the response. Time to first token (TTFT) is in the details.',
  kind: 'deterministic',
  requires: ['timing'],
  unit: 'ms',
  higherIsBetter: false,
  compute({ timing = {} }) {
    if (timing.totalMs === undefined) return { skipped: 'The run has no recorded total time.' };
    return {
      value: Math.round(timing.totalMs),
      details: { ttftMs: timing.firstTokenMs, totalMs: timing.totalMs },
    };
  },
};

export const throughput: Metric = {
  id: 'throughput',
  label: 'Throughput',
  group: 'Latency & Throughput',
  description:
    'Generated tokens (reasoning included) per second, measured from the first token to the end so queueing time is left out. End-to-end tokens per second is in the details.',
  kind: 'deterministic',
  requires: ['timing'],
  unit: 'tokens/s',
  higherIsBetter: true,
  compute({ timing = {} }) {
    const { outputTokens, totalMs, firstTokenMs } = timing;
    if (!outputTokens) return { skipped: 'The provider reported no output token count.' };
    if (!totalMs) return { skipped: 'The run has no recorded total time.' };
    const generationMs = firstTokenMs !== undefined && totalMs > firstTokenMs ? totalMs - firstTokenMs : totalMs;
    return {
      value: round(outputTokens / (generationMs / 1000), 2),
      details: {
        outputTokens,
        generationMs,
        endToEndTokensPerSec: round(outputTokens / (totalMs / 1000), 2),
      },
    };
  },
};
