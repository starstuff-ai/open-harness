import { APICallError, RetryError } from 'ai';
import { describe, expect, it } from 'vitest';
import { redactSecrets, safeErrorMessage } from './errors';

describe('redactSecrets', () => {
  it.each([
    ['key sk-or-v1-abcdef123456', 'key [redacted]'],
    ['token hf_AbCdEf123456', 'token [redacted]'],
    ['Authorization: Bearer abc.def-ghi', 'Authorization: [redacted]'],
    ['{"code_verifier":"xyz123abc"}', '{"code_verifier":"[redacted]"}'],
    ['GET /callback?code=abc123&state=s1', 'GET /callback?code=[redacted]&state=s1'],
    ['"client_secret": "shh-secret"', '"client_secret": "[redacted]"'],
  ])('redacts %s', (input, expected) => {
    expect(redactSecrets(input)).toBe(expected);
  });

  it('redacts explicitly passed secrets of any shape', () => {
    expect(redactSecrets('oops custom-secret-value here', ['custom-secret-value'])).toBe('oops [redacted] here');
  });

  it('leaves ordinary error text alone', () => {
    expect(redactSecrets('Error code: 500, model overloaded')).toBe('Error code: 500, model overloaded');
  });
});

describe('safeErrorMessage', () => {
  it('reports cancellations plainly', () => {
    const abort = new Error('aborted');
    abort.name = 'AbortError';
    expect(safeErrorMessage(abort, 'openrouter')).toBe('Request cancelled.');
  });

  it('unwraps retry errors to the last API failure', () => {
    // What the SDK throws after retrying a rate-limited free model.
    const lastError = new APICallError({
      message: '[Google AI Studio] model is temporarily rate-limited upstream.',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      requestBodyValues: {},
      statusCode: 429,
      isRetryable: true,
    });
    const retry = new RetryError({
      message: `Failed after 3 attempts. Last error: ${lastError.message}`,
      reason: 'maxRetriesExceeded',
      errors: [lastError, lastError, lastError],
    });
    expect(safeErrorMessage(retry, 'openrouter')).toBe(
      'OpenRouter is rate limiting requests. Wait a moment and try again.',
    );
  });

  it('reads a status code from the start of a stream error message', () => {
    const streamError = { name: 'AI_StreamProviderError', message: '503 "No provider available"', code: 'server_error' };
    expect(safeErrorMessage(streamError, 'huggingface')).toBe(
      'Hugging Face request failed (HTTP 503): No provider available',
    );
  });

  it('truncates long details', () => {
    expect(safeErrorMessage(new Error('x'.repeat(1000)), 'huggingface').length).toBeLessThan(400);
  });
});
