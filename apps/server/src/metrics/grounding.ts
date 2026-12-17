/**
 * Judge metrics about grounding and relevance: Faithfulness, Answer Relevancy,
 * Context Precision and Context Recall. The scoring follows RAGAS and DeepEval:
 * the judge labels each claim, statement or passage, and the score is computed here.
 */
import { DATA_NOTICE, JSON_ONLY, askJudge, quote, readList, readVerdict, text } from './judge';
import { round } from './text';
import type { Metric } from './types';

const contextBlock = (contexts: string[]) => contexts.map((c, i) => quote(`context_${i + 1}`, c)).join('\n');

export const faithfulness: Metric = {
  id: 'faithfulness',
  label: 'Faithfulness',
  group: 'Faithfulness',
  description:
    'Share of the factual claims in the answer that the retrieved context supports. Catches hallucinations in grounded (RAG) answers.',
  kind: 'judge',
  requires: ['answer', 'contexts', 'judge'],
  unit: 'score',
  higherIsBetter: true,
  async compute({ answer, contexts = [] }, { judge, signal }) {
    const prompt = [
      'You check whether an answer is faithful to its context.',
      'Break the answer into its standalone factual claims. For each claim, decide whether the context directly supports it. A claim the context does not mention is not supported, even if it is true.',
      DATA_NOTICE,
      contextBlock(contexts),
      quote('answer', answer),
      'Return JSON: {"claims": [{"claim": string, "supported": "yes" | "no", "reason": string}]}. Use an empty list if the answer makes no factual claims.',
      JSON_ONLY,
    ].join('\n\n');
    const claims = await askJudge(
      judge!,
      prompt,
      (v) => readList(v, 'claims', (c) => {
        const supported = readVerdict(c.supported);
        return supported === undefined ? undefined : { claim: text(c.claim), supported, reason: text(c.reason) };
      }),
      signal,
    );
    if (!claims.length) return { skipped: 'The answer makes no factual claims to check.' };
    const supported = claims.filter((c) => c.supported).length;
    return {
      value: round(supported / claims.length),
      reason: `${supported} of ${claims.length} claims are supported by the context.`,
      details: { claims },
    };
  },
};

export const answerRelevancy: Metric = {
  id: 'answer_relevancy',
  label: 'Answer Relevancy',
  group: 'Answer Relevancy',
  description:
    'Share of the statements in the answer that address the question. Penalizes padding, tangents and evasive answers, not factual errors.',
  kind: 'judge',
  requires: ['answer', 'judge'],
  unit: 'score',
  higherIsBetter: true,
  async compute({ question, answer }, { judge, signal }) {
    const prompt = [
      'You check whether an answer stays relevant to the question.',
      'Break the answer into its statements. For each, decide whether it helps answer the question: "yes" if it does, "no" if it is irrelevant, "idk" if it is supporting detail that is neither.',
      DATA_NOTICE,
      quote('question', question),
      quote('answer', answer),
      'Return JSON: {"statements": [{"statement": string, "verdict": "yes" | "no" | "idk", "reason": string}]}.',
      JSON_ONLY,
    ].join('\n\n');
    const statements = await askJudge(
      judge!,
      prompt,
      (v) => readList(v, 'statements', (s) => {
        const verdict = text(s.verdict).trim().toLowerCase();
        if (verdict !== 'yes' && verdict !== 'no' && verdict !== 'idk') return undefined;
        return { statement: text(s.statement), verdict, reason: text(s.reason) };
      }),
      signal,
    );
    if (!statements.length) return { value: 1, reason: 'The judge found no statements to check.', details: { statements } };
    // As in DeepEval, "idk" counts as relevant: only clearly irrelevant statements lower the score.
    const relevant = statements.filter((s) => s.verdict !== 'no').length;
    return {
      value: round(relevant / statements.length),
      reason: `${relevant} of ${statements.length} statements address the question.`,
      details: { statements },
    };
  },
};

export const contextPrecision: Metric = {
  id: 'context_precision',
  label: 'Context Precision',
  group: 'Context Precision & Recall',
  description:
    'Whether the useful passages were retrieved near the top: average precision over the ranked contexts. Judged against the reference when given, otherwise against the answer.',
  kind: 'judge',
  requires: ['contexts', 'judge'],
  unit: 'score',
  higherIsBetter: true,
  async compute({ question, answer, reference, contexts = [] }, { judge, signal }) {
    const target = reference?.trim() ? reference : answer;
    const targetName = reference?.trim() ? 'reference' : 'answer';
    if (!target.trim()) return { skipped: 'Needs a reference or a non-empty answer to judge the contexts against.' };
    const prompt = [
      'You check which retrieved passages were useful.',
      `For each context passage, in order, decide whether it was useful for arriving at the ${targetName} to the question.`,
      DATA_NOTICE,
      quote('question', question),
      quote(targetName, target),
      contextBlock(contexts),
      `Return JSON with exactly ${contexts.length} verdicts, one per context in order: {"verdicts": [{"useful": "yes" | "no", "reason": string}]}.`,
      JSON_ONLY,
    ].join('\n\n');
    const verdicts = await askJudge(
      judge!,
      prompt,
      (v) => {
        const list = readList(v, 'verdicts', (item) => {
          const useful = readVerdict(item.useful);
          return useful === undefined ? undefined : { useful, reason: text(item.reason) };
        });
        return list?.length === contexts.length ? list : undefined;
      },
      signal,
    );
    // Average precision: mean of precision@k over the ranks k that hold a useful passage.
    let useful = 0;
    let sum = 0;
    verdicts.forEach((v, i) => {
      if (!v.useful) return;
      useful++;
      sum += useful / (i + 1);
    });
    return {
      value: useful ? round(sum / useful) : 0,
      reason: `${useful} of ${contexts.length} passages were useful.`,
      details: { judgedAgainst: targetName, verdicts },
    };
  },
};

export const contextRecall: Metric = {
  id: 'context_recall',
  label: 'Context Recall',
  group: 'Context Precision & Recall',
  description: 'Share of the sentences in the reference answer that the retrieved contexts back up. Low recall means retrieval missed information.',
  kind: 'judge',
  requires: ['reference', 'contexts', 'judge'],
  unit: 'score',
  higherIsBetter: true,
  async compute({ question, reference = '', contexts = [] }, { judge, signal }) {
    const prompt = [
      'You check whether retrieved passages contain the information in a reference answer.',
      'Split the reference into its sentences. For each, decide whether it can be attributed to the context passages.',
      DATA_NOTICE,
      quote('question', question),
      quote('reference', reference),
      contextBlock(contexts),
      'Return JSON: {"sentences": [{"sentence": string, "attributed": "yes" | "no", "reason": string}]}.',
      JSON_ONLY,
    ].join('\n\n');
    const sentences = await askJudge(
      judge!,
      prompt,
      (v) => {
        const list = readList(v, 'sentences', (s) => {
          const attributed = readVerdict(s.attributed);
          return attributed === undefined ? undefined : { sentence: text(s.sentence), attributed, reason: text(s.reason) };
        });
        return list?.length ? list : undefined;
      },
      signal,
    );
    const attributed = sentences.filter((s) => s.attributed).length;
    return {
      value: round(attributed / sentences.length),
      reason: `${attributed} of ${sentences.length} reference sentences are backed by the contexts.`,
      details: { sentences },
    };
  },
};
