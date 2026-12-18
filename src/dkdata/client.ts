import { ConfigError, readEnvInteger, readEnvString, type Env } from '../config-env.js';
import {
  DATAFORDELER_KEY_MISSING_TEXT,
  DkdataHttpError,
  parseRetryAfterMs,
  requestIdFrom,
  SecretRedactor,
  UpstreamRedirectError,
} from '../errors.js';
import { USER_AGENT } from '../version.js';

/**
 * The public sources this server reads. Each has one fixed host; only a loopback address may replace it, for tests
 * and local mocks. Nothing is ever sent to another host.
 */
export const SOURCES = {
  datafordeler: { label: 'Datafordeler', baseUrl: 'https://graphql.datafordeler.dk' },
  udbud: { label: 'udbud.dk', baseUrl: 'https://udbud.dk' },
  ted: { label: 'TED', baseUrl: 'https://api.ted.europa.eu' },
  dst: { label: 'Statistics Denmark', baseUrl: 'https://api.statbank.dk' },
  dmi: { label: 'DMI', baseUrl: 'https://opendataapi.dmi.dk' },
  energy: { label: 'Energi Data Service', baseUrl: 'https://api.energidataservice.dk' },
} as const;

export type SourceId = keyof typeof SOURCES;

/** The variable the standalone server reads the Datafordeler key from. */
export const DATAFORDELER_KEY_ENV = 'DKDATA_DATAFORDELER_API_KEY';

/** Answer of a company or property tool when no Datafordeler key is configured. Fixed text. */
export const DATAFORDELER_KEY_MISSING = DATAFORDELER_KEY_MISSING_TEXT;

export interface DkdataClientOptions {
  /**
   * The key of an IT system at Datafordeler (the operator's own, not a customer's). Optional: without it the company
   * and property tools answer with DATAFORDELER_KEY_MISSING and the other tools work. When omitted, read from
   * DKDATA_DATAFORDELER_API_KEY in `credentialEnv`.
   */
  datafordelerApiKey?: string;
  /**
   * Where an omitted key is read from. Defaults to process.env for the standalone server. The gateway passes `{}`, so
   * an embedded instance only ever uses the key it was given.
   */
  credentialEnv?: Env;
  /** For tests and local mocks only: a loopback base URL per source. Any other value is refused. */
  baseUrls?: Partial<Record<SourceId, string>>;
  fetchImpl?: typeof fetch;
  /** Per-attempt timeout covering headers and body (default 30 s, env DKDATA_TIMEOUT_MS). */
  timeoutMs?: number;
  /** Maximum number of concurrent upstream requests from this client (default 4, env DKDATA_MAX_CONCURRENCY). */
  maxConcurrency?: number;
  /** Largest successful response body read, in bytes (default 10 MB, env DKDATA_MAX_RESPONSE_BYTES). */
  maxResponseBytes?: number;
  /** Total attempts on 429/502/503/504 and transient network errors (default 3). Every request is a read. */
  maxAttempts?: number;
  /** Base delay of the exponential backoff between retries (default 500 ms). */
  retryBaseDelayMs?: number;
  /**
   * Total time one call may spend waiting between retries (default 10 s). A Retry-After that does not fit in the
   * remaining budget is not waited for; the response is returned to the caller instead.
   */
  retryBudgetMs?: number;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
}

export type QueryValue = string | number | boolean | null | undefined;

/**
 * The client as handed to tool handlers. Every method is a read: a GET, a POST that searches (TED, Statistics
 * Denmark), or a GraphQL query (Datafordeler). The server has no write tools.
 */
export interface UpstreamClient {
  get<T>(source: Exclude<SourceId, 'datafordeler'>, path: string, query?: Record<string, QueryValue>): Promise<T>;
  search<T>(source: 'ted' | 'dst' | 'udbud', path: string, body: unknown): Promise<T>;
  /** One GraphQL query against a Datafordeler service ("CVR/v2"): the `data` object of the answer. */
  graphql<T>(service: string, query: string, variables: Record<string, unknown>): Promise<T>;
}

/** Every method is a read; the view exists so a handler never holds the client object itself. */
export function readOnlyClient(client: UpstreamClient): UpstreamClient {
  return {
    get: (source, path, query) => client.get(source, path, query),
    search: (source, path, body) => client.search(source, path, body),
    graphql: (service, query, variables) => client.graphql(service, query, variables),
  };
}

