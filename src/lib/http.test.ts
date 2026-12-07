import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { FETCH_TIMEOUT_MS, MAX_RESPONSE_BYTES, USER_AGENT } from '../constants/http.ts';
import {
  fetchBytes,
  fetchJson,
  fetchText,
  HttpStatusError,
  ResponseTooLargeError,
} from './http.ts';
import { Result, type ResultAsync } from './result.ts';

const url = 'https://example.com/resource';
const schema = z.object({ ok: z.boolean() });
const transports = [
  {
    name: 'JSON',
    read: (url: string, init?: RequestInit) => fetchJson(url, schema, init),
    response: () => new Response('{"ok":true}'),
    expected: { ok: true },
    accept: 'application/json',
  },
  {
    name: 'text',
    read: fetchText,
    response: () => new Response('本文 & text'),
    expected: '本文 & text',
    accept: null,
  },
  {
    name: 'bytes',
    read: fetchBytes,
    response: () => new Response(Uint8Array.from([0, 128, 255])),
    expected: Uint8Array.from([0, 128, 255]),
    accept: null,
  },
] satisfies {
  name: string;
  read: (url: string, init?: RequestInit) => ResultAsync<unknown, Error>;
  response: () => Response;
  expected: unknown;
  accept: string | null;
}[];

const headerInputs: { name: string; headers: () => NonNullable<RequestInit['headers']> }[] = [
  {
    name: 'object',
    headers: () => ({ accept: 'custom/type', 'USER-AGENT': 'custom-agent' }),
  },
  {
    name: 'tuples',
    headers: () => [
      ['accept', 'custom/type'],
      ['USER-AGENT', 'custom-agent'],
    ],
  },
  {
    name: 'Headers',
    headers: () => new Headers({ accept: 'custom/type', 'USER-AGENT': 'custom-agent' }),
  },
];

