import { z } from 'zod';
import { ApiError, ApiUnreachableError } from './errors.ts';

const PREFIX = '/api/v1';
const DEFAULT_TIMEOUT_MS = 120_000;
const errorBodySchema = z.object({ type: z.string(), message: z.string() });

export type FactoryFetch = (
  url: string,
  init: RequestInit,
) => Promise<Response>;

export type FactoryClientOptions = {
  url: string;
  token: string;
  fetch?: FactoryFetch;
  timeoutMs?: number;
};

export type QueryValue = string | number | boolean | undefined;

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export type Transport = {
  send(
    method: HttpMethod,
    path: string,
    signal: AbortSignal,
    body?: unknown,
  ): Promise<Response>;
  request<T>(
    method: HttpMethod,
    path: string,
    schema: z.ZodType<T>,
    body?: unknown,
  ): Promise<T>;
};

export const queryStringOf = (params: Record<string, QueryValue>): string => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded.length === 0 ? '' : `?${encoded}`;
};

export const createTransport = ({
  url,
  token,
  fetch: fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}: FactoryClientOptions): Transport => {
  const send = async (
    method: HttpMethod,
    path: string,
    signal: AbortSignal,
    body?: unknown,
  ): Promise<Response> => {
    let response: Response;
    try {
      response = await fetchImpl(`${url}${PREFIX}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      });
    } catch {
      throw new ApiUnreachableError(`cannot reach the factory at ${url}`);
    }
    if (response.ok) return response;
    const parsed = errorBodySchema.safeParse(
      await response.json().catch(() => null),
    );
    throw new ApiError(
      response.status,
      parsed.success ? parsed.data.type : 'unknown',
      parsed.success
        ? parsed.data.message
        : `factory replied ${response.status}`,
    );
  };

  return {
    send,
    request: async <T>(
      method: HttpMethod,
      path: string,
      schema: z.ZodType<T>,
      body?: unknown,
    ): Promise<T> => {
      const response = await send(
        method,
        path,
        AbortSignal.timeout(timeoutMs),
        body,
      );
      return schema.parse(await response.json());
    },
  };
};