export const DEFAULT_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
const MAX_RESPONSE_BYTES_LIMIT = 100 * 1024 * 1024;
const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);
const MAX_TIMER_MS = 2_147_483_647;
/** A Datafordeler service path: register and version ("CVR/v2"). */
const SERVICE = /^[A-Z]{2,8}\/v\d{1,2}$/;
/** Datafordeler's own error code, the only thing kept from a GraphQL error. */
const DAF_CODE = /^DAF-[A-Z]{1,8}-\d{4}$/;

/** System error codes a network error may name: a fixed list, so no other text from a cause is ever shown. */
const SHOWN_NETWORK_CODES: ReadonlySet<string> = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EPIPE',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
  'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

const TRANSIENT_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EPIPE',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_SOCKET',
  'UND_ERR_CLOSED',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

/** A GraphQL answer from Datafordeler that carried errors: only Datafordeler's documented code is kept. */
export class DatafordelerQueryError extends Error {
  readonly code?: string;
  constructor(code: string | undefined) {
    super(`Datafordeler refused the query${code ? ` (${code})` : ''}.`);
    this.name = 'DatafordelerQueryError';
    this.code = code;
  }
}

/**
 * Client for the public sources. Redirects are never followed. Requests are retried with backoff on throttling,
 * gateway errors and transient network failures (every request is a read). The body of an error response is never
 * read. The Datafordeler key travels in the query string, as Datafordeler requires; the URL is therefore never put
 * in an error, a log line or an answer.
 *
 * Each client owns a SecretRedactor holding its key; errors raised by the client, and the audit and tool results of
 * calls made through it, are redacted with it.
 */
