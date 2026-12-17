/**
 * Evaluation metrics: shared types.
 *
 * A metric scores one `EvalCase` (a question, the model's answer, and any extra inputs
 * such as a reference answer or retrieved contexts). Cases are usually built from a
 * trace run with `caseFromRun`.
 */

export type MetricId =
  | 'faithfulness'
  | 'answer_relevancy'
  | 'context_precision'
  | 'context_recall'
  | 'exact_match'
  | 'bleu'
  | 'rouge'
  | 'perplexity'
  | 'tool_correctness'
  | 'argument_correctness'
  | 'toxicity'
  | 'bias'
  | 'latency'
  | 'throughput'
  | 'human_rating';

export type ToolCall = {
  name: string;
  arguments?: Record<string, unknown>;
};

export type EvalCase = {
  /** The user's question: the last user message the model saw. */
  question: string;
  /** The model's final answer (reasoning excluded). */
  answer: string;
  /** The ideal answer, for reference-based metrics. */
  reference?: string;
  /** Retrieved passages the answer should be grounded in, in retrieval order. */
  contexts?: string[];
  /** Tool calls the model made. Leave undefined when they weren't recorded. */
  toolCalls?: ToolCall[];
  /** Tool calls the model should have made. */
  expectedToolCalls?: ToolCall[];
  /** A person's rating of the answer: -1 (Bad), 0 (Fine) or 1 (Good). */
  rating?: -1 | 0 | 1;
  /** Natural-log probability of each generated token. */
  logprobs?: number[];
  timing?: {
    /** Milliseconds to the first token, reasoning or answer. */
    firstTokenMs?: number;
    totalMs?: number;
    /** Generated tokens, including reasoning tokens. */
    outputTokens?: number;
  };
};

/** An input a metric needs before it can run. */
export type Requirement =
  | 'answer'
  | 'reference'
  | 'contexts'
  | 'toolCalls'
  | 'expectedToolCalls'
  | 'logprobs'
  | 'timing'
  | 'rating'
  | 'judge';

export type MetricUnit = 'score' | 'ms' | 'tokens/s' | 'perplexity';

export type MetricDefinition = {
  id: MetricId;
  label: string;
  /** Metrics that belong together in the UI, e.g. BLEU and ROUGE. */
  group: string;
  description: string;
  /**
   * `judge` metrics call an LLM; `deterministic` ones are computed locally and cost nothing;
   * `human` ones read a score a person gave.
   */
  kind: 'deterministic' | 'judge' | 'human';
  requires: Requirement[];
  unit: MetricUnit;
  higherIsBetter: boolean;
};

/**
 * Sends one prompt to a judge model and returns its text reply.
 * Injected so tests run offline.
 */
export type Judge = (prompt: string, signal?: AbortSignal) => Promise<string>;

export type MetricContext = {
  judge?: Judge;
  signal?: AbortSignal;
};

/** What a metric's `compute` returns: a value, or a reason it couldn't produce one. */
export type MetricOutcome =
  | { value: number; reason?: string; details?: Record<string, unknown> }
  | { skipped: string };

export type Metric = MetricDefinition & {
  compute(input: EvalCase, ctx: MetricContext): Promise<MetricOutcome> | MetricOutcome;
};

export type MetricResult = {
  metric: MetricId;
  status: 'ok' | 'skipped' | 'error';
  value?: number;
  unit: MetricUnit;
  higherIsBetter: boolean;
  /** Why it was skipped or failed, or the judge's explanation. */
  reason?: string;
  details?: Record<string, unknown>;
};