describe('http helpers', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe.each(transports)('$name transport', (transport) => {
    it('returns its response body and uses default headers', async () => {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(transport.response());
      vi.stubGlobal('fetch', fetchMock);

      expect(await transport.read(url)).toEqual(Result.succeed(transport.expected));

      expect(fetchMock).toHaveBeenCalledExactlyOnceWith(url, {
        headers: expect.any(Headers),
        signal: expect.any(AbortSignal),
      });
      const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
      expect(headers.get('user-agent')).toBe(USER_AGENT);
      expect(headers.get('accept')).toBe(transport.accept);
    });

    it('returns non-OK status failures before reading the response body', async () => {
      const response = new Response('not a successful body', { status: 503 });
      vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(response));

      const result = await transport.read(url, { method: 'POST' });
      expect(result).toEqual(Result.fail(new HttpStatusError(url, 503)));
      const error = Result.unwrapError(result);
      expect(error).toBeInstanceOf(HttpStatusError);
      expect(error).toMatchObject({ status: 503 });
      expect(response.bodyUsed).toBe(false);
    });

    it('preserves body-reader errors', async () => {
      const error = new Error('body read failed');
      const response = new Response(
        new ReadableStream({
          start(controller) {
            controller.error(error);
          },
        }),
      );
      vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(response));

      const result = await transport.read(url);

      expect(Result.unwrapError(result)).toBe(error);
    });
  });

  describe.each(transports)('$name transport limits', (transport) => {
    const timeoutController = () => {
      const controller = new AbortController();
      const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
      return { controller, timeout };
    };
    const expireTimeout = (controller: AbortController) =>
      controller.abort(new DOMException('The operation timed out.', 'TimeoutError'));
    const stalledBody = () => new Response(new ReadableStream({ start: () => undefined }));

    it('fails with a timeout error when the upstream never answers', async () => {
      const { controller, timeout } = timeoutController();
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>(
          (_input, init) =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
            }),
        ),
      );

      const pending = transport.read(url);
      expireTimeout(controller);

      expect(timeout).toHaveBeenCalledExactlyOnceWith(FETCH_TIMEOUT_MS);
      expect(Result.unwrapError(await pending).message).toBe(
        `GET ${url} timed out after ${FETCH_TIMEOUT_MS}ms`,
      );
    });

    it('fails with a timeout error when the body stalls after the headers', async () => {
      const { controller } = timeoutController();
      vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(stalledBody()));

      const pending = transport.read(url);
      await vi.waitFor(() => expect(AbortSignal.timeout).toHaveBeenCalled());
      expireTimeout(controller);

      expect(Result.unwrapError(await pending).message).toBe(
        `GET ${url} timed out after ${FETCH_TIMEOUT_MS}ms`,
      );
    });

    it('fails without reading the body when Content-Length exceeds the limit', async () => {
      const cancelled = vi.fn();
      const getReader = vi.spyOn(ReadableStream.prototype, 'getReader');
      const response = new Response(new ReadableStream({ cancel: cancelled }), {
        headers: { 'content-length': String(MAX_RESPONSE_BYTES + 1) },
      });
      vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(response));

      const error = Result.unwrapError(await transport.read(url));

      expect(error).toBeInstanceOf(ResponseTooLargeError);
      expect(error.message).toBe(`GET ${url} exceeded ${MAX_RESPONSE_BYTES} bytes`);
      expect(getReader).not.toHaveBeenCalled();
      expect(cancelled).toHaveBeenCalledOnce();
    });

    it('keeps a caller timeout reason instead of reporting the HTTP timeout', async () => {
      const reason = new DOMException('caller timed out', 'TimeoutError');
      const caller = new AbortController();
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>(
          (_input, init) =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
            }),
        ),
      );

      const pending = transport.read(url, { signal: caller.signal });
      caller.abort(reason);

      expect(Result.unwrapError(await pending)).toBe(reason);
    });

    it('keeps a caller timeout reason when the body stalls', async () => {
      const reason = new DOMException('caller timed out', 'TimeoutError');
      const caller = new AbortController();
      vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(stalledBody()));

      const pending = transport.read(url, { signal: caller.signal });
      await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
      caller.abort(reason);

      expect(Result.unwrapError(await pending)).toBe(reason);
    });

    it('stops reading a stream that exceeds the limit without declaring its length', async () => {
      const cancelled = vi.fn();
      const chunk = new Uint8Array(MAX_RESPONSE_BYTES / 2 + 1);
      let sent = 0;
      const response = new Response(
        new ReadableStream({
          pull(controller) {
            sent += 1;
            controller.enqueue(chunk);
          },
          cancel: cancelled,
        }),
      );
      vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(response));

      const error = Result.unwrapError(await transport.read(url));

      expect(error).toBeInstanceOf(ResponseTooLargeError);
      expect(sent).toBeLessThanOrEqual(3);
      expect(cancelled).toHaveBeenCalled();
    });
  });

  it.each([
    ['text', fetchText],
    ['bytes', fetchBytes],
  ] as const)('accepts a %s body of exactly the limit', async (_name, read) => {
    const body = new Uint8Array(MAX_RESPONSE_BYTES).fill(97);
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(body)));

    const value = Result.unwrap(await read(url));

    expect(value.length).toBe(MAX_RESPONSE_BYTES);
  });

  it('aborts the request when the caller signal aborts', async () => {
    const caller = new AbortController();
    const reason = new Error('caller cancelled');
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(
        (_input, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          }),
      ),
    );

    const pending = fetchText(url, { signal: caller.signal });
    caller.abort(reason);

    expect(Result.unwrapError(await pending)).toBe(reason);
  });

  it('preserves network errors', async () => {
    const error = new Error('connection failed');
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(error));

    const result = await fetchJson(url, schema);

    expect(Result.unwrapError(result)).toBe(error);
  });

  it('returns invalid header failures before fetching', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchJson(url, schema, { headers: { 'invalid header': 'value' } });

    expect(Result.unwrapError(result)).toBeInstanceOf(TypeError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps default headers alongside caller headers and request options', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('{"ok":true}'));
    vi.stubGlobal('fetch', fetchMock);
    const init: RequestInit = {
      method: 'POST',
      body: 'request body',
      redirect: 'manual',
      cache: 'no-store',
      signal: new AbortController().signal,
      headers: { 'X-Fixture': 'test-value' },
    };

    await fetchJson(url, schema, init);

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(url, {
      ...init,
      headers: expect.any(Headers),
      signal: expect.any(AbortSignal),
    });
    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.get('user-agent')).toBe(USER_AGENT);
    expect(headers.get('accept')).toBe('application/json');
    expect(headers.get('x-fixture')).toBe('test-value');
    expect(init.headers).toEqual({ 'X-Fixture': 'test-value' });
  });

  it.each(headerInputs)('allows case-insensitive overrides from $name headers', async (input) => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('{"ok":true}'));
    vi.stubGlobal('fetch', fetchMock);
    const headers = input.headers();
    const original = [...new Headers(headers)];

    await fetchJson(url, schema, { headers });

    const merged = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(merged.get('accept')).toBe('custom/type');
    expect(merged.get('user-agent')).toBe('custom-agent');
    expect([...new Headers(headers)]).toEqual(original);
  });

  it('returns the parsed schema output, including transformations', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response('{"count":"3"}')));
    const schema = z.object({ count: z.string().transform(Number) });

    expect(await fetchJson(url, schema)).toEqual(Result.succeed({ count: 3 }));
  });

  it('returns a ZodError for JSON that does not match the schema', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response('{"ok":"true"}')));

    expect(Result.unwrapError(await fetchJson(url, schema))).toBeInstanceOf(z.ZodError);
  });

  it('returns malformed JSON failures before schema validation', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response('not JSON')));
    const parse = vi.spyOn(schema, 'safeParse');

    expect(Result.unwrapError(await fetchJson(url, schema))).toBeInstanceOf(SyntaxError);
    expect(parse).not.toHaveBeenCalled();
  });

  it('preserves thrown schema transformation errors', async () => {
    const error = new Error('transformation failed');
    const schema = z.unknown().transform(() => {
      throw error;
    });
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response('{}')));

    expect(Result.unwrapError(await fetchJson(url, schema))).toBe(error);
  });
});