export class DkdataClient implements UpstreamClient {
  readonly redactor: SecretRedactor;
  private readonly datafordelerApiKey?: string;
  private readonly baseUrls: Record<SourceId, string>;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxResponseBytes: number;
  private readonly maxAttempts: number;
  private readonly retryBaseDelayMs: number;
  private readonly retryBudgetMs: number;
  private readonly semaphore: Semaphore;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: DkdataClientOptions = {}) {
    const credentialEnv = options.credentialEnv ?? process.env;
    this.datafordelerApiKey = options.datafordelerApiKey ?? readEnvString(DATAFORDELER_KEY_ENV, credentialEnv);
    this.redactor = new SecretRedactor().addSecret(this.datafordelerApiKey);
    this.baseUrls = Object.fromEntries(
      (Object.keys(SOURCES) as SourceId[]).map(id => [id, checkedBaseUrl(id, options.baseUrls?.[id])]),
    ) as Record<SourceId, string>;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = intOption('timeoutMs', options.timeoutMs, 'DKDATA_TIMEOUT_MS', 30_000, 1, MAX_TIMER_MS);
    this.maxResponseBytes = intOption(
      'maxResponseBytes',
      options.maxResponseBytes,
      'DKDATA_MAX_RESPONSE_BYTES',
      DEFAULT_MAX_RESPONSE_BYTES,
      1,
      MAX_RESPONSE_BYTES_LIMIT,
    );
    this.semaphore = new Semaphore(intOption('maxConcurrency', options.maxConcurrency, 'DKDATA_MAX_CONCURRENCY', 4, 1, 64));
    this.maxAttempts = intOption('maxAttempts', options.maxAttempts, undefined, 3, 1, 10);
    this.retryBaseDelayMs = intOption('retryBaseDelayMs', options.retryBaseDelayMs, undefined, 500, 0, 60_000);
    this.retryBudgetMs = intOption('retryBudgetMs', options.retryBudgetMs, undefined, 10_000, 0, 600_000);
    this.sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  }

  async get<T>(source: Exclude<SourceId, 'datafordeler'>, path: string, query?: Record<string, QueryValue>): Promise<T> {
    return this.request<T>(source, 'GET', this.url(source, path, query));
  }

  async search<T>(source: 'ted' | 'dst' | 'udbud', path: string, body: unknown): Promise<T> {
    return this.request<T>(source, 'POST', this.url(source, path), body);
  }

  async graphql<T>(service: string, query: string, variables: Record<string, unknown>): Promise<T> {
    if (!this.datafordelerApiKey) throw new Error(DATAFORDELER_KEY_MISSING);
    if (!SERVICE.test(service)) throw new Error('Unknown Datafordeler service.');
    const url = this.url('datafordeler', `/${service}`, { apiKey: this.datafordelerApiKey });
    const answer = await this.request<{ data?: unknown; errors?: unknown } | null>('datafordeler', 'POST', url, { query, variables });
    if (answer === null || typeof answer !== 'object') throw new Error('The Datafordeler answer could not be read.');
    if (Array.isArray(answer.errors) && answer.errors.length > 0) {
      const code = (answer.errors[0] as { extensions?: { code?: unknown } } | null)?.extensions?.code;
      throw new DatafordelerQueryError(typeof code === 'string' && DAF_CODE.test(code) ? code : undefined);
    }
    if (answer.data === null || typeof answer.data !== 'object') throw new Error('The Datafordeler answer had no data.');
    return answer.data as T;
  }

  private url(source: SourceId, path: string, query?: Record<string, QueryValue>): string {
    const url = new URL(`${this.baseUrls[source]}${path.startsWith('/') ? path : `/${path}`}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value === undefined || value === null || value === '') continue;
      url.searchParams.set(key, String(value));
    }
    return url.toString();
  }

  private async request<T>(source: SourceId, method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> {
    const label = SOURCES[source].label;
    const headers: Record<string, string> = { Accept: 'application/json', 'User-Agent': USER_AGENT };
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    return this.execute(label, method, url, init, async response => {
      if (response.status >= 300 && response.status < 400) {
        await discardBody(response);
        // The Location is the source's text and is never quoted.
        throw new UpstreamRedirectError(`${label} responded with a redirect (HTTP ${response.status}); redirects are not followed.`, {
          status: response.status,
          requestId: requestIdFrom(response.headers),
        });
      }
      if (!response.ok) {
        // The body is the source's text: it is never read into an error, a result or an audit record.
        await discardBody(response);
        throw new DkdataHttpError({
          status: response.status,
          url,
          source: label,
          retryAfter: response.headers.get('retry-after') ?? undefined,
          requestId: requestIdFrom(response.headers),
        });
      }
      return (await readResponseBody(response, this.maxResponseBytes, label)) as T;
    });
  }

  /**
   * Run one logical request: limit concurrency, apply the timeout, and retry on retryable statuses and transient
   * network errors within the retry budget. `handle` runs while the concurrency slot is held.
   */
  private async execute<R>(
    label: string,
    method: string,
    url: string,
    init: RequestInit,
    handle: (response: Response) => Promise<R>,
  ): Promise<R> {
    let slept = 0;
    for (let attempt = 1; ; attempt += 1) {
      const canRetry = attempt < this.maxAttempts;
      let delayMs: number | undefined;
      const release = await this.semaphore.acquire();
      try {
        const signal = AbortSignal.timeout(this.timeoutMs);
        let response: Response | undefined;
        try {
          response = await this.fetchImpl(url, { ...init, redirect: 'manual', signal });
        } catch (error) {
          delayMs = canRetry && isTransientNetworkError(error) ? this.retryDelay(attempt, undefined, slept) : undefined;
          if (delayMs === undefined) throw this.transportError(label, method, error);
        }
        if (response) {
          if (canRetry && RETRYABLE_STATUS.has(response.status)) {
            delayMs = this.retryDelay(attempt, parseRetryAfterMs(response.headers.get('retry-after')), slept);
          }
          if (delayMs === undefined) {
            try {
              return await handle(response);
            } catch (error) {
              if (isTimeoutError(error)) throw this.transportError(label, method, error);
              if (!isTransientNetworkError(error)) throw error;
              delayMs = canRetry ? this.retryDelay(attempt, undefined, slept) : undefined;
              if (delayMs === undefined) throw this.transportError(label, method, error);
            }
          }
          await discardBody(response);
        }
      } finally {
        release();
      }
      const wait = delayMs ?? 0;
      slept += wait;
      await this.sleep(wait);
    }
  }

  private retryDelay(attempt: number, retryAfterMs: number | undefined, slept: number): number | undefined {
    const backoff = this.retryBaseDelayMs * 2 ** (attempt - 1) + Math.random() * this.retryBaseDelayMs;
    const delay = Math.max(backoff, retryAfterMs ?? 0);
    return slept + delay > this.retryBudgetMs ? undefined : delay;
  }

  // Our own words with the method only: the address holds the key for Datafordeler and is never quoted. The cause is
  // dropped: its message can hold the URL.
  private transportError(label: string, method: string, error: unknown): Error {
    if (isTimeoutError(error)) {
      return new Error(`${label} request timed out after ${this.timeoutMs} ms (${method}).`);
    }
    const code = error instanceof Error ? (error.cause as { code?: unknown } | undefined)?.code : undefined;
    const shown = typeof code === 'string' && SHOWN_NETWORK_CODES.has(code) ? ` (${code})` : '';
    return new Error(`Network error calling ${label} (${method})${shown}.`);
  }

  /** Never the key: what a stray console.log or JSON.stringify of the client shows. */
  toJSON(): Record<string, unknown> {
    return { client: 'mcp-server-denmark-public-data', datafordelerKey: this.datafordelerApiKey !== undefined };
  }
}

/** The fixed base URL of a source, or a loopback replacement for tests. Any other value is refused. */
function checkedBaseUrl(source: SourceId, value: string | undefined): string {
  if (value === undefined) return SOURCES[source].baseUrl;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new ConfigError(`baseUrls.${source} is not a valid URL.`);
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(parsed.hostname);
  if (!loopback || !['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new ConfigError(`baseUrls.${source} may only point at a loopback address (tests and local mocks).`);
  }
  let end = value.length;
  while (end > 0 && value[end - 1] === '/') end -= 1;
  return value.slice(0, end);
}

function intOption(optionName: string, value: number | undefined, envName: string | undefined, fallback: number, min: number, max: number): number {
  if (value !== undefined) {
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      // The value is not quoted: an option may hold a secret put there by mistake.
      throw new ConfigError(`${optionName} must be an integer between ${min} and ${max}.`);
    }
    return value;
  }
  return envName ? readEnvInteger(envName, fallback, { min, max }) : fallback;
}

/** One slot pool per client. The standalone server shares one client across sessions. */
class Semaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  async acquire(): Promise<() => void> {
    if (this.active >= this.limit) {
      await new Promise<void>(resolve => this.waiters.push(resolve));
    } else {
      this.active += 1;
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      if (next) next();
      else this.active -= 1;
    };
  }
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
}

function isTransientNetworkError(error: unknown): boolean {
  if (!(error instanceof TypeError)) return false;
  return causeCodes(error.cause).some(code => TRANSIENT_NETWORK_CODES.has(code));
}

function causeCodes(cause: unknown, depth = 0): string[] {
  if (typeof cause !== 'object' || cause === null || depth > 3) return [];
  const codes: string[] = [];
  const { code, errors, cause: inner } = cause as { code?: unknown; errors?: unknown; cause?: unknown };
  if (typeof code === 'string') codes.push(code);
  if (Array.isArray(errors)) for (const entry of errors) codes.push(...causeCodes(entry, depth + 1));
  codes.push(...causeCodes(inner, depth + 1));
  return codes;
}

async function readUpTo(response: Response, limit: number): Promise<{ bytes: Uint8Array; exceeded: boolean }> {
  if (!response.body) return { bytes: new Uint8Array(0), exceeded: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let exceeded = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (total + value.byteLength > limit) {
      exceeded = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, exceeded };
}

async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // ignore
  }
}

/** Successful bodies are read up to maxBytes; a larger response is an error, not a truncated result. */
async function readResponseBody(response: Response, maxBytes: number, label: string): Promise<unknown> {
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await discardBody(response);
    throw new Error(`The ${label} answer exceeds the ${maxBytes} byte limit (DKDATA_MAX_RESPONSE_BYTES).`);
  }
  let read: { bytes: Uint8Array; exceeded: boolean };
  try {
    read = await readUpTo(response, maxBytes);
  } catch (error) {
    // A timeout or a dropped connection goes on to execute(); anything else is replaced by a fixed text.
    if (isTimeoutError(error) || isTransientNetworkError(error)) throw error;
    throw new Error(`The ${label} answer could not be read.`);
  }
  if (read.exceeded) throw new Error(`The ${label} answer exceeds the ${maxBytes} byte limit (DKDATA_MAX_RESPONSE_BYTES).`);
  const text = new TextDecoder().decode(read.bytes);
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`The ${label} answer was not JSON.`);
  }
}
