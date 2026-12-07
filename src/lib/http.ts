import type { z } from 'zod';
import {
  FETCH_TIMEOUT_MS,
  HTTP_HEADERS,
  MAX_RESPONSE_BYTES,
  MIME_TYPES,
  USER_AGENT,
} from '../constants/http.ts';
import { parseSchema } from '../schemas/parse.ts';
import { Result, type ResultAsync, toError } from './result.ts';

export class HttpStatusError extends Error {
  readonly status: number;

  constructor(url: string, status: number) {
    super(`GET ${url} failed: ${status}`);
    this.name = 'HttpStatusError';
    this.status = status;
  }
}

const mergeHeaders = (
  defaults: RequestInit['headers'],
  headers: RequestInit['headers'],
): Headers => {
  const merged = new Headers(defaults);
  if (headers) {
    new Headers(headers).forEach((value, key) => {
      merged.set(key, value);
    });
  }
  return merged;
};

export class ResponseTooLargeError extends Error {
  constructor(url: string, limit: number) {
    super(`GET ${url} exceeded ${limit} bytes`);
    this.name = 'ResponseTooLargeError';
  }
}

const toFetchError = (url: string, error: unknown, timeout: AbortSignal): Error =>
  timeout.aborted && error === timeout.reason
    ? new Error(`GET ${url} timed out after ${FETCH_TIMEOUT_MS}ms`, { cause: error })
    : toError(error);

const concatChunks = (chunks: Uint8Array[], total: number): Uint8Array => {
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
};

const readLimitedBody = async (
  url: string,
  response: Response,
  signal: AbortSignal,
): Promise<Uint8Array> => {
  if (Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw new ResponseTooLargeError(url, MAX_RESPONSE_BYTES);
  }
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const cancelOnAbort = () => {
    void reader.cancel(signal.reason).catch(() => undefined);
  };
  signal.addEventListener('abort', cancelOnAbort, { once: true });
  try {
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new ResponseTooLargeError(url, MAX_RESPONSE_BYTES);
      }
      chunks.push(value);
    }
    signal.throwIfAborted();
    return concatChunks(chunks, total);
  } finally {
    signal.removeEventListener('abort', cancelOnAbort);
  }
};

const fetchBody = (
  url: string,
  init?: RequestInit,
  defaultHeaders: Record<string, string> = {},
): ResultAsync<Uint8Array, Error> => {
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  return Result.try({
    try: async () => {
      const response = await fetch(url, {
        ...init,
        signal,
        headers: mergeHeaders(
          {
            [HTTP_HEADERS.userAgent]: USER_AGENT,
            ...defaultHeaders,
          },
          init?.headers,
        ),
      });
      if (!response.ok) throw new HttpStatusError(url, response.status);
      return readLimitedBody(url, response, signal);
    },
    catch: (error) => toFetchError(url, error, timeout),
  });
};

const textDecoder = new TextDecoder();

export const demoteStatusError = (error: Error): Error =>
  error instanceof HttpStatusError ? new Error(error.message, { cause: error }) : error;

export const asAuxiliaryRequest = <Value>(
  request: ResultAsync<Value, Error>,
): ResultAsync<Value, Error> => Result.pipe(request, Result.mapError(demoteStatusError));

export const fetchJson = <Schema extends z.ZodType>(
  url: string,
  schema: Schema,
  init?: RequestInit,
): ResultAsync<z.output<Schema>, Error> =>
  Result.pipe(
    fetchBody(url, init, { [HTTP_HEADERS.accept]: MIME_TYPES.json }),
    Result.andThen((body) =>
      Result.try({ try: () => JSON.parse(textDecoder.decode(body)), catch: toError }),
    ),
    Result.andThen((body) => parseSchema(schema, body)),
  );

export const fetchText = (url: string, init?: RequestInit): ResultAsync<string, Error> =>
  Result.pipe(
    fetchBody(url, init),
    Result.map((body) => textDecoder.decode(body)),
  );

export const fetchBytes = (url: string, init?: RequestInit): ResultAsync<Uint8Array, Error> =>
  fetchBody(url, init);
