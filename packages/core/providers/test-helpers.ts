/**
 * Offline test helpers: a recording fake `fetch` and SSE/JSON response builders.
 * No test may touch the network or use a real key.
 */

export const FAKE_OPENROUTER_KEY = 'sk-or-v1-test0000000000000000000000000000';
export const FAKE_HF_TOKEN = 'hf_testTOKEN000000000000000000000000';

export type RecordedRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
};

/** Builds a `text/event-stream` response from JSON events, ending with `[DONE]`. */
export function sseResponse(events: unknown[], { done = true }: { done?: boolean } = {}): Response {
  const lines = events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`);
  if (done) lines.push('data: [DONE]\n\n');
  return new Response(lines.join(''), {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** A fake fetch that records every request and answers with `respond`. */
export function fakeFetch(respond: (req: RecordedRequest) => Response | Promise<Response>) {
  const requests: RecordedRequest[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    let body: unknown = init?.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        // leave as string
      }
    }
    const req: RecordedRequest = { url, method: init?.method ?? 'GET', headers, body };
    requests.push(req);
    return respond(req);
  }) as typeof globalThis.fetch;
  return { fetch, requests };
}

export async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}
